import type { ActivityParseIssueCode, ActivityParseResult, ImportedActivity } from "../../domain/import/activity-file"
import { FILE_OBSERVATION_LIMITS } from "../../domain/import/file-observation"
import { ActivityParseCancelled, parseActivityFileAsync } from "../../domain/import/parse-activity-file-async"
import { MAX_IMPORT_FILE_BYTES, readActivityFileBytes } from "./read-file"

const MB = 1024 * 1024
// Limits apply to the entire selection, including nested ZIPs and failed entries.
export const BATCH_LIMITS = {
  archive: 2 * 1024 * MB, nested: 256 * MB, expanded: 512 * MB, directory: 16 * MB,
  entries: 30000, selectedFiles: 1000, archives: 64, activities: FILE_OBSERVATION_LIMITS.activities,
  detailRows: 400000,
} as const
export type BatchSummary = {
  files: number
  failed: number
  oversized: number
  ignored: number
  limited: boolean
}
export type ImportReadResult = ActivityParseResult & { readonly batch?: Readonly<BatchSummary> }
export type ReadProgress = { readonly files: number; readonly activities: number; readonly checking?: boolean }

class BatchLimit extends Error {}
const activityExtension = /\.(fit|tcx|gpx)$/iu
export const isZip = (name: string) => /\.zip$/iu.test(name)

/** No filenames, paths, archive metadata or bytes leave this reader. Each activity
 * goes through the same on-device parser and identity review as a single file. */
export async function readActivityBatch(
  files: readonly File[], signal: AbortSignal, progress: (value: ReadProgress) => void,
): Promise<ImportReadResult> {
  const activities: ImportedActivity[] = []
  const batch: BatchSummary = { files: 0, failed: 0, oversized: 0, ignored: 0, limited: false }
  const issues = new Map<ActivityParseIssueCode, number>()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  let skipped = 0, entries = 0, archives = 0, expanded = 0, detailRows = 0
  const check = () => { if (signal.aborted) throw new ActivityParseCancelled() }
  const report = () => progress({ files: batch.files + batch.failed + batch.oversized, activities: activities.length })
  const reserve = (size: number, limit: number) => {
    if (!Number.isSafeInteger(size) || size < 0 || size > limit) { batch.oversized++; return false }
    expanded += size
    if (expanded > BATCH_LIMITS.expanded) throw new BatchLimit()
    return true
  }
  const parse = async (name: string, bytes: Uint8Array) => {
    check()
    const format = activityExtension.exec(name)?.[1]?.toLowerCase()
    const input = format === "fit" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    const result = await parseActivityFileAsync(input, timeZone, { observations: { gpx: true } }, signal)
    check()
    if (result.format !== format || !result.activities.length || result.activities.some(a => a.observation?.format !== format)) {
      batch.failed++
      return
    }
    for (const activity of result.activities) {
      const detail = activity.observation?.detail
      detailRows += (detail?.samples.length ?? 0) + (detail?.events.length ?? 0) + (detail?.laps.length ?? 0)
    }
    if (activities.length + result.activities.length > BATCH_LIMITS.activities || detailRows > BATCH_LIMITS.detailRows) throw new BatchLimit()
    activities.push(...result.activities)
    skipped += result.skipped
    // Source row numbers restart for each file. Aggregate diagnostics without
    // assigning a source row to an unrelated activity in the combined list.
    for (const issue of result.issues ?? []) issues.set(issue.code, (issues.get(issue.code) ?? 0) + issue.count)
    batch.files++
    report()
    // Give input and cancellation a turn even for stored entries and small XML.
    if (batch.files % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0))
  }
  const failure = (error: unknown) => {
    check()
    if (error instanceof BatchLimit || error instanceof ActivityParseCancelled) throw error
    batch.failed++
    report()
  }
  const unpack = async (blob: Blob, depth: number): Promise<void> => {
    if (++archives > BATCH_LIMITS.archives) throw new BatchLimit()
    const { BlobReader, ZipReader } = await import("@zip.js/zip.js")
    check()
    class BoundedReader extends BlobReader {
      override async readUint8Array(index: number, length: number) {
        check()
        if (length > BATCH_LIMITS.directory) throw new BatchLimit()
        return super.readUint8Array(index, length)
      }
    }
    const reader = new ZipReader(new BoundedReader(blob), {
      useWebWorkers: false,
      // Drop unsafe names before ZIP validation so their clean siblings can
      // still be reviewed. No entry path is ever used to write to a filesystem.
      normalizeFilename(path) {
        const name = path.replaceAll("\\", "/")
        return /(^|\/)(\.\.|\.)(\/|$)|^\/|^[a-z]:|\x00/iu.test(name) ? "__ignored__" : name
      },
    })
    try {
      for await (const entry of reader.getEntriesGenerator()) {
        check()
        if (++entries > BATCH_LIMITS.entries) throw new BatchLimit()
        if (entries % 128 === 0) await new Promise(resolve => setTimeout(resolve, 0))
        if (entry.directory) continue
        const name = entry.filename
        const nested = isZip(name)
        // Garmin's DI_CONNECT export embeds UploadedFiles ZIPs. Leave general
        // account, wellness, and unrelated files unopened, including CSV/JSON.
        if ((!nested && !activityExtension.test(name)) || /(^|\/)(__MACOSX|\._[^/]*)(\/|$)/iu.test(name)
          || /(^|\/)(DI_(?!CONNECT(?:\/|$))[^/]*|[^/]*wellness[^/]*)(\/|$)/iu.test(name)) {
          batch.ignored++
          continue
        }
        if (entry.encrypted || nested && depth >= 2) { batch.failed++; continue }
        if (!reserve(entry.uncompressedSize, nested ? BATCH_LIMITS.nested : MAX_IMPORT_FILE_BYTES)) continue
        try {
          let bytes = 0
          const chunks: Uint8Array<ArrayBuffer>[] = []
          const output = new WritableStream<Uint8Array>({
            write(chunk) {
              check()
              bytes += chunk.byteLength
              if (bytes > entry.uncompressedSize) throw new Error("Invalid ZIP size")
              chunks.push(chunk.slice())
            },
          })
          await entry.getData(output, { signal, checkSignature: true, checkOverlappingEntry: true })
          check()
          if (bytes !== entry.uncompressedSize) throw new Error("Incomplete ZIP entry")
          const content = new Blob(chunks)
          chunks.length = 0
          if (nested) await unpack(content, depth + 1)
          else await parse(name, new Uint8Array(await content.arrayBuffer()))
        } catch (error) { failure(error) }
      }
    } finally { await reader.close() }
  }
  try {
    check()
    if (files.length > BATCH_LIMITS.selectedFiles) throw new BatchLimit()
    for (const file of files) {
      check()
      try {
        if (isZip(file.name)) {
          if (file.size > BATCH_LIMITS.archive) { batch.oversized++; continue }
          await unpack(file, 0)
        } else if (activityExtension.test(file.name)) {
          if (reserve(file.size, MAX_IMPORT_FILE_BYTES)) await parse(file.name, await readActivityFileBytes(file, signal))
        } else batch.ignored++
      } catch (error) { failure(error) }
    }
  } catch (error) {
    if (!(error instanceof BatchLimit)) throw error
    batch.limited = true
  }
  check()
  report()
  return {
    activities, skipped, batch, format: activities[0]?.observation?.format ?? "unknown",
    issues: [...issues].map(([code, count]) => ({ code, count, activityIndex: null })),
  }
}
