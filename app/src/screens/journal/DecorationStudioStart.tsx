import React from "react"
import { CalendarDays, Check, ChevronRight, PenLine, RefreshCw } from "lucide-react"
import { textInkColor } from "../../domain/decorations"
import type { DecorationCatalogItem, TextInkId } from "../../domain/decorations"
import "./studio-canvas.css"

// A sample has no date or ownership data. It cannot be used as a saved page.
export type StudioSample = {
  readonly paper?: DecorationCatalogItem
  readonly picture?: DecorationCatalogItem | null
  readonly sticker?: DecorationCatalogItem
  readonly tape?: DecorationCatalogItem
  readonly ink?: TextInkId
}

export function withSampleMaterial(sample: StudioSample, item: DecorationCatalogItem): StudioSample {
  switch (item.category) {
    case "THEME": return { ...sample, paper: item }
    case "AVATAR": return { ...sample, picture: item }
    case "TAPE": return { ...sample, tape: item }
    case "INK": return { ...sample, ink: "TEXT_INK_NAVY" }
    default: return { ...sample, sticker: item }
  }
}

type StartProps = {
  readonly items: readonly DecorationCatalogItem[]
  readonly themeId: string
  readonly sample: StudioSample
  readonly onSample: (sample: StudioSample) => void
  readonly onCalendar?: (() => void) | undefined
  readonly onWrite?: (() => void) | undefined
}

const sampleRunners = [
  { file: "otter-run", label: "달리는 수달" },
  { file: "cat-run", label: "달리는 고양이" },
  { file: "bear-run", label: "달리는 곰" },
] as const

// The example is local artwork, never a journal entry, purchase or equipment change.
export function DecorationStudioStart({ items, themeId, sample, onSample, onCalendar, onWrite }: StartProps) {
  const papers = items.filter(item => item.category === "THEME")
  const paper = sample.paper ?? papers.find(item => item.id === themeId) ?? papers[0]
  const assets = import.meta.env.BASE_URL
  const [runnerIndex, setRunnerIndex] = React.useState(0)
  const runner = sampleRunners[runnerIndex] ?? sampleRunners[0]
  const nextRunner = () => {
    onSample({ ...sample, picture: null })
    setRunnerIndex(index => (index + 1) % sampleRunners.length)
  }

  return <section className="studio-start" data-decoration-interaction="true" aria-label="일지 꾸미기 예시">
    <div className="studio-start__preview">
      {paper && <img key={paper.id} className="studio-start__paper" src={assets + paper.assetPath} alt="" draggable="false" />}
      <img className="studio-start__tape" src={assets + (sample.tape?.assetPath ?? "decorations/tape-diagonal.webp")} alt="" draggable="false" />
      <div className="studio-start__sheet">
        <div>
          <span className="studio-start__label">예시 일지</span>
          <h2>아침 조깅</h2>
          <strong className="studio-start__result">5.0 <span>km</span></strong>
          <p>30분 <span>/</span> 6'00"/km</p>
        </div>
        <button type="button" className="studio-start__art" aria-label={`예시 그림 바꾸기, 현재 ${sample.picture?.name ?? runner.label}`}
          title="예시 그림 바꾸기" onClick={nextRunner}>
          {sample.sticker?.category === "EMOJI_STICKER"
            ? <span className="studio-start__sun" aria-hidden="true">{sample.sticker.emoji}</span>
            : <img key={sample.sticker?.id} className="studio-start__sun" src={assets + (sample.sticker?.assetPath ?? "decorations/sticker-weather-sun.webp")} alt={sample.sticker?.name ?? ""} draggable="false" />}
          <img key={sample.picture?.id ?? runner.file} className="studio-start__runner" src={assets + (sample.picture?.assetPath ?? "collections/training-companions-v1/" + runner.file + ".webp")} alt="" draggable="false" />
          <span><RefreshCw size={17} strokeWidth={2.5} aria-hidden="true" /></span>
        </button>
        <p className="studio-start__memo" style={{ color: textInkColor(sample.ink ?? "TEXT_INK_NAVY") }}>한 바퀴 더 뛰고 싶었다.</p>
      </div>
    </div>
    <details className="studio-start__choices">
      <summary className="studio-start__caption">
        <strong>종이 미리보기</strong>
        <span aria-live="polite">{paper?.name}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </summary>
      <div role="group" aria-label="예시 일지 종이" className="studio-start__papers">
        {papers.map(item => <button type="button" key={item.id} title={item.name}
          aria-label={item.name + " 미리보기"} aria-pressed={item.id === paper?.id} onClick={() => onSample({ ...sample, paper: item })}>
          <img src={assets + item.assetPath} alt="" draggable="false" />
          {item.id === paper?.id && <Check aria-hidden="true" size={15} strokeWidth={3} />}
        </button>)}
      </div>
    </details>
    <div className="studio-start__actions">
      <p>예시는 저장되지 않아요.</p>
      {onWrite && <button type="button" className="studio-start__write" onClick={onWrite}>
        <PenLine aria-hidden="true" size={19} />오늘 일지 쓰기
      </button>}
      {onCalendar && <button type="button" className="studio-start__calendar" onClick={onCalendar}>
        <CalendarDays aria-hidden="true" size={19} />달력부터 꾸미기<ChevronRight aria-hidden="true" size={18} />
      </button>}
    </div>
  </section>
}
