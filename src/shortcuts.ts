import { z } from "zod"

const functionKey = /^f(?:[1-9]|1[0-2])$/

export function shortcutInputError(input: string, t: (zh: string, en: string) => string) {
  if (/^[^+\s]+$/.test(input.trim()) || input.trim() === "+" || !input.trim())
    return t(
      "单键仅支持 F1–F12。字母和数字请搭配 Ctrl 或 Alt。",
      "Only F1–F12 work alone. Use Ctrl or Alt with letters and numbers.",
    )
  return t("请输入一至两段快捷键，如 F6 或 Ctrl+L ;。", "Enter one or two strokes, e.g. F6 or Ctrl+L ;")
}

// Only the second stroke may be a plain character. Comma separates alternative
// bindings in OpenCode, so it cannot be passed through as a literal key.
function stroke(value: string, second = false) {
  const parts = value.split("+")
  const key = parts.pop()!
  const modifiers = ["ctrl", "alt", "shift"]
  const prefix = modifiers.filter((m) => parts.includes(m))
  if (prefix.length !== parts.length) return
  if (
    !functionKey.test(key) &&
    !(second && /^[a-z0-9;./'`=\[\]\\-]$/.test(key)) &&
    (!/^[a-z0-9]$/.test(key) || !parts.some((m) => m === "ctrl" || m === "alt"))
  )
    return
  return [...prefix, key].join("+")
}
export function normalizeShortcut(input: string) {
  if (input === "") return ""
  const value = input
    .trim()
    .toLowerCase()
    .replace(/\s*\+\s*/g, "+")
    .replace(/\s*→\s*/g, " ")
  if (!value) return
  const parts = value.split(/\s+/)
  const first = stroke(parts[0])
  if (!first || parts.length > 2) return
  if (parts.length === 1) return first
  const second = stroke(parts[1], true)
  if (!second) return
  // Adjacent strokes must not collapse into a named key (F12, Up, lt, gt).
  const joined = first.split("+").at(-1)! + second
  if (/^(?:f\d{1,2}|up|lt|gt)$/.test(joined)) return
  return `${first} ${second}`
}

// OpenTUI's default keymap parses adjacent strokes. A literal space is itself a key.
export function shortcutBinding(value: string) {
  return normalizeShortcut(value)?.replace(" ", "") || false
}

export function shortcutConflict(a: string, b: string) {
  return !!a && !!b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " "))
}

// A printable key after a captured shortcut completes a sequence. A new standalone
// shortcut replaces the old one, unless the user explicitly inserted a space.
export function captureShortcut(current: string, key: string) {
  const single = normalizeShortcut(key)
  const first = normalizeShortcut(current)
  if (first && !first.includes(" ") && (!single || current.endsWith(" "))) {
    const sequence = normalizeShortcut(`${first} ${key}`)
    if (sequence) return shortcutLabel(sequence)
  }
  if (single) return shortcutLabel(single)
}
const chord = z
  .string()
  .max(48)
  .transform((value, ctx) => {
    const key = normalizeShortcut(value)
    if (key !== undefined) return key
    ctx.addIssue({ code: "custom", message: shortcutInputError(value, (zh) => zh) })
    return z.NEVER
  })
export const shortcuts = z
  .strictObject({ tui: chord, web: chord })
  .refine((s) => !shortcutConflict(s.tui, s.web))
export type Shortcuts = z.infer<typeof shortcuts>
export const emptyShortcuts: Shortcuts = { tui: "", web: "" }
export function shortcutLabel(value: string) {
  return value
    .split(" ")
    .map((part) =>
      part
        .split("+")
        .map((part) =>
          part.length <= 1 || /^f\d+$/.test(part)
            ? part.toUpperCase()
            : part[0].toUpperCase() + part.slice(1),
        )
        .join("+"),
    )
    .join(" ")
}
