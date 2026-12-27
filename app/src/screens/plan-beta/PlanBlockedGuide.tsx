import React from "react"
import { AlertTriangle, ChevronRight, RotateCcw } from "lucide-react"
import { TermHelp } from "../../components/TermHelp"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import { eventDistanceLabel } from "./plan-intake-navigation"
import { EXPERIENCE_LABELS } from "./labels"
import { createBodyReviewPlanPreview, recentJournalReview } from "../../domain/plan-beta-flow"
import { loadEntriesForPlanSafety } from "../../domain/journal-store"
import { PlanSchedulePreview } from "./PlanSchedulePreview"

/** The newest log that holds the plan back. Its date tells the runner what to look at. */
function heldBy(): string | null {
  const read = loadEntriesForPlanSafety()
  if (read.status !== "complete") return null
  const signal = recentJournalReview([...read.entries].sort((a, b) => b.date.localeCompare(a.date)), new Date())
  if (signal?.kind !== "journal") return null
  const day = `${Number(signal.date.slice(5, 7))}월 ${Number(signal.date.slice(8))}일`
  return `${day} ${signal.item === "memo" ? "메모에 확인할 내용이 있어요" : "일지에 통증을 적었어요"}. 적은 날부터 적어도 14일은 새 계획을 시작하지 않아요.`
}

/** Acknowledgement opens a read-only general plan, not safety clearance. */
export function PlanBlockedGuide({
  draft,
  onWriteLog,
  onRecheck,
  recheckAttempted = false,
}: {
  readonly draft: Partial<PlanBetaIntake>
  readonly onWriteLog: () => void
  readonly onRecheck: () => void
  readonly recheckAttempted?: boolean
}) {
  const [acknowledged, setAcknowledged] = React.useState(false)
  const [preview, setPreview] = React.useState<Extract<ReturnType<typeof createBodyReviewPlanPreview>, { kind: "safety_review_preview" }> | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [held] = React.useState(heldBy)
  const kept = [
    draft.eventDistanceM === undefined ? null : eventDistanceLabel(draft.eventDistanceM),
    draft.experienceBand === undefined ? null : EXPERIENCE_LABELS[draft.experienceBand].short,
    draft.availableDayCount === undefined
      ? null
      : draft.availableDayCount === "EVERY_DAY" ? "매일" : `${Math.ceil(draft.requestedFrameLength ?? 9)}일 중 ${draft.availableDayCount}일`,
  ].filter((value): value is string => value !== null)

  return (
    <section className="plan-blocked" aria-labelledby="plan-blocked-title">
      <AlertTriangle aria-hidden="true" size={28} />
      <div className="plan-eyebrow">통증·몸 상태 확인 필요</div>
      <h1 id="plan-blocked-title">{preview ? "계획안을 만들었어요" : "계획안은 먼저 만들 수 있어요"}</h1>
      {held && !preview && <p className="plan-blocked__held">{held}</p>}
      {recheckAttempted && !preview && <p role="status">다시 확인했지만 아직 시작 전 확인이 필요해요. 최근 통증 기록은 그대로예요.</p>}
      {!preview && kept.length > 0 && <p className="plan-blocked__kept">{kept.join(" · ")}</p>}
      {!preview && <>
        <label className="plan-blocked__acknowledgement">
          <input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} />
          <span>계획안은 미리보기이며, 시작 전 몸 상태를 확인할게요</span>
        </label>
        <button type="button" className="plan-blocked__create" disabled={!acknowledged} onClick={() => {
          const result = createBodyReviewPlanPreview(draft, acknowledged)
          if (result.kind === "safety_review_preview") { setPreview(result); setError(null) }
          else setError("계획안을 만들지 못했어요. 고른 내용은 그대로예요. 다시 시도해 주세요.")
        }}>계획안 만들기<ChevronRight aria-hidden="true" size={18} /></button>
      </>}
      {error && <p role="alert">{error}</p>}
      {preview && <>
        <p className="plan-blocked__review-status" role="status">미리보기예요. 몸 상태를 확인하기 전에는 시작할 수 없어요.</p>
        <PlanSchedulePreview startDate={preview.startDate} frameLengthDays={preview.frameLengthDays}
          personalSchedule={draft.personalSchedule}
          sessions={preview.sessions} detailsExpanded={false} showRpeGuide={false} allowMemoExport={false}
          readerNotice={<p className="plan-blocked__review-status">미리보기예요. 이 훈련은 아직 시작하지 않아요.</p>} />
      </>}
      <button type="button" className="plan-text-action" onClick={onWriteLog}>
        통증 기록 남기기
        <ChevronRight aria-hidden="true" size={18} />
      </button>
      <button
        className="plan-text-action"
        type="button"
        onClick={onRecheck}
      >
        <RotateCcw aria-hidden="true" size={16} />
        몸 상태 다시 확인하기
      </button>
      <p className="plan-blocked__note">
        이 계획은 재활 처방이나 운동 허가가 아니에요.
        <TermHelp term="review" />
      </p>
      <details className="plan-support-more">
        <summary>통증이 있을 때는?</summary>
        <p>통증을 참고 이 계획을 따라 하지는 마세요. 지도자·보호자 또는 의료진과 직접 상의해 주세요. 이 앱은 몸 상태를 진단하지 않아요.</p>
        <p>계획안은 이 화면에서만 보여요. 현재 계획·일지·통증 기록은 바꾸지 않아요. 개인 목표 초와 계획 적용은 몸 상태를 다시 확인한 뒤 제공해요.</p>
        <a href="https://www.nhs.uk/live-well/exercise/knee-pain-and-other-running-injuries/" target="_blank" rel="noreferrer">러닝 통증 안내 · NHS</a>
      </details>
    </section>
  )
}
