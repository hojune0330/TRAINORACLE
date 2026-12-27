import { z } from "zod"
import type { JournalEntry } from "./journal-schema"
import type { PlanBetaStateV3 } from "./plan-beta-schema"

// Shared with the account server. Keep storage and screen code out of this file.
export const archivedPainAnswerSchema = z.object({
  signal: z.string().min(1).max(500), answer: z.enum(["RECOVERED", "MISTAKE"]), answeredAt: z.iso.datetime(),
}).strict()
export type ArchivedPainAnswerRecord = z.infer<typeof archivedPainAnswerSchema>
export const MAX_ARCHIVED_PAIN_ANSWERS = 64

type Progress = PlanBetaStateV3["progress"][number]
export const planPainSignal = (plan: PlanBetaStateV3, p: Pick<Progress, "sessionDay" | "sessionSlot">) =>
  ["plan", plan.generatedAt, plan.activePlan.candidateId, p.sessionDay, p.sessionSlot].join("|")
// A later edit of the entry is a new report and needs a new answer.
export const journalPainSignal = (entry: Pick<JournalEntry, "id" | "savedAt">) => ["journal", entry.id, entry.savedAt].join("|")

/** A new plan carries the answers given before it, so every device and the server can read them. */
export const carriedPainAnswers = (plans: readonly PlanBetaStateV3[]) => plans.flatMap(p => p.archivedPainAnswers ?? [])

/** Copies for one decision. The marks and entries themselves are never rewritten. */
export function plansWithPainAnswers(plans: readonly PlanBetaStateV3[], answers: readonly ArchivedPainAnswerRecord[]) {
  const answered = new Set(answers.map(a => a.signal))
  const open = (plan: PlanBetaStateV3, p: Progress) => p.state !== "PAIN_CHECKIN" || !answered.has(planPainSignal(plan, p))
  return plans.map(plan => plan.progress.every(p => open(plan, p)) ? plan
    : { ...plan, progress: plan.progress.filter(p => open(plan, p)) })
}

export function entriesWithPainAnswers<T extends JournalEntry>(entries: readonly T[], answers: readonly ArchivedPainAnswerRecord[]): T[] {
  const answered = new Set(answers.map(a => a.signal))
  return entries.map(entry => {
    if (entry.kind !== "post-session" || !answered.has(journalPainSignal(entry))) return entry
    const { bodyPartMetadata: _parts, painParts: _pain, ...rest } = entry
    return { ...rest, painCheckStatus: "NO_SIGNAL_REPORTED" } as T
  })
}
