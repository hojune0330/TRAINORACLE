import React from "react"
import { RunProgress } from "../../coach/RunProgress"
import { ArrowLeft, CalendarDays, CircleCheck, ChevronRight, Medal, Moon, Pencil, Sun, Sunrise, TriangleAlert } from "lucide-react"
import { WorkoutSign } from "../../components/WorkoutPicture"
import { catalogPicture } from "../../domain/workout-shape"
import {
  EXPERIENCE_BANDS,
  TRAINING_TIME_PREFERENCES,
} from "@impl/plan-generator/types"
import type {
  ExperienceBand,
  PlannedEnergyIntent,
  SecondSessionMode,
  TrainingTimePreference,
} from "@impl/plan-generator/types"
import { TermHelp } from "../../components/TermHelp"
import { isValidIsoDate, isoShift } from "../../domain/dates"
import { todayISO } from "../../domain/journal-store"
import { COMPETITION_DIVISIONS } from "../../domain/plan-beta-schema"
import type { CompetitionDivision } from "../../domain/plan-beta-schema"
import type { PlanBetaIntake } from "../../domain/plan-beta-store"
import { coachMethods, focusExample, type CoachMethod } from "../../domain/coach-method"
import { MethodMenu } from "./CoachMethodChoice"
import { ExperienceSign } from "./ExperienceSign"
import {
  ENERGY_INTENT_LABELS,
  EXPERIENCE_LABELS,
} from "./labels"
import { PlanChoice as Choice } from "./PlanChoice"
import { IntakeCalendarPeek } from "./IntakeCalendarPeek"
import {
  answeredSummary,
  DIVISION_LABELS,
  STEP_META,
  trainingTimeLabel,
} from "./plan-intake-meta"
import type { IntakeStep as MetaIntakeStep } from "./plan-intake-meta"
import {
  QUICK_STEP_ORDER,
  RECOMMENDED_ANSWERS,
} from "./plan-intake-navigation"
import { resolveDetailedPlanTemplateOptions } from "./plan-template-options"

export type IntakeStep = MetaIntakeStep | "frame-length" | "race-date" | "preview"

type IntakeDraft = Partial<PlanBetaIntake>

type PlanIntakeProps = {
  readonly step: IntakeStep
  readonly motion?: "initial" | "forward" | "backward" | "replace"
  readonly answerActivation?: Pick<React.HTMLAttributes<HTMLElement>, "onClickCapture" | "onKeyDownCapture">
  readonly draft: IntakeDraft
  readonly questionRef?: React.RefObject<HTMLHeadingElement>
  /** Start of the whole question, including Back. Scrolling here never cuts Back off. */
  readonly startRef?: React.RefObject<HTMLElement>
  /** Secondary route shown beside Back, so it stays reachable on every question. */
  readonly navAction?: React.ReactNode
  readonly canGoBack?: boolean
  /** true면 "다듬기"에서 열린 단일 질문 — 달력 미리보기를 숨기고 뒤로 가기 문구를 바꾼다. */
  readonly refining?: boolean
  /** Precision cards collect the date before the shared final safety/generation step. */
  readonly deferGeneration?: boolean
  readonly onBack: () => void
  readonly onGoal: (distanceM: PlanBetaIntake["eventDistanceM"]) => void
  readonly onDivision: (division: CompetitionDivision) => void
  readonly onExperience: (band: ExperienceBand) => void
  readonly onFocus: (focus: PlannedEnergyIntent) => void
  readonly onMethod?: ((method?: CoachMethod) => void) | undefined
  readonly onTemplate: (template: PlanBetaIntake["selectedDetailedTemplateRef"]) => void
  readonly onDays: (days: PlanBetaIntake["availableDayCount"]) => void
  readonly onFrameLength: (length: PlanBetaIntake["requestedFrameLength"]) => void
  readonly onTrainingTime: (preference: TrainingTimePreference) => void
  readonly onSecondSession: (mode: SecondSessionMode) => void
  readonly targetRaceDate?: string
  readonly onTargetRaceDateChange?: (value: string) => void
  readonly onRaceDate?: (targetRaceDate?: string) => void
  readonly onManageRecords: () => void
  readonly onOpenNotationReader: () => void
  readonly onSafety: (
    currentCheck: "NO_KNOWN_RISK" | "REVIEW_REQUIRED",
  ) => void
  readonly onContinue: () => void
  /** "지금까지" 요약 줄을 탭하면 해당 단계로 점프(WORK_ORDER_UX2 §3-1) */
  readonly onJump?: (step: IntakeStep) => void
}
export function PlanIntake({
  step,
  motion = "initial",
  answerActivation,
  draft,
  questionRef,
  startRef,
  navAction,
  canGoBack = true,
  refining = false,
  deferGeneration = false,
  onBack,
  onGoal,
  onDivision,
  onExperience,
  onFocus,
  onMethod,
  onTemplate,
  onDays,
  onFrameLength,
  onTrainingTime,
  onSecondSession,
  targetRaceDate = "",
  onTargetRaceDateChange,
  onRaceDate,
  onManageRecords,
  onOpenNotationReader,
  onSafety,
  onContinue,
  onJump,
}: PlanIntakeProps) {
  const projectionDays = Math.ceil(draft.requestedFrameLength ?? 9)
  const meta = step === "preview"
    ? {
        eyebrow: "확인",
        title: "이대로 계획을 만들까요?",
        copy: "",
        helpTerm: null,
      }
    : step === "frame-length"
    ? {
        eyebrow: "계획 길이",
        title: "며칠짜리 달력을 받을까요?",
        copy: "",
        helpTerm: "plan-frame" as const,
      }
    : step === "race-date"
    ? {
        eyebrow: "대회 날짜",
        title: "대회 날짜가 있나요?",
        copy: "",
        helpTerm: null,
      }
    : step === "days"
    ? { ...STEP_META.days, title: `이번 ${projectionDays}일 중 며칠 훈련할까요?` }
    : STEP_META[step]
  const isQuickStep = (QUICK_STEP_ORDER as readonly IntakeStep[]).includes(step)
  const showQuickAnswers = !refining && isQuickStep
  const quickQuestionNumber = step === "experience" ? 1 : step === "days" ? 2 : step === "safety" ? 3 : null
  const showQuickProgress = showQuickAnswers && draft.eventDistanceM !== undefined && quickQuestionNumber !== null
  const hasSingleChoiceQuestion = step !== "preview" && step !== "race-date"
  const summaryLabels = new Map<IntakeStep, string>(
    answeredSummary(draft)
      .filter(({ step: answeredStep }) => (QUICK_STEP_ORDER as readonly IntakeStep[]).includes(answeredStep)
        && answeredStep !== step)
      .map(({ step: answeredStep, label }) => [answeredStep, label]),
  )
  const answeredSteps = QUICK_STEP_ORDER.flatMap((answeredStep) => {
    const label = summaryLabels.get(answeredStep)
    return label === undefined ? [] : [{ step: answeredStep, label }]
  })
  const detailedTemplates = step === "template" ? resolveDetailedPlanTemplateOptions(draft) : []
  return (
    <section
      ref={startRef}
      className="plan-intake active-stage-content"
      data-flow-direction={motion}
      data-refining={refining ? "true" : undefined}
      aria-labelledby="plan-intake-title"
    >
      {(canGoBack || navAction) && <div className="plan-intake__question-nav">
        {canGoBack && <button className="plan-back" type="button" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={17} />
          {refining ? "계획으로" : "이전"}
        </button>}
        {navAction}
      </div>}
      <div className="plan-heading-row">
        <h1 ref={questionRef} tabIndex={-1} id="plan-intake-title">{meta.title}</h1>
        {/* The note below the body question carries the same help, so it is not offered twice. */}
        {meta.helpTerm !== null && !(step === "safety" && !refining) && <TermHelp term={meta.helpTerm} />}
      </div>
      {showQuickProgress && <div className="plan-intake__quick-progress" aria-live="polite" aria-atomic="true">
        <RunProgress course="intake" current={quickQuestionNumber} />
      </div>}
      {meta.copy && <p className="plan-copy">{meta.copy}</p>}
      {step === "preview" && (
        <>
          <dl className="plan-shape-preview" aria-label="미리보기 기준">
            <div>
              <dt>목표</dt>
              <dd>{eventDistanceLabelSafe(draft.eventDistanceM)}</dd>
            </div>
            <div>
              <dt>경험</dt>
              <dd>
                {draft.experienceBand === undefined
                  ? "아직 선택되지 않음"
                  : EXPERIENCE_LABELS[draft.experienceBand].title}
              </dd>
            </div>
          </dl>
          <button
            className="plan-select-action plan-preview-action"
            type="button"
            disabled={draft.eventDistanceM === undefined || draft.experienceBand === undefined}
            onClick={onContinue}
          >
            계획 만들기
            <ChevronRight aria-hidden="true" size={18} />
          </button>
        </>
      )}
      {step !== "preview" && (
        <div
          {...answerActivation}
          className={`plan-choice-list app-choice-group${(isQuickStep && step !== "days") || step === "division" || step === "focus" ? " plan-choice-list--cards" : ""}${step === "goal" ? " plan-choice-list--goals" : ""}${step === "days" ? " plan-choice-list--days" : ""}`}
          role={hasSingleChoiceQuestion ? "group" : undefined}
          aria-label={step === "goal" ? "계획 종목 선택" : step === "days" ? "운동할 날 선택" : hasSingleChoiceQuestion ? meta.title : undefined}
        >
        {step === "goal" && (
          SUPPORTED_GOAL_ORDER.map((event) => (
            <Choice
              key={event.distanceM}
              title={event.title}
              detail=""
              selected={draft.eventDistanceM === event.distanceM}
              recommended={event.distanceM === RECOMMENDED_ANSWERS.eventDistanceM}
              onClick={() => onGoal(event.distanceM)}
            />
          ))
        )}
        {step === "division" && (
          COMPETITION_DIVISIONS.map((value) => (
            <Choice
              key={value}
              title={DIVISION_LABELS[value].title}
              detail={DIVISION_LABELS[value].detail}
              selected={draft.competitionDivision === value}
              recommended={value === "NO_REGISTERED_DIVISION"}
              onClick={() => onDivision(value)}
            />
          ))
        )}
        {step === "experience" && (
          EXPERIENCE_BANDS.map((value) => (
            <Choice
              key={value}
              title={EXPERIENCE_LABELS[value].title}
              detail=""
              sign={<ExperienceSign band={value} />}
              selected={draft.experienceBand === value}
              onClick={() => onExperience(value)}
            />
          ))
        )}
        {step === "focus" && onMethod && <MethodMenu profile={draft} onChoose={method => {
          onMethod(method)
          onFocus(coachMethods[method].focus)
        }} />}
        {step === "focus" && (
          FOCUS_ORDER.map((value) => (
            <Choice
              key={value}
              title={ENERGY_INTENT_LABELS[value].title}
              detail={ENERGY_INTENT_LABELS[value].detail}
              sign={<FocusSign focus={value} draft={draft} />}
              selected={draft.trainingFocus === value}
              recommended={value === RECOMMENDED_ANSWERS.trainingFocus}
              onClick={() => { onMethod?.(); onFocus(value) }}
            />
          ))
        )}
        {step === "template" && (
          <>
            <Choice
              title="시간·힘든 정도로 받기"
              detail="기록 없이 바로 · 힘든 정도(1~10)와 시간"
              selected={draft.selectedDetailedTemplateRef === null}
              recommended
              onClick={() => onTemplate(null)}
            />
            {detailedTemplates.map((detailedTemplate, index) => (
              <div key={`${detailedTemplate.ref.templateId}@${detailedTemplate.ref.version}`}>
                <Choice
                  title={detailedTemplates.length > 1
                    ? `${detailedTemplate.targetEventDistanceM}m 상세 훈련 ${index + 1}`
                    : `${detailedTemplate.targetEventDistanceM}m 경기 페이스 상세 훈련 포함`}
                  detail={`${detailedTemplate.mainSummary} · 내 기록으로 목표 시간 계산`}
                  selected={draft.selectedDetailedTemplateRef?.templateId === detailedTemplate.ref.templateId
                    && draft.selectedDetailedTemplateRef.version === detailedTemplate.ref.version}
                  onClick={() => onTemplate(detailedTemplate.ref)}
                />
                <details className="plan-detailed-prescription">
                  <summary>준비·정리와 훈련 표기 보기</summary>
                  <p>{detailedTemplate.preparationSummary}</p>
                  <p><code>{detailedTemplate.notation}</code><TermHelp term="training-notation" /></p>
                  <p>현재 기록을 확인한 뒤 주요 훈련 한 번에 적용해요.</p>
                </details>
              </div>
            ))}
            {detailedTemplates.length === 0 && (
              <p className="plan-choice-note" role="status">
                {draft.experienceBand !== "EXPERIENCED"
                  ? "이 경험 범위에는 기록 페이스 훈련표를 직접 고르는 선택지가 없어요. 계획을 만든 뒤 적용된 상세 훈련을 확인할 수 있어요."
                  : "이 종목·목적에는 기록 페이스 훈련표를 직접 고르는 선택지가 없어요. 계획을 만든 뒤 적용된 상세 훈련을 확인할 수 있어요."}
              </p>
            )}
          </>
        )}
        {step === "days" && (
          ([3, 4, 5, 6, "EVERY_DAY"] as const).map((days) => (
            <button
              data-auto-advance
              key={days}
              type="button"
              className="plan-day-choice app-choice-control app-choice-control--answer"
              aria-pressed={draft.availableDayCount === days}
              onClick={() => onDays(days)}
            >{days === "EVERY_DAY" ? "매일" : `${days}일`}</button>
          ))
        )}
        {step === "frame-length" && (
          ([7, 9, 10] as const).map((length) => (
            <Choice
              key={length}
              title={length === 7 ? "7일만 먼저 받기" : `${length}일 계획 받기`}
              detail={length === 7
                ? "이 계획이 끝나면 다음 계획 만들기"
                : "한 번에 받아요"}
              selected={draft.requestedFrameLength === length}
              recommended={length === RECOMMENDED_ANSWERS.requestedFrameLength}
              onClick={() => onFrameLength(length)}
            />
          ))
        )}
        {step === "training-time" && (
          TRAINING_TIME_PREFERENCES.map((preference) => (
            <Choice
              key={preference}
              title={trainingTimeLabel(preference).title}
              detail={trainingTimeLabel(preference).detail}
              sign={TIME_SIGNS[preference]}
              selected={draft.trainingTimePreference === preference}
              recommended={preference === RECOMMENDED_ANSWERS.trainingTimePreference}
              onClick={() => onTrainingTime(preference)}
            />
          ))
        )}
        {step === "two-a-day" && (
          <>
            <Choice
              title="하루 한 번 운동"
              detail="하루에 운동 하나"
              sign={<Sun size={22} />}
              selected={draft.secondSessionMode === "SINGLE_SESSION_ONLY"}
              recommended
              onClick={() => onSecondSession("SINGLE_SESSION_ONLY")}
            />
            <Choice
              title="하루 두 번 운동할게요"
              detail="오전·오후 두 칸. 힘든 훈련은 하나만"
              sign={<><Sun size={20} /><Moon size={20} /></>}
              selected={draft.secondSessionMode === "RECOVERY_PM_ALLOWED"}
              onClick={() => onSecondSession("RECOVERY_PM_ALLOWED")}
            />
          </>
        )}
        {step === "race-date" && (
          <RaceDateChoice
            deferGeneration={deferGeneration}
            value={targetRaceDate}
            onChange={(value) => onTargetRaceDateChange?.(value)}
            onContinueWithoutDate={() => onRaceDate?.()}
            onPreview={() => onRaceDate?.(targetRaceDate)}
          />
        )}
        {step === "safety" && (
          <>
            <Choice
              title="통증은 없고 몸 상태는 평소와 같아요"
              detail=""
              sign={<CircleCheck size={24} />}
              selected={false}
              onClick={() => onSafety("NO_KNOWN_RISK")}
            />
            <Choice
              title="통증·부상·몸 이상이 있거나 잘 모르겠어요"
              detail=""
              sign={<TriangleAlert size={24} data-warn />}
              selected={false}
              onClick={() => onSafety("REVIEW_REQUIRED")}
            />
          </>
        )}
        </div>
      )}
      {step === "safety" && !refining && (
        <p className="plan-choice-note plan-choice-note--muted">
          의료 판단이 아니에요.
          <TermHelp term="review" />
        </p>
      )}
      {showQuickAnswers && answeredSteps.length > 0 && (
        <details className="plan-entry-options plan-intake__answers">
        <summary>고른 답</summary>
        <div className="plan-intake__summary" role="group" aria-label="앞서 선택한 답 수정">
          {answeredSteps.map(({ step: answeredStep, label }) => {
            const question = STEP_META[answeredStep].eyebrow
            return onJump ? (
              <button
                key={answeredStep}
                type="button"
                className="plan-text-action"
                aria-label={`${question} ${label} 답 바꾸기`}
                onClick={() => onJump(answeredStep)}
              >
                {question} · {label}<Pencil aria-hidden="true" size={14} />
              </button>
            ) : <span key={answeredStep} className="plan-intake__summary-answer">{question} · {label}</span>
          })}
        </div>
        </details>
      )}
      {!refining && (step === "goal" || step === "preview") && <IntakeCalendarPeek draft={draft}
        frameLengthDays={draft.requestedFrameLength === 9.5 ? 10 : draft.requestedFrameLength ?? 9} />}
      {step === "goal" && !refining && (
        <div className="plan-support-actions" role="group" aria-label="경기 기록·훈련표 표기">
            <button
              className="plan-text-action plan-records-entry"
              type="button"
              onClick={onManageRecords}
            >
              <Medal aria-hidden="true" size={17} />
              내 경기 기록 관리
            </button>
            <button
              className="plan-text-action plan-notation-entry"
              type="button"
              onClick={onOpenNotationReader}
            >
              훈련표 표기 읽기
            </button>
        </div>
      )}
    </section>
  )
}

const TIME_SIGNS = { MORNING: <Sunrise size={22} />, EVENING: <Moon size={22} />, VARIES: <><Sunrise size={20} /><Moon size={20} /></> } as const satisfies Record<TrainingTimePreference, React.ReactNode>

/** What a kind of training looks like, from one reviewed workout. Not the dose of this plan. */
function FocusSign({ focus, draft: { eventDistanceM, experienceBand } }: { readonly focus: PlannedEnergyIntent; readonly draft: IntakeDraft }) {
  const shape = React.useMemo(() => {
    const workout = focusExample(focus, { ...(eventDistanceM !== undefined && { eventDistanceM }), ...(experienceBand !== undefined && { experienceBand }) })
    return workout && catalogPicture(workout)?.shape
  }, [focus, eventDistanceM, experienceBand])
  return shape ? <WorkoutSign shape={shape} /> : null
}

/** 훈련 종류: "골고루(MIX)"를 맨 앞에. 회복만은 맨 뒤. 값은 그대로. */
const FOCUS_ORDER = [
  "MIXED_INTENT",
  "BASE_INTENT",
  "LT_INTENT",
  "VO2_INTENT",
  "GLY_INTENT",
  "ATP_PC_INTENT",
  "RECOVERY_INTENT",
] as const satisfies readonly PlannedEnergyIntent[]

/** 초보자가 많이 고르는 순서로 정렬: 5km/10km 먼저, 트랙 종목은 뒤로. 값은 그대로. */
const SUPPORTED_GOAL_ORDER = [
  { distanceM: 5000, title: "5000m", detail: "5km · 처음 시작하기 좋아요" },
  { distanceM: 10000, title: "10km", detail: "첫 대회로 많이 골라요" },
  { distanceM: 21097, title: "하프마라톤", detail: "21.1km" },
  { distanceM: 42195, title: "마라톤", detail: "42.2km" },
  { distanceM: 800, title: "800m", detail: "트랙 두 바퀴" },
  { distanceM: 1500, title: "1500m", detail: "트랙 중거리" },
  { distanceM: 3000, title: "3000m", detail: "트랙 중장거리" },
] as const satisfies readonly {
  readonly distanceM: PlanBetaIntake["eventDistanceM"]
  readonly title: string
  readonly detail: string
}[]

function eventDistanceLabelSafe(distanceM: PlanBetaIntake["eventDistanceM"] | undefined): string {
  if (distanceM === undefined) return "아직 선택되지 않음"
  return SUPPORTED_GOAL_ORDER.find((event) => event.distanceM === distanceM)?.title ?? `${distanceM}m`
}

function RaceDateChoice({
  value,
  onChange,
  onContinueWithoutDate,
  onPreview,
  deferGeneration = false,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly onContinueWithoutDate: () => void
  readonly onPreview: () => void
  readonly deferGeneration?: boolean
}) {
  const today = todayISO()
  const validFutureDate = isValidIsoDate(value) && value > today
  const describedBy = value !== "" && !validFutureDate
    ? "plan-race-date-help plan-race-date-error"
    : "plan-race-date-help"

  return (
    <div className="plan-race-date">
      <label htmlFor="plan-target-race-date">
        <span><CalendarDays aria-hidden="true" size={17} /> 목표 경기 날짜</span>
        <input
          id="plan-target-race-date"
          type="date"
          min={isoShift(today, 1)}
          value={value}
          aria-invalid={value !== "" && !validFutureDate}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <small id="plan-race-date-help">
        날짜는 이 화면에서만 쓰고 저장하지 않아요.
      </small>
      {value !== "" && !validFutureDate && (
        <p id="plan-race-date-error" role="alert">
          오늘보다 뒤의 실제 날짜를 골라주세요.
        </p>
      )}
      <div className="plan-race-date__actions">
        <button className="plan-select-action" type="button" onClick={onContinueWithoutDate}>
          {deferGeneration ? "날짜 없이 계속" : "날짜 없이 계획안 보기"}
          <ChevronRight aria-hidden="true" size={18} />
        </button>
        <button
          className="plan-secondary-action"
          type="button"
          disabled={!validFutureDate}
          onClick={onPreview}
        >
          {deferGeneration ? "이 날짜로 계속" : "이 날짜로 배치 미리보기"}
        </button>
      </div>
    </div>
  )
}
