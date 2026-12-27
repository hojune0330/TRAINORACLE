import { beforeEach, expect, it } from "vitest"
import { initializeCanonicalJournalFixture } from "../test/canonical-journal-fixture"
import { sessionLabel } from "../screens/plan-beta/labels"
import { eventGroupForDistance, SUPPORTED_PLAN_EVENTS, withQuickDefaults } from "../screens/plan-beta/plan-intake-navigation"
import { plannedCalendarTone } from "./calendar-training-presentation"
import { EXAMPLE_CYCLE, EXAMPLE_EASY, EXAMPLE_WORKOUT } from "./example-cycle"
import { generatePlanFromDraft } from "./plan-beta-flow"
import { sessionPicture } from "./workout-shape"

beforeEach(async () => { localStorage.clear(); await initializeCanonicalJournalFixture() })

it.each(SUPPORTED_PLAN_EVENTS.map(event => event.distanceM))("shows exactly what the engine returns for %im without a record", eventDistanceM => {
  const result = generatePlanFromDraft(withQuickDefaults({ eventDistanceM, eventGroup: eventGroupForDistance(eventDistanceM),
    experienceBand: "DEVELOPING", availableDayCount: 4 }), "NO_KNOWN_RISK")
  if (result.kind !== "generated") throw Error(`Expected a cycle, got ${result.kind}`)
  const sessions = result.generated.candidates[0]!.sessions
  expect([...sessions].sort((a, b) => a.day - b.day).map(plannedCalendarTone)).toEqual(EXAMPLE_CYCLE)
  const main = sessions.find(session => session.day === EXAMPLE_WORKOUT.day)!
  expect(sessionLabel(main)).toBe(EXAMPLE_WORKOUT.name)
  expect(sessionPicture(main)?.shape).toEqual(EXAMPLE_WORKOUT.shape)
  expect(sessionPicture(sessions.find(session => session.day === 1)!)?.shape).toEqual(EXAMPLE_EASY)
})
