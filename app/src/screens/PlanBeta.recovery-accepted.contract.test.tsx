import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { setActiveLocalAccount } from "../domain/account/local-journal-ownership"
import { pendingRecovery } from "../domain/catalog-cycle-draft"
import { linkedEvidence, missedTooHard } from "../domain/coach-observation.test-fixture"
import { isoShift } from "../domain/dates"
import { parseJournalEntryForWrite } from "../domain/journal-schema"
import { JOURNAL_STORAGE_KEY } from "../domain/journal-storage-keys"
import { acceptPreparedNextFrameAdaptation, evaluateActivePlanAdaptationSafety, prepareNextFrameAdaptation } from "../domain/plan-adaptation-ui"
import { generatePlanFromDraft } from "../domain/plan-beta-flow"
import { readPlanBetaStateFromStorage } from "../domain/plan-beta-store"
import { activateAcceptedNextFrameSuccessor } from "../domain/plan-successor-activation"
import { repetitionFixture, REPETITION_TEST_NOW } from "../domain/planned-repetition.test-fixture"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { saveSelectedPlanCandidate } from "./plan-beta/plan-selection"
import { PlanBeta } from "./PlanBeta"

vi.setConfig({ testTimeout: 30000 })
vi.mock("../domain/account/plan-cloud-backup", () => ({ planCloudBackupEnabled: () => false, archivePlanOnServer: async () => {},
  backupActivePlanToServer: async () => ({ kind: "unavailable" }), loadLatestPlanFromServer: async () => ({ kind: "unavailable" }) }))
vi.mock("../domain/account/supabase-client", () => ({ supabase: async () => null }))

const START = "2026-09-30", NEXT = "2026-10-09"
beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear(); setActiveLocalAccount(null)
  await initializeCanonicalJournalFixture()
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(REPETITION_TEST_NOW)
})
afterEach(() => { cleanup(); vi.useRealTimers(); setActiveLocalAccount(null) })

/** A record-based plan with one hard day keeps the older way to pick its next plan. */
async function acceptedNextPlan(finish: "MISSED" | "DONE") {
  const { result: { intake }, record } = repetitionFixture()
  const plan = generatePlanFromDraft({ ...intake, startDate: START, availableDayCount: 3 }, "NO_KNOWN_RISK", { selectedRecordId: record.id })
  if (plan.kind !== "generated") throw Error(plan.kind)
  const saved = await saveSelectedPlanCandidate({ candidateId: plan.generated.candidates[0].candidateId, startDate: START },
    plan.generated, plan.gate, plan.intake, plan.athleteEvidence)
  if (saved.kind !== "saved" || saved.state.version !== 3) throw Error(JSON.stringify(saved))
  const { state } = saved
  vi.setSystemTime(new Date(NEXT + "T03:00:00Z"))
  const at = new Date(), [main] = linkedEvidence(state, 7, "2026-10-08T03:00:00Z")
  const entry = finish === "MISSED" ? missedTooHard(main!) : main!
  expect(parseJournalEntryForWrite(entry)).not.toBeNull()
  localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify([entry]))
  const safety = evaluateActivePlanAdaptationSafety(state, "NO_KNOWN_RISK", at)
  const ready = await prepareNextFrameAdaptation({ state, reason: "EXPLICIT_REQUEST", record: null, safety, operationAt: at.toISOString() })
  if (ready.kind !== "ready") throw Error(JSON.stringify(ready))
  const accepted = await acceptPreparedNextFrameAdaptation({ prepared: ready.prepared, predecessorState: state, safety, operationAt: at.toISOString() })
  expect(accepted.kind).toBe("accepted")
  return state
}
const activeStart = () => { const read = readPlanBetaStateFromStorage(); return read.kind === "loaded" ? read.state.intake.startDate : read.kind }
const activate = (recoveryConfirmed?: string) => activateAcceptedNextFrameSuccessor({ currentCheck: "NO_KNOWN_RISK",
  activatedAt: new Date().toISOString(), localDate: NEXT, ...(recoveryConfirmed ? { recoveryConfirmed } : {}) })
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 100)) })
const press = async (name: string | RegExp) => { fireEvent.click(await screen.findByRole("button", { name }, { timeout: 5000 })); await settle() }

it("does not start an already chosen plan until the athlete says the body is ready", async () => {
  const state = await acceptedNextPlan("MISSED")
  const refused = { kind: "blocked", code: "RECOVERY_CONFIRMATION_REQUIRED" }
  expect(await activate()).toEqual(refused)
  expect(await activate("another-answer")).toEqual(refused)
  expect(activeStart()).toBe(START)
  expect((await activate(pendingRecovery(state, NEXT)!.key)).kind).toBe("activated")
  expect(activeStart()).toBe(NEXT)
})

it("says the journal could not be read instead of asking about pain, and starts once it can", async () => {
  await acceptedNextPlan("DONE")
  const journal = localStorage.getItem(JOURNAL_STORAGE_KEY)!
  render(<PlanBeta />)
  await press("선택한 다음 계획 시작하기")
  localStorage.setItem(JOURNAL_STORAGE_KEY, "[")
  await press("아픈 곳 없고 평소와 같아요")
  const alerts = () => screen.queryAllByRole("alert").map(alert => alert.textContent).join(" ")
  expect(alerts()).toContain("기록을 불러온 뒤 다시 시도해 주세요")
  expect(alerts()).not.toContain("통증")
  expect(activeStart()).toBe(START)
  // Feeling unwell is still about the body, whatever the journal says.
  expect(await activateAcceptedNextFrameSuccessor({ currentCheck: "REVIEW_REQUIRED", activatedAt: new Date().toISOString(), localDate: NEXT }))
    .toEqual({ kind: "blocked", code: "SAFETY_BLOCKED" })
  localStorage.setItem(JOURNAL_STORAGE_KEY, journal)
  expect((await activate()).kind).toBe("activated")
})

it("names the unread journal even when only the first read fails", async () => {
  await acceptedNextPlan("DONE")
  const read = Storage.prototype.getItem
  let failed = false
  const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
    if (key === JOURNAL_STORAGE_KEY && !failed) { failed = true; throw Error("read failed once") }
    return read.call(this, key)
  })
  try { expect(await activate()).toEqual({ kind: "blocked", code: "CYCLE_EVIDENCE_UNAVAILABLE" }) } finally { spy.mockRestore() }
  expect(failed).toBe(true)
  expect(activeStart()).toBe(START)
  expect((await activate()).kind).toBe("activated")
})

it("asks nothing more when the hard day was done", async () => {
  await acceptedNextPlan("DONE")
  expect((await activate()).kind).toBe("activated")
})

it("asks about recovery on the screen before the chosen plan can start", async () => {
  await acceptedNextPlan("MISSED")
  render(<PlanBeta />)
  await press("선택한 다음 계획 시작하기")
  expect(screen.getByLabelText("회복 확인")).toHaveTextContent("지금은 몸이 회복됐나요?")
  expect(screen.queryByRole("button", { name: "아픈 곳 없고 평소와 같아요" })).toBeNull()
  await press("아직 벅차요")
  expect(screen.queryByRole("button", { name: "아픈 곳 없고 평소와 같아요" })).toBeNull()
  expect(activeStart()).toBe(START)
  await press("이제 회복했어요")
  await press("아픈 곳 없고 평소와 같아요")
  await vi.waitFor(() => expect(activeStart()).toBe(NEXT), { timeout: 5000 })
})
