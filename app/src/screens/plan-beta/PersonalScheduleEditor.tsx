import React from "react"
import { AppHeading } from "../../components/AppHeading"
import { isoShift, isoToDate, isValidIsoDate } from "../../domain/dates"
import { scheduleIntakeProblem, type PersonalSchedule } from "../../domain/plan-schedule"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import "./ActivePlanSessionEditor.css"

type Frame = PlanBetaIntake["requestedFrameLength"]
type Day = PersonalSchedule["days"][number]
type Slot = Day["slot"] | "BOTH" | ""
type Row = { date: string; slot: Slot; minutes: string; am: string; pm: string }
type Props = {
  initial?: PersonalSchedule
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

export function PersonalScheduleEditor({ initial, startDate, minStartDate, frameLength, doubleAllowed, disabled, onApply, onCancel }: Props) {
  const [start, setStart] = React.useState(startDate)
  // A new start changes the visible window, never the dates already chosen.
  React.useEffect(() => setStart(startDate), [startDate])
  const [frame, setFrame] = React.useState(frameLength)
  const [expanded, setExpanded] = React.useState(false)
  const [editingDate, setEditingDate] = React.useState("")
  const [other, setOther] = React.useState(() => initial?.otherTrainingDates ?? [])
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
          placeholder={value === undefined ? "날짜별로 다름" : "선택 사항"}
          aria-invalid={!validLimit(value ?? "")} disabled={disabled} onChange={event => update({ [key]: event.target.value })} />
      </label>
    }
    return <div className="precision-intake__header" role="group" aria-label={prefix}>
      {!day && <strong>{prefix}</strong>}
      <label className="active-plan-session-editor__field">시간대
        <select aria-label={prefix + " 시간대"} value={slot ?? ""} disabled={disabled}
          onChange={event => update({ slot: event.target.value as Slot })}>
          <option disabled value="">{slot === undefined && !onlyMorning ? "날짜별로 다름" : "시간대 선택"}</option>
          <option value="AM">오전</option>
          {!onlyMorning && <>
            <option value="PM">오후</option>
            <option value="ANY">한 번, 시간 자유</option>
            <option value="BOTH">오전과 오후 두 번</option>
          </>}
        </select>
      </label>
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
    <label className="active-plan-session-editor__field">기간
      <select value={frame} disabled={disabled} onChange={event => setFrame(Number(event.target.value) as Frame)}>
        {[7, 9, 9.5, 10].map(value => <option key={value} value={value}>{value}일</option>)}
      </select>
    </label>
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
          {date.slice(5).replace("-", "/")} {reserved ? "외부" : dateLabel(date).slice(-3, -2)}
        </button>
      })}
    </div>
    <p className="precision-intake__required">앱 훈련은 3~6일{!other.length && " 또는 매일"}{lastMorning && " (마지막 날은 오전만 가능)"}</p>
    {outside.map(row => <button key={row.date} className="plan-text-action" type="button" disabled={disabled}
      onClick={() => setRows(rows.filter(item => item !== row))}>{row.date} 선택 해제</button>)}
    <label className="active-plan-session-editor__field">팀 훈련 등 외부 훈련일
      <select aria-label="외부 훈련일 추가" value="" disabled={disabled || !canAddOther} onChange={event => {
        const date = event.target.value
        if (canAddOther && otherChoices.includes(date)) setOther([...other, date].sort())
      }}>
        <option value="" disabled>{canAddOther ? "날짜 추가 (선택 사항)"
          : !otherChoices.length ? "남은 날짜가 없어요" : "앱 훈련일이 3일 이상 필요해요"}</option>
        {dates.map(date => <option key={date} value={date} disabled={!otherChoices.includes(date)}>
          {dateLabel(date)}{other.includes(date) ? " (외부 훈련)" : !otherChoices.includes(date) ? " (앱 훈련)" : ""}
        </option>)}
      </select>
    </label>
    {other.length > 0 && <div className="precision-intake__support" role="group" aria-label="외부 훈련일">
      {other.map(date => <button key={date} type="button" className="plan-text-action" disabled={disabled}
        aria-label={date + " 외부 훈련 해제"} onClick={() => setOther(other.filter(item => item !== date))}>
        {dates.includes(date) ? dateLabel(date) : date} 해제
      </button>)}
    </div>}
    {count > 0 && <>
      {fields()}
      <button type="button" className="app-choice-control" aria-expanded={expanded} disabled={disabled}
        onClick={() => setExpanded(!expanded)}>날짜별 설정</button>
      {expanded && editing && <>
        <label className="active-plan-session-editor__field">수정할 날짜
          <select value={editing.date} disabled={disabled} onChange={event => setEditingDate(event.target.value)}>
            {selected.map(row => <option key={row.date} value={row.date}>
              {dateLabel(row.date)}{!row.slot && " (시간대 미선택)"}
            </option>)}
          </select>
        </label>
        {fields(editing)}
      </>}
    </>}
    {message && <p role="alert" className="precision-intake__error">{message}</p>}
    {frame === 7 && count === 2 && other.length > 0 && <button type="button" className="plan-text-action"
      disabled={disabled} onClick={() => setFrame(9)}>9일 중에서 고르기</button>}
    <div className="precision-intake__footer">
      <button type="button" className="app-choice-control" disabled={disabled} onClick={onCancel}>취소</button>
      <button type="button" className="app-choice-control app-choice-control--primary" disabled={disabled || !schedule || !!problem}
        onClick={() => { if (schedule && !problem) onApply(schedule, frame, twice) }}>이 일정으로 정하기</button>
    </div>
  </section>
}
