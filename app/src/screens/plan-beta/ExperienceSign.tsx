import { EXPERIENCE_BANDS, type ExperienceBand } from "@impl/plan-generator/types"
import { WorkoutSign } from "../../components/WorkoutPicture"

/** How used to planned running: one, two or three steps. Says nothing about how hard to train. */
export function ExperienceSign({ band }: { readonly band: ExperienceBand }) {
  return <WorkoutSign shape={{ bars: EXPERIENCE_BANDS.map((_, index) => ({ part: index <= EXPERIENCE_BANDS.indexOf(band) ? "work" : "ready", seconds: 1, effort: 4 + index * 3 })),
    amount: null, breaks: [], warmup: null, cooldown: null, complete: true }} />
}
