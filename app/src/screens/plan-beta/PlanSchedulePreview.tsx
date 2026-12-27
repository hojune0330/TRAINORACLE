import React, { Fragment, type ReactNode } from "react"
import { CalendarDays, Check, ChevronLeft, ChevronRight, CircleMinus, HeartPulse, Moon, SkipForward, PanelsTopLeft, UsersRound } from "lucide-react"
import { ViewSwitcher } from "../../components/ViewSwitcher"
import { CategoryCard } from "../../components/CategoryCard"
import type { PlanProgressState } from "@impl/plan-generator/types"
import type { PlanSession } from "@impl/plan-generator/types"
import { TermHelp } from "../../components/TermHelp"
import { isValidIsoDate, isoShift, isoToDate, monthDay } from "../../domain/dates"
import { calendarEntriesByDate, planCalendarDate } from "../../domain/calendar-context"
import { useCalendarPosition } from "../../hooks/useCalendarPosition"
import { usePlanScheduleView, type PlanScheduleView } from "../../hooks/usePlanScheduleView"
import { useLocalToday } from "../../hooks/useLocalToday"
import { calendarReducedMotion } from "../../hooks/useCalendarMotion"
import { formatPaceSeconds } from "@impl/prescription/record-pace"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { sessionPrimaryBasis } from "../../domain/prescription-basis"
import { calculatedWorkoutSequence } from "@impl/prescription/all-workout-calculator"
import { MonthCalendar } from "../../components/MonthCalendar"
import { CalendarRoleIcon, CalendarTrainingMark } from "../../components/CalendarTrainingMark"
import { RestBoard, RestBoardButton, SessionSign, TeamDayBoard, WorkoutBoard, WorkoutBoardButton, boardWords, longestSession } from "../../components/WorkoutPicture"
import { CALENDAR_TRAINING_LABELS, plannedCalendarTone, TEAM_TRAINING_LABEL } from "../../domain/calendar-training-presentation"
import type { PersonalSchedule } from "../../domain/plan-schedule"
import { planCourseDays } from "./PlanCourseMap"
import { sessionPicture } from "../../domain/workout-shape"
import { notationDistance, notationEffort, notationNumber, notationTime, sequencePhaseNotation } from "../../domain/workout-notation"
import {
  prescriptionLabel,
  sessionExecution,
  sessionExecutionSteps,
  sessionLabel,
  sessionSlotLabel,
  PROGRESS_LABELS,
  formatTrainingSeconds,
} from "./labels"
import { DetailedPrescriptionView } from "./DetailedPrescriptionView"
import { PlanFlowCodeHelp } from "./PlanFlowCodeHelp"
import { SessionExplanationEntry } from "./SessionExplanation"
import { WorkoutBrief } from "./WorkoutBrief"
import { WorkoutMemoTool } from "../../components/WorkoutMemoTool"
import { TrainingInstructionCards } from "../../components/TrainingInstructionCards"
import type { SessionExplanationContext } from "../../domain/session-explanation"
import type { SessionExplanationEvidence } from "../../domain/session-explanation-evidence"
import { PlanDayReader } from "./PlanDayReader"
import type { JournalEntry } from "../../domain/journal-schema"
import { CalendarJournalBadge, CalendarJournalDetails, calendarJournalDescription } from "../../components/CalendarJournalDetails"

const WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"] as const
type FrameLengthDays = 7 | 9 | 9.5 | 10
type ScheduleDisplayMode = "stack" | "swipe"
type ScheduleView = PlanScheduleView
type SessionFlowKind = "main" | "base" | "recovery" | "off"

/** "rows": one short line per day that opens the day, for comparing plans. */
export type PlanSchedulePresentation = "standard" | "prescription-calendar" | "rows"

export type PlanReaderRequest = Pick<PlanSession, "day" | "slot"> & {
  readonly sequence: number
  readonly section?: "records"
  readonly returnFocusToCalendar?: boolean
  /** A notice may open another date without moving the underlying calendar. */
  readonly preserveSelection?: boolean
}
const PROGRESS_ICONS = { COMPLETED: Check, RESTED: CircleMinus, SKIPPED: SkipForward, PAIN_CHECKIN: HeartPulse } as const

export type PlanScheduleDay = {
  readonly date: string
  readonly day: number
  readonly team?: true
  readonly sessions: readonly PlanSession[]
}
type ScheduleDay = PlanScheduleDay

function DayRoles({ day, id, longest }: { day: ScheduleDay; id: string; longest: number }) {
  if (day.team) return <small className="plan-date-rail__roles" id={id}>
    <UsersRound size={16} aria-hidden="true" /><span className="sr-only">{TEAM_TRAINING_LABEL}</span>
  </small>
  if (!day.sessions.length) return <small id={id}>없음</small>
  return <small className="plan-date-rail__roles" id={id}>
    {day.sessions.map(session => {
      const tone = plannedCalendarTone(session)
      const label = CALENDAR_TRAINING_LABELS[tone]
      return <span key={session.slot} data-tone={tone}>
        <SessionSign session={session} longest={longest} />
        <span className="plan-date-rail__slot-label">
          {day.sessions.length > 1 && sessionSlotLabel(session.slot) + " "}{label}
        </span>
      </span>
    })}
  </small>
}

function prescriptionCalendarAmount(session: PlanSession): string {
  const prescription = session.prescription
  const range = (minimum: number, maximum: number) => minimum === maximum ? `${minimum}` : `${minimum}–${maximum}`
  if (prescription.kind === "REST") return "훈련 없음"
  if (prescription.kind === "RPE_TIME_RANGE") {
    if (prescription.catalogWorkout) {
      const calculation = resolveCatalogBinding(prescription.catalogWorkout)
      const total = calculation?.totals.seconds
      if (total === null || total === undefined) return "시간 확인 필요"
      const minimum = formatTrainingSeconds(total.minimum)
      const maximum = formatTrainingSeconds(total.maximum)
      return `전체 ${minimum}${total.minimum === total.maximum ? "" : ` ~ ${maximum}`}`
    }
    return `전체 ${range(prescription.durationMinutes.minimum, prescription.durationMinutes.maximum)}분 · 힘든 정도 ${range(prescription.rpe.minimum, prescription.rpe.maximum)}/10`
  }
  const repetition = `${prescription.repetitionsPerSet} × ${notationDistance(prescription.repetitionDistanceM)}`
  const work = prescription.setCount > 1 ? `${prescription.setCount}세트 · ${repetition}` : repetition
  const pace = `${notationDistance(prescription.repetitionDistanceM)}당 ${formatPaceSeconds(prescription.targetRepSeconds)}`
  return `${work} · ${pace}`
}

function prescriptionCalendarCellAmount(session: PlanSession): string {
  const prescription = session.prescription
  const range = (minimum: number, maximum: number) => minimum === maximum ? `${minimum}분` : `${minimum}분\n~${maximum}분`
  if (prescription.kind === "REST") return "훈련 없음"
  const amount = sessionPicture(session)?.shape.amount
  // A day on the narrowest phone is 43px wide: "200m씩" does not fit, "200m" over "×10" does.
  if (amount) return amount.replace(/^(\S+)씩 (\d+)회$/u, "$1\n×$2").replace("씩 ", "씩\n")
  if (prescription.kind === "RPE_TIME_RANGE") {
    if (!prescription.catalogWorkout) return range(prescription.durationMinutes.minimum, prescription.durationMinutes.maximum)
    const calculation = resolveCatalogBinding(prescription.catalogWorkout)
    const total = calculation?.totals.seconds
    if (total === null || total === undefined) return "시간 확인 필요"
    const minimum = formatTrainingSeconds(total.minimum)
    const maximum = formatTrainingSeconds(total.maximum)
    return total.minimum === total.maximum ? minimum : `${minimum} ~ ${maximum}`
  }
  const repetition = `${prescription.repetitionsPerSet}×${notationDistance(prescription.repetitionDistanceM)}`
  return prescription.setCount > 1 ? `${prescription.setCount}세트\n${repetition}` : repetition
}

function prescriptionCalendarSummary(session: PlanSession): string {
  const prescription = session.prescription
  if (prescription.kind !== "RPE_TIME_RANGE" || !prescription.catalogWorkout) return prescriptionLabel(session, true)
  const calculation = resolveCatalogBinding(prescription.catalogWorkout)
  const fallback = prescriptionLabel(session, true)
  if (!calculation) return "상세 구성 확인 필요"
  const main = calculatedWorkoutSequence(calculation)?.main
  if (!main || main.length !== 1) return fallback
  const node = main[0]!
  const segment = node.kind === "segment" ? node
    : node.repeatUnit === "REPETITION" && node.children.length === 1 ? node.children[0] : undefined
  // Shorten only a single work/repeat shape. Keep sets, compound work and terminal
  // recovery in the existing complete notation rather than dropping structure.
  if (!segment || segment.kind !== "segment" || segment.role !== "WORK"
    || node.label !== null || segment.label !== null || node.recoveryAfter.length
    || segment.target.kind !== "EFFORT_GUIDANCE"
    || node.kind === "group" && (segment.repeatCount !== 1 || segment.recoveryBetweenRepeats.length || segment.recoveryAfter.length)) return fallback
  const effort = notationEffort(segment.target.cue, "COACH")
  if (!effort.startsWith("RPE ")) return fallback
  const amount = segment.work.kind === "duration"
    ? segment.work.durationSeconds === null ? null : notationTime(segment.work.durationSeconds, "PLAIN")
    : segment.work.distanceM === null ? null : notationDistance(segment.work.distanceM)
  if (amount === null) return fallback
  const recoveries = node.recoveryBetweenRepeats.map(step => {
    if ("distanceM" in step || step.seconds === null || (step.mode !== "WALK" && step.mode !== "JOG")) return null
    return `${notationTime(step.seconds, "PLAIN")} ${step.mode === "WALK" ? "걷기" : "조깅"}`
  })
  if (recoveries.some(recovery => recovery === null)) return fallback
  return `${amount}${node.repeatCount > 1 ? ` × ${node.repeatCount}회` : ""} · ${effort}`
    + (node.repeatCount > 1 && recoveries.length ? ` · 사이 ${recoveries.join(" + ")}` : "")
}

type SessionFlowLabel = {
  readonly primary: "MAIN" | "BASE" | "REC" | "OFF"
  readonly secondary?: "LT" | "VO2" | "GLY" | "ATP" | "MIX"
  readonly kind: SessionFlowKind
  readonly accessible: string
  readonly short: string
}

export function PlanSchedulePreview({
  startDate,
  personalSchedule,
  frameLengthDays = 9.5,
  sessions,
  renderSessionFooter,
  renderSessionAction,
  renderAfterSchedule,
  showGuidance = true,
  showRpeGuide = true,
  timelineHeading,
  displayMode = "stack",
  presentation = "standard",
  embedded = false,
  programProjection,
  dayAnnotations,
  explanationContext,
  loadEvidence,
  focusSession,
  detailsExpanded = true,
  detailsId,
  readerNotice,
  journalEntries = [],
  journalEntriesComplete = true,
  readerRequest,
  sessionProgress,
  allowMemoExport = true,
  scheduleView: controlledScheduleView,
  onScheduleViewChange,
  selectedDate: controlledSelectedDate,
  onSelectedDateChange,
  renderSelectedDay,
}: {
  readonly startDate: string
  readonly personalSchedule?: PersonalSchedule | undefined
  readonly frameLengthDays?: FrameLengthDays
  readonly sessions: readonly PlanSession[]
  readonly renderSessionFooter?: (session: PlanSession) => ReactNode
  readonly renderSessionAction?: (session: PlanSession, leave?: (action: () => void) => void) => ReactNode
  readonly renderAfterSchedule?: ReactNode
  /** False when the surrounding screen shows PlanSessionGuidance itself. */
  readonly showGuidance?: boolean
  readonly showRpeGuide?: boolean
  readonly timelineHeading?: string
  readonly displayMode?: ScheduleDisplayMode
  readonly presentation?: PlanSchedulePresentation
  /** The parent already provides the plan title and date range. */
  readonly embedded?: boolean
  /** Read-only projection of three source frames; never a new 29-day engine frame. */
  readonly programProjection?: { readonly kind: "THREE_CYCLE_PROGRAM"; readonly calendarDayCount: 29 }
  readonly dayAnnotations?: Readonly<Record<string, string>>
  readonly explanationContext?: SessionExplanationContext
  readonly loadEvidence?: (session: PlanSession) => SessionExplanationEvidence | null
  readonly focusSession?: Pick<PlanSession, "day" | "slot">
  readonly detailsExpanded?: boolean
  readonly detailsId?: string
  readonly readerNotice?: ReactNode
  readonly journalEntries?: readonly JournalEntry[]
  readonly journalEntriesComplete?: boolean
  readonly readerRequest?: PlanReaderRequest
  readonly sessionProgress?: (session: PlanSession) => PlanProgressState | undefined
  readonly allowMemoExport?: boolean
  /** Replace the standard cards and modal with one inline detail for the selected date. */
  readonly renderSelectedDay?: (day: PlanScheduleDay) => ReactNode
} & ({ readonly scheduleView?: undefined; readonly onScheduleViewChange?: undefined }
  | { readonly scheduleView: ScheduleView; readonly onScheduleViewChange: (view: ScheduleView) => void })
  & ({ readonly selectedDate?: undefined; readonly onSelectedDateChange?: undefined }
  | { readonly selectedDate: string; readonly onSelectedDateChange: (date: string) => void })) {
  const validStartDate = isValidIsoDate(startDate)
  const dayCount = programProjection?.kind === "THREE_CYCLE_PROGRAM" ? 29 : Math.ceil(frameLengthDays)
  const scheduleTitle = programProjection ? "한 달 훈련표 · 9.5일 × 3" : `${frameLengthDays}일 훈련 일정`
  const days = React.useMemo(() => validStartDate
    ? planCourseDays(sessions, dayCount, startDate, personalSchedule).filter((day): day is ScheduleDay => day.date !== null)
    : [], [validStartDate, startDate, sessions, dayCount, personalSchedule])
  const longest = React.useMemo(() => longestSession(sessions), [sessions])
  const today = useLocalToday()
  const focusedDayIndex = focusSession === undefined
    ? -1
    : days.findIndex((day) => day.day === focusSession.day && day.sessions.some((session) => session.slot === focusSession.slot))
  const localCalendarId = React.useId()
  const calendarIdentity = `plan:${explanationContext?.kind ?? "SAVED"}:${explanationContext?.plan.candidateId ?? detailsId ?? localCalendarId}:${startDate}:${dayCount}`
  const nav = useCalendarPosition(calendarIdentity, days[focusedDayIndex]?.date ?? planCalendarDate(startDate, dayCount, today, explanationContext?.kind === "CANDIDATE"))
  const initialDayIndex = Math.max(0, days.findIndex(day => day.date === nav.date))
  const [uncontrolledDayIndex, setActiveDayIndex] = React.useState(initialDayIndex)
  const selectedDate = controlledSelectedDate ?? nav.date
  const selectedDayIndex = days.findIndex(day => day.date === selectedDate)
  const activeDayIndex = controlledSelectedDate !== undefined || renderSelectedDay !== undefined
    ? selectedDayIndex : uncontrolledDayIndex
  const setSelectedDate = React.useCallback((date: string) => {
    if (date === selectedDate || !isValidIsoDate(date)) return
    if (onSelectedDateChange) onSelectedDateChange(date)
    else nav.selectDate(date)
  }, [selectedDate, onSelectedDateChange, nav.selectDate])
  React.useEffect(() => {
    if (controlledSelectedDate !== undefined && controlledSelectedDate !== nav.date) nav.selectDate(controlledSelectedDate)
  }, [controlledSelectedDate, nav.date, nav.selectDate])
  const [calendarDetailsOpen, setCalendarDetailsOpen] = React.useState(false)
  const rememberedView = usePlanScheduleView(`${calendarIdentity}:${explanationContext?.generatedAt ?? ""}`, controlledScheduleView === undefined)
  const scheduleView = controlledScheduleView ?? rememberedView.view
  const setScheduleView = onScheduleViewChange ?? rememberedView.selectView
  const [reader, setReader] = React.useState<{ date: string; slot?: PlanSession["slot"]; section?: "records" } | null>(null)
  // Keep the original reader mounted after its last journal is deleted so its undo
  // action and nested Back entry survive until the athlete leaves this date.
  const [readerJournalDate, setReaderJournalDate] = React.useState<string | null>(null)
  const readerIndex = days.findIndex(day => day.date === reader?.date)
  const readerDay = days[readerIndex]
  const selectedInPlan = selectedDayIndex >= 0
  const prescriptionCalendar = presentation === "prescription-calendar"
  const showDetails = renderSelectedDay ? selectedInPlan : prescriptionCalendar
    ? scheduleView === "list" || ((detailsExpanded || calendarDetailsOpen) && selectedInPlan)
    : (detailsExpanded || calendarDetailsOpen) && selectedInPlan
  const visibleDays = prescriptionCalendar && scheduleView === "calendar"
    ? days.filter(day => day.date === selectedDate)
    : days
  const previewDisplayMode = prescriptionCalendar ? scheduleView === "list" ? "swipe" : "stack" : displayMode
  const dateRailRef = React.useRef<HTMLDivElement>(null)
  const scheduleId = React.useId()
  const scheduleRef = React.useRef<HTMLOListElement>(null)
  const pendingSlideIndex = React.useRef<number | null>(null)
  const calendarRef = React.useRef<HTMLElement>(null)
  const handledReaderRequest = React.useRef<number>()
  const readerRequestOrigin = React.useRef<HTMLElement | null>(null)
  const readerOpenedDate = React.useRef<string | null>(null)
  const readerOpenedFromCalendar = React.useRef(false)
  const readerPreservesSelection = React.useRef(false)
  const previousCalendarIdentity = React.useRef(calendarIdentity)

  const alignDateRail = React.useCallback((index: number, onlyIfHidden = false) => {
    const rail = dateRailRef.current
    const selected = rail?.querySelectorAll<HTMLElement>("button").item(index)
    if (!rail || !selected) return
    const bounds = rail.getBoundingClientRect()
    const item = selected.getBoundingClientRect()
    if (onlyIfHidden && item.left >= bounds.left && item.right <= bounds.right) return
    rail.scrollTo?.({
      left: rail.scrollLeft + item.left + item.width / 2 - bounds.left - bounds.width / 2,
      behavior: calendarReducedMotion() ? "auto" : "smooth",
    })
  }, [])
  React.useEffect(() => { alignDateRail(activeDayIndex) }, [activeDayIndex, scheduleView, alignDateRail])

  React.useEffect(() => {
    const list = scheduleRef.current
    if (!list || !showDetails || previewDisplayMode !== "swipe" || typeof ResizeObserver === "undefined") return
    let width = list.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === list.clientWidth) return
      width = list.clientWidth
      const first = list.children.item(0) as HTMLElement | null
      const selected = list.children.item(activeDayIndex) as HTMLElement | null
      if (first && selected) list.scrollLeft = selected.offsetLeft - first.offsetLeft
      const rail = dateRailRef.current
      const date = rail?.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (rail && date) {
        const bounds = rail.getBoundingClientRect()
        const item = date.getBoundingClientRect()
        rail.scrollLeft += item.left + item.width / 2 - bounds.left - bounds.width / 2
      }
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeDayIndex, previewDisplayMode, showDetails])

  React.useEffect(() => {
    if (previousCalendarIdentity.current === calendarIdentity) return
    previousCalendarIdentity.current = calendarIdentity
    const nextIndex = Math.max(0, days.findIndex((day) => day.date === nav.date))
    setActiveDayIndex(nextIndex)
    setCalendarDetailsOpen(false)
    setReader(null)
    setReaderJournalDate(null)
    readerRequestOrigin.current = null
    readerOpenedDate.current = null
    readerOpenedFromCalendar.current = false
    readerPreservesSelection.current = false
  }, [calendarIdentity])

  React.useEffect(() => {
    if (!readerRequest || handledReaderRequest.current === readerRequest.sequence) return
    const index = days.findIndex(day => day.day === readerRequest.day && day.sessions.some(session => session.slot === readerRequest.slot))
    const day = days[index]
    if (!day) return
    handledReaderRequest.current = readerRequest.sequence
    readerOpenedDate.current = day.date
    readerRequestOrigin.current = readerRequest.returnFocusToCalendar
      ? null : document.activeElement instanceof HTMLElement ? document.activeElement : null
    readerOpenedFromCalendar.current = readerRequest.returnFocusToCalendar === true
    readerPreservesSelection.current = readerRequest.preserveSelection === true
    if (!readerPreservesSelection.current) {
      setSelectedDate(day.date)
      setActiveDayIndex(index)
    }
    if (renderSelectedDay) return
    setReader({ date: day.date, slot: readerRequest.slot, section: readerRequest.section })
    setReaderJournalDate(journalEntries.some(entry => entry.date === day.date) ? day.date : null)
  }, [readerRequest, days, journalEntries])

  React.useEffect(() => {
    if (reader !== null && journalEntries.some(entry => entry.date === reader.date)) setReaderJournalDate(reader.date)
  }, [reader?.date, journalEntries])

  const moveToDay = React.useCallback((nextIndex: number) => {
    const boundedIndex = Math.min(Math.max(nextIndex, 0), days.length - 1)
    const date = days[boundedIndex]?.date
    if ((renderSelectedDay || controlledSelectedDate !== undefined) && date === selectedDate) return
    alignDateRail(boundedIndex, true)
    pendingSlideIndex.current = previewDisplayMode === "swipe" ? boundedIndex : null
    setActiveDayIndex(boundedIndex)
    if (date !== undefined) setSelectedDate(date)
    const list = scheduleRef.current
    const target = list?.children.item(boundedIndex) as HTMLElement | null
    if (list === null || target === null) return

    if (previewDisplayMode === "swipe" && typeof list.scrollTo === "function") {
      const reduceMotion = calendarReducedMotion()
      const first = list.children.item(0) as HTMLElement | null
      list.scrollTo({ left: target.offsetLeft - (first?.offsetLeft ?? 0), behavior: reduceMotion ? "auto" : "smooth" })
      return
    }
    const reduceMotion = calendarReducedMotion()
    target.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" })
  }, [days, previewDisplayMode, setSelectedDate, alignDateRail, renderSelectedDay, controlledSelectedDate, selectedDate])

  React.useLayoutEffect(() => {
    const list = scheduleRef.current
    if (!showDetails || list === null) return
    if (previewDisplayMode === "swipe") {
      const target = list.children.item(activeDayIndex) as HTMLElement | null
      const first = list.children.item(0) as HTMLElement | null
      if (target && first) list.scrollLeft = target.offsetLeft - first.offsetLeft
    }
    if ((previewDisplayMode === "swipe" || prescriptionCalendar) && focusedDayIndex >= 0) scheduleRef.current?.querySelector<HTMLElement>("[data-returned-session='true']")
      ?.scrollIntoView?.({ behavior: "auto", block: "center", inline: "nearest" })
  }, [showDetails, startDate, previewDisplayMode, prescriptionCalendar, focusedDayIndex, focusSession?.slot])

  React.useLayoutEffect(() => {
    if (controlledSelectedDate === undefined || previewDisplayMode !== "swipe" || !showDetails) return
    const list = scheduleRef.current
    const first = list?.children.item(0) as HTMLElement | null
    const selected = list?.children.item(selectedDayIndex) as HTMLElement | null
    if (list && first && selected) list.scrollLeft = selected.offsetLeft - first.offsetLeft
  }, [controlledSelectedDate, selectedDayIndex, previewDisplayMode, showDetails])

  const appliedFocus = React.useRef<string>()
  React.useEffect(() => {
    if (focusedDayIndex < 0) return
    const key = `${calendarIdentity}:${focusedDayIndex}:${focusSession?.slot}`
    if (appliedFocus.current === key) return
    appliedFocus.current = key
    setCalendarDetailsOpen(true)
    moveToDay(focusedDayIndex)
  }, [calendarIdentity, focusedDayIndex, focusSession?.slot, moveToDay])

  const syncActiveDay = React.useCallback(() => {
    if (previewDisplayMode !== "swipe") return
    const list = scheduleRef.current
    if (list === null) return
    const cards = Array.from(list.children) as HTMLElement[]
    const nearest = cards.reduce((bestIndex, card, index) => (
      Math.abs(card.offsetLeft - (cards[0]?.offsetLeft ?? 0) - list.scrollLeft)
        < Math.abs(cards[bestIndex]!.offsetLeft - (cards[0]?.offsetLeft ?? 0) - list.scrollLeft)
        ? index
        : bestIndex
    ), 0)
    const nearestCard = cards[nearest]
    if (nearestCard === undefined || Math.abs(nearestCard.offsetLeft - (cards[0]?.offsetLeft ?? 0) - list.scrollLeft) > 2) return
    // A smooth slide may pass another snapped date before reaching the latest tap.
    if (pendingSlideIndex.current !== null && nearest !== pendingSlideIndex.current) return
    pendingSlideIndex.current = null
    setActiveDayIndex(nearest)
    const date = days[nearest]?.date
    if (date !== undefined) setSelectedDate(date)
  }, [days, previewDisplayMode, setSelectedDate])

  const openDayReader = (index: number, slot?: PlanSession["slot"], origin: "calendar" | "other" | "preserve" = "other") => {
    const day = days[index]
    if (!day) return
    if (origin !== "preserve") {
      readerRequestOrigin.current = null
      readerOpenedDate.current = day.date
      readerOpenedFromCalendar.current = origin === "calendar"
      readerPreservesSelection.current = false
    }
    setSelectedDate(day.date)
    setActiveDayIndex(index)
    if (renderSelectedDay) return
    setReader({ date: day.date, slot })
    setReaderJournalDate(journalEntries.some(entry => entry.date === day.date) ? day.date : null)
  }

  const closeDayReader = () => {
    setReader(null)
    setReaderJournalDate(null)
    const list = scheduleRef.current
    const first = list?.children.item(0) as HTMLElement | null
    const target = list?.children.item(activeDayIndex) as HTMLElement | null
    if (previewDisplayMode === "swipe" && list && first && target) list.scrollLeft = target.offsetLeft - first.offsetLeft
  }

  const moveReader = (date: string) => {
    if (readerPreservesSelection.current) {
      setReader({ date })
      setReaderJournalDate(journalEntries.some(entry => entry.date === date) ? date : null)
      return
    }
    const index = days.findIndex(day => day.date === date)
    if (index >= 0) openDayReader(index, undefined, "preserve")
    else { setReader({ date }); setReaderJournalDate(journalEntries.some(entry => entry.date === date) ? date : null); setSelectedDate(date) }
  }

  if (!validStartDate) return null

  const embeddedDailyView = embedded && prescriptionCalendar && scheduleView === "list"
  const dateControls = <>
    {prescriptionCalendar && scheduleView === "list" && days.some(day => day.date === today) && <button
      type="button" className="plan-day-deck__today" onClick={() => moveToDay(days.findIndex(day => day.date === today))}>
      오늘
    </button>}
    {previewDisplayMode === "swipe" && <div className="plan-day-deck__controls">
      <button type="button" onClick={() => moveToDay(activeDayIndex - 1)} disabled={activeDayIndex <= 0} aria-label="이전 날짜">
        <ChevronLeft aria-hidden="true" size={19} />
      </button>
      <output aria-live="polite" aria-label="현재 날짜 위치">{activeDayIndex < 0 ? "—" : activeDayIndex + 1}/{dayCount}</output>
      <button type="button" onClick={() => moveToDay(activeDayIndex + 1)} disabled={activeDayIndex === dayCount - 1} aria-label="다음 날짜">
        <ChevronRight aria-hidden="true" size={19} />
      </button>
    </div>}
  </>

  const dayReader = !renderSelectedDay && reader !== null && <PlanDayReader date={reader.date} sessions={readerDay?.sessions ?? []}
        initialSlot={reader.slot} initialSection={reader.section} canPrevious canNext
        backLabel={prescriptionCalendar && scheduleView === "list" ? "하루씩으로 돌아가기" : undefined}
        returnFocusTo={readerRequestOrigin.current !== null || readerOpenedFromCalendar.current || reader.section === "records"
          || (prescriptionCalendar && previewDisplayMode === "swipe" && readerOpenedDate.current !== reader.date)
          ? date => (readerRequestOrigin.current?.isConnected && !readerRequestOrigin.current.closest("[inert], [hidden], [aria-hidden='true']") ? readerRequestOrigin.current : null)
            ?? (prescriptionCalendar && previewDisplayMode === "swipe"
              ? dateRailRef.current?.querySelector<HTMLElement>(`button[data-date="${date}"]`)
                ?? dateRailRef.current?.querySelector<HTMLElement>('button[aria-pressed="true"]') : null)
            ?? calendarRef.current?.querySelector<HTMLElement>(`button[data-date="${date}"]`)
            ?? calendarRef.current?.querySelector<HTMLElement>(".month-calendar__month") ?? null
          : undefined}
        onPrevious={() => moveReader(isoShift(reader.date, -1))}
        onNext={() => moveReader(isoShift(reader.date, 1))}
        onClose={closeDayReader} notice={readerNotice}>
        {leave => <>
        {readerDay?.sessions.map(session => <PlanSessionPreview key={`${reader.date}-${session.slot}`}
          date={reader.date} session={session} compact={false} expanded
          explanationContext={explanationContext} loadEvidence={loadEvidence}
          footer={renderSessionFooter?.(session)}
          action={renderSessionAction?.(session, leave)}
          restDay={session.role === "REST" && readerDay.sessions.length === 1}
          nextTraining={session.role === "REST" ? trainingAfter(days, session.day) : undefined}
          returnedFromJournal={focusSession?.day === session.day && focusSession.slot === session.slot}
          hideMemoDate={isValidIsoDate(reader.date)}
          allowMemoExport={allowMemoExport} />)}
        {readerDay?.team ? <TeamDayBoard /> : !readerDay?.sessions.length && <p>이 계획에는 이날 예정된 훈련이 없어요.</p>}
        {journalEntries.some(entry => entry.date === reader.date) || (journalEntriesComplete && readerJournalDate === reader.date)
          ? <CalendarJournalDetails date={reader.date} entries={journalEntries} />
          : <p className="plan-caption" role={journalEntriesComplete ? undefined : "status"}>{journalEntriesComplete ? "이 날짜에 남긴 일지가 없어요." : "일지를 모두 읽지 못해 기록 여부를 확인할 수 없어요."}</p>}
        </>}
      </PlanDayReader>

  if (presentation === "rows") return <>
    <section className="plan-day-rows" id={detailsId} aria-label={scheduleTitle}>
      <ol aria-label="날짜별 계획 미리보기">
        {days.map(({ date, team, sessions: daySessions }, index) => <li key={date}>
          {daySessions.length === 0 && <span className="plan-day-rows__row" data-rest={team ? undefined : "true"}>
            {team ? <UsersRound size={18} aria-hidden="true" /> : <CalendarRoleIcon tone="off" />}
           <span>{rowDate(date)}</span><strong>{team ? TEAM_TRAINING_LABEL : CALENDAR_TRAINING_LABELS.off}</strong>
          </span>}
          {daySessions.map(session => {
            const { name, amount } = session.role === "REST" ? { name: CALENDAR_TRAINING_LABELS.off, amount: null } : boardWords(session)
            return <React.Fragment key={session.slot}>
              <button type="button" className="plan-day-rows__row" data-rest={session.role === "REST" || undefined}
                data-flow-kind={sessionFlowLabel(session).kind}
                aria-label={`${calendarDateLabel(date)} ${sessionSlotLabel(session.slot)} 훈련 내용 보기`}
                aria-description={[name, amount].filter(Boolean).join(" ")} aria-haspopup="dialog"
                onClick={() => openDayReader(index, session.slot)}>
                <SessionSign session={session} longest={longest} />
                <span>{rowDate(date)}{daySessions.length > 1 && <small>{sessionSlotLabel(session.slot)}</small>}</span>
                <strong>{name}</strong>{amount && <em>{amount}</em>}
              </button>
              {renderSessionFooter?.(session)}
            </React.Fragment>
          })}
        </li>)}
      </ol>
    </section>
    {dayReader}
    {renderAfterSchedule}
  </>

  return (
    <>
      {showRpeGuide && showDetails && <PlanRpeGuide />}
      <PlanTrainingFlow
        showGuidance={showGuidance}
        calendarRef={calendarRef}
        month={nav.month} onMonthChange={nav.selectMonth}
        days={days}
        longest={longest}
        journalEntries={journalEntries}
        sessionProgress={sessionProgress}
        today={today}
        scheduleTitle={scheduleTitle}
        dayAnnotations={dayAnnotations}
        selectedDate={selectedDate}
        presentation={presentation}
        embedded={embedded}
        dateControls={embeddedDailyView ? dateControls : undefined}
        scheduleView={scheduleView}
        onScheduleViewChange={setScheduleView}
        onToday={date => {
          const index = days.findIndex(day => day.date === date)
          if (index >= 0) moveToDay(index)
          else setSelectedDate(date)
        }}
        onSelectDate={date => {
          if (renderSelectedDay) {
            const index = days.findIndex(day => day.date === date)
            if (index >= 0) moveToDay(index)
            else setSelectedDate(date)
            return
          }
          const index = days.findIndex(day => day.date === date)
          if (index < 0) {
            setSelectedDate(date)
            readerRequestOrigin.current = null
            readerOpenedDate.current = date
            readerOpenedFromCalendar.current = true
            readerPreservesSelection.current = false
            setReader({ date }); setReaderJournalDate(journalEntries.some(entry => entry.date === date) ? date : null); return
          }
          openDayReader(index, undefined, "calendar")
        }}
      />
      {!selectedInPlan && (renderSelectedDay || !prescriptionCalendar || scheduleView === "calendar") && <p className="month-calendar__empty" role="status">{calendarDateLabel(selectedDate)}에는 이 계획의 일정이 없어요.</p>}
      {!renderSelectedDay && !detailsExpanded && selectedInPlan && !(prescriptionCalendar && scheduleView === "list") && <button type="button" className="calendar-range-return"
        aria-expanded={calendarDetailsOpen} aria-controls={detailsId ?? `${scheduleId}-cards`}
        onClick={() => setCalendarDetailsOpen(open => !open)}>
        {prescriptionCalendar
          ? calendarDetailsOpen ? "이날 훈련 접기" : "이날 훈련 보기"
          : calendarDetailsOpen ? "날짜별 카드 접기" : "날짜별 카드 보기"}
      </button>}
      <section
        id={detailsId ?? `${scheduleId}-cards`}
        className="plan-day-deck"
        hidden={renderSelectedDay ? false : !showDetails}
        data-display-mode={previewDisplayMode}
        data-prescription-calendar-view={prescriptionCalendar ? scheduleView : undefined}
        aria-label={prescriptionCalendar
          ? scheduleView === "list" ? "날짜별 훈련 목록" : "선택한 날짜 훈련 카드"
          : "날짜별 훈련 카드"}
      >
        {!embeddedDailyView && (timelineHeading !== undefined || previewDisplayMode === "swipe") && (
          <header className="plan-day-deck__header">
            {timelineHeading !== undefined && <span><h2>{timelineHeading}</h2></span>}
            {dateControls}
          </header>
        )}
        {prescriptionCalendar && previewDisplayMode === "swipe" && <div
          ref={dateRailRef} className="plan-date-rail" role="group" aria-label="훈련 날짜 선택">
          {days.map((item, index) => {
            const { date } = item
            const roleId = `${scheduleId}-roles-${index}`
            return <button key={date} type="button"
              data-date={date}
              aria-describedby={roleId}
              aria-label={`${calendarDateLabel(date)} 선택`}
              aria-pressed={index === activeDayIndex}
              aria-current={date === today ? "date" : undefined}
              onClick={() => moveToDay(index)}>
              <span>{WEEKDAYS[isoToDate(date).getDay()]?.slice(0, 1)}</span>
              <strong>{date.endsWith("-01") && `${isoToDate(date).getMonth() + 1}/`}{isoToDate(date).getDate()}</strong>
              <DayRoles day={item} id={roleId} longest={longest} />
            </button>
          })}
        </div>}
        {renderSelectedDay ? selectedInPlan && renderSelectedDay(days[selectedDayIndex]!) : <ol
          ref={scheduleRef}
          className="plan-schedule-preview"
          data-display-mode={previewDisplayMode}
          aria-label="날짜별 계획 미리보기"
          onScroll={syncActiveDay}
          onPointerDown={() => { pendingSlideIndex.current = null }}
          onWheel={() => { pendingSlideIndex.current = null }}
          tabIndex={previewDisplayMode === "swipe" ? 0 : undefined}
          onKeyDown={event => {
            if (previewDisplayMode !== "swipe" || event.target !== event.currentTarget) return
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault()
              moveToDay(activeDayIndex + (event.key === "ArrowRight" ? 1 : -1))
            }
          }}
        >
          {visibleDays.map(({ date, day, team, sessions: daySessions }) => {
            const index = days.findIndex(item => item.date === date)
            const label = team ? `${calendarDateLabel(date)}, ${TEAM_TRAINING_LABEL}` : `${calendarDateLabel(date)} · ${daySummary(daySessions)}`
            return (
              <li
                id={`${scheduleId}-day-${day}`}
                key={date}
                ref={element => {
                  if (element) element.inert = prescriptionCalendar && previewDisplayMode === "swipe" && index !== activeDayIndex
                }}
                role="group"
                aria-roledescription={previewDisplayMode === "swipe" ? "날짜 카드" : undefined}
                aria-label={label}
                data-active-card={previewDisplayMode === "swipe" && activeDayIndex === index ? "true" : undefined}
              >
                <header>
                  <span>
                    {prescriptionCalendar && scheduleView === "list" ? !team && (daySessions.length !== 1 || dayAnnotations?.[date]) && (
                      <button type="button" className="prescription-calendar__day-trigger"
                        onClick={() => openDayReader(index)} aria-haspopup="dialog"
                        aria-label={`${calendarDateLabel(date)} 전체 처방 보기`}>
                        <span>{dayAnnotations?.[date] ?? "하루 보기"}</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </button>
                    ) : <>
                      <time dateTime={date}>{calendarDateLabel(date)}</time>
                      {dayAnnotations?.[date] && <small>{dayAnnotations[date]}</small>}
                    </>}
                  </span>
                  <em>
                    {day === dayCount && date !== today && !programProjection && frameLengthDays === 9.5 ? "마지막 반일"
                      // The date strip above the cards already shows today and both ends.
                      : prescriptionCalendar && scheduleView === "list" ? ""
                      : date === today ? "오늘" : day === 1 ? "시작" : day === dayCount ? "마지막 날" : ""}
                  </em>
                </header>
                <div
                  className="plan-schedule-preview__sessions"
                  data-session-count={daySessions.length}
                >
                  {daySessions.map((session) => (
                    <PlanSessionPreview
                      key={`${session.day}-${session.slot}`}
                      date={date}
                      session={session}
                      explanationContext={explanationContext}
                      loadEvidence={loadEvidence}
                      compact={previewDisplayMode === "swipe" || (prescriptionCalendar && scheduleView === "list")}
                      compactNotation={prescriptionCalendar && scheduleView === "list" ? prescriptionCalendarSummary(session) : undefined}
                      lightweightSummary={prescriptionCalendar && scheduleView === "list"}
                      progress={sessionProgress?.(session)}
                      showProgress={prescriptionCalendar && scheduleView === "list" && sessionProgress !== undefined}
                      footer={prescriptionCalendar && scheduleView === "list" ? undefined : renderSessionFooter?.(session)}
                      action={renderSessionAction?.(session)}
                      restDay={session.role === "REST" && daySessions.length === 1}
                      nextTraining={session.role === "REST" ? trainingAfter(days, day) : undefined}
                      returnedFromJournal={focusSession?.day === session.day && focusSession.slot === session.slot}
                      onExpand={() => openDayReader(index, session.slot)}
                      allowMemoExport={allowMemoExport}
                    />
                  ))}
                  {team ? <button type="button" className="plan-day-board" onClick={() => openDayReader(index)}
                    aria-label={calendarDateLabel(date) + " 팀 훈련 보기"} aria-haspopup="dialog">
                    <TeamDayBoard opens />
                  </button> : daySessions.length === 0 && prescriptionCalendar && scheduleView === "list" && (
                    <p className="prescription-calendar__empty-day">예정 없음</p>
                  )}
                  {!team && daySessions.length === 0 && !(prescriptionCalendar && scheduleView === "list") && (
                    <div className="plan-day-card__empty">
                      <div className="plan-day-card__empty-title">
                        <PlanFlowCodeHelp primary="OFF" kind="off" />
                        <strong>비워 둔 날</strong>
                      </div>
                      <span>훈련을 더 채우지 않고 회복 상태를 확인하세요.</span>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ol>}
      </section>
      {dayReader}
      {renderAfterSchedule}
    </>
  )
}

/** The first training after this day, so a rest day still says where the plan goes. */
function trainingAfter(days: readonly { readonly date: string; readonly day: number; readonly sessions: readonly PlanSession[] }[], day: number) {
  const next = days.find(item => item.day > day && item.sessions.some(session => session.role !== "REST"))
  const session = next?.sessions.find(item => item.role !== "REST")
  return next && session ? { when: monthDay(next.date), session } : undefined
}

function PlanSessionPreview({
  date,
  session,
  compact,
  compactNotation,
  lightweightSummary = false,
  progress,
  showProgress = false,
  footer,
  action,
  explanationContext,
  loadEvidence,
  restDay = false,
  nextTraining,
  returnedFromJournal = false,
  expanded = false,
  onExpand,
  allowMemoExport = true,
  hideMemoDate = false,
}: {
  readonly date: string
  readonly session: PlanSession
  readonly compact: boolean
  readonly compactNotation?: string
  readonly lightweightSummary?: boolean
  readonly progress?: PlanProgressState
  readonly showProgress?: boolean
  readonly footer?: ReactNode
  readonly action?: ReactNode
  readonly explanationContext?: SessionExplanationContext
  readonly loadEvidence?: (session: PlanSession) => SessionExplanationEvidence | null
  /** The whole day is free, so a time of day would say nothing. */
  readonly restDay?: boolean
  readonly nextTraining?: { readonly when: string; readonly session: PlanSession } | undefined
  readonly returnedFromJournal?: boolean
  readonly expanded?: boolean
  readonly onExpand?: () => void
  readonly allowMemoExport?: boolean
  readonly hideMemoDate?: boolean
}) {
  const flow = sessionFlowLabel(session)
  const executionSteps = sessionExecutionSteps(session, expanded)
  // Navigation summaries may use the verified whole-session total. Keep MAIN
  // prescriptions and unresolved catalog links in their existing readable form.
  const compactCatalogAmount = lightweightSummary && session.role === "EASY"
    && session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout
    && resolveCatalogBinding(session.prescription.catalogWorkout)?.totals.seconds
    ? prescriptionCalendarAmount(session) : undefined
  const showOriginalNotation = expanded && session.prescription.kind === "RPE_TIME_RANGE"
    && session.prescription.catalogWorkout !== undefined
    && (sessionLabel(session, true) !== sessionLabel(session, false, "original") || prescriptionLabel(session, true) !== prescriptionLabel(session))
  const originalCalculation = showOriginalNotation && session.prescription.kind === "RPE_TIME_RANGE"
    && session.prescription.catalogWorkout ? resolveCatalogBinding(session.prescription.catalogWorkout) : null
  const originalSequence = originalCalculation ? calculatedWorkoutSequence(originalCalculation) : null
  const navigationCard = !expanded && onExpand !== undefined
  const board = navigationCard && lightweightSummary && session.role !== "REST" && sessionPicture(session) !== null
  const basis = sessionPrimaryBasis(session)
  const incompleteMain = session.role === "QUALITY" && session.prescription.kind === "RPE_TIME_RANGE"
    && (!session.prescription.catalogWorkout || !resolveCatalogBinding(session.prescription.catalogWorkout))
  const memoReader = expanded && !incompleteMain
  const picture = memoReader && session.role !== "REST" && sessionPicture(session) !== null
  // There is nothing to note down or to sort into a kind on a day off.
  const rest = memoReader && session.role === "REST"
  const memo = <WorkoutMemoTool session={session} date={date} mode="reader" allowExport={allowMemoExport} hideDate={hideMemoDate}
    primaryAction={picture ? undefined : action} state={explanationContext?.kind === "CANDIDATE" ? "PREVIEW" : "PLAN"} />
  const classification = <PlanFlowCodeHelp primary={flow.primary} secondary={flow.secondary} kind={flow.kind} primaryDisplay="full" />
  const summary = <>
    {!(lightweightSummary && session.role === "REST") && <small className={session.role === "REST" ? "plan-session-help" : "plan-session-metric"}>
      {compactCatalogAmount ?? compactNotation ?? (expanded ? prescriptionCalendarSummary(session) : prescriptionLabel(session))}
    </small>}
    {incompleteMain && <small className="plan-session-help">상세 구성 확인 필요 · 전체 시간은 본운동 시간이 아니에요.</small>}
    {!expanded && basis && session.role === "QUALITY" && !incompleteMain && <small className="plan-session-help">기준: {basis}</small>}
    {lightweightSummary && !compactCatalogAmount && session.prescription.kind === "RPE_TIME_RANGE" && session.prescription.catalogWorkout &&
      <small className="plan-session-help">{prescriptionCalendarAmount(session)}</small>}
    {lightweightSummary && showProgress && progress !== undefined && <small className="prescription-calendar__progress" aria-label="현재 진행 상태">
      {progress === "RESTED" && session.role === "REST" ? "휴식 기록" : PROGRESS_LABELS[progress]}
    </small>}
  </>
  const details = (
    <>
      {executionSteps.length === 0 && session.prescription.kind !== "PACE_TARGET" && (
        <p className="plan-session-execution">{sessionExecution(session)}</p>
      )}
      {session.prescription.kind === "PACE_TARGET" && (
        <DetailedPrescriptionView prescription={session.prescription} />
      )}
      {executionSteps.length > 0 && (expanded ? <TrainingInstructionCards steps={executionSteps} /> : (
        <ol className="plan-session-steps" aria-label="훈련 실행 순서">
          {executionSteps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong>
              <span>{step.detail}</span>
            </li>
          ))}
        </ol>
      ))}
    </>
  )

  return (
    <section
      className="plan-day-card__session"
      data-flow-kind={flow.kind}
      data-session-slot={session.slot}
      data-navigation-card={navigationCard ? "true" : undefined}
      role="group"
      aria-label={`${calendarDateLabel(date)} ${sessionSlotLabel(session.slot)} 세션${returnedFromJournal ? " · 일지에서 돌아온 세션" : ""}`}
      data-returned-session={returnedFromJournal ? "true" : undefined}
      tabIndex={expanded ? -1 : undefined}
    >
      {navigationCard ? <>
        {!lightweightSummary && !compact && <header><PlanFlowCodeHelp primary={flow.primary} secondary={flow.secondary} kind={flow.kind} /></header>}
        {board ? <WorkoutBoardButton session={session} slot={sessionSlotLabel(session.slot)} aria-haspopup="dialog" onClick={onExpand}
          status={showProgress && progress !== undefined ? PROGRESS_LABELS[progress] : undefined}
          aria-label={`${calendarDateLabel(date)} ${sessionSlotLabel(session.slot)} 훈련 내용 보기`}
          aria-description={[showProgress && progress !== undefined && PROGRESS_LABELS[progress],
            CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)], sessionLabel(session, expanded),
            compactCatalogAmount ?? compactNotation ?? prescriptionLabel(session, expanded)].filter(Boolean).join(", ")} />
          : lightweightSummary && session.role === "REST" ? <RestBoardButton slot={restDay ? undefined : sessionSlotLabel(session.slot)}
          status={showProgress && progress !== undefined ? progress === "RESTED" ? "휴식 기록" : PROGRESS_LABELS[progress] : undefined}
          next={nextTraining} aria-haspopup="dialog" onClick={onExpand}
          aria-label={`${calendarDateLabel(date)} ${sessionSlotLabel(session.slot)} 훈련 내용 보기`}
          aria-description={CALENDAR_TRAINING_LABELS.off} /> : <CategoryCard category="training" headingLevel={3} icon={session.role === "REST" ? Moon : undefined}
        title={sessionLabel(session, expanded)}
        label={`${sessionSlotLabel(session.slot)} · ${CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)]}`}
        description={summary}
        aria-label={`${calendarDateLabel(date)} ${sessionSlotLabel(session.slot)} 훈련 내용 보기`}
        aria-description={[CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)], sessionLabel(session, expanded),
          compactCatalogAmount ?? compactNotation ?? prescriptionLabel(session, expanded)].join(" · ")}
        aria-haspopup="dialog" onClick={onExpand} />}
      </> : rest ? <RestBoard slot={restDay ? undefined : sessionSlotLabel(session.slot)} next={nextTraining} />
        : picture ? <WorkoutBoard session={session} heading={3} when={sessionSlotLabel(session.slot)} /> : <header data-compact-meta={expanded || undefined}>
        {expanded ? <span className="plan-session-role"><CalendarRoleIcon tone={plannedCalendarTone(session)} />
          <span>{sessionSlotLabel(session.slot)} · {CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)]}</span>
        </span> : <>
          <span className="plan-schedule-preview__slot">{sessionSlotLabel(session.slot)}</span>
          <span className="plan-session-role"><CalendarRoleIcon tone={plannedCalendarTone(session)} />{CALENDAR_TRAINING_LABELS[plannedCalendarTone(session)]}</span>
        </>}
        {!lightweightSummary && !memoReader && <PlanFlowCodeHelp
          primary={flow.primary}
          secondary={flow.secondary}
          kind={flow.kind}
          primaryDisplay={expanded ? "code" : "full"}
        />}
      </header>}
      <div className="plan-session-content">
        {!navigationCard && !memoReader && <><strong>{sessionLabel(session)}</strong>{summary}</>}
        {expanded && !memoReader && basis && <p className="plan-session-help">기준: {basis}</p>}
        {picture ? <>
          {action && <div className="plan-session-record-action">{action}</div>}
          <div className="coach-brief__detail"><WorkoutBrief session={session} /></div>
          <details className="plan-day-card__details">
            <summary>메모로 보기</summary>
            {memo}{classification}
          </details>
        </> : rest ? null : memoReader ? memo : !navigationCard && (!lightweightSummary && compact ? (
          <details className="plan-day-card__details" open={returnedFromJournal}>
            <summary>{sessionSlotLabel(session.slot)} 훈련 방법과 기록</summary>
            <div>{details}{footer}</div>
          </details>
        ) : !lightweightSummary && details)}
        {memoReader && !picture && !rest && <details className="plan-day-card__details">
          <summary>훈련 분류</summary>{classification}
        </details>}
        {!memoReader && action && <div className="plan-session-record-action">{action}</div>}
        {expanded && footer && <details className="plan-session-records" data-session-records>
          <summary>일지·진행 기록</summary>{footer}
        </details>}
        {!expanded && !compact && footer}
        {showOriginalNotation && !memoReader && <details className="plan-session-records">
          <summary>기존 훈련 표기</summary>
          <p><strong>{sessionLabel(session, false, "original")}</strong></p>
          {originalSequence ? <ol className="plan-session-steps" aria-label="기존 훈련 표기 순서">
            {([['warmup', '준비'], ['main', '본운동'], ['cooldown', '정리']] as const)
              .filter(([phase]) => originalSequence[phase].length > 0)
              .map(([phase, title]) => <li key={phase}><strong>{title}</strong>
                <span>{sequencePhaseNotation(originalSequence, phase, [], "COACH")}</span>
              </li>)}
          </ol> : <p>{prescriptionLabel(session)}</p>}
        </details>}
        {!navigationCard && !lightweightSummary && <SessionExplanationEntry session={session} date={date} context={explanationContext} loadEvidence={loadEvidence} showPurpose={false}
          allowMemoExport={allowMemoExport} initialTab={memoReader ? "이유·근거" : "방법"} entryLabel={rest ? "쉬는 이유" : memoReader ? "이 훈련을 하는 이유" : undefined} />}
      </div>
    </section>
  )
}

export function PlanRpeGuide() {
  return (
    <div className="plan-rpe-guide">
      <strong>힘든 정도 1~10<TermHelp term="rpe" /></strong>
      <ul className="plan-rpe-guide__scale" aria-label="힘든 정도 쉽게 보기">
        <li><b>1~2</b><span>산책처럼 편해요</span></li>
        <li><b>3~4</b><span>대화하며 달릴 수 있어요</span></li>
        <li><b>5~6</b><span>짧게만 말할 수 있어요</span></li>
        <li><b>7~8</b><span>말하기 어려워요</span></li>
        <li><b>9~10</b><span>거의 전력이에요</span></li>
      </ul>
      <small>몸의 느낌을 나타내는 기준이에요. 의료 판단은 아니에요.</small>
    </div>
  )
}

function PlanTrainingFlow({
  calendarRef,
  month, onMonthChange,
  days,
  longest,
  today,
  scheduleTitle,
  dayAnnotations,
  selectedDate,
  presentation,
  embedded,
  dateControls,
  scheduleView,
  onScheduleViewChange,
  onSelectDate,
  onToday,
  journalEntries,
  sessionProgress,
  showGuidance,
}: {
  readonly showGuidance: boolean
  readonly calendarRef: React.RefObject<HTMLElement>
  readonly month: string
  readonly onMonthChange: (month: string) => void
  readonly days: readonly ScheduleDay[]
  readonly longest: number
  readonly today: string
  readonly scheduleTitle: string
  readonly dayAnnotations?: Readonly<Record<string, string>>
  readonly selectedDate: string
  readonly presentation: PlanSchedulePresentation
  readonly embedded: boolean
  readonly dateControls?: ReactNode
  readonly scheduleView: ScheduleView
  readonly onScheduleViewChange: (view: ScheduleView) => void
  readonly onSelectDate: (date: string) => void
  readonly onToday: (date: string) => void
  readonly journalEntries: readonly JournalEntry[]
  readonly sessionProgress?: (session: PlanSession) => PlanProgressState | undefined
}) {
  const setMonth = onMonthChange
  const byDate = new Map(days.map(day => [day.date, day]))
  const journalByDate = React.useMemo(() => calendarEntriesByDate(journalEntries), [journalEntries])
  const outsidePlanMonth = days.length > 0 && (month < days[0]!.date.slice(0, 7) || month > days.at(-1)!.date.slice(0, 7))
  const prescriptionCalendar = presentation === "prescription-calendar"
  const showCalendar = !prescriptionCalendar || scheduleView === "calendar"
  return (
    <section ref={calendarRef} className="plan-training-flow" data-presentation={presentation} data-embedded={embedded || undefined} aria-label={scheduleTitle}>
      {!embedded && <header>
        <strong>{scheduleTitle}</strong>
        <span>{days[0]?.date.slice(5).replace("-", "/")} ~ {days.at(-1)?.date.slice(5).replace("-", "/")}</span>
      </header>}
      {prescriptionCalendar && <div className="plan-training-flow__tools" role="group" aria-label="훈련 일정 보기와 날짜 이동">
        <ViewSwitcher<ScheduleView> label="계획 일정 보기" category="training" value={scheduleView}
        onValueChange={onScheduleViewChange} className="prescription-calendar__view-toggle"
        options={[{ value: "calendar", label: "달력", icon: CalendarDays }, { value: "list", label: "하루씩", icon: PanelsTopLeft }]} />
        {dateControls && <div className="plan-training-flow__date-tools">{dateControls}</div>}
      </div>}
      {outsidePlanMonth && showCalendar && <button className="calendar-range-return" type="button" onClick={() => {
        setMonth(days[0]!.date.slice(0, 7))
        onToday?.(days[0]!.date)
      }}>계획 시작일로</button>}
      {showCalendar && <MonthCalendar trainingColors pictures month={month} today={today} selectedDate={selectedDate}
        highlightedRange={days.length ? { start: days[0]!.date, end: days.at(-1)!.date } : undefined}
        onMonthChange={setMonth} onSelectDate={onSelectDate} onToday={onToday}
        dayDescription={date => {
          const day = byDate.get(date)
          const planned = day === undefined ? "이 계획의 일정 없음" : day.team ? TEAM_TRAINING_LABEL : day.sessions.length === 0 ? "예정 훈련 없음" : day.sessions.map(session => {
            const progress = sessionProgress?.(session)
            const detail = prescriptionCalendar
              ? ` · ${sessionLabel(session)} · ${prescriptionLabel(session, true)}`
              : ""
            return `${sessionSlotLabel(session.slot)} ${sessionFlowLabel(session).accessible}${detail}${progress ? ` · ${PROGRESS_LABELS[progress]}` : ""}`
          }).join(" · ")
          return [dayAnnotations?.[date], planned, calendarJournalDescription(journalByDate.get(date) ?? [], date)].filter(Boolean).join(" · ")
        }}
        renderDay={date => <>{dayAnnotations?.[date] && <span className="prescription-calendar__annotation">{dayAnnotations[date]}</span>}{byDate.get(date)?.sessions.map(session => {
          const progress = sessionProgress?.(session)
          const StatusIcon = progress === undefined ? null : PROGRESS_ICONS[progress]
          const tone = plannedCalendarTone(session)
          return <CalendarTrainingMark tone={tone} key={session.slot} sign={<SessionSign session={session} longest={longest} />}
            slot={sessionSlotLabel(session.slot)}
            label={CALENDAR_TRAINING_LABELS[tone]}>
            {prescriptionCalendar && session.role !== "REST" ? <>
              <span className="prescription-calendar__calendar-name prescription-calendar__calendar-name--full">{sessionLabel(session)}</span>
              <span className="prescription-calendar__amount prescription-calendar__amount--full">{prescriptionCalendarAmount(session)}</span>
              <span className="prescription-calendar__amount prescription-calendar__amount--short">{prescriptionCalendarCellAmount(session)?.split("~").map((part, index) => <Fragment key={index}>{index > 0 && <>~<wbr /></>}{part}</Fragment>)}</span>
              {StatusIcon && <StatusIcon size={12} aria-hidden="true" />}
            </> : StatusIcon && <StatusIcon size={12} aria-hidden="true" />}
          </CalendarTrainingMark>
        })}{byDate.get(date)?.team ? <UsersRound className="prescription-calendar__team" size={17} aria-hidden="true" />
          : prescriptionCalendar && byDate.get(date)?.sessions.length === 0 && <span className="prescription-calendar__empty">예정 없음</span>}
        <CalendarJournalBadge entries={journalByDate.get(date) ?? []} date={date} /></>} />}
      {showGuidance && !prescriptionCalendar && <PlanSessionGuidance sessionProgress={sessionProgress} />}
    </section>
  )
}

/** Explains the role codes. The calendar of pictures shows none, so it needs no key. */
function PlanSessionGuidance({ sessionProgress }: {
  readonly sessionProgress?: (session: PlanSession) => PlanProgressState | undefined
}) {
  return <details className="plan-session-guidance">
    <summary>약어</summary>
    <p>AM 오전 · PM 오후. 주요 훈련의 종류와 방법은 날짜를 눌러 확인해요.</p>
    <ul className="plan-training-flow__legend" aria-label="훈련 구분">
      <li><PlanFlowCodeHelp primary="MAIN" kind="main" variant="legend" /></li>
      <li><PlanFlowCodeHelp primary="BASE" kind="base" variant="legend" /></li>
      <li><PlanFlowCodeHelp primary="REC" kind="recovery" variant="legend" /></li>
      <li><PlanFlowCodeHelp primary="OFF" kind="off" variant="legend" /></li>
    </ul>
    {sessionProgress && <ul className="plan-training-flow__legend" aria-label="진행 기록 표시">
      {(Object.keys(PROGRESS_ICONS) as PlanProgressState[]).map(state => {
        const Icon = PROGRESS_ICONS[state]
        return <li key={state}><Icon size={14} aria-hidden="true" />{PROGRESS_LABELS[state]}</li>
      })}
    </ul>}
  </details>
}

function sessionFlowLabel(session: PlanSession): SessionFlowLabel {
  if (session.role === "REST") {
    return { primary: "OFF", kind: "off", accessible: "훈련 없음", short: "휴식" }
  }
  if (session.role === "QUALITY") {
    const secondary = qualityIntentCode(session)
    return {
      primary: "MAIN",
      secondary,
      kind: "main",
      accessible: `주요 훈련 ${secondary}`,
      short: "주요",
    }
  }
  if (session.plannedEnergyIntent === "RECOVERY_INTENT") {
    return { primary: "REC", kind: "recovery", accessible: "회복 운동", short: "회복" }
  }
  return { primary: "BASE", kind: "base", accessible: "기초 지구력", short: "기초" }
}

function qualityIntentCode(session: PlanSession): NonNullable<SessionFlowLabel["secondary"]> {
  const intent = session.plannedEnergyIntent
  switch (intent) {
    case "LT_INTENT": return "LT"
    case "VO2_INTENT": return "VO2"
    case "GLY_INTENT": return "GLY"
    case "ATP_PC_INTENT": return "ATP"
    case "MIXED_INTENT": return "MIX"
    case "RECOVERY_INTENT":
    case "BASE_INTENT":
      return "MIX"
    default:
      return intent satisfies never
  }
}

function rowDate(iso: string): string {
  const date = isoToDate(iso)
  return `${date.getMonth() + 1}/${date.getDate()} ${WEEKDAYS[date.getDay()]!.slice(0, 1)}`
}

function calendarDateLabel(iso: string): string {
  const date = isoToDate(iso)
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${WEEKDAYS[date.getDay()]}`
}

function daySummary(sessions: readonly PlanSession[]): string {
  if (sessions.length === 0) return "비움"
  if (sessions.every((session) => session.role === "REST")) return "휴식"
  return `훈련 ${sessions.length}개`
}
