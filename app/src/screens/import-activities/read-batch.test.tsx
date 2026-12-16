import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Encoder, Profile, type FileIdMesg, type SessionMesg } from "@garmin/fitsdk"
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { initializeCanonicalJournalFixture } from "../../test/canonical-journal-fixture"
import { loadEntries } from "../../domain/journal-store"
import { ActivityParseCancelled } from "../../domain/import/parse-activity-file-async"
import { ImportActivities } from "../ImportActivities"
import { BATCH_LIMITS, readActivityBatch } from "./read-batch"

const iso = (day: number) => new Date(Date.UTC(2025, 0, day, 5)).toISOString()
function fit(day: number) {
  const encoder = new Encoder(), start = new Date(iso(day))
  const id: FileIdMesg = { type: "activity", manufacturer: "garmin", product: 1, timeCreated: start }
  const session: SessionMesg = { startTime: start, timestamp: new Date(start.getTime() + 60000),
    sport: "running", totalDistance: 200, totalElapsedTime: 60 }
  encoder.onMesg(Profile.MesgNum.FILE_ID!, id)
  encoder.onMesg(Profile.MesgNum.SESSION!, session)
  return new Uint8Array(encoder.close())
}
const tcx = (day: number) => `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>${iso(day)}</Id>
<Lap StartTime="${iso(day)}"><TotalTimeSeconds>60</TotalTimeSeconds><DistanceMeters>200</DistanceMeters></Lap>
</Activity></Activities></TrainingCenterDatabase>`
const gpx = (day: number) => `<gpx><trk><type>running</type><trkseg><trkpt lat="37" lon="127"><time>${iso(day)}</time></trkpt>
<trkpt lat="37.01" lon="127.01"><time>${new Date(Date.parse(iso(day)) + 60000).toISOString()}</time></trkpt></trkseg></trk></gpx>`
async function zip(entries: Record<string, Uint8Array | string>) {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  for (const [path, contents] of Object.entries(entries)) {
    await writer.add(path, new Uint8ArrayReader(typeof contents === "string" ? new TextEncoder().encode(contents) : contents))
  }
  return new Uint8Array(await writer.close())
}
const read = (files: File[]) => readActivityBatch(files, new AbortController().signal, vi.fn())
beforeEach(async () => { localStorage.clear(); await initializeCanonicalJournalFixture() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it("reads 100 FITs inside a Garmin export, skips unrelated and invalid data, and never saves during review", async () => {
  const inner = await zip(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`private-${i}.FIT`, fit(i + 1)])))
  const outer = await zip({
    "DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0.zip": inner,
    "DI_CONNECT/private-profile.json": "private-name",
    "DI_CONNECT/bad.fit": "broken", "DI_CONNECT/health.csv": "private-health",
    "DI_CONNECT/other.zip": "corrupt", "DI_CONNECT/wellness.fit": fit(120),
  })
  const progress = vi.fn()
  const result = await readActivityBatch([new File([outer], "private-name.ZIP")], new AbortController().signal, progress)
  expect(result.batch).toEqual({ files: 100, failed: 2, oversized: 0, ignored: 3, limited: false })
  expect(result.activities).toHaveLength(100)
  expect(new Set(result.activities.map(row => row.observation?.sourceObservationKey)).size).toBe(100)
  expect(result.activities[0]?.observation).toMatchObject({ format: "fit", distanceMeters: 200 })
  expect(JSON.stringify([result, progress.mock.calls])).not.toContain("private-")
  expect(progress).toHaveBeenCalledWith({ files: 50, activities: 50 })
  expect(loadEntries()).toHaveLength(0)
}, 30000)

it("reviews ZIP and loose files together, keeps mixed provenance on save and flags repeats", async () => {
  const archive = await zip({ "nested/one.fit": fit(1), "invalid.gpx": "broken", "other.txt": "private" })
  const files = [new File([archive], "all.zip"), new File([tcx(2)], "two.tcx"), new File([gpx(3)], "three.gpx"),
    new File([tcx(1)], "cross-format.tcx"), new File([fit(1)], "one-again.fit")]
  render(<ImportActivities initialMethod="file" />)
  const pick = () => fireEvent.change(screen.getByLabelText("가져올 운동 파일 선택"), { target: { files } })
  pick()
  expect(await screen.findByTestId("batch-summary", {}, { timeout: 6000 })).toHaveTextContent("읽지 못한 파일 1개")
  expect(screen.getAllByRole("checkbox").map(node => (node as HTMLInputElement).checked)).toEqual([true, true, true, false, false])
  expect(loadEntries()).toHaveLength(0)
  fireEvent.click(screen.getByRole("button", { name: "전체 해제" }))
  expect(screen.getByRole("button", { name: "저장할 활동을 골라 주세요" })).toBeDisabled()
  fireEvent.click(screen.getByRole("button", { name: "새 운동만 선택" }))
  fireEvent.click(screen.getByRole("button", { name: "자동연동" }))
  fireEvent.click(screen.getByRole("button", { name: "파일 가져오기" }))
  fireEvent.click(screen.getByRole("button", { name: "고른 3건 일지에 저장" }))
  expect(await screen.findByTestId("import-saved")).toHaveTextContent("새 일지 3건 저장")
  expect(loadEntries().map(row => row.kind === "post-session" && row.fileObservation?.format).sort()).toEqual(["fit", "gpx", "tcx"])
  fireEvent.click(screen.getByRole("button", { name: "파일 더 가져오기" }))
  pick()
  await screen.findByTestId("batch-summary", {}, { timeout: 6000 })
  expect(screen.getAllByRole("checkbox").every(node => !(node as HTMLInputElement).checked)).toBe(true)
  expect(loadEntries()).toHaveLength(3)
}, 20000)

it("aborts during extraction and rejects oversized files before reading", async () => {
  const archive = await zip({ "one.tcx": tcx(1), "two.tcx": tcx(2) })
  const controller = new AbortController()
  await expect(readActivityBatch([new File([archive], "one.zip")], controller.signal,
    () => controller.abort())).rejects.toBeInstanceOf(ActivityParseCancelled)
  const huge = new File(["not read"], "huge.zip")
  Object.defineProperty(huge, "size", { value: BATCH_LIMITS.archive + 1 })
  const slice = vi.spyOn(huge, "slice")
  expect((await read([huge])).batch?.oversized).toBe(1)
  expect(slice).not.toHaveBeenCalled()
  expect((await read(Array(BATCH_LIMITS.selectedFiles + 1).fill(huge))).batch?.limited).toBe(true)
  expect(loadEntries()).toHaveLength(0)
})

it("skips traversal, malformed archives and non-activity formats, including renamed data", async () => {
  const archive = await zip({ "../unsafe.tcx": tcx(2), "wrong.gpx": tcx(3), "ok.tcx": tcx(4), "summary.json": "[]" })
  const result = await read([new File([archive], "safe.zip"), new File(["broken"], "bad.zip")])
  expect(result.activities).toHaveLength(1)
  expect(result.activities[0]?.observation?.startedAt).toBe(iso(4))
  expect(result.batch).toMatchObject({ failed: 2, ignored: 2 })
})

it("visibly warns on a partial archive at the shared nested ZIP limit, before and after saving", async () => {
  const empty = await zip({})
  const archive = await zip({
    "first.tcx": tcx(1),
    ...Object.fromEntries(Array.from({ length: BATCH_LIMITS.archives }, (_, i) => [`part-${i}.zip`, empty])),
    "over-limit.tcx": tcx(2),
  })
  render(<ImportActivities initialMethod="file" />)
  fireEvent.change(screen.getByLabelText("가져올 운동 파일 선택"), {
    target: { files: [new File([archive], "many.zip")] },
  })
  expect(await screen.findByTestId("batch-summary", {}, { timeout: 6000 })).toHaveTextContent("일부만 읽었어요")
  expect(screen.getAllByTestId("import-draft-row")).toHaveLength(1)
  expect(loadEntries()).toHaveLength(0)
  fireEvent.click(screen.getByRole("button", { name: "고른 1건 일지에 저장" }))
  expect(await screen.findByTestId("import-saved")).toHaveTextContent("일부만 읽었어요")
  expect(loadEntries()).toHaveLength(1)
}, 15000)
