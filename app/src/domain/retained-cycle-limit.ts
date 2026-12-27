import { aboveReducedLimit, needsCyclePainReview } from "./cycle-effort"
import { cycleChange, isVerifiedSameCycleChange, resolveExecutionReplanSource } from "./execution-replan-source"
import type { JournalEntry } from "./journal-schema"
import { sameStoredContent, type PlanBetaStateV3 } from "./plan-beta-schema"
import { collectPlanJournalEvidence } from "./plan-journal-evidence"
import { createPlannedSessionLogDraft } from "./planned-session-link"

// Edits keep generatedAt. Only a verified receipt supersedes an earlier
// snapshot, never archive order, a shared date or a recurring candidate ID.
function latestFrames(states: readonly PlanBetaStateV3[], focus: PlanBetaStateV3["intake"]["trainingFocus"]) {
  const eligible = states.filter(s => s.intake.trainingFocus === focus && s.activePlan.selectionActor === "SELF")
  const latest = Math.max(...eligible.map(s => Date.parse(s.generatedAt)).filter(Number.isFinite))
  const tied = eligible.filter(s => Date.parse(s.generatedAt) === latest)
  return tied.filter(before => !tied.some(after => cycleChange(after)?.baseCandidateId === before.activePlan.candidateId
    && isVerifiedSameCycleChange(before, after)))
}

export function retainedLimitSource(states: readonly PlanBetaStateV3[], focus: PlanBetaStateV3["intake"]["trainingFocus"]) {
  return latestFrames(states, focus).find(value => {
    const mains = value.activePlan.sessions.filter(s => s.role === "QUALITY")
    return mains.length >= 2 && mains.every(s => s.plannedEnergyIntent === mains[0]!.plannedEnergyIntent
      && s.prescription.kind === "RPE_TIME_RANGE" && s.prescription.catalogWorkout?.catalogId.endsWith("-LOWER"))
  })
}

// A rejected link to a different week must not lock this one. Include older
// session IDs only while the same main survives every verified revision.
function unresolvedMain(source: PlanBetaStateV3, states: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  const ids = new Set<string>()
  let current = source
  let mains = source.activePlan.sessions.filter(s => s.role === "QUALITY")
  for (let i = 0; i <= states.length && mains.length; i++) {
    for (const main of mains) {
      const draft = createPlannedSessionLogDraft(current, main, current.generatedAt)
      if (draft) ids.add(draft.link.plannedSessionId)
    }
    const receipt = cycleChange(current)
    if (!receipt) break
    const prior = states.find(s => s.activePlan.candidateId === receipt.baseCandidateId && isVerifiedSameCycleChange(s, current))
    if (!prior) return true
    mains = mains.filter(main => prior.activePlan.sessions.some(s =>
      s.day === main.day && s.slot === main.slot && sameStoredContent(main, s)))
    current = prior
  }
  return entries.some(entry => {
    const link = entry.kind === "post-session" && entry.plannedSessionLink
    return link && ids.has(link.plannedSessionId) &&
      (entry.date !== link.plannedDate || !resolveExecutionReplanSource(source, link, states))
  })
}

export function retainedLimitReview(source: PlanBetaStateV3, states: readonly PlanBetaStateV3[], entries: readonly JournalEntry[]) {
  // Independent frames tied for the latest selection cannot clear each other's hold.
  const latest = latestFrames(states, source.intake.trainingFocus)
  if (latest.length !== 1 || !sameStoredContent(latest[0], source)) return "CYCLE_EVIDENCE_UNAVAILABLE"
  const evidence = collectPlanJournalEvidence(entries, source, { kind: "loaded", plans: states })
  if (needsCyclePainReview(source.progress, evidence.rows)) return "RECENT_JOURNAL_REQUIRES_REVIEW"
  if (evidence.historyReadIncomplete || (evidence.rejectedLinkCount && unresolvedMain(source, states, entries))) {
    return "CYCLE_EVIDENCE_UNAVAILABLE"
  }
  if (evidence.rows.some(r => r.role === "QUALITY" && r.executionConflict)) return "CYCLE_EXECUTION_CONFLICT"
  return aboveReducedLimit(source.activePlan.sessions, evidence.rows) ? "CYCLE_MAIN_REVIEW" : null
}
