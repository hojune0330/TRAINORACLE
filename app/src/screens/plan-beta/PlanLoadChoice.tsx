import { useId, useRef, useState } from "react"
import { todayISO } from "../../domain/journal-store"
import type { LongRunOption } from "../../domain/catalog-condition-review"
import type { LongRunOutcome } from "../../domain/long-run-evidence"
import { isoShift } from "../../domain/dates"
import { carriesThreeHardDays, recentTrainingCurrent, type RecentTraining } from "../../domain/recent-training"
import type { ThirdMainDecision } from "../../domain/third-main"
import { notationTime } from "../../domain/workout-notation"
import "./plan-load-choice.css"

export type MainCountChoice = {
  readonly count: number
  readonly decision?: ThirdMainDecision | undefined
  readonly answers?: RecentTraining | undefined
  readonly onChange: (next: { readonly thirdMainDay: boolean; readonly recentTraining?: RecentTraining }) => void
}
export type LongRunChoice = {
  /** The day that already holds one. */
  readonly day?: number | undefined
  /** How long that one is. */
  readonly seconds?: number | undefined
  /** One entry for each day and length that fits. */
  readonly options: readonly LongRunOption[]
  /** The longest recorded run of the last 30 days. */
  readonly recent?: { readonly km: number; readonly minutes: number } | undefined
  readonly limitKm?: number | undefined
  readonly lastOutcome?: LongRunOutcome | undefined
  readonly onAdd: (option: LongRunOption) => void
  readonly onRemove?: (() => void) | undefined
}

const HOLD_NOTE: Partial<Record<LongRunOutcome, string>> = {
  ABOVE_TARGET: "지난 롱런이 목표보다 힘들었어요. 이번엔 더 긴 시간을 제안하지 않아요.",
  CHANGED: "지난 롱런을 계획대로 마쳤는지 확인되지 않아 시간을 늘리지 않아요.",
  DISTANCE_FIRST: "지난번엔 시간보다 거리를 먼저 채웠어요. 이번엔 시간을 늘리지 않아요.",
  OVER_LIMIT: "지난 롱런은 계획보다 길었어요. 이번엔 시간과 거리 중 하나를 먼저 채우면 마쳐요.",
  UNCONFIRMED: "최근 운동 결과를 확인하지 못해 더 긴 시간은 제안하지 않아요.",
  PAIN: "통증 기록이 있어요. 먼저 몸 상태를 확인해 주세요.",
}

const QUESTIONS = [
  { key: "weeklyKm", label: "일주일에 몇 km", options: [[0, "40 미만"], [40, "40~59"], [60, "60~79"], [80, "80 이상"]] },
  { key: "hardDays", label: "10일에 강하게 몇 번", options: [[1, "1번까지"], [2, "2번"], [3, "3번 이상"]] },
  { key: "months", label: "이어 온 기간", options: [[0, "석 달 미만"], [3, "석 달 이상"], [6, "반년 이상"]] },
] as const
type Answers = Partial<Record<typeof QUESTIONS[number]["key"], number>>

const NOTES: Partial<Record<ThirdMainDecision, string>> = {
  ASK_AGAIN: "시작일 기준으로 최근 훈련을 확인하기 어려워요. 이번엔 2번으로 잡았어요.",
  LIGHTER: "두 번 이어 3번씩 했어요. 이번엔 2번으로 쉬어 가요.",
  LAST_PLAN_HARD: "지난 훈련이 힘들었어요. 이번엔 2번으로 해요.",
  MAIN_NOT_FINISHED: "지난 본운동을 다 마치지 못했어요. 이번엔 2번만 잡았어요.",
  EASY_TOO_HARD: "이지런도 여러 번 힘들었어요. 본운동은 2번으로 유지해요.",
  RETURN_REVIEW: "계획 사이에 공백이 있어요. 본운동은 2번으로 시작해요.",
  HISTORY_UNREADABLE: "지난 계획을 읽지 못했어요. 이번엔 2번으로 해요.",
  NO_ROOM: "이 날짜에는 2번까지 들어가요.",
}

const dayLabel = (startDate: string, day: number) => {
  const date = isoShift(startDate, day - 1)
  return `${Number(date.slice(8))}일 ${"일월화수목금토"[new Date(date + "T00:00:00Z").getUTCDay()]}`
}

/** How many hard days, and where the long run goes. Nothing is asked until it matters. */
export function PlanLoadChoice({ startDate, mains, longRun, disabled }: {
  readonly startDate: string
  readonly mains?: MainCountChoice | undefined
  readonly longRun?: LongRunChoice | undefined
  readonly disabled: boolean
}) {
  const id = useId(), section = useRef<HTMLElement>(null)
  // These questions close themselves. Keep the keyboard here instead of at the top of the page.
  const stay = () => section.current?.focus({ preventScroll: true })
  const [asking, setAsking] = useState(false)
  const [answers, setAnswers] = useState<Answers>({})
  const [refused, setRefused] = useState(false)
  const [picked, setPicked] = useState<LongRunOption | null>(null)
  const held = mains?.decision && mains.decision !== "THREE" && mains.decision !== "ASK_AGAIN" ? mains.decision : undefined
  const tooEarly = mains && mains.count < 3 && !held && !recentTrainingCurrent({ answeredOn: todayISO() }, startDate)
  const complete = QUESTIONS.every(({ key }) => answers[key] !== undefined)
  const openThree = () => {
    if (!mains || mains.count >= 3 || tooEarly) return
    if (carriesThreeHardDays(mains.answers) && recentTrainingCurrent(mains.answers, startDate)) {
      mains.onChange({ thirdMainDay: true, recentTraining: mains.answers! })
      return
    }
    setAnswers({}); setRefused(false); setAsking(true)
  }
  const submit = () => {
    if (!mains || !complete || tooEarly || held) return
    const recentTraining = { ...answers, answeredOn: todayISO() } as RecentTraining
    const ready = carriesThreeHardDays(recentTraining)
    stay(); setAsking(false); setRefused(!ready)
    mains.onChange({ thirdMainDay: ready, recentTraining })
  }
  const option = picked && longRun?.options.find(o => o.day === picked.day && o.slot === picked.slot && o.pairId === picked.pairId && o.seconds === picked.seconds)
  const dates = longRun?.day === undefined ? [...new Set(longRun?.options.map(o => o.day))].sort((a, b) => a - b) : []
  const lengths = (day: number) => (longRun?.options ?? []).filter(o => o.day === day).sort((a, b) => a.seconds - b.seconds)
  const recorded = (o: LongRunOption) => !!longRun?.recent && longRun.recent.minutes * 60 >= o.seconds
  // Start from the longest one already in the journal. A longer step is the runner's own tap.
  const pick = (day: number, seconds?: number) => {
    const all = lengths(day)
    setPicked(all.find(o => o.seconds === seconds) ?? all.filter(recorded).at(-1) ?? all[0] ?? null)
  }
  const choices = option ? lengths(option.day) : []
  const heldLengths = longRun?.day === undefined ? [] : lengths(longRun.day)
  return <section ref={section} tabIndex={-1} className="plan-load" aria-label="훈련량 고르기">
    {mains && <div className="plan-load__row">
      <h3 id={`${id}-mains`}>본운동</h3>
      <div className="app-choice-group" role="group" aria-labelledby={`${id}-mains`}>
        <button type="button" className="app-choice-control" aria-pressed={mains.count < 3} disabled={disabled}
          onClick={() => {
            setAsking(false); setRefused(false)
            // A lighter plan still remembers the wish for three. Choosing two ends it.
            if (mains.count >= 3 || mains.decision) mains.onChange({ thirdMainDay: false, ...(mains.answers && { recentTraining: mains.answers }) })
          }}>2번</button>
        <button type="button" className="app-choice-control" aria-pressed={mains.count >= 3} aria-expanded={asking && !tooEarly || undefined}
          disabled={disabled || !!held || !!tooEarly} onClick={openThree}>3번</button>
      </div>
    </div>}
    {tooEarly ? <p role="status">시작일이 아직 멀어요. 본운동 3회는 시작일에 가까워지면 다시 골라 주세요.</p>
      : mains?.decision && NOTES[mains.decision] && <p role="status">{NOTES[mains.decision]}</p>}
    {!tooEarly && refused && <p role="status">아직은 2번이 알맞아요. 일주일 40km, 10일에 3번을 석 달 넘게 이어 오면 열려요.</p>}
    {!tooEarly && !held && asking && <fieldset className="plan-load__ask" disabled={disabled}>
      <legend>최근 석 달은 어땠나요?</legend>
      {QUESTIONS.map(({ key, label, options }) => <div key={key}>
        <h4 id={`${id}-${key}`}>{label}</h4>
        <div className="app-choice-group" role="group" aria-labelledby={`${id}-${key}`}>
          {options.map(([value, text]) => <button type="button" className="app-choice-control" key={value}
            aria-pressed={answers[key] === value} onClick={() => setAnswers(previous => ({ ...previous, [key]: value }))}>{text}</button>)}
        </div>
      </div>)}
      <button type="button" className="plan-load__confirm" disabled={!complete} onClick={submit}>확인</button>
    </fieldset>}
    {longRun && (dates.length > 0 || longRun.day !== undefined) && <div className="plan-load__row">
      <h3 id={`${id}-long`}>롱런</h3>
      <div className="app-choice-group" role="group" aria-labelledby={`${id}-long`}>
        <button type="button" className="app-choice-control" aria-pressed={longRun.day === undefined && !option}
          disabled={disabled || (longRun.day !== undefined && !longRun.onRemove)}
          onClick={() => { setPicked(null); if (longRun.day !== undefined) longRun.onRemove?.() }}>없음</button>
        {longRun.day !== undefined && <button type="button" className="app-choice-control" aria-pressed="true"
          disabled={disabled}>{dayLabel(startDate, longRun.day)}</button>}
        {dates.map(item => <button type="button" className="app-choice-control" key={item} disabled={disabled}
          aria-pressed={option?.day === item} onClick={() => pick(item)}>{dayLabel(startDate, item)}</button>)}
      </div>
    </div>}
    {!option && heldLengths.length > 1 && <button type="button" className="plan-text-action" disabled={disabled}
      onClick={() => pick(longRun!.day!, longRun!.seconds)}>롱런 시간 바꾸기</button>}
    {option && <div className="plan-load__ask" role="group" aria-label="롱런 확인">
      {choices.length > 1 && <div className="app-choice-group" role="group" aria-label="롱런 시간">
        {choices.map(item => <button type="button" className="app-choice-control" key={item.seconds} disabled={disabled}
          aria-pressed={item.seconds === option.seconds} onClick={() => setPicked(item)}>{notationTime(item.seconds, "PLAIN")}</button>)}
      </div>}
      {longRun?.lastOutcome && HOLD_NOTE[longRun.lastOutcome] ? <p role="status">{HOLD_NOTE[longRun.lastOutcome]}</p>
        : longRun?.recent && <p>최근 한 달 가장 긴 달리기는 {longRun.recent.km}km, {Math.round(longRun.recent.minutes)}분이에요.</p>}
      <p>{recorded(option) ? `${notationTime(option.seconds, "PLAIN")} 동안 쉬지 않고 달려요.`
        : choices.some(recorded) ? `${notationTime(option.seconds, "PLAIN")}은 최근보다 조금 더 길어요. 편하게 달릴 수 있을 때만 골라요.`
          : `${notationTime(option.seconds, "PLAIN")} 동안 쉬지 않고 달려요. 최근에도 이만큼 달려 봤나요?`}</p>
      {longRun?.limitKm && choices.some(recorded) && <p>빨리 가게 되더라도 {longRun.limitKm}km까지만 달려요.</p>}
      <button type="button" className="plan-load__confirm" disabled={disabled}
        onClick={() => { stay(); setPicked(null); longRun?.onAdd(option) }}>네, 넣을게요</button>
      <button type="button" className="plan-text-action" onClick={() => { stay(); setPicked(null) }}>아직이에요</button>
    </div>}
  </section>
}
