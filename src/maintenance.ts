import { isDeepStrictEqual as equal } from "node:util"
import { decode, nativeProvider, patch, view, type load } from "./config.ts"
import {
  get,
  id,
  library,
  modelID,
  Notice,
  type Library,
  type Selection,
  type ModelRename,
  type Usage,
  type Edit,
  type Listing,
  type ParametersModel,
} from "./shared.ts"
import { hash } from "./records.ts"

type Document = ReturnType<typeof load>
export function transfer(doc: Document, ids: string[], data?: Library) {
  const allowed = new Set(ids)
  const providers = Object.fromEntries(
    Object.entries(doc.providers)
      .filter(([pid]) => allowed.has(pid))
      .map(([pid, p]) => [pid, nativeProvider({ ...p, env: "" })]),
  )
  return JSON.stringify(
    data ? { studio: 1, providers, library: { templates: data.templates } } : { providers },
    null,
    2,
  )
}
export function parseTransfer(text: string) {
  const doc = decode(text)
  const bundled = "studio" in doc || "library" in doc
  if (bundled && doc.studio !== 1) throw new Notice("配置包版本不支持。")
  if (!doc.providers) throw new Notice("缺少 providers。")
  const { providers, locked, protectedFields } = view(text)
  if (locked.length || protectedFields.length)
    throw new Notice("包含无法识别的供应商或高级字段，已取消导入。")
  for (const p of Object.values(providers)) {
    p.env = ""
    p.format = "manual"
  }
  const data = library.safeParse(doc.library)
  if (bundled && !data.success) throw new Notice("配置包的模板无效。")
  return { providers, library: bundled ? data.data : undefined }
}

// Only expose model selectors, never arbitrary strings, prompts or sibling settings.
function selectors(doc: Pick<Document, "file" | "doc">, readonly: boolean) {
  const rows: (Usage & { path: (string | number)[]; value: Selection; objectKey?: string })[] = []
  function visit(v: unknown, path: (string | number)[]) {
    const key = path.at(-1)
    if (
      typeof key === "string" &&
      ["model", "small_model", "smallModel", "default_model", "defaultModel"].includes(key)
    ) {
      const objectKey = get(v, ["model"]) !== undefined ? "model" : "modelID"
      const slash = typeof v === "string" ? v.indexOf("/") : -1
      const pid = typeof v === "string" ? v.slice(0, slash) : get(v, ["providerID"])
      const [mid, variant] =
        typeof v === "string" ? v.slice(slash + 1).split("#") : [get(v, [objectKey]), get(v, ["variant"])]
      if (
        (typeof v !== "string" || (slash > 0 && v.split("#").length <= 2)) &&
        id.safeParse(pid).success &&
        modelID.safeParse(mid).success &&
        (variant === undefined || modelID.safeParse(variant).success)
      ) {
        const value = { providerID: pid, model: mid, variant } as Selection
        const from = `${pid}/${mid}${variant ? "#" + variant : ""}`
        rows.push({
          key: hash([doc.file, path, from]),
          file: doc.file,
          location: path.join("."),
          from,
          readonly,
          path,
          value,
          objectKey: typeof v === "string" ? undefined : objectKey,
        })
        return
      }
    }
    if (Array.isArray(v)) v.forEach((x, i) => visit(x, [...path, i]))
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        if (
          !path.length &&
          ![
            "model",
            "small_model",
            "smallModel",
            "defaultModel",
            "default_model",
            "agents",
            "agent",
            "commands",
            "command",
            "experimental",
          ].includes(k)
        )
          continue
        if (["headers", "settings", "env", "body", "options"].includes(k)) continue
        visit(x, [...path, k])
      }
  }
  visit(doc.doc, [])
  return rows
}
export function usages(doc: Pick<Document, "file" | "doc">, other: Document): Usage[] {
  return [...selectors(doc, false), ...selectors(other, true)].map(
    ({ key, file, location, from, readonly }) => ({ key, file, location, from, readonly }),
  )
}
export function renamedReferences(base: Document, { pid, from, to }: ModelRename) {
  return Object.fromEntries(
    selectors(base, false)
      .filter(({ value }) => value.providerID === pid && value.model === from)
      .map(({ key, value }) => [key, { ...value, model: to }]),
  )
}
export function replace(
  doc: Document,
  text: string,
  changes: Record<string, Selection>,
  effective: Record<string, string[]>,
  edits: Edit[],
  rename?: ModelRename,
) {
  const candidates = new Map(selectors(doc, false).map((r) => [r.key, r]))
  const next = view(text).providers
  for (const [key, target] of Object.entries(changes)) {
    const row = candidates.get(key)
    if (!row) throw new Notice("引用已变化或来自只读范围，请刷新。")
    const { providerID: pid, model: mid, variant } = target
    const m = next[pid]?.models[mid],
      name = `${pid}/${mid}`
    if (!m || m.disabled || !Object.hasOwn(next[pid].models, mid)) throw new Notice("替代模型不可用。")
    const prior = doc.providers[pid]
    const previousID = rename?.pid === pid && rename.to === mid ? rename.from : mid
    if (
      variant &&
      !m.variants?.some((v) => v.id === variant) &&
      !(
        prior?.protocol === next[pid].protocol &&
        equal(prior.models[previousID], m) &&
        effective[`${pid}/${previousID}`]?.includes(variant)
      )
    )
      throw new Notice("无法确认替代变体可用，请先保存模型或改用默认档位。")
    const after = name + (variant ? "#" + variant : "")
    if (after === row.from) continue
    if (row.objectKey) {
      text = patch(text, [...row.path, "providerID"], pid)
      text = patch(text, [...row.path, row.objectKey], mid)
      if (variant || row.value.variant) text = patch(text, [...row.path, "variant"], variant)
    } else text = patch(text, row.path, after)
    edits.push({ path: ["引用", row.location], before: row.from, after })
  }
  return text
}
export type Inventory = Record<string, ParametersModel>
export function compare(previous: Inventory | undefined, next: Inventory): Listing {
  const result: Listing = { first: !previous, added: [], changed: [], missing: [], same: 0 }
  if (previous) {
    for (const key of Object.keys(next)) {
      if (!Object.hasOwn(previous, key)) result.added.push(key)
      else if (equal(previous[key], next[key])) result.same++
      else result.changed.push(key)
    }
    result.missing = Object.keys(previous).filter((k) => !Object.hasOwn(next, k))
  }
  return result
}
