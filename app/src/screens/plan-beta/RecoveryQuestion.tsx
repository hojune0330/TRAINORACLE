import "./record-question.css"

/** Stands where the start action would be. No answer and "not yet" both keep the plan from starting.
 * The two answers look alike on purpose, so the screen does not lean on the athlete to say yes. */
export function RecoveryQuestion({ missed, notReady, onAnswer, onReviewSchedule }: {
  readonly missed: { readonly observedOn: string; readonly slot: "AM" | "PM" }
  readonly notReady: boolean
  readonly onAnswer: (ready: boolean) => void
  readonly onReviewSchedule?: (() => void) | undefined
}) {
  const [, month, day] = missed.observedOn.split("-").map(Number)
  return <section className="record-question" aria-label="회복 확인">
    <p role="status">{notReady
      ? <><strong>아직 시작하지 않아요</strong><span>몸이 회복되면 다시 답해 주세요.{onReviewSchedule && " 시작 날짜를 늦춰도 괜찮아요."}</span></>
      : <><strong>지금은 몸이 회복됐나요?</strong><span>{month}월 {day}일 본운동은 벅차서 못 했어요.</span></>}</p>
    <div>
      <button type="button" className="instant-plan__secondary" onClick={() => onAnswer(true)}>{notReady ? "이제 회복했어요" : "회복했어요"}</button>
      {notReady ? onReviewSchedule && <button type="button" className="instant-plan__secondary" onClick={onReviewSchedule}>날짜 바꾸기</button>
        : <button type="button" className="instant-plan__secondary" onClick={() => onAnswer(false)}>아직 벅차요</button>}
    </div>
  </section>
}
