import { ALL_WORKOUT_CATALOG, calculateCatalogWorkout } from "@impl/prescription/all-workout-calculator"
import { catalogDeliveryProfile } from "@impl/prescription/catalog-delivery"
import type { PlanSession } from "@impl/plan-generator/types"
import { SessionSign } from "../../components/WorkoutPicture"
import type { WorkoutTile } from "../../components/WorkoutTiles"
import { isCatalogEnvironmentRequirement } from "../../domain/catalog-schedule-conditions"
import { isoShift, isoToDate, isValidIsoDate } from "../../domain/dates"
import type { PlanBetaIntake } from "../../domain/plan-beta-schema"
import { compactWorkoutName, sessionWorkoutName } from "../../domain/workout-notation"
import { catalogPicture } from "../../domain/workout-shape"
import { sessionSlotLabel } from "./labels"

/** "12/28 월", the way a day is written on every tile. */
export const dayLabel = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))} ${"일월화수목금토"[isoToDate(date).getDay()]}`

/** A dated session: its day, its time and the workout that is there now. */
export function dayTile(session: PlanSession, startDate: string | undefined): WorkoutTile {
  const date = startDate && isValidIsoDate(startDate) ? isoShift(startDate, session.day - 1) : null
  return { value: `${session.day}:${session.slot}`, sign: <SessionSign session={session} />,
    name: date ? dayLabel(date) : `${session.day}일째`,
    amount: sessionSlotLabel(session.slot), said: compactWorkoutName(sessionWorkoutName(session)) }
}

/** A catalog workout as a picture. The size of a dose is never changed here; it is only shown. */
export function catalogTile(id: string, { eventDistanceM, experienceBand }: Pick<PlanBetaIntake, "eventDistanceM" | "experienceBand">): WorkoutTile {
  const entry = ALL_WORKOUT_CATALOG.find(item => item.id === id)!
  const workout = calculateCatalogWorkout(id, { eventDistanceM, experience: experienceBand, availableSeconds: null,
    confirmedRequirements: [...entry.requirements], segmentPaces: [], fiveK: null })
  const picture = workout && catalogPicture(workout)
  return { value: id, name: compactWorkoutName(catalogDeliveryProfile(entry).name), amount: picture?.shape.amount, shape: picture?.shape,
    needs: entry.requirements.some(isCatalogEnvironmentRequirement) ? "장소 확인" : entry.requirements.length ? "경험 확인"
      : picture && !picture.timed ? "시간 정하기" : undefined }
}
