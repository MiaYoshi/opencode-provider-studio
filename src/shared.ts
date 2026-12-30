import { z } from "zod"
import { shortcuts, type Shortcuts } from "./shortcuts.ts"
if (typeof window !== "undefined") z.config({ jitless: true })

export const name = "opencode-provider-studio"
export const packages = {
  Chat: "@opencode/ai/providers/openai-compatible",
  Responses: "@opencode/ai/providers/openai-compatible/responses",
  Anthropic: "@opencode/ai/providers/anthropic-compatible",
  Gemini: "@opencode/ai/providers/google",
}
export const protocols = Object.keys(packages) as (keyof typeof packages)[]
export const scope = z.enum(["global", "project"])
export type Scope = z.infer<typeof scope>
export const safeID = (s: string) =>
  !!s && !["__proto__", "prototype", "constructor"].includes(s) && !/[\x00-\x1f#{}]/.test(s) && s === s.trim()
export const id = z
  .string()
  .max(120)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  .refine(safeID)
export const modelID = z.string().max(256).refine(safeID)
const modelRename = z.strictObject({ pid: id, from: modelID, to: modelID })
export type ModelRename = z.infer<typeof modelRename>
const title = z
  .string()
  .trim()
  .max(200)
  .regex(/^[^{}\x00-\x1f]*$/)
export const endpoint = z
  .string()
  .max(2048)
  .refine((s) => {
    if (!URL.canParse(s) || /[{}\\\s?#]/.test(s)) return false
    const u = new URL(s)
    return (
      !u.username &&
      !u.password &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
    )
  })
const limit = z.number().int().positive().max(100000000).optional()
export const protocolSchema = z.enum(protocols as [keyof typeof packages, ...(keyof typeof packages)[]])
const effort = z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/)
const reasoning = z.union([
  z.strictObject({ supported: z.literal(false) }),
  z.strictObject({
    supported: z.literal(true),
    toggle: z.boolean().optional(),
    effort: z.array(effort).optional(),
    budget: z.strictObject({ min: z.int().optional(), max: z.int().optional() }).optional(),
  }),
])
export const settings = z.strictObject({
  reasoningEffort: effort.optional(),
  reasoningSummary: z.enum(["auto", "concise", "detailed"]).optional(),
  effort: effort.optional(),
  thinkingLevel: effort.optional(),
  enableThinking: z.boolean().optional(),
  thinking: z
    .strictObject({ type: z.enum(["enabled", "disabled", "adaptive"]), budgetTokens: limit })
    .optional(),
})
const compatibility = z.strictObject({
  maxTokensField: z.enum(["max_tokens", "max_completion_tokens"]).optional(),
  reasoningField: z.enum(["reasoning", "reasoning_content", "reasoning_text"]).optional(),
  streamUsage: z.boolean().optional(),
  requireReasoning: z.boolean().optional(),
})
export const variant = z.strictObject({
  id: modelID,
  settings: settings.optional(),
  body: z
    .strictObject({
      temperature: z.number().min(0).max(2).optional(),
      top_p: z.number().min(0).max(1).optional(),
      reasoning_effort: effort.optional(),
    })
    .optional(),
})
const variants = z
  .array(variant)
  .max(64)
  .refine((v) => new Set(v.map((x) => x.id)).size === v.length)
const modalities = z.array(z.string().regex(/^[\w-]{1,40}$/)).max(32)
export const model = z.strictObject({
  name: title.optional(),
  remote: modelID.optional(),
  input: modalities.optional(),
  outputModes: modalities.optional(),
  reasoning: reasoning.optional(),
  variants: variants.optional(),
  settings: settings.optional(),
  compatibility: compatibility.optional(),
  context: limit,
  output: limit,
  tools: z.boolean().optional(),
  disabled: z.boolean().optional(),
  protocol: protocolSchema.optional(),
})
export const provider = z.strictObject({
  name: title,
  url: endpoint,
  protocol: z.enum(protocols as [keyof typeof packages, ...(keyof typeof packages)[]]),
  env: z.string().regex(/^(?:[A-Za-z_][A-Za-z0-9_]*)?$/),
  format: z.enum(["manual", "openai", "openrouter", "litellm"]),
  models: z.record(modelID, model),
})
export type Model = z.infer<typeof model>
export type Provider = z.infer<typeof provider>
export type Providers = Record<string, Provider>
export const parameters = model.omit({ remote: true, name: true, disabled: true })
export type ParametersModel = z.infer<typeof parameters>
export const keys = Object.keys(parameters.shape) as (keyof ParametersModel)[]
export const template = z.strictObject({
  name: title.min(1),
  values: parameters,
  version: z.int().positive().optional(),
})
export const library = z.object({
  templates: z
    .array(template)
    .max(500)
    .refine((ts) => new Set(ts.map((t) => t.name)).size === ts.length),
})
export const preferences = z.strictObject({
  language: z.enum(["zh", "en"]),
  theme: z.enum(["system", "light", "dark"]),
  collapsed: z.boolean(),
  autoMatch: z.boolean().optional(),
  officialOnly: z.boolean().optional(),
})
export type Preferences = z.infer<typeof preferences>
export const listOrder = z.strictObject({
  providers: z.array(id).optional(),
  models: z.record(id, z.array(modelID)),
})
export type ListOrder = z.infer<typeof listOrder>

// Append IDs added outside Studio in file order, discarding duplicates and deleted IDs.
export function orderedIDs(items: Record<string, unknown>, saved?: string[]) {
  if (!Array.isArray(saved)) return Object.keys(items)
  const rest = new Set(Object.keys(items))
  return [...saved.filter((key) => rest.delete(key)), ...rest]
}

// Move only the visible slots so filtered-out entries retain their positions.
export function reorderVisible(all: string[], visible: string[], from: string, to: string) {
  const start = visible.indexOf(from),
    end = visible.indexOf(to)
  if (start < 0 || end < 0 || start === end) return all
  const moved = [...visible]
  moved.splice(start, 1)
  moved.splice(end, 0, from)
  const shown = new Set(visible)
  let index = 0
  return all.map((key) => (shown.has(key) ? moved[index++] : key))
}
export const sources = z
  .array(z.strictObject({ name: id, url: endpoint, enabled: z.boolean() }))
  .max(12)
  .refine((v) => new Set(v.map((s) => s.name)).size === v.length)
export type Sources = z.infer<typeof sources>
export type Listing = {
  first: boolean
  added: string[]
  missing: string[]
  changed: string[]
  same: number
  confirm?: string
}
export type Usage = { key: string; file: string; location: string; from: string; readonly: boolean }
export const archiveName = title.min(1).max(64)
export type ArchiveItem = {
  id: string
  name: string
  at: number
  count: number
  models: number
  current: boolean
}
const archiveCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("create"), name: archiveName }),
  z.strictObject({ type: z.literal("rename"), id: z.uuid(), name: archiveName }),
  z.strictObject({ type: z.literal("remove"), id: z.uuid() }),
  z.strictObject({ type: z.literal("switch"), id: z.uuid() }),
])
export type ArchiveCommand = z.infer<typeof archiveCommand>
const selection = z.strictObject({ providerID: id, model: modelID, variant: modelID.optional() })
export type Selection = z.infer<typeof selection>
export type Library = z.infer<typeof library>
export type Reference = { key: string; source: string; id: string; name: string; values: ParametersModel }
export const probes = ["text", "stream", "tools", "image", "reasoning"] as const
export const probeLabels = {
  text: "文本响应",
  stream: "流式输出",
  tools: "工具调用",
  image: "图片输入",
  reasoning: "推理",
}
export type Probe = (typeof probes)[number]
export type Evidence = {
  probe: Probe
  protocol: Provider["protocol"]
  status: "通过" | "失败" | "未确认"
  detail: string
  ms: number
  at: number
  stale?: boolean
}
export type Origins = Record<string, string>
export const sourceKey = (pid: string, mid: string, field: string) => JSON.stringify([pid, mid, field])
export const equalValue = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)
export const blank = (): Provider => ({
  name: "",
  url: "",
  protocol: "Chat",
  env: "",
  format: "manual",
  models: {},
})
export type Edit = { path: string[]; before?: unknown; after?: unknown }
export function changes(a: Providers, b: Providers): Edit[] {
  const out: Edit[] = []
  function walk(x: unknown, y: unknown, path: string[]) {
    if (x === y) return
    if (path.length >= 4) {
      if (!equalValue(x, y)) out.push({ path, before: x, after: y })
      return
    }
    if (x && y && typeof x === "object" && typeof y === "object") {
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)]))
        walk(
          Object.hasOwn(x, key) ? Reflect.get(x, key) : undefined,
          Object.hasOwn(y, key) ? Reflect.get(y, key) : undefined,
          [...path, key],
        )
      return
    }
    out.push({ path, before: x, after: y })
  }
  walk(a, b, [])
  return out
}
export function get(root: unknown, path: string[]): unknown {
  return path.reduce<unknown>(
    (obj, k) => (obj && typeof obj === "object" && Object.hasOwn(obj, k) ? Reflect.get(obj, k) : undefined),
    root,
  )
}
const draftFields = {
  version: z.string(),
  providers: z.record(id, provider),
  metadata: z.strictObject({ revision: z.string(), library: library.strict() }).optional(),
  replacements: z.record(z.string(), selection).optional(),
  origins: z.record(z.string(), title).optional(),
}
export const action = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("shortcuts"),
    change: z.strictObject({ before: shortcuts, value: shortcuts }).optional(),
  }),
  z.strictObject({ kind: z.literal("catalog"), version: z.string().optional() }),
  z.strictObject({ kind: z.literal("preferences"), value: preferences }),
  z.strictObject({
    kind: z.literal("reorder"),
    version: z.string(),
    pid: id.optional(),
    before: z.array(modelID),
    after: z.array(modelID),
  }),
  z.strictObject({ kind: z.literal("sources"), version: z.string(), sources }),
  z.strictObject({ kind: z.literal("refreshSource"), version: z.string(), name: id }),
  z.strictObject({ kind: z.literal("baseline"), version: z.string(), token: z.string() }),
  z.strictObject({ kind: z.literal("archives"), version: z.string(), command: archiveCommand.optional() }),
  z.strictObject({ kind: z.literal("import"), version: z.string(), text: z.string().max(1500000) }),
  z.strictObject({ kind: z.literal("export"), version: z.string(), ids: z.array(id), bundle: z.boolean() }),
  z.strictObject({
    kind: z.literal("library"),
    version: z.string(),
    library: library.strict(),
    revision: z.string(),
  }),
  z.strictObject({
    kind: z.literal("probe"),
    version: z.string(),
    id,
    model: modelID,
    protocol: protocolSchema,
    probe: z.enum(probes),
    confirmed: z.literal(true),
  }),
  z.strictObject({ kind: z.literal("evidence"), version: z.string(), id, model: modelID }),
  z.strictObject({ kind: z.literal("read"), scope }),
  z.strictObject({ kind: z.literal("availability"), id }),
  z.strictObject({ kind: z.literal("save"), ...draftFields, renameModel: modelRename.optional() }),
  z.strictObject({
    kind: z.literal("preview"),
    ...draftFields,
    keep: z.array(z.string()).default([]),
    overwrite: z.array(z.string()).default([]),
  }),
  z.strictObject({ kind: z.literal("apply"), token: z.string() }),
  z.strictObject({
    kind: z.literal("discover"),
    version: z.string(),
    id,
    provider,
    format: z.enum(["openai", "openrouter", "litellm"]).optional(),
    path: z
      .string()
      .max(1024)
      .regex(/^\/(?!\/)[^\\\s?#{}]*$/)
      .optional(),
  }),
  z.strictObject({
    kind: z.literal("test"),
    version: z.string(),
    id,
    provider,
    model: modelID,
    confirmed: z.literal(true),
  }),
  z.strictObject({ kind: z.literal("connect"), version: z.string(), id, label: title.optional() }),
  z.strictObject({ kind: z.literal("accounts"), version: z.string(), id }),
  z.strictObject({
    kind: z.literal("account"),
    version: z.string(),
    id,
    accountID: z.string().min(1),
    revision: z.string().min(1),
    change: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("rename"), label: title.min(1) }),
      z.strictObject({ type: z.literal("replace"), label: title.min(1), confirmed: z.literal(true) }),
      z.strictObject({ type: z.literal("remove"), confirmed: z.literal(true) }),
      z.strictObject({ type: z.literal("activate") }),
    ]),
  }),
  z.strictObject({ kind: z.literal("web") }),
  z.strictObject({ kind: z.literal("status") }),
])
export type Action = z.input<typeof action>
export type Account = {
  id: string
  label: string
  method: "key" | "oauth" | "external"
  active: boolean
  shared: boolean
}
export type AccountChange = Extract<Action, { kind: "account" }>["change"]
export type AccountList = { items: Account[]; revision: string }
export type Snapshot = {
  shortcuts: Shortcuts
  preferences: Preferences
  listOrder: ListOrder
  sources: Sources
  refreshed: Record<string, number>
  usages: Usage[]
  project: string
  version: string
  scope: Scope
  file: string
  providers: Providers
  locked: string[]
  other: string[]
  connected: string[]
  available: string[]
  library: Library
  revision: string
  origins: Origins
  effective: Record<string, string[]>
  protected: string[]
}
export type Preview = {
  restored?: string[]
  token: string
  edits: Edit[]
  conflicts: (Edit & { current: unknown })[]
  file: string
}
export type Reply = {
  shortcuts?: Shortcuts
  accounts?: AccountList
  connected?: boolean
  available?: string[]
  listing?: Listing
  archives?: ArchiveItem[]
  providers?: Providers
  library?: Library
  text?: string
  partial?: boolean
  refreshed?: number
  error?: string
  snapshot?: Snapshot
  preview?: Preview
  url?: string
  models?: string[]
  declarations?: Record<string, ParametersModel>
  catalog?: Reference[]
  revision?: string
  evidence?: Evidence[]
  message?: string
}
export type Call = (input: Action, key?: string, signal?: AbortSignal) => Promise<Reply>
export class Notice extends Error {}
export function slug(input: string) {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}
