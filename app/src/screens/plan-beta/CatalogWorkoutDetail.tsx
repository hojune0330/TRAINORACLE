import { BINDABLE_WORKOUT_CATALOG, calculatedWorkoutSequence, verifyCalculatedWorkout, type CalculatedWorkout } from "@impl/prescription/all-workout-calculator"
import { PrescriptionStructureV3 } from "./PrescriptionStructureV3"
import type { SequenceNodeV3 } from "@impl/prescription/sequence-v3"
import { notationNumber, notationTime, notationDistance, notationEffort } from "../../domain/workout-notation"
import type { PlannedEnergyIntent } from "@impl/plan-generator/types"
import { formatPaceSeconds } from "@impl/prescription/record-pace"
import { conciseReviewedEffortCue } from "./workout-notation-presentation"
import { CatalogBoard } from "../../components/WorkoutPicture"
import { CatalogBrief } from "./WorkoutBrief"
import { catalogPrescriptionBasis } from "../../domain/prescription-basis"
import { catalogDeliveryProfile } from "@impl/prescription/catalog-delivery"

const intents: Record<string, PlannedEnergyIntent> = { BASE: "BASE_INTENT", LT: "LT_INTENT", VO2: "VO2_INTENT", GLY: "GLY_INTENT",
  "ATP-PC": "ATP_PC_INTENT", MIX: "MIXED_INTENT", REC: "RECOVERY_INTENT" }

/** Equal steps in a row are written once with their count. For reading only: the times stay the same. */
function foldRepeats(nodes: readonly SequenceNodeV3[]): readonly SequenceNodeV3[] {
  const work = ({ id: _id, recoveryAfter: _after, ...rest }: SequenceNodeV3) => JSON.stringify(rest)
  const single = (node: SequenceNodeV3) => node.kind === "segment" && node.repeatCount === 1
  const folded: SequenceNodeV3[] = []
  for (let start = 0; start < nodes.length;) {
    const first = nodes[start]!
    let end = start + 1
    while (single(first) && end < nodes.length && work(nodes[end]!) === work(first)
      && JSON.stringify(nodes[end - 1]!.recoveryAfter) === JSON.stringify(first.recoveryAfter)) end++
    folded.push(end - start === 1 ? first : { ...first, repeatCount: end - start,
      recoveryBetweenRepeats: first.recoveryAfter, recoveryAfter: nodes[end - 1]!.recoveryAfter })
    start = end
  }
  return folded
}

export function CatalogWorkoutDetail({ workout, evidence = false }: { readonly workout: CalculatedWorkout; readonly evidence?: boolean }) {
  const entry = BINDABLE_WORKOUT_CATALOG.find(e => e.id === workout.catalogId)!
  const sequence = calculatedWorkoutSequence(workout)
  if (evidence) return <div className="session-explanation__sequence">
    <section><h3>훈련 목적</h3><p>{catalogDeliveryProfile(entry).purpose}</p></section>
    <section><h3>목표 강도의 기준</h3><p>{catalogPrescriptionBasis(workout)}</p></section>
    <details><summary>구성·회복의 이유</summary>
      <p>{entry.explanation.purpose}</p>
      <section><h3>이렇게 나눈 이유</h3><p>{entry.explanation.work}</p></section>
      <section><h3>회복을 둔 이유</h3><p>{entry.explanation.recovery}</p></section>
    </details>
    <details><summary>기대·한계와 일지에서 확인할 것</summary>
      <section><h3>기대할 점</h3><p>{entry.explanation.expected}</p></section>
      <section><h3>부담</h3><p>{entry.explanation.tradeoff}</p></section>
      <section><h3>일지에서 확인할 것</h3><p>{entry.explanation.observation}</p></section>
      <section><h3>적용의 한계</h3><ul>{entry.explanation.limitations.map(text => <li key={text}>{text}</li>)}</ul></section>
    </details>
    <details><summary>에너지 공급</summary><p>{entry.explanation.energySupply}</p></details>
    <details><summary>사용한 기록과 출처</summary>
      {workout.unresolved.includes("RECORD_NOT_CURRENT") && <p>오래된 경기 기록은 이번 참고 페이스 계산에 사용하지 않았어요.</p>}
      <p>{workout.steps.some(s => s.referenceRecordId) ? "각 구간에 표시한 경기 기록 또는 목표를 페이스 계산에 사용했어요. 다른 구간이나 회복 시간을 기록에 맞춰 자동으로 늘리지는 않았어요." : "선택한 목적·경험 수준과 훈련 구성을 사용했어요. 개인 경기 기록으로 페이스를 계산하지는 않았어요."}</p>
      <p>연구·코칭 자료를 바탕으로 구성한 훈련안이에요. 자료에 이 숫자의 훈련이 그대로 실렸다는 뜻은 아니에요.</p>
      <ul>{entry.sourceRefs.filter(ref => ref.startsWith("https://")).map((ref, index) => <li key={ref}><a href={ref} target="_blank" rel="noreferrer">근거 자료 {index + 1}</a></li>)}</ul>
    </details>
  </div>
  const targets = workout.steps.filter(s => s.phase === "main" && s.kind !== "RECOVERY")
    .filter((s, i, all) => all.findIndex(other => other.segmentId === s.segmentId) === i)
  const timedDistanceRecoveries = workout.steps.filter(s => s.kind === "RECOVERY" && s.distanceM !== null && s.seconds !== null)
    .filter((s, i, all) => all.findIndex(other => other.segmentId === s.segmentId) === i)
  // The exact reviewed time-only cue is already in the concise notation and
  // both named disclosures. Keep other instructions, targets and warnings visible.
  const detailTargets = sequence ? targets.filter(s => s.distanceM !== null || s.referenceRecordId != null
    || conciseReviewedEffortCue(s.instruction) === null) : targets
  return <div className="catalog-detail coach-brief__detail">
    <CatalogBoard workout={workout} name={catalogDeliveryProfile(entry).name} />
    <CatalogBrief workout={workout} />
    {/* Words that are not the reviewed ones, such as an added warning, are never left behind a closed line. */}
    <details open={!verifyCalculatedWorkout(workout)}><summary>구간 모두 보기</summary>
    <p>{workout.totals.workOccurrences}개 운동 구간{workout.totals.mainDistanceM !== null ? ` · 본운동 ${notationDistance(workout.totals.mainDistanceM)}` : ""}</p>
    {sequence && <PrescriptionStructureV3 sequence={{ ...sequence, warmup: foldRepeats(sequence.warmup), main: foldRepeats(sequence.main),
      cooldown: foldRepeats(sequence.cooldown) }} intent={intents[entry.family]} compact collapseSupport hideTotals />}
    {detailTargets.length > 0 && <dl>{detailTargets.map(s => <div key={s.segmentId}>
      <dt>{s.distanceM !== null ? notationDistance(s.distanceM) : s.seconds ? notationTime(s.seconds.minimum, "PLAIN") : "운동 구간"}</dt>
      <dd>{s.distanceM !== null && s.seconds ? s.referenceRecordId
        ? `${formatPaceSeconds(s.seconds.minimum)}${s.seconds.minimum === s.seconds.maximum ? "" : `~${formatPaceSeconds(s.seconds.maximum)}`} · `
        : `${notationNumber(s.seconds.minimum)}${s.seconds.minimum === s.seconds.maximum ? "" : `~${notationNumber(s.seconds.maximum)}`}초 · ` : ""}{notationEffort(s.instruction, "PLAIN")}</dd>
    </div>)}</dl>}
    </details>
    {workout.inputs.paceReferences?.map(reference => <p key={reference.segmentId}>
      기준: {reference.eventDistanceM === 21097.5 ? "하프" : `${reference.eventDistanceM}m`} {formatPaceSeconds(reference.performanceSeconds)} · {reference.kind === "GOAL" ? "목표" : reference.achievedOn ?? "날짜 미입력 실제 기록"}
    </p>)}
    {!!workout.inputs.paceReferences?.length && <details><summary>기준 기록·계산식</summary>
      {workout.inputs.paceReferences.map(reference => {
        const step = targets.find(target => target.segmentId === reference.segmentId)
        return <div key={reference.segmentId}>
          <p>{reference.model === "RACE_AVERAGE_V1" ? `경기 평균 페이스: ${reference.performanceSeconds}초 ÷ ${reference.eventDistanceM}m × 1,000m`
            : `5km 평균 페이스에 마일당 24~30초를 더한 참고 범위예요. 측정한 개인 역치는 아니에요.`}</p>
          {step?.distanceM && step.seconds && <p>반올림 전 구간 시간: {step.seconds.minimum}{step.seconds.minimum === step.seconds.maximum ? "" : `~${step.seconds.maximum}`}초</p>}
          {!step?.distanceM && <p>표시된 운동 시간은 유지해요. 페이스를 거리 목표로 바꾸지 않아요.</p>}
          <small>기록 확인일 {reference.evaluatedOn} · {reference.model}</small>
        </div>
      })}
    </details>}
    {timedDistanceRecoveries.length > 0 && <dl>{timedDistanceRecoveries.map(s => <div key={s.segmentId}>
      <dt>거리 회복 · {notationDistance(s.distanceM!)}</dt><dd>{s.instruction}</dd>
    </div>)}</dl>}
    {!workout.totals.seconds && <p>구간 시간을 정하면 총시간을 보여드려요.</p>}
  </div>
}
