import React from "react"
import { ArrowLeft, ArrowRight, CalendarDays, Pencil, SlidersHorizontal } from "lucide-react"
import { AppHeading } from "../../components/AppHeading"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import type { InstantPlanEntry } from "../../domain/instant-plan-contract"
import { formatRecordTime } from "../../domain/athlete-record-display"
import { isValidIsoDate } from "../../domain/dates"
import { confirmedAvailability, scheduleDayNumbers, scheduleIntakeProblem, type PersonalSchedule } from "../../domain/plan-schedule"
import { todayISO } from "../../domain/journal-store"
import { useTaskFlowBack } from "../../hooks/useTaskFlowBack"
import { useAutoAdvanceActivation } from "../../hooks/useAutoAdvanceActivation"
import { EXPERIENCE_LABELS, ENERGY_INTENT_LABELS } from "./labels"
import { trainingTimeLabel } from "./plan-intake-meta"
import { PlanIntake } from "./PlanIntake"
import type { CoachMethod } from "../../domain/coach-method"
import { PersonalScheduleEditor } from "./PersonalScheduleEditor"
import type { IntakeStep } from "./PlanIntake"
import { QUICK_INTAKE_DEFAULTS } from "./plan-intake-navigation"
import {
  precisionOriginLabel,
  type PrecisionPlanField,
  type PrecisionPlanOrigin,
  type PrecisionPlanOrigins,
} from "./precision-plan-intake"
import "./PrecisionPlanIntake.css"

export type { PrecisionPlanField, PrecisionPlanOrigin, PrecisionPlanOrigins } from "./precision-plan-intake"
export { completePrecisionOrigins, precisionOriginLabel, restoredPrecisionOrigins } from "./precision-plan-intake"

type ChapterId = "records" | "schedule" | "workout"
type PrecisionQuestion = IntakeStep | "start-date"
type Screen = { readonly kind: "chapters" } | { readonly kind: "question"; readonly chapter: ChapterId; readonly question: PrecisionQuestion } | { readonly kind: "review" }

const CHAPTERS: readonly { readonly id: ChapterId; readonly title: string; readonly description: string; readonly questions: readonly PrecisionQuestion[] }[] = [
  { id: "records", title: "목표와 기록", description: "경험과 대회 날짜를 살펴봐요.", questions: ["experience", "race-date"] },
  { id: "schedule", title: "훈련 일정", description: "훈련일과 달력 길이, 운동 시간대를 정해요.", questions: ["start-date", "frame-length", "days", "training-time", "two-a-day"] },
  { id: "workout", title: "훈련 구성", description: "훈련 목적과 상세 페이스 안내를 골라요.", questions: ["focus", "template"] },
]

const OPTIONAL_QUESTIONS = new Set<PrecisionQuestion>([
  "race-date", "start-date", "frame-length", "training-time", "two-a-day", "focus", "template",
])

const QUESTION_FIELDS: Partial<Record<PrecisionQuestion, PrecisionPlanField>> = {
  experience: "experienceBand", "frame-length": "requestedFrameLength",
  days: "availableDayCount", "training-time": "trainingTimePreference", "two-a-day": "secondSessionMode",
  focus: "trainingFocus", template: "selectedDetailedTemplateRef", "start-date": "startDate", "race-date": "targetRaceDate",
}

export type PrecisionPlanIntakeProps = {
  readonly draft: Partial<PlanBetaIntake>
  readonly instantEntry?: InstantPlanEntry
  readonly origins: PrecisionPlanOrigins
  readonly scheduleOnly?: boolean
  readonly suggestedSchedule?: PersonalSchedule | undefined
  readonly onMethod?: ((method?: CoachMethod) => void) | undefined
  readonly earliestStart?: string | undefined
  readonly startDate: string
  readonly onStartDateChange: (value: string) => void
  readonly targetRaceDate: string
  readonly onTargetRaceDateChange: (value: string) => void
  readonly onDraftChange: (nextDraft: Partial<PlanBetaIntake>, nextOrigins: PrecisionPlanOrigins) => void
  readonly onEditEntry: () => void
  readonly onManageRecords: () => void
  readonly onOpenNotationReader: () => void
  readonly onComplete: (nextDraft: Partial<PlanBetaIntake>, nextOrigins: PrecisionPlanOrigins) => void
  readonly onCancel: () => void
  readonly disabled?: boolean
  readonly active?: boolean
  readonly answerActivation?: Pick<React.HTMLAttributes<HTMLElement>, "onClickCapture" | "onKeyDownCapture">
}

function scheduleLabel(schedule: PersonalSchedule, twice: boolean) {
  const numbers = scheduleDayNumbers(schedule)
  return schedule.days.map(({ date, slot, maxMinutes, amMaxMinutes, pmMaxMinutes }, index) => [
    date.slice(5).replace("-", "/"),
    slot === "AM" || numbers[index] === 10 ? "오전" : slot === "PM" ? "오후" : twice ? "오전과 오후" : "한 번, 시간 자유",
    maxMinutes && `최대 ${maxMinutes}분`, amMaxMinutes && `오전 최대 ${amMaxMinutes}분`, pmMaxMinutes && `오후 최대 ${pmMaxMinutes}분`,
  ].filter(Boolean).join(" ")).join(", ")
}

function externalDates(schedule: PersonalSchedule) {
  return schedule.otherTrainingDates?.map(date => date.slice(5).replace("-", "/")).join(", ")
}

export function PrecisionPlanIntake(props: PrecisionPlanIntakeProps) {
  const { draft, origins, disabled = false, active = true } = props
  const schedule = draft.personalSchedule
  const [screen, setScreen] = React.useState<Screen>(() => schedule && schedule.startDate !== props.startDate
    ? { kind: "question", chapter: "schedule", question: "start-date" }
    : { kind: "question", chapter: "records", question: "experience" })
  const [scheduleAction, setScheduleAction] = React.useState<"edit" | "clear" | null>(props.scheduleOnly ? "edit" : null)
  const hasLimits = schedule?.days.some(day =>
    day.maxMinutes !== undefined || day.amMaxMinutes !== undefined || day.pmMaxMinutes !== undefined)
  const flexible = schedule?.days.some(day => day.slot === "ANY")
  const validSchedule = !schedule || (schedule.startDate === props.startDate && draft.requestedFrameLength !== undefined
    && scheduleIntakeProblem(draft) === null)
  // With exact dates the editor owns frequency. Re-asking it would reinterpret every ANY slot.
  const chapters = schedule ? CHAPTERS.map(item => item.id !== "schedule" ? item : {
    ...item, questions: item.questions.filter(q => q === "start-date" || (flexible && q === "training-time")),
  }) : CHAPTERS
  const today = todayISO()
  React.useEffect(() => {
    if (screen.kind !== "question" || !active) return
    document.getElementById("plan-intake-title")?.focus({ preventScroll: true })
  }, [screen, active, scheduleAction])
  const questionKey = screen.kind === "question" ? `${screen.chapter}:${screen.question}` : screen.kind
  const localAnswerActivation = useAutoAdvanceActivation(questionKey)
  const answerActivation = React.useMemo(() => ({
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
      props.answerActivation?.onClickCapture?.(event)
      if (!event.defaultPrevented) localAnswerActivation.onClickCapture(event)
    },
    onKeyDownCapture: (event: React.KeyboardEvent<HTMLElement>) => {
      props.answerActivation?.onKeyDownCapture?.(event)
      if (!event.defaultPrevented) localAnswerActivation.onKeyDownCapture(event)
    },
  }), [props.answerActivation, localAnswerActivation])

  const jumpToChapter = (chapter: ChapterId) => {
    const first = chapters.find(item => item.id === chapter)?.questions[0]
    if (first) setScreen({ kind: "question", chapter, question: first })
  }
  const jumpToField = (field: PrecisionPlanField) => {
    if (field === "eventDistanceM" || field === "eventGroup") {
      props.onEditEntry()
      return
    }
    const questionByField: Partial<Record<PrecisionPlanField, PrecisionQuestion>> = {
      experienceBand: "experience", targetRaceDate: "race-date", startDate: "start-date",
      personalSchedule: "start-date", requestedFrameLength: schedule ? "start-date" : "frame-length",
      availableDayCount: schedule ? "start-date" : "days", trainingTimePreference: "training-time",
      secondSessionMode: "two-a-day", trainingFocus: "focus", selectedDetailedTemplateRef: "template",
    }
    const question = questionByField[field]
    if (!question) return
    const chapter = chapters.find(item => item.questions.includes(question))
    if (chapter) setScreen({ kind: "question", chapter: chapter.id, question })
  }
  const nextInChapter = (chapter: ChapterId, question: PrecisionQuestion) => {
    const chapterIndex = chapters.findIndex(item => item.id === chapter)
    const questions = chapters[chapterIndex]?.questions ?? []
    const index = questions.indexOf(question)
    const next = questions[index + 1]
    if (next !== undefined) {
      setScreen({ kind: "question", chapter, question: next })
      return
    }
    const nextChapter = chapters[chapterIndex + 1]
    const first = nextChapter?.questions[0]
    setScreen(nextChapter && first ? { kind: "question", chapter: nextChapter.id, question: first } : { kind: "review" })
  }
  const previous = () => {
    if (props.scheduleOnly) return props.onCancel()
    if (scheduleAction) {
      setScheduleAction(null)
      return
    }
    if (screen.kind === "review") {
      const last = CHAPTERS.at(-1)
      const finalQuestion = last?.questions.at(-1)
      if (last && finalQuestion) setScreen({ kind: "question", chapter: last.id, question: finalQuestion })
      return
    }
    if (screen.kind === "chapters") {
      props.onCancel()
      return
    }
    const chapterIndex = chapters.findIndex(item => item.id === screen.chapter)
    const questions = chapters[chapterIndex]?.questions ?? []
    const index = questions.indexOf(screen.question)
    if (index > 0) {
      setScreen({ kind: "question", chapter: screen.chapter, question: questions[index - 1]! })
      return
    }
    const previousChapter = chapters[chapterIndex - 1]
    const finalQuestion = previousChapter?.questions.at(-1)
    if (previousChapter && finalQuestion) setScreen({ kind: "question", chapter: previousChapter.id, question: finalQuestion })
    else props.onCancel()
  }
  useTaskFlowBack({ enabled: active, busy: disabled, onBack: previous })

  const update = <K extends PrecisionPlanField>(field: K, value: K extends keyof PlanBetaIntake ? PlanBetaIntake[K] : string, origin: PrecisionPlanOrigin = "USER") => {
    const nextDraft: Partial<PlanBetaIntake> = { ...draft }
    const nextOrigins: Partial<Record<PrecisionPlanField, PrecisionPlanOrigin>> = { ...origins, [field]: origin }
    if (field === "targetRaceDate" || field === "startDate") {
      if (field === "targetRaceDate") props.onTargetRaceDateChange(value as string)
      else props.onStartDateChange(value as string)
    } else {
      ;(nextDraft as Record<string, unknown>)[field] = value
    }
    props.onDraftChange(nextDraft, nextOrigins)
  }

  const skipQuestion = (chapter: ChapterId, question: PrecisionQuestion) => {
    const field = QUESTION_FIELDS[question]
    if (question === "race-date") {
      update("targetRaceDate", "", "DEFAULT")
    } else if (question === "start-date") {
      update("startDate", today, "DEFAULT")
    } else if (question === "focus") {
      props.onMethod?.()
      props.onDraftChange({ ...draft, trainingFocus: QUICK_INTAKE_DEFAULTS.trainingFocus, selectedDetailedTemplateRef: null },
        { ...origins, trainingFocus: "DEFAULT", selectedDetailedTemplateRef: "DEFAULT" })
    } else if (field !== undefined) {
      const defaults: Partial<PlanBetaIntake> = {
        competitionDivision: "NOT_PROVIDED", requestedFrameLength: QUICK_INTAKE_DEFAULTS.requestedFrameLength,
        trainingTimePreference: QUICK_INTAKE_DEFAULTS.trainingTimePreference, secondSessionMode: QUICK_INTAKE_DEFAULTS.secondSessionMode,
        trainingFocus: QUICK_INTAKE_DEFAULTS.trainingFocus, selectedDetailedTemplateRef: null,
      }
      const value = defaults[field as keyof PlanBetaIntake]
      if (value !== undefined) update(field as keyof PlanBetaIntake, value as never, "DEFAULT")
    }
    nextInChapter(chapter, question)
  }

  const setAnswered = (question: PrecisionQuestion, patch: Partial<PlanBetaIntake>, resetTemplate = false) => {
    const nextDraft = { ...draft, ...patch }
    const nextOrigins: Partial<Record<PrecisionPlanField, PrecisionPlanOrigin>> = { ...origins }
    const field = QUESTION_FIELDS[question]
    if (field !== undefined) nextOrigins[field] = "USER"
    if (resetTemplate) {
      nextDraft.selectedDetailedTemplateRef = null
      nextOrigins.selectedDetailedTemplateRef = "DEFAULT"
    }
    props.onDraftChange(nextDraft, nextOrigins)
    if (screen.kind === "question") nextInChapter(screen.chapter, question)
  }

  const keepCurrentAndContinue = (chapter: ChapterId, question: PrecisionQuestion) => nextInChapter(chapter, question)

  if (screen.kind === "chapters") {
    return <section className="precision-intake" aria-labelledby="precision-intake-title">
      <header className="precision-intake__header">
        <button className="plan-back" type="button" disabled={disabled} onClick={props.onCancel}>
          <ArrowLeft aria-hidden="true" size={17} />간편 입력으로
        </button>
        <div className="precision-intake__title-row">
          <AppHeading as="h1" variant="screen" id="precision-intake-title">기록·일정 직접 설정</AppHeading>
          <SlidersHorizontal aria-hidden="true" size={19} />
        </div>
        <p>필요한 카드만 열어 한 장씩 고르세요. 건너뛴 항목은 기본 설정으로 둘 수 있어요.</p>
      </header>
      <section className="precision-intake__entry" aria-label="목표와 기록 입력">
        <div><strong>목표 종목·기록</strong><span>{draft.eventDistanceM === undefined ? "종목을 먼저 선택해 주세요" : `${draft.eventDistanceM}m 목표`}</span></div>
        <button type="button" className="app-choice-control" disabled={disabled} onClick={props.onEditEntry}>
          종목·기록 확인 <Pencil aria-hidden="true" size={15} />
        </button>
        <div className="precision-intake__support">
          <button type="button" className="plan-text-action" disabled={disabled} onClick={props.onManageRecords}>내 경기 기록 관리</button>
          <button type="button" className="plan-text-action" disabled={disabled} onClick={props.onOpenNotationReader}>훈련표 표기 읽기</button>
        </div>
      </section>
      <div className="precision-intake__chapters" role="group" aria-label="직접 설정 목차">
        {CHAPTERS.map((chapter, index) => <button key={chapter.id} type="button" className="precision-intake__chapter"
          disabled={disabled} aria-label={`${chapter.title} 설정 열기`} onClick={() => jumpToChapter(chapter.id)}>
          <span className="precision-intake__chapter-index">{index + 1}</span>
          <span className="precision-intake__chapter-copy"><strong>{chapter.title}</strong><small>{chapter.description}</small></span>
          <ArrowRight aria-hidden="true" size={17} />
        </button>)}
      </div>
      <div className="precision-intake__footer">
        <button type="button" className="app-choice-control" disabled={disabled} onClick={() => setScreen({ kind: "review" })}>설정 확인</button>
      </div>
    </section>
  }

  if (screen.kind === "review") {
    const validStartDate = isValidIsoDate(props.startDate) && props.startDate >= today
    const validRaceDate = props.targetRaceDate === "" || isValidIsoDate(props.targetRaceDate) && props.targetRaceDate > today
    return <section className="precision-intake" aria-labelledby="precision-review-title">
      <button className="plan-back" type="button" disabled={disabled} onClick={() => setScreen({ kind: "chapters" })}>
        <ArrowLeft aria-hidden="true" size={17} />설정 목차
      </button>
      <AppHeading as="h1" variant="screen" id="precision-review-title">계획 기준 확인</AppHeading>
      <p className="precision-intake__review-note">이 항목을 확인한 다음 몸 상태를 확인해요. 아직 계획은 만들거나 저장하지 않았어요.</p>
      {!validStartDate && <p role="alert" className="precision-intake__error">시작 날짜를 오늘 또는 이후로 확인해 주세요.</p>}
      {!validSchedule && <p role="alert" className="precision-intake__error">직접 고른 일정과 시작 날짜, 기간을 다시 확인해 주세요.</p>}
      {!validRaceDate && <p role="alert" className="precision-intake__error">대회 날짜를 오늘보다 뒤의 실제 날짜로 확인해 주세요.</p>}
      <PrecisionPlanSummary draft={draft} instantEntry={props.instantEntry} origins={origins} startDate={props.startDate} targetRaceDate={props.targetRaceDate}
        onJump={jumpToField} />
      <div className="precision-intake__footer">
        <button type="button" className="app-choice-control" disabled={disabled} onClick={props.onCancel}>취소</button>
        <button type="button" className="app-choice-control app-choice-control--primary" disabled={disabled
          || draft.eventDistanceM === undefined || draft.experienceBand === undefined || draft.availableDayCount === undefined
          || !validStartDate || !validRaceDate || !validSchedule}
          onClick={() => props.onComplete(draft, origins)}>
          몸 상태 확인으로 <ArrowRight aria-hidden="true" size={17} />
        </button>
      </div>
    </section>
  }

  const { chapter, question } = screen
  const existingValue = question === "start-date" ? props.startDate : question === "race-date" ? props.targetRaceDate
    : question === "experience" ? draft.experienceBand
      : question === "frame-length" ? draft.requestedFrameLength : question === "days" ? draft.availableDayCount
        : question === "training-time" ? draft.trainingTimePreference : question === "two-a-day" ? draft.secondSessionMode
          : question === "focus" ? draft.trainingFocus : question === "template" ? draft.selectedDetailedTemplateRef : undefined
  const canKeep = question === "start-date" ? isValidIsoDate(props.startDate) && props.startDate >= today
    : question === "race-date" ? true : existingValue !== undefined
  const chapterName = CHAPTERS.find(item => item.id === chapter)?.title ?? "직접 설정"

  if (scheduleAction === "edit") {
    return <PersonalScheduleEditor initial={schedule ?? props.suggestedSchedule} startDate={props.startDate}
      minStartDate={props.earliestStart && props.earliestStart > today ? props.earliestStart : today}
      frameLength={draft.requestedFrameLength ?? QUICK_INTAKE_DEFAULTS.requestedFrameLength}
      doubleAllowed={draft.secondSessionMode === "RECOVERY_PM_ALLOWED"} disabled={disabled}
      onCancel={() => props.scheduleOnly ? props.onCancel() : setScheduleAction(null)}
      onApply={(value, requestedFrameLength, twice) => {
        const next = { ...draft, ...confirmedAvailability(value, requestedFrameLength, twice) }
        const updatedOrigins: PrecisionPlanOrigins = {
          ...origins, startDate: "USER", requestedFrameLength: "USER", availableDayCount: "USER",
          personalSchedule: "USER", secondSessionMode: "USER",
        }
        props.onStartDateChange(value.startDate)
        if (props.scheduleOnly) return props.onComplete(next, updatedOrigins)
        props.onDraftChange(next, updatedOrigins)
        setScheduleAction(null)
        if (value.days.some(day => day.slot === "ANY")) setScreen({ kind: "question", chapter: "schedule", question: "training-time" })
        else jumpToChapter("workout")
      }} />
  }
  const editSchedule = <button type="button" className="app-choice-control" disabled={disabled}
    onClick={() => setScheduleAction("edit")}><CalendarDays aria-hidden="true" size={17} />날짜와 시간 직접 고르기</button>

  function switchToAutomaticPlacement() {
    const next = { ...draft }
    const nextOrigins = { ...origins }
    delete next.personalSchedule
    delete nextOrigins.personalSchedule
    // A pair on a specific date is not consent to two sessions on every automatic day.
    delete next.secondSessionMode
    delete nextOrigins.secondSessionMode
    delete next.startDate
    setScheduleAction(null)
    props.onDraftChange(next, nextOrigins)
  }

  if (scheduleAction === "clear" && schedule) {
    return <section className="precision-intake" aria-labelledby="plan-intake-title">
      <AppHeading as="h1" variant="screen" id="plan-intake-title" tabIndex={-1}>자동 배치로 바꿀까요?</AppHeading>
      <p role="alert" className="precision-intake__error">
        직접 고른 날짜와 시간대가 해제돼요.
        {schedule.otherTrainingDates && ` 외부 훈련일(${externalDates(schedule)})에도 앱 훈련이 잡힐 수 있어요.`}
        {hasLimits && " 입력한 시간 한도도 사라져요."}
      </p>
      <div className="precision-intake__footer">
        <button type="button" className="app-choice-control" disabled={disabled}
          onClick={() => setScheduleAction(null)}>직접 일정 유지</button>
        <button type="button" className="app-choice-control" disabled={disabled}
          onClick={switchToAutomaticPlacement}>직접 일정 해제하고 자동 배치</button>
      </div>
    </section>
  }

  if (question === "start-date") {
    const valid = isValidIsoDate(props.startDate) && props.startDate >= today
    return <section className="precision-intake" aria-labelledby="precision-question-title">
      <button className="plan-back" type="button" disabled={disabled} onClick={() => setScreen({ kind: "chapters" })}><ArrowLeft aria-hidden="true" size={17} />설정 목차</button>
      <nav className="precision-intake__jumpbar" aria-label="직접 설정 목차 이동">
        {CHAPTERS.map((item, index) => <button key={item.id} type="button" className="plan-text-action"
          aria-current={item.id === chapter ? "step" : undefined} disabled={disabled} onClick={() => jumpToChapter(item.id)}>
          {item.title} {index + 1}/{CHAPTERS.length}
        </button>)}
        <button type="button" className="plan-text-action" disabled={disabled} onClick={() => setScreen({ kind: "review" })}>선택한 조건</button>
      </nav>
      {schedule ? <>
        <AppHeading as="h1" variant="screen" id="precision-question-title">직접 고른 일정</AppHeading>
        <p className="precision-intake__review-note">{schedule.startDate}부터 {draft.requestedFrameLength}일</p>
        <p className="precision-intake__review-note">{scheduleLabel(schedule, draft.secondSessionMode === "RECOVERY_PM_ALLOWED")}</p>
        {schedule.otherTrainingDates && <p className="precision-intake__review-note">외부 훈련일: {externalDates(schedule)}</p>}
        {(!valid || !validSchedule) && <p role="alert" className="precision-intake__error">
          {schedule.startDate !== props.startDate && valid
            ? `시작 날짜가 ${props.startDate}로 바뀌었어요. 기존 날짜와 시간대를 다시 확인해 주세요.`
            : "시작 날짜와 시간대, 시간 한도를 다시 확인해 주세요."}
        </p>}
        {editSchedule}
        <button type="button" className="plan-text-action" disabled={disabled}
          onClick={() => schedule.otherTrainingDates || hasLimits ? setScheduleAction("clear") : switchToAutomaticPlacement()}>
          자동 배치로 전환
        </button>
        <div className="precision-intake__footer">
          <button type="button" className="app-choice-control app-choice-control--primary" disabled={disabled || !valid || !validSchedule}
            onClick={() => nextInChapter(chapter, question)}>이 일정으로 계속</button>
        </div>
      </> : <>
      <p className="precision-intake__eyebrow">{chapterName}</p>
      <AppHeading as="h1" variant="screen" id="precision-question-title">언제부터 계획을 시작할까요?</AppHeading>
      <label className="precision-intake__date-field" htmlFor="precision-start-date">
        <span><CalendarDays aria-hidden="true" size={17} /> 계획 시작 날짜</span>
        <input id="precision-start-date" type="date" min={today} value={props.startDate} disabled={disabled}
          aria-invalid={!valid} onChange={event => update("startDate", event.target.value)} />
      </label>
      {!valid && <p role="alert" className="precision-intake__error">오늘 또는 이후의 실제 날짜를 골라주세요.</p>}
      <div className="precision-intake__footer">
        <button type="button" className="app-choice-control" disabled={disabled} onClick={() => skipQuestion(chapter, question)}>오늘부터 · 기본값</button>
        <button type="button" className="app-choice-control app-choice-control--primary" disabled={disabled || !valid}
          onClick={() => keepCurrentAndContinue(chapter, question)}>이 날짜로 계속</button>
      </div>
      {editSchedule}
      </>}
    </section>
  }

  const isOptional = OPTIONAL_QUESTIONS.has(question)
  const chapterQuestions = chapters.find(item => item.id === chapter)?.questions ?? []
  const chapterPosition = chapterQuestions.indexOf(question) + 1
  return <section className="precision-intake" aria-labelledby="plan-intake-title">
    <div className="precision-intake__question-nav">
      <button className="plan-back" type="button" disabled={disabled} onClick={() => setScreen({ kind: "chapters" })}><ArrowLeft aria-hidden="true" size={17} />설정 목차</button>
      <span>이번 단계 질문 {chapterPosition}/{chapterQuestions.length}</span>
    </div>
    <nav className="precision-intake__jumpbar" aria-label="직접 설정 목차 이동">
      {CHAPTERS.map((item, index) => <button key={item.id} type="button" className="plan-text-action"
        aria-current={item.id === chapter ? "step" : undefined} disabled={disabled} onClick={() => jumpToChapter(item.id)}>
        {item.title} {index + 1}/{CHAPTERS.length}
      </button>)}
      <button type="button" className="plan-text-action" disabled={disabled} onClick={() => setScreen({ kind: "review" })}>선택한 조건</button>
    </nav>
    {chapter === "schedule" && editSchedule}
    <PlanIntake
      key={`${chapter}:${question}`}
      step={question as IntakeStep}
      draft={draft}
      refining
      canGoBack={false}
      answerActivation={answerActivation}
      onBack={() => undefined}
      onGoal={() => undefined}
      onDivision={() => undefined}
      onExperience={value => {
        const changed = draft.experienceBand !== value
        setAnswered(question, { experienceBand: value }, changed && value !== "EXPERIENCED")
      }}
      onFocus={value => setAnswered(question, { trainingFocus: value }, draft.trainingFocus !== value)}
      onMethod={props.onMethod}
      onTemplate={value => setAnswered(question, { selectedDetailedTemplateRef: value })}
      onDays={value => setAnswered(question, { availableDayCount: value })}
      onFrameLength={value => setAnswered(question, { requestedFrameLength: value })}
      onTrainingTime={value => setAnswered(question, { trainingTimePreference: value })}
      onSecondSession={value => setAnswered(question, { secondSessionMode: value })}
      targetRaceDate={props.targetRaceDate}
      deferGeneration
      onTargetRaceDateChange={value => update("targetRaceDate", value)}
      onRaceDate={value => {
        if (value === undefined) update("targetRaceDate", "", "DEFAULT")
        else update("targetRaceDate", value, "USER")
        nextInChapter(chapter, question)
      }}
      onManageRecords={props.onManageRecords}
      onOpenNotationReader={props.onOpenNotationReader}
      onSafety={() => undefined}
      onContinue={() => undefined}
    />
    {question !== "race-date" && <div className="precision-intake__question-actions">
      {isOptional && <button type="button" className="plan-text-action" disabled={disabled} onClick={() => skipQuestion(chapter, question)}>
        {skipLabel(question)}으로 건너뛰기
      </button>}
      {canKeep && <button type="button" className="app-choice-control" disabled={disabled} onClick={() => keepCurrentAndContinue(chapter, question)}>
        현재 값 유지하고 계속
      </button>}
    </div>}
    {question === "experience" && !canKeep && <p className="precision-intake__required">경험은 계획을 만들기 전에 선택해 주세요.</p>}
    {question === "days" && !canKeep && <p className="precision-intake__required">훈련할 날은 계획을 만들기 전에 선택해 주세요.</p>}
  </section>
}

export function PrecisionPlanSummary({ draft, instantEntry, origins, startDate, targetRaceDate, onJump }: {
  readonly draft: Partial<PlanBetaIntake>
  readonly instantEntry?: InstantPlanEntry
  readonly origins: PrecisionPlanOrigins
  readonly startDate?: string
  readonly targetRaceDate?: string
  readonly onJump?: (field: PrecisionPlanField) => void
}) {
  const schedule = draft.personalSchedule
  const rows = [
    { chapter: "records" as const, label: "기록 기준", value: recordBasisLabel(instantEntry) },
    { chapter: "records" as const, label: "목표 종목", value: draft.eventDistanceM === undefined ? "종목 미선택" : `${draft.eventDistanceM}m`, field: "eventDistanceM" as const },
    { chapter: "records" as const, label: "달리기 경험", value: draft.experienceBand ? EXPERIENCE_LABELS[draft.experienceBand].title : "선택 필요", field: "experienceBand" as const },
    { chapter: "records" as const, label: "대회 날짜", value: targetRaceDate || "설정하지 않음", field: "targetRaceDate" as const },
    { chapter: "schedule" as const, label: "시작 날짜", value: startDate || "오늘부터", field: "startDate" as const },
    { chapter: "schedule" as const, label: "달력 길이", value: draft.requestedFrameLength === undefined ? defaultLabel("requestedFrameLength") : `${draft.requestedFrameLength}일`, field: "requestedFrameLength" as const },
    { chapter: "schedule" as const, label: "훈련하는 날", value: draft.availableDayCount === undefined ? "선택 필요" : draft.availableDayCount === "EVERY_DAY" ? "매일" : `${draft.availableDayCount}일`, field: "availableDayCount" as const },
    ...(schedule ? [{ chapter: "schedule" as const, label: "직접 고른 일정", value: scheduleLabel(schedule, draft.secondSessionMode === "RECOVERY_PM_ALLOWED"), field: "personalSchedule" as const }] : []),
    ...(schedule?.otherTrainingDates ? [
      { chapter: "schedule" as const, label: "외부 훈련일", value: externalDates(schedule), field: "personalSchedule" as const },
    ] : []),
    ...(!schedule || schedule.days.some(day => day.slot === "ANY") ? [
      { chapter: "schedule" as const, label: "주 운동 시간", value: draft.trainingTimePreference ? trainingTimeLabel(draft.trainingTimePreference).title : defaultLabel("trainingTimePreference"), field: "trainingTimePreference" as const },
    ] : []),
    ...(!schedule ? [
      { chapter: "schedule" as const, label: "하루 두 번", value: draft.secondSessionMode ? draft.secondSessionMode === "SINGLE_SESSION_ONLY" ? "하루 한 번" : "하루 두 번 가능" : defaultLabel("secondSessionMode"), field: "secondSessionMode" as const },
    ] : []),
    { chapter: "workout" as const, label: "훈련 목적", value: draft.trainingFocus ? ENERGY_INTENT_LABELS[draft.trainingFocus].title.split(" · ")[0] ?? "" : defaultLabel("trainingFocus"), field: "trainingFocus" as const },
    { chapter: "workout" as const, label: "훈련 구성·페이스", value: draft.selectedDetailedTemplateRef === undefined ? defaultLabel("selectedDetailedTemplateRef") : draft.selectedDetailedTemplateRef === null ? "직접 고르지 않음" : "선택한 상세 훈련표", field: "selectedDetailedTemplateRef" as const },
  ]
  return <div className="precision-intake__summary" aria-label="계획 설정과 출처">
    {rows.map(row => {
      const present = row.field === "startDate" ? Boolean(startDate)
        : row.field === "targetRaceDate" ? Boolean(targetRaceDate)
          : row.field !== undefined && draft[row.field as keyof PlanBetaIntake] !== undefined
      const inferredOrigin: PrecisionPlanOrigin | undefined = present ? "RESTORED_ORIGIN_UNKNOWN"
        : row.field === "experienceBand" || row.field === "availableDayCount" ? undefined : "DEFAULT"
      const origin = row.field ? origins[row.field] ?? inferredOrigin : undefined
      return <div className="precision-intake__summary-row" key={row.label}>
      <span>{row.label}</span>
      <strong>{row.value}</strong>
      <small>{row.field ? precisionOriginLabel(origin) : "기존 입력"}</small>
      {onJump && row.field && <button type="button" className="plan-text-action" aria-label={`${row.label} 설정으로 이동`} onClick={() => onJump(row.field)}><Pencil aria-hidden="true" size={14} />수정</button>}
    </div>})}
  </div>
}

function recordBasisLabel(entry: InstantPlanEntry | undefined): string {
  if (!entry || entry.kind === "NO_RECORD") return entry ? `${entry.eventDistanceM}m · 저장 기록 없음` : "기록 기준 확인 필요"
  const prefix = entry.kind === "GOAL_ONLY" ? "목표 기준 · 현재 실력 아님" : "현재 기록"
  const date = entry.kind === "CURRENT_RECORD" ? entry.achievedOn ?? "날짜 미입력" : "목표 기록"
  return `${prefix} · ${entry.eventDistanceM}m · ${formatRecordTime(entry.performanceSeconds)} · ${date}`
}

function defaultLabel(field: keyof typeof QUICK_INTAKE_DEFAULTS): string {
  switch (field) {
    case "requestedFrameLength": return `${QUICK_INTAKE_DEFAULTS.requestedFrameLength}일`
    case "trainingTimePreference": return trainingTimeLabel(QUICK_INTAKE_DEFAULTS.trainingTimePreference).title
    case "secondSessionMode": return "하루 한 번"
    case "trainingFocus": return ENERGY_INTENT_LABELS[QUICK_INTAKE_DEFAULTS.trainingFocus].title.split(" · ")[0] ?? ""
    case "selectedDetailedTemplateRef": return "시간·힘든 정도"
    default: return "기본 설정"
  }
}

function skipLabel(question: PrecisionQuestion): string {
  switch (question) {
    case "race-date": return "날짜 없이 계속"
    case "start-date": return "오늘부터 · 기본값"
    case "frame-length": return `${QUICK_INTAKE_DEFAULTS.requestedFrameLength}일 기본값`
    case "training-time": return `${trainingTimeLabel(QUICK_INTAKE_DEFAULTS.trainingTimePreference).title} 기본값`
    case "two-a-day": return "하루 한 번 · 기본값"
    case "focus": return `${ENERGY_INTENT_LABELS[QUICK_INTAKE_DEFAULTS.trainingFocus].title.split(" · ")[0]} 기본값`
    case "template": return "시간·힘든 정도 · 기본값"
    default: return "기본 설정"
  }
}
