import React from "react"
import { AppHeading } from "../../components/AppHeading"
import { ChoiceButtons } from "../../components/ChoiceButtons"
import { isoShift, isoToDate, isValidIsoDate } from "../../domain/dates"
import { notationTime } from "../../domain/workout-notation"
import { scheduleIntakeProblem, type PersonalSchedule, type ScheduleProblem } from "../../domain/plan-schedule"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import "./ActivePlanSessionEditor.css"

type Frame = PlanBetaIntake["requestedFrameLength"]
type Day = PersonalSchedule["days"][number]
type Slot = Day["slot"] | "BOTH" | ""
type Row = { date: string; slot: Slot; minutes: string; am: string; pm: string }
const SLOTS = [["AM", "오전"], ["PM", "오후"], ["ANY", "한 번, 시간 자유"], ["BOTH", "오전과 오후 두 번"]] as const
const FRAMES = [["7", "7일"], ["9", "9일"], ["9.5", "9.5일"], ["10", "10일"]] as const
type Props = {
  initial?: PersonalSchedule
  initialProblem?: ScheduleProblem | undefined
  startDate: string
  minStartDate: string
  frameLength: Frame
  doubleAllowed: boolean
  disabled?: boolean
  onApply: (schedule: PersonalSchedule, frame: Frame, twice: boolean) => void
  onCancel: () => void
}

function dateLabel(date: string) {
  const local = isoToDate(date)
  return `${local.getMonth() + 1}월 ${local.getDate()}일 ${"일월화수목금토"[local.getDay()]}요일`
}

const shortDate = (date: string) => `${date.slice(5).replace("-", "/")} ${dateLabel(date).slice(-3, -2)}`

function validLimit(value: string) {
  return value === "" || (/^[1-9][0-9]*$/u.test(value) && Number(value) <= 1440)
}

// Keep both original limits in the draft while trying a single time slot.
function visibleRow(row: Row): Row {
  if (row.slot === "BOTH" || (!row.am && !row.pm)) return row
  const limits = [row.minutes, row.slot !== "PM" && row.am, row.slot !== "AM" && row.pm]
    .filter((value): value is string => !!value)
  const minutes = limits.find(value => !validLimit(value)) ?? (limits.length ? String(Math.min(...limits.map(Number))) : "")
  return { ...row, minutes, am: "", pm: "" }
}

function toDay(row: Row): Day {
  const { date, slot, minutes, am, pm } = row
  return {
    date, slot: slot === "AM" || slot === "PM" ? slot : "ANY",
    ...(minutes && { maxMinutes: Number(minutes) }),
    ...(slot === "BOTH" && am && { amMaxMinutes: Number(am) }),
    ...(slot === "BOTH" && pm && { pmMaxMinutes: Number(pm) }),
  }
}

export function PersonalScheduleEditor({ initial, initialProblem, startDate, minStartDate, frameLength, doubleAllowed, disabled, onApply, onCancel }: Props) {
  const [start, setStart] = React.useState(startDate)
  // A new start changes the visible window, never the dates already chosen.
  React.useEffect(() => setStart(startDate), [startDate])
  const [frame, setFrame] = React.useState(frameLength)
  const conflict = initialProblem?.kind === "TIME" && initial?.startDate === startDate
    ? isoShift(startDate, initialProblem.day - 1) : ""
  const [expanded, setExpanded] = React.useState(!!conflict)
  const [editingDate, setEditingDate] = React.useState(conflict)
  const conflictField = React.useRef<HTMLInputElement>(null)
  const [other, setOther] = React.useState(() => initial?.otherTrainingDates ?? [])
  const [otherOpen, setOtherOpen] = React.useState(other.length > 0)
  const [rows, setRows] = React.useState<Row[]>(() => initial?.days.map(day => ({
    date: day.date, slot: day.slot !== "ANY" ? day.slot
      : day.date === isoShift(initial.startDate, 9) ? "AM" : doubleAllowed ? "BOTH" : "ANY",
    minutes: String(day.maxMinutes ?? ""), am: String(day.amMaxMinutes ?? ""), pm: String(day.pmMaxMinutes ?? ""),
  })) ?? [])
  const length = Math.ceil(frame)
  const dates = isValidIsoDate(start) && start >= minStartDate
    ? Array.from({ length }, (_, i) => isoShift(start, i)) : []
  const lastMorning = dates[9]
  const selected = dates.flatMap(date => rows.filter(row => row.date === date)).map(visibleRow)
  const outside = rows.filter(row => !dates.includes(row.date))
  const outsideOther = other.find(date => !dates.includes(date))
  const otherChoices = dates.filter(date => !other.includes(date) && !selected.some(row => row.date === date))
  const canAddOther = otherChoices.length > 0 && dates.length - other.length > 3
  const count = selected.length
  const editing = selected.find(row => row.date === editingDate) ?? selected[0]
  // Do not quote the old plan once the runner has changed its calendar.
  const sameDates = conflict && initial && frame === frameLength && start === startDate &&
    count === initial.days.length && !outside.length && selected.every((row, index) => {
      const day = initial.days[index]
      return !!day && day.date === row.date && toDay(row).slot === day.slot
    }) && other.join() === (initial.otherTrainingDates ?? []).join()
  const limits = sameDates && initialProblem?.kind === "TIME"
    ? initialProblem.timeConflicts ?? [initialProblem] : []
  const conflictsAt = (date: string) => limits.filter(item => isoShift(startDate, item.day - 1) === date)
  const activeLimit = editing?.date === conflict && sameDates ? initialProblem : editing && conflictsAt(editing.date)[0]
  React.useLayoutEffect(() => {
    const field = conflictField.current
    if (!field) return
    field.focus()
    field.select()
  }, [editingDate])
  const timeHint = (row: Row) => conflictsAt(row.date).flatMap(item => {
    if (!item.requiredSeconds) return []
    const slot = item.slot === "AM" ? "오전 " : item.slot === "PM" ? "오후 " : ""
    return [slot + notationTime(item.requiredSeconds, "PLAIN")]
  }).join(", ")
  const twice = selected.some(row => row.slot === "BOTH")
  const invalid = selected.find(row => !validLimit(row.minutes) || !validLimit(row.am) || !validLimit(row.pm))
  const invalidField = invalid && (!validLimit(invalid.minutes) ? "하루" : !validLimit(invalid.am) ? "오전" : "오후")
  const validCount = count === length || (count >= 3 && count <= 6)
  const missing = selected.find(row => !row.slot)
  const error = !dates.length || !dates.every(isValidIsoDate) ? "시작 날짜는 오늘이나 그 이후로 골라 주세요."
    : outsideOther ? `기간 밖에 외부 훈련일(${outsideOther})이 있어요. 기간을 바꾸거나 해당 날짜를 해제해 주세요.`
    : outside.length ? "기간 밖에 선택한 날이 있어요. 기간을 바꾸거나 선택을 해제해 주세요."
    : selected.some(row => other.includes(row.date)) ? "앱 훈련일과 외부 훈련일이 겹쳐요. 한쪽에서 날짜를 해제해 주세요."
    : invalid ? `${dateLabel(invalid.date)} ${invalidField} 한도는 1~1440분 사이의 정수로 입력하거나 비워 주세요.`
    : count === 2 && other.length ? "팀 훈련일은 비워 뒀어요. 운동할 날을 하루 더 골라 주세요."
    : !validCount && other.length ? "앱 훈련일은 외부 훈련일을 빼고 3~6일 골라 주세요."
    : !validCount && count > 0 ? "앱 훈련일은 3~6일 또는 매일로 골라 주세요."
    : selected.some(row => row.date === lastMorning && row.slot !== "AM") && selected.some(row => row.slot)
      ? "마지막 날은 날짜별 설정에서 오전을 골라 주세요."
    : twice && selected.some(row => row.slot === "ANY") ? "한 번만 뛰는 날은 오전이나 오후를 골라 주세요."
    : missing ? `${dateLabel(missing.date)} 시간대를 골라 주세요.`
    : ""
  const schedule = !error && validCount ? {
    startDate: start, days: selected.map(toDay), ...(other.length > 0 && { otherTrainingDates: other }),
  } : undefined
  const problem = schedule && scheduleIntakeProblem({
    personalSchedule: schedule, requestedFrameLength: frame,
    secondSessionMode: twice ? "RECOVERY_PM_ALLOWED" : "SINGLE_SESSION_ONLY",
  })
  const message = error || (problem ? "운동할 날짜와 시간대, 시간 한도를 다시 확인해 주세요." : "")

  function add(date: string): Row {
    return { date, slot: "", minutes: "", am: "", pm: "" }
  }

  function fields(day?: Row) {
    const group = day ? [day] : selected
    const prefix = day ? dateLabel(day.date) : "선택한 날에 함께 적용"
    const onlyMorning = group.every(row => row.date === lastMorning)
    const slots = onlyMorning ? group : group.filter(row => row.date !== lastMorning)
    const slot = slots.every(row => row.slot === slots[0]?.slot && (!onlyMorning || row.slot === "AM")) ? slots[0]?.slot : undefined
    const minutes = group.every(row => row.minutes === group[0]?.minutes) ? group[0]?.minutes : undefined
    function update(patch: Partial<Omit<Row, "date">>) {
      setRows(rows.map(row => {
        if (!group.some(item => item.date === row.date)) return row
        if (patch.slot && row.date === lastMorning && patch.slot !== "AM") return row
        if (patch.minutes !== undefined && row.slot !== "BOTH") {
          return { ...row, ...patch, am: row.slot === "PM" ? row.am : "", pm: row.slot === "AM" ? row.pm : "" }
        }
        return { ...row, ...patch }
      }))
    }
    function limit(key: "minutes" | "am" | "pm", label: string, value?: string) {
      return <label className="precision-intake__date-field">{label}
        <input aria-label={prefix + " " + label} inputMode="numeric" value={value ?? ""}
          ref={day && activeLimit && key === (activeLimit.slot?.toLowerCase() ?? "minutes") ? conflictField : undefined}
          placeholder={value === undefined ? "날짜별로 다름" : "선택 사항"}
          aria-invalid={!validLimit(value ?? "")} disabled={disabled} onChange={event => update({ [key]: event.target.value })} />
      </label>
    }
    return <div className="precision-intake__header" role="group" aria-label={prefix}>
      {!day && <strong>{prefix}</strong>}
      <ChoiceButtons title={slot === undefined && !onlyMorning ? "시간대, 지금은 날짜별로 달라요" : "시간대"} label={prefix + " 시간대"}
        options={onlyMorning ? SLOTS.slice(0, 1) : SLOTS} value={slot} disabled={disabled} onChoose={value => update({ slot: value })} />
      {limit("minutes", "하루 최대(분)", minutes)}
      {day?.slot === "BOTH" && <>
        {limit("am", "오전 최대(분)", day.am)}
        {limit("pm", "오후 최대(분)", day.pm)}
      </>}
    </div>
  }

  return <section className="precision-intake" aria-label="훈련 가능 일정">
    <AppHeading as="h1" variant="screen" id="plan-intake-title" tabIndex={-1}>언제 훈련할 수 있나요?</AppHeading>
    <label className="precision-intake__date-field">시작 날짜
      <input type="date" min={minStartDate} value={start} disabled={disabled} aria-invalid={!dates.length}
        onChange={event => setStart(event.target.value)} />
    </label>
    <ChoiceButtons even title="기간" options={FRAMES} value={String(frame)} disabled={disabled}
      onChoose={value => setFrame(Number(value) as Frame)} />
    <div className="precision-intake__question-nav">
      <span aria-live="polite">앱 훈련 {count}일</span>
      <button type="button" className="plan-text-action" disabled={disabled || !dates.length || count === length || other.length > 0}
        onClick={() => setRows([...rows, ...dates.filter(date => !selected.some(row => row.date === date)).map(add)])}>매일</button>
      <button type="button" className="plan-text-action" disabled={disabled || !count}
        onClick={() => setRows(outside)}>운동일 해제</button>
    </div>
    <div className="plan-choice-list--days app-choice-group" role="group" aria-label="운동할 날">
      {dates.map(date => {
        const selectedDay = selected.some(row => row.date === date)
        const reserved = other.includes(date)
        return <button key={date} type="button" className="plan-day-choice app-choice-control" disabled={disabled || reserved}
          aria-label={dateLabel(date) + (reserved ? " 외부 훈련" : "")} aria-pressed={selectedDay}
          onClick={() => setRows(selectedDay ? rows.filter(row => row.date !== date) : [...rows, add(date)])}>
          {reserved ? `${date.slice(5).replace("-", "/")} 외부` : shortDate(date)}
        </button>
      })}
    </div>
    <p className="precision-intake__required">앱 훈련은 3~6일{!other.length && " 또는 매일"}{lastMorning && " (마지막 날은 오전만 가능)"}</p>
    {outside.map(row => <button key={row.date} className="plan-text-action" type="button" disabled={disabled}
      onClick={() => setRows(rows.filter(item => item !== row))}>{row.date} 선택 해제</button>)}
    <details className="precision-intake__outside" open={otherOpen} onToggle={event => setOtherOpen(event.currentTarget.open)}>
      <summary>팀 훈련이 따로 있는 날{other.length > 0 && ` ${other.length}일`}</summary>
      <div className="plan-choice-list--days app-choice-group" role="group" aria-label="외부 훈련일 추가">
        {[...other.filter(date => !dates.includes(date)), ...dates].map(date => {
          const chosen = other.includes(date), free = canAddOther && otherChoices.includes(date)
          return <button key={date} type="button" className="plan-day-choice app-choice-control" data-value={date}
            disabled={disabled || (!chosen && !free)} aria-pressed={chosen}
            aria-label={date + (chosen ? " 외부 훈련 해제" : " 외부 훈련 추가")}
            onClick={() => setOther(chosen ? other.filter(item => item !== date) : [...other, date].sort())}>{shortDate(date)}</button>
        })}
      </div>
    </details>
    {count > 0 && <>
      {fields()}
      <button type="button" className="app-choice-control" aria-expanded={expanded} disabled={disabled}
        onClick={() => setExpanded(!expanded)}>날짜별 설정</button>
      {expanded && editing && <>
        <ChoiceButtons title="수정할 날짜" value={editing.date} disabled={disabled} onChoose={setEditingDate}
          options={selected.map(row => {
            const needed = limits.length > 1 && timeHint(row)
            return [row.date, shortDate(row.date) + (needed ? ", 최대 " + needed : row.slot ? "" : ", 시간대 고르기")] as const
          })} />
        {timeHint(editing) && <p className="precision-intake__required">원래 훈련은 최대 {timeHint(editing)} 걸려요.</p>}
        {fields(editing)}
      </>}
    </>}
    {message && <p role="alert" className="precision-intake__error">{message}</p>}
    {frame === 7 && count === 2 && other.length > 0 && <button type="button" className="plan-text-action"
      disabled={disabled} onClick={() => setFrame(9)}>9일 중에서 고르기</button>}
    <div className="precision-intake__footer">
      <button type="button" className="plan-text-action" disabled={disabled} onClick={onCancel}>취소</button>
      <button type="button" className="instant-plan__button" disabled={disabled || !schedule || !!problem}
        onClick={() => { if (schedule && !problem) onApply(schedule, frame, twice) }}>이 일정으로 정하기</button>
    </div>
  </section>
}
