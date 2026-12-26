import { EffortRuler } from "../../components/EffortRuler"
import type { CoachDecision } from "../../domain/coach-decision"
import { readJournalOriginalPlan } from "../../domain/journal-original-plan"
import type { PostSessionEntry } from "../../domain/journal-store"
import { useCurrentWorkoutResponse } from "../../hooks/useCurrentWorkoutResponse"

/** Results that say no more than where this one answer landed. The ruler shows it; one short line says it. */
const PLAIN: Readonly<Record<string, string | undefined>> = {
  EASY_WITHIN: "다음에도 이 느낌으로 달려요.", EASY_BELOW: "다음에도 이 느낌으로 달려요.",
  IN_RANGE: "다음에도 같은 양이에요.", NOT_ABOVE: "다음에도 같은 양이에요.",
}

function goalOf(entry: PostSessionEntry) {
  const original = readJournalOriginalPlan(entry)
  const prescription = "session" in original && !original.sourceVerificationPending ? original.session?.prescription : undefined
  return prescription?.kind === "RPE_TIME_RANGE" ? prescription.rpe : null
}

function words({ reason, observation, next, nextQuestion, previousChange, followUp }: CoachDecision, rpe: number, goal: { minimum: number; maximum: number }) {
  const plain = !previousChange && !followUp && PLAIN[reason]
  return plain ? { lead: rpe > goal.maximum ? "목표보다 힘들었어요" : rpe < goal.minimum ? "목표보다 편했어요" : "목표에 맞았어요", next: plain }
    : { lead: observation, next: nextQuestion ?? next }
}

export function SavedPlanFeedback({ entry }: { readonly entry: PostSessionEntry }) {
  const decision = useCurrentWorkoutResponse(entry)
  if (!decision) return null
  const goal = goalOf(entry), rpe = entry.rpe ?? 0, drawn = goal && rpe >= 1 && rpe <= 10 ? goal : null
  const text = drawn ? words(decision, rpe, drawn) : { lead: decision.observation, next: decision.nextQuestion ?? decision.next }
  return <section className="saved-plan-feedback" aria-label="이번 훈련 코칭">
    {drawn && <EffortRuler goal={drawn} results={[rpe]} mark="오늘" />}
    <strong>{text.lead}</strong>
    <p>{text.next}</p>
  </section>
}
