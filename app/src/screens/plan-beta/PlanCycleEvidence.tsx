import type { PlanSession } from "@impl/plan-generator/types"
import { EffortRuler } from "../../components/EffortRuler"
import { InfoDisclosure } from "../../components/InfoDisclosure"
import { SessionSign } from "../../components/WorkoutPicture"
import type { PlanCycleResponse } from "../../domain/plan-cycle-response"
import type { PlanJournalComparison, PlanJournalEvidenceRow } from "../../domain/plan-journal-evidence"
import { sessionLabel, sessionSlotLabel } from "./labels"
import { courseDateLabel } from "./PlanCourseMap"
import "./plan-next.css"

export const COMPARISON_LABELS: Record<PlanJournalComparison, string> = {
  WITHIN_RANGE: "계획 범위 안",
  ABOVE_RANGE: "계획보다 높음",
  BELOW_RANGE: "계획보다 낮음",
  RPE_MISSING: "힘든 정도를 적지 않아 비교하지 않음",
  NO_PLANNED_RPE: "페이스로 정한 훈련이라 힘든 정도는 비교하지 않음",
  NOT_PERFORMED: "휴식·건너뜀은 훈련 수행으로 비교하지 않음",
  CHANGED_SESSION: "일부만 하거나 바꾼 훈련이라 원래 계획과 비교하지 않음",
  CONFLICTING_RESULT: "겹친 기록의 내용이 달라 비교하지 않음",
}

const plainWords = (text: string) => text.replaceAll("계획 RPE", "목표 힘든 정도").replaceAll("RPE", "힘든 정도")

/** What the linked logs say about this plan: one finding, then each workout on the same 1 to 10 scale. */
export function PlanCycleEvidence({ response, sessions = [] }: {
  readonly response: PlanCycleResponse
  /** The plan these logs belong to. Without it the rows keep only dates and numbers. */
  readonly sessions?: readonly PlanSession[]
}) {
  const { decision, rows } = response
  const main = rows.filter(row => row.role === "QUALITY"), easy = rows.filter(row => row.role !== "QUALITY")
  const list = (items: readonly PlanJournalEvidenceRow[], label: string) => <ul className="plan-cycle__rows" aria-label={label}>
    {items.map(row => <EvidenceRow key={row.plannedSessionId} row={row} sessions={sessions} />)}</ul>
  const left = [
    response.rejectedLinkCount > 0 && `날짜나 훈련이 맞지 않아 뺀 일지 ${response.rejectedLinkCount}개`,
    response.conflictCount > 0 && `서로 다른 기록이 겹친 훈련 ${response.conflictCount}개`,
  ].filter(Boolean).join(", ")
  return (
    <div className="plan-cycle">
      <strong>{plainWords(response.painReview ? response.headline
        : response.historyReadIncomplete && response.linkedResultCount === 0
        ? "이전 계획의 기록 연결을 확인하지 못했어요"
        : response.signal === "NO_LINKED_RESULTS"
        ? "현재 계획과 연결해 비교할 일지가 없어요"
        : decision?.observation ?? response.headline)}</strong>
      {decision && <p>{decision.nextQuestion ?? decision.next}</p>}
      {decision?.previousChange && <p>{decision.previousChange}</p>}
      {decision?.comparison && <p>{decision.comparison.note}</p>}
      {decision?.timing && <p>목표 {decision.timing.targetSeconds}초, 앞 {decision.timing.half}회 평균 {decision.timing.first}초, 뒤 {decision.timing.half}회 평균 {decision.timing.last}초</p>}
      {left && <p>{left}</p>}
      {main.length > 0 ? list(main, "주요 훈련 비교") : easy.length > 0 && list(easy, "훈련별 비교")}
      {main.length > 0 && easy.length > 0 && <InfoDisclosure title={`편한 훈련 ${easy.length}개`}>{list(easy, "편한 훈련 비교")}</InfoDisclosure>}
      <small>비밀 메모는 읽지 않아요. 이 결과만으로 훈련량을 늘리지 않아요.</small>
    </div>
  )
}

function EvidenceRow({ row, sessions }: { readonly row: PlanJournalEvidenceRow; readonly sessions: readonly PlanSession[] }) {
  // An archived row was compared with an earlier version of the day, so today's drawing would be the wrong one.
  const session = row.source === "ACTIVE" ? sessions.find(item => item.day === row.day && item.slot === row.slot) : undefined
  const landed = row.actualRpe === null ? [] : [row.actualRpe]
  return <li>
    <div className="plan-cycle__head">
      {session && session.role !== "REST" && <SessionSign session={session} />}
      <span>{session && <strong>{sessionLabel(session)}</strong>}{courseDateLabel(row)} {sessionSlotLabel(row.slot)}</span>
      {!row.durationConflict && <em data-comparison={row.comparison}>{COMPARISON_LABELS[row.comparison]}</em>}
    </div>
    {row.plannedRpe ? <EffortRuler goal={row.plannedRpe} results={landed} mark="이날" /> : landed.length > 0 && <EffortRuler results={landed} />}
    {row.source === "ARCHIVED" && <small>변경 전 계획의 같은 훈련 기준</small>}
    {row.durationConflict && <p>{row.role === "EASY"
      ? "기록한 시간이 계획보다 짧아요. 일지에서 시간을 확인해 주세요."
      : "기록한 총시간이 본운동보다 짧아 비교하지 않았어요."}</p>}
    {row.executionComparison && <InfoDisclosure title="구간 기록">
      {[...row.executionComparison.facts, ...(row.executionComparison.interpretation ? [row.executionComparison.interpretation] : []),
        ...row.executionComparison.unknowns].map((fact, index) => <p key={index}>{fact}</p>)}
    </InfoDisclosure>}
  </li>
}
