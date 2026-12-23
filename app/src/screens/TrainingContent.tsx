import React from "react"
import { ArrowLeft, BookOpen, Bookmark, BookmarkCheck, CircleHelp, ExternalLink, Scale } from "lucide-react"
import {
  TRAINING_CONTENT_CATALOG,
  trainingContentById,
} from "../domain/training-content-catalog"
import type { TrainingContentArticle, TrainingContentId, TrainingContentSourceState } from "../domain/training-content-catalog"
import { loadSavedTrainingContent, setTrainingContentSaved } from "../domain/training-content-store"
import { loadEntries, todayISO } from "../domain/journal-store"
import { projectStructuredJournalObservations } from "../domain/journal-observation"
import { loadPlanBetaState } from "../domain/plan-beta-store"
import { deriveTrainingMethodCompatibility } from "../domain/training-method-compatibility"
import type { TrainingMethodCompatibilityStatus } from "../domain/training-method-compatibility"
import { InfoDisclosure } from "../components/InfoDisclosure"
import { ContextualIllustration } from "../components/ContextualIllustration"
import { AppHeading } from "../components/AppHeading"
import { VisualTrainingGuide } from "../components/VisualTrainingGuide"
import { trainingVisualForArticle } from "../domain/training-visual-content"
import { CategoryCard } from "../components/CategoryCard"
import { TrainingLexicon } from "./TrainingLexicon"
import { useTaskFlowBack } from "../hooks/useTaskFlowBack"
import { localJournalScopeGeneration } from "../domain/account/local-journal-ownership"
import { useNavigationReturnFrame } from "../hooks/useNavigationReturnFrame"
import { captureReaderPosition, restoreReaderPosition, type ReaderPosition } from "../navigation/readerPosition"
import { requestBrowserBackLayer } from "../navigation/browserNavigation"

const SOURCE_STATE_LABEL: Record<TrainingContentSourceState, string> = {
  DIRECT_SOURCE_REOPENED: "원문 확인 자료",
  DISCOVERY_SOURCE_ONLY: "추가 검토 중인 기사",
}

const SOURCE_GRADE_LABEL: Record<TrainingContentArticle["sourceGrade"], string> = {
  A_OBSERVED: "공개된 선수 훈련 사례",
  B_TECHNICAL: "훈련 이론·기술 자료",
  C_MEDIA: "언론·커뮤니티 기사",
}

const COMPATIBILITY_LABEL: Record<TrainingMethodCompatibilityStatus, string> = {
  CONTEXT_MATCH: "조건이 맞아요",
  PARTIAL_MATCH: "일부 조건이 맞아요",
  CONTEXT_MISMATCH: "충돌 조건이 있어요",
  NOT_ENOUGH_DATA: "자료가 더 필요해요",
}

export function TrainingContent({ onBack, backOwner = "screen" }: {
  readonly onBack: () => void
  readonly backOwner?: "screen" | "reader"
}) {
  const [selected, setSelected] = React.useState<TrainingContentId | null>(null)
  const [basics, setBasics] = React.useState(false)
  const [saved, setSaved] = React.useState<readonly TrainingContentId[]>(loadSavedTrainingContent)
  const root = React.useRef<HTMLDivElement>(null)
  const listReturn = React.useRef<ReaderPosition | null>(null)
  const { schedule } = useNavigationReturnFrame()
  const region = () => root.current?.closest<HTMLElement>(".oracle-v2__reader-body, .app-scroll-region") ?? root.current
  const openReader = (article: TrainingContentId | null, opener: HTMLElement) => {
    listReturn.current = captureReaderPosition(region(), opener)
    if (article === null) setBasics(true)
    else setSelected(article)
  }
  React.useEffect(() => {
    if (basics) return // The glossary manages its own title and nested return position.
    const position = selected === null ? listReturn.current : null
    if (position) listReturn.current = null
    schedule(() => {
      if (position) restoreReaderPosition(region(), position)
      else {
        if (selected !== null && region()) region()!.scrollTop = 0
        root.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true })
      }
    })
  }, [basics, selected, schedule])
  useTaskFlowBack({ enabled: true, onBack: () => {
    if (selected !== null) { setSelected(null); return }
    if (basics) { setBasics(false); return }
    const scope = localJournalScopeGeneration()
    queueMicrotask(() => { if (scope === localJournalScopeGeneration()) onBack() })
  } })
  if (basics) return <div ref={root} className="training-content-screen"><ContentHeader title="훈련 용어 배우기" onBack={() => setBasics(false)} /><TrainingLexicon /></div>

  if (selected !== null) {
    const article = trainingContentById(selected)
    const visualGuide = trainingVisualForArticle(article.id)
    const isSaved = saved.includes(selected)
    const compatibility = deriveTrainingMethodCompatibility({
      article,
      observations: projectStructuredJournalObservations(loadEntries()),
      planState: loadPlanBetaState(),
      today: todayISO(),
    })
    return (
      <div ref={root} className="training-content-screen">
        <ContentHeader title="훈련법 읽기" onBack={() => setSelected(null)} />
        <article className="training-content-article">
          <span className="training-content-article__category">{article.category}</span>
          <AppHeading variant="screen" accent tabIndex={-1}>{article.title}</AppHeading>
          <p className="training-content-article__lead">{article.summary}</p>
          <button
            className="training-content-article__save"
            type="button"
            aria-pressed={isSaved}
            onClick={() => setSaved(setTrainingContentSaved(selected, !isSaved))}
          >
            {isSaved ? <BookmarkCheck aria-hidden="true" size={18} /> : <Bookmark aria-hidden="true" size={18} />}
            {isSaved ? "저장됨" : "나중에 읽기"}
          </button>

          <section>
            <AppHeading as="h2" variant="section">왜 주목받나요?</AppHeading>
            <p>{article.whyNoticed}</p>
          </section>
          <section>
            <AppHeading as="h2" variant="section">무엇을 훈련하나요?</AppHeading>
            <p>{article.whatItTrains}</p>
          </section>
          {visualGuide && <VisualTrainingGuide guide={visualGuide} />}
          <section className="training-content-article__compatibility" aria-labelledby="training-method-compatibility-title">
            <div className="training-content-article__compatibility-head">
              <Scale aria-hidden="true" size={18} />
              <div>
                <span>내 기록과 비교</span>
                <AppHeading as="h2" variant="section" id="training-method-compatibility-title">{compatibility.headline}</AppHeading>
              </div>
              <strong data-status={compatibility.status}>{COMPATIBILITY_LABEL[compatibility.status]}</strong>
            </div>
            <InfoDisclosure title="어떤 점이 맞고, 어떤 점을 확인해야 하나요?">
            {compatibility.supports.length > 0 && (
              <CompatibilityGroup title="맞는 조건" items={compatibility.supports} />
            )}
            {compatibility.conflicts.length > 0 && (
              <CompatibilityGroup title="부딪히는 조건" items={compatibility.conflicts} />
            )}
            {compatibility.unknowns.length > 0 && (
              <CompatibilityGroup title="아직 모르는 것" items={compatibility.unknowns} />
            )}
            <details>
              <summary>판단에 사용한 기록</summary>
              {compatibility.evidence.length === 0
                ? <p>비교에 사용할 훈련 기록이 아직 없어요.</p>
                : compatibility.evidence.map((item) => <p key={item}>{item}</p>)}
            </details>
            <p className="training-content-article__compatibility-boundary">
              내 기록과 훈련법의 조건을 비교한 설명이에요. 훈련 계획이나 몸 상태의 안전 판단을 바꾸지 않아요.
            </p>
            </InfoDisclosure>
          </section>
          <section className="training-content-article__boundary">
            <AppHeading as="h2" variant="section">따라 하기 전에</AppHeading>
            <p>{article.useBoundary}</p>
          </section>

          <InfoDisclosure title="자료 출처와 저장 안내">
          <div className="training-content-article__source">
            <span>{SOURCE_STATE_LABEL[article.sourceState]} · {SOURCE_GRADE_LABEL[article.sourceGrade]}</span>
            <a href={article.sourceUrl} target="_blank" rel="noreferrer">
              {article.sourceLabel}<ExternalLink aria-hidden="true" size={14} />
            </a>
          </div>
          <p className="training-content-article__footnote">
            나중에 읽을 글로 저장해도 내 훈련 계획은 바뀌지 않아요. 읽기 포인트는 아직 준비 중이에요.
          </p>
          </InfoDisclosure>
          <TrainingContentCorrectionNotice notice={article.correctionNotice} />
        </article>
      </div>
    )
  }

  return (
    <div ref={root} className="training-content-screen">
      <ContentHeader title="훈련 방법 배우기" onBack={() => {
        // An enclosing reader owns its own entry above the inherited flow marker.
        // Let it close first; normal flow disposal then consumes the sentinel.
        if (backOwner === "reader" || !requestBrowserBackLayer()) onBack()
      }} />
      <div className="training-content-intro">
        <div className="training-content-intro__heading">
          <AppHeading variant="screen" accent tabIndex={-1}>어떤 훈련이 궁금한가요?</AppHeading>
          <ContextualIllustration image="running-shoe" size="small" />
        </div>
      </div>
      <CategoryCard category="training" icon={CircleHelp} variant="row" className="training-content-basics-link"
        title="훈련 용어" onClick={event => openReader(null, event.currentTarget)} />
      <AppHeading as="h2" variant="section">선수들의 훈련 사례</AppHeading>
      <div className="training-content-list" aria-label="훈련법 콘텐츠 목록">
        {TRAINING_CONTENT_CATALOG.map(article => (
          <CategoryCard key={article.id} category="training" icon={BookOpen} variant="row"
            {...(article.sourceState === "DISCOVERY_SOURCE_ONLY" ? { label: SOURCE_STATE_LABEL[article.sourceState] } : {})}
            title={<>{article.title}{saved.includes(article.id) && <BookmarkCheck aria-label="저장됨" size={17} />}</>}
            onClick={event => openReader(article.id, event.currentTarget)} />
        ))}
      </div>
      <div className="training-content-reward-note"><InfoDisclosure title="자료 안내"><p>선수 사례와 훈련 개념을 소개하는 자료예요. 글을 읽거나 저장해도 내 계획을 자동으로 바꾸지 않아요.</p><p>읽기 포인트는 아직 준비 중이에요.</p></InfoDisclosure></div>
    </div>
  )
}

function CompatibilityGroup({ title, items }: {
  readonly title: string
  readonly items: readonly string[]
}) {
  return (
    <div className="training-content-article__compatibility-group">
      <strong>{title}</strong>
      {items.map((item) => <p key={item}>{item}</p>)}
    </div>
  )
}

export function TrainingContentCorrectionNotice({ notice }: { readonly notice: string | null }) {
  if (notice === null) return null
  return <p className="training-content-article__correction" role="status">정정 안내 · {notice}</p>
}

function ContentHeader({ title, onBack }: { readonly title: string; readonly onBack: () => void }) {
  return (
    <header className="training-content-header">
      <button type="button" onClick={onBack} aria-label="이전 화면" title="뒤로"><ArrowLeft aria-hidden="true" size={19} /></button>
      <span className="app-chrome-title">{title}</span>
    </header>
  )
}
