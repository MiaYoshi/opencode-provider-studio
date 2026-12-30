import { randomUUID } from "node:crypto"
import { shortcuts, emptyShortcuts } from "./shortcuts.ts"
import { isDeepStrictEqual as equal } from "node:util"
import { load, renameModelKey, render, save, view, type Roots } from "./config.ts"
import {
  action,
  changes,
  get,
  Notice,
  orderedIDs,
  type Call,
  type Edit,
  type Provider,
  type Scope,
  type ModelRename,
} from "./shared.ts"
import { request } from "./gateway.ts"
import { hash, memory, records, type Store } from "./records.ts"
import { preferences, blank, type Library } from "./shared.ts"
import {
  parseTransfer,
  transfer,
  usages,
  replace,
  renamedReferences,
  compare,
  type Inventory,
} from "./maintenance.ts"
import { archives } from "./archives.ts"
import { sourceKey, keys, type Reference, type Origins, type Model } from "./shared.ts"
import { probe } from "./probe.ts"
import type { Account, AccountChange } from "./shared.ts"

export interface Host {
  shortcutsChanged?(): Promise<void>
  store?: Store
  catalog?(): Promise<Reference[]>
  effective?(): Promise<Record<string, string[]>>
  account?(pid: string): Promise<string>
  available(): Promise<string[]>
  connected(id: string): Promise<boolean>
  key(id: string, p: Provider): Promise<string | undefined>
  connect(id: string, p: Provider, key: string, label?: string): Promise<void>
  accounts?(id: string, p: Provider): Promise<Account[]>
  manageAccount?(
    id: string,
    p: Provider,
    account: Account,
    change: AccountChange,
    key?: string,
  ): Promise<void>
  web(): Promise<string>
}
type Document = ReturnType<typeof load>
type WritePlan = {
  current: Document
  other: Document
  next: string
  origins: Origins
  metadata?: { library: Library; revision: string }
  rename?: ModelRename
}
// Variants overlay native entries by ID. Keep independent external changes in file order.
function mergeVariants(base: Model["variants"], current: Model["variants"], draft: Model["variants"]) {
  const prior = new Map(base?.map((v) => [v.id, v])),
    next = new Map(current?.map((v) => [v.id, v])),
    mine = new Map(draft?.map((v) => [v.id, v]))
  for (const id of new Set([...prior.keys(), ...mine.keys()])) {
    if (equal(prior.get(id), mine.get(id))) continue
    if (!equal(prior.get(id), next.get(id)) && !equal(mine.get(id), next.get(id))) return { conflict: true }
    const value = mine.get(id)
    if (value) next.set(id, value)
    else next.delete(id)
  }
  return { conflict: false, values: next.size ? [...next.values()] : draft?.length === 0 ? [] : undefined }
}
function recent<T>() {
  const map = new Map<string, T>()
  return {
    put(value: T) {
      const key = randomUUID()
      map.set(key, value)
      if (map.size > 32) map.delete(map.keys().next().value!)
      return key
    },
    get(key: string) {
      const data = map.get(key)
      if (!data) throw new Notice("编辑已过期，请刷新后重试。")
      return data
    },
    remove(key: string) {
      map.delete(key)
    },
  }
}
// Keep revision checks and updates together across the Web and TUI in this host.
let writing = Promise.resolve()
export function manager(paths: Roots, host: Host): Call {
  const store = host.store ?? memory()
  const snapshots = recent<Document>(),
    previews = recent<WritePlan>(),
    lists = recent<{
      version: string
      id: string
      account: string
      signature: string
      items: Inventory
      prior: string
    }>(),
    revisions = recent<string>()
  const pair = (s: Scope) => [load(paths, s), load(paths, s === "global" ? "project" : "global")]
  async function commit({ current, other, next, origins, metadata, rename }: WritePlan) {
    const storage = records(store, current.file)
    if (metadata && (await storage.library()).revision !== metadata.revision)
      throw new Notice("管理资料已变化，请刷新后重试。")
    const now = pair(current.scope)
    if ([current, other].some((doc, i) => doc.file !== now[i].file || doc.text !== now[i].text))
      throw new Notice("配置已变化，请刷新后重试。")
    const changed = current.text !== next
    if (changed) save(current.file, current.text, next)
    try {
      if (changed) {
        const { providers } = view(next)
        await storage.mark(providers, origins)
        await storage.order(providers, { rename })
      }
      if (metadata) await storage.update(metadata.library)
    } catch {
      if (!changed) throw new Notice("管理资料未能保存。")
      return {
        partial: true,
        message: `已写入${current.scope === "global" ? "全局" : "项目"}配置。管理资料未完全保存，请核对后重试未保存的资料。`,
      }
    }
    return { message: "配置已保存。" }
  }
  async function readShortcuts() {
    return shortcuts.parse((await store.get("studio.shortcuts")) ?? emptyShortcuts)
  }
  const handle: Call = async (input, key, signal) => {
    try {
      const parsed = action.safeParse(input)
      if (!parsed.success) throw new Notice("请检查 ID、名称、环境变量、参数及地址（HTTPS 或本机 HTTP）。")
      let a = parsed.data
      if (a.kind === "web") return { url: await host.web() }
      if (a.kind === "status") return { message: "OK" }
      if (a.kind === "shortcuts") {
        const current = await readShortcuts()
        if (!a.change) return { shortcuts: current }
        if (!equal(current, a.change.before)) throw new Notice("快捷键已更新，请刷新后重试。")
        await store.set("studio.shortcuts", a.change.value)
        await host.shortcutsChanged?.().catch(() => {})
        return { shortcuts: a.change.value, message: "已保存" }
      }
      if (a.kind === "availability") {
        // Poll the loaded model list without allocating a new editing snapshot.
        const prefix = a.id + "/"
        return { available: (await host.available()).filter((key) => key.startsWith(prefix)) }
      }
      if (a.kind === "preferences") {
        await store.set("studio.preferences", a.value)
        return { message: "已保存" }
      }
      if (a.kind === "catalog") {
        const native = (await host.catalog?.().catch(() => [])) ?? []
        if (!a.version) return { catalog: native }
        const storage = records(store, snapshots.get(a.version).file)
        const cached = await Promise.all(
          (await storage.sources()).filter((x) => x.enabled).map((x) => storage.cached(x)),
        )
        return { catalog: [...native, ...cached.flatMap((x) => x?.entries ?? [])] }
      }
      if (a.kind === "read") {
        const [doc, other] = pair(a.scope),
          keys = Object.keys(doc.providers)
        const connected = await Promise.all(keys.map((id) => host.connected(id).catch(() => false)))
        const storage = records(store, doc.file)
        const sources = await storage.sources()
        const refreshed = Object.fromEntries(
          await Promise.all(sources.map(async (s) => [s.name, (await storage.cached(s))?.at ?? 0])),
        )
        return {
          snapshot: {
            shortcuts: await readShortcuts(),
            listOrder: await storage.order(doc.providers),
            preferences: preferences.parse(
              (await store.get("studio.preferences")) ?? {
                language: "zh",
                theme: "system",
                collapsed: false,
              },
            ),
            sources,
            refreshed,
            project: paths.project,
            usages: usages(doc, other),
            ...(await storage.library()),
            origins: await storage.origins(doc.providers),
            protected: doc.protectedFields,
            effective: (await host.effective?.().catch(() => ({}))) ?? {},
            scope: a.scope,
            file: doc.file,
            version: snapshots.put(doc),
            providers: structuredClone(doc.providers),
            locked: doc.locked,
            other: Object.keys(other.raw),
            connected: keys.filter((_, i) => connected[i]),
            available: await host.available().catch(() => []),
          },
        }
      }
      if (a.kind === "apply") {
        const plan = previews.get(a.token)
        previews.remove(a.token)
        return await commit(plan)
      }
      const base = snapshots.get(a.version),
        [current, other] = pair(base.scope)
      if (base.file !== current.file) throw new Notice("配置来源已变化，请重新加载。")
      const storage = records(store, current.file)
      if (a.kind === "reorder") {
        const { pid, before, after } = a
        const order = await storage.order(current.providers)
        if (pid && !Object.hasOwn(current.providers, pid)) throw new Notice("配置已变化，请刷新后重试。")
        const ids = pid
          ? orderedIDs(current.providers[pid].models, order.models[pid])
          : orderedIDs(current.providers, order.providers)
        const remaining = new Set(ids)
        if (
          !equal(ids, before) ||
          after.length !== ids.length ||
          !after.every((key) => remaining.delete(key))
        )
          throw new Notice("列表已变化，请刷新后重新排序。")
        if (pid) order.models[pid] = after
        else order.providers = after
        await storage.setOrder(order)
        return { message: "已保存" }
      }
      let switching: ReturnType<ReturnType<typeof archives>["prepare"]> | undefined
      if (a.kind === "archives") {
        if (current.text !== base.text) throw new Notice("配置已变化，请刷新后重试。")
        const collection = archives(paths, current)
        if (!a.command) return { archives: collection.list() }
        if (a.command.type !== "switch")
          return {
            archives: await collection.edit(a.command, host, await storage.origins(current.providers)),
          }
        switching = collection.prepare(a.command.id, host)
        a = { kind: "save", version: a.version, providers: switching.providers, origins: switching.origins }
      }
      if (a.kind === "import") return parseTransfer(a.text)
      if (a.kind === "export") {
        if (current.text !== base.text) throw new Notice("配置已变化，请刷新后再导出。")
        return { text: transfer(base, a.ids, a.bundle ? (await storage.library()).library : undefined) }
      }
      if (a.kind === "sources") {
        await storage.setSources(a.sources)
        return { message: "已保存" }
      }
      if (a.kind === "refreshSource") {
        const src = (await storage.sources()).find((x) => x.enabled && x.name === a.name)
        if (!src) throw new Notice("请先启用目录。")
        const result = await request({ ...blank(), url: src.url }, undefined, undefined, undefined, true)
        const source = "external:" + src.name
        const entries = (result.models ?? []).map((id) => ({
          id,
          name: id,
          key: "catalog:" + source + "/" + id,
          source,
          values: result.declarations![id],
        }))
        if (!entries.length) throw new Notice("目录为空，已保留上次成功记录。")
        return {
          refreshed: await storage.cache(src, entries),
          message: `已读取 ${entries.length} 条模型资料。`,
        }
      }
      if (a.kind === "baseline") {
        const item = lists.get(a.token)
        lists.remove(a.token)
        if (
          item.version !== a.version ||
          current.text !== base.text ||
          item.account !== ((await host.account?.(item.id)) ?? "") ||
          item.prior !== hash((await storage.baseline(item.id)) ?? null)
        )
          throw new Notice("账号、配置或清单已变化。")
        await storage.remember(item.id, item.signature, item.items)
        return { message: "同步基线已更新。" }
      }
      if (a.kind === "library") {
        if ((await storage.library()).revision !== a.revision) throw new Notice("模板已更新，请刷新后重试。")
        return { revision: await storage.update(a.library) }
      }
      if (a.kind !== "preview" && a.kind !== "save") {
        const p = current.providers[a.id]
        if (
          !Object.hasOwn(current.providers, a.id) ||
          current.text !== base.text ||
          Object.hasOwn(other.raw, a.id) ||
          ("provider" in a && !equal(p, a.provider))
        )
          throw new Notice("请先保存供应商并刷新，确认同 ID 没有跨范围覆盖。")
        if (a.kind === "accounts" || a.kind === "account") {
          if (p.env || !host.accounts) throw new Notice("当前供应商不支持账号管理。")
          // Never serialize host objects: only account metadata belongs in this response.
          const items = (await host.accounts(a.id, p)).map(({ id, label, method, active, shared }) => ({
            id,
            label,
            method,
            active,
            shared,
          }))
          const revision = hash([a.version, a.id, items])
          if (a.kind === "accounts") {
            const [connected, available] = await Promise.all([
              host.connected(a.id),
              host.available().catch(() => undefined),
            ])
            return { accounts: { items, revision }, connected, available }
          }
          const entry = items.find((item) => item.id === a.accountID)
          if (!entry || a.revision !== revision) throw new Notice("账号列表已变化，请刷新后重试。")
          if (entry.shared || entry.method !== "key" || !host.manageAccount)
            throw new Notice("请通过 OpenCode 管理此账号。")
          const change = a.change
          if (change.type === "replace" && (typeof key !== "string" || !key.trim()))
            throw new Notice("请检查密钥与认证方式。")
          if (
            "label" in change &&
            items.some(
              (item) => item.id !== entry.id && item.label === change.label && change.label !== entry.label,
            )
          )
            throw new Notice("账号名称已存在。")
          await host.manageAccount(
            a.id,
            p,
            entry,
            change,
            change.type === "replace" ? key!.trim() : undefined,
          )
          return { message: "账号已更新。" }
        }
        if (a.kind === "connect") {
          if (typeof key !== "string" || !key.trim() || p.env) throw new Notice("请检查密钥与认证方式。")
          if (a.label && (await host.accounts?.(a.id, p))?.some((item) => item.label === a.label))
            throw new Notice("账号名称已存在。")
          await host.connect(a.id, p, key.trim(), a.label || undefined)
          return { message: "已提交原生认证，请刷新状态。" }
        }
        if (a.kind === "probe" || a.kind === "evidence") {
          if (!Object.hasOwn(p.models, a.model)) throw new Notice("请先保存模型。")
          const account = (await host.account?.(a.id)) ?? ""
          const result =
            a.kind === "probe"
              ? await probe(
                  p.url,
                  p.models[a.model].remote ?? a.model,
                  await host.key(a.id, p),
                  a.protocol,
                  a.probe,
                  signal,
                )
              : undefined
          return { evidence: await storage.evidence(a.id, a.model, p, account, result) }
        }
        const account = (await host.account?.(a.id)) ?? ""
        const secret = await host.key(a.id, p)
        if (a.kind === "discover") {
          const path = a.path ?? (get(current.raw, [a.id, "discovery", "path"]) as string | undefined)
          const signature = hash([
            account,
            p.env,
            p.url,
            a.format ?? (p.format === "manual" ? "openai" : p.format),
            path,
          ])
          const previous = await storage.baseline(a.id)
          const result = await request({ ...p, format: a.format ?? p.format }, secret, undefined, path)
          if (
            account !== ((await host.account?.(a.id)) ?? "") ||
            pair(base.scope)[0].text !== current.text ||
            !equal(previous, await storage.baseline(a.id))
          )
            throw new Notice("账号、配置或清单已变化，请重新获取。")
          const items = result.declarations!
          const listing = compare(previous?.signature === signature ? previous.items : undefined, items)
          if (listing.missing.length || !result.models?.length)
            listing.confirm = lists.put({
              id: a.id,
              account,
              items,
              signature,
              version: a.version,
              prior: hash(previous ?? null),
            })
          else await storage.remember(a.id, signature, items)
          return { ...result, listing }
        }
        if (!Object.hasOwn(p.models, a.model)) throw new Notice("请先添加模型。")
        const mid = get(current.raw, [a.id, "models", a.model, "modelID"]) ?? a.model
        return await request(
          { ...p, protocol: p.models[a.model].protocol ?? p.protocol },
          secret,
          String(mid),
        )
      }
      const conflicts: (Edit & { current: unknown })[] = [],
        edits: Edit[] = []
      let next = current.text
      const origins = await storage.origins(current.providers)
      for (const edit of changes(base.providers, a.providers)) {
        const [pid, field, mid] = edit.path,
          path = JSON.stringify(edit.path),
          now = get(current.providers, edit.path)
        if ((a.kind === "preview" && a.keep.includes(path)) || equal(now, edit.after)) continue
        const attr = edit.path[3]
        if (attr && current.protectedFields.includes(sourceKey(pid, mid, attr)))
          throw new Notice(`${mid} 的 ${attr} 含有手写高级参数，已保护。`)
        if (attr === "variants" && !equal(now, edit.before)) {
          const merged = mergeVariants(
            base.providers[pid]?.models[mid]?.variants,
            current.providers[pid]?.models[mid]?.variants,
            a.providers[pid]?.models[mid]?.variants,
          )
          if (!merged.conflict) {
            edit.before = now
            edit.after = merged.values
            if (equal(now, edit.after)) continue
          }
        }
        const after = edit.after
        if (current.locked.includes(pid) || Object.hasOwn(other.raw, pid))
          throw new Notice(`${pid} 有其他配置来源或特殊设置，当前只读。`)
        const deleting = after === undefined && (!field || edit.path.length === 3)
        if (
          deleting &&
          !equal(get(current.raw, edit.path), get(base.raw, edit.path)) &&
          equal(now, edit.before)
        )
          throw new Notice("准备删除的条目有外部修改，请重新加载后检查。")
        if (!equal(now, edit.before)) {
          if (a.kind === "save")
            throw new Notice(`同一项已在其他地方修改，未保存。请核对后重试：${edit.path.join(" / ")}`)
          if (!a.overwrite.includes(path) || revisions.get(a.overwrite[0]) !== current.text) {
            conflicts.push({ ...edit, current: now })
            continue
          }
        }
        if (
          (field && !Object.hasOwn(current.providers, pid)) ||
          (edit.path.length > 3 && !Object.hasOwn(current.providers[pid].models, mid))
        )
          throw new Notice("上级条目已删除，请重新加载。")
        if (!field && after && Object.hasOwn(current.raw, pid))
          throw new Notice("供应商 ID 已被占用，请刷新后重新选择。")
        if (edit.path.length === 3 && after && now) throw new Notice("模型 ID 已被占用，请刷新后重新选择。")
        if (!field && after && (await host.connected(pid)) && !(await switching?.bound(pid)))
          throw new Notice("此 ID 已有关联账号。请使用新的供应商 ID。")
        if (field === "url" && new URL(String(now)).origin !== new URL(String(after)).origin)
          throw new Notice("跨源变更需要新建独立供应商并重新认证。")
        next = render(next, edit)
        const models = field ? [mid] : Object.keys(a.providers[pid]?.models ?? {})
        for (const model of models)
          if (model)
            for (const k of keys) {
              if (attr && k !== attr) continue
              const key = sourceKey(pid, model, k)
              if (a.origins?.[key]) origins[key] = a.origins[key]
              else delete origins[key]
            }
        edits.push({ ...edit, before: now })
      }
      const checked = view(next)
      if (edits.some((e) => !equal(get(checked.providers, e.path), e.after)))
        throw new Notice("无法完整写入更改，请检查字段或刷新后重试。")
      // Field edits use the original ID, so normal conflict and protected-field checks still apply.
      const rename = a.kind === "save" ? a.renameModel : undefined
      let replacements = a.replacements
      if (rename) {
        const { pid, from, to } = rename
        if (current.locked.includes(pid) || Object.hasOwn(other.raw, pid))
          throw new Notice(`${pid} 有其他配置来源或特殊设置，当前只读。`)
        for (const doc of [base, current, checked]) {
          const models = doc.providers[pid]?.models
          if (!models || !Object.hasOwn(models, from)) throw new Notice("配置已变化，请刷新后重试。")
          if (Object.hasOwn(models, to)) throw new Notice("模型 ID 已被占用，请刷新后重新选择。")
        }
        next = renameModelKey(next, rename)
        for (const field of keys) {
          const previous = sourceKey(pid, from, field)
          if (origins[previous]) origins[sourceKey(pid, to, field)] = origins[previous]
          delete origins[previous]
        }
        edits.push({ path: [pid, "models", from], before: from, after: to })
        replacements = { ...renamedReferences(base, rename), ...replacements }
      }
      if (replacements && Object.keys(replacements).length)
        next = replace(current, next, replacements, (await host.effective?.()) ?? {}, edits, rename)
      const final = view(next)
      const remaining = usages({ file: current.file, doc: final.doc }, other)
      for (const e of changes(current.providers, final.providers)) {
        const [pid, , mid] = e.path
        if (e.after === undefined && (e.path.length === 1 || e.path.length === 3)) {
          const match = remaining.find((r) =>
            mid ? r.from.split("#")[0] === `${pid}/${mid}` : r.from.startsWith(pid + "/"),
          )
          if (match)
            throw new Notice(
              `${match.readonly ? "只读范围" : ""}存在模型引用：${match.location} → ${match.from}。请先替换引用。`,
            )
        }
      }
      if (a.metadata) {
        const previous = await storage.library()
        if (previous.revision !== a.metadata.revision) throw new Notice("管理资料已变化，请刷新。")
        if (!equal(previous.library, a.metadata.library))
          edits.push({ path: ["管理资料"], before: previous.library, after: a.metadata.library })
      }
      const plan = { current, other, next, origins, metadata: a.metadata, rename }
      if (switching && edits.length) await switching.protect(await storage.origins(current.providers))
      if (a.kind === "save") return edits.length ? await commit(plan) : { message: "配置已是最新。" }

      const restored: string[] = []
      for (const change of edits) {
        const [pid, , mid, field] = change.path
        if (field !== "variants" || change.path[1] !== "models") continue
        const provider = checked.providers[pid],
          m = provider.models[mid]
        const protocol = m.protocol ?? provider.protocol
        for (const v of current.providers[pid].models[mid].variants ?? []) {
          if (m.variants?.some((x) => x.id === v.id)) continue
          if (
            (protocol === "Chat" || protocol === "Responses") &&
            m.reasoning?.supported &&
            v.id !== "default" &&
            m.reasoning.effort?.includes(v.id)
          )
            restored.push(`${pid}/${mid} · ${v.id} 将恢复原生推理档位`)
          else restored.push(`${pid}/${mid} · 移除 ${v.id} 覆盖，继承结果请在加载后核对`)
        }
      }
      return {
        preview: {
          restored,
          token: conflicts.length ? revisions.put(current.text) : edits.length ? previews.put(plan) : "",
          edits,
          conflicts,
          file: current.file,
        },
      }
    } catch (e) {
      return {
        error: e instanceof Notice ? e.message : "操作失败，请检查文件权限、配置和 OpenCode 加载状态。",
      }
    }
  }
  return (input, key, signal) => {
    if (
      !["save", "apply", "library", "account", "connect", "archives", "reorder", "shortcuts"].includes(
        input?.kind,
      )
    )
      return handle(input, key, signal)
    const result = writing.then(() => handle(input, key, signal))
    writing = result.then(
      () => {},
      () => {},
    )
    return result
  }
}
