import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { loadTombstones } from "../domain/account/tombstone"
import { entriesForDate, replaceAllEntries, saveEntry } from "../domain/journal-store"
import { toImportedEntry } from "../domain/import/import-draft"
import { buildFileObservation } from "../domain/import/file-observation"
import { LogDetail } from "./LogDetail"

const DATE = "2026-07-20"
const ENTRY_ID = "past-local-entry"

afterEach(cleanup)

describe("past journal preservation before revisit work", () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await initializeCanonicalJournalFixture()
    window.history.replaceState({}, "", "/?app=1")
  })

  afterEach(() => vi.restoreAllMocks())

  it("keeps unconfirmed imported time and kind honest without changing legacy stored values", () => {
    const imported = toImportedEntry({ date: DATE, name: "Synthetic import", sport: "running", distanceKm: "3", durationMin: "15", avgPace: "" }, "tcx")
    expect(saveEntry(imported).ok).toBe(true)
    const before = JSON.stringify(entriesForDate(DATE))
    const view = render(<LogDetail date={DATE} initialEntryId={imported.id} />)
    expect(screen.getByText("훈련 종류 미확인", { exact: true })).toBeVisible()
    expect(screen.getByText("파일 시간 · 종류 미확인", { exact: true })).toBeVisible()
    expect(screen.queryByText("기초 지구력", { exact: true })).toBeNull()
    expect(JSON.stringify(entriesForDate(DATE))).toBe(before)
    const stored = entriesForDate(DATE)[0]
    expect(stored?.kind === "post-session" && stored.system).toBe("base")
    const observation = buildFileObservation({ format: "tcx", sourceProfile: "TCX_ACTIVITY_V1", parserVersion: "v1",
      sourceActivityId: "synthetic", date: DATE, startedAt: null, timeZone: null, sport: "RUNNING",
      distanceMeters: 3000, durationSeconds: 900, durationMeaning: "SOURCE_DEFINED",
      confirmation: { sport: null, durationMeaning: "TIMER" },
      laps: [{ sourceIndex: 0, distanceMeters: 3000, durationSeconds: 900, durationMeaning: "SOURCE_DEFINED", kind: "UNKNOWN" }] })
    const sourceBefore = JSON.stringify(observation)
    view.rerender(<LogDetail date={DATE} initialEntryId={imported.id} entries={[{ ...imported, objectiveDataState: "CONFIRMED", fileObservation: observation }]} readComplete />)
    expect(screen.getByText("기초 지구력", { exact: true })).toBeVisible()
    expect(screen.getByText("타이머 시간", { exact: true })).toBeVisible()
    expect(JSON.stringify(observation)).toBe(sourceBefore)
    expect(JSON.stringify(entriesForDate(DATE))).toBe(before)
  })

  it("reports a missing exact destination without opening another same-day journal", () => {
    expect(saveEntry(toImportedEntry({ date: DATE, name: "Other synthetic activity", sport: "running",
      distanceKm: "3", durationMin: "15", avgPace: "5:00" }, "json")).ok).toBe(true)
    render(<LogDetail date={DATE} initialEntryId="missing-exact-entry" />)
    expect(screen.getByRole("alert")).toHaveTextContent("선택한 일지를 찾지 못했어요")
    expect(screen.getByRole("button", { name: /Other synthetic activity.*펼쳐보기/u })).toHaveAttribute("aria-expanded", "false")
  })

  it("does not fill a note-only journal with empty running metrics", () => {
    expect(saveEntry({ id: ENTRY_ID, kind: "post-session", date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z", syncState: "local", system: "", title: "Just a note",
      distanceKm: "", durationMin: "", avgPace: "", rpe: 0, memo: "A synthetic note", memoPurpose: "ANALYZABLE_TRAINING_NOTE",
      fieldProvenance: { distanceKm: { provenance: "MISSING" }, durationMin: { provenance: "MISSING" },
        avgPace: { provenance: "MISSING" }, rpe: { provenance: "MISSING" } } }).ok).toBe(true)
    render(<LogDetail date={DATE} onEditEntry={vi.fn()} />)
    expect(document.querySelector(".journal-entry-metrics")).toBeNull()
    expect(screen.queryByText("이날 기록")).not.toBeInTheDocument()
    expect(screen.queryByText("오늘의 기록")).not.toBeInTheDocument()
    expect(screen.getByText("A synthetic note")).toBeVisible()
    expect(entriesForDate(DATE)[0]).toMatchObject({ distanceKm: "", durationMin: "", rpe: 0 })
  })

  it("shows supplied values without placeholder cells and never turns unknown effort into zero", () => {
    expect(saveEntry({ id: ENTRY_ID, kind: "post-session", date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z", syncState: "local", system: "", title: "Partial fields",
      distanceKm: "5", durationMin: "", avgPace: "", rpe: 0, memo: "",
      fieldProvenance: { distanceKm: { provenance: "EXPLICIT" }, durationMin: { provenance: "MISSING" },
        avgPace: { provenance: "MISSING" }, rpe: { provenance: "MISSING" } } }).ok).toBe(true)
    render(<LogDetail date={DATE} />)
    const metrics = document.querySelectorAll(".journal-entry-metric")
    expect(metrics).toHaveLength(1)
    expect(metrics[0]).toHaveTextContent("거리5km")
    expect(screen.queryByText("힘든 정도", { exact: true })).not.toBeInTheDocument()
    expect(screen.queryByText("평균 페이스", { exact: true })).not.toBeInTheDocument()
    expect(entriesForDate(DATE)[0]).toMatchObject({ distanceKm: "5", durationMin: "", rpe: 0 })
  })

  it("keeps different exercise records visible without inventing an aggregate pace", () => {
    expect(saveEntry({ id: ENTRY_ID, kind: "post-session", date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z", syncState: "local", system: "", title: "Two exercises",
      distanceKm: "", durationMin: "", avgPace: "", rpe: 0, memo: "",
      exerciseLog: { version: 1, source: "SELF_REPORTED", components: [
        { id: "run", kind: "RUNNING", name: "달리기", rows: [{ id: "run-row", distanceM: 1000, durationSeconds: 360 }] },
        { id: "squat", kind: "STRENGTH", name: "스쿼트", rows: [{ id: "squat-row", repetitions: 8, sets: 2 }] },
      ] } }).ok).toBe(true)
    render(<LogDetail date={DATE} />)
    expect(document.querySelector(".journal-entry-metrics")).toBeNull()
    expect(screen.getByText("1000m · 360초")).toBeVisible()
    expect(screen.getByText("8회 × 2세트")).toBeVisible()
    expect(entriesForDate(DATE)[0]).toMatchObject({ distanceKm: "", durationMin: "", avgPace: "" })
  })

  it("keeps the current app confirmation, trash, and tombstone behavior", async () => {
    // Given
    const user = userEvent.setup()
    const nativeConfirm = vi.spyOn(window, "confirm")
    const seeded = saveEntry({
      id: ENTRY_ID,
      kind: "post-session",
      date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z",
      syncState: "local",
      system: "base",
      title: "Past local session",
      distanceKm: "5",
      durationMin: "25",
      avgPace: "5:00",
      rpe: 6,
      memo: "",
    })
    expect(seeded.ok).toBe(true)
    render(<LogDetail date={DATE} />)
    const deleteButton = document.getElementById(`journal-delete-${ENTRY_ID}`)
    if (!(deleteButton instanceof HTMLButtonElement)) {
      throw new TypeError("Expected the current journal delete button")
    }

    // When
    await user.click(deleteButton)

    // Then
    expect(screen.getByTestId("journal-delete-dialog")).toHaveAttribute("role", "alertdialog")
    expect(nativeConfirm).not.toHaveBeenCalled()

    // When
    await user.click(screen.getByTestId("journal-delete-cancel"))

    // Then
    expect(entriesForDate(DATE)).toHaveLength(1)

    // When
    await user.click(deleteButton)
    await user.click(screen.getByTestId("journal-delete-confirm"))

    // Then
    expect(entriesForDate(DATE)).toEqual([])
    expect(loadTombstones()).toEqual([expect.objectContaining({ id: ENTRY_ID })])
    // Right after deleting, only the undo is offered.
    expect(screen.queryByRole("button", { name: "첫 일지 쓰기" })).toBeNull()
    expect(screen.queryByText(/찾지 못했어요|아직 비어 있어요/)).toBeNull()

    // When
    await user.click(screen.getByTestId("delete-undo-button"))

    // Then
    const restored = entriesForDate(DATE)
    expect(restored).toHaveLength(1)
    expect(restored[0]).toMatchObject({ title: "Past local session" })
    expect(restored[0]?.id).not.toBe(ENTRY_ID)
    expect(loadTombstones()).toEqual([expect.objectContaining({ id: ENTRY_ID })])
  })

  it("does not offer an edit path for an imported activity", () => {
    // Given
    const imported = toImportedEntry({
      date: DATE,
      name: "Imported activity",
      sport: "running",
      distanceKm: "5",
      durationMin: "25",
      avgPace: "5:00",
    }, "tcx")
    expect(replaceAllEntries([imported, {
      id: "local-companion-entry",
      kind: "post-session",
      date: DATE,
      savedAt: "2026-07-20T19:00:00.000Z",
      syncState: "local",
      system: "base",
      title: "Local companion run",
      distanceKm: "3",
      durationMin: "18",
      avgPace: "6:00",
      rpe: 4,
      memo: "",
    }]).ok).toBe(true)
    const onEditEntry = vi.fn()

    // When
    render(<LogDetail date={DATE} onEditEntry={onEditEntry} />)

    // Then
    expect(screen.queryByTestId(`journal-edit-${imported.id}`)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Imported activity.+가져온 기록.+펼쳐보기/u })).toBeVisible()
    expect(onEditEntry).not.toHaveBeenCalled()
  })

  it("keeps a multi-entry day compact and gives its managed edit actions distinct names", async () => {
    // Given
    const user = userEvent.setup()
    const first = {
      id: "morning-session",
      kind: "post-session" as const,
      date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z",
      syncState: "local" as const,
      system: "base",
      title: "Morning run",
      distanceKm: "5",
      durationMin: "25",
      avgPace: "5:00",
      rpe: 6,
      memo: "",
    }
    const second = {
      ...first,
      id: "evening-session",
      savedAt: "2026-07-20T18:00:00.000Z",
      title: "Evening run",
    }
    expect(replaceAllEntries([first, second]).ok).toBe(true)

    // When
    render(<LogDetail date={DATE} onEditEntry={vi.fn()} />)

    // Then
    expect(screen.getByRole("button", { name: /훈련 · Morning run.+펼쳐보기/u })).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: /훈련 · Evening run.+펼쳐보기/u })).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: "모두 펼쳐보기" })).toHaveAttribute("aria-pressed", "false")

    const lastEntry = screen.getByRole("button", { name: /훈련 · Evening run.+펼쳐보기/u })
    const manageToggle = screen.getByTestId("journal-manage-toggle")
    expect(lastEntry.compareDocumentPosition(manageToggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "모두 펼쳐보기" }))
    expect(screen.getByRole("button", { name: /훈련 · Morning run.+접기/u })).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("button", { name: /훈련 · Evening run.+접기/u })).toHaveAttribute("aria-expanded", "true")
    await user.click(screen.getByRole("button", { name: "간단히 보기" }))
    expect(screen.getByRole("button", { name: /훈련 · Morning run.+펼쳐보기/u })).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: /훈련 · Evening run.+펼쳐보기/u })).toHaveAttribute("aria-expanded", "false")

    await user.click(manageToggle)
    expect(screen.getByRole("button", { name: "훈련 기록 수정 1/2 · Morning run" })).toBeVisible()
    expect(screen.getByRole("button", { name: "훈련 기록 수정 2/2 · Evening run" })).toBeVisible()
  })

  it("keeps identical compact summaries uniquely named for assistive technology", () => {
    const shared = {
      kind: "post-session" as const,
      date: DATE,
      syncState: "local" as const,
      system: "base",
      title: "Same-looking run",
      distanceKm: "5",
      durationMin: "25",
      avgPace: "5:00",
      rpe: 6,
      memo: "",
    }
    expect(replaceAllEntries([
      { ...shared, id: "same-looking-1", savedAt: "2026-07-20T09:00:00.000Z" },
      { ...shared, id: "same-looking-2", savedAt: "2026-07-20T09:00:00.000Z" },
    ]).ok).toBe(true)

    render(<LogDetail date={DATE} />)

    const summaries = screen.getAllByRole("button", { name: /훈련 · Same-looking run.+펼쳐보기/u })
    expect(summaries).toHaveLength(2)
    expect(summaries[0]).toHaveAccessibleName(/1번째 기록/u)
    expect(summaries[1]).toHaveAccessibleName(/2번째 기록/u)
  })

  it("keeps a strong-pain warning visible in the compact summary and restores the full review on demand", async () => {
    const user = userEvent.setup()
    expect(replaceAllEntries([
      {
        id: "pain-context-session",
        kind: "post-session" as const,
        date: DATE,
        savedAt: "2026-07-20T09:00:00.000Z",
        syncState: "local" as const,
        system: "base",
        title: "Morning run",
        distanceKm: "5",
        durationMin: "25",
        avgPace: "5:00",
        rpe: 6,
        memo: "",
      },
      {
        id: "painful-evening",
        kind: "evening" as const,
        date: DATE,
        savedAt: "2026-07-20T18:00:00.000Z",
        syncState: "local" as const,
        sleepH: 7,
        sleepQuality: 3,
        weightKg: "",
        restingHr: "",
        painParts: { 무릎: 4 },
        mood: 2,
        note: "회복 점검",
      },
    ].reverse()).ok).toBe(true)

    render(<LogDetail date={DATE} />)

    expect(screen.getByLabelText("훈련 1 · 컨디션·메모 1 기록")).toBeVisible()
    const orderedSummaries = screen.getAllByRole("button", { name: /번째 기록/u })
    expect(orderedSummaries[0]).toHaveAccessibleName(/1번째 기록 · 훈련 · Morning run/u)
    expect(orderedSummaries[1]).toHaveAccessibleName(/2번째 기록 · 컨디션·메모/u)
    const summary = screen.getByRole("button", { name: /컨디션·메모.+기분 무덤덤.+통증 확인.+펼쳐보기/u })
    expect(summary).toBeVisible()
    expect(summary).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("pain-review-persist")).not.toBeVisible()

    await user.click(summary)
    expect(screen.getByTestId("pain-review-persist")).toBeVisible()
    expect(screen.getByText(/지도자·보호자와 꼭 상의/u)).toBeVisible()
  })

  it("hides ambiguous edit actions when stored entries share an id", () => {
    // Given
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const first = {
      id: "duplicate-entry",
      kind: "post-session" as const,
      date: DATE,
      savedAt: "2026-07-20T09:00:00.000Z",
      syncState: "local" as const,
      system: "base",
      title: "First duplicate",
      distanceKm: "5",
      durationMin: "25",
      avgPace: "5:00",
      rpe: 6,
      memo: "",
    }
    expect(replaceAllEntries([first, { ...first, title: "Second duplicate" }]).ok).toBe(true)

    // When
    render(<LogDetail date={DATE} onEditEntry={vi.fn()} />)

    // Then
    expect(screen.queryByTestId("journal-edit-duplicate-entry")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /훈련 · First duplicate.+펼쳐보기/u })).toBeVisible()
    expect(screen.getByRole("button", { name: /훈련 · Second duplicate.+펼쳐보기/u })).toBeVisible()
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("Encountered two children with the same key")
  })
})
