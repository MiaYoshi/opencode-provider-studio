import { existsSync, lstatSync, readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from "node:fs"
import { join, dirname } from "node:path"
import { homedir } from "node:os"
import { randomUUID } from "node:crypto"
import {
  parseTree,
  findNodeAtLocation,
  getNodeValue,
  modify,
  applyEdits,
  type Node,
  type ParseError,
} from "jsonc-parser"
import {
  get,
  id,
  packages,
  protocols,
  provider,
  parameters,
  sourceKey,
  Notice,
  type Providers,
  type Provider,
  type Model,
  type ModelRename,
  type Scope,
  type Edit,
} from "./shared.ts"

export function roots(project: string) {
  return {
    project,
    global: join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode"),
    archives: join(
      process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
      "opencode-provider-studio",
      "archives",
    ),
  }
}
export type Roots = ReturnType<typeof roots>
export function target(dir: string, scope: Scope) {
  const candidates = (scope === "global" ? [dir] : [dir, join(dir, ".opencode")])
    .flatMap((d) => ["opencode.json", "opencode.jsonc"].map((f) => join(d, f)))
    .filter(existsSync)
  if (candidates.length > 1) throw new Notice("存在多个同范围配置文件，无法安全选择写入目标。")
  const file = candidates[0] ?? join(dir, "opencode.jsonc")
  if ([file, dirname(file)].some((p) => existsSync(p) && lstatSync(p).isSymbolicLink()))
    throw new Notice("暂不写入符号链接。")
  return file
}
export function read(file: string) {
  return existsSync(file) ? readFileSync(file, "utf8") : "{}\n"
}
export function decode(text: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const tree = parseTree(text, errors, { allowTrailingComma: true })
  if (errors.length || tree?.type !== "object")
    throw new Notice(`配置无法解析，错误位置 ${errors[0]?.offset ?? 0}`)
  function inspect(node: Node) {
    if (node.type === "object") {
      const keys = node.children?.map((p) => p.children?.[0].value) ?? []
      if (new Set(keys).size !== keys.length || keys.includes("__proto__"))
        throw new Notice("配置包含重复或不支持的键。")
    }
    node.children?.forEach(inspect)
  }
  inspect(tree)
  return getNodeValue(tree)
}
export function patch(text: string, path: (string | number)[], value: unknown) {
  const indent = text.match(/\n([ \t]+)"/)?.[1] ?? "  "
  return applyEdits(
    text,
    modify(text, path, value, {
      formattingOptions: {
        insertSpaces: !indent.includes("\t"),
        tabSize: indent.length,
        eol: text.includes("\r\n") ? "\r\n" : "\n",
      },
    }),
  )
}
// Replace only the key token: reserializing the value would discard comments and unmodeled fields.
export function renameModelKey(text: string, { pid, from, to }: ModelRename) {
  const root = parseTree(text, [], { allowTrailingComma: true })
  const key = root && findNodeAtLocation(root, ["providers", pid, "models", from])?.parent?.children?.[0]
  if (key?.value !== from) throw new Notice("配置已变化，请刷新后重试。")
  return applyEdits(text, [{ offset: key.offset, length: key.length, content: JSON.stringify(to) }])
}
function protocol(pkg: unknown) {
  return protocols.find((p) => packages[p] === pkg)
}
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Notice("配置字段结构异常")
  return v as Record<string, unknown>
}
export function view(text: string) {
  const protectedFields: string[] = []
  const doc = decode(text),
    raw = object(doc.providers ?? {}),
    providers: Providers = Object.create(null),
    locked: string[] = []
  for (const [key, value] of Object.entries(raw)) {
    const p = object(value),
      env = p.env ?? [],
      models = Object.entries(object(p.models === undefined ? {} : p.models))
    const parsed = provider.safeParse({
      name: p.name ?? "",
      url: get(p, ["settings", "baseURL"]),
      protocol: protocol(p.package),
      env: Array.isArray(env) && env.length <= 1 ? (env[0] ?? "") : null,
      format: get(p, ["discovery", "format"]) ?? "manual",
      models: Object.fromEntries(
        models.map(([mid, m]) => {
          const fields = object(m)
          if (fields.limit !== undefined) object(fields.limit)
          if (fields.capabilities !== undefined) object(fields.capabilities)
          const extras: Record<string, unknown> = {}
          for (const k of [
            "input",
            "outputModes",
            "reasoning",
            "variants",
            "settings",
            "compatibility",
          ] as const) {
            const value = get(m, nativePath(k))
            if (value === undefined) continue
            const parsed = parameters.shape[k].safeParse(value)
            if (!parsed.success) protectedFields.push(sourceKey(key, mid, k))
            else extras[k] = parsed.data
          }
          return [
            mid,
            {
              ...extras,
              remote: get(m, ["modelID"]),
              name: get(m, ["name"]),
              context: get(m, ["limit", "context"]),
              output: get(m, ["limit", "output"]),
              tools: get(m, ["capabilities", "tools"]),
              disabled: get(m, ["disabled"]),
              protocol: get(m, ["package"]) ? (protocol(get(m, ["package"])) ?? null) : undefined,
            },
          ]
        }),
      ),
    })
    if (
      !id.safeParse(key).success ||
      !parsed.success ||
      p.identity ||
      p.canonical ||
      models.some(([, m]) => get(m, ["settings", "baseURL"]) !== undefined)
    )
      locked.push(key)
    else providers[key] = JSON.parse(JSON.stringify(parsed.data))
  }
  return { doc, providers, locked, raw, protectedFields }
}
export function load(paths: Roots, scope: Scope) {
  const file = target(paths[scope], scope),
    text = read(file)
  return { scope, file, text, ...view(text) }
}
function nativePath(attr: string) {
  if (attr === "remote") return ["modelID"]
  if (attr === "input" || attr === "outputModes" || attr === "reasoning" || attr === "tools")
    return ["capabilities", attr === "outputModes" ? "output" : attr]
  if (attr === "output" || attr === "context") return ["limit", attr]
  return [attr]
}
function nativeModel(m: Model) {
  const caps = { tools: m.tools, input: m.input, output: m.outputModes, reasoning: m.reasoning }
  return {
    modelID: m.remote,
    variants: m.variants,
    settings: m.settings,
    compatibility: m.compatibility,
    name: m.name,
    package: m.protocol && packages[m.protocol],
    disabled: m.disabled,
    limit: m.context || m.output ? { context: m.context, output: m.output } : undefined,
    capabilities: Object.values(caps).some((v) => v !== undefined) ? caps : undefined,
  }
}
export function nativeProvider(p: Provider) {
  return {
    name: p.name || undefined,
    package: packages[p.protocol],
    env: p.env ? [p.env] : undefined,
    settings: { baseURL: p.url },
    discovery: p.format === "manual" ? undefined : { format: p.format },
    models: Object.fromEntries(Object.entries(p.models).map(([k, m]) => [k, nativeModel(m)])),
  }
}
export function render(text: string, edit: Edit) {
  const [pid, field, mid, attr] = edit.path,
    v = edit.after,
    root = ["providers", pid]
  if (!field) return patch(text, root, v ? nativeProvider(v as Provider) : undefined)
  if (field !== "models") {
    if (field === "url") return patch(text, [...root, "settings", "baseURL"], v)
    if (field === "env") return patch(text, [...root, "env"], v ? [v] : undefined)
    if (field === "protocol") return patch(text, [...root, "package"], packages[v as Provider["protocol"]])
    if (field === "format")
      return v === "manual"
        ? patch(text, [...root, "discovery"], undefined)
        : patch(text, [...root, "discovery", "format"], v)
    return patch(text, [...root, field], v || undefined)
  }
  const path = [...root, "models", mid]
  if (!attr) return patch(text, path, v ? nativeModel(v as Model) : undefined)
  if (attr === "protocol")
    return patch(text, [...path, "package"], v ? packages[v as Provider["protocol"]] : undefined)
  return patch(text, [...path, ...nativePath(attr)], v)
}
export function save(file: string, original: string, next: string) {
  decode(next)
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + "." + randomUUID() + ".tmp"
  try {
    writeFileSync(temp, next, { flag: "wx", mode: 0o600 })
    if (read(file) !== original) throw new Notice("文件已变化，请刷新后重试。")
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}
