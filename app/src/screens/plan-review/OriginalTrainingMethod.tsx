import type { OriginalPlanLookup } from "../../domain/plan-execution-review"
import { AdjustedPrescriptionV3 } from "../plan-beta/AdjustedPrescriptionV3"
import { AdjustedJournalOriginalPlan } from "../journal/AdjustedJournalOriginalPlan"
import { WorkoutBoard } from "../../components/WorkoutPicture"
import { WorkoutBrief } from "../plan-beta/WorkoutBrief"
import "../../components/workout-picture.css"

export function OriginalTrainingMethod({ original, date }: { readonly original: OriginalPlanLookup; readonly date?: string }) {
  if (!("session" in original) || !original.session || original.sourceVerificationPending) return null
  return <section><h3>당시 계획한 훈련</h3>
    {original.kind === "matched" ? <><WorkoutBoard session={original.session} /><WorkoutBrief session={original.session} /></>
      : original.kind === "matched_adjusted" ? <AdjustedJournalOriginalPlan session={original.session} date={date} explanation={original.explanation} presentation="comparison" />
        : <AdjustedPrescriptionV3 session={original.session} date={date} memoState="HISTORICAL" explanation={original.explanation} presentation="comparison" />}
  </section>
}
