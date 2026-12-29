import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { linkedEvidence, missedTooHard } from "../domain/coach-observation.test-fixture"
import { isoShift } from "../domain/dates"
import { parseJournalEntryForWrite, type PostSessionEntry } from "../domain/journal-schema"
import { JOURNAL_STORAGE_KEY } from "../domain/journal-storage-keys"
import { setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { generatePlanFromDraft } from "../domain/plan-beta-flow"
import { planBetaStateV3Schema } from "../domain/plan-beta-schema"
import { readPlanBetaStateFromStorage, savePlanBetaState } from "../domain/plan-beta-store"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { chooseTile } from "../test/workout-tiles"
import { saveSelectedPlanCandidate } from "./plan-beta/plan-selection"
import { PlanBeta } from "./PlanBeta"

vi.setConfig({ testTimeout: 30000 })
vi.mock("../domain/account/plan-cloud-backup", () => ({ planCloudBackupEnabled: () => false, archivePlanOnServer: async () => {},
  backupActivePlanToServer: async () => ({ kind: "unavailable" }), loadLatestPlanFromServer: async () => ({ kind: "unavailable" }) }))
vi.mock("../domain/account/supabase-client", () => ({ supabase: async () => null }))

const START = "2027-01-04", NEXT = "2027-01-13"
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(START + "T03:00:00Z"))
})
afterEach(() => { cleanup(); vi.useRealTimers(); setActiveLocalAccount(null) })

/** The last hard workout of the saved plan was missed because it was too much. */
async function tiredAthlete() {
  const plan = generatePlanFromDraft({ startDate: START, eventGroup: "FIVE_K", eventDistanceM: 5000, competitionDivision: "OPEN",
    experienceBand: "EXPERIENCED", availableDayCount: 5, requestedFrameLength: 9, trainingFocus: "LT_INTENT",
    secondSessionMode: "SINGLE_SESSION_ONLY", trainingTimePreference: "EVENING", selectedDetailedTemplateRef: null,
    personalSchedule: { startDate: START, days: [1, 3, 4, 6, 8].map(day => ({ date: isoShift(START, day - 1), slot: "PM" as const })) } }, "NO_KNOWN_RISK")
  if (plan.kind !== "generated") throw Error(plan.kind)
  const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: START },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence)
  if (saved.kind !== "saved") throw Error(saved.code)
  const state = planBetaStateV3Schema.parse(saved.state)
  expect(savePlanBetaState(state).ok).toBe(true)
  vi.setSystemTime(new Date(NEXT + "T03:00:00Z"))
  const [done, last] = linkedEvidence(state, 7, "2027-01-12T03:00:00Z") as [PostSessionEntry, PostSessionEntry]
  const missed = missedTooHard(last)
  for (const entry of [done, missed]) expect(parseJournalEntryForWrite(entry)).not.toBeNull()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([done, missed]))
}
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 100)) })
const press = async (name: string | RegExp) => { fireEvent.click(await screen.findByRole("button", { name }, { timeout: 5000 })); await settle() }
const startButton = () => screen.queryByRole<HTMLButtonElement>("button", { name: "이 일정으로 시작" })
const activeStart = () => { const read = readPlanBetaStateFromStorage(); return read.kind === "loaded" ? read.state.intake.startDate : read.kind }
it("keeps the recovery question when the athlete chooses to make a new plan", async () => {
  await tiredAthlete()
  render(<PlanBeta />)
  await press(/계획 수정|계획 바꾸기/)
  await press(/새 계획 만들기/)
  await press("이번에 운동할 날짜와 시간 확인")
  await press("이 일정으로 정하기")
  fireEvent.click(screen.getByRole("checkbox", { name: "지금 통증이나 몸 상태 이상이 없어요" }))
  await press("새 계획안 보기")
  const start = () => screen.queryByRole("button", { name: "이 새 계획으로 시작" })
  expect(screen.getByLabelText("회복 확인")).toHaveTextContent("지금은 몸이 회복됐나요?")
  expect(start()).toBeNull()
  await press("아직 벅차요")
  expect(start()).toBeNull()
  expect(activeStart()).toBe(START)
  await press("이제 회복했어요")
  fireEvent.click(start()!)
  await vi.waitFor(() => expect(activeStart()).toBe(NEXT), { timeout: 5000 })
})
async function changeWorkout(id: string) {
  fireEvent.click(screen.getByText("일정 보고 바꾸기", { exact: true })); await settle()
  await press("훈련 조절"); chooseTile("훈련", id); await settle(); await press("이 구성으로 바꾸기")
}

it.each([["X-LT-05", null], ["X-LT-05", "아직 벅차요"], ["X-LT-06", "아직 벅차요"], ["X-LT-05", "회복했어요"]] as const)(
  "keeps the recovery question when the workout is changed to %s after %s", async (workout, answer) => {
    await tiredAthlete()
    render(<PlanBeta />)
    await press("다음 계획안 만들기")
    for (const name of ["이 일정으로 정하기", "선택한 조건", "이 일정으로 계속", "몸 상태 확인으로"])
      if (screen.queryByRole("button", { name })) await press(name)
    await press(/통증은 없고 몸 상태는 평소와 같아요/)
    expect(screen.getByLabelText("회복 확인")).toBeInTheDocument()
    if (answer) await press(answer)
    await changeWorkout(workout)
    // What the old workouts said is gone. Only the question about the body stays.
    expect(screen.queryByLabelText("이전 수행 반영")).toBeNull()
    if (answer === "회복했어요") {
      expect(screen.queryByLabelText("회복 확인")).toBeNull()
    } else {
      expect(startButton()?.disabled ?? true).toBe(true)
      expect(screen.getByLabelText("회복 확인")).toHaveTextContent(answer ? "아직 시작하지 않아요" : "지금은 몸이 회복됐나요?")
      expect(activeStart()).toBe(START)
      await press(answer ? "이제 회복했어요" : "회복했어요")
    }
    fireEvent.click(startButton()!)
    await vi.waitFor(() => expect(activeStart()).toBe(NEXT), { timeout: 5000 })
  })
