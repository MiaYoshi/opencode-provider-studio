import { afterEach, test, expect } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createServer } from "node:http"
import { manager } from "../src/manager.ts"
import { memory, type Store } from "../src/records.ts"
import { decode, patch, save } from "../src/config.ts"
import { packages, orderedIDs, reorderVisible, type ArchiveCommand, type Library } from "../src/shared.ts"
import { validate } from "../src/web/json.tsx"
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const f of cleanup.splice(0)) f()
})
const data: Library = {
  templates: [{ name: "Starter", values: { tools: false } }],
}
function setup(url = "https://gateway.example/v1", store: Store = memory()) {
  const dir = mkdtempSync(join(tmpdir(), "studio-p3-"))
  cleanup.push(() => rmSync(dir, { force: true, recursive: true }))
  const paths = { global: dir, project: join(dir, "project"), archives: join(dir, "archives") }
  mkdirSync(paths.project)
  const file = join(dir, "opencode.jsonc")
  const original = JSON.stringify(
    {
      providers: {
        demo: {
          package: packages.Chat,
          env: ["OLD_ENV"],
          settings: { baseURL: url, apiKey: "secret-value" },
          headers: { Authorization: "secret-value" },
          models: {
            a: { limit: { context: 4000 } },
            b: { variants: [{ id: "high", body: { temperature: 0.1 } }] },
          },
        },
      },
      other: "unchanged",
    },
    null,
    2,
  ).replace('"other"', '// comment\n  "other"')
  writeFileSync(file, original)
  const state = { account: "one", auth: 0 }
  const call = manager(paths, {
    store,
    connected: async () => false,
    available: async () => [],
    account: async () => state.account,
    key: async () => {
      state.auth++
      return "fixture-only"
    },
    connect: async () => {
      state.auth++
    },
    web: async () => "",
  })
  const read = async () => (await call({ kind: "read", scope: "global" })).snapshot!
  const archive = async (command?: ArchiveCommand) =>
    call({ kind: "archives", version: (await read()).version, command })
  return { paths, file, original, state, call, read, archive }
}
test("global shortcuts are opt-in, validated, independently cleared and shared across scopes", async () => {
  const { read, call, file } = setup()
  const original = readFileSync(file, "utf8")
  const empty = { tui: "", web: "" }
  expect((await read()).shortcuts).toEqual(empty)
  const save = (tui: string, web: string, before = empty) =>
    call({ kind: "shortcuts", change: { before, value: { tui, web } } })
  for (const value of ["p", "shift+a", "alt+ctrl+ctrl+k", "ctrl+p,ctrl+t", "f13", "ctrl+"]) {
    expect((await save(value, "")).error).toBeTruthy()
  }
  expect((await save("Ctrl+Alt+T", "alt+ctrl+t")).error).toBeTruthy()
  const stored = { tui: "ctrl+alt+k", web: "f7" }
  expect((await save("ALT + Ctrl + K", "F7")).shortcuts).toEqual(stored)
  expect((await call({ kind: "read", scope: "project" })).snapshot?.shortcuts).toEqual(stored)
  expect((await save("f8", "f9")).error).toContain("快捷键已更新")
  await call({ kind: "preferences", value: { language: "en", theme: "system", collapsed: true } })
  expect((await call({ kind: "shortcuts" })).shortcuts).toEqual(stored)
  expect((await save("", "f7", stored)).shortcuts).toEqual({ tui: "", web: "f7" })
  expect((await save("", "", { tui: "", web: "f7" })).shortcuts).toEqual(empty)
  expect(readFileSync(file, "utf8")).toBe(original)
})
test("only F1 through F12 can be bound alone, and invalid keys preserve existing bindings", async () => {
  const { call, read } = setup()
  let before = { tui: "", web: "" }
  for (let n = 1; n <= 12; n++) {
    const value = { tui: `F${n}`, web: "ctrl+l ;" }
    const result = await call({ kind: "shortcuts", change: { before, value } })
    expect(result.shortcuts).toEqual({ tui: `f${n}`, web: "ctrl+l ;" })
    before = result.shortcuts!
  }
  for (const key of [
    "a",
    "A",
    "0",
    ";",
    "/",
    "+",
    " ",
    "F0",
    "F13",
    "Tab",
    "Enter",
    "Escape",
    "Shift",
    "Left",
  ]) {
    for (const target of ["tui", "web"]) {
      const value = { ...before, [target]: key }
      expect((await call({ kind: "shortcuts", change: { before, value } })).error).toBeTruthy()
    }
  }
  expect((await read()).shortcuts).toEqual(before)
})
test("two-stroke shortcuts support shared prefixes but reject ambiguous bindings", async () => {
  const { call, read } = setup()
  const before = { tui: "", web: "" }
  const save = (tui: string, web: string) =>
    call({ kind: "shortcuts", change: { before, value: { tui, web } } })
  for (const [a, b] of [
    ["ctrl+l ;", "ctrl+l"],
    ["ctrl+l", "CTRL+L ;"],
    ["Ctrl+L ;", "ctrl+l  ;"],
    ["l ;", ""],
    ["ctrl+l ; x", ""],
    ["ctrl+l ,", ""],
    ["f1 2", ""],
    ["ctrl+l t", ""],
  ]) {
    expect((await save(a, b)).error).toBeTruthy()
  }
  const result = await save("Ctrl+L ;", "ctrl+l  W")
  expect(result.error).toBeUndefined()
  expect((await read()).shortcuts).toEqual({ tui: "ctrl+l ;", web: "ctrl+l w" })
})
test("manual ordering persists per file without writing JSONC and rejects stale or invalid lists", async () => {
  const { file, original, paths, read, call } = setup()
  const text = patch(original, ["providers", "second"], {
    package: packages.Chat,
    settings: { baseURL: "https://other.example/v1" },
    models: { a: {}, b: {} },
  })
  writeFileSync(file, text)
  writeFileSync(join(paths.project, "opencode.jsonc"), text)
  const { version } = await read()
  const move = { kind: "reorder" as const, version, pid: "demo", before: ["a", "b"], after: ["b", "a"] }
  for (const after of [["b", "b"], ["other", "a"], ["b"]])
    expect((await call({ ...move, after })).error).toBeTruthy()
  const [first, stale] = await Promise.all([call(move), call(move)])
  expect(first.error).toBeUndefined()
  expect(stale.error).toContain("列表已变化")
  expect(
    (await call({ kind: "reorder", version, before: ["demo", "second"], after: ["second", "demo"] })).error,
  ).toBeUndefined()
  expect((await read()).listOrder).toEqual({ providers: ["second", "demo"], models: { demo: ["b", "a"] } })
  expect((await call({ kind: "read", scope: "project" })).snapshot!.listOrder).toEqual({ models: {} })
  expect(readFileSync(file, "utf8")).toBe(text)
  writeFileSync(file, patch(text, ["providers", "demo", "models", "c"], {}))
  expect((await call({ ...move, before: move.after, after: move.before })).error).toBeTruthy()
  expect((await read()).listOrder.models.demo).toEqual(["b", "a", "c"])
})
test("model order follows renames, deletions and additions", async () => {
  const { call, read } = setup()
  const { providers, version } = await read()
  await call({ kind: "reorder", pid: "demo", version, before: ["a", "b"], after: ["b", "a"] })
  expect(
    (await call({ kind: "save", version, providers, renameModel: { pid: "demo", from: "b", to: "v/b" } }))
      .error,
  ).toBeUndefined()
  const next = await read()
  expect(next.listOrder.models.demo).toEqual(["v/b", "a"])
  delete next.providers.demo.models["v/b"]
  next.providers.demo.models.c = {}
  await call({ kind: "save", version: next.version, providers: next.providers })
  expect((await read()).listOrder.models.demo).toEqual(["a", "c"])
})
test("filtered moves preserve hidden slots and numeric IDs", () => {
  const ids = orderedIDs({ "1": {}, "2": {}, "3": {}, "4": {} }, ["3", "2", "1", "stale"])
  expect(ids).toEqual(["3", "2", "1", "4"])
  expect(reorderVisible(ids, ["3", "1", "4"], "4", "3")).toEqual(["4", "2", "3", "1"])
  expect(reorderVisible(ids, ["1", "3", "4"], "1", "4")).toEqual(["3", "2", "4", "1"])
  expect(reorderVisible(ids, ["1", "3", "4"], "1", "1")).toBe(ids)
})
test("JSON syntax and schema errors point to the bad value, duplicate keys and credentials rejected", () => {
  expect(validate('{\n"tools":}', false)).toMatchObject({ offset: 10 })
  expect(validate('{\n"context":0}', false)).toMatchObject({ offset: 12 })
  expect(validate('{"tools":true,"tools":false}', false)).toHaveProperty("error")
  expect(validate('{"settings":{"apiKey":"redacted"}}', false)).toHaveProperty("error")
  expect(validate('{"tools":false}', false)).toEqual({ data: { tools: false } })
})
test("only template data is exposed and unknown metadata cannot be saved", async () => {
  const extra = { ...data, unexpected: true }
  const store = memory()
  const { read, call } = setup(undefined, {
    ...store,
    get: async (key) => (key.endsWith(".library") ? extra : store.get(key)),
  })
  const { version, revision, library } = await read()
  expect(library).toEqual(data)
  const text = JSON.stringify({ studio: 1, providers: {}, library: extra })
  expect((await call({ kind: "import", version, text })).library).toEqual(data)
  const exported = await call({ kind: "export", version, ids: ["demo"], bundle: true })
  expect(JSON.parse(exported.text!).library).toEqual(data)
  expect((await call({ kind: "library", version, revision, library: extra })).error).toBeTruthy()
})
test("native and bundle round trips omit sensitive fields, reject corrupt input and never connect", async () => {
  const { call, read, original, file, state } = setup(),
    s = await read(),
    version = s.version
  await call({ kind: "library", version, revision: s.revision, library: data })
  for (const bundle of [false, true]) {
    const text = (await call({ kind: "export", version, bundle, ids: ["demo"] })).text!
    expect(text).not.toMatch(/secret-value|OLD_ENV|Authorization|apiKey/)
    const parsed = await call({ kind: "import", version, text: "// from another device\n" + text })
    expect(parsed.providers?.demo).toMatchObject({
      env: "",
      format: "manual",
      models: { a: { context: 4000 } },
    })
    expect(parsed.library).toEqual(bundle ? data : undefined)
  }
  for (const text of [
    "{",
    '{"studio":2,"providers":{}}',
    '{"providers":{}} trailing',
    '{"providers":{"demo":null}}',
    original.replace('"a": {', '"a": null, "another": {'),
    original.replace('"models": {', '"models": null, "ignored": {'),
    original.replace('"limit": {', '"limit": false, "ignored": {'),
    original.replace('"a": {', '"a": {"capabilities": [],'),
  ])
    expect((await call({ kind: "import", version, text })).error).toBeTruthy()
  const incoming = await call({
    kind: "import",
    version,
    text: original.replace("gateway.example", "other.example"),
  })
  expect(JSON.stringify(incoming)).not.toContain("secret-value")
  expect((await call({ kind: "preview", version, providers: incoming.providers! })).error).toContain("跨源")
  expect(state.auth).toBe(0)
  expect(readFileSync(file, "utf8")).toBe(original)
})
test("named backups survive ordinary writes and switch without copying credentials", async () => {
  const { call, read, original, file, paths, archive } = setup()
  const first = (await archive({ type: "create", name: " Work " })).archives![0]
  expect(first).toMatchObject({ name: "Work", current: true, count: 1, models: 2 })
  expect((await archive({ type: "create", name: "Copy" })).error).toBeTruthy()
  let text = original
  for (let n = 1; n <= 21; n++) {
    const next = patch(text, ["providers", "demo", "models", "a", "limit", "context"], 4000 + n)
    save(file, text, next)
    text = next
  }
  expect((await archive()).archives).toHaveLength(1)
  expect(readdirSync(paths.project)).toEqual([])
  const version = (await read()).version
  writeFileSync(
    file,
    patch(text.replaceAll("secret-value", "current-value"), ["providers", "demo", "models", "extra"], {}),
  )
  const command = { type: "switch", id: first.id } as const
  expect((await call({ kind: "archives", version, command })).error).toContain("配置已变化")
  expect((await archive({ type: "create", name: "work" })).error).toContain("已存在")
  expect((await archive(command)).error).toBeUndefined()
  const restored = readFileSync(file, "utf8")
  for (const keyword of ["current-value", "// comment", "unchanged", "OLD_ENV", "4000"])
    expect(restored).toContain(keyword)
  expect(restored).not.toContain("extra")
  const items = (await archive()).archives!
  expect(items).toHaveLength(2)
  expect(items[1].current).toBe(true)
  const id = items[0].id
  expect((await archive({ type: "rename", id, name: "Weekend" })).archives![0].name).toBe("Weekend")
  expect((await archive({ type: "switch", id })).error).toBeUndefined()
  expect((await read()).providers.demo.models).toMatchObject({ a: { context: 4021 }, extra: {} })
  expect((await archive()).archives).toHaveLength(2)
  expect(readFileSync(join(paths.archives, readdirSync(paths.archives)[0]), "utf8")).not.toMatch(
    /secret-value|current-value|Authorization|apiKey|fixture-only/,
  )
  const project = (await call({ kind: "read", scope: "project" })).snapshot!
  expect((await call({ kind: "archives", version: project.version })).archives).toEqual([])
  expect((await call({ kind: "archives", version: project.version, command })).error).toBeTruthy()
  const before = readFileSync(file, "utf8")
  expect((await archive({ type: "remove", id })).archives).toHaveLength(1)
  expect((await archive({ type: "switch", id })).error).toBeTruthy()
  expect(readFileSync(file, "utf8")).toBe(before)
})
test("switching can restore a removed provider only with its original active account", async () => {
  const { paths, file, original } = setup()
  let account = "original-account"
  const connect = () =>
    manager(paths, {
      connected: async () => true,
      account: async () => account,
      available: async () => [],
      key: async () => undefined,
      connect: async () => {},
      web: async () => "",
    })
  const initial = connect()
  const version = (await initial({ kind: "read", scope: "global" })).snapshot!.version
  const saved = await initial({ kind: "archives", version, command: { type: "create", name: "one" } })
  const id = saved.archives![0].id
  writeFileSync(file, patch(original, ["providers"], {}))
  const call = connect()
  const request = {
    kind: "archives",
    version: (await call({ kind: "read", scope: "global" })).snapshot!.version,
    command: { type: "switch", id },
  } as const
  account = "changed-account"
  expect((await call(request)).error).toContain("关联账号")
  account = "original-account"
  expect((await call(request)).error).toBeUndefined()
  const restored = readFileSync(file, "utf8")
  expect(restored).toContain("4000")
  expect(restored).not.toContain("secret-value")
  expect(readFileSync(join(paths.archives, readdirSync(paths.archives)[0]), "utf8")).not.toContain(account)
})
test("switching rejects destructive losses, stale references and cross-origin replacements", async () => {
  const { archive, file, original } = setup()
  const id = (await archive({ type: "create", name: "initial" })).archives![0].id
  const extra = patch(original, ["providers", "demo", "models", "extra"], {})
  for (const [text, message] of [
    [patch(extra, ["providers", "demo", "models", "extra", "unknown"], true), "手写"],
    [patch(extra, ["model"], "demo/extra"), "引用"],
    [patch(original, ["providers", "demo", "settings", "baseURL"], "https://other.example"), "跨源"],
  ] as const) {
    writeFileSync(file, text)
    expect((await archive({ type: "switch", id })).error).toContain(message)
    expect(readFileSync(file, "utf8")).toBe(text)
    expect((await archive()).archives).toHaveLength(1)
  }
})
test("concurrent metadata previews cannot both replace the same revision", async () => {
  const { call, read } = setup(),
    s = await read()
  const plans = await Promise.all(
    ["First", "Other"].map((name) =>
      call({
        kind: "preview",
        version: s.version,
        providers: s.providers,
        metadata: {
          revision: s.revision,
          library: { templates: [{ name, values: { tools: true } }] },
        },
      }),
    ),
  )
  const results = await Promise.all(plans.map((plan) => call({ kind: "apply", token: plan.preview!.token })))
  expect(results[0].error).toBeUndefined()
  expect(results[1].error).toContain("资料已变化")
  expect((await read()).library.templates[0].name).toBe("First")
})
test("text in unrelated fields is not a model reference, stale export blocked", async () => {
  const { call, read, file, original } = setup()
  const before = await read()
  writeFileSync(file, patch(original, ["agents", "custom", "prompt"], "demo/a"))
  expect(
    (await call({ kind: "export", ids: ["demo"], bundle: false, version: before.version })).error,
  ).toContain("配置已变化")
  const s = await read()
  expect(s.usages).toHaveLength(0)
  delete s.providers.demo.models.a
  expect(
    (await call({ kind: "preview", version: s.version, providers: s.providers })).preview?.edits,
  ).toHaveLength(1)
})
test("second store failure returns partial status with a recovery snapshot and retryable library", async () => {
  const store = memory()
  let failed = false
  const { call, read, file } = setup(undefined, {
    get: store.get,
    async set(key, value) {
      if (key.endsWith(".library") && !failed) {
        failed = true
        throw Error("full")
      }
      await store.set(key, value)
    },
  })
  const s = await read()
  s.providers.demo.name = "Renamed"
  const plan = await call({
    kind: "preview",
    version: s.version,
    providers: s.providers,
    metadata: { revision: s.revision, library: data },
  })
  const result = await call({ kind: "apply", token: plan.preview!.token })
  expect(result.partial).toBe(true)
  expect(result.message).toContain("已写入全局配置")
  expect(result.message).not.toContain(file)
  const now = await read()
  expect(now.providers.demo.name).toBe("Renamed")
  expect(now.library.templates).toHaveLength(0)
  expect((await call({ kind: "archives", version: now.version })).archives).toHaveLength(0)
  const retry = await call({
    kind: "preview",
    version: now.version,
    providers: now.providers,
    metadata: { revision: now.revision, library: data },
  })
  expect((await call({ kind: "apply", token: retry.preview!.token })).error).toBeUndefined()
  expect((await read()).library).toEqual(data)
})
test("only selected selectors change; unresolved references and invalid variants block deletion", async () => {
  const { call, read, file, original, paths } = setup()
  let text = patch(original, ["model"], "demo/a")
  text = patch(text, ["agents", "review", "model"], {
    providerID: "demo",
    model: "a",
    variant: "old",
    extra: 42,
  })
  text = patch(text, ["commands", "test", "model"], "demo/a#old")
  writeFileSync(file, text)
  const project = join(paths.project, "opencode.json")
  writeFileSync(project, '{"model":"demo/a"}')
  const s = await read(),
    version = s.version
  expect(s.usages).toHaveLength(4)
  expect(s.usages.at(-1)?.readonly).toBe(true)
  const destination = { providerID: "demo", model: "b", variant: "high" }
  const edit = (n: number, variant = "high") =>
    call({
      kind: "preview",
      version,
      providers: s.providers,
      replacements: Object.fromEntries(s.usages.slice(0, n).map((u) => [u.key, { ...destination, variant }])),
    })
  expect((await edit(1, "unknown")).error).toContain("变体")
  expect((await edit(1)).preview?.edits).toHaveLength(1)
  delete s.providers.demo.models.a
  const blocked = await edit(3)
  expect(blocked.error).toContain("只读")
  expect(blocked.error).toContain("demo/a")
  expect(blocked.error).not.toContain(project)
  expect((await edit(4)).error).toContain("只读")
  writeFileSync(project, "{}")
  expect((await edit(2)).error).toContain("引用")
  const plan = await edit(3)
  expect((await call({ kind: "apply", token: plan.preview!.token })).error).toBeUndefined()
  expect(decode(readFileSync(file, "utf8"))).toMatchObject({
    model: "demo/b#high",
    agents: { review: { model: { ...destination, extra: 42 } } },
    commands: { test: { model: "demo/b#high" } },
  })
})
test("catalog fetch never resolves credentials; interrupted lists and permission changes preserve baselines", async () => {
  let response: any = { data: [{ id: "a", context_length: 100 }, { id: "b" }, { id: "c" }] },
    code = 200
  const auth: (string | undefined)[] = []
  const server = createServer((req, res) => {
    auth.push(req.headers.authorization)
    res.writeHead(code, { "Content-Type": "application/json" })
    res.end(JSON.stringify(response))
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  cleanup.push(() => server.close())
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`
  const { call, read, state } = setup(url),
    s = await read(),
    version = s.version
  const sources = [{ name: "extra", url: url + "/models", enabled: true }]
  await call({ kind: "sources", version, sources })
  expect((await call({ kind: "refreshSource", name: "extra", version })).refreshed).toBeTruthy()
  expect((await call({ kind: "catalog", version })).catalog?.[0]).toMatchObject({
    id: "a",
    source: "external:extra",
    values: { context: 100 },
  })
  expect(auth).toEqual([undefined])
  expect(state.auth).toBe(0)
  await call({ kind: "sources", version, sources: [{ ...sources[0], enabled: false }] })
  expect((await call({ kind: "catalog", version })).catalog).toHaveLength(0)
  const discover = () => call({ kind: "discover", version, id: "demo", provider: s.providers.demo })
  expect((await discover()).listing?.first).toBe(true)
  code = 403
  expect((await discover()).error).toContain("403")
  code = 200
  response = { data: [{ id: "a" }], has_more: true }
  expect((await discover()).error).toBeTruthy()
  response = { data: [{ id: "a", context_length: 200 }, { id: "b" }, { id: "d" }] }
  const list = (await discover()).listing!
  expect(list).toMatchObject({ added: ["d"], changed: ["a"], same: 1, missing: ["c"] })
  expect((await discover()).listing?.missing).toEqual(["c"])
  expect((await call({ kind: "baseline", version, token: list.confirm! })).error).toBeUndefined()
  expect((await discover()).listing?.same).toBe(3)
  response = { data: [] }
  const empty = (await discover()).listing!
  expect(empty.missing).toHaveLength(3)
  expect(empty.confirm).toBeTruthy()
  expect((await discover()).listing?.missing).toHaveLength(3)
  state.account = "two"
  expect((await call({ kind: "baseline", version, token: empty.confirm! })).error).toContain("账号")
  response = { data: [{ id: "e" }] }
  expect((await discover()).listing).toMatchObject({ first: true, missing: [] })
  expect((await read()).providers).toEqual(s.providers)
})
