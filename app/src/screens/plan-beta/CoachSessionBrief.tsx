import { Fragment } from "react"
import { ChevronDown, Gauge } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import { RestBoard, TeamDayBoard, WorkoutBoard } from "../../components/WorkoutPicture"
import type { CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { sessionPicture } from "../../domain/workout-shape"
import { CatalogCycleSummary } from "./CatalogCycleSummary"
import { sessionSlotLabel, trainingDayLabel } from "./labels"
import { courseDateLabel, type PlanCourseDay } from "./PlanCourseMap"
import { WorkoutBrief } from "./WorkoutBrief"

const catalogId = (session: PlanSession) => session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout?.catalogId : undefined

export function firstBriefSession(sessions: readonly PlanSession[]) {
  const session = sessions.find(s => s.role === "QUALITY") ?? sessions.find(s => catalogId(s) === "X-BASE-03") ?? sessions.find(s => s.role === "EASY")
  return session && sessionPicture(session) ? { session, catalogId: catalogId(session) } as const : undefined
}

export function CoachSessionBrief({ brief, startDate, day, cycleSummary }: {
  readonly brief: NonNullable<ReturnType<typeof firstBriefSession>>
  readonly startDate: string
  readonly day?: PlanCourseDay | undefined
  readonly cycleSummary?: CatalogCycleSuccessorSummary | null | undefined
}) {
  const sessions = day?.sessions ?? [brief.session]
  return <section aria-label="이번 훈련" className="coach-brief">
    {day?.team ? <TeamDayBoard when={courseDateLabel(day)} /> : day && !sessions.length && <p>{courseDateLabel(day)} 예정 훈련 없음</p>}
    {sessions.map(session => {
      const when = trainingDayLabel(startDate, session.day, session.slot)
      if (session.role === "REST") return <RestBoard key={session.slot} slot={day && sessions.length === 1 ? courseDateLabel(day) : when} />
      const slot = sessions.length > 1 ? sessionSlotLabel(session.slot) + " " : ""
      // Only the original representative workout owns the comparison with the previous cycle.
      const summary = session === brief.session ? cycleSummary : undefined
      const results = brief.catalogId === undefined ? [] : summary?.rows.flatMap(row => row.sourceActualRpe !== null && row.source?.catalogId === brief.catalogId
        && row.target.catalogId === brief.catalogId ? [row.sourceActualRpe] : [])
      return <Fragment key={when}>
        <WorkoutBoard session={session} heading={3} when={<>{when}{day && session.role === "QUALITY" && <> <strong>주요 훈련</strong></>}</>} />
        {sessionPicture(session) && <details className="coach-disclosure">
          <summary><Gauge size={17} aria-hidden="true" /><span>{slot}훈련 자세히</span><ChevronDown size={17} aria-hidden="true" /></summary>
          <section className="coach-brief__detail" aria-label={slot + "선택한 계획 요약"}>
            <WorkoutBrief session={session} results={results}
              frame={summary ? ruler => <CatalogCycleSummary summary={summary} startDate={startDate}>{ruler}</CatalogCycleSummary> : undefined} />
          </section>
        </details>}
      </Fragment>
    })}
  </section>
}
