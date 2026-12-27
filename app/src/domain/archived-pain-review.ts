import { z } from "zod"
import { accountPlansEnabled } from "./account/account-plan-service"
import { accountScopedStorageKey } from "./account/local-account-scope"
import { journalNeedsCyclePainReview } from "./body-part-metadata"
import { isoShift } from "./dates"
import { resolveExecutionReplanSource } from "./execution-replan-source"
import type { JournalEntry } from "./journal-schema"
import { loadEntriesForPlanSafety } from "./journal-store"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { readArchivedOriginalPlans } from "./plan-beta-store"
import { retainedLimitSource } from "./retained-cycle-limit"

// A mark on the current plan can be corrected there. Once that plan is archived
// it is read-only, so the runner's answer is kept apart from the original mark.
export const ARCHIVED_PAIN_ANSWERS_KEY = "trainoracle.archived-pain-answers.v1"
export type ArchivedPainAnswer = "RECOVERED" | "MISTAKE"
export type ArchivedPainSignal = { readonly id: string; readonly date: string }

const answersSchema = z.array(z.object({
  signal: z.string().min(1), answer: z.enum(["RECOVERED", "MISTAKE"]), answeredAt: z.iso.datetime(),
}).strict())

type Progress = PlanBetaStateV3["progress"][number]
const markId = (plan: PlanBetaStateV3, p: Progress) => ["plan", plan.generatedAt, plan.activePlan.candidateId, p.sessionDay, p.sessionSlot].join("|")
// A later edit of the entry is a new report and needs a new answer.
const entryId = (entry: JournalEntry) => ["journal", entry.id, entry.savedAt].join("|")

/** Unreadable answers clear nothing. The question is asked again. */
function readAnswers() {
  try {
    const raw = localStorage.getItem(accountScopedStorageKey(ARCHIVED_PAIN_ANSWERS_KEY))
    const parsed = raw === null ? null : answersSchema.safeParse(JSON.parse(raw))
    return parsed?.success ? parsed.data : []
  } catch { return [] }
}

/** Old journal pain matters only while it holds a reduced plan. A recent entry has its own 14-day check. */
function heldEntries(plans: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  const sources = [...new Set(plans.map(p => p.intake.trainingFocus))]
    .flatMap(focus => retainedLimitSource(plans, focus) ?? [])
  return entries.filter(entry => entry.kind === "post-session" && entry.plannedSessionLink && journalNeedsCyclePainReview(entry)
    && sources.some(source => resolveExecutionReplanSource(source, entry.plannedSessionLink, plans)))
}

/** Every unanswered pain report from archived plans, newest first. Plan purpose and size make no difference. */
export function unansweredArchivedPain(): readonly ArchivedPainSignal[] {
  const archive = readArchivedOriginalPlans()
  if (archive.kind !== "loaded") return []
  const plans = archive.plans.filter((p): p is PlanBetaStateV3 => p.version === 3)
  const marks = plans.flatMap(plan => plan.progress.filter(p => p.state === "PAIN_CHECKIN").map(p => ({ id: markId(plan, p),
    date: isoShift(plan.intake.startDate ?? plan.generatedAt.slice(0, 10), p.sessionDay - 1) })))
  const journal = loadEntriesForPlanSafety()
  const held = journal.status === "complete" ? heldEntries(plans, journal.entries).map(e => ({ id: entryId(e), date: e.date })) : []
  const answered = new Set(readAnswers().map(a => a.signal))
  return [...marks, ...held].filter(s => !answered.has(s.id)).sort((a, b) => b.date.localeCompare(a.date))
}

export function answerArchivedPain(signals: readonly ArchivedPainSignal[], answer: ArchivedPainAnswer, now = new Date()): boolean {
  try {
    const ids = new Set(signals.map(s => s.id)), answeredAt = now.toISOString()
    const next = JSON.stringify([...readAnswers().filter(a => !ids.has(a.signal)), ...[...ids].map(signal => ({ signal, answer, answeredAt }))])
    const key = accountScopedStorageKey(ARCHIVED_PAIN_ANSWERS_KEY)
    localStorage.setItem(key, next)
    return localStorage.getItem(key) === next
  } catch { return false }
}

/** Copies for one decision. Stored plans and entries keep the original report, and effort still counts.
 * The account server cannot see these answers yet, so a signed-in reduced plan stays on hold. */
export function withArchivedPainAnswers(plans: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  const answered = new Set(readAnswers().map(a => a.signal))
  if (!answered.size || accountPlansEnabled()) return { plans, entries }
  return {
    plans: plans.map(plan => plan.progress.some(p => p.state === "PAIN_CHECKIN" && answered.has(markId(plan, p)))
      ? { ...plan, progress: plan.progress.filter(p => p.state !== "PAIN_CHECKIN" || !answered.has(markId(plan, p))) } : plan),
    entries: entries.map((entry): JournalEntry => {
      if (entry.kind !== "post-session" || !answered.has(entryId(entry))) return entry
      const { bodyPartMetadata: _parts, painParts: _pain, ...rest } = entry
      return { ...rest, painCheckStatus: "NO_SIGNAL_REPORTED" }
    }),
  }
}
