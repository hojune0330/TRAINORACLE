import { z } from "zod"
import { accountScopedStorageKey } from "./account/local-account-scope"
import { archivedPainAnswerSchema, carriedPainAnswers, entriesWithPainAnswers, journalPainSignal, MAX_ARCHIVED_PAIN_ANSWERS,
  planPainSignal, plansWithPainAnswers, type ArchivedPainAnswerRecord } from "./archived-pain-answers"
import { journalNeedsCyclePainReview } from "./body-part-metadata"
import { isoShift } from "./dates"
import { resolveExecutionReplanSource } from "./execution-replan-source"
import type { JournalEntry } from "./journal-schema"
import { loadEntriesForPlanSafety } from "./journal-store"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { loadVersionedPlanBetaState, readArchivedOriginalPlans } from "./plan-beta-store"
import { retainedLimitSource } from "./retained-cycle-limit"

// A mark on the current plan can be corrected there. Once that plan is archived
// it is read-only, so the runner's answer is kept apart from the original mark.
export const ARCHIVED_PAIN_ANSWERS_KEY = "trainoracle.archived-pain-answers.v1"
export type ArchivedPainAnswer = "RECOVERED" | "MISTAKE"
export type ArchivedPainSignal = { readonly id: string; readonly date: string }

const answersSchema = z.array(archivedPainAnswerSchema)

/** Unreadable answers clear nothing. The question is asked again. */
function readAnswers(): ArchivedPainAnswerRecord[] {
  try {
    const raw = localStorage.getItem(accountScopedStorageKey(ARCHIVED_PAIN_ANSWERS_KEY))
    const parsed = raw === null ? null : answersSchema.safeParse(JSON.parse(raw))
    return parsed?.success ? parsed.data : []
  } catch { return [] }
}

/** Answers kept on this device, and those that came with a saved plan from any device. */
function knownAnswers(archived: readonly PlanBetaStateV3[]) {
  const current = loadVersionedPlanBetaState()
  return [...readAnswers(), ...carriedPainAnswers(current?.version === 3 ? [current, ...archived] : archived)]
}

/** Only answers about plans that still exist travel with the next plan, newest first. */
export function answersForNextPlan(): { archivedPainAnswers?: ArchivedPainAnswerRecord[] } {
  const archive = readArchivedOriginalPlans()
  if (archive.kind !== "loaded") return {}
  const plans = archive.plans.filter((p): p is PlanBetaStateV3 => p.version === 3)
  const journal = loadEntriesForPlanSafety()
  const live = new Set([
    ...plans.flatMap(plan => plan.progress.filter(p => p.state === "PAIN_CHECKIN").map(p => planPainSignal(plan, p))),
    ...(journal.status === "complete" ? journal.entries.map(journalPainSignal) : []),
  ])
  const bySignal = new Map(knownAnswers(plans).filter(a => live.has(a.signal)).map(a => [a.signal, a]))
  const answers = [...bySignal.values()].sort((a, b) => b.answeredAt.localeCompare(a.answeredAt)).slice(0, MAX_ARCHIVED_PAIN_ANSWERS)
  return answers.length ? { archivedPainAnswers: answers } : {}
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
  const marks = plans.flatMap(plan => plan.progress.filter(p => p.state === "PAIN_CHECKIN").map(p => ({ id: planPainSignal(plan, p),
    date: isoShift(plan.intake.startDate ?? plan.generatedAt.slice(0, 10), p.sessionDay - 1) })))
  const journal = loadEntriesForPlanSafety()
  const held = journal.status === "complete" ? heldEntries(plans, journal.entries).map(e => ({ id: journalPainSignal(e), date: e.date })) : []
  const answered = new Set(knownAnswers(plans).map(a => a.signal))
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

/** For one decision. Effort still counts, and stored plans and entries keep the original report. */
export function withArchivedPainAnswers(plans: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  const answers = knownAnswers(plans)
  return { plans: plansWithPainAnswers(plans, answers), entries: entriesWithPainAnswers(entries, answers) }
}
