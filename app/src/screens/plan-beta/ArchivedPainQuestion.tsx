import React from "react"
import { CircleCheck, RotateCcw, TriangleAlert } from "lucide-react"
import { PlanChoice } from "./PlanChoice"
import { answerArchivedPain, unansweredArchivedPain, type ArchivedPainAnswer } from "../../domain/archived-pain-review"

const dateLabel = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`

/** Asked once per pain mark of an archived plan. The mark itself is never changed. */
export function ArchivedPainQuestion({ onCleared, onStill }: { readonly onCleared: () => void; readonly onStill: () => void }) {
  const [signals, setSignals] = React.useState(unansweredArchivedPain)
  const [failed, setFailed] = React.useState(false)
  const heading = React.useRef<HTMLHeadingElement>(null)
  const latest = signals[0]
  React.useLayoutEffect(() => { heading.current?.focus() }, [latest?.id])
  const answer = (value: ArchivedPainAnswer) => {
    // Feeling well now covers every earlier mark. A mistake is about this one only.
    if (!answerArchivedPain(value === "RECOVERED" ? signals : signals.slice(0, 1), value)) { setFailed(true); return }
    setFailed(false)
    const rest = unansweredArchivedPain()
    if (rest.length) setSignals(rest)
    else onCleared()
  }
  return <section className="plan-intake plan-pain-question" aria-labelledby="plan-pain-question-title">
    <h1 id="plan-pain-question-title" tabIndex={-1} ref={heading}>
      {latest ? dateLabel(latest.date) + "에 통증을 표시했어요" : "몸 상태를 확인해 주세요"}</h1>
    <p className="plan-copy">지금은 어때요?</p>
    <div className="plan-choice-list plan-choice-list--cards app-choice-group">
      <PlanChoice title="지금은 괜찮아요" detail="" sign={<CircleCheck size={24} />} selected={false} onClick={() => answer("RECOVERED")} />
      <PlanChoice title="잘못 눌렀어요" detail="" sign={<RotateCcw size={24} />} selected={false} onClick={() => answer("MISTAKE")} />
      <PlanChoice title="아직 아파요" detail="" sign={<TriangleAlert size={24} data-warn />} selected={false} onClick={onStill} />
    </div>
    {failed && <p role="alert">답을 저장하지 못했어요. 다시 눌러 주세요.</p>}
  </section>
}
