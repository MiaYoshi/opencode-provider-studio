import { randomUUID } from "node:crypto"
import { existsSync, lstatSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { decode, nativeProvider, read, save, type Roots, type load } from "./config.ts"
import { hash } from "./records.ts"
import {
  archiveName,
  changes,
  get,
  id,
  Notice,
  provider,
  type ArchiveCommand,
  type Origins,
} from "./shared.ts"
import type { Host } from "./manager.ts"

type Document = ReturnType<typeof load>
const entry = z.strictObject({
  id: z.uuid(),
  name: archiveName,
  at: z.int().nonnegative(),
  providers: z.record(id, provider),
  origins: z.record(z.string(), z.string()),
  bindings: z.record(id, z.string().regex(/^[a-f0-9]{64}$/)),
})
const format = z.strictObject({ version: z.literal(1), items: z.array(entry) })

// Only an entry that was saved with this account and origin may reconnect it.
async function binding(host: Host, pid: string, url: string) {
  const account = await host.account?.(pid)
  return account ? hash([pid, new URL(url).origin, account]) : undefined
}

// Reject removal of subtrees that could not be recreated from editable fields.
function hasExtra(raw: unknown, known: unknown): boolean {
  if (!raw || typeof raw !== "object") return false
  return Object.entries(raw).some(([key, value]) => {
    const field = get(known, [key])
    return field === undefined || hasExtra(value, field)
  })
}
export function archives(paths: Roots, doc: Document) {
  const file = join(paths.archives, hash(doc.file) + ".json")
  if ([paths.archives, file].some((p) => existsSync(p) && lstatSync(p).isSymbolicLink()))
    throw new Notice("暂不写入符号链接。")
  const original = read(file)
  const items = existsSync(file) ? format.parse(decode(original)).items : []
  const matches = (item: z.infer<typeof entry>) => !changes(doc.providers, item.providers).length
  const list = () =>
    items.map((item) => {
      const providers = Object.values(item.providers)
      return {
        id: item.id,
        name: item.name,
        at: item.at,
        count: providers.length,
        models: providers.reduce((n, p) => n + Object.keys(p.models).length, 0),
        current: matches(item),
      }
    })
  const find = (key: string) => {
    const item = items.find((x) => x.id === key)
    if (!item) throw new Notice("存档已移除，请刷新后重试。")
    return item
  }
  const taken = (name: string, except?: string) =>
    items.some((x) => x.id !== except && x.name.toLowerCase() === name.toLowerCase())
  function write() {
    save(file, original, JSON.stringify({ version: 1, items }))
  }
  async function capture(name: string, host: Host, origins: Origins) {
    const bindings: Record<string, string> = Object.create(null)
    await Promise.all(
      Object.entries(doc.providers).map(async ([pid, p]) => {
        const value = await binding(host, pid, p.url)
        if (value) bindings[pid] = value
      }),
    )
    if (read(doc.file) !== doc.text) throw new Notice("配置已变化，请刷新后重试。")
    items.unshift(
      entry.parse({ id: randomUUID(), at: Date.now(), name, providers: doc.providers, origins, bindings }),
    )
    write()
  }
  return {
    list,
    async edit(command: Exclude<ArchiveCommand, { type: "switch" }>, host: Host, origins: Origins) {
      if (
        command.type !== "remove" &&
        taken(command.name, command.type === "rename" ? command.id : undefined)
      )
        throw new Notice("存档名称已存在。")
      if (command.type === "create") {
        if (items.some(matches)) throw new Notice("当前配置已有存档，可直接重命名。")
        await capture(command.name, host, origins)
      } else {
        const item = find(command.id)
        if (command.type === "remove") items.splice(items.indexOf(item), 1)
        else item.name = command.name
        write()
      }
      return list()
    },
    prepare(key: string, host: Host) {
      const item = find(key)
      for (const edit of changes(doc.providers, item.providers)) {
        if (edit.after !== undefined && !(edit.path[1] === "format" && edit.after === "manual")) continue
        const [pid, field] = edit.path
        if (edit.path.length !== 1 && edit.path.length !== 3 && field !== "format") continue
        const path = field === "format" ? ["discovery"] : edit.path.slice(1)
        if (hasExtra(get(doc.raw[pid], path), get(nativeProvider(doc.providers[pid]), path)))
          throw new Notice("切换会移除无法备份的手写字段，请先检查供应商和模型配置。")
      }
      return {
        providers: item.providers,
        origins: item.origins,
        async bound(pid: string) {
          const value = await binding(host, pid, item.providers[pid].url)
          return !!value && value === item.bindings[pid]
        },
        async protect(origins: Origins) {
          if (read(file) !== original) throw new Notice("存档已变化，请刷新后重试。")
          if (items.some(matches)) return
          let n = 1
          while (taken(`Backup ${n}`)) n++
          await capture(`Backup ${n}`, host, origins)
        },
      }
    },
  }
}
