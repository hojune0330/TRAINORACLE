// 가져오기 화면 계약 — 화면이 지켜야 할 안전 약속을 잠근다.
//
// 잠그는 약속:
//  1. 파일을 고르기 전에 원본과 로그인 계정 저장 경계를 안내한다.
//  2. 자동 연동을 되는 척하지 않는다(시점 미약속 안내).
//  3. 읽지 못한 활동 수를 숨기지 않는다(fail-visible).
//  4. 중복으로 보이는 항목은 기본 해제 — 사용자가 켜야 저장된다.
//  5. 고른 것만 저장된다. 저장 전에는 localStorage가 비어 있다.
//  6. RPE·메모는 파일에 없다는 사실과, 가져온 값이 통계에서 빠진다는 사실을 알린다.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImportActivities } from "./ImportActivities"
import { PickStage, SavedStage } from "./import-activities/ImportStages"
import { loadAnalysisEntries, loadEntries } from "../domain/journal-store"
import { JOURNAL_STORAGE_KEY } from "../domain/journal-storage-keys"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const JOURNAL_KEY = JOURNAL_STORAGE_KEY

function tcxLap(startISO: string, meters: number, seconds: number): string {
  return `<Lap StartTime="${startISO}">
    <TotalTimeSeconds>${seconds}</TotalTimeSeconds>
    <DistanceMeters>${meters}</DistanceMeters>
  </Lap>`
}

function tcxFile(laps: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase><Activities>
  ${laps.map((lap) => `<Activity Sport="Running"><Id>2026-07-20T06:00:00Z</Id>${lap}</Activity>`).join("\n")}
</Activities></TrainingCenterDatabase>`
}

function upload(text: string, name = "activity.tcx"): File {
  return new File([text], name, { type: "application/xml" })
}

async function pickFile(user: ReturnType<typeof userEvent.setup>, file: File) {
  const input = screen.getByLabelText(/가져올 운동 파일 선택/u)
  await user.upload(input, file)
}

it("opens the imported facts after a confirmed device save without claiming analysis or exposing a success action on failure", async () => {
  const user = userEvent.setup()
  const summary = vi.fn()
  const view = render(<SavedStage outcome={{ total: 1, saved: 1, failed: 0 }} onOpenSummary={summary} onRestart={() => undefined} />)
  await user.click(screen.getByRole("button", { name: "가져온 기록 보기" }))
  expect(summary).toHaveBeenCalledOnce()
  expect(screen.queryByRole("button", { name: "전체 가져온 기록 분석" })).not.toBeInTheDocument()
  view.rerender(<SavedStage outcome={{ total: 1, saved: 0, failed: 1 }} onOpenSummary={summary} onRestart={() => undefined} />)
  expect(screen.queryByRole("button", { name: "가져온 기록 보기" })).not.toBeInTheDocument()
})

describe("ImportActivities — 고르기 단계", () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await initializeCanonicalJournalFixture()
  })

  it("opens the native picker directly without requiring a provider choice", () => {
    render(<ImportActivities initialMethod="file" />)
    const input = screen.getByLabelText(/가져올 운동 파일 선택/u)
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole("button", { name: "운동 파일 바로 선택" }))
    expect(click).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "파일 준비하기" })).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("group", { name: "기록이 있는 곳 선택" })).toBeNull()
    expect(loadEntries()).toEqual([])
  })

  it.each([
    ["Garmin · 가민", "Garmin 파일 준비", "Garmin Connect"],
    ["COROS · 코로스", "COROS 파일 준비", "TCX"],
    ["애플 건강·삼성 헬스", "건강앱 파일 준비", "전체 ZIP·XML 백업은 아직 읽지 못해요"],
  ])("shows only the chosen %s preparation, keeps direct upload and returns to source choice", (value, title, text) => {
    render(<ImportActivities initialMethod="file" />)
    fireEvent.click(screen.getByRole("button", { name: "파일 준비하기" }))
    fireEvent.click(screen.getByRole("button", { name: value }))
    expect(screen.getByRole("heading", { name: title })).toBeVisible()
    expect(screen.getByRole("heading", { name: title })).toHaveFocus()
    expect(screen.queryByRole("group", { name: "기록이 있는 곳 선택" })).toBeNull()
    expect(screen.getByRole("region", { name: "운동 파일 준비" })).toHaveTextContent(text)
    expect(screen.getByTestId("import-privacy-notice")).toHaveTextContent("원본은 바꾸지 않고 이 기기에서만 읽어요")
    expect(screen.getByRole("button", { name: "운동 파일 바로 선택" })).toBeEnabled()
    expect(screen.queryByRole("textbox", { name: /비밀번호|로그인/ })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "다른 기록 위치" }))
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(screen.getByRole("heading", { name: "어디에 기록이 있나요?" })).toHaveFocus()
    expect(screen.getByRole("group", { name: "기록이 있는 곳 선택" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "준비 안내 닫기" }))
    expect(screen.queryByRole("group", { name: "기록이 있는 곳 선택" })).toBeNull()
    expect(screen.getByRole("button", { name: "파일 준비하기" })).toHaveFocus()
    expect(loadEntries()).toEqual([])
  })

  it("keeps a single screen heading without adding a second heading to the file pick guidance", () => {
    const { container } = render(<ImportActivities initialMethod="file" />)
    const heading = screen.getByRole("heading", { name: "운동 가져오기", level: 1 })

    expect(heading).toHaveClass("app-heading", "app-heading--screen", "app-heading--accent")
    expect(heading.style.fontSize).toBe("")
    expect(heading.style.fontWeight).toBe("")
    expect(container.querySelectorAll(".app-heading--accent")).toHaveLength(1)
    expect(container.querySelector(".contextual-entry-intro h1, .contextual-entry-intro h2")).toBeNull()
    expect(screen.getByTestId("import-privacy-notice")).toBeVisible()
  })

  it("explains unsupported native health XML instead of pretending it was imported", async () => {
    const user = userEvent.setup()
    const { container } = render(<ImportActivities initialMethod="file" />)
    await pickFile(user, upload('<HealthData locale="ko_KR"><Record type="steps" value="100" /></HealthData>', "export.xml"))
    expect(await screen.findByTestId("import-failure")).toHaveTextContent("건강앱 전체 ZIP이나 XML")
    expect(loadEntries()).toEqual([])
    expect(container.querySelector("img")).toBeNull()
  })

  it("keeps decorative file guidance at the first pick only, with file privacy and format actions unchanged", async () => {
    const user = userEvent.setup()
    const { container } = render(<ImportActivities initialMethod="file" />)
    const guide = container.querySelector(".contextual-entry-intro img")

    expect(guide).toHaveAttribute("width", "80")
    expect(guide).toHaveAttribute("alt", "")
    expect(guide).toHaveAttribute("aria-hidden", "true")
    expect(container.querySelectorAll("img")).toHaveLength(1)
    expect(screen.getByTestId("import-privacy-notice")).toBeVisible()
    expect(screen.getByLabelText(/가져올 운동 파일 선택/u)).toHaveAttribute("multiple")
    expect(screen.getByLabelText(/가져올 운동 파일 선택/u)).toHaveAttribute("accept", ".fit,.csv,.json,.tcx,.gpx,.zip,application/zip,application/x-zip-compressed,text/csv,application/json,application/xml,text/xml,application/octet-stream")
    expect(loadEntries()).toEqual([])

    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))
    await waitFor(() => expect(screen.getAllByTestId("import-draft-row")).toHaveLength(1))
    expect(container.querySelector("img")).toBeNull()
    expect(loadEntries()).toEqual([])

    await user.click(screen.getByRole("button", { name: /고른 1건 일지에 저장/u }))
    await waitFor(() => expect(screen.getByTestId("import-saved")).toBeVisible())
    expect(container.querySelector("img")).toBeNull()
    expect(loadEntries()).toHaveLength(1)
  })

  it("leaves reading and failed pick states free of decorative guidance while keeping retry and cancellation available", () => {
    const onCancel = vi.fn()
    const props = { fileInputRef: createRef<HTMLInputElement>(), onFile: vi.fn(), onCancel }
    const view = render(<PickStage {...props} busy failure={null} />)

    expect(view.container.querySelector("img")).toBeNull()
    expect(screen.getByRole("status")).toHaveTextContent("읽는 중…")
    expect(screen.getByRole("button", { name: "가져오기 취소" })).toBeEnabled()
    expect(screen.getByLabelText(/가져올 운동 파일 선택/u)).toBeDisabled()

    view.rerender(<PickStage {...props} busy={false} failure="unreadable" />)
    expect(view.container.querySelector("img")).toBeNull()
    expect(screen.getByRole("alert")).toHaveTextContent("기존 일지는 그대로 있어요.")
    expect(screen.getByLabelText(/가져올 운동 파일 선택/u)).toBeEnabled()
  })

  it("파일을 고르기 전에 기기 내 처리 안내를 보여준다", () => {
    // Given / When
    render(<ImportActivities initialMethod="file" />)

    // Then
    const notice = screen.getByTestId("import-privacy-notice")
    const [title, details] = Array.from(notice.querySelectorAll("div"))
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent(/서버 전송 없이.*저장을 누르면.*이 브라우저에만/u)
    expect(title).toHaveStyle({ fontSize: "var(--fs-caption)" })
    expect(details).toHaveStyle({ fontSize: "var(--fs-body-sm)" })
  })

  it("자동연동 화면을 안내하고 원본 보존 안내를 한 번만 보여준다", async () => {
    // Given / When
    render(<ImportActivities initialMethod="file" />)

    // Then
    const status = screen.getByTestId("oauth-status")
    const help = screen.getByText("자동연동 안내")
    expect(help).toBeVisible()
    expect(help.closest("details")).not.toHaveAttribute("open")
    await userEvent.click(help)
    expect(status).toHaveTextContent(/자동연동에서 연결할 수 있는 워치와 받은 기록/u)
    expect(screen.getAllByText("원본은 바꾸지 않고 이 기기에서만 읽어요")).toHaveLength(1)
    expect(screen.queryByText("파일을 가져와도 워치 앱의 원본 기록은 바뀌지 않아요.")).toBeNull()
    expect(status.textContent ?? "").not.toMatch(/곧 가져올 수 있어요/u)
  })

  it("CSV와 JSON 파일을 선택할 수 있고 저장 전 미리보기를 보여준다", async () => {
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    const input = screen.getByLabelText(/가져올 운동 파일 선택/u)

    expect(input).toHaveAttribute("accept", expect.stringContaining(".csv"))
    expect(input).toHaveAttribute("accept", expect.stringContaining(".json"))

    const json = JSON.stringify([{
      date: "2026-07-28",
      name: "저녁 러닝",
      sport: "running",
      distanceKm: 7,
      durationMin: 35,
    }])
    await pickFile(user, new File([json], "activities.json", { type: "application/json" }))

    expect(await screen.findByText("가져온 달리기")).toBeVisible()
    expect(screen.queryByText("저녁 러닝")).toBeNull()
    expect(loadEntries()).toEqual([])
  })

  it("읽지 못한 파일은 실패를 드러내고 기존 일지를 건드리지 않는다", async () => {
    // Given
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)

    // When
    await pickFile(user, upload("this is not xml at all", "broken.tcx"))

    // Then
    await waitFor(() => expect(screen.getByTestId("import-failure")).toBeVisible())
    expect(screen.getByTestId("import-failure")).toHaveTextContent(/기존 일지는 그대로 있어요/u)
    expect(window.localStorage.getItem(JOURNAL_KEY)).toBeNull()
  })

  it.each([
    ['<?xml version="1.0"?><TrainingCenterDatabase><Activities /></TrainingCenterDatabase>', "일지로 옮길 운동을 찾지 못했어요"],
    ['<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>2026-07-20T06:00:00Z</Id></Activity></Activities></TrainingCenterDatabase>', "운동 날짜와 거리, 시간이 빠져 있지 않은지 확인해 주세요."],
    ["<TrainingCenterDatabase><Activities></TrainingCenterDatabase>", "이 파일을 읽지 못했어요"],
  ])("distinguishes valid empty TCX from malformed XML: %s", async (text, message) => {
    render(<ImportActivities initialMethod="file" />)
    await pickFile(userEvent.setup(), upload(text))
    expect(await screen.findByTestId("import-failure")).toHaveTextContent(message)
    expect(loadEntries()).toEqual([])
  })

  it("큰 파일은 내용을 읽기 전에 거절하고 같은 파일을 다시 고를 수 있게 한다", async () => {
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    const file = upload("small body", "oversized.tcx")
    Object.defineProperty(file, "size", { value: 50 * 1024 * 1024 })
    const read = vi.spyOn(file, "text")

    await pickFile(user, file)

    expect(await screen.findByTestId("import-failure")).toHaveTextContent(/파일이 너무 커요/u)
    expect(read).not.toHaveBeenCalled()
    expect(screen.getByLabelText(/가져올 운동 파일 선택/u)).toHaveValue("")
  })

  it("파일을 읽는 중 취소하면 일지를 건드리지 않는다", async () => {
    class HangingFileReader {
      result: string | ArrayBuffer | null = null
      error: DOMException | null = null
      onload: ((event: ProgressEvent) => void) | null = null
      onerror: ((event: ProgressEvent) => void) | null = null
      onabort: ((event: ProgressEvent) => void) | null = null

      readAsText(): void {}

      abort(): void {
        this.onabort?.(new ProgressEvent("abort"))
      }
    }
    vi.stubGlobal("FileReader", HangingFileReader)
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)

    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))
    await user.click(await screen.findByRole("button", { name: "가져오기 취소" }))

    expect(await screen.findByTestId("import-failure")).toHaveTextContent(/취소했어요/u)
    expect(window.localStorage.getItem(JOURNAL_KEY)).toBeNull()
  })
})

describe("ImportActivities — 확인 단계", () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await initializeCanonicalJournalFixture()
  })

  it("읽은 활동을 목록으로 보여주고, 고르기 전에는 저장 버튼이 잠겨 있다", async () => {
    // Given
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)

    // When
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))

    // Then
    await waitFor(() => expect(screen.getAllByTestId("import-draft-row")).toHaveLength(1))
    expect(screen.getByRole("button", { name: /고른 1건 일지에 저장/u })).toBeEnabled()
    await user.click(screen.getByRole("checkbox"))
    expect(screen.getByRole("button", { name: /저장할 활동을 골라 주세요/u })).toBeDisabled()
  })

  it("읽지 못한 활동 수를 숨기지 않는다", async () => {
    // Given
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    const mixed = tcxFile([
      tcxLap("2026-07-20T06:00:00Z", 10000, 3000),
      tcxLap("", 0, 0),
    ])

    // When
    await pickFile(user, upload(mixed))

    // Then
    await waitFor(() => expect(screen.getByTestId("import-skipped")).toBeVisible())
    expect(screen.getByTestId("import-skipped")).toHaveTextContent(/날짜나 기록을 읽지 못한 운동 1건은 제외했어요. 빠진 값은 추정하지 않아요/u)
  })

  it("중복으로 보이는 활동은 기본 해제 상태로 둔다", async () => {
    // Given — 같은 날 같은 거리의 일지가 이미 있다
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))
    await waitFor(() => expect(screen.getAllByTestId("import-draft-row")).toHaveLength(1))
    await user.click(screen.getByRole("button", { name: /고른 1건 일지에 저장/u }))
    await waitFor(() => expect(screen.getByTestId("import-saved")).toBeVisible())

    // When — 같은 파일을 다시 가져온다
    await user.click(screen.getByRole("button", { name: "파일 더 가져오기" }))
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))

    // Then
    await waitFor(() => expect(screen.getByTestId("import-duplicate-flag")).toBeVisible())
    expect(screen.getByRole("checkbox")).not.toBeChecked()
    expect(screen.getByRole("button", { name: /저장할 활동을 골라 주세요/u })).toBeDisabled()
    expect(loadEntries()).toHaveLength(1)
  })

  it("기존 일지 보완과 새 가져오기 편집 범위 및 통계 제외를 미리 알린다", async () => {
    // Given
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)

    // When
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))

    // Then
    await waitFor(() => expect(screen.getByText(/새 일지는 읽기 전용/u)).toBeVisible())
    expect(screen.getByText(/기존 일지를 보완하면 힘든 정도/u)).not.toBeVisible()
    await user.click(screen.getByRole("button", { name: "수정·분석 범위" }))
    expect(screen.getByText(/기존 일지를 보완하면 힘든 정도/u)).toBeVisible()
    expect(screen.queryByText(/새 일지로 가져온 활동은 현재 읽기 전용이에요/u)).toBeNull()
    expect(screen.getByText(/주간 통계, 추이, 훈련 계획에서 제외해요/u)).toBeVisible()
  })
})

describe("ImportActivities — 저장", () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await initializeCanonicalJournalFixture()
  })

  it("keeps keyboard focus in the result after explicitly excluding a record", async () => {
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 5000, 1500)])))
    await user.selectOptions(await screen.findByRole("combobox", { name: /저장 방식/ }), "exclude")
    screen.getByRole("button", { name: "고른 1건 가져오기에서 제외" }).focus()
    await user.keyboard("{Enter}")
    await waitFor(() => expect(screen.getByRole("region", { name: "가져오기 결과" })).toHaveFocus())
    expect(screen.getByTestId("import-saved")).toHaveTextContent("가져오기 제외 완료")
    expect(loadEntries()).toEqual([])
    await user.tab()
    expect(screen.getByRole("button", { name: "파일 더 가져오기" })).toHaveFocus()
  })

  it("고른 활동만 이 기기 일지에 저장하고 분석에서는 제외한다", async () => {
    // Given
    const user = userEvent.setup()
    const onOpenLog = vi.fn()
    render(<ImportActivities initialMethod="file" onOpenLog={onOpenLog} />)
    const two = tcxFile([
      tcxLap("2026-07-20T06:00:00Z", 10000, 3000),
      tcxLap("2026-07-21T06:00:00Z", 5000, 1500),
    ])
    await pickFile(user, upload(two))
    await waitFor(() => expect(screen.getAllByTestId("import-draft-row")).toHaveLength(2))

    // When — 두 번째만 해제하고 저장
    const boxes = screen.getAllByRole("checkbox")
    await user.click(boxes[1] as HTMLElement)
    await user.click(screen.getByRole("button", { name: /고른 1건 일지에 저장/u }))

    // Then
    await waitFor(() => expect(screen.getByTestId("import-saved")).toBeVisible())
    expect(screen.getByTestId("import-saved")).toHaveTextContent("새 일지 1건 저장")
    expect(screen.getByTestId("import-saved")).not.toHaveTextContent("기존 일지 0건 보완")
    const stored = loadEntries()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.syncState).toBe("local")
    expect(loadAnalysisEntries()).toHaveLength(0)

    // And — 일지로 이동할 수 있다
    await user.click(screen.getByRole("button", { name: "일지에서 확인하기" }))
    expect(onOpenLog).toHaveBeenCalledOnce()
  })

  it("저장한 값은 RPE를 채워 넣지 않는다", async () => {
    // Given
    const user = userEvent.setup()
    render(<ImportActivities initialMethod="file" />)
    await pickFile(user, upload(tcxFile([tcxLap("2026-07-20T06:00:00Z", 10000, 3000)])))
    await waitFor(() => expect(screen.getAllByTestId("import-draft-row")).toHaveLength(1))

    // When
    await user.click(screen.getByRole("button", { name: /고른 1건 일지에 저장/u }))

    // Then
    await waitFor(() => expect(screen.getByTestId("import-saved")).toBeVisible())
    const entry = loadEntries()[0]
    expect(entry?.kind).toBe("post-session")
    expect(entry?.fieldProvenance?.rpe?.provenance).toBe("MISSING")
  })

  it("한 건도 저장하지 못하면 완료라고 말하지 않는다", () => {
    render(<SavedStage outcome={{ saved: 0, failed: 2, total: 2 }} onRestart={() => undefined} />)

    expect(screen.getByTestId("import-saved")).toHaveTextContent("가져오기 실패")
    expect(screen.getByTestId("import-saved")).not.toHaveTextContent("가져오기 완료")
  })

  it("일부만 저장되면 일부 완료라고 말한다", () => {
    render(<SavedStage outcome={{ saved: 1, failed: 1, total: 2 }} onRestart={() => undefined} />)

    expect(screen.getByTestId("import-saved")).toHaveTextContent("일부 완료")
    expect(screen.getByTestId("import-saved")).toHaveTextContent("새 일지 1건 저장")
    expect(screen.getByTestId("import-saved")).not.toHaveTextContent("기존 일지 0건 보완")
  })
})
