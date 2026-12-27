import { readerWarnings } from "../domain/workout-memo"
import type { WorkoutMemoPresentation } from "../domain/workout-memo-presentation"
import { memoDisplayLines, memoExplanationSources, memoLineEmphasis, memoVisibleBasis } from "../domain/workout-memo-presentation"
import { BookOpen, CalendarRange, ChevronDown, ClipboardCheck, Coffee, Flame, ListOrdered, Scale, type LucideIcon } from "lucide-react"
import type { MemoPaper } from "../domain/workout-memo-export"
import { companionStampUrl, type CompanionStamp } from "../domain/training-companions"
import "../styles/training-companions.css"

/** Read-only paper surface; commands and future decoration editing belong outside it. */
export function WorkoutMemoSheet({ memo, paper, stamp = null, hideDate = false, compactReader = false, onExplanationToggle }: {
  readonly compactReader?: boolean
  readonly memo: WorkoutMemoPresentation; readonly paper: MemoPaper; readonly stamp?: CompanionStamp | null
  readonly hideDate?: boolean; readonly onExplanationToggle?: (open: boolean) => void
}) {
  const warnings = compactReader ? readerWarnings(memo.warnings) : memo.warnings
  const basis = compactReader && memo.briefPaceBasis ? memo.briefPaceBasis : memoVisibleBasis(memo)
  return <article className="workout-memo-paper" data-paper={paper} data-layout={memo.layout} data-view={memo.view} data-wording={memo.wording} aria-label="훈련 메모 미리보기">
    {!hideDate && <header><strong>{memo.dateLabel}</strong><span>{memo.slotLabel}</span></header>}
    {memo.stateLabel && <p className="workout-memo-paper__state">{memo.stateLabel}</p>}
    <h3>{memo.title}</h3>
    {memo.totalDuration && <p className="workout-memo-paper__total" aria-label="계획된 전체 시간">{memo.totalDuration}</p>}
    <dl>{memoDisplayLines(memo).map((line, index) => <div key={index} data-emphasis={memoLineEmphasis(memo, index) || undefined}>
      <dt>{line.label}</dt><dd>{line.steps && line.steps.length > 1
        ? <ol className="workout-memo-paper__steps">{line.steps.map((step, stepIndex) => <li key={stepIndex}>{step}</li>)}</ol> : line.text}</dd>
    </div>)}</dl>
    {basis && <p className="workout-memo-paper__basis">{compactReader && memo.briefPaceBasis ? basis : "기준: " + basis}</p>}
    {compactReader && warnings.length === 1
      ? <aside className="workout-memo-paper__caution" aria-label="유의사항">{warnings[0]}</aside>
      : warnings.length > 0 && <aside className="workout-memo-paper__caution" aria-label="유의사항">
      <strong>유의사항</strong><ul className="workout-memo-paper__warnings">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
    </aside>}
    {memo.layout === "full" && <details className="workout-memo-paper__reasons"
      open={onExplanationToggle ? memo.view === "explained" : undefined}>
      <summary onClick={event => {
        if (!onExplanationToggle) return
        event.preventDefault()
        onExplanationToggle(memo.view !== "explained")
      }}>이 훈련의 이유<ChevronDown size={18} aria-hidden="true" /></summary>
      {(memo.view === "explained" || !onExplanationToggle) && <WorkoutMemoExplanationView memo={memo} />}
    </details>}
    {(!compactReader || stamp) && <footer className={stamp ? "workout-memo-paper__signature" : undefined}><span>TRAINORACLE</span>{stamp && <img src={companionStampUrl(stamp)} width={80} height={80} alt="선택한 동물 스티커" />}</footer>}
  </article>
}

const SECTION_ICONS: Readonly<Record<string, LucideIcon>> = { "에너지 공급": Flame, "운동 구성": ListOrdered, "회복": Coffee, "기대와 한계": Scale, "확인할 것": ClipboardCheck }

/** `folded`: the purpose is read at once and every other answer opens from its own line. */
export function WorkoutMemoExplanationView({ memo, folded = false, cycle = [] }: {
  readonly memo: WorkoutMemoPresentation; readonly folded?: boolean
  /** What this workout does in the cycle, as one more answer in the folded list. */
  readonly cycle?: readonly string[]
}) {
  return <section className="workout-memo-paper__explanation" aria-label="훈련 설명">
      {!folded && <p>{memo.explanation.scope}</p>}
      {memo.explanation.sections.map((section, index) => {
        if (!folded || index === 0) return <section key={section.label}><h4>{section.label}</h4><p>{section.text}</p></section>
        const Icon = SECTION_ICONS[section.label] ?? BookOpen
        return <details key={section.label} className="workout-memo-paper__fold">
          <summary><Icon size={18} aria-hidden="true" /><h4>{section.label}</h4><ChevronDown size={18} aria-hidden="true" /></summary><p>{section.text}</p>
        </details>
      })}
      {folded && cycle.length > 0 && <details className="workout-memo-paper__fold">
        <summary><CalendarRange size={18} aria-hidden="true" /><h4>이번 주기에서 맡는 역할</h4><ChevronDown size={18} aria-hidden="true" /></summary>
        {cycle.map(line => <p key={line}>{line}</p>)}
      </details>}
      <details><summary>근거와 설명 버전</summary><ul>{memoExplanationSources(memo).map((source, index) => <li key={index}>{source.url
        ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title} (새 탭)</a> : source.title}</li>)}</ul>
        <p>설명 버전 {memo.explanation.version}</p></details>
      {folded && <p className="workout-memo-paper__scope">{memo.explanation.scope}</p>}
    </section>
}
