import { X } from "lucide-react"
import type { IntensitySummary } from "../../domain/intensity-assessment"

const COVERAGE_LABEL: Readonly<Record<IntensitySummary["coverage"], string>> = {
  COMBINED: "주관 + 객관 함께 기록",
  SUBJECTIVE_ONLY: "주관 기록만 있음",
  OBJECTIVE_ONLY: "객관 기록으로만 표시",
  MISSING: "강도 자료 없음",
}

export function IntensitySummaryPanel({
  summary,
  onRemove,
}: {
  readonly summary: IntensitySummary
  readonly onRemove?: (componentId: string) => void
}) {
  if (summary.coverage === "MISSING") return null

  return (
    <section aria-label="강도 종합" className="intensity-summary">
      <div className="intensity-summary__source">{COVERAGE_LABEL[summary.coverage]}</div>
      {(summary.plannedRpe !== undefined || summary.reportedRpe !== undefined) && (
        <dl>
          {summary.plannedRpe !== undefined && <IntensityValue label="예상" value={summary.plannedRpe} />}
          {summary.reportedRpe !== undefined && <IntensityValue label="실제 체감" value={summary.reportedRpe} />}
        </dl>
      )}
      {summary.objectiveComponents.map(component => (
        <div key={component.componentId} className="intensity-summary__exercise">
          <div>
            <strong>{component.label}</strong>
            <div>{component.facts.map(fact => fact.text).join(", ")}</div>
          </div>
          {onRemove && (
            <button
              type="button"
              aria-label={`${component.label} 구성 삭제`}
              title={`${component.label} 구성 삭제`}
              onClick={() => onRemove(component.componentId)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </section>
  )
}

export function EffortScale({ value }: { readonly value: number }) {
  if (!Number.isInteger(value) || value < 1 || value > 10) return null
  return (
    <span className="effort-scale" aria-hidden="true">
      {Array.from({ length: 10 }, (_, index) => <span key={index} data-on={index < value} />)}
    </span>
  )
}

function IntensityValue({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{`${value}/10`}<EffortScale value={value} /></dd>
    </div>
  )
}
