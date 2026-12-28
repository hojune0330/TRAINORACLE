import React from "react"
import { PlanProgressHold } from "./useAccountPlanRuntime"
import { ensureAccountPlanHistory } from "../../domain/account/account-plan-domain"
import { localAccountScopeSnapshot } from "../../domain/account/local-account-scope"
import { onLocalJournalScopeChange } from "../../domain/account/local-journal-ownership"
import { Check, CircleMinus, RefreshCw, HeartPulse, PenLine, Download, FileUp } from "lucide-react"
import { exportMultiAdjustedPlanBackupV3 } from "../../domain/multi-adjusted-plan-backup-v3"
import type { readStoredMultiAdjustedPlanV6 } from "../../domain/adjusted-plan-storage-v6"
import type { RetainedMultiAdjustedEvidenceV3 } from "../../domain/selected-multi-adjusted-plan-v3"
import { saveMultiAdjustedPlanProgressV3 } from "../../domain/adjusted-plan-progress"
import { retainMultiAdjustedOriginalPlanV3 } from "../../domain/multi-adjusted-plan-archive-v3"
import { createPlannedSessionLogDraft, resolveCurrentPlannedSession, type PlannedSessionLogDraft } from "../../domain/planned-session-link"
import { AdjustedPrescriptionV3 } from "./AdjustedPrescriptionV3"
import { PROGRESS_LABELS } from "./labels"
import { isoShift } from "../../domain/dates"
import { todayISO } from "../../domain/journal-store"
import "./AdjustedPlanSchedule.css"
import { MultiPlanCloudControlsV3 } from "./MultiPlanCloudControlsV3"
import { DatedPlanPanel } from "./DatedPlanPanel"
import { CalendarRoleIcon } from "../../components/CalendarTrainingMark"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone } from "../../domain/calendar-training-presentation"

type Loaded = Extract<ReturnType<typeof readStoredMultiAdjustedPlanV6>, { kind: "loaded" }>
export function MultiAdjustedPlanScheduleV3({ loaded, readEvidence, onStoredChange, onWritePlannedSessionLog, returnToSession, onImportPlan, onPrepareNext }: {
  readonly loaded: Loaded; readonly readEvidence: () => readonly RetainedMultiAdjustedEvidenceV3[];
  readonly onStoredChange: () => void; readonly onWritePlannedSessionLog?: (draft: PlannedSessionLogDraft) => void;
  readonly returnToSession?: PlannedSessionLogDraft["link"];
  readonly onImportPlan?: () => void;
  readonly onPrepareNext?: () => void;
}) {
  const progressHold = React.useContext(PlanProgressHold)
  const plan = loaded.state.selection, start = plan.intake.startDate ?? plan.generatedAt.slice(0, 10)
  const days = [...new Set(plan.activePlan.sessions.map(s => s.day))].sort((a, b) => a - b)
  const [day, setDay] = React.useState(() => resolveCurrentPlannedSession(plan, returnToSession)?.day
    ?? days.find(d => isoShift(start, d - 1) === todayISO()) ?? (todayISO() > isoShift(start, days.at(-1)! - 1) ? days.at(-1)! : days[0]!))
  const [error, setError] = React.useState<string | null>(null), [saving, setSaving] = React.useState(false)
  const [exporting, setExporting] = React.useState(false), exportBusy = React.useRef(false)
  const mounted = React.useRef(true), exportEpoch = React.useRef(0)
  React.useEffect(() => {
    mounted.current = true
    const unsubscribe = onLocalJournalScopeChange(() => {
      exportEpoch.current++; exportBusy.current = false; setExporting(false)
    })
    return () => { mounted.current = false; exportEpoch.current++; unsubscribe() }
  }, [])
  const date = isoShift(start, day - 1)
  return <section className="plan-active adjusted-plan-schedule" aria-labelledby="multi-adjusted-title">
    <h1 id="multi-adjusted-title">내 훈련 일정</h1><p>{start} ~ {isoShift(start, days.at(-1)! - 1)}</p>
    <DatedPlanPanel identity={plan.activePlan.candidateId} start={start} sessions={plan.activePlan.sessions} day={day} onDayChange={setDay} notice={error ? <p role="alert">{error}</p> : progressHold ? <p role="status">{progressHold}</p> : undefined}>
    {plan.activePlan.sessions.filter(s => s.day === day).sort((a, b) => a.slot.localeCompare(b.slot)).map(session => {
      const time = session.slot === "AM" ? "오전" : "오후"
      const recorded = loaded.state.progress.find(r => r.sessionDay === day && r.sessionSlot === session.slot)
      const explanation = loaded.explanations.find(e => e.address.day === day && e.address.slot === session.slot)?.explanation
      return <section key={session.slot} tabIndex={-1} data-session-slot={session.slot} aria-label={`${time} 훈련`}>
        <p className="adjusted-plan-role"><CalendarRoleIcon tone={plannedCalendarTone(session)} />{time} · {CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)]}</p>
        <AdjustedPrescriptionV3 session={session} date={date} memoState="PLAN" explanation={explanation} hideDate
          primaryAction={onWritePlannedSessionLog && <button className="adjusted-plan-write" type="button" disabled={saving} onClick={async () => {
            const draft = createPlannedSessionLogDraft(plan, session, new Date().toISOString())
            if (!draft) { setError("훈련 연결 정보를 확인하지 못했어요."); return }
            setSaving(true); setError(null)
            try {
              const result = await retainMultiAdjustedOriginalPlanV3(loaded.state.contentFingerprint, { retained: readEvidence() })
              if (result.kind !== "retained") { setError("계획 원본을 보관하지 못했어요. 일지는 아직 열지 않았어요."); return }
              onWritePlannedSessionLog(draft)
            } catch { setError("계획 원본을 보관하지 못했어요. 다시 시도해 주세요.") }
            finally { setSaving(false) }
          }}><PenLine size={18} aria-hidden="true" />이 훈련 일지 쓰기</button>} />
        <p role="status">{recorded ? PROGRESS_LABELS[recorded.state] : "아직 진행 기록이 없어요."}</p>
        <div role="group" aria-label={`${time} 진행 기록`}>{([
          ["COMPLETED", Check], ["RESTED", CircleMinus], ["SKIPPED", RefreshCw], ["PAIN_CHECKIN", HeartPulse],
        ] as const).filter(([state]) => session.role !== "REST" || state !== "COMPLETED").map(([state, Icon]) => <button type="button" key={state}
          disabled={saving || !!progressHold} aria-pressed={recorded?.state === state} onClick={async () => {
            setSaving(true); setError(null)
            try {
              const result = await saveMultiAdjustedPlanProgressV3({ expectedFingerprint: loaded.state.contentFingerprint,
                progress: { sessionDay: session.day, sessionSlot: session.slot, state }, retained: readEvidence() })
              if (result.kind === "saved") onStoredChange()
              else setError(result.code === "PAIN_REVIEW_REQUIRED" ? "통증 확인 기록은 완료나 휴식으로 바꾸지 않아요." : "저장하지 못했어요. 현재 계획을 다시 확인해 주세요.")
            } catch { setError("저장하지 못했어요. 현재 계획을 다시 확인해 주세요.") }
            finally { setSaving(false) }
          }}><Icon size={16} aria-hidden="true" />{PROGRESS_LABELS[state]}</button>)}</div>
      </section>
    })}
    </DatedPlanPanel>
    {error && <p role="alert">{error}</p>}
    {onPrepareNext && <button type="button" disabled={saving} onClick={onPrepareNext}><RefreshCw size={18} aria-hidden="true" />다음 훈련 주기 준비</button>}
    <details><summary>저장과 이용 안내</summary><p>현재 이 기기에 저장된 계획이에요.</p>
      <MultiPlanCloudControlsV3 fingerprint={loaded.state.contentFingerprint} readEvidence={readEvidence} />
      <p>개인 보관 파일에는 훈련 계획과 진행 상태, 페이스 계산에 사용한 기록이 포함될 수 있어요. 메모는 포함하지 않아요. 다른 사람에게 공유하지 마세요.</p>
      <button type="button" disabled={exporting} aria-busy={exporting} onClick={async () => {
        if (exportBusy.current) return
        const account = localAccountScopeSnapshot(), epoch = exportEpoch.current
        const current = () => mounted.current && epoch === exportEpoch.current && account === localAccountScopeSnapshot()
        exportBusy.current = true; setExporting(true); setError(null)
        let url: string | undefined
        try {
          const ready = await ensureAccountPlanHistory()
          if (!current()) return
          if (!ready) { setError("전체 계획 이력을 확인하지 못해 파일을 만들지 않았어요. 다시 시도해 주세요."); return }
          const evidence = readEvidence()
          if (!current()) return
          const result = exportMultiAdjustedPlanBackupV3(loaded.state.contentFingerprint, evidence)
          if (!current()) return
          if (result.kind !== "exported") { setError("계획 원본을 확인하지 못해 파일을 만들지 않았어요."); return }
          url = URL.createObjectURL(new Blob([result.raw], { type: "application/json" }))
          const link = document.createElement("a")
          link.href = url; link.download = `trainoracle-multi-plan-${todayISO()}.json`
          if (!current()) return
          link.click()
          if (current()) setError(null)
        } catch { if (current()) setError("계획 파일을 내려받지 못했어요. 저장된 계획은 그대로예요.") }
        finally {
          if (url) { const savedUrl = url; setTimeout(() => URL.revokeObjectURL(savedUrl), 1000) }
          if (epoch === exportEpoch.current) exportBusy.current = false
          if (current()) setExporting(false)
        }
      }}><Download size={18} aria-hidden="true" />개인 보관용 계획 파일 받기</button>
      {onImportPlan && <button type="button" onClick={onImportPlan}><FileUp size={18} aria-hidden="true" />개인 계획 파일 불러오기</button>}
    </details>
  </section>
}
