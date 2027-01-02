import React from "react"
import "../components/next-action.css"
import { BookOpen, ChevronDown, ChevronRight, FileUp, Flag, FolderOpen, SlidersHorizontal, Trophy } from "lucide-react"
import { ErrorBoundary } from "../components/ErrorBoundary"
import { ACCOUNT_PLAN_EVENT, accountPlanService, accountPlansEnabled } from "../domain/account/account-plan-service"
import { ensureAccountPlanHistory } from "../domain/account/account-plan-domain"
import { PlanProgressHold, progressHoldMessage, useAccountPlanRuntime } from "./plan-beta/useAccountPlanRuntime"
import { AccountPlanHistoryControls, AccountPlanStorageControls, PlanReadNotice } from "./plan-beta/AccountPlanStorageControls"
import { AccountPlanHistoricalView } from "./plan-beta/AccountPlanHistoricalView"
import { AccountPlanLegacyRecovery } from "./plan-beta/AccountPlanLegacyRecovery"
import { archiveLegacyPlanForNewEntry, readLegacyPlanArchives } from "../domain/legacy-plan-archive"
import { materializeAccountPlan, accountPlanCapacity, type AccountPlanEntry } from "../domain/account/account-plan-document-schema"
import type {
  PlanGenerationSuccess,
  TrainingTimePreference,
} from "@impl/plan-generator/types"
import type { SafetyGateDecision } from "@impl/safety-gate/gate"
import {
  confirmCycleEdit,
  evaluatePlanSafety,
  draftLongRunChoices,
  forgetCyclePreview,
  generatePlanFromDraft,
} from "../domain/plan-beta-flow"
import { useCoachPreview } from "./plan-beta/use-coach-preview"
import { coachMethods, planMethod, previewCoachMethod, type CoachMethod, type CoachMethodPreview } from "../domain/coach-method"
import { generateRunnerDraft, type FirstMainAnswer, type FirstMainChoice } from "../domain/first-main-choice"
import { CoachMethodReview, FirstMainReview } from "./plan-beta/CoachMethodChoice"
import type {
  PlanAthleteEvidence,
  PlanCurrentCheck,
  PlanDraftGeneration,
} from "../domain/plan-beta-flow"
import {
  loadPlanBetaState,
  loadPreviousIntake,
  savePlanBetaState,
  restorePlanBetaStateIfMissing,
  readPlanBetaStateFromStorage,
  activePlanBetaStorageKey,
} from "../domain/plan-beta-store"
import type {
  PlanBetaIntake,
  PlanBetaState,
} from "../domain/plan-beta-store"
import type { JournalEntryType } from "./log-entry/shared"
import { PlanCandidates } from "./plan-beta/PlanCandidates"
import type { InitialMainCandidateReview } from "./plan-beta/PlanCandidates"
import { applyInitialMainConditions, applyInitialMainManual, reviewInitialMainConditions } from "../domain/initial-main-conditions"
import type { InitialMainInput } from "../domain/initial-main-conditions"
import { getPlanMutationLockManager, PLAN_BETA_MUTATION_LOCK_NAME } from "../domain/plan-mutation-lock"
import { pendingRecovery, type CatalogCycleDraftContext } from "../domain/catalog-cycle-draft"
import type { CatalogCycleSuccessorSummary } from "../domain/catalog-cycle-successor"
import { usePlanDraftNavigationGuard } from "./plan-beta/usePlanDraftNavigationGuard"
import { PlanIntake } from "./plan-beta/PlanIntake"
import { PrecisionPlanIntake, PrecisionPlanSummary } from "./plan-beta/PrecisionPlanIntake"
import { completePrecisionOrigins, restoredPrecisionOrigins } from "./plan-beta/precision-plan-intake"
import type { PrecisionPlanOrigins, PrecisionPlanField } from "./plan-beta/precision-plan-intake"
import { PlanIntakeMode } from "./plan-beta/PlanIntakeMode"
import "./plan-beta/PlanEntryOptions.css"
import type { IntakeStep } from "./plan-beta/PlanIntake"
import { NotationReader } from "./plan-beta/NotationReader"
import { RaceDatePreview } from "./plan-beta/RaceDatePreview"
import {
  saveSelectedPlanCandidate,
} from "./plan-beta/plan-selection"
import type { CandidateSelection } from "./plan-beta/plan-selection"
import { planErrorMessage } from "./plan-beta/plan-feedback"
import { activeAthleteRecordsStorageKey, cacheConfirmedAthleteRecords } from "../domain/athlete-records"
import { readEligibleAccountPaceRecords } from "../domain/account/eligible-account-pace-records"
import { ACCOUNT_ATHLETE_RECORD_EVENT, readAccountAthleteRecordsState } from "../domain/account/account-athlete-record-service"
import { InstantPlanEntryForm } from "../components/instant-plan/InstantPlanEntryForm"
import type { InstantPlanEntry } from "../domain/instant-plan-contract"
import { prepareAccountInstantPlanEntry } from "../domain/account/instant-plan-record-save"
import { prepareInstantIntake, refreshNoRecordFocus } from "./plan-beta/instant-plan-intake"
import { confirmedAvailability, nextFrameWindow, nextScheduleDraft, previousSlotsForReview, slotsForReview, type ScheduleProblem } from "../domain/plan-schedule"
import { withOwnFocus } from "../domain/event-main-mix"
import { thirdMainDays, type ThirdMainDecision } from "../domain/third-main"
import { PersonalScheduleEditor } from "./plan-beta/PersonalScheduleEditor"
import { NextFrameTime } from "./plan-beta/NextFrameTime"
import { planIntakeSchema, sameStoredContent } from "../domain/plan-beta-schema"
import type { CandidatePrescriptionBinding } from "../domain/plan-candidate-prescription"
import { samePlanSessionTarget, type PlanSessionTarget, type CandidateSessionTargets } from "../domain/plan-session-target"
import {
  eventGroupForDistance,
  firstUnansweredQuickStep,
  previousIntakeStep,
  QUICK_INTAKE_DEFAULTS,
  withQuickDefaults,
} from "./plan-beta/plan-intake-navigation"
import { PlanBlockedGuide } from "./plan-beta/PlanBlockedGuide"
import {
  backupActivePlanToServer,
  loadLatestPlanFromServer,
  planCloudBackupEnabled,
} from "../domain/account/plan-cloud-backup"
import type { PlanCloudPersistenceState } from "../domain/account/plan-cloud-backup"
import type { PlannedSessionLogDraft } from "../domain/planned-session-link"
import { useActiveContentScroll } from "../hooks/useActiveContentScroll"
import { useTaskFlowBack } from "../hooks/useTaskFlowBack"
import { useOrderedStepMotion } from "../hooks/useOrderedStepMotion"
import { useAutoAdvanceActivation } from "../hooks/useAutoAdvanceActivation"
import { resolvePlanMethodChange } from "../domain/plan-method-selection"
import { todayISO } from "../domain/journal-store"
import { localJournalScopeGeneration, onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { localAccountScopeIsCurrent, localAccountScopeSnapshot } from "../domain/account/local-account-scope"
import type { PlanExecutionFeedback } from "./plan-beta/PlanActiveState"
import { runDraftSafeNavigation } from "../domain/unsaved-draft-navigation"
import { AdjustedPlanSchedule } from "./plan-beta/AdjustedPlanSchedule"
import { AdjustedPlanEditFlow } from "./plan-beta/AdjustedPlanEditFlow"
import { matchingAdjustmentEntry } from "./plan-beta/adjustment-entry"
import { AdjustedPlanNextFlow, readOperatingAdjustedEvidence } from "./plan-beta/AdjustedPlanNextFlow"
import { exportAdjustedPlanBackup } from "../domain/adjusted-plan-backup"
import { AdjustedPlanImport } from "./plan-beta/AdjustedPlanImport"
import { AdjustedPlanScheduleV3 } from "./plan-beta/AdjustedPlanScheduleV3"
import { MultiAdjustedPlanScheduleV3 } from "./plan-beta/MultiAdjustedPlanScheduleV3"
import { RETAINED_MULTI_ADJUSTED_EVIDENCE_V3 } from "../domain/adjusted-plan-storage-v6"
import type { RetainedMultiAdjustedEvidenceV3 } from "../domain/selected-multi-adjusted-plan-v3"
import { RETAINED_ADJUSTED_PLAN_EVIDENCE_V3 } from "../domain/adjusted-plan-storage-v5"
import type { RetainedAdjustedPlanEvidenceV3 } from "../domain/selected-adjusted-plan-v3"
import { AdjustedPlanNextFlowV3 } from "./plan-beta/AdjustedPlanNextFlowV3"
import { matchingAdjustmentEntryV3, type PlanAdjustmentResolverV3, type AdjustmentEntryV3 } from "./plan-beta/adjustment-entry-v3"
import { AdjustedPlanEditFlowV3 } from "./plan-beta/AdjustedPlanEditFlowV3"
import { MultiAdjustedPlanEditFlowV3 } from "./plan-beta/MultiAdjustedPlanEditFlowV3"
import { MultiAdjustedPlanNextFlowV3 } from "./plan-beta/MultiAdjustedPlanNextFlowV3"
import { MultiPlanCloudControlsV3 } from "./plan-beta/MultiPlanCloudControlsV3"
import { readCurrentMultiRestoreReviewV3 } from "../domain/multi-plan-restore-review-v3"
import { matchingMultiAdjustmentEntryV3, type PlanMultiAdjustmentResolverV3, type MultiAdjustmentEditorEntryV3 } from "./plan-beta/multi-adjustment-entry-v3"
const readOperatingV3Evidence = () => RETAINED_ADJUSTED_PLAN_EVIDENCE_V3
const readOperatingMultiV3Evidence = () => RETAINED_MULTI_ADJUSTED_EVIDENCE_V3

type AdjustmentEntry = Pick<React.ComponentProps<typeof AdjustedPlanEditFlow>, "seed" | "readReview" | "locks">
export type PlanAdjustmentResolver = (context: {
  generated: PlanGenerationSuccess; gate: SafetyGateDecision; intake: PlanBetaIntake;
  athleteEvidence: PlanAthleteEvidence; currentCheck: PlanCurrentCheck;
  candidateId: string; startDate: string;
}) => AdjustmentEntry | null

const AthleteRecords = React.lazy(() => import("./AthleteRecords").then(module => ({ default: module.AthleteRecords })))
const PlanActiveState = React.lazy(() => import("./plan-beta/PlanActiveState").then(module => ({ default: module.PlanActiveState })))
const GoalTrainingProgramFlow = React.lazy(() => import("./plan-beta/GoalTrainingProgramFlow").then(module => ({ default: module.GoalTrainingProgramFlow })))

const INTAKE_MOTION_ORDER: readonly IntakeStep[] = [
  "goal",
  "experience",
  "days",
  "safety",
  "preview",
  "division",
  "focus",
  "template",
  "frame-length",
  "training-time",
  "two-a-day",
  "race-date",
]

/** 다듬기에서 열 수 있는 단계. 결과 화면에서 하나씩 열고, 고르면 바로 결과로 돌아간다. */
const REFINE_STEPS: readonly IntakeStep[] = [
  "goal",
  "experience",
  "days",
  "division",
  "focus",
  "template",
  "frame-length",
  "training-time",
  "two-a-day",
  "race-date",
]

function AccountPlanHistoryList({ plans }: { plans: AccountPlanEntry[] }) {
  const [expanded, setExpanded] = React.useState<string | null>(null)
  const [visibleCount, setVisibleCount] = React.useState(10)
  return <>
    {plans.slice(0, visibleCount).map(p => <details key={p.planId} open={expanded === p.planId}
      onToggle={event => {
        const open = event.currentTarget.open
        setExpanded(current => open ? p.planId : current === p.planId ? null : current)
      }}>
      <summary>{p.archivedAt!.slice(0, 10)} 보관</summary>
      {expanded === p.planId && <AccountPlanHistoricalView packet={materializeAccountPlan(p)} verificationPending={p.snapshot.evidence !== null} />}
    </details>)}
    {visibleCount < plans.length && <button type="button" onClick={() => setVisibleCount(count => count + 10)}>
      보관한 계획 더 보기 ({Math.min(visibleCount, plans.length)}/{plans.length})
    </button>}
  </>
}

export function PlanBeta(props: Omit<React.ComponentProps<typeof PlanBetaContent>, "goalProgramEntry" | "accountOwnsRead">) {
  const service = accountPlanService(), { view, retry } = useAccountPlanRuntime(service)
  const [goalSession, setGoalSession] = React.useState<{ owner: string | null; generation: number } | null>(null)
  const goalEntryButton = React.useRef<HTMLButtonElement>(null)
  const goalEntryDescription = React.useId()
  React.useEffect(() => onLocalJournalScopeChange(() => setGoalSession(null)), [])
  const closeGoalProgram = () => {
    setGoalSession(null)
    requestAnimationFrame(() => {
      const button = goalEntryButton.current
      const options = button?.closest("details")
      if (options) options.open = true
      button?.focus()
    })
  }
  const [error, setError] = React.useState<string | null>(null)
  const [archiveReview, setArchiveReview] = React.useState<{ fingerprint: string; planId: string } | null>(null)
  const [historyPanel, setHistoryPanel] = React.useState({ service, open: false, paused: false })
  const historyOpen = historyPanel.service === service && historyPanel.open
  const historyPaused = historyPanel.service === service && historyPanel.paused
  React.useEffect(() => { setArchiveReview(null); setError(null) }, [service])
  const historical = view?.currentPlan?.kind === "evidence_required" ? view.currentPlan.packet : null
  const collection = view && "historyLoaded" in view ? view : null
  const needsHistoryForNewPlan = !!collection && !collection.currentPlan && !collection.historyLoaded && collection.totalPlans > 0
  React.useEffect(() => {
    if (needsHistoryForNewPlan && !historyPaused && collection?.historyStatus === "IDLE") void ensureAccountPlanHistory()
  }, [needsHistoryForNewPlan, historyPaused, collection?.historyStatus])
  const historyCount = collection?.totalPlans ?? view?.confirmedDocument?.data.plans.length ?? 0
  const loadHistory = () => {
    if (accountPlanService() !== service) return
    setHistoryPanel({ service, open: historyOpen, paused: false })
    void ensureAccountPlanHistory()
  }
  const cancelHistoryRequest = service && "cancelHistory" in service && typeof service.cancelHistory === "function" ? service.cancelHistory : undefined
  const cancelHistory = cancelHistoryRequest ? () => {
    if (accountPlanService() !== service) return
    setHistoryPanel({ service, open: historyOpen, paused: true })
    cancelHistoryRequest()
  } : undefined
  const historyControls = collection && <AccountPlanHistoryControls status={collection.historyStatus}
    progress={collection.historyProgress}
    onRetry={loadHistory} onCancel={cancelHistory} />
  const accountContentOwnsEntry = !!collection?.legacyPending || needsHistoryForNewPlan || historical !== null
  const goalProgramEntry = <div className="plan-program-entry">
    <button className="plan-entry-link" type="button" ref={goalEntryButton} aria-label="10km 한 달 훈련표" aria-describedby={goalEntryDescription} onClick={() => {
      const context = { owner: localAccountScopeSnapshot(), generation: localJournalScopeGeneration() }
      runDraftSafeNavigation(() => setGoalSession(context), false,
        () => localAccountScopeIsCurrent(context.owner) && context.generation === localJournalScopeGeneration())
    }}><Flag size={18} aria-hidden="true" /><span>10km 한 달 훈련표<small id={goalEntryDescription}>별도 프로그램으로 보기</small></span><ChevronRight size={18} aria-hidden="true" /></button>
  </div>
  if (goalSession && localAccountScopeIsCurrent(goalSession.owner) && goalSession.generation === localJournalScopeGeneration()) {
    return <ErrorBoundary><React.Suspense fallback={<p role="status">훈련표를 열고 있어요.</p>}>
      <GoalTrainingProgramFlow key={`${goalSession.owner}:${goalSession.generation}`} onClose={closeGoalProgram} onOpenActive={closeGoalProgram} />
    </React.Suspense></ErrorBoundary>
  }
  const initialRead = !!view && !view.document && !collection?.legacyPending
  return <div className="account-plan-runtime">
    {view && <AccountPlanStorageControls status={view.status} evidenceRequired={historical !== null}
      initialRead={initialRead}
      storageUnavailable={collection?.storageUnavailable}
      capacity={!collection && view.document ? accountPlanCapacity(view.document) : undefined}
      collectionCount={collection?.totalPlans}
      browserSupported={collection?.browserSupported}
      retryAvailable={!collection?.legacyPending}
      onRetry={() => {
        if (service !== accountPlanService()) return
        void (view.status === "PENDING" ? retry() : service?.hydrate())
      }}
      onUseServer={collection?.legacyPending ? undefined : () => { if (service && view.fingerprint) void service.useServerCurrent(view.fingerprint).then(result => {
        if (accountPlanService() === service) setError(result === "ACCOUNT" ? null : "서버 계획을 확인하지 못했어요. 두 수정본은 그대로 보존돼 있어요.")
      }) }} />}
    {error && <p role="alert">{error}</p>}
    {collection?.currentPlan && !historyOpen && ["LOADING", "FAILED"].includes(collection.historyStatus) &&
      <section className="account-plan-storage" aria-label="이전 계획 확인">{historyControls}</section>}
    {collection?.legacyPending && service && "recoverLegacyPending" in service && <AccountPlanLegacyRecovery service={service} view={collection} />}
    {collection?.migrationRequired && !collection.legacyPending && <section aria-label="기존 계획 보관 방식 이전">
      <p>기존 계정 계획을 계획별 저장 방식으로 옮길 수 있어요. 이전 원본은 삭제하지 않아요.</p>
      <button type="button" disabled={!["READY", "EMPTY"].includes(collection.status)} onClick={async () => {
        if (!service || !("migrateLegacy" in service)) return
        const result = await service.migrateLegacy()
        if (accountPlanService() === service) setError(result === "ACCOUNT" ? null : planErrorMessage(`ACCOUNT_PLAN_${result}`))
      }}>원본 유지하고 저장 방식 이전</button>
    </section>}
    {view?.currentPlan && view.fingerprint && <button type="button" disabled={view.status !== "READY"} onClick={() =>
      setArchiveReview({ fingerprint: view.fingerprint!, planId: view.currentPlan!.planId })}>현재 계획 보관</button>}
    {archiveReview && <section role="alertdialog" aria-label="현재 계획 보관 확인">
      <p>원본과 진행 기록을 보관하고 계정의 현재 계획을 끝낼까요?</p>
      <button type="button" onClick={() => setArchiveReview(null)}>취소</button>
      <button type="button" onClick={async () => {
        if (!service) return
        const result = await service.mutate({ kind: "ARCHIVE", planId: archiveReview.planId }, archiveReview.fingerprint)
        if (accountPlanService() !== service) return
        setArchiveReview(null); setError(result === "ACCOUNT" ? null : planErrorMessage(`ACCOUNT_PLAN_${result}`))
      }}>보관하고 현재 계획 끝내기</button>
    </section>}
    {collection?.legacyPending ? collection.currentPlan?.packet && <AccountPlanHistoricalView packet={collection.currentPlan.packet} verificationPending /> : needsHistoryForNewPlan ? <section className="account-plan-storage" aria-label="이전 계획 확인">
      {!historyOpen && historyControls}
    </section> : historical ? <AccountPlanHistoricalView packet={historical} /> :
      <PlanProgressHold.Provider value={progressHoldMessage(view)}>
        <PlanBetaContent {...props} accountOwnsRead={initialRead} goalProgramEntry={goalProgramEntry} />
      </PlanProgressHold.Provider>}
    {historyCount > (view?.currentPlan ? 1 : 0) && <details className="account-plan-history" open={historyOpen} onToggle={event => {
      const open = event.currentTarget.open
      setHistoryPanel({ service, open, paused: historyPaused })
      if (open && accountPlanService() === service && !historyPaused) void ensureAccountPlanHistory()
    }}><summary>보관한 계획 원본</summary>
      {historyOpen && <>
        {historyControls}
        {(!collection || collection.historyLoaded) && <AccountPlanHistoryList key={localAccountScopeSnapshot()}
          plans={view?.confirmedDocument?.data.plans.filter(p => p.archivedAt) ?? []} />}
      </>}
    </details>}
    {accountContentOwnsEntry && goalProgramEntry}
  </div>
}

function LegacyPlanArchiveDownloads({ revision }: { readonly revision: unknown }) {
  const scope = localAccountScopeSnapshot()
  const read = React.useMemo(() => readLegacyPlanArchives(), [revision, scope])
  const [error, setError] = React.useState(false)
  if (read.kind === "unavailable") return <p role="status">보관한 이전 계획을 확인하지 못했어요.</p>
  if (read.archives.length === 0) return null
  return <details className="plan-detailed-options">
    <summary>보관한 이전 계획</summary>
    <p>이전 계획은 원문 그대로 이 기기에 보관돼 있어요. 현재 훈련 계획으로 사용하지 않아요.</p>
    {read.archives.map((entry, index) => <button key={`${entry.archivedAt}:${index}`} className="plan-text-action" type="button" onClick={() => {
      let url: string | undefined
      try {
        const current = readLegacyPlanArchives()
        if (!localAccountScopeIsCurrent(scope) || current.kind !== "loaded"
            || current.archives[index]?.raw !== entry.raw || current.archives[index]?.archivedAt !== entry.archivedAt) throw Error("Archive changed")
        url = URL.createObjectURL(new Blob([entry.raw], { type: "application/json" }))
        const link = document.createElement("a")
        link.href = url; link.download = `trainoracle-previous-plan-${entry.archivedAt.slice(0, 10)}-${index + 1}.json`
        link.click(); setError(false)
      } catch { setError(true) }
      finally { if (url !== undefined) { const downloadUrl = url; window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000) } }
    }}>이전 계획 {index + 1} 내려받기</button>)}
    {error && <p role="alert">보관한 계획을 내려받지 못했어요. 원문은 그대로 있으니 다시 시도해 주세요.</p>}
  </details>
}

function PlanBetaContent(props: Omit<React.ComponentProps<typeof LegacyPlanBeta>, "onAdjustedStored" | "storageRead" | "goalProgramEntry"> & {
  readonly accountOwnsRead: boolean
  readonly readAdjustedEvidence?: React.ComponentProps<typeof AdjustedPlanNextFlow>["readEvidence"]
  readonly readAdjustedEvidenceV3?: () => readonly RetainedAdjustedPlanEvidenceV3[]
  readonly readMultiAdjustedEvidenceV3?: () => readonly RetainedMultiAdjustedEvidenceV3[]
  readonly readMultiRestoreReviewV3?: React.ComponentProps<typeof MultiPlanCloudControlsV3>["readRestoreReview"]
  readonly adjustmentResolverV3?: PlanAdjustmentResolverV3
  readonly goalProgramEntry?: React.ReactNode
}) {
  const readEvidence = props.readAdjustedEvidence ?? readOperatingAdjustedEvidence
  const readV3Evidence = props.readAdjustedEvidenceV3 ?? readOperatingV3Evidence
  const readMultiV3Evidence = props.readMultiAdjustedEvidenceV3 ?? readOperatingMultiV3Evidence
  const readCurrent = React.useCallback(() => readPlanBetaStateFromStorage(readEvidence(), readV3Evidence(), readMultiV3Evidence), [readEvidence, readV3Evidence, readMultiV3Evidence])
  const [read, setRead] = React.useState(readCurrent)
  const [nextOpen, setNextOpen] = React.useState(false)
  const [importOpen, setImportOpen] = React.useState(false)
  const [revision, setRevision] = React.useState(0)
  const legacyMounted = React.useRef(false)
  const storageUnavailable = read.kind === "invalid" || read.kind === "storage_error"
  const keepLegacy = read.kind === "loaded" || read.kind === "missing" || storageUnavailable && legacyMounted.current
  legacyMounted.current = keepLegacy
  const prepareNext = async (kind: typeof read.kind) => {
    const scope = localAccountScopeSnapshot()
    const expected = read.kind === "adjusted_loaded" || read.kind === "adjusted_v3_loaded" || read.kind === "multi_adjusted_v3_loaded"
      ? read.state.contentFingerprint : null
    const ready = accountPlansEnabled() ? await ensureAccountPlanHistory() : true
    if (localAccountScopeSnapshot() !== scope) return
    if (!ready) return
    const current = readCurrent(); setRead(current)
    if ((current.kind === "adjusted_loaded" || current.kind === "adjusted_v3_loaded" || current.kind === "multi_adjusted_v3_loaded")
      && current.kind === kind && current.state.contentFingerprint === expected) setNextOpen(true)
  }
  React.useEffect(() => {
    const refresh = () => { legacyMounted.current = false; setImportOpen(false); setNextOpen(false); setRead(readCurrent()); setRevision(value => value + 1) }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== activePlanBetaStorageKey()) return
      // Keep an in-progress legacy candidate mounted; its save gate checks the current stored plan.
      setRead(readCurrent())
    }
    const unsubscribe = onLocalJournalScopeChange(refresh)
    const onAccountPlan = () => setRead(readCurrent())
    window.addEventListener(ACCOUNT_PLAN_EVENT, onAccountPlan)
    window.addEventListener("storage", onStorage)
    return () => { unsubscribe(); window.removeEventListener("storage", onStorage); window.removeEventListener(ACCOUNT_PLAN_EVENT, onAccountPlan) }
  }, [readCurrent])
  // The legacy view owns its live save/restore state; reuse it instead of reading storage again.
  const legacyOwnsEntry = keepLegacy && !storageUnavailable && !importOpen
    && (read.kind === "loaded" || read.kind === "missing")
  const renderContent = () => {
  if (read.kind === "multi_adjusted_v3_loaded" && nextOpen && !importOpen) return <MultiAdjustedPlanNextFlowV3
    key={`${localAccountScopeSnapshot()}:${read.state.contentFingerprint}`}
    loaded={read} resolver={props.multiAdjustmentResolverV3} readEvidence={readMultiV3Evidence}
    onBack={() => { setNextOpen(false); setRead(readCurrent()) }}
    onSaved={() => { setNextOpen(false); setRead(readCurrent()) }} />
  if (read.kind === "multi_adjusted_v3_loaded" && !importOpen) return <MultiAdjustedPlanScheduleV3
    key={`${localAccountScopeSnapshot()}:${read.state.selection.contentFingerprint}`}
    loaded={{ ...read, kind: "loaded" }} readEvidence={readMultiV3Evidence} onStoredChange={() => setRead(readCurrent())} onImportPlan={() => setImportOpen(true)}
    onPrepareNext={() => { void prepareNext("multi_adjusted_v3_loaded") }}
    returnToSession={props.returnToSession} onWritePlannedSessionLog={props.onWritePlannedSessionLog === undefined ? undefined : draft => {
      const current = readCurrent()
      if (current.kind !== "multi_adjusted_v3_loaded" || current.state.contentFingerprint !== read.state.contentFingerprint) {
        setRead(current); return
      }
      props.onWritePlannedSessionLog?.(draft)
    }} />
  if (read.kind === "adjusted_v3_loaded" && nextOpen && !importOpen) return <AdjustedPlanNextFlowV3
    key={`${localAccountScopeSnapshot()}:${read.state.contentFingerprint}`}
    loaded={read} resolver={props.adjustmentResolverV3} readEvidence={readV3Evidence}
    onBack={() => { setNextOpen(false); setRead(readCurrent()) }}
    onSaved={() => { setNextOpen(false); setRead(readCurrent()) }} />
  if (read.kind === "adjusted_v3_loaded" && !importOpen) return <AdjustedPlanScheduleV3
    key={`${localAccountScopeSnapshot()}:${read.state.selection.contentFingerprint}`}
    loaded={{ ...read, kind: "loaded" }} readEvidence={readV3Evidence} onStoredChange={() => setRead(readCurrent())}
    onPrepareNext={() => { void prepareNext("adjusted_v3_loaded") }}
    onImportPlan={() => setImportOpen(true)} returnToSession={props.returnToSession} onWritePlannedSessionLog={props.onWritePlannedSessionLog === undefined ? undefined : draft => {
      const current = readCurrent()
      if (current.kind !== "adjusted_v3_loaded" || current.state.contentFingerprint !== read.state.contentFingerprint) {
        setRead(current); return
      }
      props.onWritePlannedSessionLog?.(draft)
    }} />
  if (importOpen) return <AdjustedPlanImport readEvidence={readEvidence} readEvidenceV3={readV3Evidence} readMultiEvidenceV3={readMultiV3Evidence}
    onBack={() => { setImportOpen(false); setRead(readCurrent()) }} />
  if (read.kind === "adjusted_loaded" && nextOpen) return <AdjustedPlanNextFlow
    key={`${localAccountScopeSnapshot()}:${read.state.contentFingerprint}`}
    loaded={read} adjustmentResolver={props.adjustmentResolver} readEvidence={readEvidence}
    onBack={() => { setNextOpen(false); setRead(readCurrent()) }}
    onSaved={() => { setNextOpen(false); setRead(readCurrent()) }} />
  if (read.kind === "adjusted_loaded") return <AdjustedPlanSchedule
    readEvidence={readEvidence}
    key={`${localAccountScopeSnapshot()}:${read.state.selection.contentFingerprint}`}
    onStoredChange={() => setRead(readCurrent())}
    onExportPlan={() => exportAdjustedPlanBackup(read.state.contentFingerprint, readEvidence())}
    onImportPlan={() => setImportOpen(true)}
    onPrepareNext={() => { void prepareNext("adjusted_loaded") }}
    loaded={read} onWritePlannedSessionLog={props.onWritePlannedSessionLog === undefined ? undefined : draft => {
      const current = readCurrent()
      if (current.kind !== "adjusted_loaded" || current.state.contentFingerprint !== read.state.contentFingerprint) {
        setRead(current)
        return
      }
      props.onWritePlannedSessionLog?.(draft)
    }} returnToSession={props.returnToSession} />
  // A missing account response is not a browser storage failure. Keep the draft mounted below.
  const storageError = storageUnavailable && !props.accountOwnsRead ? <PlanReadNotice
    title="저장된 계획을 확인하지 못했어요"
    detail={read.kind === "storage_error"
      ? "브라우저에서 저장을 허용했는지 확인해 주세요. 기존 데이터는 지우지 마세요."
      : "계획을 지우거나 새 계획으로 바꾸지 않았어요. 저장된 형식을 읽을 수 없어요."}
    onRetry={() => setRead(readCurrent())} /> : null
  if (!keepLegacy) return storageError
  return <>{storageError}<div hidden={storageUnavailable}>
    <LegacyPlanBeta key={revision} {...props} storageRead={read} goalProgramEntry={legacyOwnsEntry ? props.goalProgramEntry : undefined}
      onAdjustedStored={() => setRead(readCurrent())}
      planImportEntry={<div className="plan-program-entry"><button className="plan-entry-link plan-entry-link--secondary" type="button" onClick={() => setImportOpen(true)}><FileUp size={18} aria-hidden="true" /><span>개인 계획 파일 불러오기</span><ChevronRight size={18} aria-hidden="true" /></button></div>}
      planTools={<>
    <LegacyPlanArchiveDownloads revision={read} />
    {read.kind === "missing" && <MultiPlanCloudControlsV3 fingerprint={null} readEvidence={readMultiV3Evidence}
      readRestoreReview={props.readMultiRestoreReviewV3 ?? readCurrentMultiRestoreReviewV3} onCurrentRestored={() => setRead(readCurrent())} />}</>} />
  </div></>
  }
  return <>{renderContent()}{!legacyOwnsEntry && props.goalProgramEntry}</>
}

function LegacyPlanBeta({
  onWriteLog,
  onManageRecords,
  onWritePlannedSessionLog,
  returnToSession,
  startEvent,
  adjustmentResolver,
  adjustmentResolverV3,
  multiAdjustmentResolverV3,
  onAdjustedStored,
  storageRead,
  planTools,
  planImportEntry,
  goalProgramEntry,
}: {
  readonly onWriteLog?: (entryType?: JournalEntryType) => void
  readonly onManageRecords?: () => void
  readonly onWritePlannedSessionLog?: (draft: PlannedSessionLogDraft) => void
  readonly returnToSession?: PlannedSessionLogDraft["link"]
  readonly adjustmentResolver?: PlanAdjustmentResolver
  readonly adjustmentResolverV3?: PlanAdjustmentResolverV3
  readonly multiAdjustmentResolverV3?: PlanMultiAdjustmentResolverV3
  /** The event chosen on Home; the plan questions then begin with the record. */
  readonly startEvent?: InstantPlanEntry["eventDistanceM"]
  readonly onAdjustedStored: () => void
  readonly storageRead: ReturnType<typeof readPlanBetaStateFromStorage>
  readonly planTools?: React.ReactNode
  readonly planImportEntry?: React.ReactNode
  readonly goalProgramEntry?: React.ReactNode
}) {
  const [adjusting, setAdjusting] = React.useState<{ entry: AdjustmentEntry; revision: number } | null>(null)
  const [adjustingV3, setAdjustingV3] = React.useState<{ entry: AdjustmentEntryV3; revision: number } | null>(null)
  const [adjustingMultiV3, setAdjustingMultiV3] = React.useState<{ entry: MultiAdjustmentEditorEntryV3; revision: number } | null>(null)
  const [stored, setStored] = React.useState<PlanBetaState | null>(
    () => loadPlanBetaState(),
  )
  const [executionFeedback, setExecutionFeedback] = React.useState<PlanExecutionFeedback | null>(null)
  React.useEffect(() => onLocalJournalScopeChange(() => setExecutionFeedback(null)), [])
  const legacyArchivePending = React.useRef(false)
  const [legacyArchiving, setLegacyArchiving] = React.useState(false)
  const [legacyArchiveError, setLegacyArchiveError] = React.useState<string | null>(null)
  const [nextPredecessor, setNextPredecessor] = React.useState<Extract<PlanBetaState, { version: 3 }> | null>(null)
  const [confirmedContinuation, setConfirmedContinuation] = React.useState<string | undefined>()
  const [scheduleOnly, setScheduleOnly] = React.useState<{ problem?: ScheduleProblem | undefined } | null>(null)
  const [cycleDraft, setCycleDraft] = React.useState<CatalogCycleDraftContext | null>(null)
  const [cycleSummary, setCycleSummary] = React.useState<CatalogCycleSuccessorSummary | null>(null)
  const pendingNextReceipt = React.useRef<Extract<PlanBetaState, { version: 3 }> | null>(null)
  React.useEffect(() => {
    const refresh = () => {
      const next = loadPlanBetaState()
      // History progress is not a change to the active prescription or its UI flow.
      setStored(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
    }
    window.addEventListener(ACCOUNT_PLAN_EVENT, refresh)
    return () => window.removeEventListener(ACCOUNT_PLAN_EVENT, refresh)
  }, [])
  const [cloudRestorePending, setCloudRestorePending] = React.useState(
    stored === null && planCloudBackupEnabled(),
  )
  const [cloudPersistence, setCloudPersistence] = React.useState<PlanCloudPersistenceState>(
    planCloudBackupEnabled() ? "CHECKING" : "DEVICE_ONLY",
  )
  const cloudBackupAttempt = React.useRef(0)
  const previousIntake = React.useState(() => {
    const saved = loadPreviousIntake()
    const prior = planIntakeSchema.safeParse(saved)
    const today = todayISO()
    if (stored || !prior.success || !prior.data.personalSchedule || prior.data.personalSchedule.startDate >= today) return saved
    // A new draft can reuse availability, never the archived workout dates.
    const personalSchedule = nextScheduleDraft(prior.data.personalSchedule, prior.data.requestedFrameLength, today)
    return { ...prior.data, personalSchedule, startDate: personalSchedule.startDate }
  })[0]
  const [instantEntryOpen, setInstantEntryOpen] = React.useState(previousIntake === null && stored === null)
  const [instantEntry, setInstantEntry] = React.useState<InstantPlanEntry | undefined>()
  const [instantEntryDirty, setInstantEntryDirty] = React.useState(false)
  const [instantEntryError, setInstantEntryError] = React.useState<string | null>(null)
  const [recordDateRequested, setRecordDateRequested] = React.useState(false)
  const [activePlanEditing, setActivePlanEditing] = React.useState(false)
  const lastStorageRead = React.useRef(storageRead)
  React.useEffect(() => {
    if (lastStorageRead.current === storageRead) return
    lastStorageRead.current = storageRead
    // A storage event may refresh an active view, but cannot replace an athlete's
    // unfinished candidate or next-frame draft. Its save gate checks the live base.
    if (stored === null || nextPredecessor !== null) return
    if (storageRead.kind === "loaded") {
      setStored(previous => JSON.stringify(previous) === JSON.stringify(storageRead.state) ? previous : storageRead.state)
    } else if (storageRead.kind === "missing") {
      setStored(null)
      setGenerated(null)
      setGate(null)
      setRacePreview(null)
      setRetrySelection(null)
      setErrorCode(null)
      setCurrentCheck(null)
      setCelebrateActivePlan(false)
      setInstantEntryOpen(true)
    }
  }, [storageRead, stored, nextPredecessor])
  const [draft, setDraft] = React.useState<Partial<PlanBetaIntake>>(
    previousIntake ?? {},
  )
  const [intakeMode, setIntakeMode] = React.useState<"quick" | "precision">("quick")
  const [precisionOpen, setPrecisionOpen] = React.useState(false)
  const [inputOrigins, setInputOrigins] = React.useState<PrecisionPlanOrigins>(
    () => ({ ...restoredPrecisionOrigins(previousIntake ?? {}), startDate: "DEFAULT", targetRaceDate: "DEFAULT" }),
  )
  const rememberChoices = (...fields: PrecisionPlanField[]) => setInputOrigins(previous => ({
    ...previous, ...Object.fromEntries(fields.map(field => [field, "USER" as const])),
  }))
  const [step, setStep] = React.useState<IntakeStep>(
    () => firstUnansweredQuickStep(previousIntake ?? {}),
  )
  /** 결과 화면의 "다듬기"에서 연 질문인지. 고르면 결과로 바로 돌아간다. */
  const [refining, setRefining] = React.useState(false)
  const [generated, setGenerated] = React.useState<PlanGenerationSuccess | null>(
    null,
  )
  const [candidateKindSelection, setCandidateKindSelection] = React.useState<{
    readonly pairId: string
    readonly kind: PlanGenerationSuccess["candidates"][number]["kind"]
  } | null>(null)
  const [generatedIntake, setGeneratedIntake] =
    React.useState<PlanBetaIntake | null>(null)
  const [gate, setGate] = React.useState<SafetyGateDecision | null>(null)
  const [generatedEvidence, setGeneratedEvidence] = React.useState<PlanAthleteEvidence | null>(null)
  const [methodRequest, setMethodRequest] = React.useState<{
    original: PlanGenerationSuccess; preview: Exclude<CoachMethodPreview, { kind: "ready" }>
    displayed?: PlanGenerationSuccess["candidates"][number]
  } | null>(null)
  const [chosenMethod, setChosenMethod] = React.useState<{ plan: PlanGenerationSuccess; method: CoachMethod } | null>(null)
  const [mainReview, setMainReview] = React.useState<{
    choice: FirstMainChoice; draft: Partial<PlanBetaIntake>; revision: number; recordId: string | null
  } | null>(null)
  const [editingSchedule, setEditingSchedule] = React.useState<{
    plan: PlanGenerationSuccess; problem?: ScheduleProblem | undefined
  } | null>(null)
  // A preference belongs only to this new draft. No device profile and no
  // automatic reuse of a previous confirmation when the calendar changes.
  const draftMethod = React.useRef<CoachMethod | undefined>(undefined)
  // A week-wide shortcut must not silently replace a manual edit.
  const uneditedPlan = React.useRef<PlanGenerationSuccess | null>(null)
  // The generated plan with only its long run added or removed.
  const longRunPlan = React.useRef<PlanGenerationSuccess | null>(null)
  const [thirdMain, setThirdMain] = React.useState<ThirdMainDecision | undefined>()
  const chooseDraftMethod = (method?: CoachMethod) => { draftMethod.current = method }
  const [targetRaceDate, setTargetRaceDate] = React.useState("")
  const [racePreview, setRacePreview] = React.useState<
    Extract<PlanDraftGeneration, { readonly kind: "preview_only" }> | null
  >(null)
  const refinementReturn = React.useRef<{
    generated: PlanGenerationSuccess; gate: SafetyGateDecision; targetRaceDate: string; errorCode: string | null
    retrySelection: CandidateSelection | null
  } | null>(null)
  usePlanDraftNavigationGuard((stored === null || nextPredecessor !== null) && (
    generated !== null || refinementReturn.current !== null || racePreview !== null || instantEntry !== undefined || instantEntryDirty
    || JSON.stringify(draft) !== JSON.stringify(previousIntake ?? {})
  ))
  const [blocked, setBlocked] = React.useState(false)
  const [bodyRecheckRequested, setBodyRecheckRequested] = React.useState(false)
  const [currentCheck, setCurrentCheck] = React.useState<PlanCurrentCheck | null>(null)
  const [errorCode, setErrorCode] = React.useState<string | null>(null)
  const generationRetry = React.useRef<(() => void) | null>(null)
  React.useEffect(() => {
    const pendingPredecessor = pendingNextReceipt.current
    if (pendingPredecessor === null || stored === null
        || sameStoredContent(stored, pendingPredecessor)) return
    pendingNextReceipt.current = null
    if (nextPredecessor === null || !sameStoredContent(nextPredecessor, pendingPredecessor)) return
    // A recovered server receipt changes the confirmed plan, not the pending draft.
    // Show that confirmed state without claiming this tab created it.
    setNextPredecessor(null)
    setGenerated(null)
    setGate(null)
    setRacePreview(null)
    setBlocked(false)
    setErrorCode(null)
    setCelebrateActivePlan(false)
  }, [errorCode, nextPredecessor, stored])
  const [retrySelection, setRetrySelection] = React.useState<CandidateSelection | null>(null)
  const [selectionSaving, setSelectionSaving] = React.useState(false)
  const selectionWrite = React.useRef(false)
  const [notationReaderOpen, setNotationReaderOpen] = React.useState(false)
  const [celebrateActivePlan, setCelebrateActivePlan] = React.useState(false)
  const [athleteRecords, setAthleteRecords] = React.useState(() => [...readEligibleAccountPaceRecords()])
  const [instantRecordSaving, setInstantRecordSaving] = React.useState(false)
  const instantRecordSaveLock = React.useRef(false)
  React.useEffect(() => {
    const refresh = () => {
      const current = readAccountAthleteRecordsState()
      if (current.confirmed && current.ownerId) cacheConfirmedAthleteRecords(current.records, current.ownerId)
      setAthleteRecords([...readEligibleAccountPaceRecords()])
    }
    // Refresh the picker, never the selected pace or a plan already under review.
    // A storage event is not an account confirmation and must not refill the cache.
    const readChoices = () => setAthleteRecords([...readEligibleAccountPaceRecords()])
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === activeAthleteRecordsStorageKey()) readChoices()
    }
    const offOwner = onLocalJournalScopeChange(readChoices)
    window.addEventListener(ACCOUNT_ATHLETE_RECORD_EVENT, refresh)
    window.addEventListener("storage", onStorage)
    return () => {
      offOwner()
      window.removeEventListener(ACCOUNT_ATHLETE_RECORD_EVENT, refresh)
      window.removeEventListener("storage", onStorage)
    }
  }, [])
  const [recordsOpen, setRecordsOpen] = React.useState(false)
  const [recordReturnCount, setRecordReturnCount] = React.useState(0)
  const [candidateStartDate, setCandidateStartDate] = React.useState(todayISO)
  const longRunReview = React.useMemo(() => generated && !stored
    ? draftLongRunChoices(candidateStartDate, nextPredecessor) : undefined,
  [candidateStartDate, nextPredecessor, generated, stored])
  const earliestLongRun = longRunReview?.earliest
  const longRunRecord = longRunReview?.history
  const [selectedRecordId, setSelectedRecordId] = React.useState<string | null>(null)
  const [detailedSessionTarget, setDetailedSessionTarget] = React.useState<PlanSessionTarget | null>(null)
  const [candidateSessionTargets, setCandidateSessionTargets] = React.useState<CandidateSessionTargets>({})
  const [comparisonRecordId, setComparisonRecordId] = React.useState<string | null>(null)
  const [recordConfirmationPending, setRecordConfirmationPending] = React.useState(false)
  const draftRevision = React.useRef(0)
  const invalidateGenerationRetry = () => {
    draftRevision.current += 1
    setMainReview(null)
    generationRetry.current = null
    setErrorCode(previous => previous === "PLAN_GENERATION_FAILED" ? null : previous)
  }
  React.useEffect(() => onLocalJournalScopeChange(invalidateGenerationRetry), [])
  const discardCycle = (reason: string) => {
    draftRevision.current += 1
    generationRetry.current = null
    refinementReturn.current = null
    forgetCyclePreview(cycleDraft)
    setRacePreview(null)
    setCycleDraft(null); setCycleSummary(null); setGenerated(null); setGate(null)
    setGeneratedEvidence(null); setGeneratedIntake(null); setRetrySelection(null)
    setCurrentCheck(null); setRefining(false); setStep("safety")
    setErrorCode(reason)
    if (reason === "RECENT_JOURNAL_REQUIRES_REVIEW") setBlocked(true)
    if (reason === "COACH_ACCESS_REQUIRED" || reason === "STALE_BASE") {
      chooseDraftMethod()
      setNextPredecessor(null); setScheduleOnly(null); setStored(null); setDraft({}); setInputOrigins({})
      setInitialConfirmed(null); setSelectedRecordId(null); setComparisonRecordId(null)
      setPrecisionOpen(false); setInstantEntry(undefined); setStep("goal")
    }
  }
  useCoachPreview({ predecessor: nextPredecessor, context: cycleDraft, intake: generatedIntake,
    plan: generated ?? refinementReturn.current?.generated ?? null, racePreview: racePreview !== null,
    writing: selectionSaving, invalidate: discardCycle })
  // Kept apart from the summary: an edited plan has no summary, but the body still needs an answer.
  const recovery = React.useMemo(() => {
    if (!nextPredecessor || !generated) return
    // An unreadable journal shows nothing here. Saving rejects it on its own.
    try { return pendingRecovery(nextPredecessor, candidateStartDate) } catch { return }
  }, [nextPredecessor, generated, cycleDraft, candidateStartDate])
  const [, refreshInitialRevision] = React.useState(0)
  const [initialApplying, setInitialApplying] = React.useState(false)
  const [initialConfirmed, setInitialConfirmed] = React.useState<InitialMainCandidateReview["confirmed"]>(null)
  const draftAccountScope = React.useState(localAccountScopeSnapshot)[0]
  const initialSource = React.useRef({ generated, intake: generatedIntake, currentCheck, startDate: candidateStartDate,
    stored, nextPredecessor, errorCode, recordConfirmationPending })
  initialSource.current = { generated, intake: generatedIntake, currentCheck, startDate: candidateStartDate,
    stored, nextPredecessor, errorCode, recordConfirmationPending }
  React.useEffect(() => () => { draftRevision.current += 1 }, [])
  const [prescriptionBinding, setPrescriptionBinding] = React.useState<
    Omit<CandidatePrescriptionBinding, "generated">
  >({ kind: "fallback", code: "PACE_TARGET_FALLBACK_NO_EXPLICIT_ANCHOR" })
  const intakeQuestionRef = React.useRef<HTMLHeadingElement>(null)
  const intakeStartRef = React.useRef<HTMLElement>(null)
  const intakeMotion = useOrderedStepMotion(step, INTAKE_MOTION_ORDER)
  // PlanIntake remounts per step; retain the click-series boundary in this owner.
  const answerActivation = useAutoAdvanceActivation(step)
  const viewKey = recordsOpen
    ? "records"
    : notationReaderOpen
    ? "notation-reader"
    : stored !== null && nextPredecessor === null
    ? "active"
    : racePreview !== null
      ? "race-preview"
    : blocked
      ? "blocked"
      : mainReview && mainReview.revision === draftRevision.current && !nextPredecessor
        ? "first-main-choice"
      : generated !== null && gate !== null
        ? "candidates"
        : instantEntryOpen ? "instant-entry" : precisionOpen ? "precision-intake" : `intake-${step}`

  const canGoBackInIntake = refining || step !== "goal" || instantEntry !== undefined
  const goBackInIntake = () => {
    if (mainReview && viewKey === "first-main-choice") {
      if (selectionWrite.current || !localAccountScopeIsCurrent(draftAccountScope)) return
      invalidateGenerationRetry()
      setDraft(mainReview.draft); setCurrentCheck(null); setStep("safety")
      setIntakeMode("precision"); setPrecisionOpen(true)
      return
    }
    if (!refining && intakeMode === "precision" && step === "safety") {
      invalidateGenerationRetry()
      setPrecisionOpen(true)
      return
    }
    if (refining) {
      const previous = refinementReturn.current
      refinementReturn.current = null
      setRefining(false)
      if (previous !== null) {
        setGenerated(previous.generated)
        setGate(previous.gate)
        setTargetRaceDate(previous.targetRaceDate)
        setErrorCode(previous.errorCode)
        setRetrySelection(previous.retrySelection)
      }
      return
    }
    invalidateGenerationRetry()
    if (instantEntry !== undefined && (step === "experience" || step === "goal")) {
      setInstantEntryOpen(true)
      return
    }
    if (step !== "goal") setStep(previousIntakeStep(step, draft.eventGroup))
  }
  useTaskFlowBack({ enabled: viewKey === "first-main-choice" || (viewKey.startsWith("intake-") && canGoBackInIntake),
    busy: selectionSaving || instantRecordSaving || initialApplying, onBack: goBackInIntake })

  React.useLayoutEffect(() => {
    if (viewKey.startsWith("intake-") || viewKey === "precision-intake") return
    const scrollRegion = document.querySelector<HTMLElement>(".app-scroll-region")
    if (scrollRegion !== null) scrollRegion.scrollTop = 0
    const headingId = viewKey === "candidates" ? "plan-candidates-title"
      : viewKey === "active" ? "active-plan-title" : null
    if (headingId) document.getElementById(headingId)?.focus({ preventScroll: true })
    else if (viewKey === "blocked" || viewKey === "race-preview") {
      const heading = document.querySelector<HTMLElement>(".plan-blocked h1, .plan-race-preview h1")
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }) }
    }
  }, [viewKey])
  useActiveContentScroll(
    viewKey.startsWith("intake-") ? viewKey : null,
    intakeStartRef,
    intakeQuestionRef,
    true,
  )

  React.useEffect(() => {
    if (stored !== null || !planCloudBackupEnabled()) {
      setCloudRestorePending(false)
      if (!planCloudBackupEnabled()) setCloudPersistence("DEVICE_ONLY")
      return
    }
    let cancelled = false
    const scope = localAccountScopeSnapshot(), generation = localJournalScopeGeneration()
    const storageKey = activePlanBetaStorageKey()
    const current = () => !cancelled && localAccountScopeIsCurrent(scope)
      && localJournalScopeGeneration() === generation && activePlanBetaStorageKey() === storageKey
      && planCloudBackupEnabled()
    const refreshStored = () => {
      const read = readPlanBetaStateFromStorage()
      if (read.kind === "loaded") setStored(read.state)
      onAdjustedStored()
    }
    if (readPlanBetaStateFromStorage().kind !== "missing") {
      refreshStored()
      setCloudRestorePending(false)
      return
    }
    void loadLatestPlanFromServer().then(async (result) => {
      if (!current()) return
      if (result.kind === "loaded") {
        const restored = await restorePlanBetaStateIfMissing(result.state, current)
        if (!current()) return
        refreshStored()
        setCloudPersistence(restored.kind === "restored" ? "SAVED" : restored.kind === "failed" ? "FAILED" : "DEVICE_ONLY")
      } else if (result.kind === "failed") {
        setCloudPersistence("FAILED")
      } else {
        setCloudPersistence("DEVICE_ONLY")
      }
      setCloudRestorePending(false)
    }).catch(() => {
      if (!current()) return
      setCloudPersistence("FAILED")
      setCloudRestorePending(false)
    })
    return () => { cancelled = true }
  }, [])

  React.useEffect(() => {
    if (stored !== null && planCloudBackupEnabled()) {
      const attempt = ++cloudBackupAttempt.current
      setCloudPersistence("SAVING")
      void backupActivePlanToServer(stored).then((result) => {
        if (attempt !== cloudBackupAttempt.current) return
        setCloudPersistence(result.kind === "saved" ? "SAVED" : "FAILED")
      })
    } else if (!planCloudBackupEnabled()) {
      setCloudPersistence("DEVICE_ONLY")
    }
  }, [stored])

  const retryCloudBackup = () => {
    if (stored === null || !planCloudBackupEnabled()) return
    const attempt = ++cloudBackupAttempt.current
    setCloudPersistence("SAVING")
    void backupActivePlanToServer(stored).then((result) => {
      if (attempt !== cloudBackupAttempt.current) return
      setCloudPersistence(result.kind === "saved" ? "SAVED" : "FAILED")
    })
  }

  const generateCandidates = (
    nextDraft: Partial<PlanBetaIntake>,
    recordId: string | null = null,
    raceDate?: string,
    sessionTarget: PlanSessionTarget | null = detailedSessionTarget,
    candidateTargets: CandidateSessionTargets = candidateSessionTargets,
    checkOverride?: PlanCurrentCheck,
    confirmInstantRecord = false,
    mainAnswer?: FirstMainAnswer,
    practice?: { key?: string; kind: PlanGenerationSuccess["candidates"][number]["kind"] },
  ): PlanDraftGeneration | undefined => {
    draftRevision.current += 1
    setMainReview(null)
    setInitialConfirmed(null)
    setRetrySelection(null)
    setErrorCode(null)
    const checkedState = checkOverride ?? currentCheck
    // Any new generation attempt invalidates the previous selectable result. A
    // rejected refresh must never leave an older candidate available to save.
    setGenerated(null)
    setGeneratedIntake(null)
    setGeneratedEvidence(null)
    setGate(null)
    setRacePreview(null)
    forgetCyclePreview(cycleDraft)
    setCycleDraft(null)
    setCycleSummary(null)
    generationRetry.current = null
    if (checkedState === null) {
      setStep("safety")
      return
    }
    const method = draftMethod.current
    const filled = withQuickDefaults(nextDraft)
    const completed = method && filled.trainingFocus === coachMethods[method].focus ? withOwnFocus(filled, coachMethods[method].focus) : filled
    setInputOrigins(previous => completePrecisionOrigins(nextDraft, completed, previous))
    const request = method && !nextPredecessor && !raceDate && !completed.selectedDetailedTemplateRef &&
      !completed.personalSchedule?.otherTrainingDates && !completed.firstQualityOnly && completed.secondSessionMode === "SINGLE_SESSION_ONLY"
      && completed.trainingFocus === coachMethods[method].focus ? method : undefined
    setMethodRequest(null); setChosenMethod(null)
    let result: ReturnType<typeof generateRunnerDraft>
    try {
      result = generateRunnerDraft(candidateStartDate, mainAnswer,
        { ...completed, ...(nextPredecessor || ((completed.thirdMainDay || completed.startDate) && !completed.personalSchedule)
            ? { startDate: candidateStartDate } : {}),
          ...(raceDate === undefined ? {} : { targetRaceDate: raceDate }) },
        checkedState,
        recordId === null ? undefined : { selectedRecordId: recordId },
        sessionTarget ?? undefined,
        candidateTargets,
        nextPredecessor ?? undefined,
        nextPredecessor ? confirmedContinuation : undefined,
        request,
        practice?.key,
      )
    } catch {
      result = { kind: "rejected", code: "PLAN_GENERATION_FAILED" }
      const revision = draftRevision.current
      const accountScope = localAccountScopeSnapshot()
      const scopeGeneration = localJournalScopeGeneration()
      generationRetry.current = () => {
        if (draftRevision.current !== revision || !localAccountScopeIsCurrent(accountScope)
            || localJournalScopeGeneration() !== scopeGeneration) {
          invalidateGenerationRetry()
          return
        }
        generateCandidates(nextDraft, recordId, raceDate, sessionTarget, candidateTargets, checkedState, confirmInstantRecord, mainAnswer, practice)
      }
    }
    switch (result.kind) {
      case "blocked":
        setErrorCode(null)
        setCurrentCheck(null)
        setBlocked(true)
        return result
      case "rejected":
        setErrorCode(result.code)
        return result
      case "first_main_choice":
        setMainReview({ choice: result.choice, draft: completed, revision: draftRevision.current, recordId })
        return
      case "generated":
        generationRetry.current = null
        setRacePreview(null)
        setErrorCode(null)
        if (mainAnswer && !result.intake.eventMix && result.intake.trainingFocus === "LT_INTENT" &&
            result.generated.candidates.every(candidate =>
              planMethod(candidate.sessions, "LT_INTENT")?.method === mainAnswer.method)) {
          chooseDraftMethod(mainAnswer.method)
          setChosenMethod({ plan: result.generated, method: mainAnswer.method })
        }
        setGate(result.gate)
        uneditedPlan.current = result.generated
        setThirdMain(result.thirdMain)
        setGenerated(result.generated)
        if (practice) setCandidateKindSelection({ pairId: result.generated.pairId, kind: practice.kind })
        if (result.methodPreview?.kind === "ready") {
          setChosenMethod({ plan: result.generated, method: result.methodPreview.method })
          setCandidateKindSelection({ pairId: result.generated.pairId, kind: result.methodPreview.candidateKind })
        } else if (result.methodPreview) {
          setMethodRequest({ original: result.generated, preview: result.methodPreview })
        }
        setGeneratedIntake(result.intake)
        setGeneratedEvidence(result.athleteEvidence)
        setCycleDraft(result.cycleDraft ?? null)
        setCycleSummary(result.cycleSummary ?? null)
        setPrescriptionBinding(result.prescriptionBinding)
        if (confirmInstantRecord) setRecordConfirmationPending(result.prescriptionBinding.kind === "bound")
        return result
      case "preview_only":
        generationRetry.current = null
        setErrorCode(null)
        setRacePreview(result)
        return result
    }
  }

  /**
   * 다듬기에서 항목 하나를 고른 뒤: 초안을 갱신하고 계획을 다시 만들어 결과로 돌아간다.
   * 안전 확인은 `generateCandidates` 안에서 다시 적용된다(현재 확인 값이 없으면 안전 질문으로).
   */
  const continueAfterRefinement = (nextDraft: Partial<PlanBetaIntake>) => {
    refinementReturn.current = null
    const completed = withQuickDefaults(nextDraft)
    const retainedRecordId = athleteRecords.some((record) => (
      record.id === selectedRecordId && record.eventDistanceM === completed.eventDistanceM
    )) ? selectedRecordId : null
    setDraft(completed)
    setRefining(false)
    setSelectedRecordId(retainedRecordId)
    setComparisonRecordId(null)
    setRecordConfirmationPending(retainedRecordId !== null && completed.selectedDetailedTemplateRef !== null)
    generateCandidates(completed, null, targetRaceDate || undefined)
  }

  /** 결과 화면에서 "다듬기" 항목을 탭하면 해당 질문 하나만 연다. */
  const openRefinement = (target: IntakeStep) => {
    if (!REFINE_STEPS.includes(target) || selectionWrite.current || generated === null || gate === null) return
    // Opening a question is not an accepted change to the reviewed candidate.
    // Keep its exact workouts and review revision until an answer is applied.
    refinementReturn.current = { generated, gate, targetRaceDate, errorCode, retrySelection }
    setRetrySelection(null)
    setGenerated(null)
    setGate(null)
    setErrorCode(null)
    setRefining(true)
    setStep(target)
  }

  const selectRecord = (recordId: string) => {
    if (recordId === selectedRecordId) return
    setSelectedRecordId(recordId)
    setComparisonRecordId(null)
    setRecordConfirmationPending(true)
    if (generatedIntake !== null) generateCandidates(generatedIntake)
  }

  const changeMethod = (reference: PlanBetaIntake["selectedDetailedTemplateRef"]) => {
    if (generatedIntake === null) return
    rememberChoices("selectedDetailedTemplateRef")
    const change = resolvePlanMethodChange(generatedIntake, reference)
    if (change.kind === "unchanged") return
    draftRevision.current += 1
    setRetrySelection(null)
    if (change.kind === "rejected") {
      setGenerated(null)
      setGate(null)
      setErrorCode(change.code)
      setStep("template")
      return
    }
    setDraft(change.intake)
    setComparisonRecordId(null)
    setRecordConfirmationPending(reference !== null && selectedRecordId !== null)
    // A previously confirmed record is never silently rebound to another method.
    generateCandidates(change.intake)
  }

  const persistCandidate = async (
    selection: CandidateSelection,
    activeGenerated: PlanGenerationSuccess,
  ) => {
    if (recordConfirmationPending
        || (generatedIntake?.selectedDetailedTemplateRef != null && prescriptionBinding.kind !== "bound")) return
    const revision = draftRevision.current
    const safety = currentCheck === null ? null : evaluatePlanSafety(currentCheck)
    if (safety?.kind === "blocked" && safety.code === "CYCLE_EVIDENCE_UNAVAILABLE") return discardCycle(safety.code)
    if (safety === null || safety.kind === "blocked") {
      setGenerated(null)
      setGate(null)
      setCurrentCheck(null)
      setErrorCode(null)
      setRetrySelection(null)
      setBlocked(true)
      return
    }
    if (generatedEvidence === null) {
      setErrorCode("MINIMUM_PROFILE_INCOMPLETE")
      return
    }
    const result = await saveSelectedPlanCandidate(
      selection,
      activeGenerated,
      safety.gate,
      generatedIntake,
      generatedEvidence,
      () => draftRevision.current === revision,
      nextPredecessor,
      cycleDraft,
      longRunRecord,
    )
    if (draftRevision.current !== revision) return
    switch (result.kind) {
      case "saved":
        pendingNextReceipt.current = null
        forgetCyclePreview(cycleDraft)
        refinementReturn.current = null
        setCycleDraft(null); setCycleSummary(null); setGenerated(null); setGate(null)
        setGeneratedEvidence(null); setGeneratedIntake(null)
        setErrorCode(null)
        setRetrySelection(null)
        setCelebrateActivePlan(true)
        setStored(result.state)
        setNextPredecessor(null)
        return
      case "rejected":
        if (nextPredecessor && result.code === "ACCOUNT_PLAN_STALE") {
          discardCycle("STALE_BASE")
          return
        }
        if (nextPredecessor && ["CYCLE_EVIDENCE_CHANGED", "COACH_ACCESS_REQUIRED", "RECOVERY_CONFIRMATION_REQUIRED"].includes(result.code)) {
          discardCycle(result.code)
          return
        }
        if (result.code === "ACCOUNT_PLAN_PENDING" && nextPredecessor !== null) {
          pendingNextReceipt.current = nextPredecessor
        }
        if (result.code === "RECENT_JOURNAL_REQUIRES_REVIEW" || result.code === "CURRENT_CHECK_REQUIRES_REVIEW") {
          setGenerated(null)
          setGate(null)
          setCurrentCheck(null)
          setRetrySelection(null)
          setBlocked(true)
          return
        }
        if (result.code === "PACE_ANCHOR_RECONFIRMATION_REQUIRED") {
          setAthleteRecords([...readEligibleAccountPaceRecords()])
          setSelectedRecordId(null)
          setComparisonRecordId(null)
          setRecordConfirmationPending(true)
          if (generatedIntake !== null) generateCandidates(generatedIntake)
        }
        setErrorCode(result.code)
        setRetrySelection(result.code === "PLAN_STORAGE_WRITE_FAILED" ? selection : null)
        return
    }
  }

  const saveCandidate = async (selection: CandidateSelection, activeGenerated: PlanGenerationSuccess) => {
    if (selectionWrite.current) return
    selectionWrite.current = true
    setSelectionSaving(true)
    try { await persistCandidate(selection, activeGenerated) }
    catch { setErrorCode("PLAN_STORAGE_WRITE_FAILED"); setRetrySelection(selection) }
    finally { selectionWrite.current = false; setSelectionSaving(false) }
  }

  const applyInitialReview = async (reviewKey: string, resolve: (input: InitialMainInput) => {
    readonly generated: PlanGenerationSuccess; readonly reviewedConditionKeys: readonly string[]
  } | null) => {
    if (selectionWrite.current) return
    const revision = draftRevision.current, expected = initialSource.current
    const locks = getPlanMutationLockManager()
    if (!locks) { setErrorCode("MUTATION_LOCK_UNAVAILABLE"); return }
    selectionWrite.current = true
    setInitialApplying(true)
    try {
      await locks.request(PLAN_BETA_MUTATION_LOCK_NAME, { mode: "exclusive", ifAvailable: true }, lock => {
        const latest = initialSource.current
        if (!lock) { if (draftRevision.current === revision) setErrorCode("MUTATION_LOCK_UNAVAILABLE"); return }
        if (draftRevision.current !== revision || latest.generated !== expected.generated || latest.intake !== expected.intake
          || latest.startDate !== expected.startDate || latest.currentCheck !== expected.currentCheck || latest.stored !== null
          || latest.nextPredecessor !== null || latest.generated === null || latest.intake === null
          || latest.currentCheck === null || latest.recordConfirmationPending
          || latest.errorCode?.startsWith("ACCOUNT_PLAN_") || !localAccountScopeIsCurrent(draftAccountScope)
          || readPlanBetaStateFromStorage().kind !== "missing") return
        const safety = evaluatePlanSafety(latest.currentCheck)
        if (safety.kind === "blocked") {
          if (safety.code === "CYCLE_EVIDENCE_UNAVAILABLE") return discardCycle(safety.code)
          draftRevision.current += 1
          setGenerated(null); setGate(null); setCurrentCheck(null); setBlocked(true); setRetrySelection(null)
          return
        }
        const input: InitialMainInput = { generated: latest.generated, intake: latest.intake, gate: safety.gate,
          context: { mode: "newplan", startDate: latest.startDate, accountScope: draftAccountScope, revision } }
        if (reviewInitialMainConditions(input)?.key !== reviewKey) return
        const next = resolve(input)
        if (!next || draftRevision.current !== revision || !localAccountScopeIsCurrent(draftAccountScope)) return
        draftRevision.current += 1
        setInitialConfirmed({ pairId: next.generated.pairId, startDate: latest.startDate, accountScope: draftAccountScope,
          revision: draftRevision.current, keys: next.reviewedConditionKeys })
        setRetrySelection(null); setErrorCode(null); setGate(safety.gate); setGenerated(next.generated)
      })
    } catch { setErrorCode("MUTATION_LOCK_UNAVAILABLE") }
    finally { selectionWrite.current = false; setInitialApplying(false) }
  }

  const recordsView = recordsOpen ? <React.Suspense fallback={<p role="status">경기 기록을 열고 있어요.</p>}>
      <AthleteRecords preserveMountedDraftsOnBack onBack={() => {
        setAthleteRecords([...readEligibleAccountPaceRecords()])
        setSelectedRecordId(null)
        setComparisonRecordId(null)
        setRecordConfirmationPending(false)
        setRecordsOpen(false)
        setRecordReturnCount(count => count + 1)
        if (stored !== null) { setStored(loadPlanBetaState()); return }
        // Re-evaluate current safety and authority; never reuse the old bound numbers.
        if (generatedIntake !== null) generateCandidates(generatedIntake, null, targetRaceDate || undefined)
      }} />
    </React.Suspense> : null

  const withGoalEntry = (content: React.ReactNode) => <>{content}{goalProgramEntry}</>
  const renderContent = () => {
  if (recordsOpen && !instantEntryOpen && !precisionOpen) return recordsView

  if (notationReaderOpen && !instantEntryOpen && !precisionOpen) {
    return <NotationReader onBack={() => setNotationReaderOpen(false)} />
  }

  if (cloudRestorePending && stored === null) {
    return withGoalEntry(<p role="status" style={{ padding: 24 }}>계정에 저장된 훈련 계획을 확인하고 있어요.</p>)
  }

  if (stored !== null && nextPredecessor === null) {
    return (
      <>
      <ErrorBoundary key={stored.activePlan.candidateId} region recoveryTab="plan">
      <React.Suspense fallback={<p role="status" style={{ padding: 24 }}>저장된 훈련 계획을 열고 있어요.</p>}>
      <PlanActiveState
        state={stored}
        executionFeedback={executionFeedback !== null
          && executionFeedback.candidateId === stored.activePlan.candidateId
          && executionFeedback.generatedAt === stored.generatedAt
          && localAccountScopeIsCurrent(executionFeedback.owner)
          && executionFeedback.scopeGeneration === localJournalScopeGeneration()
          ? executionFeedback : undefined}
        onEditingChange={setActivePlanEditing}
        onManagePaceRecords={() => { setExecutionFeedback(null); setRecordsOpen(true) }}
        cloudPersistence={cloudPersistence}
        onRetryCloudBackup={retryCloudBackup}
        celebrateOnMount={celebrateActivePlan}
        onStateChange={(next, feedback) => {
          if (feedback && (feedback.candidateId !== next.activePlan.candidateId
            || feedback.generatedAt !== next.generatedAt
            || !localAccountScopeIsCurrent(feedback.owner)
            || feedback.scopeGeneration !== localJournalScopeGeneration())) return
          setExecutionFeedback(feedback ?? null)
          setStored(next)
        }}
        onPrepareNextFrame={(predecessor, continued) => {
          setExecutionFeedback(null)
          draftRevision.current += 1
          setDetailedSessionTarget(null)
          setCandidateSessionTargets({})
          setSelectedRecordId(null)
          setComparisonRecordId(null)
          setRecordConfirmationPending(false)
          setRetrySelection(null)
          setCelebrateActivePlan(false)
          setNextPredecessor(predecessor)
          setConfirmedContinuation(continued)
          const schedule = predecessor.intake.personalSchedule
          const { earliest } = nextFrameWindow(predecessor, todayISO())
          const availability = schedule && nextScheduleDraft(schedule, predecessor.intake.requestedFrameLength, earliest)
          setDraft(availability ? { ...predecessor.intake, startDate: availability.startDate, personalSchedule: availability }
            : { ...predecessor.intake, startDate: earliest })
          setInputOrigins({ ...restoredPrecisionOrigins(predecessor.intake), startDate: "DEFAULT", targetRaceDate: "DEFAULT" })
          setIntakeMode(availability ? "precision" : "quick"); setPrecisionOpen(!!availability)
          setScheduleOnly(availability ? {} : null)
          setInstantEntryOpen(false)
          setInstantEntry(undefined)
          setInstantEntryDirty(false)
          setTargetRaceDate("")
          setCandidateStartDate(availability?.startDate ?? earliest)
          setGenerated(null)
          setGate(null)
          setBlocked(false)
          setCurrentCheck(null)
          setRefining(false)
          setStep("safety")
        }}
        onWritePlannedSessionLog={onWritePlannedSessionLog}
        returnToSession={returnToSession}
      />
      </React.Suspense>
      </ErrorBoundary>
      {stored.version === 2 && <section aria-label="이전 계획 보관">
        <p>이전 형식의 계획은 내용만 볼 수 있어요. 원문을 이 기기에 보관한 뒤 새 계획을 만들 수 있어요.</p>
        <button className="plan-text-action" type="button" disabled={legacyArchiving} onClick={async () => {
          if (legacyArchivePending.current) return
          legacyArchivePending.current = true; setLegacyArchiving(true); setLegacyArchiveError(null)
          const scope = localAccountScopeSnapshot()
          const generation = localJournalScopeGeneration()
          try {
            const result = await archiveLegacyPlanForNewEntry(stored)
            if (!localAccountScopeIsCurrent(scope) || localJournalScopeGeneration() !== generation) return
            if (result.kind === "archived") {
              chooseDraftMethod()
              setStored(null); setDraft({}); setInstantEntry(undefined); setInstantEntryDirty(false); setInstantEntryOpen(true)
              setGenerated(null); setGate(null); setRacePreview(null); setCurrentCheck(null)
              onAdjustedStored()
            } else setLegacyArchiveError(result.kind === "failed" && !result.rollbackComplete
              ? "보관 상태를 확인하지 못했어요. 새 계획을 시작하지 않았어요. 현재 계획을 다시 확인해 주세요."
              : "이전 계획을 보관하지 못했어요. 계획은 그대로 두었으니 다시 확인해 주세요.")
          } finally { legacyArchivePending.current = false; setLegacyArchiving(false) }
        }}>{legacyArchiving ? "이전 계획 보관 중…" : "이전 계획을 보관하고 새 계획 만들기"}</button>
        {legacyArchiveError && <div role="alert"><p>{legacyArchiveError}</p>
          <button type="button" onClick={onAdjustedStored}>현재 계획 다시 확인</button>
        </div>}
      </section>}
      {!activePlanEditing && goalProgramEntry && <details className="plan-entry-options plan-entry-options--wide">
        <summary>다른 계획</summary>
        {goalProgramEntry}
        {planImportEntry}
      </details>}
      {!activePlanEditing && <>{planTools}{!goalProgramEntry && planImportEntry}</>}
      </>
    )
  }

  const closeNextDraft = () => {
      if (selectionWrite.current) return
      draftRevision.current += 1
      forgetCyclePreview(cycleDraft)
      refinementReturn.current = null
      generationRetry.current = null
      setCycleDraft(null); setCycleSummary(null); setGeneratedEvidence(null); setGeneratedIntake(null)
      setNextPredecessor(null); setScheduleOnly(null); setPrecisionOpen(false); setStored(loadPlanBetaState())
      setGenerated(null); setGate(null); setRacePreview(null); setBlocked(false)
      setRetrySelection(null); setErrorCode(null); setCurrentCheck(null)
  }
  const nextDraftHeader = nextPredecessor === null ? null : <div className="plan-step-header">
    <button type="button" className="plan-text-action" disabled={selectionSaving}
      onClick={closeNextDraft}>현재 계획으로 돌아가기</button>
    <p className="plan-caption">새 일정을 시작하기 전까지 현재 계획은 그대로예요.</p>
    {step === "safety" && !refining && !precisionOpen && !draft.personalSchedule && !blocked && !generated && !racePreview &&
      <NextFrameTime prior={nextPredecessor} onEdit={() => {
        invalidateGenerationRetry(); setScheduleOnly({}); setIntakeMode("precision"); setPrecisionOpen(true)
      }} />}
  </div>

  if (blocked) {
    return (
      <>{nextDraftHeader}
      <PlanBlockedGuide
        draft={withQuickDefaults(draft)}
        recheckAttempted={bodyRecheckRequested}
        onWriteLog={() => onWriteLog?.("evening")}
        onRecheck={() => {
          setBodyRecheckRequested(true)
          setBlocked(false)
          setRefining(false)
          setStep("safety")
        }}
      />
      </>
    )
  }

  if (mainReview && viewKey === "first-main-choice") {
    const { choice, draft: reviewed, recordId, revision } = mainReview
    const current = () => revision === draftRevision.current && !selectionWrite.current &&
      localAccountScopeIsCurrent(draftAccountScope)
    return <FirstMainReview choice={choice}
      onChoose={method => {
        if (current()) generateCandidates(reviewed, recordId, undefined, null, {}, currentCheck ?? undefined,
          false, { method, key: choice.key })
      }}
      onBack={goBackInIntake} />
  }

  if (racePreview !== null) {
    return (
      <>{nextDraftHeader}
      <RaceDatePreview
        result={racePreview}
        onChangeDate={() => {
          setRacePreview(null)
          setStep("race-date")
        }}
        onContinueWithoutDate={() => {
          setTargetRaceDate("")
          setRacePreview(null)
          generateCandidates(draft)
        }}
      />
      </>
    )
  }

  if (adjustingMultiV3 !== null) return withGoalEntry(<MultiAdjustedPlanEditFlowV3 {...adjustingMultiV3.entry}
    isCurrentDraft={() => draftRevision.current === adjustingMultiV3.revision}
    onCancel={() => setAdjustingMultiV3(null)} onSaved={() => { setAdjustingMultiV3(null); onAdjustedStored() }} />)
  if (adjustingV3 !== null) return withGoalEntry(<AdjustedPlanEditFlowV3 {...adjustingV3.entry}
    isCurrentDraft={() => draftRevision.current === adjustingV3.revision}
    onCancel={() => setAdjustingV3(null)} onSaved={() => { setAdjustingV3(null); onAdjustedStored() }} />)
  if (adjusting !== null) return withGoalEntry(<AdjustedPlanEditFlow {...adjusting.entry}
    isCurrentDraft={() => draftRevision.current === adjusting.revision}
    onCancel={() => setAdjusting(null)} onSaved={() => { setAdjusting(null); onAdjustedStored() }} />)

  if (generated !== null && gate !== null && generatedIntake !== null && generatedEvidence !== null) {
    const adjustmentActions: Record<string, () => void> = {}
    if (nextPredecessor === null && (adjustmentResolver !== undefined || adjustmentResolverV3 !== undefined || multiAdjustmentResolverV3 !== undefined) && currentCheck !== null && !recordConfirmationPending) {
      for (const candidate of generated.candidates) {
        try {
        const context = { generated, gate, intake: generatedIntake, athleteEvidence: generatedEvidence,
          currentCheck, candidateId: candidate.candidateId, startDate: candidateStartDate }
        const multiEntry = matchingMultiAdjustmentEntryV3(multiAdjustmentResolverV3, context)
        if (multiEntry) {
          adjustmentActions[candidate.candidateId] = () => setAdjustingMultiV3({ entry: multiEntry, revision: draftRevision.current })
          continue
        }
        const entryV3 = matchingAdjustmentEntryV3(adjustmentResolverV3, context)
        if (entryV3) {
          adjustmentActions[candidate.candidateId] = () => setAdjustingV3({ entry: entryV3, revision: draftRevision.current })
          continue
        }
        const entry = matchingAdjustmentEntry(adjustmentResolver, context)
        if (entry === null) continue
        adjustmentActions[candidate.candidateId] = () => setAdjusting({ entry, revision: draftRevision.current })
        } catch {
          // A broken review provider must not remove the original candidates.
          continue
        }
      }
    }
    const initialInput: InitialMainInput = { generated, intake: generatedIntake, gate,
      context: { mode: "newplan", startDate: candidateStartDate, accountScope: draftAccountScope, revision: draftRevision.current } }
    const allowFreshEdit = generated === uneditedPlan.current && !stored && !nextPredecessor && !cycleDraft && !cycleSummary && !targetRaceDate &&
      currentCheck !== null && !initialConfirmed && !recordConfirmationPending && !generatedIntake.selectedDetailedTemplateRef &&
      prescriptionBinding.kind === "fallback" && (!selectedRecordId || prescriptionBinding.code === "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE") &&
      !detailedSessionTarget && !Object.keys(candidateSessionTargets).length && !generatedIntake.firstQualityOnly
    const untouched = generated === uneditedPlan.current || generated === longRunPlan.current
    const canReviewLoad = !targetRaceDate && currentCheck !== null && !initialConfirmed && !recordConfirmationPending &&
      !generatedIntake.selectedDetailedTemplateRef && !generatedIntake.firstQualityOnly && prescriptionBinding.kind === "fallback" &&
      (!selectedRecordId || prescriptionBinding.code === "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE") &&
      !detailedSessionTarget && !Object.keys(candidateSessionTargets).length
    const allowLoad = canReviewLoad && !stored
    // A successor deliberately keeps its last saved plan open until selection.
    // Only the easy-day adjustment can cross this boundary, never extra MAINs.
    const allowWeek = allowLoad || (canReviewLoad && nextPredecessor && cycleDraft && cycleSummary &&
      !cycleSummary.painReview && !cycleSummary.reviewCount && sameStoredContent(stored, nextPredecessor))
    const changePlan = (next: PlanGenerationSuccess, longRunOnly: boolean,
      weekChoice?: PlanGenerationSuccess["candidates"][number]["kind"]) => {
      if (selectionWrite.current) return
      if (cycleDraft) {
        const edited = confirmCycleEdit(cycleDraft, generated, next, generatedIntake)
        if (!edited) return discardCycle("CYCLE_EVIDENCE_CHANGED")
        setCycleDraft(edited)
      }
      if (longRunOnly && untouched) longRunPlan.current = next
      else chooseDraftMethod()
      draftRevision.current += 1
      if (weekChoice) setCandidateKindSelection({ pairId: next.pairId, kind: weekChoice })
      else if (candidateKindSelection?.pairId === generated.pairId)
        setCandidateKindSelection({ pairId: next.pairId, kind: candidateKindSelection.kind })
      setInitialConfirmed(null); setRetrySelection(null); setErrorCode(null)
      // The main work is unchanged, so what the last plan showed still holds.
      if (!longRunOnly && !weekChoice) setCycleSummary(null)
      else if (weekChoice && nextPredecessor && (untouched || cycleSummary?.weekEdited))
        setCycleSummary(previous => previous && { ...previous, weekEdited: true })
      setGenerated(next)
    }
    const allowMethod = allowFreshEdit && generatedIntake.secondSessionMode === "SINGLE_SESSION_ONLY"
      && !generatedIntake.personalSchedule?.otherTrainingDates
    const editableSchedule = allowFreshEdit ? generatedIntake.personalSchedule ??
      (allowMethod ? slotsForReview(generated.candidates[0], candidateStartDate) : undefined) : undefined
    const reviewSchedule = editableSchedule
      ? (problem?: ScheduleProblem) => setEditingSchedule({ plan: generated, problem }) : undefined
    if (editingSchedule?.plan === generated && editableSchedule) {
      return <PersonalScheduleEditor initial={editableSchedule} startDate={candidateStartDate}
        initialProblem={editingSchedule.problem}
        minStartDate={todayISO()} frameLength={generatedIntake.requestedFrameLength}
        doubleAllowed={generatedIntake.secondSessionMode === "RECOVERY_PM_ALLOWED"} disabled={selectionSaving}
        onCancel={() => setEditingSchedule(null)} onApply={(schedule, frame, twice) => {
          if (selectionWrite.current || initialSource.current.generated !== generated ||
              !localAccountScopeIsCurrent(draftAccountScope)) return
          const pending = methodRequest?.original === generated && methodRequest.preview.kind === "time"
            ? methodRequest.preview.method : undefined
          if (pending) chooseDraftMethod(pending)
          const next = { ...(pending ? withOwnFocus(generatedIntake, coachMethods[pending].focus) : generatedIntake),
            ...confirmedAvailability(schedule, frame, twice) }
          setEditingSchedule(null); setCandidateStartDate(schedule.startDate); setDraft(next)
          rememberChoices("startDate", "requestedFrameLength", "availableDayCount", "personalSchedule", "secondSessionMode")
          generateCandidates(next, selectedRecordId)
        }} />
    }
    function requestMethod(method: CoachMethod, displayed?: PlanGenerationSuccess["candidates"][number], confirmation?: string) {
      if (!allowMethod || !currentCheck || !generated || !generatedIntake || selectionWrite.current || initialApplying ||
        draftRevision.current !== initialInput.context.revision || initialSource.current.generated !== generated ||
        !localAccountScopeIsCurrent(draftAccountScope)) return
      const next = { ...withOwnFocus(generatedIntake, coachMethods[method].focus), selectedDetailedTemplateRef: null }
      let result: PlanDraftGeneration
      try {
        result = generatePlanFromDraft(next, currentCheck, selectedRecordId ? { selectedRecordId } : undefined)
      } catch {
        result = { kind: "rejected", code: "PLAN_GENERATION_FAILED" }
      }
      // Recompute on acceptance. A confirmation only covers the exact offer
      // shown to this athlete, never a stale pair, a different day or a hold.
      if (result.kind === "blocked" || result.kind === "rejected") {
        setMethodRequest(null); setRetrySelection(null); setGenerated(null); setGate(null)
        setCurrentCheck(null); setStep("safety")
        if (result.kind === "blocked") setBlocked(true)
        else setErrorCode(result.code)
        return
      }
      if (result.kind !== "generated" || result.prescriptionBinding.kind !== "fallback" ||
          (selectedRecordId && result.prescriptionBinding.code !== "PACE_TARGET_FALLBACK_NO_EXPLICIT_TEMPLATE") ||
          (displayed && !generated.candidates.some(c => c === displayed))) {
        setMethodRequest({ original: generated, preview: { kind: "unavailable", method } })
        return
      }
      const preview = previewCoachMethod(result.generated, result.intake, method, confirmation, displayed)
      if (preview.kind !== "ready") {
        setMethodRequest({ original: generated, preview, ...(displayed && { displayed }) })
        return
      }
      draftRevision.current += 1
      setMethodRequest(null); setRetrySelection(null); setInitialConfirmed(null); setErrorCode(null)
      setChosenMethod({ plan: preview.plan, method })
      uneditedPlan.current = preview.plan
      setThirdMain(result.thirdMain)
      chooseDraftMethod(method)
      setCandidateKindSelection({ pairId: preview.plan.pairId, kind: preview.candidateKind })
      rememberChoices("trainingFocus")
      setDraft(next); setGate(result.gate); setPrescriptionBinding(result.prescriptionBinding)
      setGeneratedIntake(result.intake); setGeneratedEvidence(result.athleteEvidence); setGenerated(preview.plan)
    }
    if (allowMethod && methodRequest?.original === generated) {
      const preview = methodRequest.preview
      return <CoachMethodReview preview={preview} startDate={candidateStartDate} onCancel={() => {
        chooseDraftMethod(chosenMethod?.plan === generated ? chosenMethod.method : undefined)
        setMethodRequest(null)
      }}
        onEditSchedule={reviewSchedule && preview.kind === "time" ? () => reviewSchedule(preview.problem) : undefined}
        onAlternative={method => requestMethod(method, methodRequest.displayed)}
        onAccept={key => requestMethod(preview.method, methodRequest.displayed, key)} />
    }
    const initialMain: InitialMainCandidateReview | undefined = stored === null && nextPredecessor === null && cycleDraft === null
      && cycleSummary === null ? {
        input: initialInput, applying: initialApplying, confirmed: initialConfirmed,
        onApply: (key, requirements) => { void applyInitialReview(key, input => applyInitialMainConditions(input, key, requirements)) },
        onApplyManual: (key, address, id, inputs, longer) => { void applyInitialReview(key, input => {
          const next = applyInitialMainManual(input, key, address, id, inputs, longer)
          return next ? { generated: next, reviewedConditionKeys: [] } : null
        }) },
        onChooseAlternative: alternative => {
          if (selectionWrite.current || draftRevision.current !== initialInput.context.revision
            || initialSource.current.generated !== generated || initialSource.current.stored !== null
            || initialSource.current.nextPredecessor !== null || !localAccountScopeIsCurrent(draftAccountScope)) return
          const review = reviewInitialMainConditions(initialInput)
          if (!review?.fallbacks.some(row => row.alternatives.some(option => option.trainingFocus === alternative.trainingFocus
            && option.catalogId === alternative.catalogId))) return
          const next = { ...withOwnFocus(generatedIntake, alternative.trainingFocus), selectedDetailedTemplateRef: null }
          setDraft(next); setSelectedRecordId(null); setComparisonRecordId(null); setRecordConfirmationPending(false)
          generateCandidates(next, null, targetRaceDate || undefined)
        },
      } : undefined
    return (
      <>
        <PlanCandidates
          generated={generated}
          onCloseDraft={nextPredecessor ? closeNextDraft : undefined}
          onReviewSchedule={reviewSchedule}
          coachChoice={allowMethod ? {
            onChoose: requestMethod, ...(chosenMethod?.plan === generated ? { method: chosenMethod.method } : {}),
          } : undefined}
          selectedCandidateKind={candidateKindSelection?.pairId === generated.pairId
            ? candidateKindSelection.kind : undefined}
          onSelectedCandidateKindChange={kind => {
            if (retrySelection && !generated.candidates.some(c => c.kind === kind && c.candidateId === retrySelection.candidateId)) {
              setRetrySelection(null)
              setErrorCode(code => code === "PLAN_STORAGE_WRITE_FAILED" ? null : code)
            }
            setCandidateKindSelection({ pairId: generated.pairId, kind })
          }}
          safetyGate={gate}
          initialMain={initialMain}
          cycleSummary={cycleSummary}
          recovery={recovery}
          onPriorityChange={allowWeek && (untouched || cycleSummary?.weekEdited) && nextPredecessor ? (key, kind) => {
            if (selectionWrite.current || initialSource.current.generated !== generated ||
              !localAccountScopeIsCurrent(draftAccountScope)) return
            if (cycleSummary?.weekEdited && key !== (cycleSummary.selectedMethod?.key ?? cycleSummary.priority?.acceptedKey)) return
            generateCandidates(generatedIntake, selectedRecordId, undefined, detailedSessionTarget,
              candidateSessionTargets, currentCheck ?? undefined, false, undefined, { ...(key && { key }), kind })
          } : undefined}
          onRebuildCycle={() => generateCandidates(generatedIntake)}
          onCatalogChange={next => changePlan(next, false)}
          onWeekChange={allowWeek ? (next, kind) => changePlan(next, false, kind) : undefined}
          loadChoice={allowLoad ? {
            earliestLongRun: earliestLongRun ?? 1,
            ...(longRunRecord && { longRunHistory: longRunRecord }),
            onLongRunChange: next => changePlan(next, true),
            canAdjustEasyDay: allowFreshEdit,
            ...(untouched && thirdMainDays(generatedIntake) ? { thirdMain, onMainCountChange: change => {
              if (selectionWrite.current || !localAccountScopeIsCurrent(draftAccountScope)) return
              const { thirdMainDay: _wish, ...rest } = generatedIntake
              const next = { ...rest, ...(change.recentTraining && { recentTraining: change.recentTraining }),
                ...(change.thirdMainDay && { thirdMainDay: true as const }) }
              setDraft(next)
              generateCandidates(next, selectedRecordId)
            } } : {}),
          } : undefined}
          adjustmentActions={adjustmentActions}
          intake={generatedIntake}
          athleteEvidence={generatedEvidence}
          athleteRecords={athleteRecords}
          selectedRecordId={selectedRecordId}
          comparisonRecordId={comparisonRecordId}
          prescriptionBinding={prescriptionBinding}
          instantEntry={instantEntry}
          inputSummary={<details className="plan-input-summary">
            <summary>내가 고른 조건</summary>
            <PrecisionPlanSummary draft={generatedIntake} origins={inputOrigins}
              startDate={candidateStartDate} targetRaceDate={targetRaceDate} instantEntry={instantEntry} />
          </details>}
          saving={selectionSaving}
          saveError={errorCode === null ? null : planErrorMessage(errorCode)}
          saveCode={errorCode}
          onRetrySave={retrySelection === null ? undefined : () => { void saveCandidate(retrySelection, generated) }}
          recordConfirmationPending={recordConfirmationPending}
          startDateValue={candidateStartDate}
          onStartDateChange={value => {
            rememberChoices("startDate")
            setCandidateStartDate(value)
            if ((generatedIntake.personalSchedule || nextPredecessor) && value !== candidateStartDate) {
              forgetCyclePreview(cycleDraft)
              setCycleDraft(null); setCycleSummary(null); setGenerated(null); setGate(null)
              // Keep the original dates, time caps and reserved team sessions
              // until the athlete explicitly reviews the new calendar.
              setDraft(generatedIntake)
              setCurrentCheck(null); setIntakeMode("precision"); setPrecisionOpen(true)
            }
          }}
          recordReturnCount={recordReturnCount}
          targetRaceDate={targetRaceDate}
          onManageRecords={() => {
            draftRevision.current += 1
            setRetrySelection(null)
            setRecordsOpen(true)
          }}
          onSelectRecord={selectRecord}
          onUseRecord={recordId => {
            setSelectedRecordId(recordId)
            setComparisonRecordId(null)
            setRecordConfirmationPending(false)
            generateCandidates(generatedIntake, recordId)
          }}
          onCompareRecord={setComparisonRecordId}
          onChangeMethod={changeMethod}
          detailedSessionTarget={detailedSessionTarget}
          candidateSessionTargets={candidateSessionTargets}
          onChangeCandidateSessionTarget={(kind, target) => {
            const targets = { ...candidateSessionTargets, [kind]: target }
            setCandidateSessionTargets(targets)
            setRecordConfirmationPending(selectedRecordId !== null)
            generateCandidates(generatedIntake, null, undefined, detailedSessionTarget, targets)
          }}
          onChangeSessionTarget={(target) => {
            if (samePlanSessionTarget(detailedSessionTarget, target) && Object.keys(candidateSessionTargets).length === 0) return
            setCandidateSessionTargets({})
            setDetailedSessionTarget(target)
            setRecordConfirmationPending(selectedRecordId !== null)
            generateCandidates(generatedIntake, null, undefined, target, {})
          }}
          onSelectionDetailsChange={() => {
            draftRevision.current += 1
            setInitialConfirmed(null)
            refreshInitialRevision(draftRevision.current)
            setRetrySelection(null)
            setErrorCode(code => code === "PLAN_START_DATE_PAST" || code === "ACCOUNT_PLAN_REVIEW_REQUIRED"
              || code === "PLAN_STORAGE_WRITE_FAILED" ? null : code)
          }}
          onConfirmRecord={() => {
            if (selectedRecordId !== null) {
              setRecordConfirmationPending(false)
              generateCandidates(generatedIntake, selectedRecordId)
            }
          }}
          onBack={problem => {
            draftRevision.current += 1
            setGenerated(null)
            setGate(null)
            setErrorCode(null)
            setRetrySelection(null)
            setSelectedRecordId(null)
            setDetailedSessionTarget(null)
            setCandidateSessionTargets({})
            setComparisonRecordId(null)
            setRecordConfirmationPending(false)
            setRefining(false)
            setStep("safety")
            if (generatedIntake.personalSchedule) {
              setDraft(generatedIntake)
              setScheduleOnly(nextPredecessor ? { problem } : null)
              setIntakeMode("precision")
              setPrecisionOpen(true)
            }
          }}
          onRefine={openRefinement}
          onAddRecordDate={nextPredecessor ? undefined : () => {
            draftRevision.current += 1
            setGenerated(null); setGate(null); setErrorCode(null); setRetrySelection(null)
            setDetailedSessionTarget(null); setCandidateSessionTargets({}); setRecordConfirmationPending(false)
            setRecordDateRequested(true); setInstantEntryOpen(true)
          }}
          onSelect={(selection) => {
            void saveCandidate(selection, generated)
          }}
          otherPlans={goalProgramEntry || planImportEntry ? <details className="coach-disclosure plan-result-options">
            <summary><FolderOpen size={17} aria-hidden="true" />다른 훈련표와 파일<ChevronDown size={17} aria-hidden="true" /></summary>
            {goalProgramEntry}
            {planImportEntry}
          </details> : null}
        />
        {planTools}
      </>
    )
  }

  if (instantEntryOpen) return <>
    {/* Keep unsent values and the current question while a supporting tool is open. */}
    <div className="plan-instant-entry" hidden={recordsOpen || notationReaderOpen}>
    <InstantPlanEntryForm today={todayISO()} readToday={todayISO} initialEntry={instantEntry} startEvent={startEvent} active={!recordsOpen && !notationReaderOpen} savesRecord
      initialDateOpen={recordDateRequested}
      disabled={instantRecordSaving} isSubmitting={instantRecordSaving} onDraftChange={setInstantEntryDirty} onSubmit={async value => {
      if (instantRecordSaveLock.current) return
      instantRecordSaveLock.current = true; setInstantRecordSaving(true)
      setInstantEntryError(null)
      try {
        const prepared = await prepareAccountInstantPlanEntry(value)
        if (prepared.kind !== "ready") {
          setInstantEntryError(prepared.kind === "invalid" ? "입력한 종목·기록·날짜를 다시 확인해 주세요."
            : prepared.kind === "pending" ? "기록 전송을 기다리고 있어요. 연결 후 다시 누르면 저장 여부를 확인해요."
            : prepared.kind === "cache_failed" ? "계정에 기록은 저장됐지만 이 기기의 기록 사본을 준비하지 못했어요. 내 경기 기록에서 확인한 뒤 다시 시도해 주세요."
            : "기록을 저장하지 못했어요. 입력은 그대로 남아 있어요. 다시 시도해 주세요.")
          return
        }
        draftRevision.current += 1
        setRecordDateRequested(false)
        setInstantEntry(prepared.entry); setInstantEntryError(null); setInstantEntryOpen(false)
        setBodyRecheckRequested(false)
        setAthleteRecords([...readEligibleAccountPaceRecords()]); setSelectedRecordId(prepared.recordId)
        setComparisonRecordId(null); setRecordConfirmationPending(false)
        const nextDraft: Partial<PlanBetaIntake> = { ...draft, eventDistanceM: prepared.entry.eventDistanceM,
          eventGroup: eventGroupForDistance(prepared.entry.eventDistanceM) }
        delete nextDraft.selectedDetailedTemplateRef
        const resetFocus = draft.eventDistanceM !== prepared.entry.eventDistanceM && inputOrigins.trainingFocus !== "USER"
        if (resetFocus) delete nextDraft.trainingFocus
        setInputOrigins(previous => {
          const next = { ...previous, eventDistanceM: "USER" as const }
          delete next.selectedDetailedTemplateRef
          if (resetFocus) delete next.trainingFocus
          return next
        })
        setDraft(nextDraft); setStep(firstUnansweredQuickStep(nextDraft)); setCurrentCheck(null)
        setPrecisionOpen(intakeMode === "precision")
      } catch {
        setInstantEntryError("기록 준비를 마치지 못했어요. 입력은 그대로 남아 있어요. 다시 시도해 주세요.")
      } finally {
        instantRecordSaveLock.current = false; setInstantRecordSaving(false)
      }
    }} renderSupport={(selectingEvent, chosenEvent) => <>
      {instantEntryError && <p role="alert">{instantEntryError}</p>}
      {chosenEvent === 10000 && goalProgramEntry}
      <details className="plan-entry-options" open={Boolean(instantEntryError)}>
        <summary>다른 방법{intakeMode === "precision" && <> <span>직접 설정</span></>}</summary>
        <PlanIntakeMode value={intakeMode} disabled={instantRecordSaving} onChange={setIntakeMode} />
        <div className="plan-support-actions" role="group" aria-label="경기 기록과 훈련표 표기">
          <button type="button" className="plan-text-action" onClick={() => setRecordsOpen(true)}>내 경기 기록</button>
          <button type="button" className="plan-text-action" onClick={() => setNotationReaderOpen(true)}>훈련표 표기 읽기</button>
        </div>
        {selectingEvent && goalProgramEntry}
        {planImportEntry}
      </details>
    </>} />
    </div>
    {recordsView}
    {notationReaderOpen && <NotationReader onBack={() => setNotationReaderOpen(false)} />}
    {!recordsOpen && !notationReaderOpen && planTools}
  </>

  if (precisionOpen) return <>
    {nextDraftHeader}
    <div hidden={recordsOpen || notationReaderOpen}>
      <PrecisionPlanIntake draft={draft} origins={inputOrigins}
        onMethod={!nextPredecessor && !targetRaceDate && !draft.personalSchedule?.otherTrainingDates &&
          draft.secondSessionMode !== "RECOVERY_PM_ALLOWED" ? chooseDraftMethod : undefined}
        scheduleOnly={!!scheduleOnly && !!nextPredecessor}
        scheduleProblem={scheduleOnly?.problem}
        suggestedSchedule={scheduleOnly && nextPredecessor && !draft.personalSchedule
          ? previousSlotsForReview(nextPredecessor, candidateStartDate) : undefined}
        earliestStart={nextPredecessor ? nextFrameWindow(nextPredecessor, todayISO()).earliest : undefined}
        instantEntry={instantEntry}
        active={!recordsOpen && !notationReaderOpen}
        startDate={candidateStartDate} targetRaceDate={targetRaceDate}
        onStartDateChange={value => { invalidateGenerationRetry(); setCandidateStartDate(value) }}
        onTargetRaceDateChange={value => { invalidateGenerationRetry(); setTargetRaceDate(value) }}
        onDraftChange={(next, origins) => { invalidateGenerationRetry(); setDraft(next); setInputOrigins(origins); setCurrentCheck(null) }}
        onEditEntry={() => { setPrecisionOpen(false); setInstantEntryOpen(true) }}
        onManageRecords={() => setRecordsOpen(true)}
        onOpenNotationReader={() => setNotationReaderOpen(true)}
        onCancel={() => { setScheduleOnly(null); setPrecisionOpen(false); setIntakeMode("quick"); setStep(nextPredecessor ? "safety" : firstUnansweredQuickStep(draft)) }}
        onComplete={(next, origins) => {
          invalidateGenerationRetry(); setDraft(next); setInputOrigins(origins)
          setScheduleOnly(null); setErrorCode(null)
          setPrecisionOpen(false); setCurrentCheck(null); setStep("safety")
        }} />
    </div>
    {recordsView}
    {notationReaderOpen && <NotationReader onBack={() => setNotationReaderOpen(false)} />}
  </>

  return (
    <>
      {nextDraftHeader}
      <PlanIntake
        key={step}
        step={step}
        motion={intakeMotion}
        answerActivation={answerActivation}
        questionRef={intakeQuestionRef}
        startRef={intakeStartRef}
        navAction={refining ? undefined : <button type="button" className="plan-text-action plan-precision-entry" onClick={() => {
          invalidateGenerationRetry(); setIntakeMode("precision")
          if (draft.eventDistanceM === undefined) setInstantEntryOpen(true)
          else setPrecisionOpen(true)
        }}>직접 설정</button>}
        draft={draft}
        refining={refining}
        canGoBack={canGoBackInIntake}
        onBack={goBackInIntake}
        onJump={(target) => { invalidateGenerationRetry(); setStep(target) }}
        onGoal={(eventDistanceM) => {
          if (draft.eventDistanceM !== eventDistanceM) chooseDraftMethod()
          rememberChoices("eventDistanceM")
          const eventGroup = eventGroupForDistance(eventDistanceM)
          setSelectedRecordId(null)
          setComparisonRecordId(null)
          setRecordConfirmationPending(false)
          const nextDraft: Partial<PlanBetaIntake> = {
            ...draft,
            eventGroup,
            eventDistanceM,
            competitionDivision: draft.competitionDivision ?? QUICK_INTAKE_DEFAULTS.competitionDivision,
            // 종목이 바뀌면 상세 훈련표는 다시 고른다(다른 종목 표를 그대로 쓰지 않음).
            selectedDetailedTemplateRef: draft.eventDistanceM === eventDistanceM
              ? draft.selectedDetailedTemplateRef
              : QUICK_INTAKE_DEFAULTS.selectedDetailedTemplateRef,
          }
          if (refining) {
            continueAfterRefinement(instantEntry?.kind === "NO_RECORD" && !nextPredecessor
              ? refreshNoRecordFocus(nextDraft, inputOrigins.trainingFocus) : nextDraft)
            return
          }
          setDraft(nextDraft)
          setStep(draft.experienceBand === undefined ? "experience" : firstUnansweredQuickStep(nextDraft))
        }}
        onDivision={(competitionDivision) => { rememberChoices("competitionDivision"); continueAfterRefinement({ ...draft, competitionDivision }) }}
        onExperience={(experienceBand) => {
          if (draft.experienceBand !== experienceBand) chooseDraftMethod()
          rememberChoices("experienceBand")
          if (experienceBand !== "EXPERIENCED") setInputOrigins(previous => ({ ...previous, selectedDetailedTemplateRef: "DEFAULT" }))
          const nextDraft = {
            ...draft,
            experienceBand,
            selectedDetailedTemplateRef: experienceBand === "EXPERIENCED" ? draft.selectedDetailedTemplateRef : null,
          }
          if (refining) {
            continueAfterRefinement(instantEntry?.kind === "NO_RECORD" && !nextPredecessor
              ? refreshNoRecordFocus(nextDraft, inputOrigins.trainingFocus) : nextDraft)
            return
          }
          setDraft(nextDraft)
          setStep(firstUnansweredQuickStep(nextDraft))
        }}
        onMethod={!nextPredecessor && !targetRaceDate && !draft.personalSchedule?.otherTrainingDates &&
          draft.secondSessionMode !== "RECOVERY_PM_ALLOWED" ? chooseDraftMethod : undefined}
        onFocus={(trainingFocus) => { rememberChoices("trainingFocus"); setInputOrigins(previous => ({ ...previous, selectedDetailedTemplateRef: "DEFAULT" })); continueAfterRefinement({
          ...withOwnFocus(draft, trainingFocus),
          selectedDetailedTemplateRef: null,
        }) }}
        onTemplate={(selectedDetailedTemplateRef) => { rememberChoices("selectedDetailedTemplateRef"); continueAfterRefinement({
          ...draft,
          selectedDetailedTemplateRef,
        }) }}
        onDays={(availableDayCount) => {
          rememberChoices("availableDayCount")
          const nextDraft = { ...draft, availableDayCount }
          if (refining) {
            continueAfterRefinement(nextDraft)
            return
          }
          setDraft(nextDraft)
          setStep("safety")
        }}
        onFrameLength={(requestedFrameLength) => { rememberChoices("requestedFrameLength"); continueAfterRefinement({ ...draft, requestedFrameLength }) }}
        onTrainingTime={(trainingTimePreference: TrainingTimePreference) => { rememberChoices("trainingTimePreference"); continueAfterRefinement({ ...draft, trainingTimePreference }) }}
        onSecondSession={(secondSessionMode) => { rememberChoices("secondSessionMode"); continueAfterRefinement({ ...draft, secondSessionMode }) }}
        targetRaceDate={targetRaceDate}
        onTargetRaceDateChange={(value) => {
          // A date typed in a refinement is provisional until the next action.
          // Cancel must retain the original plan's reviewed-condition revision.
          if (!refining) { invalidateGenerationRetry(); rememberChoices("targetRaceDate") }
          setTargetRaceDate(value)
        }}
        onRaceDate={(raceDate) => {
          if (raceDate !== undefined) rememberChoices("targetRaceDate")
          else setInputOrigins(previous => ({ ...previous, targetRaceDate: "DEFAULT" }))
          refinementReturn.current = null
          setRefining(false)
          if (raceDate === undefined) setTargetRaceDate("")
          generateCandidates(draft, null, raceDate)
        }}
        onManageRecords={() => onManageRecords?.()}
        onOpenNotationReader={() => setNotationReaderOpen(true)}
        onSafety={(nextCurrentCheck) => {
          const safety = evaluatePlanSafety(nextCurrentCheck)
          if (safety.kind === "blocked") {
            if (safety.code === "CYCLE_EVIDENCE_UNAVAILABLE") return discardCycle(safety.code)
            invalidateGenerationRetry()
            setErrorCode(null)
            setCurrentCheck(null)
            setBlocked(true)
            return
          }
          setErrorCode(null)
          setCurrentCheck(nextCurrentCheck)
          // 네 번째 답과 함께 바로 계획을 만든다. 나머지 항목은 기본값, 결과에서 다듬는다.
          const quick = instantEntry?.kind === "NO_RECORD" && intakeMode === "quick" && !nextPredecessor
          const completed = prepareInstantIntake(quick ? refreshNoRecordFocus(draft, inputOrigins.trainingFocus) : draft, instantEntry)
          setInputOrigins(previous => completePrecisionOrigins(draft, completed, previous))
          setDraft(completed)
          setRetrySelection(null)
          setRecordConfirmationPending(false)
          generateCandidates(completed,
            instantEntry?.kind === "CURRENT_RECORD" && selectedRecordId !== null ? selectedRecordId : null,
            targetRaceDate || undefined, undefined, undefined, nextCurrentCheck,
            instantEntry?.kind === "CURRENT_RECORD" && selectedRecordId !== null)
        }}
        onContinue={() => generateCandidates(draft, null, targetRaceDate || undefined)}
      />
      {errorCode !== null && (
        <div className="plan-inline-error" role="alert">
          {errorCode === "PLAN_GENERATION_FAILED"
            ? "계획안을 만들지 못했어요. 입력은 그대로예요. 다시 시도해 주세요."
            : planErrorMessage(errorCode)}
          {generationRetry.current !== null && <button type="button" onClick={() => generationRetry.current?.()}>다시 시도</button>}
          {(errorCode === "CYCLE_FREQUENCY_REVIEW" || errorCode === "CYCLE_SCHEDULE_REVIEW" || errorCode === "CYCLE_TIME_LIMIT_REVIEW" || errorCode === "PERSONAL_SCHEDULE_CONFLICT" || errorCode === "CYCLE_START_OVERLAP") &&
            <button type="button" onClick={() => {
              invalidateGenerationRetry()
              setScheduleOnly(nextPredecessor ? {} : null)
              setErrorCode(null); setCurrentCheck(null); setIntakeMode("precision"); setPrecisionOpen(true)
            }}>훈련 일정 다시 고르기</button>}
        </div>
      )}
    </>
  )
  }
  return renderContent()
}
