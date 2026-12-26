import React from "react"
import { ArrowLeftRight, CalendarPlus, CalendarRange, Timer, type LucideIcon } from "lucide-react"
import { AppHeading } from "../../components/AppHeading"
import { CategoryCard, CategoryIcon } from "../../components/CategoryCard"
import "./ActivePlanEditHub.css"

export type ActivePlanEditIntent = "schedule" | "workout" | "remaining" | "new-plan"

export interface ActivePlanEditAlternative {
  readonly label: string
  readonly onChoose: () => void
}

export interface ActivePlanEditAvailability {
  readonly available: boolean
  readonly hidden?: boolean
  readonly reason?: string
  readonly alternative?: ActivePlanEditAlternative
}

export interface ActivePlanEditHubProps {
  readonly onClose: () => void
  readonly onChoose: (intent: ActivePlanEditIntent) => void
  readonly availability?: Partial<Record<ActivePlanEditIntent, ActivePlanEditAvailability>>
}

const choices: readonly { readonly intent: ActivePlanEditIntent; readonly label: string; readonly icon: LucideIcon }[] = [
  { intent: "schedule", label: "훈련 날짜 바꾸기", icon: ArrowLeftRight },
  { intent: "workout", label: "훈련 내용 바꾸기", icon: Timer },
  { intent: "remaining", label: "남은 일정 다시 짜기", icon: CalendarRange },
  { intent: "new-plan", label: "새 계획 만들기", icon: CalendarPlus },
]

export function ActivePlanEditHub({ onClose, onChoose, availability }: ActivePlanEditHubProps) {
  const headingId = React.useId()
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const openerRef = React.useRef<HTMLElement | null>(null)

  React.useLayoutEffect(() => {
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement ? active : null
    headingRef.current?.focus()

    return () => openerRef.current?.focus()
  }, [])

  const close = () => {
    onClose()
    openerRef.current?.focus()
  }

  return (
    <section className="active-plan-edit-hub" role="region" aria-labelledby={headingId}>
      <header className="active-plan-edit-hub__header">
        <AppHeading as="h2" variant="screen" id={headingId} ref={headingRef} tabIndex={-1}>계획 수정</AppHeading>
        <button className="plan-text-action" type="button" aria-label="계획 수정 닫기" onClick={close}>닫기</button>
      </header>

      <ul className="active-plan-edit-hub__choices">
        {choices.map(({ intent, label, icon }) => {
          const status = availability?.[intent]
          if (status?.hidden) return null
          const available = status?.available ?? true

          return (
            <li key={intent}>
              {available ? <CategoryCard category="training" icon={icon} title={label} onClick={() => onChoose(intent)} /> : (
                <div className="active-plan-edit-hub__unavailable" data-category="training">
                  <CategoryIcon category="training" icon={icon} />
                  <strong>{label}</strong>
                  <p>{status?.reason ?? "현재 이 변경 경로를 열 수 없어요."}</p>
                  {status?.alternative && (
                    <button className="app-choice-control" type="button" onClick={status.alternative.onChoose}>
                      {status.alternative.label}
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
