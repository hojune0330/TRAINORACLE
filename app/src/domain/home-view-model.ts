import { thisWeekStats } from "./aggregates"
import type { JournalEntry } from "./journal-schema"
import type { AnalysisJournalEntry } from "./safe-export"
import type { VersionedStoredPlanSession } from "./plan-session-schema"
import type { AdjustedCandidateSession } from "./adjusted-plan-candidate"
import type { SelectedMultiAdjustedPlanV3 } from "./selected-multi-adjusted-plan-content-v3"
import { isoShift, isValidIsoDate } from "./dates"
import { activePlanDateWindow } from "./cumulative-distance"
import { isOtherTrainingDate, isReservedDay, type PersonalSchedule } from "./plan-schedule"
import { bodyPartLabel } from "../components/body-parts"

export type HomeSession = VersionedStoredPlanSession | AdjustedCandidateSession | SelectedMultiAdjustedPlanV3["activePlan"]["sessions"][number]
export type HomePlan = {
  readonly intake: { readonly startDate?: string; readonly eventGroup?: string; readonly personalSchedule?: PersonalSchedule }
  readonly activePlan: {
    readonly frame?: { readonly lengthDays: number; readonly projectionLengthDays?: number }
    readonly sessions: readonly HomeSession[]
  }
  readonly progress?: readonly { readonly sessionDay: number; readonly sessionSlot: "AM" | "PM"; readonly state: string }[]
}

/** A short projection can still store the rest of the canonical 9.5-day frame. */
export function homePlanWindow(plan: HomePlan | null) {
  if (!plan) return null
  const { frame, sessions } = plan.activePlan
  const length = frame?.projectionLengthDays ?? frame?.lengthDays ?? Math.max(0, ...sessions.map(s => s.day))
  const range = activePlanDateWindow(plan.intake.startDate, length)
  if (!range) return null
  return { ...range, dayCount: Math.ceil(length) }
}

function visibleSessions(plan: HomePlan, dayCount: number) {
  return plan.activePlan.sessions.filter(session => session.day >= 1 && session.day <= dayCount
    && !isReservedDay(plan.intake.personalSchedule, session.day))
}
export type NextTraining = {
  readonly date: string
  readonly session: Exclude<HomeSession, { readonly role: "REST" }>
  readonly laterSameDaySession: Exclude<HomeSession, { readonly role: "REST" }> | null
}

export type TrainingHomeViewModel = {
  readonly hasPlan?: boolean
  readonly trainingDays?: readonly HomeTrainingDay[]
  readonly homeMode: "WELCOME" | "TRAINING" | "JOURNAL"
  readonly todayMessage: string
  readonly todayRecordCount: number
  readonly journalSummary: string
  readonly flowSummary: string
  readonly planSummary: string
  readonly analysisSummary: string
  readonly showMinjiPrompt: boolean
  readonly nextTraining: NextTraining | null
  /** 오늘(또는 어제) 수면·심박·체중·통증 한 줄 요약. 값이 없으면 빈 문자열 — 거짓 브리핑 금지(WORK_ORDER_UX2 §2-1). */
  readonly briefing: string
}

export function buildTrainingHomeViewModel(
  entries: readonly JournalEntry[],
  analysisEntries: readonly AnalysisJournalEntry[],
  plan: HomePlan | null,
  today: string,
): TrainingHomeViewModel {
  const visibleEntries = entries.filter((entry) => isValidIsoDate(entry.date) && entry.date <= today)
  const visibleAnalysis = analysisEntries.filter((entry) => isValidIsoDate(entry.date) && entry.date <= today)
  const todayCount = visibleEntries.filter((entry) => entry.date === today).length
  const journalDays = new Set(visibleEntries.map((entry) => entry.date)).size
  const week = thisWeekStats([...visibleAnalysis], today)
  const briefing = buildBriefing(visibleAnalysis, today)
  const nextTraining = nextTrainingFor(plan, today)
  const planDays = homePlanWindow(plan)?.dayCount
  const sessionCount = plan && planDays ? visibleSessions(plan, planDays).length : plan?.activePlan.sessions.length
  const homeMode = entries.length === 0 && plan === null
    ? "WELCOME"
    : plan !== null && nextTraining !== null
      ? "TRAINING"
      : "JOURNAL"

  return {
    hasPlan: plan !== null,
    trainingDays: [trainingDayFor(plan, today), trainingDayFor(plan, isoShift(today, 1))],
    homeMode,
    todayMessage: todayCount === 0
      ? "아직 오늘 기록이 없어요."
      : "오늘 기록을 마쳤어요.",
    todayRecordCount: todayCount,
    journalSummary: visibleEntries.length === 0
      ? "아직 기록이 없어요"
      : `${journalDays}일 · ${visibleEntries.length}개의 기록`,
    flowSummary: "9.5일 주기로 일지 묶어 보기 · 시작일 직접 선택",
    planSummary: plan === null
      ? "저장된 계획 없음 · 계획안 만들기"
      : `저장된 계획 · ${sessionCount}개 일정`,
    analysisSummary: week.sessions === 0
      ? visibleEntries.length === 0
        ? "기록이 쌓이면 변화를 볼 수 있어요"
        : visibleAnalysis.length === 0
          ? "분석에 쓸 직접 입력 기록이 없어요"
          : "이번 주 직접 입력 기록이 없어요"
      : week.distanceKm > 0
        ? `이번 주 ${week.sessions}회 · ${week.distanceKm}km`
        : `이번 주 ${week.sessions}회 · 입력된 거리 없음`,
    // 민지 예시는 기록 전 기대 모습을 보여 주는 온보딩이다. 실제 기록을
    // 하나라도 남긴 뒤에는 내 기록이 첫 화면의 주인공이어야 한다.
    showMinjiPrompt: visibleEntries.length === 0,
    nextTraining,
    briefing,
  }
}

export type HomeTrainingDay = {
  readonly date: string
  readonly teamTraining?: boolean
  readonly sessions: readonly { readonly session: HomeSession; readonly progress: string | null }[]
}

/** A dated reading projection, including rest and every recorded slot. Progress
 * must never remove a planned session from today's or tomorrow's overview. */
export function trainingDayFor(plan: HomePlan | null, date: string): HomeTrainingDay {
  const range = homePlanWindow(plan)
  if (!plan || !range || date < range.startDate || date > range.endDate) return { date, sessions: [] }
  if (isOtherTrainingDate(plan.intake.personalSchedule, date)) return { date, teamTraining: true, sessions: [] }
  return { date, sessions: visibleSessions(plan, range.dayCount)
    .filter(session => isoShift(range.startDate, session.day - 1) === date)
    .sort((a, b) => a.slot.localeCompare(b.slot))
    .map(session => ({ session, progress: plan.progress?.find(item => item.sessionDay === session.day && item.sessionSlot === session.slot)?.state ?? null })) }
}

function nextTrainingFor(plan: HomePlan | null, today: string): NextTraining | null {
  const range = homePlanWindow(plan)
  if (!plan || !range || today > range.endDate) return null

  const planned = visibleSessions(plan, range.dayCount)
    .filter(session => !plan.progress?.some(item => item.sessionDay === session.day && item.sessionSlot === session.slot))
    .flatMap((session) => session.role === "REST"
      ? []
      : [{ date: isoShift(range.startDate, session.day - 1), session }])
    .filter((entry) => entry.date >= today)
    .sort((left, right) => {
      const dateOrder = left.date.localeCompare(right.date)
      if (dateOrder !== 0) return dateOrder
      return left.session.slot.localeCompare(right.session.slot)
    })

  const next = planned[0]
  if (next === undefined) return null
  const laterSameDaySession = planned.find(
    (entry, index) => index > 0 && entry.date === next.date,
  )?.session ?? null
  return { ...next, laterSameDaySession }
}

/**
 * 오늘(또는 어제) 하루 마무리 기록에서 수면·심박·체중·통증을 한 줄로 요약한다.
 *
 * 정직성 원칙(WORK_ORDER_UX2 §2-1): 값이 없는 항목은 렌더링하지 않는다.
 * 어제 기록이 최신이면 그 날짜를 함께 보여준다(어제로 오해하지 않도록).
 * 하루 마무리 기록이 전혀 없으면 빈 문자열 — 홈에서 아무것도 렌더링하지 않는다.
 */
function buildBriefing(
  analysis: readonly AnalysisJournalEntry[],
  today: string,
): string {
  const evening = [...analysis]
    .filter((entry): entry is Extract<AnalysisJournalEntry, { kind: "evening" }> => entry.kind === "evening")
    .filter((entry) => entry.date === today || entry.date === isoShift(today, -1))
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0]
  if (evening === undefined) return ""

  const parts: string[] = []
  if (evening.sleepH > 0) parts.push(`수면 ${evening.sleepH}h`)
  if (evening.restingHr.trim() !== "") parts.push(`심박 ${evening.restingHr}bpm`)
  if (evening.weightKg.trim() !== "") parts.push(`체중 ${evening.weightKg}kg`)
  const painParts = Object.entries(evening.painParts)
    .filter(([, level]) => level > 0)
    .map(([part, level]) => `통증\u00a0${bodyPartLabel(part).replaceAll(" ", "\u00a0")}\u00a0${level}`)
  if (painParts.length > 0) parts.push(painParts.join(", "))
  if (parts.length === 0) return ""

  const where = evening.date === today ? "오늘" : "어제"
  return `${where} 기록 · ${parts.join(" · ")}`
}
