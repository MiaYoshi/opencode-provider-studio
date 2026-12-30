import { spawn, spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { setTimeout as wait } from "node:timers/promises"
import { OpenCode } from "@opencode/client"
import { randomUUID } from "node:crypto"
import { studio } from "../dist/rpc.js"
import { fixture } from "./fixture.ts"
import { exactLabEffort } from "../src/labs.ts"
import assert from "node:assert/strict"
const home = mkdtempSync(join(tmpdir(), "ops-smoke-")),
  directory = join(home, "project"),
  config = join(home, "config", "opencode")
mkdirSync(config, { recursive: true })
mkdirSync(directory)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) =>
    /^(path|pathext|systemroot|comspec|windir|temp|tmp|localappdata|appdata)$/i.test(k),
  ),
)
Object.assign(env, {
  HOME: home,
  USERPROFILE: home,
  OPENCODE_TEST_HOME: home,
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  TEST_GATEWAY_KEY: "fixture-only",
})
for (const k of ["CONFIG", "DATA", "CACHE", "STATE"]) env["XDG_" + k + "_HOME"] = join(home, k.toLowerCase())
env.OPENCODE_PASSWORD = randomUUID()
const windows = process.platform === "win32"
const packed = process.argv.includes("--packed")
if (packed) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"))
  const archive = resolve("packages", `opencode-provider-studio-${version}.tgz`)
  const args = ["install", "--prefer-offline", "--no-fund", "--no-audit", "--ignore-scripts", archive]
  const result = spawnSync(windows ? "cmd.exe" : "npm", windows ? ["/d", "/c", "npm", ...args] : args, {
    cwd: home,
    encoding: "utf8",
  })
  if (result.status !== 0) rmSync(home, { recursive: true, force: true, maxRetries: 4 })
  assert.equal(result.status, 0, result.stderr)
}
const cliPath = packed
  ? join(home, "node_modules", "opencode-provider-studio", "dist", "cli.js")
  : resolve("dist/cli.js")
const file = join(config, "opencode.jsonc"),
  gateway = await fixture()
writeFileSync(file, '{\n // keep me\n "plugins": []\n}\n')
function invoke(args, input = "y\n") {
  const r = spawnSync(process.execPath, [cliPath, ...args], {
    env,
    cwd: directory,
    input,
    encoding: "utf8",
  })
  return r
}
function cli(...args) {
  const r = invoke(args)
  console.log(r.stdout, r.stderr)
  assert.equal(r.status, 0)
  return r.stdout
}
const initial = readFileSync(file, "utf8")
const missing = invoke(["doctor"])
assert.match(missing.stdout, /未注册/)
assert.match(missing.stderr, /本机服务未启动/)
assert.equal(invoke(["install", "--local"], "n\n").status, 0)
assert.equal(readFileSync(file, "utf8"), initial)
for (const registration of ["-opencode-provider-studio", "opencode-provider-studio@0.1.0"]) {
  const manual = JSON.stringify({ plugins: [registration] })
  writeFileSync(file, manual)
  const checked = invoke(["install", "--local"])
  if (registration.startsWith("-")) assert.match(checked.stderr, /禁用/)
  else assert.match(checked.stdout, /无需修改/)
  assert.equal(readFileSync(file, "utf8"), manual)
}
writeFileSync(file, initial)
cli("install", "--local")
cli("install", "--local")
assert.equal(readFileSync(file, "utf8").split("opencode-provider-studio").length, 2)
const child = spawn(
  windows ? "cmd.exe" : "opencode",
  windows
    ? ["/d", "/c", "opencode serve --hostname 127.0.0.1 --port 0"]
    : ["serve", "--hostname", "127.0.0.1", "--port", "0"],
  { env, cwd: directory, stdio: ["ignore", "pipe", "pipe"] },
)
try {
  const url = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(Error("server timeout")), 15000)
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (b) => {
        const s = b.toString(),
          u = s.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
        if (u) {
          clearTimeout(timer)
          res(u)
        } else if (/error|failed/i.test(s)) console.log(s.slice(0, 300))
      })
  })
  const client = OpenCode.make({
      baseUrl: url,
      headers: {
        Authorization: "Basic " + Buffer.from("opencode:" + env.OPENCODE_PASSWORD).toString("base64"),
      },
    }),
    location = { directory }
  let plugins = []
  for (let i = 0; i < 35; i++) {
    plugins = (await client.plugin.list({ location })).data
    if (plugins.some((p) => p.id === studio.id || p.state.status === "failed")) break
    await wait(250)
  }
  console.log(
    plugins
      .filter((p) => p.id === studio.id || p.state.status === "failed")
      .map((p) => [p.id, p.state.status, p.state.error?.slice(0, 350)]),
  )
  const call = async (a) => {
    const response = await client.rpc(studio).manage({ payload: JSON.stringify(a) }, { location })
    const r = JSON.parse(response.payload)
    assert.ok(!r.error, r.error)
    return r
  }
  const { snapshot } = await call({ kind: "read", scope: "global" })
  const defaults = { tui: "", web: "" }
  assert.deepEqual(snapshot.shortcuts, defaults)
  const custom = { tui: "f6", web: "ctrl+alt+k" }
  const notices = []
  const stopShortcuts = client.rpc(studio).events.on("shortcuts", (event) => notices.push(event.type))
  try {
    await wait(250)
    assert.deepEqual(
      (await call({ kind: "shortcuts", change: { before: defaults, value: custom } })).shortcuts,
      custom,
    )
    assert.deepEqual((await call({ kind: "shortcuts" })).shortcuts, custom)
    assert.deepEqual(
      (await call({ kind: "shortcuts", change: { before: custom, value: defaults } })).shortcuts,
      defaults,
    )
    for (let n = 0; n < 30 && notices.length < 2; n++) await wait(50)
    assert.equal(notices.length, 2)
    console.log("Shortcut settings and RPC events passed")
  } finally {
    stopShortcuts()
  }
  const health = await (
    await fetch(url + "/api/info", {
      headers: {
        Authorization: "Basic " + Buffer.from("opencode:" + env.OPENCODE_PASSWORD).toString("base64"),
      },
    })
  ).json()
  const registration = join(env.XDG_STATE_HOME, "opencode")
  mkdirSync(registration, { recursive: true })
  writeFileSync(
    join(registration, "service.json"),
    JSON.stringify({
      id: randomUUID(),
      url,
      version: health.version,
      pid: health.pid,
      password: env.OPENCODE_PASSWORD,
    }),
    { mode: 0o600 },
  )
  assert.match(cli("doctor"), /已激活/)
  assert.ok(readFileSync(file, "utf8").includes("// keep me"))
  const { catalog } = await call({ kind: "catalog" })
  console.log("Reference catalog", catalog.length)
  assert.ok(catalog.some((m) => m.source === "openai"))
  const library = { templates: [{ name: "demo", values: { tools: false } }] }
  await call({ kind: "library", version: snapshot.version, revision: snapshot.revision, library })
  assert.equal(snapshot.file.toLowerCase(), file.toLowerCase())
  const flash = "deepseek-ai/DeepSeek-V4.1-Flash-1214"
  const levels = exactLabEffort(flash)
  assert.deepEqual(levels, ["low", "high", "max"])
  const p = {
    name: "Studio",
    protocol: "Chat",
    url: gateway.url,
    format: "manual",
    env: "TEST_GATEWAY_KEY",
    models: {
      "test-model": { tools: false, reasoning: { supported: true } },
      [flash]: { reasoning: { supported: true, effort: levels } },
      "coder-chat": {
        remote: "coder",
        reasoning: { supported: true, effort: ["low", "high"] },
        variants: [{ id: "high", body: { temperature: 0.37 } }],
      },
      "coder-responses": { remote: "coder", protocol: "Responses" },
    },
  }
  const saved = await call({
    kind: "save",
    version: snapshot.version,
    providers: { "studio-test": p, "studio-native": { ...p, env: "" } },
    origins: { [JSON.stringify(["studio-test", "test-model", "tools"])]: "模板 · demo" },
  })
  assert.equal(saved.message, "配置已保存。")
  let loaded = []
  for (let i = 0; i < 30; i++) {
    await wait(300)
    loaded = (await call({ kind: "availability", id: "studio-test" })).available
    if (loaded.includes("studio-test/test-model")) break
  }
  assert.ok(loaded.includes("studio-test/test-model"))
  assert.ok(loaded.every((id) => id.startsWith("studio-test/")))
  const after = (await call({ kind: "read", scope: "global" })).snapshot
  console.log("model:", after.available.includes("studio-test/test-model"), "connected:", after.connected)
  assert.ok(after.available.includes("studio-test/test-model"))
  assert.deepEqual(after.library, library)
  assert.equal(after.origins[JSON.stringify(["studio-test", "test-model", "tools"])], "模板 · demo")
  assert.equal(after.effective["studio-test/test-model"], undefined)
  const loadedLevels = after.effective[`studio-test/${flash}`]
  console.log("DeepSeek Chat effort variants", loadedLevels)
  for (const level of levels) assert.ok(loadedLevels?.includes(level), `Missing ${level}`)
  const probeArgs = { version: after.version, id: "studio-test", model: "coder-chat" }
  const tested = await call({
    kind: "probe",
    ...probeArgs,
    protocol: "Chat",
    probe: "tools",
    confirmed: true,
  })
  assert.equal(tested.evidence[0].status, "通过")
  const evidence = await call({ kind: "evidence", ...probeArgs })
  assert.equal(evidence.evidence[0].stale, false)
  assert.ok(after.effective["studio-test/coder-chat"]?.includes("high"))
  assert.ok(after.available.includes("studio-test/coder-responses"))
  const input = { version: after.version, provider: p, id: "studio-test" }
  assert.equal((await call({ ...input, kind: "discover" })).models.length, 300)
  console.log(await call({ ...input, kind: "test", model: "test-model", confirmed: true }))
  const web = await call({ kind: "web" })
  assert.equal((await fetch(web.url)).status, 200)
  const { origin, hash } = new URL(web.url)
  const post = async (op, token, data) =>
    fetch(origin + "/api/" + op, {
      method: "POST",
      headers: { Origin: origin, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
  const { token } = await (await post("session", hash.slice(1), {})).json()
  const result = await (
    await post("manage", token, {
      input: { kind: "connect", version: after.version, id: "studio-native" },
      key: "test-only-native",
    })
  ).json()
  console.log("native auth", result)
  assert.ok(!result.error)
  const native = (await call({ kind: "read", scope: "global" })).snapshot
  assert.ok(native.connected.includes("studio-native"))
  const auth = { version: native.version, id: "studio-native" }
  async function accountCall(input, key) {
    const r = await (await post("manage", token, { input: { ...auth, ...input }, key })).json()
    for (const secret of ["test-only-native", "temporary-key-one", "temporary-key-two"])
      assert.ok(!JSON.stringify(r).includes(secret))
    assert.ok(!r.error, r.error)
    return r.accounts
  }
  const listAccounts = () => accountCall({ kind: "accounts" })
  const changeAccount = async (list, accountID, change, key) => {
    await accountCall({ kind: "account", revision: list.revision, accountID, change }, key)
    return listAccounts()
  }
  const originalAccount = (await listAccounts()).items[0]
  assert.ok(originalAccount.active)
  await accountCall({ kind: "connect", label: "Temporary" }, "temporary-key-one")
  let rows = await listAccounts()
  assert.equal(rows.items.length, 2)
  const second = rows.items.find((item) => item.label === "Temporary")
  assert.ok(second?.active)
  rows = await changeAccount(rows, second.id, { type: "rename", label: "Renamed" })
  assert.ok(rows.items.some((c) => c.id === second.id && c.label === "Renamed"))
  rows = await changeAccount(
    rows,
    second.id,
    { type: "replace", label: "Rotated", confirmed: true },
    "temporary-key-two",
  )
  assert.equal(rows.items.length, 2)
  const rotated = rows.items.find((c) => c.label === "Rotated")
  assert.ok(rotated?.active && rotated.id !== second.id)
  rows = await changeAccount(rows, originalAccount.id, { type: "activate" })
  assert.ok(rows.items.find((c) => c.id === originalAccount.id)?.active)
  rows = await changeAccount(
    rows,
    rotated.id,
    { type: "replace", label: "Rotated", confirmed: true },
    "temporary-key-one",
  )
  const inactive = rows.items.find((c) => c.label === "Rotated")
  assert.ok(inactive && !inactive.active && inactive.id !== rotated.id)
  assert.ok(rows.items.find((c) => c.id === originalAccount.id)?.active)
  rows = await changeAccount(rows, inactive.id, { type: "remove", confirmed: true })
  assert.deepEqual(rows.items, [originalAccount])
  console.log("Web account management passed")
  const model = { providerID: "studio-native", id: "coder-chat" }
  const session = await client.session.create({ location, title: "Existing session", model })
  const sessionInfo = () => client.session.get({ sessionID: session.id })
  const before = await sessionInfo()
  assert.equal(before.model?.id, model.id)
  assert.equal(before.model?.providerID, model.providerID)
  const fromPanel = await (await post("manage", token, { input: { kind: "read", scope: "global" } })).json()
  assert.equal(fromPanel.snapshot.project.toLowerCase(), directory.toLowerCase())
  for (const secret of [env.OPENCODE_PASSWORD, env.TEST_GATEWAY_KEY, "test-only-native"])
    assert.ok(!JSON.stringify(fromPanel).includes(secret))
  assert.equal(
    (
      await call({
        kind: "discover",
        id: "studio-native",
        version: native.version,
        provider: native.providers["studio-native"],
      })
    ).models.length,
    300,
  )
  for (let i = 0; i < 30; i++) {
    const loaded = await client.model.list({ location: { directory: config } })
    if (loaded.data.some((m) => m.providerID === "studio-test" && m.id === "test-model")) break
    await wait(250)
  }
  const answer = await client.experimental.generate.text(
    { model: { providerID: "studio-test", id: "test-model" }, prompt: "Reply OK" },
    { signal: AbortSignal.timeout(10000) },
  )
  assert.equal(answer.text, "OK")
  console.log("Host generation passed")
  for (const [id, path] of [
    ["coder-chat", "/v1/chat/completions"],
    ["coder-responses", "/v1/responses"],
  ]) {
    const result = await client.experimental.generate.text(
      {
        model: { providerID: "studio-test", id, ...(id === "coder-chat" ? { variant: "high" } : {}) },
        prompt: "Reply OK",
      },
      { signal: AbortSignal.timeout(10000) },
    )
    const request = gateway.requests.findLast((r) => r.model === "coder")
    assert.equal(request?.path, path)
    if (id === "coder-chat") assert.equal(request.temperature, 0.37)
    assert.equal(result.text, "OK")
  }
  console.log("Alias and variant passed")
  const beforeRemoval = (await call({ kind: "read", scope: "global" })).snapshot
  const archived = await call({
    kind: "archives",
    version: beforeRemoval.version,
    command: { type: "create", name: "Full" },
  })
  assert.equal(archived.archives[0].current, true)
  delete beforeRemoval.providers["studio-test"].models["coder-chat"].variants
  delete beforeRemoval.providers["studio-native"].models["coder-chat"]
  const removal = await call({
    kind: "save",
    version: beforeRemoval.version,
    providers: beforeRemoval.providers,
  })
  assert.equal(removal.message, "配置已保存。")
  assert.deepEqual(await sessionInfo(), before)
  for (let i = 0; i < 35; i++) {
    const loaded = await client.model.list({ location: { directory: config } })
    const m = loaded.data.find((m) => m.providerID === "studio-test" && m.id === "coder-chat")
    const restored = m?.variants.find((v) => v.id === "high")
    if (restored && !restored.body?.temperature) break
    await wait(250)
  }
  await client.experimental.generate.text(
    { model: { providerID: "studio-test", id: "coder-chat", variant: "high" }, prompt: "Reply OK" },
    { signal: AbortSignal.timeout(10000) },
  )
  assert.equal(gateway.requests.at(-1).effort, "high")
  assert.notEqual(gateway.requests.at(-1).temperature, 0.37)
  console.log("Restored native high")
  const reduced = (await call({ kind: "read", scope: "global" })).snapshot
  const restored = await call({
    kind: "archives",
    version: reduced.version,
    command: { type: "switch", id: archived.archives[0].id },
  })
  assert.equal(restored.message, "配置已保存。")
  const full = (await call({ kind: "read", scope: "global" })).snapshot
  assert.ok(full.providers["studio-native"].models["coder-chat"])
  const backups = (await call({ kind: "archives", version: full.version })).archives
  assert.equal(backups.length, 2)
  assert.equal(backups[1].current, true)
  await call({ kind: "archives", version: full.version, command: { type: "switch", id: backups[0].id } })
  assert.deepEqual((await call({ kind: "read", scope: "global" })).snapshot.providers, reduced.providers)
  assert.deepEqual(await sessionInfo(), before)
  console.log("Named backup and automatic return backup passed")
  const project = (await call({ kind: "read", scope: "project" })).snapshot
  assert.equal(project.file.toLowerCase(), join(directory, "opencode.jsonc").toLowerCase())
  const change = await call({
    kind: "save",
    version: project.version,
    providers: { "studio-auto": { ...p, format: "openai", models: {} } },
  })
  assert.equal(change.message, "配置已保存。")
  const discovered = (m) => m.providerID === "studio-auto" && m.id === "studio-model-1"
  for (let i = 0; i < 35; i++) {
    if ((await client.model.list({ location })).data.some(discovered)) break
    await wait(250)
  }
  assert.ok((await client.model.list({ location })).data.some(discovered))
  assert.ok(!readFileSync(file, "utf8").includes("studio-auto"))
  console.log("Project discovery passed")
  assert.ok(!readFileSync(file, "utf8").includes("test-only-native"))
  cli("remove")
  assert.ok(!readFileSync(file, "utf8").includes("opencode-provider-studio"))
  assert.ok(readFileSync(file, "utf8").includes("test-model"))
  for (let i = 0; i < 30; i++) {
    if (!(await client.plugin.list({ location })).data.some((p) => p.id === studio.id)) break
    await wait(250)
  }
  assert.ok(!(await client.plugin.list({ location })).data.some((p) => p.id === studio.id))
  const uninstalled = invoke(["doctor"])
  assert.match(uninstalled.stdout, /未注册/)
  assert.match(uninstalled.stderr, /未找到插件/)
  assert.equal(
    await fetch(origin, { signal: AbortSignal.timeout(1500) }).then(
      () => true,
      () => false,
    ),
    false,
    "Panel still listening after uninstall",
  )
  const retained = await client.experimental.generate.text(
    { model: { providerID: "studio-native", id: "test-model" }, prompt: "Reply OK" },
    { signal: AbortSignal.timeout(10000) },
  )
  assert.equal(retained.text, "OK")
  const account = { location, integrationID: "studio-native" }
  const connections = async () =>
    (await client.integration.get(account)).data.connections.filter((c) => c.type === "credential")
  const temporary = await connections()
  assert.equal(temporary.length, 1)
  await client.credential.remove({ credentialID: temporary[0].id })
  assert.equal((await connections()).length, 0)
  assert.deepEqual(await sessionInfo(), before)
  console.log("Removed isolated test account via SDK; existing session unchanged")
  console.log("Host smoke passed")
} finally {
  gateway.close()
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"])
  else child.kill()
  rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
