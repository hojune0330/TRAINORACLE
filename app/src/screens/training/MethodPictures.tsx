import { CatalogBoard } from "../../components/WorkoutPicture"
import { coachMethods, methodExample, type CoachMethod } from "../../domain/coach-method"

/** Ways of training side by side, each as one reviewed example. Never a plan for this runner. */
export default function MethodPictures({ methods }: { readonly methods: readonly CoachMethod[] }) {
  return <div className="method-pictures">{methods.map(method => {
    const workout = methodExample(method, {})
    return workout && <CatalogBoard key={method} workout={workout} name={coachMethods[method].label} when="예시" />
  })}</div>
}
