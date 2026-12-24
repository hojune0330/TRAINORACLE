import type { ReactNode } from "react"
import { AppHeading } from "./AppHeading"
import { ContextualIllustration, type ContextualIllustrationName } from "./ContextualIllustration"

type TrackStartProps = {
  readonly onStart: () => void
  readonly onRecord?: (() => void) | undefined
  readonly onDecorate?: (() => void) | undefined
  readonly children: ReactNode
}

type Stop = { readonly id: string; readonly label: string; readonly name?: string; readonly image: ContextualIllustrationName; readonly go: (() => void) | undefined }

// Drawn in percent, so the line always runs through the stops placed by track-start.css.
const ROUTES = {
  tall: "M-12 97 C 4 97 12 77 31 73 S 70 66 70 49 S 32 42 32 25 C 32 14 60 17 112 11",
  wide: "M-8 96 C 4 96 8 64 21 62 S 38 38 50 38 S 66 62 79 62 S 96 34 108 30",
} as const
const LANES = ["edge", "line", "lane", "line-inner", "lane-inner"] as const
const TREES = [1, 2, 3, 4, 5] as const

/** The very first screen: a running track seen from above, with a stop for each thing there is to do.
    The otter waits at the first stop and hops to whichever one is touched. */
export function TrackStart({ onStart, onRecord, onDecorate, children }: TrackStartProps) {
  const stops: readonly Stop[] = [
    { id: "plan", label: "훈련 계획", image: "plan-notebook", go: onStart },
    { id: "record", label: "운동 기록하기", name: "운동 내용도 기록하기", image: "record-stopwatch", go: onRecord },
    { id: "decorate", label: "일지 꾸미기", image: "decorating-kit-v2", go: onDecorate },
  ]
  return <section className="track-start" aria-labelledby="home-hub-title">
    <AppHeading variant="hero" accent id="home-hub-title" tabIndex={-1} className="sr-only">훈련과 기록</AppHeading>
    <div className="track-start__land" aria-hidden="true">
      {(["tall", "wide"] as const).map(shape => <svg key={shape} className={`track-start__route track-start__route--${shape}`} viewBox="0 0 100 100" preserveAspectRatio="none">
        {LANES.map(lane => <path key={lane} className={`track-start__${lane}`} d={ROUTES[shape]} vectorEffect="non-scaling-stroke" />)}
      </svg>)}
      {TREES.map(tree => <svg key={tree} className="track-start__tree" data-tree={tree} viewBox="0 0 48 60">
        <ellipse className="track-start__shade" cx="26" cy="54" rx="18" ry="5" />
        <path className="track-start__trunk" d="M21 36h6l1 18h-8z" />
        <circle className="track-start__leaf" cx="24" cy="24" r="20" />
        <circle className="track-start__leaf-light" cx="18" cy="17" r="10" />
      </svg>)}
    </div>
    <p className="track-start__question" id="track-start-question">{children}</p>
    <div className="track-start__answers app-choice-group" role="group" aria-labelledby="track-start-question" data-arrow-path>
      {stops.map(({ id, label, name, image, go }) => go && <button type="button" key={id} data-stop={id} aria-label={name} onClick={go}>
        <span className="track-start__disc"><ContextualIllustration image={image} /></span>
        <span className="track-start__label">{label}</span>
      </button>)}
    </div>
    <span className="track-start__otter" aria-hidden="true">
      <img src={`${import.meta.env.BASE_URL}collections/training-companions-v1/otter-run.webp`} alt="" width={320} height={320} draggable={false} />
    </span>
  </section>
}
