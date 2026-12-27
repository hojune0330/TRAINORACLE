import { expect, it } from "vitest"
import { scaleText, textSizePlugin } from "../../scripts/text-size-postcss.mjs"

it("scales only the size of text and keeps everything else as written", () => {
  expect(scaleText("600 14px/1.6 var(--sans)")).toBe("600 calc(14 * var(--app-px))/1.6 var(--sans)")
  expect(scaleText("0.875rem")).toBe("calc(14 * var(--app-px))")
  expect(scaleText("min(14px, 4.6vw)")).toBe("min(calc(14 * var(--app-px)), 4.6vw)")
  const node = (prop: string, value: string) => { const row = { prop, value }; textSizePlugin().Declaration(row); return row.value }
  expect(node("--fs-body", "16px")).toBe("calc(16 * var(--app-px))")
  expect(node("padding", "16px")).toBe("16px")
  expect(node("font-size", "calc(14 * var(--app-px))")).toBe("calc(14 * var(--app-px))")
})
