import type { Plugin } from "@opencode/plugin"
import { fileURLToPath } from "node:url"
import { name, Notice, parameters, protocols, packages, type Provider, type Reference } from "./shared.ts"
import { studio } from "./rpc.ts"
import { manager } from "./manager.ts"
import { roots } from "./config.ts"
import { listen } from "./http.ts"
import { localCredentials, replaceKey } from "./accounts.ts"

export default {
  id: name,
  async setup(ctx) {
    let server: ReturnType<typeof listen> | undefined
    async function check(id: string, p: Provider) {
      const { data } = await ctx.provider.get({ providerID: id })
      if ((data.integrationID ?? id) !== id || data.settings?.baseURL !== p.url)
        throw new Notice("生效地址或集成与当前配置不一致，请检查覆盖项或等待加载。")
    }
    const paths = roots(ctx.location.project.directory)
    async function accounts(id: string, p: Provider) {
      await check(id, p)
      const [{ data }, active] = await Promise.all([
        ctx.integration.get({ integrationID: id }),
        ctx.integration.connection.active(id),
      ])
      return data.connections.flatMap((c) =>
        c.type === "credential"
          ? [
              {
                id: c.id,
                label: c.label,
                method: c.method,
                active: active?.type === "credential" && active.id === c.id,
                shared: !!c.experimental?.identity,
              },
            ]
          : [],
      )
    }
    let catalog: Reference[] | undefined
    let readCatalog: () => Reference[] = () => []
    await ctx.model.transform((editor) => {
      const entries = editor.provider.list().map(({ provider, models }) => ({
        source: provider.id,
        pkg: provider.package,
        models: [...models.values()],
      }))
      catalog = undefined
      readCatalog = () => {
        const list: Reference[] = []
        for (const { source, pkg, models } of entries)
          for (const m of models) {
            const effort = m.variants
              .map((v) => String(v.id))
              .filter((id) => ["minimal", "low", "medium", "high", "xhigh", "max"].includes(id))
            const values = {
              context: m.limit.context,
              output: m.limit.output,
              tools: m.capabilities.tools,
              input: m.capabilities.input,
              outputModes: m.capabilities.output,
              protocol: protocols.find((k) => packages[k] === (m.package ?? pkg)),
              reasoning: effort.length ? { supported: true, effort } : undefined,
            }
            const safe = Object.fromEntries(
              Object.entries(values).filter(
                ([k, v]) => parameters.shape[k as keyof typeof parameters.shape].safeParse(v).success,
              ),
            )
            list.push({ key: "catalog:" + source + "/" + m.id, source, id: m.id, name: m.name, values: safe })
          }
        return list
      }
    })
    const call = manager(paths, {
      shortcutsChanged: async () => registration.events.emit("shortcuts", {}),
      store: {
        get: (k) => ctx.storage.get(k),
        set: (k, v) => ctx.storage.set(k, JSON.parse(JSON.stringify(v))),
      },
      catalog: async () => {
        await ctx.model.list({})
        return (catalog ??= readCatalog())
      },
      effective: async () =>
        Object.fromEntries(
          (await ctx.model.list({})).data
            .filter((m) => m.variants.length)
            .map((m) => [m.providerID + "/" + m.id, m.variants.map((v) => v.id)]),
        ),
      account: async (id) => {
        const c = await ctx.integration.connection.active(id)
        return c?.type === "credential" ? c.id : (c?.name ?? "")
      },
      available: async () => (await ctx.model.list({})).data.map((m) => m.providerID + "/" + m.id),
      connected: async (id) => !!(await ctx.integration.connection.active(id)),
      async key(id, p) {
        await check(id, p)
        const active = await ctx.integration.connection.active(id)
        if (!active) throw new Notice("请先在 OpenCode /connect 认证或设置环境变量。")
        const credential = await ctx.integration.connection.resolve(active)
        if (credential?.type !== "key") throw new Notice("当前只支持 API Key 或环境变量。")
        return credential.key
      },
      accounts,
      async manageAccount(id, p, entry, change, key) {
        const credentialID = entry.id
        if (change.type === "activate") return ctx.credential.activate({ credentialID })
        const credentials = await localCredentials()
        const current = (await accounts(id, p)).find((c) => c.id === credentialID)
        if (
          !current ||
          current.label !== entry.label ||
          current.method !== "key" ||
          current.shared ||
          current.active !== entry.active
        )
          throw new Notice("账号列表已变化，请刷新后重试。")
        if (change.type === "rename") return credentials.update({ credentialID, label: change.label })
        if (change.type === "remove") return credentials.remove({ credentialID })
        await replaceKey(credentials, id, entry, change.label, key!, () => accounts(id, p))
      },
      async connect(id, p, key, label) {
        await check(id, p)
        await ctx.integration.connect.key({ integrationID: id, key, label })
      },
      async web() {
        server ??= listen(call, fileURLToPath(new URL("./web/", import.meta.url)))
        return (await server).url()
      },
    })
    const registration = await ctx.rpc.register(studio, {
      async manage(input) {
        const data = JSON.parse((input as { payload: string }).payload)
        if (data?.kind === "account" || data?.kind === "accounts")
          return { payload: JSON.stringify({ error: "请在本机 Web 面板管理账号。" }) }
        return { payload: JSON.stringify(await call(data)) }
      },
    })
    return async () => {
      ;(await server)?.close()
    }
  },
} satisfies Plugin.Plugin
