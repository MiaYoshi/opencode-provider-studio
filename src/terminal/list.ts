import type { Plugin } from "@opencode/plugin/tui"
import {
  StyledText,
  bg,
  bold,
  fg,
  type TextRenderable,
  type BoxRenderable,
  type InputRenderable,
  type KeyEvent,
  type CliRenderer,
} from "@opentui/core"
import { createElement, insertNode, onResize, useKeyboard, useRenderer } from "@opentui/solid"
import { captureShortcut } from "../shortcuts.ts"

export type Translate = (zh: string, en: string) => string
export type Row = {
  value: string
  title: string
  detail?: string
  search?: string
  action?: boolean
  muted?: boolean
  disabled?: boolean
}
export type Position = { query: string; value?: string }
type List = {
  title: string
  subtitle?: string
  rows: Row[]
  tabs?: string[]
  tab?: number
  position?: Position
  sortable?: boolean
  refresh?: () => Promise<boolean>
  multiple?: boolean
  empty?: string
}
type Choice =
  | { type: "tab"; tab: number }
  | { type: "select"; value: string }
  | { type: "many"; values: string[] }
  | { type: "move"; from: string; to: string; visible: string[] }

const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ")
const cells = (s: string) =>
  typeof Bun !== "undefined"
    ? Bun.stringWidth(s)
    : [...s].reduce(
        (n, c) =>
          n +
          (/\p{Mark}/u.test(c)
            ? 0
            : /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff01-\uff60\u{1f300}-\u{1faff}]/u.test(
                  c,
                )
              ? 2
              : 1),
        0,
      )
// Keep the release suffix visible on long model IDs, including vendor-prefixed IDs.
function clip(text: string, width: number) {
  const s = clean(text)
  if (cells(s) <= width) return s
  let left = "",
    right = ""
  for (const c of s) {
    if (cells(left + c) > Math.floor(width * 0.55)) break
    left += c
  }
  for (const c of [...s].reverse()) {
    if (cells(left + c + right) >= width) break
    right = c + right
  }
  return left + "…" + right
}
function columns(left: string, right: string, width: number) {
  const r = right ? clip(right, Math.floor(width * 0.55)) : ""
  const l = clip(left, width - cells(r) - 1)
  return l + " ".repeat(Math.max(0, width - cells(l) - cells(r))) + r
}

type View = {
  draw: (width?: number, height?: number) => void
  key: (e: KeyEvent) => void
  dispose?: () => void
}
type Surface = {
  text: TextRenderable
  input: InputRenderable
  footer: TextRenderable
  renderer: CliRenderer
  contentWidth: (columns: number) => number
}
const mediumWidth = 60
type HostDialog = Plugin.Context["ui"]["dialog"]
export type Panel = ReturnType<typeof createPanel>
export const closed = Symbol("Panel closed")

// The host restores focus to the conversation on clear(). Keep the same dialog,
// text node and keyboard subscription until the entire command exits.
export function createPanel(ctx: Plugin.Context, t: Translate) {
  const host = ctx.ui.dialog
  let surface: Surface | undefined,
    view: View | undefined,
    ended = false
  let cancel: (() => void) | undefined
  let restoreWidth: (() => void) | undefined
  function stop() {
    ended = true
    restoreWidth?.()
    view?.dispose?.()
    view = undefined
    cancel?.()
    cancel = undefined
  }
  function show<T>(mount: (area: Surface, finish: (result: T) => void) => View) {
    if (ended) return Promise.reject<T>(closed)
    return new Promise<T>((resolve, reject) => {
      cancel = () => reject(closed)
      function start(area: Surface) {
        const { input } = area
        input.blur()
        input.visible = false
        area.footer.visible = false
        view = mount(area, (value) => {
          view?.dispose?.()
          view = undefined
          cancel = undefined
          if (input.visible) input.blur()
          resolve(value)
        })
        view.draw()
      }
      if (surface) return start(surface)
      host.show(() => {
        const box = createElement("box") as BoxRenderable,
          text = createElement("text") as TextRenderable,
          input = createElement("input") as InputRenderable,
          footer = createElement("text") as TextRenderable
        // Match the one row of top padding supplied by the host dialog.
        box.paddingBottom = 1
        input.maxLength = 1500000
        input.marginLeft = 2
        input.marginRight = 2
        insertNode(box, text)
        insertNode(box, input)
        insertNode(box, footer)
        const renderer = useRenderer()
        let panelWidth = mediumWidth
        surface = {
          text,
          input,
          footer,
          renderer,
          contentWidth: (columns) => Math.max(1, Math.min(panelWidth, columns - 2) - 4),
        }
        // OpenCode's next preset is 88 columns. Resize only the current dialog
        // frame, keeping its own centering, maxWidth and mouse hit area intact.
        // The render callback returns the box before OpenTUI attaches it.
        queueMicrotask(() => {
          if (ended || box.isDestroyed) return
          const frame = box.parent
          if (!frame || frame === renderer.root || frame.getWidth().value !== mediumWidth) return
          const pixels = renderer.resolution?.width
          const cell = pixels && pixels > 0 ? pixels / renderer.width : 14
          panelWidth = mediumWidth + Math.round(100 / cell)
          frame.width = panelWidth
          restoreWidth = () => {
            if (!frame.isDestroyed && frame.getWidth().value === panelWidth) frame.width = mediumWidth
            restoreWidth = undefined
          }
          view?.draw()
        })
        // The host handles modal commands before useKeyboard. Scope this layer
        // to the rendered Studio dialog so other dialogs retain their own Esc.
        ctx.keymap.layer(() => ({
          mode: "modal",
          priority: 10,
          commands: [
            {
              id: "opencode-provider-studio.back",
              bind: "escape",
              title: "Provider Studio: Back",
              run: (_input, event) => {
                if (!event || ended) return false
                event.preventDefault()
                event.stopPropagation()
                if (!event.repeated) view?.key(event)
              },
            },
          ],
        }))
        onResize((w, h) => view?.draw(w, h))
        useKeyboard((e) => {
          if (e.ctrl && e.name === "c") return
          if (!view) {
            e.preventDefault()
            return
          }
          if (e.name === "escape") e.stopPropagation()
          view.key(e)
        })
        start(surface)
        return box as unknown as ReturnType<Parameters<typeof host.show>[0]>
      }, stop)
    })
  }
  function close() {
    if (ended) return
    stop()
    if (surface) host.clear()
  }
  const list = (opts: List) =>
    show<Choice | undefined>((area, finish) => listView(ctx, t, opts, area, finish))
  const select: HostDialog["select"] = async (options) => {
    const selected = options.options.findIndex((opt) => opt.value === options.current && !opt.disabled)
    const result = await list({
      title: options.title,
      position: {
        query: "",
        value: String(selected < 0 ? options.options.findIndex((opt) => !opt.disabled) : selected),
      },
      rows: options.options.map((opt, index) => ({
        title: opt.title,
        value: String(index),
        detail: opt.footer ?? opt.description,
        muted: opt.disabled,
        disabled: opt.disabled,
      })),
    })
    return result?.type === "select" ? options.options[Number(result.value)].value : undefined
  }
  const prompt = (opts: Parameters<HostDialog["prompt"]>[0] & { captureShortcut?: boolean }) =>
    show<string | undefined>(({ text, input, footer, renderer, contentWidth }, finish) => {
      input.visible = true
      footer.visible = true
      input.placeholder = opts.placeholder ?? ""
      input.value = opts.value ?? ""
      input.cursorOffset = cells(input.value)
      input.focus()
      return {
        draw(w = renderer.width, h = renderer.height) {
          const width = contentWidth(w)
          const muted = fg(ctx.theme.text.muted)
          text.content = new StyledText([
            bold(fg(ctx.theme.text.base)("  " + clip(opts.title, width))),
            ...(opts.description ? [muted("\n  " + clip(opts.description, width))] : []),
          ])
          const help = t("Enter 确定   Esc 取消", "Enter Accept   Esc Cancel")
          footer.content = new StyledText([
            ...(h >= 8 ? [muted("  " + "─".repeat(width) + "\n")] : []),
            muted("  " + (cells(help) <= width ? help : "Enter   Esc")),
          ])
        },
        key(e) {
          if (opts.captureShortcut && !e.super && !e.hyper) {
            // OpenTUI reports terminal Alt as meta, including Ctrl+Alt chords.
            const alt = e.meta || e.option
            const clear = !e.ctrl && !alt && !e.shift && (e.name === "backspace" || e.name === "delete")
            const chord = clear
              ? ""
              : captureShortcut(
                  input.value,
                  [e.ctrl && "ctrl", alt && "alt", e.shift && "shift", e.name].filter(Boolean).join("+"),
                )
            if (chord !== undefined) {
              e.preventDefault()
              e.stopPropagation()
              if (e.repeated) return
              input.value = chord
              input.cursorOffset = input.value.length
              return
            }
          }
          if (e.name !== "return" && e.name !== "escape") return
          e.preventDefault()
          finish(e.name === "return" ? input.value : undefined)
        },
      }
    })
  function message(opts: { title: string; message: string }, confirm: boolean) {
    return show<boolean>(({ text, renderer, contentWidth }, finish) => {
      let offset = 0,
        last = 0,
        yes = false
      function draw(w = renderer.width, h = renderer.height) {
        const width = contentWidth(w),
          page = Math.max(1, h - 7)
        const lines = opts.message.split("\n").flatMap((s) => {
          const parts: string[] = []
          let line = ""
          for (const ch of clean(s)) {
            if (cells(line + ch) > width) {
              parts.push(line)
              line = ""
            }
            line += ch
          }
          parts.push(line)
          return parts
        })
        last = Math.max(0, lines.length - page)
        offset = Math.min(last, offset)
        const ink = fg(ctx.theme.text.base),
          muted = fg(ctx.theme.text.muted)
        const chunks = [
          bold(ink("  " + clip(opts.title, width))),
          ink("\n  " + lines.slice(offset, offset + page).join("\n  ")),
          muted("\n  " + (last ? "↑↓  " : "")),
        ]
        if (confirm) {
          const active = (s: string) => bg("#B8A6D9")(fg("#50287A")(s))
          chunks.push(
            muted("←→  "),
            (yes ? muted : active)(t(" 取消 ", " Cancel ")),
            muted("  "),
            (yes ? active : muted)(t(" 确认 ", " Confirm ")),
          )
        } else chunks.push(muted(t("Enter / Esc 返回", "Enter / Esc Back")))
        text.content = new StyledText(chunks)
      }
      return {
        draw,
        key(e) {
          e.preventDefault()
          if (e.name === "escape" || e.name === "return") return finish(e.name === "return" && yes)
          if (e.name === "up" || e.name === "down")
            offset = Math.min(last, Math.max(0, offset + (e.name === "up" ? -1 : 1)))
          if (confirm && (e.name === "left" || e.name === "right" || e.name === "tab")) yes = !yes
          draw()
        },
      }
    })
  }
  return {
    list,
    select,
    prompt,
    wait<T>(title: string, detail: string, send: () => Promise<T>) {
      return show<{ value: T } | { error: unknown } | undefined>(
        ({ text, renderer, contentWidth }, finish) => {
          const started = Date.now()
          let active = true
          function draw(w = renderer.width) {
            const width = contentWidth(w)
            text.content = new StyledText([
              bold(fg(ctx.theme.text.base)("  " + clip(title, width))),
              fg(ctx.theme.text.muted)("\n  " + clip(detail, width)),
              fg(ctx.theme.text.base)(
                "\n\n  " +
                  t("等待响应", "Waiting for response") +
                  ` · ${Math.floor((Date.now() - started) / 1000)} s`,
              ),
              fg(ctx.theme.text.muted)("\n  " + t("Esc 返回，不撤回请求", "Esc Back (request continues)")),
            ])
          }
          const timer = setInterval(draw, 1000)
          Promise.resolve()
            .then(send)
            .then(
              (value) => {
                if (active) finish({ value })
              },
              (error) => {
                if (active) finish({ error })
              },
            )
          return {
            draw,
            key(e) {
              e.preventDefault()
              if (e.name === "escape") finish(undefined)
            },
            dispose() {
              active = false
              clearInterval(timer)
            },
          }
        },
      ).then((result) => {
        if (result && "error" in result) throw result.error
        return result?.value
      })
    },
    confirm: (opts: Parameters<HostDialog["confirm"]>[0]) => message(opts, true),
    alert: async (opts: Parameters<HostDialog["alert"]>[0]) => {
      await message(opts, false)
    },
    close,
    get ended() {
      return ended
    },
  }
}
function listView(
  ctx: Plugin.Context,
  t: Translate,
  opts: List,
  { text, renderer, contentWidth }: Surface,
  resolve: (choice: Choice | undefined) => void,
): View {
  const state = opts.position ?? { query: "" }
  const selected = new Set<string>()
  const filter = () => {
    const terms = state.query.toLowerCase().trim().split(/\s+/).filter(Boolean)
    return !terms.length
      ? opts.rows
      : opts.rows.filter((row) => {
          if (row.action) return false
          const haystack = [row.title, row.detail, row.search].join(" ").toLowerCase()
          return terms.every((q) => haystack.includes(q))
        })
  }
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false
  const ink = fg(ctx.theme.text.base),
    muted = fg(ctx.theme.text.muted)
  const highlight = bg("#B8A6D9"),
    active = fg("#50287A")
  const tab = opts.tab ?? 0
  let visible = filter(),
    cursor = Math.max(
      0,
      visible.findIndex((row) => row.value === state.value),
    ),
    page = 1
  function draw(w = renderer.width, h = renderer.height) {
    const width = contentWidth(w)
    const narrow = width < 45
    const chunks: StyledText["chunks"] = []
    function line(...parts: StyledText["chunks"]) {
      chunks.push(ink(chunks.length ? "\n  " : "  "), ...parts)
    }
    line(bold(ink(columns(opts.title, opts.subtitle ?? "", width))))
    if (opts.tabs) {
      const total = opts.tabs.reduce((n, s) => n + cells(s), 0)
      const compact = total + 8 > width
      const gap = compact ? " " : total + 14 > width ? "" : "  "
      const labels =
        compact && total + 3 > width
          ? opts.tabs.map((label) => clip(label, Math.floor((width - 3) / 4)))
          : opts.tabs
      line(
        ...labels.flatMap((item, i) => {
          const label = compact ? item : ` ${item} `
          return [
            i === tab ? highlight(active(bold(label))) : muted(label),
            ink(i === opts.tabs!.length - 1 ? "" : gap),
          ]
        }),
      )
    }
    const count = opts.multiple
      ? `${selected.size}/${opts.rows.length}`
      : visible.length
        ? `${cursor + 1}/${visible.length}`
        : "0"
    const actions = visible.findIndex((row) => row.action)
    const filterHint =
      !opts.tabs && actions > 0
        ? t("输入筛选  ·  Tab 操作", "Type to filter · Tab Actions")
        : t("输入筛选", "Type to filter")
    line(muted(columns(state.query ? `/ ${state.query}▏` : filterHint, count, width)))
    page = Math.min(11, Math.max(1, h - (opts.tabs ? 10 : 9)))
    const start = Math.max(0, Math.min(cursor - Math.floor(page / 2), visible.length - page))
    if (!visible.length) line(muted(clip(opts.empty ?? t("没有匹配项", "No results"), width)))
    for (const [i, row] of visible.slice(start, start + page).entries()) {
      if (i && start + i === actions) line(muted("· ".repeat(Math.floor(width / 2))))
      const focused = i + start === cursor
      const prefix = opts.multiple ? (selected.has(row.value) ? "[✓] " : "[ ] ") : ""
      const label = prefix + row.title
      const full = columns(label, row.detail ?? "", width - 3)
      if (focused) line(highlight(active(bold(`› ${full} `))))
      else {
        const right = row.detail ? clip(row.detail, Math.floor((width - 3) * 0.55)) : ""
        const left = right ? full.slice(0, -right.length) : full
        line((row.muted ? muted : ink)("  " + left), muted(right))
      }
    }
    line(muted("─".repeat(width)))
    const help = opts.multiple
      ? t("空格 勾选   Enter 添加   Esc 取消", "Space Mark  Enter Add  Esc Cancel")
      : (opts.tabs ? t("←→ 切页  ", "←→ Tab  ") : "") +
        (narrow ? "↑↓  " : t("↑↓ 选择  ", "↑↓ Select  ")) +
        t("Enter 打开  Esc ", "Enter Open  Esc ") +
        (opts.tabs ? t("退出", "Exit") : t("返回", "Back"))
    if (opts.sortable) line(muted(t("Shift+↑↓ 调整顺序", "Shift+↑↓ Reorder")))
    line(muted(clip(help, width)))
    // Solid's content prop stringifies rich text. Use OpenTUI's native setter.
    text.content = new StyledText(chunks)
  }
  function finish(choice?: Choice) {
    state.value = visible[cursor]?.value
    resolve(choice)
  }
  if (opts.refresh) {
    let busy = false
    timer = setInterval(async () => {
      if (busy) return
      busy = true
      try {
        const pending = await opts.refresh!()
        if (!pending) clearInterval(timer)
        if (!disposed && !text.isDestroyed) {
          const key = visible[cursor]?.value
          visible = filter()
          cursor = Math.max(
            0,
            visible.findIndex((item) => item.value === key),
          )
          draw()
        }
      } catch {
        clearInterval(timer)
      } finally {
        busy = false
      }
    }, 1000)
  }
  return {
    draw,
    dispose() {
      disposed = true
      clearInterval(timer)
    },
    key(e) {
      if (e.meta || e.ctrl) return
      const key = e.name,
        row = visible[cursor]
      e.preventDefault()
      if (key === "escape") return finish()
      if (key === "return") {
        if (opts.multiple) return finish({ type: "many", values: [...selected] })
        if (row && !row.disabled) return finish({ type: "select", value: row.value })
        return
      }
      if (opts.tabs && (key === "left" || key === "right" || key === "tab"))
        return finish({
          type: "tab",
          tab: (tab + (key === "left" || e.shift ? -1 : 1) + opts.tabs.length) % opts.tabs.length,
        })
      if (key === "tab") {
        const actions = visible.findIndex((item) => item.action)
        if (actions > 0) cursor = cursor >= actions ? 0 : actions
      } else if (key === "up" || key === "down") {
        const step = key === "up" ? -1 : 1
        if (e.shift && opts.sortable) {
          const target = visible[cursor + step]
          if (row && target && !row.action && !target.action && !row.muted && !target.muted)
            return finish({
              type: "move",
              from: row.value,
              to: target.value,
              visible: visible.filter((r) => !r.action && !r.muted).map((r) => r.value),
            })
          return
        }
        cursor = (cursor + step + visible.length) % Math.max(1, visible.length)
      } else if (key === "pageup" || key === "pagedown")
        cursor = Math.max(0, Math.min(visible.length - 1, cursor + (key === "pageup" ? -page : page)))
      else if (key === "home" || key === "end") cursor = key === "home" ? 0 : Math.max(0, visible.length - 1)
      else if (opts.multiple && (key === "space" || e.sequence === " ")) {
        if (row) {
          if (selected.has(row.value)) selected.delete(row.value)
          else selected.add(row.value)
        }
      } else {
        if (key === "backspace") state.query = [...state.query].slice(0, -1).join("")
        else if ([...e.sequence].length === 1 && e.sequence >= " ") state.query += e.sequence
        else return
        visible = filter()
        cursor = 0
      }
      draw()
    },
  }
}
