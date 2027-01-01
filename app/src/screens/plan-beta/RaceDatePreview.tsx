import { ArrowLeft, CalendarX2 } from "lucide-react"
import type { PlanDraftGeneration } from "../../domain/plan-beta-flow"
import { RacePlacementNotice } from "./RacePlacementNotice"

type RaceDatePreviewResult = Extract<PlanDraftGeneration, { readonly kind: "preview_only" }>

export function RaceDatePreview({
  result,
  onChangeDate,
  onContinueWithoutDate,
}: {
  readonly result: RaceDatePreviewResult
  readonly onChangeDate: () => void
  readonly onContinueWithoutDate: () => void
}) {
  return (
    <section className="plan-race-preview" aria-labelledby="plan-race-preview-title">
      <button className="plan-back" type="button" onClick={onChangeDate}>
        <ArrowLeft aria-hidden="true" size={17} />
        날짜 바꾸기
      </button>
      <CalendarX2 aria-hidden="true" size={28} />
      <h1 id="plan-race-preview-title">아직 경기 날짜를 계획에 적용할 수 없어요</h1>
      <RacePlacementNotice state={result.racePlacement} />
      <div className="plan-preview-boundary">
        <strong>{result.preview.eventDistanceM}m 경기 날짜는 저장하지 않았어요.</strong>
        <small>날짜를 빼고 지금 조건으로 일반 계획안 2개를 만들 수 있어요.</small>
      </div>
      <button className="plan-select-action" type="button" onClick={onContinueWithoutDate}>
        날짜 없이 일반 계획 보기
      </button>
    </section>
  )
}
