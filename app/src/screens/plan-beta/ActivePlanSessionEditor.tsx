import React from "react"
import { ArrowDown, ArrowRight } from "lucide-react"
import type { PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import type { ActivePlanEditAction, ActivePlanEditAddress, ActivePlanEditPreparation, ActivePlanEditProposal, ActivePlanEditTarget } from "../../domain/active-plan-edit"
import type { ActivePlanEditApplyResult, ActivePlanEditSelection } from "../../domain/active-plan-edit-store"
import type { AthleteRecord } from "../../domain/athlete-records"
import { isoShift, isValidIsoDate } from "../../domain/dates"
import { CatalogWorkoutEditor } from "./CatalogWorkoutPicker"
import { AppHeading } from "../../components/AppHeading"
import { PlanStrip, SessionSign, WorkoutBoard, boardWords, longestSession } from "../../components/WorkoutPicture"
import { WorkoutTiles, type WorkoutTile } from "../../components/WorkoutTiles"
import { CALENDAR_TRAINING_LABELS } from "../../domain/calendar-training-presentation"
import { sessionSlotLabel } from "./labels"
import { planCourseDays, stripDay } from "./PlanCourseMap"
import { dayLabel, dayTile } from "./workout-tiles"
import "./ActivePlanSessionEditor.css"

export type ActivePlanSessionEditorIntent = "schedule" | "workout"

export interface ActivePlanSessionEditorProps {
  readonly state: PlanBetaStateV3
  /** Options come from the current state plus the journal-protection read. Today is included. */
  readonly sourceOptions: readonly ActivePlanEditTarget[]
  readonly entriesReady: boolean
  readonly intent: ActivePlanSessionEditorIntent
  readonly selection?: ActivePlanEditSelection
  readonly contextKey: string
  readonly onRetryEntries: () => void
  readonly onPrepare: (selection: ActivePlanEditSelection) => Promise<ActivePlanEditPreparation>
  readonly onApply: (proposal: ActivePlanEditProposal, confirmsNoKnownRisk: boolean) => Promise<ActivePlanEditApplyResult>
  readonly onClose: () => void
  readonly onApplied: (state: PlanBetaStateV3) => void
  readonly records: readonly AthleteRecord[]
  readonly disabled?: boolean
}

type EditAction = Exclude<ActivePlanEditAction, "PACE_REFERENCE">
type Session = ActivePlanEditProposal["beforeSessions"][number]

const addressKey = (address: ActivePlanEditAddress) => `${address.day}:${address.slot}`
const sameAddress = (left: ActivePlanEditAddress, right: ActivePlanEditAddress) => addressKey(left) === addressKey(right)
const contentAction = (option: ActivePlanEditTarget | undefined): EditAction => option?.actions.includes("EASE") ? "EASE"
  : option?.actions.includes("DURATION") ? "DURATION" : "CATALOG"
const MODES = { EASE: "이지런으로", DURATION: "시간 줄이기", CATALOG: "다른 훈련으로" } as const

/** The shortest time of the range and the round steps below its longest one. */
function shorterTimes({ minimum, maximum }: { readonly minimum: number; readonly maximum: number }): readonly number[] {
  const step = maximum - minimum > 40 ? 10 : 5, times = [minimum]
  for (let time = (Math.floor(minimum / step) + 1) * step; time < maximum; time += step) times.push(time)
  return times
}

export function ActivePlanSessionEditor({ state, sourceOptions, entriesReady, intent, selection, contextKey,
  onRetryEntries, onPrepare, onApply, onClose, onApplied, records, disabled = false }: ActivePlanSessionEditorProps) {
  const isSchedule = intent === "schedule"
  // A workout without a day to trade with would only lead to a dead end.
  const options = isSchedule ? sourceOptions.filter(option => option.swapTargets.length > 0) : sourceOptions
  const opening = options.find(option => selection && sameAddress(option.address, selection.source)) ?? options[0]
  const [source, setSource] = React.useState<ActivePlanEditAddress | undefined>(opening?.address)
  const [action, setAction] = React.useState<EditAction>(isSchedule ? "SWAP" : contentAction(opening))
  const [target, setTarget] = React.useState<ActivePlanEditAddress | undefined>()
  const [maximumMinutes, setMaximumMinutes] = React.useState<number | null>(null)
  const [unstartedConfirmed, setUnstartedConfirmed] = React.useState(false)
  const [confirmsNoKnownRisk, setConfirmsNoKnownRisk] = React.useState(false)
  const [preparation, setPreparation] = React.useState<ActivePlanEditPreparation | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [uncertain, setUncertain] = React.useState(false)
  const [message, setMessage] = React.useState("")
  const [retry, setRetry] = React.useState<ActivePlanEditSelection | null>(null)
  const [catalogEditorRevision, setCatalogEditorRevision] = React.useState(0)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const previewRef = React.useRef<HTMLHeadingElement>(null)
  const openerRef = React.useRef<HTMLElement | null>(null)
  const requestRevision = React.useRef(0)
  const applying = React.useRef(false)
  const drawHistory = React.useRef(new Map<string, Set<string>>())

  React.useLayoutEffect(() => {
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement ? active : null
    headingRef.current?.focus()
    return () => openerRef.current?.focus()
  }, [])

  const clearPreview = () => {
    requestRevision.current += 1
    setPreparation(null)
    setConfirmsNoKnownRisk(false)
    setMessage("")
    setRetry(null)
  }
  const clearAnswers = () => {
    setTarget(undefined)
    setMaximumMinutes(null)
    setUnstartedConfirmed(false)
    clearPreview()
  }

  const stateFingerprint = JSON.stringify([state.activePlan.candidateId, state.activePlan.sessions, state.progress])
  const optionsFingerprint = JSON.stringify(sourceOptions)
  const selectionFingerprint = JSON.stringify(selection ?? null)
  React.useEffect(() => {
    setSource(opening?.address)
    setAction(isSchedule ? "SWAP" : contentAction(opening))
    clearAnswers()
    setUncertain(false)
    // A request for the old context is ignored when it returns; a write that is under way still counts.
    if (!applying.current) setBusy(false)
  }, [contextKey, stateFingerprint, optionsFingerprint, selectionFingerprint, intent])

  const ready = preparation?.kind === "ready" ? preparation.proposal : null
  React.useEffect(() => { if (ready) previewRef.current?.focus() }, [ready])

  const selectedOption = options.find(option => source !== undefined && sameAddress(option.address, source))
  const selectedSession = state.activePlan.sessions.find(session => source !== undefined && sameAddress(session, source))
  const swapTargets = (preparation?.permittedTargets.find(option => source !== undefined && sameAddress(option.address, source)) ?? selectedOption)?.swapTargets ?? []
  const durationRange = selectedSession?.prescription.kind === "RPE_TIME_RANGE" ? selectedSession.prescription.durationMinutes : null
  const locked = busy || disabled || uncertain
  const modes = (["EASE", "DURATION", "CATALOG"] as const).filter(kind => selectedOption?.actions.includes(kind))
  const startDate = state.intake.startDate && isValidIsoDate(state.intake.startDate) ? state.intake.startDate : null
  const tilesFor = (addresses: readonly ActivePlanEditAddress[]): WorkoutTile[] => addresses.flatMap(address => {
    const session = state.activePlan.sessions.find(item => sameAddress(item, address))
    return session ? [dayTile(session, startDate ?? undefined)] : []
  })

  const prepare = async (request: ActivePlanEditSelection) => {
    if (locked || !entriesReady) return
    clearPreview()
    const revision = requestRevision.current
    setBusy(true)
    try {
      const result = await onPrepare(request)
      if (revision === requestRevision.current) setPreparation(result)
    } catch {
      if (revision === requestRevision.current) {
        setMessage("현재 계획을 확인하지 못했어요.")
        setRetry(request)
      }
    } finally {
      if (revision === requestRevision.current) setBusy(false)
    }
  }

  const apply = async () => {
    if (!ready || !confirmsNoKnownRisk || locked) return
    applying.current = true
    setBusy(true)
    setMessage("")
    try {
      const result = await onApply(ready, true)
      if (result.kind === "applied") {
        onApplied(result.state)
        onClose()
      } else {
        clearPreview()
        setUncertain(result.kind === "uncertain")
        setMessage(result.message)
      }
    } catch {
      clearPreview()
      setUncertain(true)
    } finally {
      applying.current = false
      setBusy(false)
    }
  }

  const cancel = () => {
    requestRevision.current += 1
    onClose()
    openerRef.current?.focus()
  }

  return (
    <section className="active-plan-session-editor" role="region" aria-labelledby="active-plan-session-editor-heading">
      <header className="active-plan-session-editor__header">
        <AppHeading as="h2" variant="screen" id="active-plan-session-editor-heading" ref={headingRef} tabIndex={-1}>
          {isSchedule ? "훈련 날짜 바꾸기" : "훈련 내용 바꾸기"}
        </AppHeading>
        <button type="button" className="plan-text-action" onClick={cancel} disabled={busy}>닫기</button>
      </header>

      {!entriesReady ? (
        <div className="active-plan-session-editor__state" role="status">
          <p>현재 계획과 연결된 기록을 확인하고 있어요.</p>
          <button type="button" className="app-choice-control" onClick={onRetryEntries} disabled={busy}>다시 읽기</button>
        </div>
      ) : uncertain ? (
        <div className="active-plan-session-editor__state" role="status">
          <p>저장 결과를 확인하지 못했어요. 다시 적용하지 말고 현재 계획을 읽어 주세요.</p>
          <button type="button" className="app-choice-control" onClick={onRetryEntries} disabled={busy}>현재 계획 다시 읽기</button>
        </div>
      ) : options.length === 0 ? (
        <div className="active-plan-session-editor__state" role="status">
          <p>{isSchedule ? "지금 날짜를 바꿀 수 있는 훈련이 없어요." : "지금 바꿀 수 있는 훈련이 없어요."}</p>
          <button type="button" className="app-choice-control" onClick={onRetryEntries} disabled={busy}>기록 다시 읽기</button>
        </div>
      ) : (
        <>
          <div className="active-plan-session-editor__form" hidden={ready !== null}>
            <WorkoutTiles days label={isSchedule ? "옮길 훈련" : "바꿀 훈련"} tiles={tilesFor(options.map(option => option.address))}
              value={source && addressKey(source)} disabled={locked} onChoose={key => {
                const option = options.find(item => addressKey(item.address) === key)
                if (!option) return
                setSource(option.address)
                setAction(isSchedule ? "SWAP" : contentAction(option))
                clearAnswers()
              }} />
            <label className="active-plan-session-editor__check">
              <input type="checkbox" checked={unstartedConfirmed} disabled={locked}
                onChange={event => { clearAnswers(); setUnstartedConfirmed(event.target.checked) }} />
              {isSchedule ? "바꿀 두 날 모두 아직 시작하지 않았고, 다른 일정이 없어요." : "이 훈련은 아직 시작하지 않았어요."}
            </label>

            {source && unstartedConfirmed && (isSchedule ? (
              <WorkoutTiles days label="서로 바꿀 날" tiles={tilesFor(swapTargets)} value={target && addressKey(target)} disabled={locked} onChoose={key => {
                const next = swapTargets.find(address => addressKey(address) === key)
                if (!next) return
                setTarget(next)
                void prepare({ source, action: "SWAP", target: next, unstartedConfirmed: true, noFixedFutureCommitments: true })
              }} />
            ) : <>
              {modes.length > 1 && (
                <div className="active-plan-session-editor__mode app-choice-group" role="group" aria-label="무엇을 바꿀까요?">
                  {modes.map(kind => <button key={kind} className="app-choice-control" type="button" aria-pressed={kind === "EASE" ? undefined : action === kind}
                    disabled={locked} onClick={() => {
                      setAction(kind); setMaximumMinutes(null); clearPreview()
                      if (kind === "EASE") void prepare({ source, action: kind, unstartedConfirmed: true, noFixedFutureCommitments: false })
                    }}>
                    {MODES[kind]}</button>)}
                </div>
              )}
              {action === "DURATION" && durationRange && (
                <WorkoutTiles days label={`지금은 ${durationRange.minimum}~${durationRange.maximum}분이에요. 길어도 몇 분까지 할까요?`}
                  tiles={shorterTimes(durationRange).map(time => ({ value: String(time), name: `${time}분` }))}
                  value={maximumMinutes === null ? undefined : String(maximumMinutes)} disabled={locked} onChoose={value => {
                    setMaximumMinutes(Number(value))
                    void prepare({ source, action: "DURATION", maximumMinutes: Number(value), unstartedConfirmed: true, noFixedFutureCommitments: false })
                  }} />
              )}
              {action === "CATALOG" && (selectedSession?.prescription.kind === "RPE_TIME_RANGE" ? (
                <CatalogWorkoutEditor
                  key={`${contextKey}:${state.activePlan.candidateId}:${addressKey(selectedSession)}:${catalogEditorRevision}`}
                  intake={state.intake as PlanBetaIntake}
                  records={records}
                  session={selectedSession}
                  selectionMode="SAVED_PLAN"
                  drawHistory={drawHistory.current}
                  disabled={locked}
                  applyDisabled={locked}
                  onDraftChange={clearPreview}
                  onCancel={() => { setCatalogEditorRevision(value => value + 1); clearPreview() }}
                  // The picker checks the binding and consents; onPrepare and onApply
                  // re-read the plan and journal guards before any stored plan changes.
                  canSelect={() => !locked && (selectedOption?.actions.includes("CATALOG") ?? false)}
                  onSelect={(catalogId, inputs, acceptLonger, acceptStronger) =>
                    void prepare({ source, action: "CATALOG", catalogId, inputs, acceptLonger, acceptStronger, unstartedConfirmed: true, noFixedFutureCommitments: false })}
                />
              ) : <p role="status">이 훈련은 내용을 바꿀 수 없어요.</p>)}
            </>)}

            {busy && <p role="status">현재 계획 확인 중…</p>}
            {message && <p className="active-plan-session-editor__message" role="alert">{message}</p>}
            {retry && <button type="button" className="app-choice-control" disabled={locked} onClick={() => void prepare(retry)}>다시 확인하기</button>}
            {preparation?.kind === "blocked" && <p className="active-plan-session-editor__message" role="status">{preparation.message}</p>}
          </div>

          {ready && (
            <section className="active-plan-session-editor__preview" aria-labelledby="active-plan-session-preview-heading">
              <h3 id="active-plan-session-preview-heading" ref={previewRef} tabIndex={-1}>이렇게 바뀌어요</h3>
              <PlanChange proposal={ready} startDate={startDate} />
              <label className="active-plan-session-editor__check">
                <input type="checkbox" checked={confirmsNoKnownRisk} disabled={locked}
                  onChange={event => setConfirmsNoKnownRisk(event.target.checked)} />
                {ready.action === "EASE" ? "지금 아픈 곳은 없어요." : "지금 통증이나 몸 상태 이상이 없어요."}
              </label>
              <button type="button" className="instant-plan__button" disabled={locked || !confirmsNoKnownRisk} onClick={() => void apply()}>
                {busy ? "저장하는 중…" : "이렇게 바꾸기"}
              </button>
              <button type="button" className="plan-text-action" disabled={locked} onClick={() => {
                setTarget(undefined); setMaximumMinutes(null); clearPreview(); headingRef.current?.focus()
              }}>다시 고르기</button>
            </section>
          )}
        </>
      )}
    </section>
  )
}

/** Only the days that change: what is there now and what comes instead. */
function PlanChange({ proposal, startDate }: { readonly proposal: ActivePlanEditProposal; readonly startDate: string | null }) {
  const at = (sessions: readonly Session[], address: ActivePlanEditAddress) => sessions.find(session => sameAddress(session, address))
  const when = ({ day, slot }: ActivePlanEditAddress) => `${startDate ? dayLabel(isoShift(startDate, day - 1)) : `${day}일째`} ${sessionSlotLabel(slot)}`
  const changes = [proposal.source, ...(proposal.target ? [proposal.target] : [])].sort((a, b) => a.day - b.day).flatMap(address => {
    const before = at(proposal.beforeSessions, address), after = at(proposal.afterSessions, address)
    return before && after ? [{ address, before, after }] : []
  })
  if (!proposal.target) return <>{changes.map(({ address, before, after }) => <div key={addressKey(address)} className="plan-change">
    <p className="plan-change__before"><SessionSign session={before} /><span><span className="sr-only">지금 </span><SessionWords session={before} /></span></p>
    <ArrowDown size={22} role="img" aria-label="바꾼 뒤" />
    <WorkoutBoard session={after} heading={4} when={when(address)}><Effort session={after} className="workout-board__facts" /></WorkoutBoard>
  </div>)}</>
  const { before, after } = proposal, frame = before.activePlan.frame
  const days = planCourseDays(after.activePlan.sessions, Math.ceil("projectionLengthDays" in frame ? frame.projectionLengthDays ?? frame.lengthDays : frame.lengthDays), startDate ?? "",
    "personalSchedule" in after.intake ? after.intake.personalSchedule : undefined)
  return <>
    <ul className="plan-swap">{changes.map(change => <li key={addressKey(change.address)}>
      <strong>{when(change.address)}</strong>
      <span className="plan-swap__signs"><SessionSign session={change.before} /><ArrowRight size={18} aria-hidden="true" /><SessionSign session={change.after} /></span>
      <span><SessionWords session={change.after} /></span>
    </li>)}</ul>
    <PlanStrip sessions={after.activePlan.sessions} longest={longestSession(after.activePlan.sessions)} days={days.map(stripDay)} />
  </>
}

function SessionWords({ session }: { readonly session: Session }) {
  if (session.role === "REST") return <>{CALENDAR_TRAINING_LABELS.off}</>
  const { name, amount, facts } = boardWords(session)
  return <><b>{name}</b> {[amount, ...facts].filter(Boolean).join(", ")} <Effort session={session} /></>
}

function Effort({ session, className }: { readonly session: Session; readonly className?: string }) {
  // A plain time session already says its effort among the facts.
  if (session.prescription.kind !== "RPE_TIME_RANGE" || boardWords(session).facts.some(fact => fact.startsWith("힘든 정도"))) return null
  const { minimum, maximum } = session.prescription.rpe
  return <span className={className}>힘든 정도 {minimum === maximum ? maximum : `${minimum}~${maximum}`}</span>
}
