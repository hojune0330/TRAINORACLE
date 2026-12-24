import type { ReactNode } from "react"
import { AppHeading } from "./AppHeading"
import { ContextualIllustration } from "./ContextualIllustration"

type TrackStartProps = {
  readonly onStart: () => void
  readonly onRecord?: (() => void) | undefined
  readonly children: ReactNode
}

/** The very first screen: one question from the otter and its answers. Shown only where a plan may start. */
export function TrackStart({ onStart, onRecord, children }: TrackStartProps) {
  return <section className="track-start" aria-labelledby="home-hub-title">
    <div className="track-start__view">
      <img className="track-start__scene" src={`${import.meta.env.BASE_URL}illustrations/track-day-otter.webp`}
        alt="" width={1774} height={887} draggable={false} />
    </div>
    <div className="track-start__talk">
      <AppHeading variant="hero" accent id="home-hub-title" tabIndex={-1} className="sr-only">훈련과 기록</AppHeading>
      <p className="track-start__bubble" id="track-start-question">{children}</p>
      <div className="track-start__answers app-choice-group" role="group" aria-labelledby="track-start-question">
        <button type="button" data-category="training" onClick={onStart}>
          <ContextualIllustration image="plan-notebook" />훈련 계획
        </button>
        {onRecord && <button type="button" data-category="record" aria-label="운동 내용도 기록하기" onClick={onRecord}>
          <ContextualIllustration image="record-stopwatch" />운동 기록하기
        </button>}
      </div>
    </div>
  </section>
}
