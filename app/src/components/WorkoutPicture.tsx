import { useLayoutEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react"
import { ChevronRight, Moon, UsersRound } from "lucide-react"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone, TEAM_TRAINING_LABEL } from "../domain/calendar-training-presentation"
import { compactWorkoutName, sessionWorkoutName, sessionWorkoutNotation, type WorkoutDisplaySession } from "../domain/workout-notation"
import { workoutHeadline } from "../domain/workout-headline"
import type { CalculatedWorkout } from "@impl/prescription/all-workout-calculator"
import { catalogPicture, pictureTotal, sessionPicture, workoutDamaged, type SessionPicture, type ShapeBar, type WorkoutShape } from "../domain/workout-shape"
import { CalendarRoleIcon } from "./CalendarTrainingMark"
import { calendarReducedMotion } from "../hooks/useCalendarMotion"
import "./workout-picture.css"

type PictureSession = WorkoutDisplaySession & { readonly role: string }

const barStyle = (bar: ShapeBar, seconds = bar.seconds) => ({ "--time": seconds, "--effort": bar.effort }) as CSSProperties

/** The whole session in one picture: width is time, height is how hard it should feel. */
export function WorkoutProfile({ shape, label }: { readonly shape: WorkoutShape; readonly label?: string }) {
  if (shape.bars.length === 0) return null
  // One height per effort step on every board, and no empty space above an easy run.
  const top = Math.max(...shape.bars.map(bar => bar.effort))
  return <span className="workout-profile" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    style={{ "--top": top } as CSSProperties}>
    <span className="workout-profile__bars" data-dense={shape.bars.length > 24 || undefined}>
      {shape.bars.map((bar, index) => <i key={index} data-part={bar.part} data-walk={bar.walk} style={barStyle(bar)} />)}
    </span>
    {(shape.warmup || shape.cooldown) && <span className="workout-profile__ends">
      <span>{shape.warmup && "준비"}</span><span>{shape.cooldown && "정리"}</span></span>}
  </span>
}

/** Twenty bars in the width of a fingertip read as a bar code. A sign keeps the rhythm with fewer repeats
 *  in the same time; how many there really are is written next to it and drawn on the board. */
const SIGN_REPEATS = 5
function signBars(bars: readonly ShapeBar[]): readonly ShapeBar[] {
  const works = bars.flatMap((bar, index) => bar.part === "work" ? [index] : [])
  if (works.length <= SIGN_REPEATS + 1 || bars.some(bar => bar.part === "rise" || bar.part === "fall")) return bars
  const first = works[0]!, last = works.at(-1)!, step = works[1]! - first
  if (works.some((index, order) => index !== first + order * step)) return bars
  const kept = bars.slice(first, first + (SIGN_REPEATS - 1) * step + 1), seconds = (part: readonly ShapeBar[]) => part.reduce((sum, bar) => sum + bar.seconds, 0)
  const stretch = seconds(bars.slice(first, last + 1)) / seconds(kept)
  return [...bars.slice(0, first), ...kept.map(bar => ({ ...bar, seconds: bar.seconds * stretch })), ...bars.slice(last + 1)]
}

/** The same picture as a small sign beside a name or a date. The words next to it carry the meaning. */
export function WorkoutSign({ shape, share = 1 }: { readonly shape: WorkoutShape; readonly share?: number }) {
  const bars = signBars(shape.bars), main = bars.reduce((sum, bar) => sum + (bar.part === "ready" ? 0 : bar.seconds), 0)
  return <span className="workout-sign" aria-hidden="true" data-dense={bars.filter(bar => bar.part === "work").length > 6 || undefined} style={{ "--share": share } as CSSProperties}>
    {bars.map((bar, index) => <i key={index} data-part={bar.part} data-walk={bar.walk}
      // Getting ready may be longer than the work itself; in a sign it only frames the work.
      style={barStyle(bar, bar.part === "ready" && main > 0 ? Math.min(bar.seconds, main * .3) : bar.seconds)} />)}
  </span>
}

/** A planned session as a sign: its own shape, or the plain role icon when there is nothing verified to draw. */
export function SessionSign({ session, longest }: { readonly session: PictureSession; readonly longest?: number }) {
  const picture = session.role === "REST" ? null : sessionPicture(session)
  if (!picture) return <CalendarRoleIcon tone={plannedCalendarTone(session)} />
  // A long run should look longer than a short one, but a short one stays readable.
  return <WorkoutSign shape={picture.shape} share={longest ? Math.max(.5, picture.seconds.maximum / longest) : 1} />
}

/** The longest session of a schedule, so every sign on it uses one time scale. */
export function longestSession(sessions: readonly PictureSession[]): number {
  return Math.max(0, ...sessions.map(session => session.role === "REST" ? 0 : sessionPicture(session)?.seconds.maximum ?? 0))
}

/** What the board says in words. Without a picture the complete notation stays. */
export function boardWords(session: PictureSession) {
  const picture = sessionPicture(session), name = compactWorkoutName(sessionWorkoutName(session))
  if (!picture) return workoutDamaged(session) ? { name, amount: null, facts: ["훈련 내용 확인 필요"], shape: null, target: null }
    : { name, ...workoutHeadline(sessionWorkoutNotation(session, "PLAIN")), shape: null, target: null }
  return { name, shape: picture.shape, target: picture.target, ...pictureWords(picture) }
}

function pictureWords(picture: SessionPicture) {
  const { amount, breaks } = picture.shape, total = pictureTotal(picture)
  return { amount, facts: [...(picture.target ? [picture.target] : []), ...breaks, ...(!picture.effort || total === amount ? [] : [`총 ${total}`])] }
}

const pictureLabel = (name: string, shape: WorkoutShape, facts: readonly string[]) =>
  ["훈련 구성", shape.warmup && `준비 ${shape.warmup}`, `본운동 ${shape.amount ?? name}`,
    ...facts, shape.cooldown && `정리 ${shape.cooldown}`].filter(Boolean).join(", ")

type BoardFrame = {
  readonly when?: ReactNode; readonly heading?: 2 | 3 | 4
  /** The screen around it is already the dark board. */
  readonly bare?: boolean; readonly children?: ReactNode
  /** Where no effort ruler stands beside the board, it says how hard a session without a pace should feel. */
  readonly effort?: boolean
}

function Board({ name, amount, facts, shape, when, heading, bare, children }: BoardFrame & {
  readonly name: string; readonly amount: string | null; readonly facts: readonly string[]; readonly shape: WorkoutShape | null
}) {
  return <span className="workout-board" data-bare={bare || undefined}>
    {when && <span className="workout-board__when">{when}</span>}
    <span className="workout-board__title" role={heading && "heading"} aria-level={heading}>
      <span className="workout-board__name" data-lead={amount === null || undefined}>{name}</span>
      {amount !== null && <>{" "}<strong className="workout-board__amount" data-long={amount.length > 7 || undefined}>{amount}</strong></>}
    </span>
    {facts.length > 0 && <span className="workout-board__facts">{facts.map((fact, index) => <span key={index}>{fact}</span>)}</span>}
    {shape && <WorkoutProfile shape={shape} label={pictureLabel(name, shape, facts)} />}
    {children}
  </span>
}

/** The dark board: one value to remember and the session drawn below it. Only phrasing content, so a button may hold it. */
export function WorkoutBoard({ session, effort, ...frame }: BoardFrame & { readonly session: PictureSession }) {
  const words = boardWords(session), planned = session.prescription
  const rpe = effort && words.shape && !words.target && planned?.kind === "RPE_TIME_RANGE" && "rpe" in planned ? planned.rpe : null
  const feel = rpe && `힘든 정도 ${rpe.minimum === rpe.maximum ? rpe.maximum : `${rpe.minimum}~${rpe.maximum}`}`
  return <Board {...words} {...frame} facts={feel ? [...words.facts, feel] : words.facts} {...(session.role === "REST" && { name: CALENDAR_TRAINING_LABELS.off, facts: [] })} />
}

/** The same board for a workout that is still being chosen. Without every time there is no drawing, only the words. */
export function CatalogBoard({ workout, name, ...frame }: BoardFrame & { readonly workout: CalculatedWorkout; readonly name: string }) {
  const picture = catalogPicture(workout)
  if (!picture) return <Board name={compactWorkoutName(name)} amount={null} facts={[]} shape={null} {...frame} />
  return <Board name={compactWorkoutName(name)} {...(picture.timed ? { ...pictureWords(picture), shape: picture.shape }
    : { amount: picture.shape.amount, facts: picture.shape.breaks, shape: null })} {...frame} />
}

export function TeamDayBoard({ when, opens }: { when?: string; opens?: boolean }) {
  return <span className="workout-board" data-team="">
    {when && <span className="workout-board__when">{when}</span>}
    <span className="workout-board__title" role="heading" aria-level={3}>
      <UsersRound size={26} aria-hidden="true" />
      <span className="workout-board__name" data-lead="">{TEAM_TRAINING_LABEL}</span>
      {opens && <ChevronRight size={18} aria-hidden="true" />}
    </span>
  </span>
}

type RestDay = {
  /** Only when the day holds something else as well. */
  readonly slot?: string | undefined; readonly status?: string | undefined
  readonly next?: { readonly when: string; readonly session: PictureSession } | undefined
}

/** A rest day on the same spot as a workout, with the training that comes after it. */
export function RestBoard({ slot, status, next, opens }: RestDay & { readonly opens?: boolean }) {
  const words = next && boardWords(next.session)
  return <span className="workout-board" data-rest="">
    {(slot || status) && <span className="workout-board__when">{slot}{status && <strong>{status}</strong>}</span>}
    <span className="workout-board__title" role="heading" aria-level={3}><Moon size={26} aria-hidden="true" />
      <span className="workout-board__name" data-lead="">{CALENDAR_TRAINING_LABELS.off}</span>{opens && <ChevronRight size={18} aria-hidden="true" />}</span>
    {next && words && <span className="workout-board__next"><SessionSign session={next.session} />
      <span>다음 훈련 {next.when} <b>{[words.name, words.amount].filter(Boolean).join(" ")}</b></span></span>}
  </span>
}

export function RestBoardButton({ slot, status, next, ...button }: RestDay & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className" | "type">) {
  return <button {...button} type="button" className="plan-day-board"><RestBoard slot={slot} status={status} next={next} opens /></button>
}

/** Every day of a plan as small signs on one time scale. */
export function PlanStrip({ sessions, days, longest, selectedDay, onSelectDay }: {
  readonly sessions: readonly (PictureSession & { readonly day: number; readonly slot: string })[]
  readonly days: readonly { readonly day: number; readonly label: string; readonly name: string; readonly team?: true }[]
  /** Shared by plans that are being compared. */
  readonly longest: number
  readonly selectedDay?: number | undefined
  readonly onSelectDay?: ((day: number) => void) | undefined
}) {
  const rail = useRef<HTMLDivElement>(null)
  const selected = days.findIndex(d => d.day === selectedDay)
  useLayoutEffect(() => {
    const row = rail.current
    const item = row?.children[selected]
    if (!row || !item) return
    // Move only the date strip. scrollIntoView would also move the page.
    const center = (behavior: ScrollBehavior) => {
      if (row.scrollWidth <= row.clientWidth) return
      const bounds = row.getBoundingClientRect(), button = item.getBoundingClientRect()
      const delta = button.left + button.width / 2 - bounds.left - bounds.width / 2
      row.scrollTo?.({ left: row.scrollLeft + delta, behavior })
    }
    center(calendarReducedMotion() ? "auto" : "smooth")
    if (typeof ResizeObserver === "undefined") return
    let width = row.clientWidth, cellWidth = item.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === row.clientWidth && cellWidth === item.clientWidth) return
      width = row.clientWidth
      cellWidth = item.clientWidth
      center("auto")
    })
    observer.observe(row)
    // Browser text resizing can grow a date without changing the viewport.
    observer.observe(item)
    return () => observer.disconnect()
  }, [selected, days.length])

  const slots = days.map(({ day, name, label, team }) => {
    if (team) return { day, name: name + " " + TEAM_TRAINING_LABEL, rest: undefined,
      content: <><UsersRound size={18} aria-hidden="true" /><small>{label}</small></> }
    const work = sessions.filter(s => s.day === day && s.role !== "REST").sort((a, b) => a.slot.localeCompare(b.slot))
    const description = work.map(session => {
      const { name: workout, amount } = boardWords(session)
      const slot = work.length > 1 && (session.slot === "AM" ? "오전" : "오후")
      return [slot, workout, amount].filter(Boolean).join(" ")
    }).join(", ") || CALENDAR_TRAINING_LABELS.off
    return { day, name: `${name} ${description}`, rest: !work.length || undefined,
      content: <>{work.map(session => <SessionSign key={session.slot} session={session} longest={longest} />)}<small>{label}</small></> }
  })
  if (onSelectDay) return <div ref={rail} className="plan-strip plan-strip--choose" role="toolbar" aria-label="훈련 날짜 선택">
    {slots.map(({ day, name, rest, content }, index) => <button type="button" key={day} data-rest={rest}
      aria-pressed={selectedDay === day} aria-label={name} tabIndex={index === Math.max(0, selected) ? 0 : -1}
      onClick={() => onSelectDay(day)}
      onKeyDown={event => {
        const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1
          : event.key === "Home" ? 0 : event.key === "End" ? slots.length - 1 : undefined
        if (next === undefined) return
        event.preventDefault()
        if (slots[next]) {
          onSelectDay(slots[next].day)
          rail.current?.querySelectorAll("button")[next]?.focus({ preventScroll: true })
        }
      }}>{content}</button>)}
  </div>
  return <div className="plan-strip" data-row={days.length <= 10 || undefined} style={days.length <= 10 ? { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` } : undefined}
    role="img" aria-label={slots.map(s => s.name).join(". ")}>
    {slots.map(({ day, rest, content }) => <span key={day} data-rest={rest}>{content}</span>)}
  </div>
}

/** The board as one button that opens the full day. */
export function WorkoutBoardButton({ session, slot, status, ...button }: {
  readonly session: PictureSession; readonly slot: string; readonly status?: string | undefined
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className" | "type">) {
  return <button {...button} type="button" className="plan-day-board">
    <WorkoutBoard session={session} heading={3} when={<>{slot}{status && <strong>{status}</strong>}<ChevronRight size={18} aria-hidden="true" /></>} />
  </button>
}
