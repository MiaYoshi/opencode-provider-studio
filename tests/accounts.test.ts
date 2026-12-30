import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { replaceKey } from "../src/accounts.ts"
import { manager } from "../src/manager.ts"
import { packages, type Account, type Action } from "../src/shared.ts"

const first: Account = { id: "first", label: "Personal", active: true, method: "key", shared: false }
test("account actions check provider membership, confirmation and revision without exposing key material", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ops-accounts-"))
  try {
    const file = join(dir, "opencode.jsonc")
    const provider = {
      package: packages.Chat,
      settings: { baseURL: "https://demo.example/v1" },
      models: { a: {} },
    }
    const text = JSON.stringify({
      providers: { demo: provider, other: provider, env: { ...provider, env: ["DEMO_KEY"] } },
    })
    writeFileSync(file, text)
    const entries = [
      { ...first, key: "test-private" },
      { ...first, id: "shared", shared: true },
      { ...first, id: "oauth", method: "oauth" as const },
    ]
    const writes: string[] = []
    const call = manager(
      { global: dir, project: join(dir, "project"), archives: join(dir, "archives") },
      {
        available: async () => [],
        connected: async () => true,
        key: async () => undefined,
        web: async () => "",
        connect: async () => {},
        accounts: async (id) => (id === "demo" ? entries : []),
        manageAccount: async (_, __, account, change) => {
          writes.push(`${account.id}:${change.type}`)
        },
      },
    )
    const version = (await call({ kind: "read", scope: "global" })).snapshot!.version
    const list = await call({ kind: "accounts", id: "demo", version })
    expect(JSON.stringify(list)).not.toContain("test-private")
    expect(list.accounts!.items[0]).toEqual(first)
    expect((await call({ kind: "accounts", id: "env", version })).error).toBeTruthy()
    const action = {
      kind: "account",
      id: "demo",
      version,
      revision: list.accounts!.revision,
      accountID: first.id,
      change: { type: "remove", confirmed: true },
    } as const
    for (const invalid of [
      { ...action, id: "other" },
      { ...action, accountID: "unknown" },
      { ...action, accountID: "shared" },
      { ...action, accountID: "oauth" },
      { ...action, change: { type: "remove" } },
      { ...action, change: { type: "rename", label: "  " } },
      { ...action, change: { type: "replace", label: "New", confirmed: true } },
    ]) {
      expect((await call(invalid as Action)).error).toBeTruthy()
    }
    entries[0].label = "Updated elsewhere"
    expect((await call(action)).error).toContain("账号列表已变化")
    expect(writes).toEqual([])
    const updated = (await call({ kind: "accounts", id: "demo", version })).accounts!
    expect((await call({ ...action, revision: updated.revision })).error).toBeUndefined()
    expect(writes).toEqual(["first:remove"])
    expect(readFileSync(file, "utf8")).toBe(text)
    writeFileSync(file, text + "\n")
    expect((await call({ ...action, revision: updated.revision })).error).toBeTruthy()
    expect(writes).toHaveLength(1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("replacement never removes an old key on create failure or unexpected state", async () => {
  let removed = 0
  const remove = async () => {
    removed++
  }
  const failing = {
    create: async () => {
      throw new Error("create failed")
    },
    remove,
  }
  await expect(replaceKey(failing, "demo", first, "Personal", "new", async () => [])).rejects.toThrow(
    "create failed",
  )
  const creds = {
    create: async () => ({
      id: "second",
      integrationID: "demo",
      label: "Personal",
      active: true,
      value: { type: "key" as const, key: "new" },
    }),
    remove,
  }
  for (const rows of [
    [],
    [first, { ...first, id: "second" }],
    [
      { ...first, active: false },
      { ...first, id: "second", label: "Different" },
    ],
  ]) {
    await expect(replaceKey(creds, "demo", first, "Personal", "new", async () => rows)).rejects.toThrow(
      "新账号已创建",
    )
  }
  expect(removed).toBe(0)
})
