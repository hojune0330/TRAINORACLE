import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

describe("role based visual emphasis", () => {
  it("uses fixed heading sizes, stronger role specificity, and wrapping without a double accent", () => {
    const tokens = readFileSync("../colors_and_type.css", "utf8")
    const css = readFileSync("src/styles/emphasis-system.css", "utf8")
    const main = readFileSync("src/main.tsx", "utf8")
    expect(tokens).toContain("--fs-app-title: 24px")
    expect(tokens).toContain("--fs-app-hero: 26px")
    expect(tokens).toContain("--fw-app-heading: 800")
    const track = readFileSync("src/styles/track-system.css", "utf8")
    expect(track).toContain("--fs-app-hero: 30px")
    expect(track).toContain(".app-shell .app-heading--accent::before { content: none; }")
    expect(main.indexOf('import "./styles/track-system.css"')).toBeGreaterThan(main.indexOf('import "./styles/emphasis-system.css"'))
    expect(css).toContain(".app-heading.app-heading {")
    expect(css).toContain(".app-heading.app-heading--section { font-size: var(--fs-h3); }")
    expect(css).toContain("overflow-wrap: anywhere")
    expect(css).toContain('content: ""')
    expect(css).toContain("font-variant-numeric: tabular-nums")
    expect(main).toContain('import "./styles/emphasis-system.css"')
    expect(css).not.toMatch(/\.journal-paper|\.journal-page|!important|animation:|#[\da-f]{3,8}\b/iu)
  })

  it("uses a rounded destination face without selecting the record action or shrinking labels", () => {
    const css = readFileSync("src/styles/app.css", "utf8")
    const selection = readFileSync("src/styles/selection-system.css", "utf8")
    const main = readFileSync("src/main.tsx", "utf8")
    expect(selection).toContain('.app-tab-bar .app-tab-bar__button:not(.app-tab-bar__record)::before')
    expect(selection).toContain('.app-tab-bar .app-tab-bar__button[data-active="true"]::before { background: var(--surface-2); }')
    expect(selection).toContain("border-radius: var(--r-action)")
    expect(main.indexOf('import "./styles/selection-system.css"')).toBeGreaterThan(main.indexOf('import "./styles/app.css"'))
    expect(css).toMatch(/\.app-tab-bar__button span\s*\{[^}]*font-size:\s*var\(--fs-caption\)/u)
    expect(css).toContain(".app-tab-bar__button:focus-visible")
  })

  it("applies the same title role to live plan questions without changing input or error styling", () => {
    const css = readFileSync("src/components/instant-plan/instant-plan-entry-steps.css", "utf8")
    const role = css.match(/\.instant-plan__step-heading\s*\{([^}]+)\}/u)?.[1]
    expect(role).toContain("font-size: var(--fs-app-title)")
    expect(role).toContain("font-weight: var(--fw-app-heading)")
    expect(css).toContain(".instant-plan__step-heading:focus-visible")
    expect(css).toContain("min-height: var(--app-touch-min)")
    const plan = readFileSync("src/screens/PlanBeta.tsx", "utf8")
    const layout = readFileSync("src/styles/plan-beta.css", "utf8")
    expect(plan).toContain('<div className="plan-instant-entry" hidden={recordsOpen || notationReaderOpen} {...answerActivation}>')
    expect(layout).toMatch(/\.plan-instant-entry\s*\{\s*padding:\s*var\(--space-4\) var\(--space-5\)/u)
  })
})
