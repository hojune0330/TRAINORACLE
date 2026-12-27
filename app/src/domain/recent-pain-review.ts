import type { AnalysisJournalEntry } from "./safe-export"
import { memoPurposeOf, MEMO_PURPOSE, type JournalEntry } from "./journal-schema"
import { assessPurposeScopedMemo } from "../safety/memo-safety"
import { journalBodyMetadataNeedsReview, journalPainPartsForSafety, painLevelsRequireReview } from "./body-part-metadata"
import { isoShift } from "./dates"
import { linkedAfterActivation } from "./execution-replan-source"
import { parsePlanBetaState } from "./plan-beta-schema"
import { resolveCurrentPlannedSession } from "./planned-session-link"

// This is a same-day prompt, not evidence that a planned session was performed.
// Only direct structured answers qualify. Never read text or infer pain from a device.
export function hasTodaySessionReview(entries: readonly JournalEntry[], today: string): boolean {
  return entries.some(entry => entry.kind === "post-session" && entry.date === today && (
    (entry.fieldProvenance?.painCheckStatus?.provenance === "EXPLICIT" && entry.painCheckStatus === "SIGNAL_REPORTED") ||
    (entry.fieldProvenance?.painParts?.provenance === "EXPLICIT" && painLevelsRequireReview(journalPainPartsForSafety(entry)))
  ))
}

export function recentPainReviewDates(entries: readonly AnalysisJournalEntry[], today: string): readonly string[] {
  const from = isoShift(today, -13)
  // Pain written in a workout log counts the same as pain written in the evening.
  const dates = entries
    .filter(entry => entry.kind !== "race" && entry.date >= from && entry.date <= today && painLevelsRequireReview(entry.painParts ?? {}))
    .map(entry => entry.date)
  return [...new Set(dates)].sort().reverse()
}

export function needsBodyCheck(entry: JournalEntry): boolean {
  return journalBodyMetadataNeedsReview(entry) || ((entry.kind === "evening" || entry.kind === "post-session")
    && painLevelsRequireReview(journalPainPartsForSafety(entry)))
}

// One safety gate for planning and feedback. Check purpose before touching
// a note. Only the stop, not the text or its interpretation, may reach coaching.
export function recentReviewSignal(entries: readonly JournalEntry[], today: string,
  readOriginals?: () => { readonly plans: readonly unknown[]; readonly missingOriginals?: number } | null) {
  const from = isoShift(today, -13)
  const linked = []
  for (const entry of entries) {
    if (!(entry.date >= from && entry.date <= today)) continue
    if (needsBodyCheck(entry)) return { kind: "journal", date: entry.date, item: "body" } as const
    if (readOriginals && entry.kind === "post-session" && entry.painCheckStatus === "SIGNAL_REPORTED"
      && entry.fieldProvenance?.painCheckStatus?.provenance === "EXPLICIT"
      && entry.fieldProvenance?.plannedSessionLink?.provenance === "EXPLICIT"
      && entry.plannedSessionLink?.plannedDate === entry.date) linked.push(entry.plannedSessionLink)
    if (memoPurposeOf(entry) !== MEMO_PURPOSE.analyzableTrainingNote) continue
    const note = entry.kind === "evening" ? entry.note : entry.memo
    if (assessPurposeScopedMemo(note, entry.memoPurpose)?.blocksPlanGeneration) {
      return { kind: "journal", date: entry.date, item: "memo" } as const
    }
  }
  if (hasTodaySessionReview(entries, today)) return { kind: "journal", date: today, item: "body" } as const
  // Archiving a plan does not clear a directly reported signal. Resolve the
  // original occurrence, not just the calendar day. No archive read otherwise.
  if (!readOriginals || !linked.length) return null
  const originals = readOriginals()
  if (!originals) return { kind: "uncertain" } as const
  let incomplete = !!originals.missingOriginals
  for (const original of originals.plans) {
    const plan = parsePlanBetaState(original)
    if (!plan) incomplete = true
    if (plan?.version !== 3) continue
    for (const link of linked) {
      if (linkedAfterActivation(plan, link.linkedAt) && resolveCurrentPlannedSession(plan, link)) {
        return { kind: "journal", date: link.plannedDate, item: "body" } as const
      }
    }
  }
  return incomplete ? { kind: "uncertain" } as const : null
}
