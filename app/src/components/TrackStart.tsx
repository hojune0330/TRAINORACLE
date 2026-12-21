import { ArrowRight, Flag } from "lucide-react"
import type { ReactNode } from "react"
import { AppHeading } from "./AppHeading"

type TrackStartProps = {
  readonly label: string
  readonly onStart: () => void
  readonly coaching?: boolean
  readonly children: ReactNode
}

/** Show a starting line only where the existing flow permits starting a plan. */
export function TrackStart({ label, onStart, coaching, children }: TrackStartProps) {
  return <section className="track-start" aria-labelledby="home-hub-title">
    <img className="track-start__scene" src={`${import.meta.env.BASE_URL}illustrations/track-day-otter.webp`}
      alt="" width={1774} height={887} draggable={false} />
    <div className="track-start__copy">
      {coaching ? <>
        <AppHeading variant="hero" id="home-hub-title" tabIndex={-1}>{children}</AppHeading>
        <p>기록 없이도 괜찮아요.</p>
      </> : <>
        <AppHeading variant="hero" accent id="home-hub-title" tabIndex={-1}>
          <Flag size={15} aria-hidden="true"/>훈련과 기록
        </AppHeading>
        <strong>{children}</strong>
      </>}
      <button className="track-start__go track-control" type="button" onClick={onStart}>
        {label}<ArrowRight size={18} aria-hidden="true"/>
      </button>
    </div>
  </section>
}
