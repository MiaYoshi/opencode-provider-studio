import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { manager } from "../src/manager.ts"
import { listen } from "../src/http.ts"
import { fixture } from "./fixture.ts"
import type { Account } from "../src/shared.ts"
import { randomUUID } from "node:crypto"

const home = mkdtempSync(join(tmpdir(), "ops-demo-"))
process.once("exit", () => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0))
const paths = {
  global: join(home, "config"),
  project: join(home, "project"),
  archives: join(home, "archives"),
}
mkdirSync(paths.global)
const gateway = await fixture({ slowTools: process.env.OPS_DEMO_SLOW_TOOLS === "1" })
const models = Object.fromEntries(
  ["atlas-chat", "nova-mini", "orion-code", "ember", "nova-large"].map((id, i) => [
    id,
    { limit: { context: 32768 * (i + 1) } },
  ]),
)
writeFileSync(
  join(paths.global, "opencode.jsonc"),
  JSON.stringify(
    {
      providers: {
        local: {
          name: "本地模拟网关",
          settings: { baseURL: gateway.url },
          package: "@opencode/ai/providers/openai-compatible",
          models,
        },
      },
    },
    null,
    2,
  ),
)
const demoAccounts = new Map<string, Account[]>([
  ["local", [{ id: randomUUID(), label: "本地模拟网关", method: "key", active: true, shared: false }]],
])
const call = manager(paths, {
  async catalog() {
    return [
      "atlas-chat",
      "nova-mini",
      "orion-code",
      "ember",
      "nova-large",
      ...Array.from({ length: 300 }, (_, i) => `studio-model-${i}`),
    ].map((id) => ({
      id,
      name: id,
      key: "catalog:demo/" + id,
      source: "demo",
      values: {
        protocol: "Chat",
        context: 65536,
        output: 8192,
        tools: true,
        input: ["text"],
        outputModes: ["text"],
        reasoning: { supported: true, effort: ["low", "medium", "high"] },
      },
    }))
  },
  async connected(id) {
    return !!demoAccounts.get(id)?.length
  },
  async account(id) {
    return demoAccounts.get(id)?.find((item) => item.active)?.id ?? ""
  },
  async accounts(id) {
    return demoAccounts.get(id) ?? []
  },
  async manageAccount(id, _p, account, change) {
    const items = demoAccounts.get(id)!
    const current = items.find((item) => item.id === account.id)!
    if (change.type === "remove") {
      items.splice(items.indexOf(current), 1)
      if (current.active && items.length) items[0].active = true
    } else if (change.type === "activate") {
      for (const item of items) item.active = item === current
    } else {
      current.label = change.label
      if (change.type === "replace") current.id = randomUUID()
    }
  },
  async available() {
    return Object.keys(models).map((m) => "local/" + m)
  },
  async key(_, p) {
    if (p.url !== gateway.url) throw Error("demo")
    return undefined
  },
  async connect(id, _p, _key, label) {
    const items = demoAccounts.get(id) ?? []
    for (const item of items) item.active = false
    demoAccounts.set(id, [
      {
        id: randomUUID(),
        label: label ?? `${id} ${items.length + 1}`,
        method: "key",
        active: true,
        shared: false,
      },
      ...items,
    ])
  },
  async web() {
    return ""
  },
})
const panel = await listen(call, resolve("dist/web"))
console.log("隔离演示环境，仅使用模拟网关：", panel.url())
if (process.env.OPS_DEMO_FILE) writeFileSync(process.env.OPS_DEMO_FILE, panel.url(), { mode: 0o600 })
