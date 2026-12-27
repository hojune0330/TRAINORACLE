import { useLayoutEffect, useRef } from "react"
import type { PlanGenerationSuccess } from "@impl/plan-generator/types"
import { sameStoredContent, type PlanBetaIntake, type PlanBetaStateV3 } from "../../domain/plan-beta-schema"
import { localJournalScopeGeneration } from "../../domain/account/local-journal-ownership"
import { captureCoachScope } from "../../domain/coach-scope"
import { catalogCycleDraftSourceStillCurrent, type CatalogCycleDraftContext } from "../../domain/catalog-cycle-draft"
import { archivedFocusReview, evaluatePlanSafety, matchesCyclePreview } from "../../domain/plan-beta-flow"
import { readPlanBetaStateFromStorage } from "../../domain/plan-beta-store"
import { watchCoachInputs } from "../../hooks/watchCoachInputs"
import { canRequestCoachHistory } from "../../hooks/useCoachingRead"

type Reason = "COACH_ACCESS_REQUIRED" | "CYCLE_EVIDENCE_CHANGED" | "RECENT_JOURNAL_REQUIRES_REVIEW" | "STALE_BASE"
  | NonNullable<ReturnType<typeof archivedFocusReview>>
type Review = {
  readonly predecessor: PlanBetaStateV3 | null
  readonly context: CatalogCycleDraftContext | null
  readonly plan: PlanGenerationSuccess | null
  readonly racePreview: boolean
  readonly intake: PlanBetaIntake | null
  readonly writing: boolean
  readonly invalidate: (reason: Reason) => void
}

/** Watch the request, including a temporary trip back to an intake question.
 * A journal correction must invalidate the old draft, not the athlete's input. */
export function useCoachPreview(review: Review) {
  const live = useRef(review)
  live.current = review
  useLayoutEffect(() => {
    const generation = localJournalScopeGeneration()
    const refresh = () => {
      const { predecessor, context, plan, racePreview, intake, writing, invalidate } = live.current
      if (!predecessor && !plan && !racePreview) return
      if (generation !== localJournalScopeGeneration()) return invalidate("COACH_ACCESS_REQUIRED")
      if (predecessor && !canRequestCoachHistory()) return invalidate("COACH_ACCESS_REQUIRED")
      // PENDING suspends the confirmed snapshot, never the consent check.
      if (writing) return
      if (!plan && !racePreview) return
      const safety = evaluatePlanSafety("NO_KNOWN_RISK")
      if (safety.kind === "blocked") return invalidate(safety.code === "CYCLE_EVIDENCE_UNAVAILABLE"
        ? safety.code : "RECENT_JOURNAL_REQUIRES_REVIEW")
      if (intake && intake.trainingFocus !== predecessor?.intake.trainingFocus) {
        const reason = archivedFocusReview(intake)
        if (reason) return invalidate(reason)
      }
      if (!predecessor || !context || !plan || !intake) return
      if (!captureCoachScope()) return invalidate("COACH_ACCESS_REQUIRED")
      const current = readPlanBetaStateFromStorage()
      if (current.kind !== "loaded" || !sameStoredContent(current.state, predecessor)) return invalidate("STALE_BASE")
      if (!matchesCyclePreview(context, plan, intake) || !catalogCycleDraftSourceStillCurrent(predecessor, context)) {
        invalidate("CYCLE_EVIDENCE_CHANGED")
      }
    }
    return watchCoachInputs(refresh)
  }, [])
}
