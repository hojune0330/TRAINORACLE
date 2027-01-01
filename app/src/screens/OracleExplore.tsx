import { useEffect, useId, useMemo, useState, type ReactNode } from "react"
import { AppHeading } from "../components/AppHeading"
import { ArrowLeft, ArrowRight, ChevronDown, NotebookPen, Target, ListChecks } from "lucide-react"
import { InfoDisclosure } from "../components/InfoDisclosure"
import { ORACLE_TOPICS, getOracleTopic, type OracleTopicId } from "../domain/oracle-exploration"
import { AccessibleTrendTable } from "./trends/AccessibleTrendTable"
import { OraclePersonalResult } from "./OraclePersonalResult"
import type { OraclePersonalResult as PersonalResult } from "../domain/oracle-personal-result"
import type { AnalysisSection } from "../domain/analysis-navigation"
import { OracleBookmark } from "../components/OracleBookmark"
import { buildOracleDemoTopicResult } from "../domain/oracle-demo-scenario"
import { effortPercent, oracleBarPercent } from "./oracle-bar-scale"
import "./oracle-explore.css"

type OraclePersonalAction = "records" | "journal" | "trends" | "plan" | "log"

export type OracleExploreProps = {
  readonly topicId: OracleTopicId
  readonly onBack: () => void
  readonly onSelectTopic: (id: OracleTopicId, mode?: "example" | "personal") => void
  readonly onPersonalAction: (action: OraclePersonalAction, section?: AnalysisSection, metric?: PersonalResult["metric"]) => void
  readonly personalResult?: PersonalResult | undefined
  readonly initialMode?: "example" | "personal" | undefined
  readonly onModeChange?: (mode: "example" | "personal") => void
  readonly onPersonalResultSeen?: ((fingerprint: string) => void) | undefined
  readonly bookmarkControl?: ReactNode
  readonly historyNotice?: ReactNode
  readonly personalResultUnavailable?: boolean
  readonly personalReadStatus?: "ready" | "loading" | "unavailable"
  readonly onRetryPersonalResult?: (() => void) | undefined
}

export function OracleExplore({ topicId, onBack, onSelectTopic, onPersonalAction, personalResult, initialMode, onModeChange, onPersonalResultSeen, bookmarkControl, historyNotice, personalResultUnavailable = false, personalReadStatus, onRetryPersonalResult }: OracleExploreProps) {
  const topic = getOracleTopic(topicId)
  const example = useMemo(() => buildOracleDemoTopicResult(topicId), [topicId])
  const readStatus = personalReadStatus ?? (personalResultUnavailable ? "unavailable" : "ready")
  const resultUnavailable = readStatus !== "ready"
  const selectId = useId()
  const headlineId = useId()
  const [selection, setSelection] = useState<{ topic: OracleTopicId; entryMode: typeof initialMode; mode: "example" | "personal" } | null>(null)
  const mode = selection?.topic === topicId && selection.entryMode === initialMode ? selection.mode
    : initialMode ?? (resultUnavailable || personalResult && personalResult.status !== "missing" ? "personal" : "example")
  const selectMode = (next: "example" | "personal") => {
    setSelection({ topic: topicId, entryMode: initialMode, mode: next })
    onModeChange?.(next)
  }
  const examplePersonalLabel = resultUnavailable ? "내 기록 확인"
    : personalResult?.status === "missing" ? personalResult.actionLabel
    : personalResult ? "내 기록 보기" : topic.personalLabel
  const openPersonalFromExample = () => {
    if (resultUnavailable) selectMode("personal")
    else if (personalResult?.status === "missing") onPersonalAction(personalResult.action, personalResult.section, personalResult.metric)
    else if (personalResult) selectMode("personal")
    else onPersonalAction(topic.personalAction)
  }
  useEffect(() => {
    if (mode === "personal" && !resultUnavailable && personalResult?.fingerprint) onPersonalResultSeen?.(personalResult.fingerprint)
  }, [mode, topicId, personalResult?.fingerprint, onPersonalResultSeen, resultUnavailable])
  const rows = example.rows
  const barPercent = oracleBarPercent(example.unit, rows.map(row => row.value))
  const chartLabel = `${topic.title} 예시. ${example.source}. 단위 ${example.unit}. ${rows.map(row => `${row.label} ${row.valueLabel}`).join(". ")}. 내 기록 분석이 아닙니다.`

  return <div className="oracle-explore">
    <header className="oracle-explore__header">
      <button type="button" className="oracle-explore__back" onClick={onBack} aria-label="이전 화면으로 돌아가기">
        <ArrowLeft size={20} aria-hidden="true" />
      </button>
      <span className="app-chrome-title">오라클</span>
      <span className="oracle-explore__header-note sr-only">{mode === "example" ? "예시" : "내 기록"}</span>
    </header>

    <div className="oracle-explore__body">
      <div className={personalResult ? "oracle-explore__controls" : undefined}>
      <div className="oracle-explore__picker">
        <label htmlFor={selectId}>살펴볼 주제</label>
        <div className="oracle-explore__select-wrap">
          <select id={selectId} value={topicId} onChange={event => {
            const selectedTopic = ORACLE_TOPICS.find(item => item.id === event.target.value)
            if (selectedTopic) onSelectTopic(selectedTopic.id, mode)
          }}>
            {ORACLE_TOPICS.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </div>
      </div>

      {(personalResult || resultUnavailable) && <div className="oracle-explore__modes app-choice-group" role="group" aria-label="결과 종류">
        <button className="app-choice-control category-choice" data-category="oracle" type="button" aria-pressed={mode === "personal"} onClick={() => selectMode("personal")}>내 기록</button>
        <button className="app-choice-control category-choice" data-category="oracle" type="button" aria-pressed={mode === "example"} onClick={() => selectMode("example")}>예시</button>
      </div>}
      </div>

      {mode === "personal" && historyNotice}
      {mode === "personal" && resultUnavailable
        ? <div className="oracle-explore__read-status" role={readStatus === "loading" ? "status" : "alert"}>
          <p>{readStatus === "loading" ? "기록을 확인하고 있어요."
            : "기록을 모두 확인하지 못했어요."}</p>
          {readStatus === "unavailable" && onRetryPersonalResult && <button type="button"
            className="oracle-explore__related" onClick={onRetryPersonalResult}>다시 확인</button>}
        </div> : personalResult && mode === "personal" ? <OraclePersonalResult
        key={`personal-${topicId}`}
        result={personalResult}
        onAction={() => onPersonalAction(personalResult.action, personalResult.section, personalResult.metric)}
        onShowExample={() => selectMode("example")}
      /> : <>
      <section key={topicId} className="oracle-explore__result" aria-labelledby={headlineId}>
        <div className="oracle-explore__example-label">
          <span className="sr-only">{rows.length > 0 ? "예시 기록" : "예시 상황"}</span>
          <span>내 기록이 아닌 예시</span>
        </div>
        <AppHeading variant="screen" accent id={headlineId} aria-live="polite" aria-atomic="true">{example.headline}</AppHeading>
        <p>{example.summary}</p>

        {rows.length > 0 ? <div className="oracle-explore__data">
          <div className="oracle-explore__chart" role="img" aria-label={chartLabel}>
            <div className="oracle-explore__chart-caption" aria-hidden="true">
              <span>{example.source}</span><span>단위 · {example.unit}</span>
            </div>
            <div className="oracle-explore__bars" aria-hidden="true">
              {rows.map(row => <div key={row.label} className="oracle-explore__bar-row" data-plain={barPercent === null || undefined}>
                <span className="oracle-explore__bar-label">{row.label}</span>
                {barPercent && <div className="oracle-explore__bar-track">
                  <span className="oracle-explore__bar" style={{ width: `${barPercent(row.value)}%` }} />
                  {row.goal && <span className="oracle-explore__goal" style={{ left: `${effortPercent(row.goal.minimum)}%`, right: `${100 - effortPercent(row.goal.maximum)}%` }} />}
                </div>}
                <strong className="oracle-explore__bar-value">{row.valueLabel}</strong>
              </div>)}
            </div>
          </div>
          <AccessibleTrendTable
            caption={`${topic.title} · 예시 데이터 · 단위 ${example.unit}`}
            rows={rows.map(row => ({ key: row.label, label: row.label, value: row.valueLabel }))}
          />
        </div> : <PriorityExample source={example.source} />}

      </section>

      <div className="oracle-explore__actions">
        <button type="button" className="oracle-explore__personal" onClick={openPersonalFromExample}>
          <span>{examplePersonalLabel}</span><ArrowRight size={18} aria-hidden="true" />
        </button>
        <button type="button" className="oracle-explore__related" onClick={() => onSelectTopic(topic.nextId, mode)}>
          <span><small className="sr-only">이어서 살펴보기</small><strong>{topic.nextLabel}</strong></span>
          <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
      <InfoDisclosure key={`explanation-${topicId}`} title="예시 읽는 법과 기준">
        <p>{example.detail}</p>
      </InfoDisclosure>
      </>}
      {personalResult && mode === "personal" && <button type="button" className="oracle-explore__related" onClick={() => onSelectTopic(topic.nextId, mode)}>
        <span><small className="sr-only">이어서 살펴보기</small><strong>{topic.nextLabel}</strong></span><ArrowRight size={18} aria-hidden="true" />
      </button>}
      {mode === "personal" && bookmarkControl}
      {personalResult && mode === "personal" && !resultUnavailable && <OracleBookmark key={topicId} topicId={topicId} fingerprint={personalResult.fingerprint} />}
    </div>
  </div>
}

function PriorityExample({ source }: { readonly source: string }) {
  return <div className="oracle-explore__priority">
    <p className="oracle-explore__chart-caption">{source}</p>
    <ol>
      <li><NotebookPen size={18} aria-hidden="true" /><span><small>기록</small><strong>계획에 연결한 훈련 일지</strong></span></li>
      <li><Target size={18} aria-hidden="true" /><span><small>비교</small><strong>계획 강도와 실제 느낌</strong></span></li>
      <li><ListChecks size={18} aria-hidden="true" /><span><small>다음 행동</small><strong>현재 계획 검토</strong></span></li>
    </ol>
  </div>
}
