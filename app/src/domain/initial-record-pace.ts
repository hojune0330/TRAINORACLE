import type { PlanGenerationSuccess, PlanSession } from "@impl/plan-generator/types"
import { canonicalPaceDistance, catalogRecordPaceModel } from "@impl/prescription/record-pace"
import { ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import type { AthleteRecord } from "./athlete-records"
import { derivePaceRecordOptions } from "./pace-record-options"
import { deriveRecordCurrentness } from "./pace-target-evidence"
import { isoToDate } from "./dates"
import { createSegmentRecordReference, recordPaceSegments } from "./catalog-pace-reference"
import { replaceCandidateCatalogWorkout } from "./catalog-plan-binding"
import type { PlanBetaIntake } from "./plan-beta-store"
import { scheduleProblem, scheduleTimeProblems } from "./plan-schedule"

type TimeFit = { day: number; slot?: "AM" | "PM"; limitSeconds: number; requiredSeconds: number }

export function canOfferRecordPace(session: PlanSession): boolean {
  const inputs = session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout?.inputs : undefined
  return session.role === "QUALITY" && !!inputs && !inputs.fiveK && !inputs.paceReferences?.length
    && !inputs.segmentPaces.length && !inputs.segmentSeconds?.length
}

/** A new draft offer only. Existing explicit choices and unreviewed mappings are never overwritten. */
export function prepareInitialRecordPaces(generated: PlanGenerationSuccess, records: readonly AthleteRecord[], today: string,
  selectedRecordId?: string, intake?: PlanBetaIntake) {
  const available = records.filter(record => record.verificationState !== "UNVERIFIED")
  const choose = (event: number) => {
    const choices = derivePaceRecordOptions(available, event, today)
    const id = selectedRecordId ?? choices.recommendedRecordId
    const record = choices.options.find(option => option.sourceSnapshot.id === id)?.sourceSnapshot
    if (!record || records.filter(row => row.id === record.id).length !== 1) return null
    if (record.purpose !== "RACE_GOAL" && deriveRecordCurrentness(record, isoToDate(today)) !== "CURRENT") return null
    return available.find(row => row.id === record.id) ?? null
  }
  const fiveK = choose(5000)
  const event = canonicalPaceDistance(generated.candidates[0].eventDistanceM)
  const raceRecord = [10000, 21097.5, 42195].includes(event) ? choose(event) : null
  if (!fiveK && !raceRecord) return null
  const limited = raceRecord && intake?.personalSchedule?.days.some(day =>
    day.maxMinutes !== undefined || day.amMaxMinutes !== undefined || day.pmMaxMinutes !== undefined) ? intake : null
  let next = generated
  const timeFits: TimeFit[] = []
  const changed: { day: number; slot: "AM" | "PM" }[] = []
  const durationChanges: { day: number; slot: "AM" | "PM"; before: { minimum: number; maximum: number }; after: { minimum: number; maximum: number } }[] = []
  const used = new Map<string, AthleteRecord>()
  let longerDuration = false
  for (const session of generated.candidates[0].sessions) {
    const binding = session.prescription.kind === "RPE_TIME_RANGE" ? session.prescription.catalogWorkout : undefined
    if (!binding || !canOfferRecordPace(session)) continue
    const record = raceRecord && session.plannedEnergyIntent === "MIXED_INTENT" ? raceRecord : fiveK
    if (!record) continue
    const ids = record === raceRecord ? ALL_WORKOUT_CATALOG.filter(entry => entry.id.startsWith("RP-")
      && entry.eventDistances.some(distance => canonicalPaceDistance(distance) === event)
      && entry.experience.includes(binding.inputs.experience)).map(entry => entry.id) : [binding.catalogId]
    const alternatives = ids.flatMap(id => {
      const references = recordPaceSegments(id, binding.inputs).flatMap(segment => {
        const model = catalogRecordPaceModel(segment.intent, record.eventDistanceM, segment.referenceEventDistanceM)
        return model ? [createSegmentRecordReference(segment.segmentId, record, today, model)] : []
      })
      if (!references.length) return []
      const inputs = { ...binding.inputs, paceReferences: references }
      const within = replaceCandidateCatalogWorkout(next, session, id, inputs, false)
      // Only a visible, unaccepted first draft can offer a longer inherited structure.
      const result = within ?? (record === raceRecord ? replaceCandidateCatalogWorkout(next, session, id, inputs, true) : null)
      // Other dates may still receive their own replacement later in this preview.
      const problems = result && limited && record === raceRecord ? result.candidates.flatMap(candidate =>
        scheduleTimeProblems(limited, candidate.sessions).filter(problem => problem.day === session.day)) : []
      const changedSession = result?.candidates[0].sessions.find(row => row.day === session.day && row.slot === session.slot)
      return result ? [{ result, problems, longer: !within,
        distanceFormat: id.endsWith("DISTANCE"),
        maximum: changedSession?.prescription.kind === "RPE_TIME_RANGE" ? changedSession.prescription.durationMinutes.maximum : Infinity }] : []
    }).sort((a, b) => Number(a.longer) - Number(b.longer) || Number(b.distanceFormat) - Number(a.distanceFormat) || a.maximum - b.maximum)
    const replacement = alternatives.find(option => !option.problems.length)
    if (!replacement) continue
    // A shared replacement can be forced by either draft. Keep the actual failing budget.
    const problem = alternatives[0]?.problems.find(p => p.kind === "TIME")
    if (problem && problem.limitSeconds !== undefined && problem.requiredSeconds !== undefined) {
      const { day, slot, limitSeconds, requiredSeconds } = problem
      timeFits.push({ day, ...(slot ? { slot } : {}), limitSeconds, requiredSeconds })
    }
    next = replacement.result
    longerDuration ||= replacement.longer
    const updated = next.candidates[0].sessions.find(row => row.day === session.day && row.slot === session.slot)
    if (session.prescription.kind === "RPE_TIME_RANGE" && updated?.prescription.kind === "RPE_TIME_RANGE") {
      const before = session.prescription.durationMinutes
      const after = updated.prescription.durationMinutes
      if (before.minimum !== after.minimum || before.maximum !== after.maximum) {
        durationChanges.push({ day: session.day, slot: session.slot, before: { ...before }, after: { ...after } })
      }
    }
    used.set(record.id, record)
    changed.push({ day: session.day, slot: session.slot })
  }
  const selected = [...used.values()]
  if (limited && raceRecord && used.has(raceRecord.id)
    && next.candidates.some(candidate => scheduleProblem(limited, candidate.sessions))) return null
  const evidence: { timeFits?: readonly TimeFit[] } = timeFits.length ? { timeFits } : {}
  return changed.length ? { record: selected[0]!, records: selected, generated: next, changed, longerDuration, durationChanges, ...evidence } : null
}
