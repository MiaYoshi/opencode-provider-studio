import type { Plugin } from "@opencode/plugin/tui"
import { bg, bold, fg, StyledText, type TextRenderable } from "@opentui/core"
import { createElement, effect, useTerminalDimensions } from "@opentui/solid"
import { normalizeShortcut, shortcutLabel, type Shortcuts } from "../shortcuts.ts"

// Follow OpenCode's pending sequence so Escape, misses and focus changes clear
// the indicator without another keyboard listener or a separate timer.
export function shortcutHint(ctx: Plugin.Context, bindings: () => Shortcuts) {
  return ctx.ui.slot({
    prepend: "prompt.footer.status",
    render() {
      const size = useTerminalDimensions()
      const text = createElement("text") as TextRenderable
      text.wrapMode = "none"
      text.truncate = true
      text.flexShrink = 1
      text.minWidth = 0
      effect(() => {
        const pending = ctx.keymap.pending()
        const first =
          pending.length === 1 && !pending[0].token ? normalizeShortcut(pending[0].key) : undefined
        const keys = bindings()
        const actions = (["tui", "web"] as const).flatMap((target) => {
          const [prefix, next] = keys[target].split(" ")
          return next && prefix === first
            ? [{ key: shortcutLabel(next), label: target === "tui" ? "TUI" : "Web" }]
            : []
        })
        text.visible = actions.length > 0
        if (!first || !actions.length) return
        const prefix = ` ${shortcutLabel(first)} `
        const chunks = [bg("#B8A6D9")(fg("#50287A")(bold(prefix)))]
        const length = actions.reduce((n, a) => n + a.key.length + a.label.length + 3, prefix.length)
        if (length <= size().width / 2) {
          for (const { key, label } of actions) {
            chunks.push(bold(fg(ctx.theme.text.base)(`  ${key}`)), fg(ctx.theme.text.muted)(` ${label}`))
          }
        }
        text.content = new StyledText(chunks)
      })
      return text as unknown as ReturnType<Parameters<typeof ctx.ui.dialog.show>[0]>
    },
  })
}
