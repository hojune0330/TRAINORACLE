import React from "react"
import { createPortal } from "react-dom"
import { ArrowLeft, BookOpen, ChevronRight, RefreshCw } from "lucide-react"
import type { PlanSession } from "@impl/plan-generator/types"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { GLOSSARY } from "../../domain/glossary"
import { EXPLANATION_SOURCES } from "../../domain/training-explanation-profiles"
import { explainSession, explanationProfile, type SessionExplanationContext } from "../../domain/session-explanation"
import type { SessionExplanationEvidence } from "../../domain/session-explanation-evidence"
import { canRequestCoachHistory } from "../../hooks/useCoachingRead"
import { COMPARISON_LABELS } from "./PlanCycleEvidence"
import { sessionLabel, sessionExecution, sessionExecutionSteps, sessionGuidance } from "./labels"
import { PlanMethodObservationDetails } from "./PlanMethodObservationDetails"
import "../../styles/session-explanation.css"
import { useReaderDialog } from "../../hooks/useReaderDialog"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { usePlanEvidenceHistory } from "../../hooks/usePlanEvidenceHistory"
import { useCalendarSnapshot } from "../../hooks/useCalendarEntries"
import { PlanEvidenceHistoryNotice } from "../../components/PlanEvidenceHistoryNotice"
import { onLocalJournalScopeChange } from "../../domain/account/local-journal-ownership"
import { WorkoutMemoTool } from "../../components/WorkoutMemoTool"
import { WorkoutBoard } from "../../components/WorkoutPicture"
import { sessionPicture } from "../../domain/workout-shape"
import { CompanionMotion } from "../../components/CompanionMotion"
import { buildWorkoutMemo, type WorkoutMemoContext } from "../../domain/workout-memo"
import { presentWorkoutMemo } from "../../domain/workout-memo-presentation"
import { WorkoutMemoExplanationView } from "../../components/WorkoutMemoSheet"
import { PaceRecommendation } from "./PaceRecommendation"

type Props = {
  readonly session: PlanSession
  readonly returnLabel?: string
  readonly context?: SessionExplanationContext
  readonly loadEvidence?: (session: PlanSession) => SessionExplanationEvidence | null
  readonly initialTab?: Tab
  readonly entryLabel?: string
  readonly showPurpose?: boolean
  readonly date?: string
  readonly memoState?: WorkoutMemoContext["state"]
  readonly allowMemoExport?: boolean
}
const TABS = ["방법", "이유·근거", "주기·기록"] as const
type Tab = typeof TABS[number]
const TAB_NAMES: Record<Tab, string> = { "방법": "방법", "이유·근거": "이유", "주기·기록": "기록" }
/** The stored wording is fingerprinted, so "반복예요" is only put right where it is shown. */
const spoken = (line: string) => line.replace(/([가-힣])예요/gu, (text, last: string) => (last.charCodeAt(0) - 0xac00) % 28 ? `${last}이에요` : text)

export function SessionExplanationEntry(props: Props) {
  const [open, setOpen] = React.useState(false)
  const opener = React.useRef<HTMLButtonElement>(null)
  const returnPosition = React.useRef<{ region: HTMLElement; top: number } | null>(null)
  React.useEffect(() => onLocalJournalScopeChange(() => {
    returnPosition.current = null
    setOpen(false)
  }), [])
  React.useLayoutEffect(() => {
    if (open || returnPosition.current === null) return
    const { region, top } = returnPosition.current
    region.scrollTo({ top, behavior: "instant" })
    opener.current?.focus({ preventScroll: true })
    returnPosition.current = null
  }, [open])
  return (
    <div className="session-explanation-entry">
      {props.showPurpose !== false && <p>{explanationProfile(props.session).purpose}</p>}
      <button ref={opener} type="button" onClick={() => {
        const region = opener.current?.closest<HTMLElement>(".app-scroll-region")
        returnPosition.current = region ? { region, top: region.scrollTop } : null
        setOpen(true)
      }} aria-haspopup="dialog">
        <BookOpen aria-hidden="true" size={17} />
        {props.entryLabel ?? "훈련 방법과 이유"}
        <ChevronRight aria-hidden="true" size={16} />
      </button>
      {open && createPortal(<SessionExplanationReader {...props} onClose={() => setOpen(false)} />, document.body)}
    </div>
  )
}

function SessionExplanationReader({ session, context, loadEvidence, initialTab = "방법", returnLabel = "훈련 일정으로 돌아가기", date, memoState, allowMemoExport = true, onClose }: Props & { readonly onClose: () => void }) {
  const [tab, setTab] = React.useState<Tab>(initialTab)
  const [evidenceRevision, refreshEvidence] = React.useReducer(value => value + 1, 0)
  const history = usePlanEvidenceHistory(context?.kind === "SAVED" && tab === "주기·기록")
  const canReadCoach = history.canRead
  const journals = useCalendarSnapshot(history.mayLoad && context?.kind === "SAVED")
  const evidenceRead = React.useMemo(() => {
    if (!canReadCoach) return { evidence: null, failed: false }
    try { return { evidence: loadEvidence?.(session) ?? null, failed: false } } catch { return { evidence: null, failed: true } }
  }, [canReadCoach, loadEvidence, session, context?.plan.candidateId, context?.generatedAt, history.history, history.revision, history.scope, journals.revision, evidenceRevision])
  const evidence = evidenceRead.evidence
  const dialog = React.useRef<HTMLDialogElement>(null)
  const close = useReaderDialog(dialog, onClose)
  const content = React.useRef<HTMLDivElement>(null)
  const actualRecords = React.useRef<HTMLElement>(null)
  const scrollPositions = React.useRef<Record<Tab, number>>({ "방법": 0, "이유·근거": 0, "주기·기록": 0 })
  const tabs = React.useRef<(HTMLButtonElement | null)[]>([])
  const id = React.useId()
  const explanation = explainSession(session, context)
  const memo = buildWorkoutMemo(session, { date, state: memoState ?? (context?.kind === "SAVED" ? "PLAN" : "PREVIEW") })
  const catalogWorkout = session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
    ? resolveCatalogBinding(session.prescription.catalogWorkout) : null
  const memoReader = session.prescription.kind !== "RPE_TIME_RANGE" || session.role !== "QUALITY" || catalogWorkout !== null
  const executionGuidance = new Map(sessionExecutionSteps(session).map((step) => [step.title, step.detail]))
  const term = GLOSSARY[explanation.profile.termId]
  const occurrence = evidence?.methodObservation?.occurrence
  // A loader can retain another session from the same plan generation.
  const evidenceMatches = evidence !== null && context?.kind === "SAVED" && explanation.contextMatchesSession
    && (!evidence.mainChange || evidence.mainChange.fingerprint === canonicalJsonFingerprint("trainoracle.planned-session-content.v1", session))
    && evidence.candidateId === context.plan.candidateId && evidence.generatedAt === context.generatedAt
    && evidence.rows.every(row => row.currentPlannedSessionId === evidence.sessionId
      && row.day === session.day && row.slot === session.slot && row.role === session.role
      && (occurrence === undefined || row.date === occurrence.plannedDate))
    && (occurrence === undefined || (occurrence.plannedSessionId === evidence.sessionId
      && occurrence.sessionDay === session.day && occurrence.sessionSlot === session.slot
      && occurrence.plannedRole === session.role && occurrence.plannedEnergyIntent === session.plannedEnergyIntent
      && occurrence.sessionContentFingerprint === canonicalJsonFingerprint("trainoracle.planned-session-content.v1", session)))
  const evidenceKey = JSON.stringify({
    session, candidateId: context?.plan.candidateId ?? null, generatedAt: context?.generatedAt ?? null,
  })
  const verified = React.useRef<{ key: string; scope: typeof history.scope; evidence: SessionExplanationEvidence } | null>(null)
  const archiveReadIncomplete = evidenceMatches && evidence.historyReadIncomplete && evidence.rows.length === 0
  const currentEvidence = evidenceMatches && history.journalReadComplete && !archiveReadIncomplete ? evidence : null
  // Keep an already verified read through transient failure, never through a
  // successful empty/mismatched response or a different account/session.
  const retainedEvidence = canReadCoach && (evidenceRead.failed || !history.journalReadComplete || archiveReadIncomplete)
    && explanation.contextMatchesSession && context?.kind === "SAVED"
    && verified.current?.key === evidenceKey && verified.current.scope === history.scope ? verified.current.evidence : null
  const displayedEvidence = currentEvidence ?? retainedEvidence ?? (evidenceMatches && history.journalReadComplete ? evidence : null)
  const rows = displayedEvidence?.rows ?? []
  const methodObservation = displayedEvidence?.methodObservation ?? null
  React.useEffect(() => {
    if (currentEvidence) verified.current = { key: evidenceKey, scope: history.scope, evidence: currentEvidence }
    else if (!canReadCoach || verified.current?.key !== evidenceKey || verified.current.scope !== history.scope
      || history.journalReadComplete && !evidenceRead.failed && !archiveReadIncomplete) verified.current = null
  }, [canReadCoach, currentEvidence, evidenceKey, history.scope, history.journalReadComplete, evidenceRead.failed, archiveReadIncomplete])
  const canReadRecords = history.mayLoad && context?.kind === "SAVED" && loadEvidence !== undefined
  const journalLoading = !history.journalReadComplete && journals.status === "LOADING"
  const recordReadFailed = !history.journalReadComplete && !journalLoading || evidenceRead.failed
  const retryRecords = () => {
    if (!canRequestCoachHistory()) return
    journals.retry?.()
    history.retry()
    refreshEvidence()
  }

  React.useLayoutEffect(() => {
    content.current?.scrollTo({ top: scrollPositions.current[tab], behavior: "instant" })
  }, [tab])

  // Direct journal entry lands on records after the native dialog has opened.
  React.useEffect(() => {
    if (initialTab !== "주기·기록" || content.current === null || actualRecords.current === null) return
    const region = content.current
    const top = region.scrollTop + actualRecords.current.getBoundingClientRect().top - region.getBoundingClientRect().top
    region.scrollTo({ top: Math.max(0, top), behavior: "instant" })
    scrollPositions.current["주기·기록"] = Math.max(0, top)
  }, [initialTab])

  function selectTab(next: Tab) {
    if (next === tab) return
    scrollPositions.current[tab] = content.current?.scrollTop ?? 0
    setTab(next)
    tabs.current[TABS.indexOf(next)]?.focus({ preventScroll: true })
  }

  return (
    <dialog ref={dialog} className="session-explanation" aria-labelledby={`${id}-title`} onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
      <header className="session-explanation__header">
        <button type="button" className="session-explanation__back" onClick={close} aria-label={returnLabel}>
          <ArrowLeft size={21} aria-hidden="true" />
        </button>
        <div>
          <small>{memoReader && memo
            ? `${memo.date ? `${session.day}일차, ` : ""}${memo.dateLabel} ${memo.slotLabel}`
            : `${session.day}일차 ${session.slot === "AM" ? "오전" : "오후"}`}</small>
          <h2 id={`${id}-title`}>{sessionLabel(session)}</h2>
        </div>
      </header>
      <div className="session-explanation__tabs app-choice-group" role="tablist" aria-label="훈련 상세 구분">
        {TABS.map((item, index) => (
          <button className="app-choice-control" key={item} ref={(node) => { tabs.current[index] = node }} type="button" role="tab"
            id={`${id}-tab-${index}`} aria-label={item} aria-controls={`${id}-panel`} aria-selected={tab === item} tabIndex={tab === item ? 0 : -1}
            onClick={() => selectTab(item)} onKeyDown={(event) => {
              const next = event.key === "ArrowRight" ? (index + 1) % 3 : event.key === "ArrowLeft" ? (index + 2) % 3
                : event.key === "Home" ? 0 : event.key === "End" ? 2 : null
              if (next === null) return
              event.preventDefault()
              selectTab(TABS[next]!)
            }}>{TAB_NAMES[item]}</button>
        ))}
      </div>
      <div ref={content} className="session-explanation__content" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${TABS.indexOf(tab)}`} tabIndex={0}>
        <div className="session-explanation__tab-content" hidden={tab !== "방법"}>
            {(catalogWorkout || sessionPicture(session)) && <WorkoutBoard session={session} />}
            {memoReader ? <WorkoutMemoTool session={session} date={date} mode="reader" hideDate={Boolean(memo)} allowExport={allowMemoExport}
              state={memoState ?? (context?.kind === "SAVED" ? "PLAN" : "PREVIEW")} /> : <section className="session-explanation__method-flow">
              <div className="session-explanation__guide">
                <div><h3>수행 순서</h3><p className="session-explanation__metric">{sessionExecution(session)}</p></div>
                <CompanionMotion interactive />
              </div>
              <ol className="session-explanation__sequence">
                {explanation.components.map((component) => {
                  const guidance = executionGuidance.get(component.id === "main" ? "본운동" : component.label)
                  return <li key={component.id}><strong>{component.label}</strong><span>{component.method}</span>{guidance !== undefined && <span>{guidance}</span>}<small>{component.recovery}</small></li>
                })}
              </ol>
              <p className="session-explanation__note">순서도예요. 칸의 길이는 운동 시간이나 에너지 비율을 뜻하지 않아요.</p>
            </section>}
            {session.prescription.kind === "RPE_TIME_RANGE" && !catalogWorkout && session.role === "QUALITY" && <p className="session-explanation__notice">표시한 시간은 준비·회복·정리를 포함한 전체 시간이에요. 전부 빠르게 달리는 시간이 아니에요.</p>}
            <button className="session-explanation__next" type="button" onClick={() => selectTab("이유·근거")}>이렇게 구성한 이유<ChevronRight size={18} aria-hidden="true" /></button>
        </div>
        <div className="session-explanation__tab-content" hidden={tab !== "이유·근거"}>
            {session.prescription.kind === "PACE_TARGET" && <details><summary>페이스 계산 보기</summary><PaceRecommendation prescription={session.prescription} /></details>}
            {memo && <WorkoutMemoExplanationView memo={presentWorkoutMemo(memo, "explained")} folded
              cycle={catalogWorkout ? explanation.cycle.map(spoken) : []} />}
            {catalogWorkout && !memo && <details><summary>이번 주기에서 맡는 역할</summary>{explanation.cycle.map(line => <p key={line}>{spoken(line)}</p>)}</details>}
            {!catalogWorkout && <>
            {!explanation.originalExplanationAvailable && <p className="session-explanation__notice">{explanation.availability}</p>}
            <details><summary>구성·회복의 이유와 근거</summary>
            {explanation.originalExplanationAvailable && <p className="session-explanation__note">{explanation.availability}</p>}
            <p>{sessionGuidance(session)}</p>
            <section><h3>훈련 용어</h3>
              <details className="session-explanation__term"><summary>{term.label}은 왜 이런 이름인가요?</summary>
                <p>{term.namingOrigin ?? term.short}</p><p>{term.technicalDefinition ?? term.detail}</p>
                {term.notMeaning && <p>{term.notMeaning}</p>}
                {term.pathwayContext && <details><summary>에너지 공급 과정 자세히</summary><p>{term.pathwayContext}</p></details>}
                <a href={`?terms=1&term=${explanation.profile.termId}`} target="_blank" rel="noopener noreferrer">용어집에서 더 읽기 (새 탭)</a>
              </details>
            </section>
            <section><h3>거리·시간·강도·반복을 이렇게 정한 이유</h3><p>{explanation.work}</p></section>
            <section><h3>회복을 이렇게 넣은 이유</h3><p>{explanation.recovery}</p></section>
            {explanation.components.filter((component) => component.id !== "main" && component.id !== "rest").map((component) => (
              <section key={component.id}><h3>{component.label}의 목적</h3><p>{component.purpose}</p><p>{component.rationale}</p><p>{component.recovery}</p>
                <details><summary>기대·한계와 확인할 점</summary><p>{component.expectation}</p><ul>{component.limitations.map((line) => <li key={line}>{line}</li>)}</ul><p>{component.observation}</p></details>
              </section>
            ))}
            <section><h3>이번 주기에서 맡는 역할</h3>{explanation.cycle.map((line) => <p key={line}>{spoken(line)}</p>)}</section>
            <section><h3>실제로 사용한 내 정보</h3>{explanation.inputs.length === 0 ? <p>개인 경기 기록을 이용한 계산은 적용하지 않아요.</p> : explanation.inputs.map((line) => <p key={line}>{line}</p>)}<p>일지 원문과 비밀 메모는 설명에 사용하거나 외부로 보내지 않아요.</p></section>
            <section><h3>연구·코칭 근거</h3><p>공통 원리를 설명하는 자료예요. 자료의 존재가 이 선수에게 이 횟수·페이스가 최적이라는 증거는 아니에요.</p>
              {explanation.templateContent !== null && <div className="session-explanation__template-source">
                <h4>이 훈련 구성의 채택 근거</h4>
                <p>일반 연구와 별도로 정한 거리·횟수·회복의 출처와 변경 내역이에요. 독립적인 과학 검토 완료를 뜻하지는 않아요.</p>
                <a href={`https://github.com/hojune0330/TRAINORACLE/blob/main/${explanation.templateContent.sourceRecordPath}`} target="_blank" rel="noopener noreferrer">원자료와 트레인오라클 구성의 차이</a>
                <a href={`https://github.com/hojune0330/TRAINORACLE/blob/main/${explanation.templateContent.decisionPath}`} target="_blank" rel="noopener noreferrer">현재 구성의 채택 기록</a>
                <small>템플릿 설명 버전 {explanation.templateContent.version}</small>
              </div>}
              <ul className="session-explanation__sources">{explanation.sourceIds.map((sourceId) => {
                const source = EXPLANATION_SOURCES[sourceId]
                if (source === undefined) return <li key={sourceId}>자료 연결을 확인할 수 없어요.</li>
                return <li key={sourceId}><strong>{source.kind === "MECHANISM_STUDY" ? "기전 연구" : source.kind === "TRAINING_STUDY" ? "훈련 효과 연구" : "코칭 설계"}</strong>
                  {source.url ? <a href={source.url.startsWith("https://") ? source.url : `https://github.com/hojune0330/TRAINORACLE/blob/main/${source.url}`} target="_blank" rel="noopener noreferrer">{source.title}</a> : <span>{source.title}</span>}
                  <p>대상: {source.population}</p><p>적용 범위: {source.applicability}</p>
                </li>
              })}</ul>
              <small>설명 버전 {explanation.version} · 근거 확인과 개별 처방 채택은 별도 검토예요.</small>
              {explanation.template !== null && <details><summary>템플릿 버전과 채택 결정</summary><p className="session-explanation__note">템플릿 {explanation.template.id} · 버전 {explanation.template.version}<br />채택 결정 {explanation.template.decision}</p></details>}
            </section>
            </details>
            </>}
        </div>
        <div className="session-explanation__tab-content" hidden={tab !== "주기·기록"}>
            <section ref={actualRecords}><h3>실제 기록</h3>
              {!canReadRecords ? <p>저장한 계획에서 연결된 일지를 확인할 수 있어요.</p> : <>
              {(history.status !== "ready" || evidence?.historyReadIncomplete || displayedEvidence?.historyReadIncomplete) && <PlanEvidenceHistoryNotice
                status={history.status === "ready" ? "unavailable" : history.status} onRetry={retryRecords} />}
              {journalLoading ? <p role="status">일지를 불러오고 있어요.</p>
                : recordReadFailed ? <p role="alert">기록을 불러오지 못했어요.{retainedEvidence && " 앞서 확인한 기록을 보여드려요."}</p>
                : !evidenceMatches ? <p role="status">현재 훈련과 기록의 연결을 확인하지 못했어요.</p> : null}
              {!journalLoading && (recordReadFailed || !evidenceMatches) && <button type="button" onClick={retryRecords}>
                <RefreshCw size={16} aria-hidden="true" />기록 다시 불러오기</button>}
              {displayedEvidence === null ? null
                : displayedEvidence.historyReadIncomplete && rows.length === 0 ? <p>이전 기록의 연결을 다시 확인해 주세요.</p>
                : methodObservation !== null ? <PlanMethodObservationDetails observation={methodObservation} comparison={rows[0] === undefined ? undefined : COMPARISON_LABELS[rows[0].comparison]} />
                : rows.length === 0 ? currentEvidence && <p>이 훈련과 연결된 일지가 아직 없어요.</p> : rows.map((row) => (
              <div key={row.plannedSessionId}><p>{row.date} · {row.slot === "AM" ? "오전" : "오후"}</p><p>{row.actualRpe === null ? "힘든 정도 미기록" : `실제 힘든 정도 ${row.actualRpe}/10 · 직접 입력`}</p><p>계획한 힘든 정도와 비교: {COMPARISON_LABELS[row.comparison]}</p></div>
            ))}</>}</section>
            {currentEvidence?.mainChange && !rows.length && <p>{currentEvidence.mainChange.reason}</p>}
            <details><summary>기록을 볼 때 알아둘 점</summary><p>{explanation.profile.observationGuide}</p><p>계획의 자극과 실제 수행은 다를 수 있어요. 한 번의 기록이나 특정 훈련 횟수만으로 능력 부족·향상 원인·다음 경기 성적을 판단하지 않아요.</p><p>다음 주기에도 같은 방법을 선택할 수 있어요. 기록이 쌓였다는 이유만으로 강도·양·횟수를 자동으로 올리지 않아요.</p>
              {explanation.currentFrameLabel !== null && <p>{explanation.currentFrameLabel}</p>}</details>
        </div>
      </div>
    </dialog>
  )
}
