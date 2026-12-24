import { canonicalJsonFingerprint } from "../plan-generator/candidate-identity"
import type { WorkoutCatalogEntry } from "./all-workout-calculator"
import type { SequenceNodeV3 } from "./sequence-v3"

// Only original entries without an existing one-step sibling. New methods do not opt in.
const repeatParents = new Set([
  "P-INTRO-MIX-T", "P-RHYTHM-T", "P-RHYTHM-TS", "P-RHYTHM-400", "P-RHYTHM-300", "P-RHYTHM-400-2X6",
  "P-INTRO-MIX-S", "P-BASE-B", "P-LT-S", "P-VO2-2-4", "P-VO2-3", "P-VO2-4", "P-INTRO-VO2-2",
  "P-ATP-A-4", "P-ATP-F", "P-ATP-T", "P-INTRO-ATP-A", "P-INTRO-ATP-T", "P-GLY-D", "P-GLY-S", "P-INTRO-GLY-D",
  "X-BASE-06", "X-BASE-08", "X-REC-02",
  "X-LT-01", "X-LT-02", "X-LT-07", "X-LT-08", "X-LT-09", "X-LT-10",
  "X-VO2-01", "X-VO2-02", "X-VO2-03", "X-VO2-05", "X-VO2-06", "X-VO2-07", "X-VO2-08", "X-VO2-12",
  "X-ATP-01", "X-ATP-02", "X-ATP-03", "X-ATP-04", "X-ATP-05", "X-ATP-07", "X-ATP-08",
  "X-GLY-01", "X-GLY-02", "X-GLY-03", "X-GLY-04", "X-GLY-07", "X-GLY-08",
  "X-MIX-02", "X-MIX-03", "X-MIX-04", "X-MIX-06", "X-MIX-08", "X-MIX-09",
  "X-HILL-01", "X-HILL-02", "X-HILL-03", "X-HILL-04", "X-HILL-05", "X-HILL-06", "X-HILL-07", "X-HILL-10", "X-HILL-11",
  "RP-10000-TIMED", "RP-10000-DISTANCE", "RP-HALF-TIMED", "RP-HALF-DISTANCE", "RP-42195-TIMED", "RP-42195-DISTANCE",
])

function fewerRepeats(node: SequenceNodeV3): SequenceNodeV3 | null {
  if (node.kind !== "group") return null
  const child = node.children.length === 1 && node.children[0]
  if (child && child.kind === "group" && child.repeatCount >= 3)
    return { ...node, children: [{ ...child, repeatCount: child.repeatCount - 1 }] }
  return node.repeatCount >= 3 ? { ...node, repeatCount: node.repeatCount - 1 } : null
}

// Section 14.4: change the work node, never the session budget or the recovery.
function shorterTempo(id: string, node: SequenceNodeV3): SequenceNodeV3 | null {
  const split = id === "P-LT-B-480"
  if (node.kind !== "group" || node.repeatCount !== (split ? 2 : 1) || node.children.length !== 1
    || node.recoveryBetweenRepeats.length !== (split ? 1 : 0) || node.recoveryAfter.length) return null
  const rest = node.recoveryBetweenRepeats[0]
  if (split && (rest?.mode !== "JOG" || rest.seconds !== 60)) return null
  const child = node.children[0]
  if (child?.kind !== "segment" || child.role !== "WORK" || child.repeatCount !== 1
    || child.work.kind !== "duration" || child.work.durationSeconds !== (split ? 480 : 1200)
    || child.recoveryBetweenRepeats.length || child.recoveryAfter.length) return null
  return { ...node, children: [{ ...child, work: { ...child.work, durationSeconds: split ? 420 : 1080 } }] }
}

export function lowerDoseEntries(parent: WorkoutCatalogEntry): WorkoutCatalogEntry[] {
  const timed = parent.id === "P-LT-C" || parent.id === "P-LT-B-480"
  if (!parent.sequence || parent.hold || !parent.reviewRef || !(repeatParents.has(parent.id) || timed)) return []
  const { sequence, fingerprint, version, reviewRef: _ref, ...base } = parent
  const index = sequence.main.findIndex(node => node.kind === "group")
  const node = sequence.main[index]
  const lower = node && (timed ? sequence.main.length === 1 && shorterTempo(parent.id, node) : fewerRepeats(node))
  if (!lower) return []
  const id = parent.id + "-LOWER"
  const race = parent.id.startsWith("RP-")
  const original = {
    ...base, id, sourceFingerprint: fingerprint,
    name: parent.name.split(" \u00b7 ")[0] + " (감량)",
    sequence: { ...sequence, id, main: sequence.main.map((part, i) => i === index ? lower : part) },
    explanation: { ...parent.explanation,
      work: race ? "같은 종목의 기준 페이스를 유지하고 반복을 한 번 줄여요." : parent.explanation.work,
      limitations: [...parent.explanation.limitations, "원본에서 운동량만 줄인 구성이에요. 개인별 효과를 검증한 수치는 아니에요."] },
  }
  const entry = { ...original, version, reviewRef: "specs/reconstruct/PLAN_CYCLE_RESPONSE_AND_ADAPTATION_CONTRACT.md#" + (timed ? "144" : "143") }
  return [{ ...entry, fingerprint: race
    ? canonicalJsonFingerprint("trainoracle.same-event-race-pace.v1", entry)
    : canonicalJsonFingerprint("trainoracle.all-workout-catalog.v1", original) }]
}
