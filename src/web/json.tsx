import { useRef, useState } from "react"
import {
  findNodeAtLocation,
  getNodeValue,
  parseTree,
  printParseErrorCode,
  type Node,
  type ParseError,
} from "jsonc-parser"
import { model, provider, type Model, type Provider } from "../shared.ts"
import { Button } from "./button.tsx"
import { useText } from "./language.ts"

function duplicate(node: Node): Node | undefined {
  if (node.type === "object") {
    const seen = new Set<string>()
    for (const prop of node.children ?? []) {
      const key = prop.children![0]
      if (seen.has(key.value) || key.value === "__proto__") return key
      seen.add(key.value)
    }
  }
  for (const child of node.children ?? []) {
    const error = duplicate(child)
    if (error) return error
  }
}
export function validate(text: string, isProvider: boolean) {
  const errors: ParseError[] = []
  const root = parseTree(text, errors, { disallowComments: true })
  function error(offset: number, reason: string) {
    const lines = text.slice(0, offset).split("\n")
    return { error: `${lines.length}:${lines.at(-1)!.length + 1} · ${reason}`, offset }
  }
  if (!root || errors.length)
    return error(errors[0]?.offset ?? 0, errors.length ? printParseErrorCode(errors[0].error) : "JSON")
  const bad = duplicate(root)
  if (bad) return error(bad.offset, "Duplicate or reserved key")
  const result = (isProvider ? provider : model).safeParse(getNodeValue(root))
  if (!result.success) {
    const issue = result.error.issues[0],
      path = issue.path.map((k) => (typeof k === "number" ? k : String(k)))
    if (issue.code === "unrecognized_keys") path.push(issue.keys[0])
    return error(
      findNodeAtLocation(root, path)?.offset ?? root.offset,
      `${path.join(".")} · ${issue.message}`,
    )
  }
  return { data: result.data }
}
type Props =
  | { value: Provider; change: (p: Provider) => void; isProvider: true }
  | { value: Model; change: (m: Model) => void; isProvider: false }
export function JsonEditor(props: Props & { invalid: (value: boolean) => void }) {
  const t = useText(),
    [buffer, set] = useState<string>(),
    [issue, report] = useState<{ error: string; offset: number }>(),
    area = useRef<HTMLTextAreaElement>(null),
    layer = useRef<HTMLPreElement>(null)
  const text = buffer ?? JSON.stringify(props.value, null, 2)
  function input(s: string) {
    set(s)
    const result = validate(s, props.isProvider)
    props.invalid("error" in result)
    if ("error" in result) {
      report(result)
      return
    }
    report(undefined)
    if (props.isProvider) props.change(result.data as Provider)
    else props.change(result.data)
  }
  return (
    <details
      className="studio json-edit"
      onToggle={(e) => {
        if (issue) e.currentTarget.open = true
      }}
    >
      <summary>{t("编辑 JSON", "Edit JSON")}</summary>
      <small>
        {t("仅编辑可管理字段。请勿输入密钥。", "Editable fields only. Keep credentials out of this editor.")}
      </small>
      <div className="syntax">
        <pre aria-hidden="true" ref={layer}>
          {text.split(/("(?:[^"\\]|\\.)*"\s*:?|\b(?:true|false|null|\d+(?:\.\d+)?)\b)/g).map((piece, i) =>
            i % 2 ? (
              <span key={i} className={piece.endsWith(":") ? "property" : "literal"}>
                {piece}
              </span>
            ) : (
              piece
            ),
          )}
          {"\n"}
        </pre>
        <textarea
          spellCheck={false}
          ref={area}
          aria-label="JSON"
          name="configuration-json"
          autoComplete="off"
          aria-invalid={!!issue}
          value={text}
          onScroll={(e) => {
            if (layer.current) {
              layer.current.scrollTop = e.currentTarget.scrollTop
              layer.current.scrollLeft = e.currentTarget.scrollLeft
            }
          }}
          onChange={(e) => input(e.target.value)}
          onBlur={() => {
            if (!issue) set(undefined)
          }}
        />
      </div>
      <small>{Object.keys((props.isProvider ? provider : model).shape).join(" · ")}</small>
      {issue && (
        <div role="alert">
          <button
            type="button"
            onClick={() => {
              area.current?.focus()
              area.current?.setSelectionRange(issue.offset, issue.offset + 1)
            }}
          >
            {issue.error}
          </button>
        </div>
      )}
      <Button type="button" disabled={!!issue} onClick={() => set(undefined)}>
        {t("格式化", "Format")}
      </Button>
      {issue && (
        <Button
          type="button"
          onClick={() => {
            report(undefined)
            set(undefined)
            props.invalid(false)
          }}
        >
          {t("放弃无效文本", "Discard invalid text")}
        </Button>
      )}
    </details>
  )
}
