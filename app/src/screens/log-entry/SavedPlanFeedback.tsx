import type { PostSessionEntry } from "../../domain/journal-store"
import { useCurrentWorkoutResponse } from "../../hooks/useCurrentWorkoutResponse"

export function SavedPlanFeedback({ entry }: { readonly entry: PostSessionEntry }) {
  const decision = useCurrentWorkoutResponse(entry)
  if (!decision) return null
  return <section aria-label="이번 훈련 코칭">
    <strong>{decision.observation}</strong>
    <p>{decision.nextQuestion ?? decision.next}</p>
  </section>
}
