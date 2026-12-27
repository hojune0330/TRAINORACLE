import { createPortal } from "react-dom"
import { CircleHelp } from "lucide-react"
import { useLayoutEffect } from "react"
import { GLOSSARY, type TermId } from "../../domain/glossary"
import { PopCard, usePopover } from "../../components/Popover"
import { useAppOverlayNavigation } from "../../components/AppOverlayNavigation"

export type PlanFlowPrimaryCode = "MAIN" | "BASE" | "REC" | "OFF"
export type PlanFlowSecondaryCode = "LT" | "VO2" | "GLY" | "ATP" | "MIX"
export type PlanFlowKind = "main" | "base" | "recovery" | "off"

const PRIMARY_TERM: Record<PlanFlowPrimaryCode, TermId> = {
  MAIN: "main",
  BASE: "base",
  REC: "rec",
  OFF: "off",
}

const SECONDARY_TERM: Record<PlanFlowSecondaryCode, TermId> = {
  LT: "lt",
  VO2: "vo2",
  GLY: "gly",
  ATP: "atp",
  MIX: "mix",
}

export function PlanFlowCodeHelp({
  primary,
  secondary,
  kind,
  variant = "badge",
  primaryDisplay = "full",
}: {
  readonly primary: PlanFlowPrimaryCode
  readonly secondary?: PlanFlowSecondaryCode
  readonly kind: PlanFlowKind
  readonly variant?: "legend" | "badge"
  /** A neighbouring role label supplies the full name in a compact reader header. */
  readonly primaryDisplay?: "full" | "code"
}) {
  const { open, toggle, close, wrapRef, portalRef } = usePopover()
  const appNavigation = useAppOverlayNavigation()
  useLayoutEffect(() => {
    if (!open || variant !== "badge") return
    const portal = portalRef.current
    const shell = wrapRef.current?.closest(".app-shell") ?? document.querySelector(".app-shell")
    if (portal === null || shell === null) return
    // The body portal cannot inherit the shell's measured footer reservation.
    const updateFooterHeight = () => {
      const height = portal.closest("dialog") !== null || shell.querySelector(".app-tab-bar") === null ? "0px"
        : window.getComputedStyle(shell).getPropertyValue("--app-shell-tab-bar-height").trim() || "68px"
      portal.style.setProperty("--app-shell-tab-bar-height", height)
    }
    updateFooterHeight()
    const observer = new MutationObserver(updateFooterHeight)
    observer.observe(shell, { attributes: true, attributeFilter: ["style"] })
    return () => observer.disconnect()
  }, [open, variant, portalRef, wrapRef])
  const primaryTerm = PRIMARY_TERM[primary]
  const secondaryTerm = secondary === undefined ? undefined : SECONDARY_TERM[secondary]
  const primaryEntry = GLOSSARY[primaryTerm]
  const secondaryEntry = secondaryTerm === undefined ? undefined : GLOSSARY[secondaryTerm]
  const accessibleCode = secondaryEntry === undefined
    ? `${primaryEntry.label} ${primaryEntry.code ?? primary}`
    : `${primaryEntry.label} ${primaryEntry.code ?? primary}, ${secondaryEntry.label} ${secondaryEntry.code ?? secondary}`
  const contextLabel = variant === "legend" ? "일정표 구분" : "훈련"
  const content = (
    <>
      <GlossarySection term={primaryTerm} onOpen={appNavigation === null ? undefined : () => {
        close()
        appNavigation.openTrainingTerm(primaryTerm)
      }} />
      {secondaryTerm !== undefined && <GlossarySection term={secondaryTerm} divided onOpen={appNavigation === null ? undefined : () => {
        close()
        appNavigation.openTrainingTerm(secondaryTerm)
      }} />}
    </>
  )

  return (
    <span
      ref={wrapRef}
      className="plan-flow-code-help"
      data-variant={variant}
    >
      <button
        type="button"
        className="plan-flow-code-help__trigger"
        aria-label={`${accessibleCode} ${contextLabel} 설명 ${open ? "닫기" : "보기"}`}
        aria-expanded={open}
        onClick={toggle}
      >
        <span
          className={variant === "badge" ? "plan-session-flow-code" : "plan-flow-code-help__legend-code"}
          data-flow-kind={kind}
          aria-hidden="true"
        >
          <span className="plan-flow-code-help__name">
            {primaryDisplay === "code" ? <strong>{primaryEntry.code ?? primary}</strong> : <>
              <strong>{primaryEntry.label}</strong>
              <small>{primaryEntry.code ?? primary}</small>
            </>}
          </span>
          {secondaryEntry !== undefined && (
            <span className="plan-flow-code-help__name" data-secondary="true">
              <strong>{secondaryEntry.label}</strong>
              <small>{secondaryEntry.code ?? secondary}</small>
            </span>
          )}
          <CircleHelp size={16} aria-hidden="true" />
        </span>
      </button>
      {variant === "legend" ? (
        <PopCard
          open={open}
          align="left"
          width={248}
          label={`plan-flow:${accessibleCode}`}
          accentBorder={{ border: "var(--line)", bar: "var(--ink-3)" }}
        >
          {content}
        </PopCard>
      ) : open && typeof document !== "undefined" ? createPortal(
        <div
          ref={portalRef}
          className="plan-flow-code-help__floating-card"
          role="note"
          aria-label={`${accessibleCode} 훈련 설명`}
        >
          {content}
        </div>,
        // An open dialog covers the whole page, so its own card has to be inside it.
        wrapRef.current?.closest("dialog") ?? document.body,
      ) : null}
    </span>
  )
}

function GlossarySection({ term, divided = false, onOpen }: {
  readonly term: TermId
  readonly divided?: boolean
  readonly onOpen?: () => void
}) {
  const entry = GLOSSARY[term]
  return (
    <section className="plan-flow-code-help__section" data-divided={divided ? "true" : undefined}>
      <div className="term-help__label">{entry.label}</div>
      <div className="term-help__short">{entry.short}</div>
      <a className="term-help__more" href={`?terms=1&term=${term}`} onClick={onOpen === undefined ? undefined : (event) => {
        event.preventDefault()
        onOpen()
      }}>용어 설명 보기</a>
    </section>
  )
}
