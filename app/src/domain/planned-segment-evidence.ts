import { z } from "zod"
import { splitTime } from "./split-timing"
import { canonicalJsonFingerprint } from "@impl/plan-generator/candidate-identity"
import { resolveCatalogBinding, type CatalogSessionBinding } from "@impl/prescription/catalog-session-binding"
import { compareCatalogPerformance } from "@impl/prescription/all-workout-calculator"
import { plannedSessionLinkSchema, type LinkablePlanSession, type PlannedSessionLink } from "./planned-session-link"
import { splitAverages, type MissingDoseField, type RecoveryChange, type RepetitionComparison, type SplitAverages } from "./planned-repetition-evidence"

export const plannedSegmentEvidenceSchema = z.object({ version: z.literal(1), source: z.literal("SELF_REPORTED"),
  plannedSessionId: z.string().regex(/^sha256:[a-f0-9]{64}$/), sessionContentFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  calculationFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  results: z.array(z.object({ key: z.string().max(300).regex(/^(warmup|main|cooldown):[A-Za-z0-9:_-]+:(WORK|BUILDUP|PREPARATION|RECOVERY):[1-9]\d*$/), distanceM: z.number().finite().positive().max(86400).optional(),
    seconds: z.number().finite().min(0).max(86400).optional(), rpe: z.number().int().min(1).max(10).optional(),
  }).strict().refine(r => r.distanceM !== undefined || r.seconds !== undefined || r.rpe !== undefined)
    .refine(r => r.seconds !== 0 || /:RECOVERY:\d+$/.test(r.key))).min(1).max(1000),
}).strict().refine(v => new Set(v.results.map(r => r.key)).size === v.results.length)
export type PlannedSegmentEvidence = z.infer<typeof plannedSegmentEvidenceSchema>
export function linkedCatalogWorkout(link: PlannedSessionLink, session: LinkablePlanSession) {
  if (canonicalJsonFingerprint("trainoracle.planned-session-content.v1", session) !== link.sessionContentFingerprint) return null
  const p = session.prescription as { kind: string; catalogWorkout?: CatalogSessionBinding }
  return p?.kind === "RPE_TIME_RANGE" && p.catalogWorkout ? resolveCatalogBinding(p.catalogWorkout) : null
}
export function comparePlannedSegments(value: unknown, link: PlannedSessionLink, session: LinkablePlanSession): RepetitionComparison {
  return evaluateSegments(value, link, session)
}

export function fillMissingSegment(
  data: PlannedSegmentEvidence, link: PlannedSessionLink, session: LinkablePlanSession,
  field: MissingDoseField, at: string, value: number,
): PlannedSegmentEvidence | null {
  if (!Number.isFinite(value) || !plannedSessionLinkSchema.safeParse(link).success || !session
    || link.sessionDay !== session.day || link.sessionSlot !== session.slot
    || link.plannedRole !== session.role || link.plannedEnergyIntent !== session.plannedEnergyIntent) return null

  const keys = new Map<MissingDoseField, string>()
  const report = evaluateSegments(data, link, session, keys)
  const key = keys.get(field)
  if (!key || report.missingAt?.[field] !== at) return null

  const column = field === "workDistance" || field === "recoveryDistance" ? "distanceM" : "seconds"
  const results = data.results.slice()
  const index = results.findIndex(row => row.key === key)
  if (index < 0) results.push({ key, [column]: value })
  else results[index] = { ...results[index]!, [column]: value }

  const filled = plannedSegmentEvidenceSchema.safeParse({ ...data, results })
  if (!filled.success || comparePlannedSegments(filled.data, link, session).kind !== "compared") return null
  return filled.data
}

function evaluateSegments(
  value: unknown, link: PlannedSessionLink, session: LinkablePlanSession,
  missingKeys?: Map<MissingDoseField, string>,
): RepetitionComparison {
  const empty: RepetitionComparison = { kind: "unavailable", facts: [], unknowns: ["구간 기록과 당시 훈련의 연결을 먼저 확인해 주세요."], interpretation: "", completeDistanceCount: 0, timedCount: 0, changed: false }
  const parsed = plannedSegmentEvidenceSchema.safeParse(value), plan = linkedCatalogWorkout(link, session)
  if (!parsed.success || !plan || parsed.data.plannedSessionId !== link.plannedSessionId
    || parsed.data.sessionContentFingerprint !== link.sessionContentFingerprint || parsed.data.calculationFingerprint !== plan.fingerprint) return empty
  const comparison = compareCatalogPerformance(plan, parsed.data.results)
  if (!comparison) return empty
  const n = (v: number) => Number(v.toFixed(2))
  const facts = comparison.rows.map(row => {
    const step = plan.steps.find(s => s.key === row.key)!
    const label = `${step.set ? `${step.set}세트 · ` : ""}${step.kind === "RECOVERY" ? "회복" : "운동"} ${step.occurrence}번째 구간`
    if (row.distanceStatus === "missing") return `${label}: 실제 거리가 미기록이라 목표 초와 비교하지 않았어요.`
    if (row.distanceStatus === "different") return `${label}: 계획과 다른 거리예요. 목표 초와 비교하지 않았어요.`
    if (row.timeDifference) return `${label}: 계획 대비 ${n(row.timeDifference.minimum)}${row.timeDifference.minimum === row.timeDifference.maximum ? "" : `~${n(row.timeDifference.maximum)}`}초 차이예요. +는 더 오래, -는 더 짧게예요.`
    return `${label}: 일부 값만 기록되어 시간 비교는 하지 않았어요.`
  })
  const distanceGroups = new Map<string, number[]>()
  const main = plan.steps.filter(s => s.phase === "main" && s.kind === "WORK")
  for (const step of main) {
    if (step.distanceM === null) continue
    const actual = parsed.data.results.find(r => r.key === step.key)
    if (actual?.distanceM !== step.distanceM || actual.seconds === undefined) continue
    const times = distanceGroups.get(step.segmentId) ?? []
    times.push(actual.seconds)
    distanceGroups.set(step.segmentId, times)
  }
  let splits: SplitAverages | undefined
  for (const [id, times] of distanceGroups) {
    const planned = main.filter(s => s.segmentId === id)
    if (times.length < 4 || times.length !== planned.length) continue
    const { distanceM, seconds } = planned[0]!
    if (distanceM === null || !planned.every(s => s.distanceM === distanceM)) continue
    if (main.length === times.length && !plan.unresolved.length && !plan.unavailable.length && seconds &&
      planned.every(s => s.modality === "RUN" && s.seconds?.minimum === seconds.minimum && s.seconds.maximum === seconds.minimum)) {
      const averages = splitAverages(times)
      facts.push(`${distanceM}m 반복: 앞 ${averages.half}회 평균 ${splitTime(averages.first)}초, 뒤 ${averages.half}회 평균 ${splitTime(averages.last)}초예요.`)
      splits = { distanceM, targetSeconds: seconds.minimum, ...averages }
    }
  }
  const changed = comparison.rows.some(row => {
      if (row.distanceStatus === "different") return true
      const step = plan.steps.find(item => item.key === row.key)
      const durationDefinesDose = row.kind === "RECOVERY"
        || step?.phase === "main" && step.kind === "WORK" && step.distanceM === null
      return durationDefinesDose && row.timeDifference !== null
        && (row.timeDifference.minimum > 0 || row.timeDifference.maximum < 0)
    })
  // Time defines the dose for timed work and timed recovery, not for a distance split.
  const recorded = new Map(parsed.data.results.map(row => [row.key, row]))
  let changedRecovery: RepetitionComparison["changedRecovery"]
  const recoveryChanges: RecoveryChange[] = []
  const steps = plan.steps.filter(step => step.phase === "main")
  const counts = new Map<number | null, number>()
  const missingAt: Partial<Record<MissingDoseField, string>> = {}
  const missing = new Set<MissingDoseField>()
  let lastSet: number | null = null
  for (const [index, step] of steps.entries()) {
    const actual = recorded.get(step.key)
    const recovery = step.kind === "RECOVERY"
    const terminal = recovery && index === steps.length - 1
    if (!recovery) {
      lastSet = step.set
      counts.set(step.set, (counts.get(step.set) ?? 0) + 1)
    }
    const count = counts.get(step.set)
    const prefix = step.set === null ? "" : `${step.set}세트 `
    if (recovery && step.seconds && step.seconds.minimum === step.seconds.maximum
      && actual?.seconds !== undefined && actual.seconds !== step.seconds.minimum) {
      const change = { planned: step.seconds.minimum, actual: actual.seconds, ...(terminal ? { terminal: true as const } : {}) }
      changedRecovery ??= change
      const mode = step.modality
      recoveryChanges.push({
        ...change,
        position: terminal ? "마지막 반복 뒤"
          : step.set === null && lastSet !== null ? `${lastSet}세트 뒤`
          : count ? `${prefix}${count}회 뒤` : `${prefix}회복 ${step.occurrence}번째`,
        ...(mode === "JOG" || mode === "STAND" || mode === "WALK" ? { plannedMode: mode } : {}),
      })
    }
    const position = terminal ? "마지막"
      : recovery && step.set === null && lastSet !== null ? `${lastSet}세트 뒤`
      : count ? `${prefix}${count}번째${recovery ? " 뒤" : ""}` : undefined
    const mark = (field: MissingDoseField) => {
      if (!missing.has(field) && position) {
        missingAt[field] = position
        missingKeys?.set(field, step.key)
      }
      missing.add(field)
    }
    if (step.distanceM !== null && actual?.distanceM === undefined)
      mark(recovery ? "recoveryDistance" : "workDistance")
    if ((recovery || step.distanceM === null) && step.seconds !== null && actual?.seconds === undefined)
      mark(!recovery ? "workTime" : step.modality === "JOG" ? "jogTime" : "recoveryTime")
  }
  const incompleteDose = missing.size > 0
  return { kind: "compared", facts, changed, incompleteDose, ...(splits && !changed ? { splits } : {}),
    ...(incompleteDose ? { missingDoseFields: [...missing] } : {}),
    ...(Object.keys(missingAt).length ? { missingAt } : {}),
    ...(changedRecovery ? { changedRecovery } : {}),
    ...(recoveryChanges.length ? { recoveryChanges } : {}),
    unknowns: [`미기록 ${comparison.unrecordedSteps}개 구간은 실패나 0초가 아니에요.`, "코스·회복 방식·당일 상태가 같았는지 별도 확인이 필요해요."],
    interpretation: comparison.interpretation, completeDistanceCount: comparison.rows.filter(r => r.sameDistance && plan.steps.find(s => s.key === r.key)?.distanceM !== null).length,
    timedCount: comparison.rows.filter(r => r.timeDifference !== null).length }
}
