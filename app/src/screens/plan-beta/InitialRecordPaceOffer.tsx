import React from "react"
import { ChevronDown } from "lucide-react"
import { sessionExecutionSteps } from "./labels"
import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { canonicalPaceDistance, raceAverageSeconds, roundedPaceSeconds } from "@impl/prescription/record-pace"
import { boardWords, WorkoutBoard } from "../../components/WorkoutPicture"
import { elapsedSinceAchieved } from "../../domain/athlete-record-display"
import { notationTime } from "../../domain/workout-notation"
import { pictureTotal, sessionPicture } from "../../domain/workout-shape"
import type { AthleteRecord } from "../../domain/athlete-records"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import { deriveRecordCurrentness } from "../../domain/pace-target-evidence"
import { canOfferRecordPace, prepareInitialRecordPaces } from "../../domain/initial-record-pace"
import { todayISO } from "../../domain/journal-store"
import { localAccountScopeIsCurrent, localAccountScopeSnapshot } from "../../domain/account/local-account-scope"
import { ACCOUNT_ATHLETE_RECORD_EVENT } from "../../domain/account/account-athlete-record-service"
import { readEligibleAccountPaceRecords } from "../../domain/account/eligible-account-pace-records"
import { onLocalJournalScopeChange } from "../../domain/account/local-journal-ownership"
import { derivePaceRecordOptions } from "../../domain/pace-record-options"

type QuickPace = {
  entry: InstantPlanEntry
  recordId: string | null
  browse: boolean
  reviewId: string | null
  onPreview: (id: string | null) => void
}

const time = (seconds: number) => notationTime(seconds, "PLAIN")
const slotLabel = (day: number, slot?: "AM" | "PM") =>
  day + "일 차" + (slot === "AM" ? " 오전" : slot === "PM" ? " 오후" : "")
const eventLabel = (distance: number) => canonicalPaceDistance(distance) === 21097.5 ? "하프"
  : distance === 42195 ? "마라톤" : `${distance / 1000}km`

function trainingTime(plan: PlanGenerationSuccess, day: number, slot: "AM" | "PM") {
  const session = plan.candidates[0].sessions.find(row => row.day === day && row.slot === slot)
  const picture = session && sessionPicture(session)
  return picture ? pictureTotal(picture) : "시간 확인 필요"
}

function raceTime(seconds: number) {
  if (seconds < 3600) return time(seconds)
  return `${Math.floor(seconds / 3600)}시간` + (seconds % 3600 ? " " + time(seconds % 3600) : "")
}

export function InitialRecordPaceOffer({ generated, records, disabled, onChange, intake, quick }: {
  generated: PlanGenerationSuccess; records: readonly AthleteRecord[]; disabled: boolean; onChange: (value: PlanGenerationSuccess) => void;
  intake?: PlanBetaIntake
  quick?: QuickPace | undefined
}) {
  const scope = React.useRef(localAccountScopeSnapshot()).current
  const [, refreshSource] = React.useReducer((revision: number) => revision + 1, 0)
  React.useEffect(() => {
    window.addEventListener(ACCOUNT_ATHLETE_RECORD_EVENT, refreshSource)
    const stop = onLocalJournalScopeChange(refreshSource)
    return () => { stop(); window.removeEventListener(ACCOUNT_ATHLETE_RECORD_EVENT, refreshSource) }
  }, [])
  const [choice, setChoice] = React.useState<string | undefined>()
  const available = readEligibleAccountPaceRecords(records)
  const event = canonicalPaceDistance(generated.candidates[0].eventDistanceM)
  const eligible = generated.candidates[0].sessions.filter(canOfferRecordPace)
  const racePace = [10000, 21097.5, 42195].includes(event) && eligible.some(s => s.plannedEnergyIntent === "MIXED_INTENT")
  const referenceEvent = racePace ? event : 5000
  const today = todayISO()
  const options = derivePaceRecordOptions(available, referenceEvent, today).options
  const [message, setMessage] = React.useState("")
  if (!localAccountScopeIsCurrent(scope)) return null
  if (!racePace && !eligible.some(s => ["LT_INTENT", "VO2_INTENT"].includes(s.plannedEnergyIntent))) return null
  // Only the result just entered can be the shortcut. In particular, a saved
  // faster PB or another goal must not stand in for this runner's answer.
  const reviewing = !!quick?.reviewId
  const compact = quick && !quick.browse && !reviewing
  const entry = quick?.entry
  const matches = entry && entry.kind !== "NO_RECORD" && canonicalPaceDistance(entry.eventDistanceM) === event
    ? options.filter(({ sourceSnapshot: r }) => r.performanceSeconds === entry.performanceSeconds &&
      (entry.kind === "GOAL_ONLY" ? r.purpose === "RACE_GOAL" :
        r.purpose !== "RACE_GOAL" && r.id === quick?.recordId && r.achievedOn === entry.achievedOn
          && deriveRecordCurrentness(r, new Date()) === "CURRENT")) : []
  const reference = matches.length === 1 ? matches[0]!.sourceSnapshot : undefined
  const prepare = (rows: readonly AthleteRecord[], date: string, id?: string) => intake?.personalSchedule
    ? prepareInitialRecordPaces(generated, rows, date, id, intake)
    : prepareInitialRecordPaces(generated, rows, date, id)
  if (compact && (!reference || !racePace)) return null
  // Opening the calendar is not consent to switch from a goal to a saved result.
  const needsChoice = quick?.browse && !reviewing && choice === undefined &&
    (entry?.kind === "GOAL_ONLY" || !reference)
  const selectedRecordId = choice ?? quick?.reviewId ?? reference?.id
  const offer = needsChoice ? null : prepare(available, today, selectedRecordId || undefined)
  if (compact && reference) {
    const pace = raceAverageSeconds(reference.performanceSeconds, event, 1000)
    if (!offer || !pace) return null
    return <button type="button" className="plan-text-action" disabled={disabled} onClick={() => {
      if (localAccountScopeIsCurrent(scope)) quick.onPreview(reference.id)
    }}>
      {reference.purpose === "RACE_GOAL" ? "목표" : "내 기록"} 페이스로 보기 (1km {time(roundedPaceSeconds(pace, 0))})
      <ChevronDown size={18} aria-hidden="true" />
    </button>
  }
  if (!reviewing && !offer && !options.length) return null
  // Same pace need not mean the same repetitions: a tighter day can use timed work.
  const workouts = new Map<string, { session: PlanSession; days: string[] }>()
  if (offer) for (const { day, slot } of offer.changed) {
    const session = offer.generated.candidates[0].sessions.find(s => s.day === day && s.slot === slot)
    if (!session) continue
    const { name, amount, facts } = boardWords(session)
    const description = [name, amount, ...facts].filter(Boolean).join(", ")
    const group = workouts.get(description) ?? { session, days: [] }
    group.days.push(slotLabel(day, slot))
    workouts.set(description, group)
  }
  const first = workouts.values().next().value
  const otherWorkouts = workouts.size > 1 ? [...workouts.entries()].slice(reviewing ? 1 : 0) : []
  const selected = options.find(o => o.recordId === selectedRecordId)?.sourceSnapshot
  const historical = selected && selected.purpose !== "RACE_GOAL" && deriveRecordCurrentness(selected, new Date()) !== "CURRENT"
  const timeFit = offer?.timeFits?.[0]
  const changes = new Map<string, string[]>()
  if (offer) for (const { day, slot } of offer.durationChanges) {
    const duration = trainingTime(generated, day, slot) + " → " + trainingTime(offer.generated, day, slot)
    const label = slotLabel(day, slot)
    changes.set(duration, [...changes.get(duration) ?? [], label])
  }
  return <section className="plan-load" data-pace-preview={reviewing || undefined} aria-label="최근 기록으로 페이스 추천">
    {reviewing && first && offer ? <WorkoutBoard session={first.session} heading={3}
      when={workouts.size > 1 ? first.days.join(", ") + ", 아직 적용 전"
        : `${offer.changed.length}개 훈련 미리보기, 아직 적용 전`} /> : <h3>내 기록으로 목표 페이스 정하기</h3>}
    {otherWorkouts.map(([description, group]) =>
      <p key={description}><strong>{group.days.join(", ")}</strong>: {description}</p>)}
    {offer ? offer.records.map(record => <p key={record.id}>
      {eventLabel(record.eventDistanceM)} {record.purpose === "RACE_GOAL" ? "목표기록" : "경기 기록"} {raceTime(record.performanceSeconds)}
      {record.purpose === "RACE_GOAL" ? " (실제 기록 아님)" : ` (${record.achievedOn ?? "날짜 미입력"})`}
    </p>) : !selectedRecordId || needsChoice ? <p>사용할 기록을 선택해 주세요.</p> : null}
    {first && (reviewing || workouts.size > 1 ? <p>힘들면 속도를 낮추거나 중단하세요.</p>
      : <p>{sessionExecutionSteps(first.session, true).find(step => step.role === "MAIN")?.detail}</p>)}
    {!reviewing && offer && <p>{offer.changed.length}개 훈련 변경 미리보기, 아직 적용 전</p>}
    {timeFit && <p>{slotLabel(timeFit.day, timeFit.slot)}에는 {time(timeFit.limitSeconds)}까지 가능해요.
      {" "}총 {time(Math.ceil(timeFit.requiredSeconds))} 걸리는 훈련은 뺐어요.</p>}
    {changes.size ? <div className="plan-load__duration" aria-label="총 훈련시간 변경 미리보기">
      {offer?.longerDuration && <p>준비와 회복을 포함해 시간이 늘어나요.</p>}
      {[...changes].map(([duration, days]) => <p key={duration}>{days.join(", ")}: <strong>{duration}</strong></p>)}
    </div> : null}
    {(!reviewing || options.length > 1) && options.length > 0 && <details className="instant-plan__disclosure">
      <summary>기준 바꾸기</summary>
      <label>기준 기록<select value={needsChoice ? "PICK" : selectedRecordId ?? ""} disabled={disabled}
        onChange={event => { setChoice(event.target.value); setMessage("") }}>
        {needsChoice && <option value="PICK" disabled>직접 선택</option>}
        <option value="">최근 실제 경기 우선</option>
        {options.map(({ sourceSnapshot: record }) => <option key={record.id} value={record.id}>
          {raceTime(record.performanceSeconds)}, {record.purpose === "RACE_GOAL" ? "목표"
            : record.achievedOn ? `${record.achievedOn} (${elapsedSinceAchieved(record, new Date())?.label})` : "날짜 미입력"}
        </option>)}
      </select></label>
    </details>}
    {!offer && !needsChoice && (selectedRecordId || reviewing) && <p role="status">{historical
      ? "기록이 오래됐거나 날짜가 없어 이번 훈련에는 적용하지 않아요."
      : "이 기록은 지금 훈련에 적용할 수 없어요. 원래 훈련은 그대로예요."}</p>}
    <button type="button" className="instant-plan__button" disabled={disabled || !offer} onClick={() => {
      if (!localAccountScopeIsCurrent(scope)) { setMessage("계정이 바뀌었어요. 계획을 다시 열어 주세요."); return }
      const fresh = prepare(readEligibleAccountPaceRecords(), todayISO(), selectedRecordId || undefined)
      if (!fresh || !offer || fresh.generated.pairId !== offer.generated.pairId || JSON.stringify(fresh.records) !== JSON.stringify(offer.records)) {
        setMessage("경기 기록이 바뀌었어요. 최신 기록을 다시 확인해 주세요."); return
      }
      onChange(fresh.generated)
    }}>이 페이스로 계획안에 적용</button>
    {reviewing && <button className="instant-plan__secondary" type="button" disabled={disabled}
      onClick={() => quick?.onPreview(null)}>원래 훈련 유지</button>}
    {message && <p role="status">{message}</p>}
  </section>
}
