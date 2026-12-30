import { test, expect, afterEach } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  matcher,
  propose,
  copyFields,
  applyEvidence,
  references,
  matchByID,
  modelChoices,
  catalogSources,
  catalogLabel,
} from "../src/matching.ts"
import {
  library,
  packages,
  sourceKey,
  probes,
  protocols,
  type Reference,
  type Action,
} from "../src/shared.ts"
import { fixture } from "../scripts/fixture.ts"
import { manager } from "../src/manager.ts"
import { probe } from "../src/probe.ts"
import { declared } from "../src/gateway.ts"
import { memory } from "../src/records.ts"
import { exactLabEffort, referenceCatalog } from "../src/labs.ts"
import { labEfforts } from "../scripts/lab-efforts.ts"

const ref: Reference = {
  key: "catalog:source/coder-2",
  id: "coder-2",
  name: "Coder 2",
  source: "source",
  values: { context: 200000, tools: true },
}
const clean: (() => void)[] = []
afterEach(() => {
  for (const fn of clean.splice(0)) fn()
})
async function setup() {
  const gateway = await fixture(),
    dir = mkdtempSync(join(tmpdir(), "ops-test-")),
    file = join(dir, "opencode.jsonc")
  clean.push(gateway.close, () => rmSync(dir, { recursive: true, force: true }))
  const config = {
    providers: {
      demo: {
        package: packages.Chat,
        settings: { baseURL: gateway.url },
        models: {
          a: { modelID: "coder" },
          b: { variants: [{ id: "private", headers: { authorization: "sensitive" } }] },
        },
      },
    },
  }
  writeFileSync(file, JSON.stringify(config))
  const store = memory(),
    account = { id: "first" }
  const call = manager(
    { global: dir, project: join(dir, "project"), archives: join(dir, "archives") },
    {
      available: async () => [],
      connected: async () => true,
      connect: async () => {},
      key: async () => undefined,
      web: async () => "",
      store,
      account: async () => account.id,
    },
  )
  const read = async () => (await call({ kind: "read", scope: "global" })).snapshot!
  return { file, call, read, gateway, account, config }
}
test("Labs lists canonical developer models independently of provider offerings", () => {
  const id = "gpt-6.3-astra"
  const row = (source: string, model = id) => ({
    ...ref,
    source,
    id: model,
    key: `catalog:${source}/${model}`,
  })
  const direct = row("openai"),
    deepseek = row("deepseek", "deepseek-v4-flash")
  const catalog = [
    row("opencode"),
    row("openrouter", "openai/" + id),
    row("external:openai"),
    row("openai", "custom"),
    row("alibaba", deepseek.id),
    direct,
    deepseek,
  ]
  const filtered = referenceCatalog(catalog, true)
  const sources = new Map(catalogSources(filtered))
  expect(sources.get("alibaba")?.some((r) => r.id.toLowerCase().includes("deepseek"))).toBe(false)
  expect(sources.get("alibaba")?.some((r) => r.id === "qwen3.5-flash")).toBe(true)
  expect(sources.get("deepseek")?.some((r) => r.id === deepseek.id)).toBe(true)
  expect(sources.has("opencode")).toBe(false)
  expect(sources.has("openrouter")).toBe(false)
  expect(filtered.some((r) => r.id === "custom")).toBe(false)
  const official = filtered.find((r) => r.source === "openai" && r.id === id)!
  expect(modelChoices(filtered, id, true).suggested).toBe(official.key)
  expect(modelChoices(filtered, id, false).candidates).toBe(filtered)
  expect(referenceCatalog([], true)).toBe(filtered)
  expect(referenceCatalog(catalog, false)).toBe(catalog)
  expect(modelChoices(catalog, id, true).suggested).toBe("")
  const result = propose("local", id, {}, {}, { reference: official, gateway: { context: 123, output: 456 } })
  expect(result.next).toEqual(official.values)
  const reasoning = { supported: true as const, effort: ["high"] }
  expect(
    propose("local", id, { reasoning }, {}, { reference: official, overwrite: true }).next.reasoning,
  ).toEqual(reasoning)
})
test("lab effort lookup only joins the developer's matching canonical release", () => {
  const offering = (canonical_model_id: string, values: string[]) => ({
    canonical_model_id,
    reasoning: true,
    reasoning_options: [{ type: "toggle" }, { type: "effort", values }],
  })
  const levels = labEfforts({
    deepseek: {
      models: {
        alias: offering("deepseek/flash-1214", ["low", "high", "max"]),
        other: offering("deepseek/flash-1214", ["low", "high"]),
        old: offering("deepseek/flash-1017", ["medium"]),
        toggle: { reasoning: true, reasoning_options: [{ type: "toggle" }] },
        direct: { reasoning: true, reasoning_options: [{ type: "effort", values: ["high"] }] },
      },
    },
    reseller: { models: { copy: offering("deepseek/flash-1214", ["minimal"]) } },
  })
  expect(levels.get("deepseek/flash-1214")).toEqual(["low", "high"])
  expect(levels.get("deepseek/flash-1017")).toEqual(["medium"])
  expect(levels.get("deepseek/direct")).toEqual(["high"])
  expect(levels.has("deepseek/toggle")).toBe(false)
})
test("matching fills missing DeepSeek efforts on existing models and round-trips through JSONC", async () => {
  const { call, read, file } = await setup()
  const remote = "deepseek-ai/DeepSeek-V4.1-Flash-1214"
  const levels = ["low", "high", "max"]
  expect(exactLabEffort(remote)).toEqual(levels)
  expect(exactLabEffort(remote + "-unknown")).toBeUndefined()
  const catalog = referenceCatalog([], true)
  const reference = catalog.find((r) => r.key === modelChoices(catalog, remote, true).suggested)!
  const original = { remote, reasoning: { supported: true as const, toggle: false, budget: { min: 1024 } } }
  const path = sourceKey("demo", "a", "reasoning")
  const options = { reference, include: ["reasoning"] }
  const result = propose("demo", "a", original, {}, options)
  expect(result.next.reasoning).toEqual({ ...original.reasoning, effort: levels })
  expect(result.marks[path]).toBe("Models.dev · deepseek/deepseek-v4.1-flash-1214")
  expect(propose("demo", "a", original, {}, { ...options, blocked: [path] }).marks).toEqual({})
  expect(propose("demo", "a", original, {}, { ...options, include: [] }).marks).toEqual({})
  expect(propose("demo", "a", { reasoning: { supported: false } }, {}, options).marks).toEqual({})
  const s = await read()
  s.providers.demo.models.a = result.next
  expect(
    (await call({ kind: "save", version: s.version, providers: s.providers, origins: result.marks })).error,
  ).toBeUndefined()
  expect(
    JSON.parse(readFileSync(file, "utf8")).providers.demo.models.a.capabilities.reasoning.effort,
  ).toEqual(levels)
  const saved = await read()
  expect(saved.providers.demo.models.a).toEqual(result.next)
  expect(propose("demo", "a", saved.providers.demo.models.a, saved.origins, options).marks).toEqual({})
})
test("similarity prioritizes full IDs and model names without vendor paths, then scores nearby variants", () => {
  const entry = (id: string, source = "demo") => ({
    ...ref,
    id,
    name: "gpt-6.3-astra",
    key: `catalog:${source}/${id}`,
    source,
  })
  const id = "gpt-6.3-astra",
    exact = entry(id),
    alias = entry("vendor/GPT-6.3-ASTRA:fast"),
    suffix = entry(id + "Plus")
  const compact = entry("gpt63astra"),
    prefixed = entry("vendor/GPT-6.3-ASTRA")
  const catalog = [alias, compact, prefixed, suffix, entry("unrelated", id), exact]
  expect(modelChoices(catalog, id, true)).toEqual({
    candidates: [exact, prefixed, compact, alias, suffix],
    suggested: exact.key,
  })
  expect(modelChoices([alias], id, true).suggested).toBe("")
  expect(modelChoices([prefixed, alias], id, true).suggested).toBe(prefixed.key)
  expect(modelChoices([alias, suffix], id, true).suggested).toBe("")
  expect(modelChoices([exact, entry(id, "other")], id, true).suggested).toBe("")
  expect(modelChoices(catalog, "absent", true)).toEqual({ candidates: [], suggested: "" })
  expect(modelChoices(catalog, id, false)).toEqual({ candidates: catalog, suggested: "" })
})
test("version, variant and date affect similarity; generic suffixes alone are insufficient", () => {
  const query = "deepseek-ai/DeepSeek-V4.1-Flash-1214"
  const catalog = referenceCatalog([], true)
  const { hits, suggested } = matchByID(catalog, query)
  expect(hits[0].ref.id).toBe("deepseek-v4.1-flash-1214")
  expect(suggested).toBe(hits[0].ref.key)
  expect(hits.some(({ ref }) => ref.id === "deepseek-v4.1-flash-1017")).toBe(true)
  expect(hits.every((h, i) => !i || h.score <= hits[i - 1].score)).toBe(true)
  expect(hits.every(({ ref }) => ref.source === "deepseek")).toBe(true)
  expect(modelChoices(catalog, "deepseek-v4.1-flsh-1214", true).candidates[0].id).toBe(
    "deepseek-v4.1-flash-1214",
  )
  expect(modelChoices(catalog, "", true).candidates).toEqual([])
  expect(modelChoices(catalog, "brand-new-unrelated-xyz", true).candidates).toEqual([])
  expect(modelChoices([{ ...ref, id: "gemini-v4.1-flash-1214" }], query, true).candidates).toEqual([])
  expect(
    modelChoices([{ ...ref, id: "qwen-3-flash-preview-2026-12-14" }], "nova-3-flash-preview-2026-12-14", true)
      .candidates,
  ).toEqual([])
  const versions = ["gpt-6.2-astra", "gpt-6.3-astra-healthcare"].map((id) => ({
    ...ref,
    id,
    key: `catalog:demo/${id}`,
  }))
  expect(modelChoices(versions, "gpt-6.3-astra", true).candidates[0]).toBe(versions[1])
})
test("ID suggestions exclude ambiguous and fuzzy hits, catalog choices isolate their models", () => {
  const external = { ...ref, key: "catalog:external:Team/coder-2", source: "external:Team" }
  expect(matchByID([ref], "coder-2").suggested).toBe(ref.key)
  expect(matchByID([ref], "vendor/coder-2").suggested).toBe(ref.key)
  expect(matchByID([ref, external], "coder-2").suggested).toBe("")
  expect(matchByID([ref], "coder2").suggested).toBe("")
  expect(matchByID([], "coder-2").hits).toEqual([])
  const sources = new Map(catalogSources([ref, external]))
  expect(sources.get(ref.source)).toEqual([ref])
  expect(sources.get(external.source)).toEqual([external])
  expect(catalogLabel(external.source)).toBe("Team")
  for (const source of ["opencode", "openai", "deepseek"]) expect(catalogLabel(source)).toBe(source)
  expect(
    propose("demo", "coder-2", {}, {}, { reference: ref }).marks[sourceKey("demo", "coder-2", "context")],
  ).toBe("OpenCode · source/coder-2")
})
test("automatic matching considers only catalog entries, including exact, prefix and fuzzy hits", () => {
  const other = { ...ref, key: "catalog:other/coder-2", source: "other" }
  const find = matcher(
    references([ref, other], { templates: [{ name: "internal-vendor", values: { tools: true } }] }),
  )
  expect(find("coder-2").map((x) => x.score)).toEqual([1, 1])
  expect(find("vendor/coder-2:fast")[0].score).toBeLessThan(find("coder2")[0].score)
  expect(find("coder2")[0].score).toBeLessThan(1)
  expect(find("internal-vendor")).toHaveLength(0)
  expect(find("unrelated")).toHaveLength(0)
})
test("manual and template values including false take priority, selected fields copy independently", () => {
  const gateway = declared({
    context_length: 128000,
    supported_parameters: ["tools"],
    top_provider: { max_completion_tokens: 8192 },
  })
  const reference = references([], {
    templates: [{ name: "custom", values: { context: 256000, tools: true } }],
  })[0]
  const m = { context: 64000, tools: false },
    key = sourceKey("demo", "a", "context")
  expect(propose("demo", "a", m, {}, { reference, gateway }).next).toEqual(m)
  expect(
    propose("demo", "a", m, {}, { reference, gateway, overwrite: true, include: ["context"] }).next,
  ).toEqual({ context: 256000, tools: false })
  expect(propose("demo", "a", m, { [key]: "模板 · custom" }, { reference: ref, gateway }).next.context).toBe(
    64000,
  )
  expect(propose("demo", "a", {}, {}, { reference: ref, gateway }).next).toMatchObject({
    context: 128000,
    output: 8192,
    tools: true,
  })
  expect(
    propose("demo", "a", { context: 128000 }, { [key]: "中转站声明" }, { reference: ref }).next.context,
  ).toBe(128000)
  expect(copyFields({ name: "local", remote: "remote", disabled: false, tools: false })).toEqual({
    tools: false,
  })
  expect(applyEvidence({}, "reasoning", "Chat")).toEqual({ reasoning: { supported: true } })
})
test("templates are isolated and version checked, protected fields are omitted and cannot be overwritten", async () => {
  const { read, call, file } = await setup(),
    s = await read(),
    original = readFileSync(file, "utf8")
  expect(JSON.stringify(s)).not.toContain("sensitive")
  expect(s.protected).toContain(sourceKey("demo", "b", "variants"))
  const data = { templates: [{ name: "sample", values: { tools: false } }] }
  expect(
    library.safeParse({ templates: [{ name: "leak", values: { settings: { apiKey: "bad" } } }] }).success,
  ).toBe(false)
  const action = { kind: "library", library: data, revision: s.revision, version: s.version } as const
  expect((await call(action)).revision).toBeTruthy()
  expect((await call(action)).error).toBeTruthy()
  expect((await read()).library).toEqual(data)
  s.providers.demo.models.b.variants = [{ id: "replacement" }]
  expect((await call({ kind: "preview", version: s.version, providers: s.providers })).error).toContain(
    "保护",
  )
  expect(readFileSync(file, "utf8")).toBe(original)
})
test("origins persist until manual edit; aliases and explicit variants round-trip through JSONC", async () => {
  const { read, call, file } = await setup(),
    s = await read(),
    key = sourceKey("demo", "a", "tools")
  Object.assign(s.providers.demo.models.a, {
    tools: false,
    variants: [{ id: "high", body: { temperature: 0 } }],
    reasoning: { supported: true, effort: ["low", "high"] },
  })
  const { preview } = await call({
    kind: "preview",
    version: s.version,
    providers: s.providers,
    origins: { [key]: "模板 · Sample" },
  })
  expect((await call({ kind: "apply", token: preview!.token })).error).toBeUndefined()
  const saved = await read()
  expect(saved.origins[key]).toBe("模板 · Sample")
  expect(saved.providers.demo.models.a).toEqual(s.providers.demo.models.a)
  const native = JSON.parse(readFileSync(file, "utf8"))
  native.providers.demo.models.a.capabilities.tools = true
  writeFileSync(file, JSON.stringify(native))
  expect((await read()).origins[key]).toBeUndefined()
})
test("four protocols and five probes require positive evidence", async () => {
  const { gateway } = await setup()
  for (const protocol of protocols)
    for (const item of probes) {
      const evidence = await probe(gateway.url, "coder", undefined, protocol, item)
      expect([protocol, item, evidence.status]).toEqual([protocol, item, "通过"])
    }
  expect(gateway.requests.length).toBe(20)
  expect(
    (await probe(gateway.url.replace("/v1", "/empty"), "coder", undefined, "Chat", "tools")).status,
  ).toBe("未确认")
  const timeout = await probe(
    gateway.url.replace("/v1", "/slow"),
    "coder",
    undefined,
    "Chat",
    "tools",
    undefined,
    50,
  )
  expect(timeout).toMatchObject({ status: "未确认", detail: "请求超时" })
  const c = new AbortController()
  const waiting = probe(gateway.url.replace("/v1", "/slow"), "coder", undefined, "Chat", "tools", c.signal)
  c.abort()
  expect((await waiting).detail).toBe("已取消")
})
test("editing a template is independent until reapplying the selected fields to both models", async () => {
  const { read, call, file } = await setup()
  async function update(version: number) {
    const s = await read(),
      values = { tools: version === 1, context: version * 32000 }
    const result = await call({
      kind: "library",
      version: s.version,
      revision: s.revision,
      library: { templates: [{ name: "Coding", version, values }] },
    })
    expect(result.error).toBeUndefined()
  }
  async function apply(include: string[]) {
    const s = await read(),
      reference = references([], s.library)[0]
    for (const [id, m] of Object.entries(s.providers.demo.models)) {
      const result = propose("demo", id, m, s.origins, { reference, include, blocked: s.protected })
      s.providers.demo.models[id] = result.next
      Object.assign(s.origins, result.marks)
    }
    const { preview } = await call({
      kind: "preview",
      version: s.version,
      providers: s.providers,
      origins: s.origins,
    })
    expect((await call({ kind: "apply", token: preview!.token })).error).toBeUndefined()
  }
  await update(1)
  await apply(["context", "tools"])
  const before = readFileSync(file, "utf8")
  await update(2)
  expect(readFileSync(file, "utf8")).toBe(before)
  await apply(["context"])
  const result = await read()
  for (const id of ["a", "b"]) {
    expect(result.providers.demo.models[id]).toMatchObject({ context: 64000, tools: true })
    expect(result.origins[sourceKey("demo", id, "context")]).toContain("v2")
    expect(result.origins[sourceKey("demo", id, "tools")]).toContain("v1")
  }
})
test("independent edits to different variant IDs merge; same ID conflicts", async () => {
  const { read, call } = await setup(),
    one = await read(),
    two = await read(),
    three = await read()
  const preview = async (s: typeof one, id: string, temp: number) => {
    s.providers.demo.models.a.variants = [{ id, body: { temperature: temp } }]
    return (await call({ kind: "preview", version: s.version, providers: s.providers })).preview!
  }
  const first = await preview(one, "high", 1)
  await call({ kind: "apply", token: first.token })
  const second = await preview(two, "low", 0.5)
  expect(second.conflicts).toHaveLength(0)
  await call({ kind: "apply", token: second.token })
  expect((await read()).providers.demo.models.a.variants?.map((v) => v.id)).toEqual(["high", "low"])
  expect((await preview(three, "high", 0.3)).conflicts).toHaveLength(1)
})
test("probe requires confirmation and preserves separate evidence across account, protocol and target changes", async () => {
  const { read, call, file, gateway, account, config } = await setup(),
    s = await read()
  const args = { id: "demo", model: "a", version: s.version }
  const action = { kind: "probe", ...args, protocol: "Chat", probe: "text", confirmed: true } as const
  expect((await call({ ...action, confirmed: false } as unknown as Action)).error).toBeTruthy()
  expect(gateway.requests.length).toBe(0)
  expect((await call(action)).evidence?.[0].status).toBe("通过")
  expect(gateway.requests[0].model).toBe("coder")
  expect((await call({ ...action, probe: "tools" })).evidence).toHaveLength(2)
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(config)
  const stale = async () =>
    (await call({ ...args, version: (await read()).version, kind: "evidence" })).evidence?.[0].stale
  expect(await stale()).toBe(false)
  account.id = "another"
  expect(await stale()).toBe(true)
  account.id = "first"
  config.providers.demo.package = packages.Responses
  writeFileSync(file, JSON.stringify(config))
  expect(await stale()).toBe(true)
  config.providers.demo.package = packages.Chat
  config.providers.demo.settings.baseURL += "/other"
  writeFileSync(file, JSON.stringify(config))
  expect(await stale()).toBe(true)
})
