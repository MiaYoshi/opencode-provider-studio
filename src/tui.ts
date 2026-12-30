import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import {
  emptyShortcuts,
  normalizeShortcut,
  shortcutLabel,
  shortcutBinding,
  shortcutConflict,
  shortcutInputError,
  type Shortcuts,
} from "./shortcuts.ts"
import open from "open"
import { studio } from "./rpc.ts"
import { english } from "./messages.ts"
import { copyFields } from "./matching.ts"
import {
  name,
  blank,
  id,
  orderedIDs,
  reorderVisible,
  protocols,
  parameters,
  library,
  type Action,
  type Reply,
  type Scope,
  type Snapshot,
  type Provider,
  type ArchiveItem,
  type ArchiveCommand,
  type ParametersModel,
} from "./shared.ts"
import { createPanel, closed, type Position, type Row } from "./terminal/list.ts"
import { modelActions, editModel } from "./terminal/model.ts"
import { shortcutHint } from "./terminal/shortcut-hint.ts"

export default {
  id: name,
  setup(ctx) {
    const { dialog, toast } = ctx.ui
    const [bindings, setBindings] = createSignal(emptyShortcuts, {
      equals: (a, b) => a.tui === b.tui && a.web === b.web,
    })
    let generation = 0
    function sync(value: Shortcuts) {
      generation++
      setBindings(value)
    }
    async function refreshShortcuts() {
      const token = ++generation
      try {
        const { shortcuts } = await call({ kind: "shortcuts" })
        if (token === generation && shortcuts) sync(shortcuts)
      } catch {
        /* The server may still be loading. Opening Studio also refreshes bindings. */
      }
    }
    async function call(input: Action): Promise<Reply> {
      const result = (await ctx.client
        .rpc(studio)
        .manage({ payload: JSON.stringify(input) }, { location: ctx.location })) as { payload: string }
      const data: Reply = JSON.parse(result.payload)
      if (data.error) throw Error(data.error)
      return data
    }
    async function web() {
      const { url } = await call({ kind: "web" })
      if (url) await open(url).catch(() => dialog.alert({ title: "Provider Studio", message: url }))
    }
    async function panel() {
      let scope: Scope = "global",
        tab = 0,
        pid = "",
        s: Snapshot
      let root: Position = { query: "" },
        models: Position = { query: "" }
      let declarations: Record<string, ParametersModel> = {}
      const t = (zh: string, en: string) => (s.preferences.language === "en" ? en : zh)
      const dialog = createPanel(ctx, t)
      const local = (text: string) => t(text, english(text))
      const notify = (reply: Reply) => toast.show({ message: local(reply.message ?? "已保存") })
      const action = (value: string, title: string, detail?: string): Row => ({
        value: "#" + value,
        title,
        detail,
        action: true,
      })
      const scopeName = () => (scope === "global" ? t("全局", "Global") : t("项目", "Project"))
      const toggle = (on = true) => (on ? t("开启", "On") : t("关闭", "Off"))
      function enter(key: string) {
        pid = key
        models = { query: "" }
        declarations = {}
      }
      function settings() {
        return [
          { value: "scope", title: t("配置范围", "Scope"), detail: scopeName() },
          {
            value: "path",
            title: t("本机配置", "Local configuration"),
            detail: s.file.split(/[\\/]/).at(-1),
          },
          { value: "language", title: t("语言", "Language"), detail: t("简体中文", "English") },
          ...(["tui", "web"] as const).map((target) => ({
            value: `shortcut-${target}`,
            title:
              target === "tui"
                ? t("打开 TUI 快捷键", "Open TUI shortcut")
                : t("打开 Web 快捷键", "Open Web shortcut"),
            detail: shortcutLabel(bindings()[target]) || t("未设置", "Unassigned"),
          })),
          {
            value: "theme",
            title: t("Web 主题", "Web theme"),
            detail: { system: t("跟随系统", "System"), light: t("浅色", "Light"), dark: t("深色", "Dark") }[
              s.preferences.theme
            ],
          },
          {
            value: "officialOnly",
            title: t("来源过滤", "Source filter"),
            detail: toggle(s.preferences.officialOnly),
          },
          {
            value: "autoMatch",
            title: t("相似度匹配", "Similarity match"),
            detail: toggle(s.preferences.autoMatch),
          },
          { value: "web", title: t("打开 Web 管理", "Open web"), detail: "/providers web" },
        ]
      }
      async function setting(key: string) {
        if (key === "shortcut-tui" || key === "shortcut-web") {
          const target = key === "shortcut-tui" ? "tui" : "web"
          const before = bindings()
          const title =
            target === "tui"
              ? t("打开 TUI 快捷键", "Open TUI shortcut")
              : t("打开 Web 快捷键", "Open Web shortcut")
          const text = await dialog.prompt({
            title,
            captureShortcut: true,
            value: shortcutLabel(before[target]),
            description: t("单键仅限 F1–F12，退格清空", "Single keys: F1–F12 only. ⌫ clears."),
          })
          if (text === undefined) return
          const chord = normalizeShortcut(text)
          if (chord === undefined) throw Error(shortcutInputError(text, t))
          const other = before[target === "tui" ? "web" : "tui"]
          if (shortcutConflict(chord, other))
            throw Error(
              chord === other
                ? t("两个快捷键不能相同。", "Choose different shortcuts.")
                : t("单段快捷键不能与双段的第一段相同。", "A single shortcut cannot also start a sequence."),
            )
          if (chord === before[target]) return
          const result = await call({
            kind: "shortcuts",
            change: { before, value: { ...before, [target]: chord } },
          })
          sync(result.shortcuts!)
          notify(result)
          return
        }
        const prefs = { ...s.preferences }
        if (key === "scope") {
          scope = scope === "global" ? "project" : "global"
          root = { query: "" }
          tab = 0
          return
        }
        if (key === "path")
          return dialog.alert({ title: scopeName(), message: [s.file, s.project].join("\n") })
        if (key === "language") prefs.language = prefs.language === "zh" ? "en" : "zh"
        if (key === "theme") {
          const theme = await dialog.select({
            title: t("Web 主题", "Web theme"),
            current: prefs.theme,
            options: [
              { title: t("跟随系统", "System"), value: "system" },
              { title: t("浅色", "Light"), value: "light" },
              { title: t("深色", "Dark"), value: "dark" },
            ] as const,
          })
          if (!theme) return
          prefs.theme = theme
        }
        if (key === "officialOnly" || key === "autoMatch") prefs[key] = !(prefs[key] ?? true)
        await call({ kind: "preferences", value: prefs })
      }
      async function archive(item?: ArchiveItem) {
        let command: ArchiveCommand
        if (!item) {
          const name = (await dialog.prompt({ title: t("存档名称", "Backup name") }))?.trim()
          if (!name) return
          command = { type: "create", name }
        } else {
          const op = await dialog.select({
            title: item.name,
            options: [
              ...(item.current
                ? []
                : [
                    {
                      value: "switch",
                      title: t("切换存档", "Switch backup"),
                      description: t("自动备份未存档的配置", "Unsaved configuration will be backed up"),
                    },
                  ]),
              { value: "rename", title: t("重命名", "Rename") },
              { value: "remove", title: t("删除存档", "Delete backup") },
            ],
          })
          if (op === "rename") {
            const name = (
              await dialog.prompt({ title: t("存档名称", "Backup name"), value: item.name })
            )?.trim()
            if (!name || name === item.name) return
            command = { type: op, id: item.id, name }
          } else if (op === "switch") command = { type: op, id: item.id }
          else if (
            op === "remove" &&
            (await dialog.confirm({
              title: t("删除存档？", "Delete backup?"),
              message: item.name + " · " + t("当前配置保持不变", "Current configuration stays unchanged"),
            }))
          )
            command = { type: op, id: item.id }
          else return
        }
        notify(await call({ kind: "archives", version: s.version, command }))
      }
      async function template(index: number) {
        const { templates } = s.library,
          previous = templates[index]
        const op = previous
          ? await dialog.select({
              title: previous.name,
              options: [
                { value: "edit", title: t("编辑模板", "Edit template") },
                { value: "remove", title: t("删除模板", "Delete template") },
              ],
            })
          : "new"
        if (!op) return
        const next = templates.filter((x) => x !== previous)
        if (op === "remove") {
          if (!(await dialog.confirm({ title: t("删除模板？", "Delete template?"), message: previous.name })))
            return
        } else {
          let values = previous?.values
          if (!previous) {
            const options = Object.entries(s.providers).flatMap(([key, p]) =>
              Object.entries(p.models).map(([mid, m]) => ({
                title: `${key}/${mid}`,
                value: copyFields({ ...m, protocol: m.protocol ?? p.protocol }),
              })),
            )
            const source = await dialog.select({
              title: t("从模型复制参数", "Copy model parameters"),
              options: [
                { title: t("空白模板", "Blank template"), value: -1 },
                ...options.map(({ title }, value) => ({ title, value })),
              ],
            })
            if (source === undefined) return
            values = options[source]?.value ?? {}
          }
          const title = (
            await dialog.prompt({ title: t("模板名称", "Template name"), value: previous?.name })
          )?.trim()
          if (!title) return
          let text = JSON.stringify(values)
          for (;;) {
            const input = await dialog.prompt({
              title: t("模型参数 · JSON", "Model parameters · JSON"),
              value: text,
              description: t("仅填写模型参数，禁止填写密钥。", "Model parameters only. Never enter secrets."),
            })
            if (input === undefined) {
              if (
                await dialog.confirm({
                  title: t("放弃未保存的模板？", "Discard template changes?"),
                  message: title,
                })
              )
                return
              continue
            }
            text = input
            try {
              const parsed = parameters.parse(JSON.parse(input))
              if (!Object.keys(parsed).length) throw Error()
              next.splice(previous ? index : next.length, 0, {
                name: title,
                values: parsed,
                version: previous ? (previous.version ?? 1) + 1 : 1,
              })
              break
            } catch {
              await dialog.alert({
                title,
                message: t("请检查 JSON 和模型字段。", "Check JSON and parameter names."),
              })
            }
          }
        }
        const data = library.safeParse({ templates: next })
        if (!data.success) throw Error(t("模板名称无效或重复", "Invalid or duplicate template name"))
        notify(await call({ kind: "library", version: s.version, revision: s.revision, library: data.data }))
      }
      async function provider(key: string) {
        const fresh = !key
        if (fresh) key = (await dialog.prompt({ title: t("新供应商 ID", "New provider ID") }))?.trim() ?? ""
        if (!key) return
        if (
          !id.safeParse(key).success ||
          (fresh && (Object.hasOwn(s.providers, key) || s.locked.includes(key) || s.other.includes(key)))
        )
          throw Error(t("供应商 ID 无效或重复", "Invalid or duplicate provider ID"))
        const p: Provider = fresh ? blank() : s.providers[key]
        const name = await dialog.prompt({ title: t("显示名称", "Display name"), value: p.name || key })
        if (name === undefined) return
        const url = await dialog.prompt({ title: "Base URL", value: p.url })
        if (!url) return
        const protocol = await dialog.select({
          title: t("调用协议", "Protocol"),
          current: p.protocol,
          options: protocols.map((value) => ({ value, title: value })),
        })
        if (!protocol) return
        const env = await dialog.prompt({
          title: t("环境变量名（留空使用原生账号）", "Environment variable (blank for native account)"),
          value: p.env,
        })
        if (env === undefined) return
        const format = await dialog.select({
          title: t("模型发现", "Model discovery"),
          current: p.format,
          options: (["manual", "openai", "openrouter", "litellm"] as const).map((value) => ({
            value,
            title: value === "manual" ? t("手动管理", "Manual") : value,
          })),
        })
        if (!format) return
        notify(
          await call({
            kind: "save",
            version: s.version,
            providers: { ...s.providers, [key]: { ...p, name, url, protocol, env, format } },
          }),
        )
        if (fresh) {
          root = { query: "", value: key }
          enter(key)
        }
      }
      async function accounts() {
        const get = async () =>
          (
            await ctx.client.integration.get({ integrationID: pid, location: ctx.location })
          )// OpenCode's active connection is the first one before filtering out env/shared connections.
          .data.connections
            .flatMap((c, index) =>
              c.type === "credential" && c.method === "key" && !c.experimental?.identity
                ? [
                    {
                      value: c.id,
                      title: c.label,
                      footer: index === 0 ? t("✓ 使用中", "✓ Active") : undefined,
                    },
                  ]
                : [],
            )
        const options = await get()
        const credentialID = await dialog.select({
          title: t("账号管理", "Accounts"),
          options: [...options, { title: t("在 Web 中管理账号", "Manage accounts in Web"), value: "" }],
        })
        if (credentialID === undefined) return
        if (!credentialID) return web()
        const label = options.find((x) => x.value === credentialID)!.title
        const op = await dialog.select({
          title: label,
          options: [
            { value: "activate", title: t("切换账号", "Activate account") },
            { value: "rename", title: t("重命名", "Rename") },
            { value: "remove", title: t("删除账号", "Remove account") },
          ],
        })
        if (!op) return
        const next =
          op === "rename"
            ? (await dialog.prompt({ title: t("账号名称", "Account name"), value: label }))?.trim()
            : label
        if (op === "rename" && !next) return
        if (
          op === "remove" &&
          !(await dialog.confirm({
            title: t("永久删除账号？", "Permanently delete account?"),
            message:
              `${pid} · ${label}\n` +
              t(
                "影响所有项目，存档无法恢复凭据。",
                "Affects every project. Backups cannot restore credentials.",
              ),
          }))
        )
          return
        if (!(await get()).some((x) => x.value === credentialID && x.title === label))
          throw Error(t("账号已变化，请重试", "Account changed. Try again."))
        if (op === "remove") await ctx.client.credential.remove({ credentialID })
        if (op === "activate") await ctx.client.credential.activate({ credentialID })
        if (op === "rename") await ctx.client.credential.update({ credentialID, label: next! })
      }
      async function detail(key: string) {
        const p = s.providers[pid],
          version = s.version
        if (key === "#provider") return provider(pid)
        if (key === "#accounts") return accounts()
        if (key === "#refresh") return
        if (key === "#remove") {
          if (
            !(await dialog.confirm({
              title: t("删除供应商和模型？", "Delete provider and models?"),
              message: pid + " · " + t("保留原生账号和旧会话", "Keeps accounts and prior sessions"),
            }))
          )
            return
          delete s.providers[pid]
          notify(await call({ kind: "save", version, providers: s.providers }))
          enter("")
          return
        }
        if (key === "#discover") {
          const result = await dialog.wait(t("正在获取模型", "Fetching models"), pid, () =>
            call({ kind: "discover", id: pid, provider: p, version }),
          )
          if (!result) return
          declarations = result.declarations ?? {}
          const rows = (result.models ?? [])
            .filter((m) => !Object.hasOwn(p.models, m))
            .map((value) => ({ value, title: value }))
          if (!rows.length)
            return dialog.alert({ title: pid, message: t("没有可添加的模型", "No models to add") })
          const picked = await dialog.list({
            title: t("获取模型", "Fetch models"),
            subtitle: pid,
            rows,
            multiple: true,
          })
          if (picked?.type !== "many" || !picked.values.length) return
          for (const mid of picked.values) p.models[mid] = {}
          notify(await call({ kind: "save", version, providers: s.providers }))
          models = { query: "", value: picked.values[0] }
          return
        }
        const args = { dialog, call, s, pid, t, local, notify }
        const target =
          key === "#add"
            ? await editModel(args)
            : await modelActions(args, key, declarations[p.models[key].remote ?? key])
        if (target && target !== key) models = { value: target, query: "" }
      }
      try {
        s = (await call({ kind: "read", scope })).snapshot!
        sync(s.shortcuts)
        let reload = false
        while (!dialog.ended) {
          if (reload) s = (await call({ kind: "read", scope })).snapshot!
          reload = false
          if (pid && !Object.hasOwn(s.providers, pid)) enter("")
          const p = s.providers[pid]
          const tabs = [
            t("供应商", "Providers"),
            t("模板", "Templates"),
            t("存档", "Backups"),
            t("设置", "Settings"),
          ]
          const ids = p
            ? orderedIDs(p.models, s.listOrder.models[pid])
            : orderedIDs(s.providers, s.listOrder.providers)
          const items = tab === 2 ? (await call({ kind: "archives", version: s.version })).archives! : []
          let available = new Set(s.available)
          const status = (value: string) =>
            p.models[value].disabled
              ? t("已禁用", "Disabled")
              : available.has(pid + "/" + value)
                ? t("可选", "Available")
                : t("待加载", "Pending")
          const modelDetail = (value: string) =>
            `${p.models[value].protocol ?? p.protocol} · ${status(value)}`
          const pending = () =>
            p && ids.some((key) => !p.models[key].disabled && !available.has(pid + "/" + key))
          let rows: Row[]
          if (p) {
            rows = ids.map((value) => {
              const m = p.models[value]
              return {
                value,
                title: m.name && m.name !== value ? `${m.name} · ${value}` : value,
                search: m.remote,
                detail: modelDetail(value),
              }
            })
            rows.push(
              action("add", t("＋ 添加模型", "+ Add model")),
              action("discover", t("获取模型", "Fetch models")),
              action("provider", t("编辑供应商", "Edit provider")),
              ...(p.env
                ? []
                : [
                    action(
                      "accounts",
                      t("账号管理", "Accounts"),
                      s.connected.includes(pid) ? t("已连接", "Connected") : t("未连接", "Disconnected"),
                    ),
                  ]),
              action("refresh", t("刷新状态", "Refresh status")),
              action("remove", t("删除供应商", "Delete provider")),
            )
          } else if (tab === 0) {
            rows = ids.map((value) => {
              const provider = s.providers[value],
                n = Object.keys(provider.models).length
              const title = provider.name && provider.name !== value ? `${provider.name} · ${value}` : value
              return {
                value,
                title,
                detail: s.other.includes(value)
                  ? t("只读", "Read only")
                  : `${provider.protocol} · ${n} ${t("个模型", n === 1 ? "model" : "models")}`,
              }
            })
            rows.push(
              ...s.locked.map((value) => ({
                value,
                title: value,
                muted: true,
                detail: t("只读", "Read only"),
              })),
              action("add", t("＋ 添加供应商", "+ Add provider")),
            )
          } else if (tab === 1)
            rows = [
              action("add", t("＋ 添加模板", "+ Add template")),
              ...s.library.templates.map((x, i) => ({
                value: String(i),
                title: x.name,
                detail: `v${x.version ?? 1}`,
              })),
            ]
          else if (tab === 2)
            rows = [
              ...(items.some((x) => x.current)
                ? []
                : [action("add", t("＋ 备份当前配置", "+ Create backup"))]),
              ...items.map((x) => ({
                value: x.id,
                title: (x.current ? "✓ " : "") + x.name,
                detail: `${x.count} ${t("供应商", "providers")} · ${x.models} ${t("模型", "models")}`,
              })),
            ]
          else rows = settings()
          const pick = await dialog.list({
            title: p ? pid : "Provider Studio",
            subtitle: p ? `${p.protocol} · ${scopeName()}` : scopeName(),
            rows,
            tabs: p ? undefined : tabs,
            tab,
            position: p ? models : root,
            sortable: tab === 0 && ids.length > 1,
            refresh: pending()
              ? async () => {
                  if (!pending()) return false
                  const result = await call({ kind: "availability", id: pid })
                  if (!result.available || s.providers[pid] !== p) return false
                  available = new Set(result.available)
                  for (const row of rows) if (!row.action) row.detail = modelDetail(row.value)
                  return pending()
                }
              : undefined,
          })
          if (!pick) {
            if (!pid) return
            enter("")
            continue
          }
          if (pick.type === "tab") {
            tab = pick.tab
            root = { query: "" }
            continue
          }
          try {
            reload = true
            if (pick.type === "move") {
              await call({
                kind: "reorder",
                version: s.version,
                pid: pid || undefined,
                before: ids,
                after: reorderVisible(ids, pick.visible, pick.from, pick.to),
              })
              continue
            }
            if (pick.type !== "select") continue
            const key = pick.value
            if (p) await detail(key)
            else if (tab === 3) {
              if (key === "web") return web()
              await setting(key)
            } else if (tab === 2) await archive(items.find((x) => x.id === key))
            else if (tab === 1) await template(key === "#add" ? -1 : Number(key))
            else if (key === "#add") await provider("")
            else if (s.locked.includes(key) || s.other.includes(key))
              await dialog.alert({
                title: key,
                message: t(
                  "有其他配置来源或特殊设置，当前只读。",
                  "Read only: overlapping or advanced configuration.",
                ),
              })
            else {
              enter(key)
              reload = false
            }
          } catch (error) {
            if (error === closed) return
            await dialog.alert({
              title: "Provider Studio",
              message: error instanceof Error ? local(error.message) : t("操作失败", "Operation failed"),
            })
          }
        }
      } catch (error) {
        if (error !== closed && !dialog.ended) throw error
      } finally {
        dialog.close()
      }
    }
    const [opening, setOpening] = createSignal(false)
    async function launch(browser: boolean) {
      if (opening()) return
      setOpening(true)
      try {
        if (browser) await web()
        else await panel()
      } catch (e) {
        await dialog.alert({
          title: "Provider Studio",
          message: e instanceof Error ? e.message : "请检查插件状态",
        })
      } finally {
        setOpening(false)
      }
    }
    ctx.keymap.layer(() => ({
      mode: "global",
      // Do not let the current binding consume keystrokes while editing it.
      enabled: !opening(),
      priority: 1,
      commands: [
        {
          id: name + ".open",
          title: "Provider Studio",
          palette: true,
          bind: shortcutBinding(bindings().tui),
          slash: { name: "providers", arguments: true },
          run: (input) => launch(input?.trim().split(/\s+/).at(-1) === "web"),
        },
        {
          id: name + ".web",
          title: "Provider Studio Web",
          palette: true,
          bind: shortcutBinding(bindings().web),
          run: () => launch(true),
        },
      ],
    }))
    const removeHint = shortcutHint(ctx, () => (opening() ? emptyShortcuts : bindings()))
    const unsubscribe = ctx.client.rpc(studio).events.on("shortcuts", refreshShortcuts)
    void refreshShortcuts()
    return () => {
      generation++
      removeHint()
      unsubscribe()
    }
  },
} satisfies Plugin.Definition
