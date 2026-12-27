import { MEMO_PURPOSE, memoPurposeOf } from "../../domain/journal-schema"
import { summarizeIntensityAssessment } from "../../domain/intensity-assessment"
import type { JournalEntry, RaceEntry } from "../../domain/journal-store"
import { IntensitySummaryPanel } from "./IntensitySummaryPanel"
import { ExerciseLogSummary } from "./ExerciseLogEditor"

export function SavedMemo({
  entry,
  text,
  fontSize,
  reportedRpeVisible = false,
}: {
  readonly entry: JournalEntry
  readonly reportedRpeVisible?: boolean
  readonly text: string
  readonly fontSize: number
}) {
  const intensitySummary = entry.kind === "post-session"
    ? summarizeIntensityAssessment(entry.intensityAssessment, entry.rpe)
    : null
  const purpose = memoPurposeOf(entry)
  const purposeLabel = purpose === MEMO_PURPOSE.privateSelfOnly
    ? "나만의 메모예요. 분석하지 않아요."
    : "분석에 써도 되는 훈련 메모예요."

  return (
    <>
      {intensitySummary !== null && !(entry.kind === "post-session"
        && reportedRpeVisible
        && intensitySummary.coverage === "SUBJECTIVE_ONLY" && intensitySummary.plannedRpe === undefined
        && intensitySummary.reportedRpe === entry.rpe) && <IntensitySummaryPanel summary={intensitySummary} />}
      {entry.kind === "post-session" && <ExerciseLogSummary log={entry.exerciseLog} />}
      {text !== "" && (
        <div style={{ marginTop: 12, borderTop: "1px dashed var(--paper-edge)", paddingTop: 10 }}>
          <div style={{ font: "500 14px/1.4 var(--sans)", color: "var(--ink-2)", marginBottom: 5 }}>
            {purposeLabel}
          </div>
          <div className="hand" style={{ fontSize, lineHeight: 1.45, color: "var(--ink-blue)" }}>
            {text}
          </div>
        </div>
      )}
    </>
  )
}

export function RaceSelfCheckSummary({ entry }: { readonly entry: RaceEntry }) {
  const pace = entry.goalPace === undefined ? null : formatPace(entry.goalPace.secondsPerKm)
  const items: Array<readonly [string, string]> = []
  if (entry.tension !== undefined) items.push(["긴장도", `${entry.tension}/10`])
  if (entry.condition !== undefined) items.push(["컨디션", `${entry.condition}/5`])
  if (pace !== null) items.push(["목표 페이스", pace])
  if (entry.mood !== undefined) items.push(["감정", `${entry.mood}/5`])
  if (items.length === 0) return null

  return (
    <dl style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 0, margin: "12px 0 0", borderTop: "1px solid var(--ink)", borderBottom: "1px solid var(--ink)" }}>
      {items.map(([label, value]) => (
        <div key={label} style={{ padding: "9px 8px", minWidth: 0 }}>
          <dt style={{ fontFamily: "var(--mono)", fontSize: "calc(8.5 * var(--app-px, 1px))", color: "var(--ink-3)" }}>{label}</dt>
          <dd style={{ margin: "3px 0 0", fontFamily: "var(--mono)", fontSize: "calc(12 * var(--app-px, 1px))", color: "var(--ink)", overflowWrap: "anywhere" }}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function formatPace(secondsPerKm: number): string {
  const minutes = Math.floor(secondsPerKm / 60)
  const seconds = String(secondsPerKm % 60).padStart(2, "0")
  return `${minutes}분 ${seconds}초/km`
}
