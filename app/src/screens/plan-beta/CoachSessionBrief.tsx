import { ChevronDown, Gauge } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import { WorkoutBoard } from "../../components/WorkoutPicture"
import type { CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { isLongRun } from "../../domain/long-run"
import { sessionPicture } from "../../domain/workout-shape"
import { CatalogCycleSummary } from "./CatalogCycleSummary"
import { trainingDayLabel } from "./labels"
import { WorkoutBrief } from "./WorkoutBrief"

const catalogId = (session: PlanSession) => session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout?.catalogId : undefined

export function firstBriefSession(sessions: readonly PlanSession[]) {
  const session = sessions.find(s => s.role === "QUALITY") ?? sessions.find(isLongRun) ?? sessions.find(s => s.role === "EASY")
  return session && sessionPicture(session) ? { session, catalogId: catalogId(session) } as const : undefined
}

export function CoachSessionBrief({ brief, startDate, cycleSummary }: {
  readonly brief: NonNullable<ReturnType<typeof firstBriefSession>>
  readonly startDate: string
  readonly cycleSummary?: CatalogCycleSuccessorSummary | null | undefined
}) {
  const { session } = brief
  // Only results of this same workout belong on its ruler.
  const results = brief.catalogId === undefined ? [] : cycleSummary?.rows.flatMap(row => row.sourceActualRpe !== null && row.source?.catalogId === brief.catalogId
    && row.target.catalogId === brief.catalogId ? [row.sourceActualRpe] : [])
  return <section aria-label="이번 훈련" className="coach-brief">
    <WorkoutBoard session={session} heading={3} when={trainingDayLabel(startDate, session.day, session.slot)} />
    {cycleSummary?.priority && cycleSummary.priority.catalogId === brief.catalogId &&
      <p role="status" className="coach-brief__stop">
        {cycleSummary.priority.moved ? "두 번 힘들었던 이 운동을 먼저 배치했어요." : "두 번 힘들었던 이 운동부터 시작해요."}
        {" "}본운동 양은 그대로예요.
      </p>}
    <details className="coach-disclosure" key={session.day + startDate}>
      <summary><Gauge size={17} aria-hidden="true" /><span>훈련 자세히</span><ChevronDown size={17} aria-hidden="true" /></summary>
      <section className="coach-brief__detail" aria-label="선택한 계획 요약">
        <WorkoutBrief session={session} results={results}
          frame={cycleSummary ? ruler => <CatalogCycleSummary summary={cycleSummary} startDate={startDate}>{ruler}</CatalogCycleSummary> : undefined} />
      </section>
    </details>
  </section>
}
