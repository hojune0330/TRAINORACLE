import { Check, CloudOff, LoaderCircle, RefreshCw, X } from "lucide-react"
import { ContextualIllustration } from "../../components/ContextualIllustration"
import type { AccountPlanStatus } from "../../domain/account/account-plan-service"
import "./AccountPlanStorage.css"

const labels: Record<AccountPlanStatus, string> = {
  IDLE: "계정 저장 확인 전", LOADING: "계획 불러오는 중", EMPTY: "저장된 계획 없음", READY: "계정에 저장됨", PENDING: "연결 대기",
  CONFLICT: "충돌 확인 필요", FAILED: "계획 조회·저장 실패", AUTH_REQUIRED: "로그인 필요", INVALID: "계획 형식 확인 필요", REJECTED: "계정 저장 거절됨",
}

export function AccountPlanHistoryControls({ status, progress, onRetry, onCancel }: {
  status: "IDLE" | "LOADING" | "READY" | "FAILED";
  progress?: { loaded: number; total: number };
  onRetry: () => void;
  onCancel?: () => void;
}) {
  if (status === "READY") return null
  return <div className="account-plan-history-controls">
    <p role={status === "FAILED" ? "alert" : "status"}>
      {status === "FAILED" ? "과거 계획을 불러오지 못했어요. 연결 상태를 확인하고 다시 시도해 주세요."
        : status === "LOADING" ? `과거 계획 불러오는 중${progress ? ` (${progress.loaded}/${progress.total})` : ""}` : "과거 계획 확인 대기"}
    </p>
    {status === "LOADING" ? onCancel && <button type="button" onClick={onCancel}>
      <X size={16} aria-hidden="true" /> 불러오기 취소
    </button> : <button type="button" onClick={onRetry}>
      <RefreshCw size={16} aria-hidden="true" /> {status === "FAILED" ? "과거 계획 다시 불러오기" : "과거 계획 불러오기"}
    </button>}
  </div>
}
export function PlanReadNotice({ title, detail, loading = false, onRetry }: {
  title: string; detail?: string; loading?: boolean; onRetry?: () => void
}) {
  return <section className="plan-read-notice" aria-label="훈련 계획 확인" aria-busy={loading}>
    <ContextualIllustration image="plan-notebook" size="medium" />
    <div role={loading ? "status" : "alert"}>
      <h1>{title}</h1>
      {detail && <p>{detail}</p>}
    </div>
    {loading ? <LoaderCircle className="plan-read-notice__spinner" aria-hidden="true" />
      : onRetry && <button type="button" className="next-action" onClick={onRetry}>
        <RefreshCw size={19} aria-hidden="true" />다시 확인
      </button>}
  </section>
}

export function AccountPlanStorageControls({ status, evidenceRequired = false, onRetry, onUseServer, capacity, collectionCount, retryAvailable = true, browserSupported = true, initialRead = false, storageUnavailable = false }: {
  status: AccountPlanStatus; evidenceRequired?: boolean; onRetry: () => void; onUseServer?: () => void;
  capacity?: { bytes: number; limit: number; plans: number };
  collectionCount?: number;
  retryAvailable?: boolean;
  browserSupported?: boolean;
  initialRead?: boolean;
  storageUnavailable?: boolean;
}) {
  if (initialRead && !browserSupported) return <PlanReadNotice title="이 브라우저에서는 동기화할 수 없어요"
    detail="기록이 남아 있을 수 있으니 브라우저 데이터를 지우지 마세요. 최신 브라우저에서 다시 열어 주세요." />
  if (initialRead && (status === "IDLE" || status === "LOADING")) {
    return <PlanReadNotice loading title="훈련 계획을 불러오고 있어요" />
  }
  if (initialRead && status === "FAILED" && storageUnavailable) return <PlanReadNotice title="브라우저 저장 공간을 열 수 없어요"
    detail={"먼저 다시 시도해 보세요. 계속 안 되면 브라우저의 저장 설정을 확인해 주세요.\n저장된 데이터는 지우지 마세요."} onRetry={retryAvailable ? onRetry : undefined} />
  if (initialRead && status === "FAILED") return <PlanReadNotice title="훈련 계획을 불러오지 못했어요"
    detail={"기존 계획은 바꾸지 않았어요.\n연결 상태를 확인하고 다시 시도해 주세요."} onRetry={retryAvailable ? onRetry : undefined} />
  if (initialRead && status === "AUTH_REQUIRED") return <PlanReadNotice title="다시 로그인해 주세요"
    detail="홈에서 로그인한 뒤 훈련 계획을 다시 확인해 주세요." onRetry={retryAvailable ? onRetry : undefined} />
  if (initialRead && status === "INVALID") return <PlanReadNotice title="계획을 읽을 수 없어요"
    detail="저장된 형식을 확인할 수 없어 원본을 그대로 두었어요." onRetry={retryAvailable ? onRetry : undefined} />
  if (!browserSupported) return <section className="account-plan-storage" aria-label="계획 계정 보관">
    <p role="alert">이 브라우저에서는 계획을 안전하게 동기화할 수 없어요. 브라우저를 최신 버전으로 업데이트한 뒤 다시 열어 주세요.</p>
    <p>기존 기록은 삭제하지 않았어요. 이 브라우저에 아직 보내지 못한 기록이 있다면 앱이나 브라우저 데이터를 지우지 마세요.</p>
  </section>
  const confirmed = status === "READY" || status === "EMPTY"
  if (status === "EMPTY" && !evidenceRequired && !collectionCount && !capacity?.plans) return null
  return <section className="account-plan-storage" aria-label="계획 계정 보관" data-confirmed={confirmed}>
    <div className="account-plan-status">
      {status === "READY" && <Check size={17} aria-hidden="true" />}
      {status === "FAILED" && <CloudOff size={18} aria-hidden="true" />}
      <span role="status">{labels[status]}</span>
      {confirmed && collectionCount !== undefined && collectionCount > 0 && <span>계정에 보관한 계획 {collectionCount}개</span>}
    </div>
    {confirmed && capacity && <p>계획 보관 {capacity.plans}개 · {Math.ceil(capacity.bytes / 1000)} / {capacity.limit / 1000} kB
      {capacity.bytes >= capacity.limit * 0.9 ? " · 남은 공간이 적어요. 기존 원본은 자동 삭제하지 않아요." : ""}</p>}
    {evidenceRequired && <p role="alert">저장한 계획과 진행 기록은 읽을 수 있어요. 현재 훈련을 시작하는 데 필요한 조건과 근거는 아직 확인되지 않아 원본만 표시해요.</p>}
    {status === "REJECTED" && <p role="alert">서버가 이 저장 요청을 받아들이지 않았어요. 기기 원본과 저장 요청은 삭제하지 않았으며, 계정에 저장된 것으로 표시하지 않아요.</p>}
    {status === "CONFLICT" && <>
      <p>기기 수정본과 서버 계획을 모두 보존했어요. 서버 계획을 선택해도 기기 충돌본은 삭제하지 않아요.</p>
      {onUseServer && <button type="button" onClick={onUseServer}>기기 수정본 보존하고 서버 계획 보기</button>}
    </>}
    {retryAvailable && ["FAILED", "PENDING", "AUTH_REQUIRED"].includes(status) &&
      <button type="button" className="btn btn-secondary" aria-label="계획 저장 다시 확인" title="계획 저장 다시 확인" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" /> 다시 확인
      </button>}
  </section>
}
