import React from "react"
import { ArrowLeft } from "lucide-react"
import {
  derivePrescriptionTotals,
  parsePrescriptionNotation,
} from "@impl/index"
import type {
  PrescriptionDerivedTotals,
  UnboundPrescriptionNotation,
} from "@impl/index"
import { TermHelp } from "../../components/TermHelp"

const EXAMPLE_NOTATION = "2×(10×400m) @5000m RP · r60″ STAND · R3′ STAND"

type ParsedNotation = {
  readonly notation: UnboundPrescriptionNotation
  readonly totals: PrescriptionDerivedTotals
}

function formatNumber(value: number): string {
  return value.toLocaleString("ko-KR")
}

function parseForDisplay(value: string): ParsedNotation | null {
  const parsed = parsePrescriptionNotation(value)
  if (parsed.kind !== "parsed") return null
  return {
    notation: parsed.notation,
    totals: derivePrescriptionTotals(parsed.notation),
  }
}

export function NotationReader({ onBack }: { readonly onBack: () => void }) {
  const [input, setInput] = React.useState("")
  const [result, setResult] = React.useState<ParsedNotation | null>(null)
  const [hasTried, setHasTried] = React.useState(false)

  function showExample(): void {
    setInput(EXAMPLE_NOTATION)
    setResult(null)
    setHasTried(false)
  }

  function readNotation(): void {
    setHasTried(true)
    setResult(parseForDisplay(input))
  }

  return (
    <section className="plan-notation-reader" aria-labelledby="notation-reader-title">
      <button className="plan-back" type="button" onClick={onBack}>
        <ArrowLeft aria-hidden="true" size={17} />
        계획 시작으로 돌아가기
      </button>
      <div className="plan-heading-row">
        <h1 id="notation-reader-title">훈련표 표기 읽기</h1>
        <TermHelp term="training-notation" />
      </div>
      <p className="plan-copy">
        입력을 저장하거나 개인 계획을 만들지 않아요.
      </p>

      <label className="plan-notation-field" htmlFor="plan-notation-input">
        <span className="sr-only">훈련표 표기</span>
        <input
          id="plan-notation-input"
          value={input}
          onChange={(event) => {
            setInput(event.target.value)
            setResult(null)
            setHasTried(false)
          }}
          placeholder={EXAMPLE_NOTATION}
          spellCheck={false}
        />
      </label>
      <div className="plan-notation-actions">
        <button className="plan-text-action" type="button" onClick={showExample}>
          예시 넣기
        </button>
        <button className="plan-select-action" type="button" onClick={readNotation}>
          표기 풀어보기
        </button>
      </div>

      {hasTried && result === null && (
        <p className="plan-notation-error" role="alert">
          읽을 수 없는 표기예요. 세트, 반복, 회복 단위를 모두 적어 주세요.
          곱셈은 <code>×</code> 대신 <code>x</code>로 써도 되고, 따옴표도 <code>&quot;</code> 또는 <code>&apos;</code>로 써도 읽어요.
        </p>
      )}

      {result !== null && (
        <NotationFacts notation={result.notation} totals={result.totals} />
      )}

      <details className="plan-session-guidance plan-notation-boundary">
        <summary>해석 범위</summary>
        <p>
          개인 최고기록이나 목표기록으로 페이스를 계산하거나 훈련을 자동 배정하지 않아요.
          초안 템플릿을 활성화하거나 몸 상태와 안전을 판단하지 않아요.
        </p>
      </details>
    </section>
  )
}

function NotationFacts({
  notation,
  totals,
}: {
  readonly notation: UnboundPrescriptionNotation
  readonly totals: PrescriptionDerivedTotals
}) {
  return (
    <section className="plan-notation-results" aria-live="polite" aria-label="훈련표 표기 결과">
      <h2>해석 결과</h2>
      <dl className="plan-notation-facts">
        <Fact label="세트" value={`${formatNumber(notation.setCount)}세트`} />
        <Fact label="세트마다 반복" value={`${formatNumber(notation.repetitionsPerSet)}회`} />
        <Fact label="전체 반복" value={`${formatNumber(totals.totalRepetitions)}회`} />
        {totals.qualityDistanceM !== null && (
          <Fact label="빠르게 달리는 거리" value={`${formatNumber(totals.qualityDistanceM)}m`} />
        )}
        {notation.repetitionRecoverySeconds !== null && (
          <Fact
            label="반복 사이 회복"
            value={`${formatNumber(notation.repetitionRecoverySeconds)}초 · ${formatNumber(totals.repetitionRecoveryOccurrences)}번`}
          />
        )}
        {notation.setRecoverySeconds !== null && (
          <Fact
            label="세트 사이 회복"
            value={`${formatNumber(notation.setRecoverySeconds / 60)}분 · ${formatNumber(totals.setRecoveryOccurrences)}번`}
          />
        )}
        {totals.plannedRecoverySeconds !== null && (
          <Fact label="계획된 회복 시간 합계" value={`${formatNumber(totals.plannedRecoverySeconds)}초`} />
        )}
      </dl>
      <p className="plan-notation-race-pace">
        {formatNumber(notation.paceTargetEventDistanceM)}m RP는 해당 거리의 경기 페이스예요. 개인 페이스를 계산한 값은 아니에요.
      </p>
    </section>
  )
}

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
