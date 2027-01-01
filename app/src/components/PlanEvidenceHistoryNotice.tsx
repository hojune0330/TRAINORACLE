import { RefreshCw } from "lucide-react"
import "./plan-evidence-history-notice.css"

export function PlanEvidenceHistoryNotice({ status, onRetry }: {
  readonly status: "ready" | "loading" | "unavailable" | "account-unavailable"
  readonly onRetry: () => void
}) {
  if (status === "ready") return null
  return <div className="plan-evidence-history-notice" role="status">
    <p>{status === "loading" ? "이전 계획과 연결된 기록 확인 중"
      : status === "account-unavailable" ? "계획을 불러오지 못했어요. 계획 화면에서 계정 연결과 저장 상태를 확인하세요."
      : "이전 계획을 불러오지 못해 확인한 기록만 보여요."}</p>
    {status === "unavailable" && <button type="button" onClick={onRetry}>
      <RefreshCw size={16} aria-hidden="true" /> 이전 계획 다시 불러오기
    </button>}
  </div>
}
