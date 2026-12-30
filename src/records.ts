import { createHash } from "node:crypto"
import {
  keys,
  library,
  listOrder,
  orderedIDs,
  type ListOrder,
  type ModelRename,
  sourceKey,
  equalValue,
  sources,
  type Sources,
  type Reference,
  type Providers,
  type Origins,
  type Evidence,
  type Library,
  type Provider,
} from "./shared.ts"
export type Store = {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<void>
}
export function memory(): Store {
  const records = new Map<string, unknown>()
  return {
    async get(k) {
      return structuredClone(records.get(k))
    },
    async set(k, v) {
      records.set(k, structuredClone(v))
    },
  }
}
export function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}
type Stamp = { value: unknown; label: string }
export function records(store: Store, file: string) {
  const prefix = "studio.v2." + hash(file) + "."
  const read = (key: string) => store.get(prefix + key)
  const write = (key: string, v: unknown) => store.set(prefix + key, JSON.parse(JSON.stringify(v)))
  async function order(providers: Providers, update?: { rename?: ModelRename }): Promise<ListOrder> {
    const rename = update?.rename
    const saved = listOrder.safeParse(await read("order")).data
    const next: ListOrder = { models: Object.create(null) }
    if (!saved) return next
    if (saved.providers) next.providers = orderedIDs(providers, saved.providers)
    for (const [pid, ids] of Object.entries(saved.models)) {
      if (!Object.hasOwn(providers, pid)) continue
      const previous = rename?.pid === pid ? ids.map((id) => (id === rename.from ? rename.to : id)) : ids
      next.models[pid] = orderedIDs(providers[pid].models, previous)
    }
    if (update && (!equalValue(next.providers, saved.providers) || !equalValue(next.models, saved.models)))
      await write("order", next)
    return next
  }
  return {
    order,
    setOrder: (value: ListOrder) => write("order", value),
    async sources() {
      return sources.parse((await read("sources")) ?? [])
    },
    async setSources(items: Sources) {
      await write("sources", items)
    },
    async cached(item: Sources[number]) {
      return (await read("catalog." + hash([item.name, item.url]))) as
        { at: number; entries: Reference[] } | undefined
    },
    async cache(item: Sources[number], entries: Reference[]) {
      const at = Date.now()
      await write("catalog." + hash([item.name, item.url]), { at, entries })
      return at
    },
    async baseline(pid: string) {
      return (await read("list." + hash(pid))) as
        { signature: string; items: import("./maintenance.ts").Inventory; at: number } | undefined
    },
    async remember(pid: string, signature: string, items: import("./maintenance.ts").Inventory) {
      await write("list." + hash(pid), { signature, items, at: Date.now() })
    },
    async library() {
      const data = library.parse((await read("library")) ?? { templates: [] })
      return { library: data, revision: hash(data) }
    },
    async update(data: Library) {
      await write("library", data)
      return hash(data)
    },
    async origins(providers: Providers) {
      const saved = ((await read("origins")) ?? {}) as Record<string, Stamp>,
        result: Origins = {}
      for (const [pid, p] of Object.entries(providers))
        for (const [mid, m] of Object.entries(p.models))
          for (const k of keys) {
            const path = sourceKey(pid, mid, k),
              item = saved[path]
            if (item && m[k] !== undefined && equalValue(m[k], item.value)) result[path] = item.label
          }
      return result
    },
    async mark(providers: Providers, origins: Origins) {
      const entries: Record<string, Stamp> = {}
      for (const [pid, p] of Object.entries(providers))
        for (const [mid, m] of Object.entries(p.models))
          for (const k of keys) {
            const path = sourceKey(pid, mid, k)
            if (m[k] !== undefined && origins[path]) entries[path] = { value: m[k], label: origins[path] }
          }
      await write("origins", entries)
    },
    async evidence(pid: string, mid: string, p: Provider, account: string, entry?: Evidence) {
      const key = "tests." + hash([pid, mid]),
        model = p.models[mid]
      const signature = hash([p.url, p.protocol, p.env, account, model])
      const items = ((await read(key)) ?? []) as { signature: string; result: Evidence }[]
      if (entry) {
        items.unshift({ signature, result: entry })
        await write(key, items.slice(0, 60))
      }
      return items.slice(0, 60).map((i) => ({ ...i.result, stale: i.signature !== signature }))
    },
  }
}
