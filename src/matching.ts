import {
  keys,
  parameters,
  sourceKey,
  equalValue,
  type Model,
  type Reference,
  type ParametersModel,
  type Library,
  type Origins,
  type Provider,
} from "./shared.ts"

export const labels: Record<keyof ParametersModel, string> = {
  context: "上下文",
  output: "最大输出",
  tools: "工具调用",
  input: "输入模态",
  outputModes: "输出模态",
  protocol: "调用协议",
  reasoning: "推理控制",
  variants: "自定义变体",
  settings: "请求参数",
  compatibility: "兼容性",
}
export const defaults: Reference[] = [
  {
    key: "builtin:chat",
    source: "内置",
    name: "文本对话",
    id: "chat",
    values: { protocol: "Chat", input: ["text"], outputModes: ["text"] },
  },
  {
    key: "builtin:vision",
    source: "内置",
    name: "多模态工具调用",
    id: "vision",
    values: { tools: true, input: ["text", "image"], outputModes: ["text"] },
  },
  {
    key: "builtin:reason",
    source: "内置",
    name: "Responses 推理",
    id: "reason",
    values: { protocol: "Responses", reasoning: { supported: true, effort: ["low", "medium", "high"] } },
  },
]
export function copyFields(m: Model): ParametersModel {
  return parameters.parse(Object.fromEntries(keys.filter((k) => m[k] !== undefined).map((k) => [k, m[k]])))
}
export function references(catalog: Reference[], library: Library) {
  return [
    ...library.templates.map((t) => ({
      key: "custom:" + t.name,
      id: t.name,
      name: t.name + " · v" + (t.version ?? 1),
      values: t.values,
      source: "自定义",
    })),
    ...defaults,
    ...catalog,
  ]
}
export const matchModes = [
  ["id", "模型 ID 匹配", "Model ID"],
  ["template", "模板匹配", "Template"],
  ["catalog", "来源匹配", "Source"],
] as const
export type MatchMode = (typeof matchModes)[number][0]

export function catalogSources(catalog: Reference[]) {
  const sources = new Map<string, Reference[]>()
  for (const ref of catalog) {
    const entries = sources.get(ref.source)
    if (entries) entries.push(ref)
    else sources.set(ref.source, [ref])
  }
  return [...sources].sort(([a], [b]) => catalogLabel(a).localeCompare(catalogLabel(b)))
}
export function catalogLabel(source: string) {
  return source.replace(/^external:/, "")
}
export function originLabel(origin: string) {
  return origin.replace(/^(?:OpenCode|Models\.dev) · /, "")
}
export function modelChoices(catalog: Reference[], id: string, similarity: boolean) {
  if (!similarity) return { candidates: catalog, suggested: "" }
  const { hits, suggested } = matchByID(catalog, id)
  return { candidates: hits.map(({ ref }) => ref), suggested }
}
export function matchByID(catalog: Reference[], id: string) {
  const hits = matcher(catalog)(id)
  const best = hits[0]
  return {
    hits,
    suggested: best && best.score >= 0.99 && best.score !== hits[1]?.score ? best.ref.key : "",
  }
}
export function recommend(id: string): Provider["protocol"] | undefined {
  if (/\bclaude/i.test(id)) return "Anthropic"
  if (/\bgemini/i.test(id)) return "Gemini"
  if (/\b(gpt-[5-9]|o[134](?:-|$))/i.test(id)) return "Responses"
  if (/\b(gpt|qwen|deepseek|llama|mistral)/i.test(id)) return "Chat"
}
const minimumSimilarity = 0.54

function modelParts(id: string) {
  const raw = id.trim().toLowerCase()
  const leaf = raw.slice(raw.lastIndexOf("/") + 1)
  const tokens = leaf.match(/\p{L}+|\p{N}+/gu) ?? []
  const compact = tokens.join("")
  const pairs = new Set<string>()
  for (let i = 1; i < compact.length; i++) pairs.add(compact.slice(i - 1, i + 1))
  return { raw, leaf, compact, pairs, words: new Set(tokens), family: tokens[0] }
}

function dice(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const part of a) if (b.has(part)) shared++
  return (2 * shared) / (a.size + b.size)
}

type ModelParts = ReturnType<typeof modelParts>
function similarityScore(a: ModelParts, b: ModelParts) {
  if (!a.family || !b.family) return 0
  if (a.raw === b.raw) return 1
  if (a.leaf === b.leaf) return 0.99
  if (a.compact === b.compact) return 0.97
  if (Math.min(a.compact.length, b.compact.length) < 3) return 0

  // Adjacent characters tolerate typos; whole tokens distinguish versions, dates and variants.
  const chars = dice(a.pairs, b.pairs)
  const words = dice(a.words, b.words)
  const sameFamily = a.family === b.family
  const score = 0.55 * chars + 0.35 * words + (sameFamily ? 0.1 : 0)
  // Do not let generic suffixes like "flash", "pro" or a shared date dominate unrelated IDs.
  if (!sameFamily && !a.words.has(b.family) && !b.words.has(a.family)) {
    if (chars < 0.75 || a.family.slice(0, 2) !== b.family.slice(0, 2)) return 0
  }
  // Prefer variants of the requested version to another version with a similar spelling.
  const [shorter, longer] = a.leaf.length < b.leaf.length ? [a.leaf, b.leaf] : [b.leaf, a.leaf]
  const variant = longer.startsWith(shorter) && /^[-_:]/.test(longer.slice(shorter.length))
  return Math.min(0.96, score + (variant ? 0.1 : 0))
}

export function matcher(refs: Reference[]) {
  return (id: string) => {
    const query = modelParts(id)
    const results: { ref: Reference; reason: string; score: number }[] = []
    if (!query.compact) return results
    for (const ref of refs) {
      if (!ref.key.startsWith("catalog:")) continue
      const score = similarityScore(query, modelParts(ref.id))
      if (score < minimumSimilarity) continue
      const reason = score === 1 ? "精确匹配" : score === 0.99 ? "前后缀匹配" : "模糊匹配"
      results.push({ ref, score, reason })
    }
    return results.sort((a, b) => b.score - a.score || a.ref.key.localeCompare(b.ref.key))
  }
}
export function propose(
  pid: string,
  mid: string,
  m: Model,
  origins: Origins,
  options: {
    reference?: Reference
    gateway?: ParametersModel
    overwrite?: boolean
    include?: string[]
    blocked?: string[]
  },
) {
  const ref = options.reference,
    lab = ref?.key.startsWith("catalog:lab:") ?? false,
    template = ref && !ref.key.startsWith("catalog:") ? ref : undefined
  const sources: [string, ParametersModel | undefined][] = [
    ["模板 · " + template?.name, template?.values],
    ["中转站声明", lab ? undefined : options.gateway],
    // Native origin stamps also identify saved values for the precedence check below.
    [
      ref
        ? `${lab ? "Models.dev · " : ref.source.startsWith("external:") ? "" : "OpenCode · "}${catalogLabel(ref.source)}/${ref.id}`
        : "",
      template ? undefined : ref?.values,
    ],
    ["插件推荐", lab ? undefined : { protocol: recommend(m.remote ?? mid) }],
  ]
  const next = { ...m },
    marks: Origins = {}
  for (const key of keys) {
    const path = sourceKey(pid, mid, key)
    if (options.blocked?.includes(path) || (options.include && !options.include.includes(key))) continue
    if (template && template.values[key] === undefined) continue
    const candidate = sources.find(([, v]) => v?.[key] !== undefined)
    if (!candidate) continue
    // A prior match or a manual declaration can already say "supported" with no levels.
    // Fill just the missing list, preserving explicit levels, toggles and budget settings.
    if (lab && key === "reasoning" && m.reasoning?.supported && ref?.values.reasoning?.supported) {
      const effort = ref.values.reasoning.effort
      if (!m.reasoning.effort?.length && effort?.length) {
        next.reasoning = { ...m.reasoning, effort: [...effort] }
        marks[path] = candidate[0].slice(0, 200)
      }
      continue
    }
    const previous = origins[path]
    if (
      m[key] !== undefined &&
      !options.overwrite &&
      (!previous || previous.startsWith("测试") || (previous.startsWith("模板") && !template))
    )
      continue
    if (!options.overwrite && previous === "中转站声明" && candidate[0] !== "中转站声明" && !template)
      continue
    if (
      !options.overwrite &&
      previous &&
      /^(?:OpenCode|Models\.dev) · /.test(previous) &&
      candidate[0] === "插件推荐"
    )
      continue
    const value = candidate[1]![key]
    if (equalValue(m[key], value)) continue
    Object.assign(next, { [key]: structuredClone(value) })
    marks[path] = candidate[0].slice(0, 200)
  }
  return { next, marks }
}
export function applyEvidence(m: Model, probe: string, protocol: Provider["protocol"]): Model {
  if (probe === "tools") return { ...m, tools: true }
  if (probe === "image") return { ...m, input: [...new Set([...(m.input ?? ["text"]), "image"])] }
  if (probe === "reasoning")
    return { ...m, reasoning: m.reasoning?.supported ? m.reasoning : { supported: true } }
  return { ...m, protocol }
}
