import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { PlanSession } from "@impl/plan-generator/types"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { setActiveLocalAccount } from "./account/local-journal-ownership"
import { linkedEvidence } from "./coach-observation.test-fixture"
import { isoShift } from "./dates"
import { JOURNAL_STORAGE_KEY } from "./journal-storage-keys"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { saveSelectedPlanCandidate } from "../screens/plan-beta/plan-selection"
import { cycleNumber } from "./periodization-lineage"
import { planBetaStateV3Schema, type PlanBetaIntake, type PlanBetaStateV3 } from "./plan-beta-schema"
import { readPlanBetaStateFromStorage } from "./plan-beta-store"
import { WEEKLY_KM_STEPS } from "./recent-training"

// What the engine prescribes today, for synthetic runners. A changed line means a changed prescription:
// read the diff before updating the file. It records behaviour and says nothing about whether the training is right.
vi.setConfig({ testTimeout: 600_000 })
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] })
})
afterEach(() => { vi.useRealTimers() })

const EVENTS = [[800, "MIDDLE_DISTANCE"], [1500, "MIDDLE_DISTANCE"], [3000, "MIDDLE_DISTANCE"], [5000, "FIVE_K"],
  [10000, "TEN_K"], [21097, "GENERAL_ENDURANCE"], [42195, "GENERAL_ENDURANCE"]] as const
const EXPERIENCE = ["NEW_TO_RUNNING", "DEVELOPING", "EXPERIENCED"] as const
const FOCUS = ["BASE_INTENT", "LT_INTENT", "VO2_INTENT", "GLY_INTENT", "ATP_PC_INTENT", "MIXED_INTENT"] as const
// Seven weekdays in a row and both sides of a month end.
const STARTS = [0, 1, 2, 3, 4, 5, 6, 27, 28].map(day => isoShift("2027-01-04", day))

const intake = (startDate: string, rest: Partial<PlanBetaIntake> = {}): PlanBetaIntake => ({ startDate, eventGroup: "FIVE_K",
  eventDistanceM: 5000, competitionDivision: "OPEN", experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 9,
  trainingFocus: "LT_INTENT", secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING",
  selectedDetailedTemplateRef: null, ...rest })
const today = (date: string) => vi.setSystemTime(new Date(date + "T03:00:00Z"))

function show(sessions: readonly PlanSession[]) {
  return sessions.filter(s => s.role !== "REST").map(s => {
    const binding = s.prescription.kind === "RPE_TIME_RANGE" ? s.prescription.catalogWorkout : undefined
    const workout = binding && resolveCatalogBinding(binding)
    const work = workout?.steps.filter(x => x.phase === "main" && x.kind === "WORK").reduce((sum, x) => sum + (x.seconds?.maximum ?? 0), 0)
    return `${s.day}일 ${s.role === "QUALITY" ? "본운동" : "이지런"} ${binding?.catalogId ?? "미정"}${work ? ` ${work / 60}분` : ""}`
  }).join(", ")
}
function first(draft: PlanBetaIntake) {
  today(draft.startDate!)
  const plan = generatePlanFromDraft(draft, "NO_KNOWN_RISK")
  return plan.kind === "generated" ? show(plan.generated.candidates[0].sessions) : `거절 ${plan.code}`
}
it("never lets the start date choose the workout", () => {
  for (const experienceBand of EXPERIENCE) for (const trainingFocus of FOCUS)
    expect(new Set(STARTS.map(start => first(intake(start, { experienceBand, trainingFocus })))).size, `${experienceBand} ${trainingFocus}`).toBe(1)
})

/** Rows with the same result share one line, so an input that changes nothing is visible as such. */
function grouped(rows: readonly (readonly [string, string])[]) {
  const groups = new Map<string, string[]>()
  for (const [label, result] of rows) groups.set(result, [...groups.get(result) ?? [], label])
  return [...groups].map(([result, labels]) => `  ${labels.join(" ")}\n    ${result}`).join("\n")
}

it("first plans by event, experience, purpose, days and start date", async () => {
  const lines: string[] = []
  for (const experienceBand of EXPERIENCE) for (const trainingFocus of FOCUS) for (const availableDayCount of [3, 5] as const) {
    lines.push(`${experienceBand} ${trainingFocus} ${availableDayCount}일`)
    lines.push(grouped(EVENTS.flatMap(([eventDistanceM, eventGroup]) => STARTS.map(start =>
      [`${eventDistanceM}@${start.slice(5)}`, first(intake(start, { eventDistanceM, eventGroup, experienceBand, trainingFocus, availableDayCount }))] as const))))
  }
  await expect(lines.join("\n") + "\n").toMatchFileSnapshot("./__matrix__/first-plans.txt")
})

it("first plans by training already being done", async () => {
  const start = STARTS[0]!, rows: [string, string][] = []
  for (const weeklyKm of WEEKLY_KM_STEPS) rows.push([`답변${weeklyKm}km`,
    first(intake(start, { recentTraining: { weeklyKm, hardDays: 2, months: 6, answeredOn: start } }))])
  for (const weeklyKm of [20, 40, 60, 80, 120]) {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(Array.from({ length: 28 }, (_, i) => {
      const date = isoShift(start, -1 - i)
      return { id: "history-" + i, kind: "post-session", date, savedAt: date + "T10:00:00Z", syncState: "local", system: "", title: "",
        distanceKm: (weeklyKm / 7).toFixed(1), durationMin: String(Math.round(weeklyKm / 7 * 5)), avgPace: "", rpe: 3, memo: "", activityOutcome: "COMPLETED" }
    })))
    rows.push([`일지${weeklyKm}km`, first(intake(start))])
  }
  await expect(grouped(rows) + "\n").toMatchFileSnapshot("./__matrix__/current-training.txt")
})

const PATTERNS = { 목표대로: [0, 3], 편함: [-3, 2], 벅참: [2, 3], 기록없음: null } as const
it("four cycles in a row by event, weekly distance and how it went", async () => {
  const rows: [string, string][] = []
  for (const [eventDistanceM, eventGroup] of EVENTS.filter(([m]) => m === 800 || m === 5000 || m === 42195))
    for (const trainingFocus of ["LT_INTENT", "VO2_INTENT"] as const) for (const weeklyKm of [0, 80] as const)
      for (const [name, effort] of Object.entries(PATTERNS)) {
        let start = STARTS[0]!, state: PlanBetaStateV3 | undefined
        const totals: string[] = []
        // Each season starts in an empty store. Within it, keep the journal and read back each saved plan.
        localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
        await initializeCanonicalJournalFixture()
        const history: ReturnType<typeof linkedEvidence> = []
        for (let cycle = 0; cycle < 4; cycle++) {
          today(start)
          const days = [1, 3, 4, 6, 8].map(d => ({ date: isoShift(start, d - 1), slot: "PM" as const }))
          const plan = generatePlanFromDraft(intake(start, { eventDistanceM, eventGroup, trainingFocus, personalSchedule: { startDate: start, days },
            recentTraining: { weeklyKm, hardDays: 2, months: 6, answeredOn: start } }), "NO_KNOWN_RISK", undefined, undefined, undefined, state)
          if (plan.kind !== "generated") { totals.push(plan.code); break }
          const chosen = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: start },
            plan.generated, plan.gate, plan.intake, plan.athleteEvidence, () => true, state ?? null, plan.cycleDraft)
          if (chosen.kind !== "saved") throw Error(`Cycle ${cycle + 1}: ${chosen.code}`)
          const saved = readPlanBetaStateFromStorage()
          if (saved.kind !== "loaded") throw Error(saved.kind)
          const reopened = planBetaStateV3Schema.parse(saved.state)
          expect(cycleNumber(reopened.periodization!)).toBe(cycle + 1)
          if (state) expect(reopened.periodization?.programLineageId).toBe(state.periodization?.programLineageId)
          state = reopened
          totals.push(show(state.activePlan.sessions.filter(s => s.role === "QUALITY")))
          const savedAt = isoShift(start, 8) + "T12:00:00Z", middle = trainingFocus === "LT_INTENT" ? 7 : 8
          if (effort) history.push(...linkedEvidence(state, middle + effort[0], savedAt), ...linkedEvidence(state, effort[1], savedAt, "EASY"))
          localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(history))
          start = isoShift(start, 9)
        }
        rows.push([`${eventDistanceM}/${trainingFocus}/${weeklyKm}km/${name}`, totals.map((t, i) => `${i + 1}주기 ${t}`).join("\n    ")])
      }
  await expect(grouped(rows) + "\n").toMatchFileSnapshot("./__matrix__/four-cycles.txt")
})
