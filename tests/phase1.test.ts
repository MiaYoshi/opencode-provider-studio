import { test, expect, afterEach } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { manager } from "../src/manager.ts"
import { listen } from "../src/http.ts"
import { request } from "../src/gateway.ts"
import { blank, packages, protocols, sourceKey, type Providers } from "../src/shared.ts"
import { decode, patch, view } from "../src/config.ts"
import { fixture } from "../scripts/fixture.ts"

const remove: string[] = []
afterEach(() => {
  for (const dir of remove.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "ops-test-"))
  remove.push(dir)
  const paths = { global: dir, project: join(dir, "project"), archives: join(dir, "archives") }
  const file = join(dir, "opencode.jsonc")
  const original = JSON.stringify(
    {
      providers: {
        demo: {
          package: packages.Chat,
          settings: { baseURL: "https://provider.example/v1", apiKey: "secret-test-value" },
          headers: { "x-token": "secret-test-value" },
          models: { alpha: { limit: { context: 2048 }, custom: 1 }, beta: {} },
        },
      },
      unrelated: 3,
    },
    null,
    2,
  ).replace('"providers":', '// keep my annotations\n  "providers":')
  writeFileSync(file, original)
  const call = manager(paths, {
    connected: async () => false,
    available: async () => [],
    key: async () => undefined,
    connect: async () => {},
    web: async () => "",
  })
  const read = async () => (await call({ kind: "read", scope: "global" })).snapshot!
  const preview = async (version: string, providers: Providers) =>
    (await call({ kind: "preview", version, providers })).preview!
  return { file, paths, original, call, read, preview }
}
test("JSONC edits preserve unrelated data without writing automatic archives", async () => {
  const { read, preview, file, paths, call } = setup(),
    a = await read()
  expect(JSON.stringify(a)).not.toContain("secret-test-value")
  a.providers.demo.models.alpha.tools = false
  const plan = await preview(a.version, a.providers)
  expect((await call({ kind: "apply", token: plan.token })).error).toBeUndefined()
  expect((await call({ kind: "apply", token: plan.token })).error).toBeTruthy()
  const text = readFileSync(file, "utf8")
  expect(text).toContain("// keep my annotations")
  expect(text).toContain('"custom": 1')
  expect(text).toContain('"tools": false')
  expect(text).toContain("secret-test-value")
  expect(existsSync(paths.archives)).toBe(false)
})
test("concurrent drafts merge different fields and require explicit choice on same field", async () => {
  const { read, call, preview } = setup(),
    a = await read(),
    b = await read(),
    c = await read()
  a.providers.demo.models.alpha.context = 8000
  b.providers.demo.models.alpha.tools = true
  c.providers.demo.models.alpha.context = 9000
  for (const s of [a, b]) {
    const p = await preview(s.version, s.providers)
    expect(p.conflicts).toHaveLength(0)
    expect((await call({ kind: "apply", token: p.token })).error).toBeUndefined()
  }
  const plan = await preview(c.version, c.providers)
  expect(plan.conflicts[0]).toMatchObject({ before: 2048, current: 8000, after: 9000 })
  const next = await call({
    kind: "preview",
    version: c.version,
    providers: c.providers,
    overwrite: [plan.token, JSON.stringify(plan.conflicts[0].path)],
  })
  expect(next.preview?.conflicts).toHaveLength(0)
  await call({ kind: "apply", token: next.preview!.token })
  expect((await read()).providers.demo.models.alpha).toMatchObject({ context: 9000, tools: true })
})
test("save applies a draft in one request, preserves JSONC and rejects conflicting writes atomically", async () => {
  const { read, file, call } = setup()
  const a = await read(),
    b = await read(),
    stale = await read()
  const saveDraft = (s: typeof a) => call({ kind: "save", version: s.version, providers: s.providers })
  a.providers.demo.models.alpha.disabled = true
  expect(await saveDraft(a)).toEqual({ message: "配置已保存。" })
  b.providers.demo.models.alpha.context = 32768
  expect((await saveDraft(b)).error).toBeUndefined()
  const saved = readFileSync(file, "utf8")
  expect(saved).toContain("// keep my annotations")
  expect(saved).toContain("secret-test-value")
  expect(view(saved).providers.demo.models.alpha).toMatchObject({ disabled: true, context: 32768 })
  expect((await saveDraft(b)).message).toBe("配置已是最新。")
  stale.providers.demo.name = "Not written"
  stale.providers.demo.models.alpha.context = 64000
  const rejected = await saveDraft(stale)
  expect(rejected.error).toContain("demo / models / alpha / context")
  expect(rejected.preview).toBeUndefined()
  expect(readFileSync(file, "utf8")).toBe(saved)
  expect((await call({ kind: "archives", version: (await read()).version })).archives).toEqual([])
})
test("renaming a model preserves JSONC, editable references, field origins and concurrent edits", async () => {
  const { read, file, original, call } = setup()
  const to = 'vendor/alpha-"v2"'
  const text = original
    .replace('"custom": 1', '// model note\n          "custom": 1')
    .replace(
      '"unrelated": 3',
      `"model": "demo/alpha", "agent": {"review": {"model": {"providerID":"demo", "modelID":"alpha", "extra":true}}}, "unrelated": "demo/alpha"`,
    )
  writeFileSync(file, text)
  const start = await read()
  start.providers.demo.models.alpha.context = 4096
  const stamp = "OpenCode · openai/alpha"
  expect(
    (
      await call({
        kind: "save",
        version: start.version,
        providers: start.providers,
        origins: { [sourceKey("demo", "alpha", "context")]: stamp },
      })
    ).error,
  ).toBeUndefined()
  const { version, providers } = await read()
  writeFileSync(file, readFileSync(file, "utf8").replace('"custom": 1', '"custom": 2'))
  providers.demo.models.alpha.name = "New name"
  expect(
    (await call({ kind: "save", version, providers, renameModel: { pid: "demo", from: "alpha", to } })).error,
  ).toBeUndefined()
  const result = await read()
  expect(Object.keys(result.providers.demo.models)).toEqual([to, "beta"])
  expect(result.providers.demo.models[to]).toEqual({ context: 4096, name: "New name" })
  expect(result.origins).toEqual({ [sourceKey("demo", to, "context")]: stamp })
  const saved = readFileSync(file, "utf8")
  expect(saved).toContain("// model note")
  expect(saved).toContain('"custom": 2')
  expect(decode(saved)).toMatchObject({
    model: `demo/${to}`,
    agent: { review: { model: { providerID: "demo", modelID: to, extra: true } } },
    unrelated: "demo/alpha",
  })
})
test("a rename alone replaces only the model key, leaving explicit remote ID intact", async () => {
  const { read, file, original, call } = setup()
  const text = original.replace('"alpha": {', '"alpha": { /* keep */ "modelID": "model-x",')
  writeFileSync(file, text)
  const { version, providers } = await read()
  expect(
    (await call({ kind: "save", version, providers, renameModel: { pid: "demo", from: "alpha", to: "new" } }))
      .error,
  ).toBeUndefined()
  expect(readFileSync(file, "utf8")).toBe(text.replace('"alpha"', '"new"'))
})
test("duplicate IDs, stale references and read-only references block the whole rename", async () => {
  const { read, file, original, paths, call } = setup()
  const text = patch(original, ["model"], "demo/alpha")
  writeFileSync(file, text)
  const { version, providers } = await read()
  providers.demo.models.alpha.context = 12345
  const rename = (to: string) =>
    call({ kind: "save", version, providers, renameModel: { pid: "demo", from: "alpha", to } })
  expect((await rename("beta")).error).toContain("模型 ID 已被占用")
  expect(readFileSync(file, "utf8")).toBe(text)
  const changed = patch(text, ["model"], "demo/beta")
  writeFileSync(file, changed)
  expect((await rename("new")).error).toContain("引用已变化")
  expect(readFileSync(file, "utf8")).toBe(changed)
  writeFileSync(file, text)
  mkdirSync(paths.project)
  writeFileSync(join(paths.project, "opencode.json"), JSON.stringify({ model: "demo/alpha" }))
  expect((await rename("new")).error).toContain("只读范围")
  expect(readFileSync(file, "utf8")).toBe(text)
})
test("invalid changes, stale previews and broken files never replace a file", async () => {
  const { file, read, call, preview, original } = setup(),
    a = await read()
  a.providers.demo.name = "new"
  const plan = await preview(a.version, a.providers)
  writeFileSync(file, original + "\n")
  expect((await call({ kind: "apply", token: plan.token })).error).toBeTruthy()
  a.providers.demo.url = "https://other.example/v1"
  expect((await call({ kind: "preview", version: a.version, providers: a.providers })).error).toContain(
    "跨源",
  )
  writeFileSync(file, "{ bad")
  expect((await call({ kind: "read", scope: "global" })).error).toBeTruthy()
  expect(readFileSync(file, "utf8")).toBe("{ bad")
  expect(() => decode('{"x":1,"x":2}')).toThrow()
})
test("only selected models become native entries, discovery is independent", async () => {
  const { file, read, preview, call } = setup(),
    a = await read()
  a.providers.demo.models = { "vendor/model": {}, "literal.id": { tools: false, protocol: "Anthropic" } }
  a.providers.demo.format = "litellm"
  const plan = await preview(a.version, a.providers)
  expect((await call({ kind: "apply", token: plan.token })).error).toBeUndefined()
  const text = readFileSync(file, "utf8")
  expect(view(text).providers.demo).toEqual(a.providers.demo)
  expect(text).toContain('"discovery"')
})
test("availability refresh is provider-scoped and does not expire the editing snapshot", async () => {
  const { paths, file, original } = setup()
  let available = ["demo-extra/alpha", "demo/beta", "other/alpha"]
  const call = manager(paths, {
    available: async () => available,
    connected: async () => true,
    key: async () => {
      throw Error("Unexpected credential request")
    },
    connect: async () => {},
    web: async () => "",
  })
  const snapshot = (await call({ kind: "read", scope: "global" })).snapshot!
  const refresh = () => call({ kind: "availability", id: "demo" })
  expect(await refresh()).toEqual({ available: ["demo/beta"] })
  available = [...available, "demo/alpha"]
  for (let i = 0; i < 33; i++) await refresh()
  expect(await refresh()).toEqual({ available: ["demo/beta", "demo/alpha"] })
  snapshot.providers.demo.models.alpha.disabled = true
  const result = await call({ kind: "preview", version: snapshot.version, providers: snapshot.providers })
  expect(result.preview?.edits).toHaveLength(1)
  expect(readFileSync(file, "utf8")).toBe(original)
})
test("known default reference blocks removal", async () => {
  const { file, original, read, call } = setup()
  writeFileSync(file, patch(original, ["model"], "demo/alpha"))
  const a = await read()
  delete a.providers.demo.models.alpha
  expect((await call({ kind: "preview", version: a.version, providers: a.providers })).error).toContain(
    "引用",
  )
})
test("failed backup leaves the configuration intact", async () => {
  const { paths, file, original, read, call } = setup()
  writeFileSync(paths.archives, "blocked")
  expect(
    (
      await call({
        kind: "archives",
        version: (await read()).version,
        command: { type: "create", name: "one" },
      })
    ).error,
  ).toBeTruthy()
  expect(readFileSync(file, "utf8")).toBe(original)
})
test("list and four text protocols use the expected routes", async () => {
  const gateway = await fixture()
  try {
    const p = { ...blank(), url: gateway.url }
    expect((await request(p, "fixture")).models).toHaveLength(300)
    for (const protocol of protocols)
      expect((await request({ ...p, protocol }, "fixture", "alpha")).message).toContain("成功")
    expect(gateway.requests.map((r) => r.path)).toEqual([
      "/v1/models",
      "/v1/chat/completions",
      "/v1/responses",
      "/v1/messages",
      "/v1/models/alpha:generateContent",
    ])
  } finally {
    gateway.close()
  }
})
test("local panel requires a one-time ticket and matching origin", async () => {
  const { call } = setup()
  const server = await listen(call, "dist/web")
  try {
    const { origin, hash } = new URL(server.url())
    const send = (token: string, method = "session", source = origin) =>
      fetch(origin + "/api/" + method, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, Origin: source, "Content-Type": "application/json" },
        body: JSON.stringify({ input: { kind: "status" } }),
      })
    expect((await send("", "manage")).status).toBe(401)
    const data = (await (await send(hash.slice(1))).json()) as { token: string }
    expect((await send(hash.slice(1))).status).toBe(401)
    expect((await send(data.token, "manage", "https://unrelated.example")).status).toBe(403)
    expect((await send(data.token, "manage")).status).toBe(200)
  } finally {
    server.close()
  }
})
