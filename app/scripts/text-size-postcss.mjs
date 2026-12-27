// Sizes stay written in px. Only text follows the reader's own size setting,
// through --app-px in src/styles/text-size.css: 1px at the default setting.
const TEXT = /^(?:font|font-size|--fs-.+)$/u
export const scaleText = value => value.replace(/(?<![\w.-])(\d*\.?\d+)(px|rem)\b/gu,
  (_, size, unit) => `calc(${Number((Number(size) * (unit === "rem" ? 16 : 1)).toFixed(4))} * var(--app-px))`)

export const textSizePlugin = () => ({
  postcssPlugin: "trainoracle-text-size",
  Declaration(node) {
    if (!TEXT.test(node.prop) || node.value.includes("--app-px")) return
    const value = scaleText(node.value)
    if (value !== node.value) node.value = value
  },
})
textSizePlugin.postcss = true
