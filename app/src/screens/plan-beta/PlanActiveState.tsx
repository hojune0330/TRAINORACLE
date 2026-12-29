import React from "react"
import { PlanProgressHold } from "./useAccountPlanRuntime"
import { readMatchingPendingSuccessor } from "../../domain/plan-adaptation-store"
import { planErrorMessage } from "./plan-feedback"
import { safetyUnavailableReason } from "./instant-plan-today-context"
import {
  readPlanBetaStateFromStorage,
  savePlanProgressWithLock,
} from "../../domain/plan-beta-store"
import {
  activateAcceptedNextFrameSuccessor,
  isPlanFrameCompletionEligible,
  type ActivateAcceptedSuccessorResult,
} from "../../domain/plan-successor-activation"
import { todayISO } from "../../domain/journal-store"
import type {
  PlanBetaState,
  PlanBetaStateV3,
  StoredPlanProgress,
} from "../../domain/plan-beta-store"
import { ActivePlan } from "./ActivePlan"
import { OraclePlanReviewButton } from "../../components/OraclePlanReviewButton"
import { activeEditScheduleCheck, evaluatePlanSafety, type PlanCurrentCheck } from "../../domain/plan-beta-flow"
import {
  recheckStoredDetailedPrescriptionAuthority,
  type StoredPaceTargetPrescription,
} from "../../domain/plan-session-schema"
import {
  createPlannedSessionLogDraft,
  type PlannedSessionLogDraft,
} from "../../domain/planned-session-link"
import type { PlanSession } from "@impl/plan-generator/types"
import type { PlanCloudPersistenceState } from "../../domain/account/plan-cloud-backup"
import { ActivePlanEditHub, type ActivePlanEditIntent } from "./ActivePlanEditHub"
import { ActivePlanSessionEditor } from "./ActivePlanSessionEditor"
import { ActivePlanRebuildEditor } from "./ActivePlanRebuildEditor"
import { nextFrameWindow } from "../../domain/plan-schedule"
import { sameStoredContent } from "../../domain/plan-beta-schema"
import { loadEntriesForPlanSafety } from "../../domain/journal-store"
import { listPermittedActivePlanEditTargets } from "../../domain/active-plan-edit"
import { prepareCurrentActivePlanEdit, applyActivePlanEdit, type ActivePlanEditSelection } from "../../domain/active-plan-edit-store"
import { useEligibleAccountPaceRecords } from "../../hooks/useEligibleAccountPaceRecords"
import { areCatalogPaceSourcesCurrent } from "../../domain/account/eligible-account-pace-records"
import { LOCAL_JOURNALS_CHANGED, watchJournalEvents } from "../../domain/journal-change-events"
import { localJournalScopeGeneration, onLocalJournalScopeChange } from "../../domain/account/local-journal-ownership"
import { localAccountScopeIsCurrent, localAccountScopeSnapshot } from "../../domain/account/local-account-scope"
import type { InstantPlanUnavailableReason } from "../../domain/instant-plan-contract"
import { useLocalToday } from "../../hooks/useLocalToday"
import { accountPlansEnabled } from "../../domain/account/account-plan-service"
import { ensureAccountPlanHistory } from "../../domain/account/account-plan-domain"
import { canRequestCoachHistory, useCoachHistoryAllowed } from "../../hooks/useCoachingRead"
import { captureCoachScope } from "../../domain/coach-scope"
import { loadVersionedPlanBetaState } from "../../domain/plan-beta-store"

type PersistenceRetry =
  | { readonly kind: "progress"; readonly progress: StoredPlanProgress }
  | { readonly kind: "activate"; readonly currentCheck: PlanCurrentCheck; readonly recoveryConfirmed?: string | undefined }

export type PlanExecutionFeedback = {
  readonly candidateId: string
  readonly generatedAt: string
  readonly owner: string | null
  readonly scopeGeneration: number
  readonly message: string
}

export function PlanActiveState({
  state,
  cloudPersistence = "DEVICE_ONLY",
  onRetryCloudBackup,
  celebrateOnMount = false,
  executionFeedback,
  onStateChange,
  onPrepareNextFrame,
  onWritePlannedSessionLog,
  onManagePaceRecords,
  onEditingChange,
  returnToSession,
}: {
  readonly state: PlanBetaState
  readonly cloudPersistence?: PlanCloudPersistenceState
  readonly onRetryCloudBackup?: () => void
  readonly celebrateOnMount?: boolean
  readonly executionFeedback?: PlanExecutionFeedback
  readonly onStateChange: (state: PlanBetaState, feedback?: PlanExecutionFeedback) => void
  readonly onPrepareNextFrame: (predecessor: PlanBetaStateV3, confirmedContinuation?: string) => void
  readonly onWritePlannedSessionLog?: (draft: PlannedSessionLogDraft) => void
  readonly onManagePaceRecords?: () => void
  /** Presentation only: hide unrelated tools while the existing editor is open. */
  readonly onEditingChange?: (editing: boolean) => void
  readonly returnToSession?: PlannedSessionLogDraft["link"]
}) {
  const [error, setError] = React.useState<string | null>(null)
  const { records } = useEligibleAccountPaceRecords()
  const [retry, setRetry] = React.useState<PersistenceRetry | null>(null)
  const [writingProgress, setWritingProgress] = React.useState(false)
  const progressHold = React.useContext(PlanProgressHold)
  const [pendingPain, setPendingPain] = React.useState<StoredPlanProgress | null>(null)
  const [executionMessage, setExecutionMessage] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (executionFeedback
      && executionFeedback.candidateId === state.activePlan.candidateId
      && executionFeedback.generatedAt === state.generatedAt
      && localAccountScopeIsCurrent(executionFeedback.owner)
      && executionFeedback.scopeGeneration === localJournalScopeGeneration()) {
      setExecutionMessage(executionFeedback.message)
    }
  }, [executionFeedback, state.activePlan.candidateId, state.generatedAt])
  const [executionBlocked, setExecutionBlocked] = React.useState(false)
  const [executionUnavailableReason, setExecutionUnavailableReason] = React.useState<InstantPlanUnavailableReason>()
  const [editing, setEditing] = React.useState<ActivePlanEditIntent | "hub" | null>(null)
  const [creationCelebrationConsumed, setCreationCelebrationConsumed] = React.useState(false)
  const consumeCreationCelebration = React.useCallback(() => setCreationCelebrationConsumed(true), [])
  React.useEffect(() => {
    if (!celebrateOnMount) setCreationCelebrationConsumed(false)
  }, [celebrateOnMount])
  const editingChangeRef = React.useRef(onEditingChange)
  editingChangeRef.current = onEditingChange
  React.useLayoutEffect(() => () => editingChangeRef.current?.(false), [])
  const [editTarget, setEditTarget] = React.useState<{ day: number; slot: "AM" | "PM" } | undefined>()
  const editHeading = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    // A deferred screen may mount after its parent's view-change focus effect.
    const root = editHeading.current
    const active = document.activeElement
    const focusIsUnclaimed = active === null || active === document.body || active === document.documentElement
    if (root && focusIsUnclaimed && !root.closest("[hidden], [inert]")) {
      root.querySelector<HTMLElement>("#active-plan-title")?.focus({ preventScroll: true })
    }
  }, [])
  const [editContextRevision, refreshEditContext] = React.useReducer(value => value + 1, 0)
  const renderOwner = localAccountScopeSnapshot()
  const renderScopeGeneration = localJournalScopeGeneration()
  const today = useLocalToday()
  const wasEditing = React.useRef(false)
  React.useLayoutEffect(() => {
    if (editing === null && wasEditing.current) editHeading.current?.querySelector<HTMLElement>("[data-plan-edit-button]")?.focus({ preventScroll: true })
    wasEditing.current = editing !== null
  }, [editing])
  React.useEffect(() => {
    const unsubscribe = onLocalJournalScopeChange(() => {
      setEditing(null); setEditTarget(undefined); setPendingPain(null); setWritingProgress(false)
      setError(null); setRetry(null); setExecutionMessage(null); refreshEditContext()
    })
    const events = [LOCAL_JOURNALS_CHANGED, "trainoracle:account-journals-changed", "storage", "focus"]
    const offEvents = watchJournalEvents(events, refreshEditContext)
    return () => { unsubscribe(); offEvents() }
  }, [])
  const closeEditor = () => { setEditing(null); setEditTarget(undefined) }
  const editApplied = (next: typeof state, replaced = false) => {
    if (!localAccountScopeIsCurrent(renderOwner) || renderScopeGeneration !== localJournalScopeGeneration()) return
    const message = `${replaced ? "새 계획으로 바꿨어요" : "계획을 수정했어요"}. 이전 계획과 일지는 남겨두었어요.`
    closeEditor()
    setExecutionMessage(message)
    onStateChange(next, { candidateId: next.activePlan.candidateId, generatedAt: next.generatedAt,
      owner: renderOwner, scopeGeneration: renderScopeGeneration, message })
  }
  const retryEditRead = async () => {
    const openingScope = localAccountScopeSnapshot()
    if (accountPlansEnabled() && !await ensureAccountPlanHistory()) return
    if (localAccountScopeSnapshot() !== openingScope) return
    const latest = loadVersionedPlanBetaState()
    if (latest) onStateChange(latest)
    refreshEditContext()
  }
  const editRead = loadEntriesForPlanSafety()
  const editOptions = state.version === 3 && editRead.status === "complete"
    ? listPermittedActivePlanEditTargets({ state, entries: editRead.entries, today, noFixedFutureCommitments: true,
      checkSchedule: activeEditScheduleCheck(state) }) : []
  const editSelection: ActivePlanEditSelection | undefined = editTarget === undefined ? undefined : {
    source: editTarget, action: editOptions.find(option => option.address.day === editTarget.day && option.address.slot === editTarget.slot)?.actions.includes("DURATION") ? "DURATION" : "CATALOG",
    unstartedConfirmed: false, noFixedFutureCommitments: false,
  }

  const saveProgress = async (progress: StoredPlanProgress) => {
    if (progressHold || writingProgress || !localAccountScopeIsCurrent(renderOwner) || renderScopeGeneration !== localJournalScopeGeneration()) return
    if (pendingPain && (pendingPain.sessionDay !== progress.sessionDay || pendingPain.sessionSlot !== progress.sessionSlot)) return
    setExecutionMessage(null)
    if (state.version !== 3) {
      setError("이전 계획은 내용만 확인할 수 있어요. 새 계획을 만들어 진행을 기록해 주세요.")
      return
    }
    // A lost write is not a negative answer. Only saving this slot (including a correction) resolves the hold.
    if (progress.state === "PAIN_CHECKIN") setPendingPain(progress)
    setWritingProgress(true)
    setRetry(null)
    const result = await savePlanProgressWithLock(state.activePlan.candidateId, progress)
    if (!localAccountScopeIsCurrent(renderOwner) || renderScopeGeneration !== localJournalScopeGeneration()) return
    setWritingProgress(false)
    if (result.kind === "failed") {
      setError(result.rollbackComplete
        ? "계획을 이 기기에 저장하지 못했어요. 화면은 바뀌지 않았고 다시 시도할 수 있어요."
        : "진행 기록 저장을 되돌렸는지 확인할 수 없어요. 이 화면을 새로 열어 현재 계획을 확인해 주세요.")
      setRetry(result.rollbackComplete ? { kind: "progress", progress } : null)
      return
    }
    if (result.kind === "rejected") {
      setError(result.code === "PLAN_STORAGE_STATE_UNCERTAIN"
        ? "이 기기의 계획 저장 상태를 확인할 수 없어요. 이 화면을 새로 열어 현재 계획을 확인해 주세요."
        : result.code === "INVALID_STORED_PLAN"
          ? "저장된 계획을 읽을 수 없어요. 이 화면을 새로 열어 계획 상태를 확인해 주세요."
          : result.code === "MUTATION_LOCK_UNAVAILABLE"
            ? "다른 계획 변경 작업이 진행 중이거나 안전한 저장 잠금을 사용할 수 없어요. 잠시 뒤 다시 시도해 주세요."
            : result.code === "STALE_BASE"
              ? "다른 화면에서 계획이 바뀌었어요. 현재 계획을 다시 연 뒤 진행을 기록해 주세요."
              : "현재 계획에서 이 훈련을 찾을 수 없어 진행을 저장하지 않았어요.")
      setRetry(result.code === "MUTATION_LOCK_UNAVAILABLE" ? { kind: "progress", progress } : null)
      return
    }
    setError(null)
    setRetry(null)
    setPendingPain(null)
    onStateChange(result.state)
  }

  const mayLoadHistory = useCoachHistoryAllowed()
  const preparing = React.useRef<symbol | null>(null)
  const [loadingHistory, setLoadingHistory] = React.useState(false)
  const [gap, setGap] = React.useState<{ key: string; lastDay: string } | null>(null)
  const gapQuestion = React.useRef<HTMLHeadingElement>(null)
  const choosingNext = gap !== null && mayLoadHistory && state.version === 3
  const returnToNext = React.useRef(false)
  React.useLayoutEffect(() => {
    editingChangeRef.current?.(editing !== null || choosingNext)
    if (choosingNext) gapQuestion.current?.focus()
    else if (returnToNext.current) {
      returnToNext.current = false
      editHeading.current?.querySelector<HTMLElement>(".active-plan__next-primary")?.focus()
    }
  }, [editing, choosingNext])
  React.useLayoutEffect(() => {
    setGap(null)
    setLoadingHistory(false)
    return () => { preparing.current = null }
  }, [state, mayLoadHistory, editing])

  const startNextFrame = async (confirmed?: string) => {
    if (preparing.current || pendingPain) return
    setExecutionMessage(null)
    setRetry(null)
    if (!mayLoadHistory || !canRequestCoachHistory()) {
      setError(planErrorMessage("COACH_ACCESS_REQUIRED"))
      return
    }
    // The primary shortcut can bypass the cycle review. Hydrate before issuing
    // the preview so its own first history fetch cannot revoke its write guard.
    if (accountPlansEnabled()) {
      const nonce = Symbol(), generation = localJournalScopeGeneration()
      preparing.current = nonce
      setError(null)
      setLoadingHistory(true)
      const loaded = await ensureAccountPlanHistory().catch(() => false)
      if (preparing.current !== nonce) return
      preparing.current = null
      setLoadingHistory(false)
      if (generation !== localJournalScopeGeneration() || !canRequestCoachHistory()) return
      if (!loaded) {
        setError("이전 계획을 불러오지 못했어요. 다음 계획 만들기를 다시 눌러 주세요.")
        return
      }
    }
    if (!captureCoachScope()) {
      setError(planErrorMessage("COACH_ACCESS_REQUIRED"))
      return
    }
    const current = readPlanBetaStateFromStorage()
    if (current.kind !== "loaded" || current.state.version !== 3
        || !sameStoredContent(current.state, state)) {
      setError("현재 계획이 바뀌었거나 읽을 수 없어요. 계획을 다시 연 뒤 계속해 주세요.")
      return
    }
    if (!isPlanFrameCompletionEligible(current.state, todayISO())
        || current.state.progress.some(progress => progress.state === "PAIN_CHECKIN")) {
      setError("현재 훈련 기록과 몸 상태를 먼저 확인해 주세요. 계획은 그대로 두었어요.")
      return
    }
    if (current.state.activePlan.selectionActor !== "SELF") {
      setError("이 계획은 지도자가 선택한 계획이에요. 연결된 지도자와 다음 계획을 확인해 주세요.")
      return
    }
    try {
      if (readMatchingPendingSuccessor(current.state) !== null) {
        setError("이미 선택한 다음 계획이 있어요. 이번 주기 기록을 다시 열어 확인해 주세요.")
        return
      }
    } catch {
      setError("선택해 둔 다음 계획을 확인하지 못했어요. 현재 계획은 그대로예요. 다시 열어 확인해 주세요.")
      return
    }
    setError(null)
    const next = nextFrameWindow(current.state, todayISO())
    if (next.continuedKey && next.continuedKey !== confirmed) {
      setGap({ key: next.continuedKey, lastDay: next.lastDay })
      return
    }
    if (next.continuedKey) onPrepareNextFrame(current.state, next.continuedKey)
    else onPrepareNextFrame(current.state)
  }

  const activateNextFrame = async (nextCurrentCheck: PlanCurrentCheck, recoveryConfirmed?: string) => {
    if (pendingPain) return
    const openingOwner = localAccountScopeSnapshot()
    const openingScopeGeneration = localJournalScopeGeneration()
    setExecutionMessage(null)
    const now = new Date()
    const result = await activateAcceptedNextFrameSuccessor({
      currentCheck: nextCurrentCheck,
      activatedAt: now.toISOString(),
      localDate: todayISO(now),
      ...(recoveryConfirmed ? { recoveryConfirmed } : {}),
    })
    if (!localAccountScopeIsCurrent(openingOwner) || openingScopeGeneration !== localJournalScopeGeneration()) return
    if (result.kind === "activated" || result.kind === "already_consumed") {
      setError(null)
      setRetry(null)
      const message = result.kind === "activated"
        ? "선택한 다음 계획을 시작했어요. 이전 계획은 이 기기의 계획 이력에 보관했어요."
        : "이미 시작된 다음 계획을 그대로 보여드려요."
      setExecutionMessage(message)
      onStateChange(result.state, { candidateId: result.state.activePlan.candidateId, generatedAt: result.state.generatedAt,
        owner: openingOwner, scopeGeneration: openingScopeGeneration, message })
      return
    }
    if (result.kind === "blocked") {
      setRetry(null)
      setError(result.code === "INCOMPLETE_FRAME"
        ? "현재 화면에 보이는 훈련을 먼저 기록해 주세요. 다음 계획은 시작하지 않았어요."
        : result.code === "RECOVERY_CONFIRMATION_REQUIRED"
        ? "몸이 회복됐는지 아직 확인하지 못했어요. 다음 계획은 시작하지 않았어요."
        : result.code === "CYCLE_EVIDENCE_UNAVAILABLE" ? planErrorMessage(result.code)
        : "지금 몸 상태나 통증 기록을 먼저 확인해야 해요. 다음 계획은 시작하지 않았어요.")
      return
    }
    if (result.kind === "failed") {
      setError(result.rollbackComplete
        ? "다음 계획을 저장하지 못했지만 이전 계획과 선택 내용은 그대로예요. 다시 시도할 수 있어요."
        : "다음 계획 저장 상태를 확인하지 못했어요. 이 화면에서 계획을 다시 확인해 주세요.")
      setRetry(result.rollbackComplete ? { kind: "activate", currentCheck: nextCurrentCheck, recoveryConfirmed } : null)
      return
    }
    setRetry(null)
    setError(successorRejectionMessage(result.code))
  }

  const retryPendingWrite = () => {
    if (retry === null) return
    switch (retry.kind) {
      case "progress":
        void saveProgress(retry.progress)
        return
      case "activate":
        void activateNextFrame(retry.currentCheck, retry.recoveryConfirmed)
        return
    }
  }

  const writePlannedSessionLog = (session: PlanSession) => {
    const draft = createPlannedSessionLogDraft(state, session, new Date().toISOString())
    if (draft === null) {
      setError("이 훈련의 계획 연결 정보를 확인할 수 없어 일지 화면을 열지 않았어요.")
      return
    }
    setError(null)
    onWritePlannedSessionLog?.(draft)
  }

  const readExecutionState = React.useCallback(() => {
    if (!localAccountScopeIsCurrent(renderOwner) || renderScopeGeneration !== localJournalScopeGeneration()) return null
    const read = readPlanBetaStateFromStorage()
    return read.kind === "loaded" ? read.state : null
  }, [renderOwner, renderScopeGeneration])

  const sameExecutionPlan = React.useCallback(() => {
    const saved = readExecutionState()
    const pain = saved?.progress.some(row => row.state === "PAIN_CHECKIN")
    if (saved && !pain && sameStoredContent(saved, state)) return true
    setExecutionMessage(null)
    setExecutionBlocked(true)
    setExecutionUnavailableReason(pain ? "PAIN_PROGRESS" : "EXECUTION_REVIEW")
    return false
  }, [readExecutionState, state])

  React.useEffect(() => {
    if (!state.activePlan.sessions.some(s => s.prescription.kind === "PACE_TARGET")) return
    // Focus also covers a suspended tab that missed a storage event.
    const recheck = () => { setExecutionMessage(null); sameExecutionPlan() }
    window.addEventListener("focus", recheck)
    return () => window.removeEventListener("focus", recheck)
  }, [sameExecutionPlan, state])

  const reloadForExecution = () => {
    if (pendingPain) return
    const saved = readExecutionState()
    if (!saved) {
      setError("저장된 계획을 아직 읽을 수 없어요. 잠시 후 다시 확인해 주세요.")
      return
    }
    // Reloading restores the check, never a previous permission to start.
    setError(null)
    setExecutionMessage(null)
    setExecutionBlocked(false)
    setExecutionUnavailableReason(undefined)
    onStateChange(saved)
  }

  const checkDetailedExecution = (
    prescription: StoredPaceTargetPrescription,
    operation: "START" | "RESTART",
    currentCheck: PlanCurrentCheck,
  ) => {
    if (pendingPain || !sameExecutionPlan()) return
    const evaluatedAt = new Date()
    const safety = evaluatePlanSafety(currentCheck, evaluatedAt)
    if (safety.kind === "blocked") {
      setExecutionBlocked(true)
      const reason = safetyUnavailableReason(safety)
      setExecutionUnavailableReason(reason)
      setExecutionMessage(reason === "JOURNAL_UNREADABLE" ? planErrorMessage("CYCLE_EVIDENCE_UNAVAILABLE")
        : "지금은 상세 세션을 시작하지 않아요. 몸 상태를 먼저 직접 확인해 주세요.")
      return
    }
    const authority = recheckStoredDetailedPrescriptionAuthority({
      operation,
      prescription,
      evaluatedAt: evaluatedAt.toISOString(),
      safetyGate: safety.gate,
    })
    setExecutionBlocked(authority.kind !== "permitted")
    setExecutionUnavailableReason(authority.kind !== "permitted" ? "DETAILED_AUTHORITY" : undefined)
    setExecutionMessage(authority.kind === "permitted"
      ? `현재 안전 상태와 승인 상태를 다시 확인했어요. ${operation === "START" ? "시작" : "다시 시작"}할 수 있어요. 의료 판단은 아닙니다.`
      : "현재 승인 상태에서 상세 세션을 시작하지 않아요. 저장된 계획은 그대로 유지됩니다.")
  }

  if (choosingNext) return (
    <section className="active-plan-edit-hub" aria-labelledby="coach-gap-title">
      <h2 id="coach-gap-title" tabIndex={-1} ref={gapQuestion}>지난 계획이 끝난 뒤에도 훈련을 이어왔나요?</h2>
      <p>{gap.lastDay}까지의 기록을 다음 계획에 쓸지 정할게요.</p>
      <button type="button" className="instant-plan__button" disabled={loadingHistory}
        onClick={() => void startNextFrame(gap.key)}>비슷한 양으로 계속 뛰었어요</button>
      <button type="button" className="plan-text-action" disabled={loadingHistory}
        onClick={() => { setGap(null); setEditing("new-plan") }}>쉬었거나 훈련량이 달라졌어요. 새로 짤게요</button>
      <button type="button" className="plan-text-action" disabled={loadingHistory}
        onClick={() => { returnToNext.current = true; setGap(null); setError(null) }}>현재 계획으로 돌아가기</button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
  return (
    <div ref={editHeading}>
      {editing === "hub" ? <ActivePlanEditHub onClose={closeEditor} onChoose={intent => setEditing(intent)}
          availability={{
            schedule: { available: state.version === 3, reason: "이전 형식의 계획은 원본을 그대로 보관해요." },
            workout: { available: state.version === 3, reason: "이전 형식의 계획은 원본을 그대로 보관해요." },
            remaining: { available: false, hidden: true },
            "new-plan": { available: state.version === 3, reason: "이전 형식의 계획은 먼저 보관해 주세요." },
          }} />
        : editing === "new-plan" && state.version === 3 ? <ActivePlanRebuildEditor state={state} onCancel={closeEditor} onApplied={next => editApplied(next, true)} onManageRecords={onManagePaceRecords} />
        : (editing === "workout" || editing === "schedule") && state.version === 3 ? <ActivePlanSessionEditor
          state={state} intent={editing} selection={editSelection} onClose={closeEditor} onApplied={editApplied}
          sourceOptions={editOptions} entriesReady={editRead.status === "complete"}
          contextKey={`${localAccountScopeSnapshot() ?? "guest"}:${editContextRevision}:${today}`}
          onRetryEntries={() => void retryEditRead()} onPrepare={selection => {
            if (selection.inputs && !areCatalogPaceSourcesCurrent(selection.inputs)) return Promise.resolve({
              kind: "blocked" as const, reasonCode: "INVALID_INPUT" as const, permittedTargets: [],
              message: "기준 기록이 바뀌었어요. 최신 기록을 다시 선택해 주세요.",
            })
            return prepareCurrentActivePlanEdit(selection)
          }} onApply={(proposal, confirmed) => {
            const changed = proposal.after.activePlan.sessions.find(session => session.day === proposal.source.day && session.slot === proposal.source.slot)
            const inputs = changed?.prescription.kind === "RPE_TIME_RANGE" ? changed.prescription.catalogWorkout?.inputs : undefined
            if (proposal.action === "CATALOG" && inputs && !areCatalogPaceSourcesCurrent(inputs)) return Promise.resolve({
              kind: "blocked" as const, message: "기준 기록이 바뀌었어요. 최신 기록을 다시 선택해 주세요.",
            })
            return applyActivePlanEdit(proposal, confirmed)
          }} records={records} />
        : <>
      <ActivePlan
        state={state}
        cloudPersistence={cloudPersistence}
        onRetryCloudBackup={onRetryCloudBackup}
        showCreatedCelebration={celebrateOnMount && !creationCelebrationConsumed}
        onCreatedCelebrationConsumed={consumeCreationCelebration}
        onProgress={saveProgress}
        writingProgress={writingProgress}
        pendingPain={pendingPain}
        onNextFrame={() => void startNextFrame()}
        onActivateNextFrame={(nextCurrentCheck, recoveryConfirmed) => void activateNextFrame(nextCurrentCheck, recoveryConfirmed)}
        onCheckDetailedExecution={checkDetailedExecution}
        onWriteSessionLog={onWritePlannedSessionLog === undefined ? undefined : writePlannedSessionLog}
        returnToSession={returnToSession}
        executionMessage={executionMessage}
        executionBlocked={executionBlocked}
        executionUnavailableReason={executionUnavailableReason}
        onReloadForExecution={reloadForExecution}
        saveNotice={pendingPain ? <div className="plan-inline-error" role={writingProgress ? "status" : "alert"}>
          <p>{writingProgress ? "통증 체크를 확인하고 있어요." : "통증 체크가 저장되지 않아 시작을 보류해요."}</p>
          {retry?.kind === "progress"
            ? <button className="plan-text-action" type="button" disabled={!!progressHold} onClick={retryPendingWrite}>진행 상태 다시 저장하기</button>
            : !writingProgress && error && <p>{error}</p>}
        </div> : loadingHistory ? <p role="status">이전 계획을 확인하고 있어요.</p>
          : error !== null ? <div className="plan-inline-error" role="alert">
          <p>{error}</p>
          {retry?.kind === "progress" && <button className="plan-text-action" type="button" disabled={!!progressHold} onClick={retryPendingWrite}>
            진행 상태 다시 저장하기
          </button>}
        </div> : undefined}
        onEditPlan={state.version === 3 && !pendingPain ? () => { setEditTarget(undefined); setEditing("hub") } : undefined}
        onManagePaceRecords={onManagePaceRecords}
        onEditSession={state.version === 3 && !pendingPain ? session => { setEditTarget({ day: session.day, slot: session.slot }); setEditing("workout") } : undefined}
      />
      {!pendingPain && error !== null && (
        <div className="plan-inline-error" role="alert">{error}</div>
      )}
      <OraclePlanReviewButton />
      {!pendingPain && retry !== null && (
        <button className="plan-text-action" type="button" disabled={retry.kind === "progress" && !!progressHold} onClick={retryPendingWrite}>
          {retry.kind === "progress"
            ? "진행 상태 다시 저장하기"
            : "선택한 다음 계획 다시 시작하기"}
        </button>
      )}
      </>}
    </div>
  )
}

type SuccessorRejectionCode = Extract<
  ActivateAcceptedSuccessorResult,
  { readonly kind: "rejected" }
>["code"]

function successorRejectionMessage(code: SuccessorRejectionCode): string {
  switch (code) {
    case "NO_PENDING_SUCCESSOR":
      return "먼저 위에서 다음 계획안을 골라 주세요. 현재 계획은 그대로예요."
    case "MUTATION_LOCK_UNAVAILABLE":
      return "이 브라우저에서는 안전한 계획 전환 잠금을 사용할 수 없어요. 현재 계획은 그대로예요."
    case "STALE_BASE":
      return "계획안을 고른 뒤 현재 계획이 바뀌었어요. 지금 기록을 기준으로 다음 계획을 다시 골라 주세요."
    case "CONTEXT_MISMATCH":
      return "현재 계획의 두 계획안 정보를 확인할 수 없어요. 현재 계획은 그대로이며 새 계획을 다시 만들어야 해요."
    case "PENDING_ENVELOPE_MISMATCH":
      return "선택해 둔 다음 계획이 현재 계획과 일치하지 않아요. 현재 기록을 기준으로 다음 계획을 다시 골라 주세요."
    case "TEMPLATE_AUTHORITY_UNAVAILABLE":
      return "상세 훈련표의 현재 승인 상태를 확인할 수 없어 다음 계획을 시작하지 않았어요."
    case "TRANSFORM_UNAVAILABLE":
      return "선택한 조정 규칙의 현재 승인 상태를 확인할 수 없어 다음 계획을 시작하지 않았어요."
    case "RECORD_SNAPSHOT_MISMATCH":
      return "다음 계획에 연결된 경기 기록이 바뀌었거나 없어졌어요. 현재 기록을 확인하고 다시 골라 주세요."
    case "RECEIPT_MISMATCH":
      return "이미 시작한 다음 계획의 확인 기록이 현재 계획과 맞지 않아요. 계획 내용을 다시 확인해 주세요."
    case "MALFORMED_INPUT":
      return "저장된 다음 계획 정보가 손상되어 시작하지 않았어요. 현재 계획은 그대로예요."
    default:
      return planErrorMessage(code)
  }
}
