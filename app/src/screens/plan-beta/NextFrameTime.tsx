import type { PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import { useCurrentWorkoutResponse } from "../../hooks/useCurrentWorkoutResponse"

export function NextFrameTime({ prior, onEdit }: { prior: PlanBetaStateV3; onEdit: () => void }) {
  const decision = useCurrentWorkoutResponse(prior)
  if (decision?.reason !== "SHORTER_DURATION" && decision?.reason !== "FEWER_REPETITIONS") return null
  return <section aria-label="다음 훈련 시간">
    <strong>{decision.observation}</strong>
    <p>시간이 부족했다면 준비부터 정리까지 가능한 시간을 정해 주세요.</p>
    <button type="button" className="app-choice-control" onClick={onEdit}>다음에 가능한 시간 바꾸기</button>
  </section>
}
