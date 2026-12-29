import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { derivedProvenance, explicitOrMissing } from "../../domain/field-provenance"
import type { PostSessionEntry } from "../../domain/journal-schema"
import { loadEntries, saveEntry } from "../../domain/journal-store"
import { stateFixture } from "../../domain/plan-beta-store.test-fixture"
import { collectPlanJournalEvidence } from "../../domain/plan-journal-evidence"
import { createPlannedSessionLogDraft } from "../../domain/planned-session-link"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { PostSessionForm } from "./PostSessionForm"

beforeEach(async () => {
  localStorage.clear()
  await initializeCanonicalJournalFixture()
})
afterEach(cleanup)

function edit(mode: "partial" | "completed" | "unlinked" = "partial", title = "트랙 훈련",
  captureDepth: "QUICK" | "DETAILED" = "QUICK", explicitOutcome = true) {
  const state = stateFixture()
  const link = createPlannedSessionLogDraft(state, state.activePlan.sessions[0]!, "2026-07-24T01:00:00.000Z")!.link
  const explicit = explicitOrMissing(true)
  const entry: PostSessionEntry = {
    id: "synthetic-change", kind: "post-session", date: link.plannedDate,
    savedAt: "2026-07-24T02:00:00.000Z", syncState: "local", captureDepth,
    title, system: "", distanceKm: "4.50", durationMin: "27", avgPace: "6:00", memo: "",
    rpe: 6, painCheckStatus: "NO_SIGNAL_REPORTED", activitySlot: link.sessionSlot, objectiveDataState: "CONFIRMED",
    activityOutcome: mode === "completed" ? "COMPLETED" : "PARTIAL",
    planExecutionRelation: mode === "completed" ? "AS_PLANNED" : mode === "partial" ? "MODIFIED" : "NOT_APPLICABLE",
    ...(mode === "unlinked" ? {} : { plannedSessionLink: link }),
    ...(mode === "partial" ? { planExecutionChange: "FEWER_REPETITIONS" as const } : {}),
    fieldProvenance: {
      ...(explicitOutcome ? { activityOutcome: explicit } : {}), activitySlot: explicit, painCheckStatus: explicit, rpe: explicit,
      distanceKm: explicit, durationMin: explicit, avgPace: explicit,
      plannedSessionLink: explicitOrMissing(mode !== "unlinked"),
      planExecutionRelation: derivedProvenance(["activityOutcome", "activitySlot", "plannedSessionLink"], "QUICK_PLAN_EXECUTION_RELATION_V2"),
      ...(mode === "partial" ? { planExecutionChange: explicit } : {}),
    },
  }
  expect(saveEntry(entry).ok).toBe(true)
  const user = userEvent.setup()
  const onDone = vi.fn()
  const view = render(<PostSessionForm initialEntry={entry} onDone={onDone} onExit={vi.fn()} />)
  const click = (name: string | RegExp) => user.click(screen.getByRole("button", { name }))
  const save = async () => {
    await click(/^수정 저장/)
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
    const entries = loadEntries()
    expect(entries).toHaveLength(1)
    const saved = entries[0]
    if (saved?.kind !== "post-session") throw new Error("Missing saved result")
    return saved
  }
  return { state, entry, view, user, click, save }
}

describe("linked result corrections in the detailed journal", () => {
  it("corrects the reported change without replacing the result or counting it as planned", async () => {
    const { state, entry, view, click, save } = edit()
    expect(screen.getByRole("button", { name: "횟수를 줄였어요" })).toHaveAttribute("aria-pressed", "true")
    await click("시간을 줄였어요")
    const saved = await save()
    expect(saved).toEqual({ ...entry, savedAt: saved.savedAt, captureDepth: "DETAILED", planExecutionChange: "SHORTER_DURATION" })
    expect(collectPlanJournalEvidence([saved], state, { kind: "loaded", plans: [] }).rows[0]).toMatchObject({
      reportedKind: "SHORTER_DURATION", comparison: "CHANGED_SESSION", actualRpe: entry.rpe, adaptationEligibility: "UNCONFIRMED",
    })
    view.unmount()
    render(<PostSessionForm initialEntry={saved} />)
    expect(screen.getByRole("button", { name: "시간을 줄였어요" })).toHaveAttribute("aria-pressed", "true")
  })

  it("keeps why it was cut short, lets it be corrected, and never carries it to a finished result", async () => {
    const { state, click, save, view } = edit()
    await click("시간이 없었어요")
    const saved = await save()
    expect(saved).toMatchObject({ planExecutionChange: "FEWER_REPETITIONS", planChangeReason: "TIME_SHORT",
      fieldProvenance: { planChangeReason: { provenance: "EXPLICIT" } } })
    const read = (entry: PostSessionEntry) => collectPlanJournalEvidence([entry], state, { kind: "loaded", plans: [] }).rows[0]
    expect(read(saved)?.statedReason).toBe("TIME_SHORT")
    view.unmount()
    const onDone = vi.fn()
    render(<PostSessionForm initialEntry={saved} onDone={onDone} />)
    expect(screen.getByRole("button", { name: "시간이 없었어요" })).toHaveAttribute("aria-pressed", "true")
    await click("다른 운동을 했어요")
    expect(screen.queryByRole("button", { name: "너무 벅찼어요" })).toBeNull()
    await click("횟수를 줄였어요")
    await click("운동 결과 수정")
    await click(/^(계획대로|전체|모두)?\s*완료$/)
    expect(screen.queryByRole("button", { name: "시간이 없었어요" })).toBeNull()
    await click(/^수정 저장/)
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce())
    const fixed = loadEntries()[0] as PostSessionEntry
    expect(fixed.planChangeReason).toBeUndefined()
    expect(fixed.fieldProvenance?.planChangeReason).toBeUndefined()
  })

  it("accepts an explicit change after correcting completion to partial", async () => {
    const { entry, click, save } = edit("completed", "계획대로 완료")
    expect(screen.queryByRole("button", { name: "다른 운동을 했어요" })).toBeNull()
    await click("운동 결과 수정")
    await click("일부 완료")
    expect(screen.getByRole("button", { name: "간단히만 남길게요" })).toHaveAttribute("aria-pressed", "true")
    await click("다른 운동을 했어요")
    expect(await save()).toMatchObject({
      title: "일부 완료", plannedSessionLink: entry.plannedSessionLink, activityOutcome: "PARTIAL", planExecutionRelation: "MODIFIED",
      planExecutionChange: "DIFFERENT_WORKOUT", fieldProvenance: { planExecutionChange: { provenance: "EXPLICIT" } },
    })
  })

  it.each(["계획대로 완료", "운동 완료"])("preserves a saved detailed title matching a default: %s", async title => {
    const { click, save } = edit("completed", title, "DETAILED")
    await click("운동 결과 수정")
    await click("일부 완료")
    expect((await save()).title).toBe(title)
  })

  it("respects a title the athlete retyped even if identical to the quick label", async () => {
    const { entry, user, click, save } = edit("completed", "계획대로 완료")
    await click("실제로 한 운동 수정")
    const input = screen.getByRole("textbox", { name: "세션 제목" })
    await user.clear(input)
    await user.type(input, entry.title)
    await click("입력 확인으로")
    await click("운동 결과 수정")
    await click("일부 완료")
    expect((await save()).title).toBe(entry.title)
  })

  it("does not infer an automatic title from text when outcome provenance is absent", async () => {
    const { entry, click, save } = edit("completed", "계획대로 완료", "QUICK", false)
    await click("운동 결과 수정")
    await click("일부 완료")
    expect((await save()).title).toBe(entry.title)
  })

  it("still updates the original unlinked quick label when the outcome changes", async () => {
    const { click, save } = edit("unlinked", "일부 완료")
    await click("운동 결과 수정")
    await click("완료")
    expect((await save()).title).toBe("운동 완료")
  })

  it("guards an unsaved classification-only change and clears both the value and its source", async () => {
    const { click, save } = edit()
    await click("간단히만 남길게요")
    await click("나가기")
    expect(screen.getByRole("button", { name: "저장 없이 나가기" })).toBeInTheDocument()
    await click("계속 작성하기")
    const saved = await save()
    expect(saved.activityOutcome).toBe("PARTIAL")
    expect(saved.planExecutionChange).toBeUndefined()
    expect(saved.fieldProvenance?.planExecutionChange).toBeUndefined()
  })

  it("does not restore an old classification after leaving partial and returning", async () => {
    const { click, save } = edit()
    await click("운동 결과 수정")
    await click("완료")
    expect(screen.queryByRole("button", { name: "횟수를 줄였어요" })).toBeNull()
    await click("운동 결과 수정")
    await click("일부 완료")
    const saved = await save()
    expect(saved.planExecutionChange).toBeUndefined()
    expect(saved.fieldProvenance?.planExecutionChange).toBeUndefined()
  })

  it("preserves the original classification and its source when left untouched", async () => {
    const { entry, save } = edit()
    const saved = await save()
    expect(saved).toEqual({ ...entry, savedAt: saved.savedAt, captureDepth: "DETAILED" })
  })

  it("removes the classification when the athlete confirms completion instead", async () => {
    const { entry, click, save } = edit()
    await click("운동 결과 수정")
    await click("완료")
    const saved = await save()
    expect(saved).toMatchObject({ plannedSessionLink: entry.plannedSessionLink, activityOutcome: "COMPLETED",
      planExecutionRelation: "AS_PLANNED", rpe: entry.rpe, fieldProvenance: { planExecutionRelation: entry.fieldProvenance?.planExecutionRelation } })
    expect(saved.planExecutionChange).toBeUndefined()
    expect(saved.fieldProvenance?.planExecutionChange).toBeUndefined()
  })

  it("keeps an unlinked partial result unlinked", async () => {
    const { click, save } = edit("unlinked")
    expect(screen.queryByRole("button", { name: "다른 운동을 했어요" })).toBeNull()
    await click("운동 결과 수정")
    await click("일부 완료")
    const saved = await save()
    expect(saved.planExecutionRelation).toBe("NOT_APPLICABLE")
    expect(saved.plannedSessionLink).toBeUndefined()
    expect(saved.planExecutionChange).toBeUndefined()
    expect(saved.fieldProvenance?.planExecutionChange).toBeUndefined()
  })
})
