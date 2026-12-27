import { Check, ChevronRight, UsersRound } from "lucide-react"
import { useId, type CSSProperties, type ReactNode } from "react"
import { AppHeading } from "../../components/AppHeading"
import { WorkoutProfile, WorkoutSign } from "../../components/WorkoutPicture"
import { CalendarRoleIcon } from "../../components/CalendarTrainingMark"
import { CALENDAR_TRAINING_LABELS, TEAM_TRAINING_LABEL, type CalendarTrainingTone } from "../../domain/calendar-training-presentation"
import { EXAMPLE_CYCLE, EXAMPLE_EASY, EXAMPLE_WORKOUT } from "../../domain/example-cycle"
import type { HomeCycleDay, HomeWeek } from "../../domain/home-board"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import type { WorkoutShape } from "../../domain/workout-shape"

type Bar = { readonly level: string; readonly height?: number; readonly done?: boolean; readonly shape?: WorkoutShape | null }
type Column = { readonly id: string; readonly label: string; readonly weekday?: string; readonly rest?: boolean; readonly teamTraining?: boolean; readonly bars: readonly Bar[]; readonly current?: boolean; readonly done?: boolean }

/** One picture with one sentence for a screen reader; nothing in it is pressable. */
function Bars({ label, columns }: { readonly label: string; readonly columns: readonly Column[] }) {
  const showAllWeekdays = columns.some(column => column.teamTraining)
  return <div className="home-bars" role="img" aria-label={label}>
    {columns.map(column => <span key={column.id} className="home-bars__day" data-current={column.current || undefined}>
      <span className="home-bars__area">
        {column.teamTraining ? <UsersRound className="calendar-role-icon" size={16} aria-hidden="true" /> : column.rest && <CalendarRoleIcon tone="off" />}
        {column.bars.map((bar, index) => bar.shape ? <WorkoutSign key={index} shape={bar.shape} /> : <i key={index} data-level={bar.level} data-done={bar.done || undefined}
        style={bar.height === undefined ? undefined : { "--bar": `${bar.height}%` } as CSSProperties} />)}</span>
      {column.weekday && <span className="home-bars__weekday">{column.current && !showAllWeekdays ? "오늘" : column.weekday}</span>}
      <span className="home-bars__label">{column.label}</span>
      {showAllWeekdays && column.current && <small>오늘</small>}
      {column.done && <Check size={14} strokeWidth={3} aria-hidden="true" />}
    </span>)}
  </div>
}

const dateLabel = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`
const weekday = (date: string) => "일월화수목금토"[new Date(`${date}T00:00:00Z`).getUTCDay()]!

export function CycleBars({ days, today, recorded }: {
  readonly days: readonly HomeCycleDay[]; readonly today: string; readonly recorded: (key: string) => boolean
}) {
  return <Bars label={`훈련 주기 ${days.length}일. ${days.map(day => [dateLabel(day.date), `${weekday(day.date)}요일`, day.date === today && "오늘",
    day.teamTraining ? TEAM_TRAINING_LABEL : day.work.map(work => CALENDAR_TRAINING_LABELS[work.tone] + (recorded(work.key) ? " 기록함" : "")).join(" ") || "휴식"].filter(Boolean).join(" ")).join(", ")}`}
    columns={days.map(day => ({ id: day.date, label: String(Number(day.date.slice(8))), current: day.date === today,
      weekday: weekday(day.date), teamTraining: day.teamTraining, rest: !day.teamTraining && day.work.length === 0,
      done: day.work.length > 0 && day.work.every(work => recorded(work.key)),
      bars: day.work.map(work => ({ level: work.tone, done: recorded(work.key), shape: work.shape })) }))} />
}

/** The dark area every home starts with: whose training this is, its one big value, and the days around it. */
export function HomeBoard({ onOpenPlan, children }: { readonly onOpenPlan?: (() => void) | undefined; readonly children?: ReactNode }) {
  const id = useId()
  return <section className="home-hub__training" aria-labelledby={id}>
    <AppHeading as="h2" variant="section" id={id}>
      {onOpenPlan ? <button className="home-hub__plan-entry" type="button" onClick={onOpenPlan}>훈련 계획<ChevronRight aria-hidden="true" size={16} /></button> : "훈련 계획"}
    </AppHeading>
    {children}
  </section>
}

export function ExampleBoard({ onOpenPlan }: { readonly onOpenPlan: () => void }) {
  return <HomeBoard onOpenPlan={onOpenPlan}>
    <p className="home-board__when">예시</p>
    <div className="home-board__body">
      <div><p className="home-board__name">{EXAMPLE_WORKOUT.name}</p><p className="home-board__amount">{EXAMPLE_WORKOUT.shape.amount}</p>
        <WorkoutProfile shape={EXAMPLE_WORKOUT.shape} /></div>
      <Bars label={`계획 예시 ${EXAMPLE_CYCLE.length}일. ${EXAMPLE_CYCLE.map((tone: CalendarTrainingTone, index) => `${index + 1}일 ${CALENDAR_TRAINING_LABELS[tone]}`).join(", ")}`}
        columns={EXAMPLE_CYCLE.map((tone, index) => ({ id: String(index), label: String(index + 1), current: index + 1 === EXAMPLE_WORKOUT.day, rest: tone === "off",
          bars: tone === "off" ? [] : [{ level: tone, shape: tone === "main" ? EXAMPLE_WORKOUT.shape : EXAMPLE_EASY }] }))} />
    </div>
  </HomeBoard>
}

export function WeekBoard({ week, today, onOpenPlan }: { readonly week: HomeWeek | null; readonly today: string; readonly onOpenPlan?: (() => void) | undefined }) {
  const longest = Math.max(1, ...(week?.days.map(day => day.km ?? 0) ?? []))
  return <HomeBoard onOpenPlan={onOpenPlan}>
    {week && <>
      <p className="home-board__when">이번 주</p>
      <div className="home-board__body">
        <div>
          <p className="home-board__amount" data-long={week.totalKm === null && week.sessions === 0 || undefined}>
            {week.totalKm !== null ? `${week.totalKm}km` : week.sessions > 0 ? `${week.sessions}회` : "기록 없음"}</p>
          {week.totalKm !== null && week.sessions > 0 && <ul className="home-board__facts"><li>훈련 {week.sessions}회</li>
            {week.leftOut > 0 && <li>거리 합계에서 {week.leftOut}회 제외</li>}</ul>}
        </div>
        <Bars label={`이번 주. ${week.days.map((day, index) => `${"월화수목금토일"[index]}요일 ${day.km !== null ? `${day.km}km` : day.performed ? "거리 없는 훈련" : "기록 없음"}`).join(", ")}`}
          columns={week.days.map((day, index) => ({ id: day.date, label: "월화수목금토일"[index]!, current: day.date === today,
            bars: day.km !== null && day.km > 0 ? [{ level: "km", height: Math.max(8, day.km / longest * 100) }] : day.performed ? [{ level: "unknown" }] : [] }))} />
      </div>
    </>}
  </HomeBoard>
}

type EventDistance = InstantPlanEntry["eventDistanceM"]
const EVENTS: readonly (readonly [EventDistance, string])[] = [[5000, "5km"], [10000, "10km"], [21097, "하프"], [42195, "마라톤"], [800, "800m"], [1500, "1500m"], [3000, "3000m"]]

export function EventChoices({ onChoose }: { readonly onChoose: (event: EventDistance) => void }) {
  const id = useId()
  return <div className="home-events">
    <h2 id={id}>어떤 종목을 준비하세요?</h2>
    <div className="home-events__choices app-choice-group" role="group" aria-labelledby={id}>
      {EVENTS.map(([event, label]) => <button key={event} type="button" onClick={() => onChoose(event)}>{label}</button>)}
    </div>
  </div>
}
