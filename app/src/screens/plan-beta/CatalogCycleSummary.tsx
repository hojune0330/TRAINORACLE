import type { ReactNode } from "react"
import type { CatalogCycleSuccessorRow, CatalogCycleSuccessorSummary } from "../../domain/catalog-cycle-successor"
import { daysDiffer } from "../../domain/coach-decision"
import { notationTime } from "../../domain/workout-notation"
import { trainingDayLabel } from "./labels"

const time = (seconds: number) => notationTime(seconds, "PLAIN")

/** One short sentence for the ordinary results. Anything that needs an answer keeps its full wording. */
function shortReason({ decision, painReview, reviewCount, rows, paceCue, selectedMethod, weekEdited }: CatalogCycleSuccessorSummary) {
  if (!decision || decision.nextQuestion || reviewCount || painReview) return
  if (selectedMethod) return decision.observation + " " + decision.next +
    (selectedMethod.keptEasy && !weekEdited ? " 이지런은 그대로예요." : "")
  if (decision.reason === "WORK_PRIORITY") return decision.observation
  if (decision.action === "KEEP") {
    if (decision.reason === "IN_RANGE") return rows.every(row => row.comparisons.length < 2)
      && new Set(rows.flatMap(row => row.comparisons.map(r => `${r.day}:${r.slot}`))).size < 2
      ? "기록이 한 번뿐이라 같은 양이에요." : "목표에 맞았어요. 이번에도 같은 양이에요."
    if (decision.reason === "ONE_HIGH") return "한 번만 힘들었어요. 이번에도 같은 양이에요."
    if (decision.reason === "REPEATED_ABOVE") return "양은 그대로예요. 조금 천천히 시작해요."
  }
  if (rows.some(row => row.reason === "SHORTER_FOR_TIME")) return "정한 시간에 맞춰 본운동을 줄여요. " + (paceCue ?? "속도는 그대로예요.")
  return decision.action === "REDUCE" ? "지난 훈련이 힘들어서 본운동을 줄여요." : undefined
}

const changed = (row: CatalogCycleSuccessorRow) => row.applied && row.sourceNotation && row.targetNotation
  && row.sourceNotation !== row.targetNotation

function changeText(summary: CatalogCycleSuccessorSummary) {
  if (summary.selectedMethod) return { before: summary.selectedMethod.from, after: summary.selectedMethod.to }
  const { before, proposed } = summary.decision ?? {}
  if (!before?.fixedRepSeconds || !proposed?.fixedRepSeconds) return null
  const text = (dose: typeof before) => `${time(dose.fixedRepSeconds!)}씩 ${dose.repetitions}회`
  return text(before) === text(proposed) ? null : { before: text(before), after: text(proposed) }
}

/** Why the next plan looks this way. Identical work is never listed twice; only a real change shows both sides. */
export function CatalogCycleSummary({ summary, startDate, children }: {
  readonly summary: CatalogCycleSuccessorSummary
  readonly startDate: string
  readonly children?: ReactNode
}) {
  const { decision } = summary
  const differentPaces = !summary.painReview && summary.rows.some(row => row.reason === "DIFFERENT_PACE_REFERENCES")
  const reason = differentPaces ? "같은 훈련에 서로 다른 기록을 썼어요. 날짜별 기준을 확인해 주세요."
    : shortReason(summary) ?? (decision
    ? [decision.observation, decision.nextQuestion ?? decision.next].join(" ") : summary.headline)
  const changes = summary.rows.filter(changed), plain = changeText(summary)
  // Without a decision nothing else on this screen says how the last result changes the next workout.
  const open = !decision || decision.action === "CHECK", days = daysDiffer(summary.dayChanges) || !plain ? summary.dayChanges : undefined
  const cue = open && !summary.painReview && summary.paceCue
  const checks = new Map<string, string[]>()
  for (const row of summary.rows) if (row.status === "REVIEW_REQUIRED" && row.explanation !== reason)
    checks.set(row.explanation, [...checks.get(row.explanation) ?? [], trainingDayLabel(startDate, row.target.day, row.target.slot)])
  return <section aria-label="이전 수행 반영" className="plan-cycle-summary">
    {children}
    <p role="status">{reason}</p>
    {summary.recovery && decision?.reason !== "RECOVERY_CHECK" && <p>벅차서 못 한 본운동이 있어요. 시작하기 전에 몸이 회복됐는지 확인해요.</p>}
    {open && summary.rows.some(row => row.reason === "SHORTER_FOR_TIME") && <p>정한 시간에 맞춰 본운동을 줄여요.</p>}
    {cue && <p>{cue}</p>}
    {days ? <dl className="plan-cycle-summary__change">
      {days.map(item => <div key={`${item.day}-${item.slot}`}><dt>{item.when}</dt><dd>{item.text}</dd></div>)}
    </dl> : changes.length > 0 && <dl className="plan-cycle-summary__change">
      {(plain ? [{ key: "all", ...plain }] : [...new Map(changes.map(row => [`${row.sourceNotation}>${row.targetNotation}`,
        { key: `${row.target.day}-${row.target.slot}`, before: row.sourceNotation, after: row.targetNotation }])).values()])
        .map(item => <div key={item.key}><dt>이전</dt><dd>{item.before}</dd><dt>이번</dt><dd>{item.after}</dd></div>)}
    </dl>}
    {decision?.frameWork && <p>본운동 {decision.frameWork.sessions}일, 회복을 뺀 운동 시간은{" "}
      {time(decision.frameWork.fromSeconds)}에서 {time(decision.frameWork.toSeconds)}으로 줄어요.</p>}
    {decision?.previousChange && !summary.selectedMethod?.restore && <p>{decision.previousChange}</p>}
    {!summary.priority && !summary.priorityOffer && !summary.methodChoice && !summary.selectedMethod &&
      decision?.comparison && <p>{decision.comparison.note}</p>}
    {decision?.nextQuestion && <p>{decision.next}</p>}
    {[...checks].map(([explanation, days]) => <p key={explanation}><strong>{days.join(", ")}</strong> {explanation}</p>)}
    {summary.removedEasyDay && <p>{summary.removedEasyDay}일 차의 가벼운 달리기는 다른 날로 옮기지 않았어요.</p>}
    {summary.movedEasyDay && <p>가벼운 달리기를 {summary.movedEasyDay.from}일 차에서 {summary.movedEasyDay.to}일 차로 옮겼어요. 본운동 날짜는 그대로예요.</p>}
  </section>
}
