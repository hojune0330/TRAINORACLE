import type { JournalEntry } from "./journal-schema"
import { ENERGY_SYSTEM_META, journalSystemToEnergySystem } from "./energy-system-taxonomy"

/** A reserved date is neither a prescribed rest day nor a recorded workout. */
export const TEAM_TRAINING_LABEL = "팀 훈련"

export type CalendarTrainingTone = "race" | "main" | "neural" | "base" | "recovery" | "off" | "unknown" | "journal"
export type CalendarTrainingMarkData = {
  readonly tone: CalendarTrainingTone
  readonly label: string
  readonly slot?: string
  readonly componentCue?: string
  /** Number of journal entries represented by a display-only group. */
  readonly recordCount?: number
  /** What the runner wrote down, for the picture only. It never changes the tone or the label. */
  readonly record?: { readonly effort?: number; readonly amount?: string }
}

/** Display existing roles only; do not infer training intensity from energy intent. */
export function plannedCalendarTone(session: { readonly role: string; readonly plannedEnergyIntent?: string }): CalendarTrainingTone {
  if (session.role === "REST" || session.role === "OFF") return "off"
  if (session.role === "QUALITY" || session.role === "MAIN") return "main"
  if (session.role === "REC" || (session.role === "EASY" && session.plannedEnergyIntent === "RECOVERY_INTENT")) return "recovery"
  if (session.role === "BASE" || (session.role === "EASY" && session.plannedEnergyIntent === "BASE_INTENT")) return "base"
  return "unknown"
}

export const CALENDAR_TRAINING_LABELS: Readonly<Record<CalendarTrainingTone, string>> = {
  race: "경기", main: "주요", neural: "플라이오", base: "기본", recovery: "회복",
  off: "휴식", unknown: "훈련", journal: "컨디션·메모",
}

/** Distance first, then time, exactly as written. An unanswered effort stays unanswered. */
function writtenRecord({ distanceKm, durationMin, rpe }: Extract<JournalEntry, { kind: "post-session" }>): Pick<CalendarTrainingMarkData, "record"> {
  const amount = distanceKm.trim() ? `${distanceKm.trim()}km` : durationMin.trim() ? `${durationMin.trim()}분` : undefined
  const effort = rpe >= 1 && rpe <= 10 ? rpe : undefined
  return amount || effort ? { record: { ...(effort && { effort }), ...(amount && { amount }) } } : {}
}

/** No title, memo, health value, or planned-session link is read by this projection. */
export function journalCalendarMarks(entry: JournalEntry): readonly CalendarTrainingMarkData[] {
  if (entry.kind === "race") return [{ tone: "race", label: entry.stage === "pre" ? "경기 전" : "경기 결과" }]
  if (entry.kind === "evening") return [{ tone: "journal", label: CALENDAR_TRAINING_LABELS.journal }]
  if (entry.activityOutcome === "RESTED") return [{ tone: "off", label: "휴식 기록" }]
  if (entry.activityOutcome === "SKIPPED") return [{ tone: "unknown", label: "건너뜀" }]
  const slot = entry.activitySlot === "AM" ? "오전" : entry.activitySlot === "PM" ? "오후" : undefined
  const components = [
    ...(entry.exerciseLog?.components ?? []),
    ...(entry.fieldProvenance?.objectiveComponents?.provenance === "EXPLICIT" ? entry.intensityAssessment?.objectiveComponents ?? [] : []),
  ]
  const hasPlyometric = components.some(component => component.kind === "PLYOMETRIC")
  const record = writtenRecord(entry)
  const onlyPlyometric = hasPlyometric && components.every(component => component.kind === "PLYOMETRIC")
  const system = entry.fieldProvenance?.system?.provenance === "EXPLICIT" ? journalSystemToEnergySystem(entry.system) : null
  // One journal entry is one visual record, even when it contains several activities.
  if (system !== null) {
    return [{ tone: system === "BASE" ? "base" : system === "RECOVERY" ? "recovery" : "unknown",
      label: system === "BASE" ? "기본" : system === "RECOVERY" ? "회복" : ENERGY_SYSTEM_META[system].code,
      slot, ...(hasPlyometric ? { componentCue: "플라이오 포함" } : {}), ...record }]
  }
  if (onlyPlyometric) return [{ tone: "neural", label: "플라이오", slot, ...record }]
  return [{ tone: "unknown", label: "훈련", slot, ...(hasPlyometric ? { componentCue: "플라이오 포함" } : {}), ...record }]
}

export function calendarMarksDescription(marks: readonly CalendarTrainingMarkData[]): string {
  return marks.map(mark => [mark.slot, mark.label, mark.componentCue, mark.record?.amount,
    mark.record?.effort && `힘든 정도 ${mark.record.effort}`,
    mark.recordCount && mark.recordCount > 1 ? `기록 ${mark.recordCount}개` : undefined].filter(Boolean).join(" ")).join(" · ")
}

/** Group identical visible journal classifications only. Each entry is counted
 * once; source entries, their ordering and the individual reader stay untouched. */
export function groupJournalCalendarMarks(entries: readonly JournalEntry[]): readonly CalendarTrainingMarkData[] {
  const grouped = new Map<string, CalendarTrainingMarkData>()
  for (const entry of entries) {
    const rawSlot = entry.kind === "post-session" ? entry.activitySlot : undefined
    const entryKeys = new Set<string>()
    for (const source of journalCalendarMarks(entry)) {
      const mark = source
      const key = JSON.stringify([entry.date, entry.kind, rawSlot, mark.slot, mark.tone, mark.label, mark.componentCue, mark.record])
      if (entryKeys.has(key)) continue
      entryKeys.add(key)
      const previous = grouped.get(key)
      grouped.set(key, { ...mark, recordCount: (previous?.recordCount ?? 0) + 1 })
    }
  }
  return [...grouped.values()]
}
