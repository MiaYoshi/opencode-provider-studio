import {
  useEffect,
  useMemo,
  useState,
  useRef,
  lazy,
  Suspense,
  type ReactNode,
  type SyntheticEvent,
} from "react"
import { Language, useText } from "./language.ts"
import { english } from "../messages.ts"
import { Backups, Settings, Transfer, References } from "./maintenance.tsx"
import type { Preferences, Selection, ArchiveItem, Library, Listing } from "../shared.ts"
const JsonEditor = lazy(() => import("./json.tsx").then((m) => ({ default: m.JsonEditor })))
import { createRoot } from "react-dom/client"
import {
  Boxes,
  Archive,
  Settings2,
  PanelLeft,
  Files,
  Check,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ListOrdered,
  Copy,
  CirclePlus,
  Download,
  Globe2,
  KeyRound,
  Folder,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  Server,
  Trash2,
  X,
} from "lucide-react"
import {
  blank,
  model as modelSchema,
  provider as providerSchema,
  keys,
  equalValue,
  sourceKey,
  type Origins,
  orderedIDs,
  reorderVisible,
  type Reference,
  type ParametersModel,
  changes,
  id,
  modelID,
  protocols,
  slug,
  type Call,
  type Model,
  type ModelRename,
  type Provider,
  type Providers,
  type Scope,
  type Snapshot,
} from "../shared.ts"
import { Button } from "./button.tsx"
import { SortList, SortRow, SortHandle } from "./sortable.tsx"
import { Select, Input, TooltipProvider, Tooltip } from "./ui.tsx"
const MatchModel = lazy(() => import("./match-model.tsx").then((m) => ({ default: m.MatchModel })))
import { TemplateEditor } from "./templates.tsx"
import { Accounts } from "./accounts.tsx"
import type { AccountList } from "../shared.ts"
import { Advanced, Tests } from "./advanced.tsx"
import { labels, applyEvidence, originLabel } from "../matching.ts"
import "./style.css"

const ticket = location.hash.slice(1)
history.replaceState(null, "", location.pathname)
class SessionExpired extends Error {}
async function post(op: string, token: string, body: unknown, signal?: AbortSignal) {
  const r = await fetch("/api/" + op, {
    method: "POST",
    signal,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  if (r.status === 401 || r.status === 403)
    throw new SessionExpired("连接已失效，请通过 /providers web 重新打开。")
  if (!r.ok) throw Error("连接异常或响应格式不匹配")
  return r.json()
}
const session = ticket
  ? post("session", ticket, {}).then(({ token }) => {
      sessionStorage.setItem("session", token)
      return token
    })
  : Promise.resolve(sessionStorage.getItem("session"))
const call: Call = async (input, key, signal) => {
  const result = await post("manage", await session, { input, key }, signal)
  if (result.error) throw Error(result.error)
  return result
}
const sections = [
  ["providers", "供应商", "Providers", Server],
  ["templates", "模板", "Templates", Files],
  ["archives", "存档", "Backups", Archive],
  ["settings", "设置", "Settings", Settings2],
] as const
type Section = (typeof sections)[number][0]
type Order = "file" | "name-asc" | "name-desc" | "context-desc" | "context-asc"
type Panel = keyof typeof captions
const captions = {
  transfer: "导入与导出",
  references: "模型引用",
  provider: "供应商设置",
  add: "手动添加模型",
  edit: "编辑模型",
  discover: "获取模型",
  auth: "账号管理",
  delete: "删除供应商",
  test: "模型测试",
  match: "匹配模型",
}
function onBackdrop(e: SyntheticEvent<HTMLDialogElement> & { clientX: number; clientY: number }) {
  if (e.target !== e.currentTarget) return false
  const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect()
  return e.clientX < left || e.clientX >= right || e.clientY < top || e.clientY >= bottom
}
function Field({ text, children }: { text: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{text}</span>
      {children}
    </label>
  )
}
function Endpoint({ url }: { url: string }) {
  const t = useText()
  const [result, setResult] = useState<"copied" | "failed">()
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(undefined), 2400)
    return () => clearTimeout(timer)
  }, [result])
  const label = t("复制服务地址", "Copy endpoint")
  return (
    <div className="address">
      <code translate="no">{url}</code>
      <Tooltip text={label}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(url)
              setResult("copied")
            } catch {
              setResult("failed")
            }
          }}
        >
          {result === "copied" ? <Check /> : <Copy />}
        </Button>
      </Tooltip>
      <span aria-live="polite">
        {result === "copied"
          ? t("已复制", "Copied")
          : result === "failed"
            ? t("复制失败，请手动选择地址", "Copy failed. Select the address manually.")
            : ""}
      </span>
    </div>
  )
}
function SearchBox({
  name,
  value,
  set,
  placeholder,
}: {
  name: string
  value: string
  set: (v: string) => void
  placeholder: string
}) {
  return (
    <label className="search">
      <Search aria-hidden="true" />
      <Input
        className="h-full rounded-none border-0 p-0"
        name={name}
        autoComplete="off"
        spellCheck={false}
        type="search"
        aria-label={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
        placeholder={placeholder + "…"}
      />
    </label>
  )
}
function App() {
  const returnTo = useRef<HTMLElement | null>(null)
  const providerList = useRef<HTMLElement>(null)
  const [showOrder, setShowOrder] = useState(false)
  const backdropPress = useRef(false)
  const [section, setSection] = useState<Section>("providers")
  const [, heading, headingEn] = sections.find(([key]) => key === section)!
  const [pendingEditor, setPendingEditor] = useState(false)
  const [accounts, setAccounts] = useState<AccountList>()
  const [invalid, block] = useState(false),
    [listing, sync] = useState<Listing>(),
    [backups, setBackups] = useState<ArchiveItem[]>([])
  const [snapshot, setSnapshot] = useState<Snapshot>(),
    [pid, select] = useState(""),
    [panel, panelTo] = useState<Panel>(),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [info, note] = useState("")
  const [query, search] = useState(""),
    [order, sortBy] = useState<Order>("file"),
    [protocolFilter, setProtocolFilter] = useState(""),
    [statusFilter, setStatusFilter] = useState(""),
    [filter, narrow] = useState(""),
    [remote, setRemote] = useState<string[]>([]),
    [marked, mark] = useState<string[]>([]),
    [term, find] = useState("")
  const [form, update] = useState<Provider>(blank),
    [newID, rename] = useState(""),
    [fresh, create] = useState(false),
    [mid, model] = useState(""),
    [draftID, setDraftID] = useState(""),
    [fields, edit] = useState<Model>({})
  const [remotePrefix, setRemotePrefix] = useState("")
  const [catalog, setCatalog] = useState<Reference[]>([]),
    [declarations, declare] = useState<Record<string, ParametersModel>>({})
  const prefs = snapshot?.preferences ?? { language: "zh", theme: "system", collapsed: false }
  const en = prefs.language === "en",
    t = (zh: string, english: string) => (en ? english : zh)
  useEffect(() => {
    document.documentElement.lang = en ? "en" : "zh-CN"
    document.documentElement.style.colorScheme = prefs.theme === "system" ? "light dark" : prefs.theme
    const dark = matchMedia("(prefers-color-scheme: dark)")
    function themeColor() {
      const isDark = prefs.theme === "dark" || (prefs.theme === "system" && dark.matches)
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute("content", isDark ? "#1c1a21" : "#ffffff")
    }
    themeColor()
    dark.addEventListener("change", themeColor)
    return () => dark.removeEventListener("change", themeColor)
  }, [en, prefs.theme])
  function prefer(value: Preferences) {
    void run(async () => {
      await call({ kind: "preferences", value })
      setSnapshot({ ...snapshot!, preferences: value })
    })
  }
  function matchModel(target: string) {
    void run(async () => {
      const result = await call({ kind: "catalog", version })
      setCatalog((result.catalog ?? []).filter((ref) => ref.source !== pid))
      model(target)
      open("match")
    })
  }
  const [listFormat, listAs] = useState<"openai" | "openrouter" | "litellm">("openai"),
    [listPath, setPath] = useState("")
  const families = [...new Set(remote.map((m) => m.split(/[-/:.]/)[0]))].sort()
  const visible = remote.filter(
    (m) =>
      (!remotePrefix || m.split(/[-/:.]/)[0] === remotePrefix) &&
      m.toLowerCase().includes(term.toLowerCase()),
  )
  const providers = snapshot?.providers ?? {}
  const origins = snapshot?.origins ?? {}
  const p = Object.hasOwn(providers, pid) ? providers[pid] : undefined
  const providerIDs = useMemo(
    () => orderedIDs(providers, snapshot?.listOrder.providers),
    [providers, snapshot?.listOrder.providers],
  )
  const providerEntries = providerIDs.map((k) => [k, providers[k]] as const)
  const shownProviders = useMemo(
    () =>
      providerIDs.filter((key) =>
        (key + " " + providers[key].name).toLowerCase().includes(filter.toLowerCase()),
      ),
    [providers, providerIDs, filter],
  )
  const locked = snapshot?.locked.filter((k) => k.toLowerCase().includes(filter.toLowerCase())) ?? []
  const available = useMemo(() => new Set(snapshot?.available), [snapshot?.available])
  const statusLabels = {
    available: t("可选", "Available"),
    pending: t("待加载", "Pending"),
    disabled: t("已禁用", "Disabled"),
  }
  const modelIDs = useMemo(
    () => orderedIDs(p?.models ?? {}, snapshot?.listOrder.models[pid]),
    [p, pid, snapshot?.listOrder],
  )
  const modelRows = useMemo(
    () =>
      modelIDs.map((key) => {
        const value = p!.models[key]
        return {
          key,
          value,
          protocol: value.protocol ?? p!.protocol,
          status: value.disabled
            ? ("disabled" as const)
            : available.has(pid + "/" + key)
              ? ("available" as const)
              : ("pending" as const),
          text: [key, value.name, value.remote].join(" ").toLowerCase(),
        }
      }),
    [p, pid, available, modelIDs],
  )
  const needle = query.trim().toLowerCase()
  const filtering = !!(needle || protocolFilter || statusFilter)
  const maxContext = useMemo(
    () => modelRows.reduce((n, row) => Math.max(n, row.value.context ?? 0), 0),
    [modelRows],
  )
  const collator = useMemo(() => new Intl.Collator(en ? "en" : "zh-CN", { numeric: true }), [en])
  const models = useMemo(() => {
    const rows = modelRows.filter(
      (row) =>
        row.text.includes(needle) &&
        (!protocolFilter || protocolFilter === row.protocol) &&
        (!statusFilter || statusFilter === row.status),
    )
    if (order === "file") return rows
    const sign = order.endsWith("asc") ? 1 : -1
    return rows.sort((a, b) => {
      if (order.startsWith("name"))
        return sign * collator.compare(a.value.name || a.key, b.value.name || b.key)
      const x = a.value.context,
        y = b.value.context
      if (x === undefined || y === undefined) return Number(x === undefined) - Number(y === undefined)
      return sign * (x - y)
    })
  }, [modelRows, needle, protocolFilter, statusFilter, order, collator])
  const orders = {
    file: t("手动顺序", "Manual order"),
    "name-asc": t("名称 A–Z", "Name A–Z"),
    "name-desc": t("名称 Z–A", "Name Z–A"),
    "context-desc": t("上下文从长到短", "Longest context"),
    "context-asc": t("上下文从短到长", "Shortest context"),
  }
  function sortHeading(field: "name" | "context", title: string) {
    const active = order.startsWith(field)
    const asc = order.endsWith("asc")
    const cycle: Order[] =
      field === "name" ? ["name-asc", "name-desc", "file"] : ["context-desc", "context-asc", "file"]
    const next = active ? cycle[cycle.indexOf(order) + 1] : cycle[0]
    const Icon = active ? (asc ? ArrowUp : ArrowDown) : ArrowUpDown
    return (
      <th scope="col" aria-sort={active ? (asc ? "ascending" : "descending") : undefined}>
        <button title={orders[next]} aria-label={`${title} · ${orders[next]}`} onClick={() => sortBy(next)}>
          {title}
          <Icon aria-hidden="true" />
        </button>
      </th>
    )
  }
  const formatNumber = useMemo(() => new Intl.NumberFormat(en ? "en" : "zh-CN"), [en])
  function clearFilters() {
    search("")
    setProtocolFilter("")
    setStatusFilter("")
  }
  const connected = snapshot?.connected.includes(pid),
    readOnly = !!snapshot?.other.includes(pid)
  const version = snapshot?.version ?? ""
  const shownModels = useMemo(() => models.map(({ key }) => key), [models])
  function reorder(from: string, to: string, provider?: string) {
    if (!snapshot || busy) return
    const before = provider ? modelIDs : providerIDs
    const after = reorderVisible(before, provider ? shownModels : shownProviders, from, to)
    if (before === after) return
    const previous = snapshot.listOrder
    const listOrder = provider
      ? { ...previous, models: { ...previous.models, [provider]: after } }
      : { ...previous, providers: after }
    const setOrder = (value: typeof listOrder) =>
      setSnapshot((s) => (s?.version === version ? { ...s, listOrder: value } : s))
    setOrder(listOrder)
    if (provider) sortBy("file")
    void run(async () => {
      try {
        await call({ kind: "reorder", version, pid: provider, before, after })
      } catch (error) {
        setOrder(previous)
        if (provider) sortBy(order)
        throw error
      }
    })
  }
  const waitingForModels =
    section === "providers" && !busy && modelRows.some(({ status }) => status === "pending")
  useEffect(() => {
    if (!waitingForModels) return
    let timer: number | undefined
    let request: AbortController | undefined
    async function refresh() {
      if (request || document.hidden) return
      const controller = new AbortController()
      request = controller
      try {
        const { available: loaded } = await call(
          { kind: "availability", id: pid },
          undefined,
          controller.signal,
        )
        if (controller.signal.aborted || !loaded) return
        setSnapshot((current) => {
          if (!current || current.version !== version) return current
          const prefix = pid + "/"
          const previous = current.available.filter((key) => key.startsWith(prefix))
          if (previous.length === loaded.length && previous.every((key, i) => key === loaded[i]))
            return current
          return {
            ...current,
            available: [...current.available.filter((key) => !key.startsWith(prefix)), ...loaded],
          }
        })
      } catch (error) {
        // A temporary host error must not clear availability or interrupt editing.
        if (error instanceof SessionExpired && !controller.signal.aborted) {
          stop()
          document.removeEventListener("visibilitychange", schedule)
        }
      } finally {
        if (request === controller) request = undefined
      }
    }
    function stop() {
      window.clearInterval(timer)
      request?.abort()
      request = undefined
    }
    function schedule() {
      stop()
      if (!document.hidden) timer = window.setInterval(refresh, 1000)
    }
    schedule()
    document.addEventListener("visibilitychange", schedule)
    return () => {
      document.removeEventListener("visibilitychange", schedule)
      stop()
    }
  }, [waitingForModels, pid, version])
  const shared = { snapshot: snapshot!, busy, call, run }
  async function readAccounts() {
    const { accounts, connected, available } = await call({ kind: "accounts", id: pid, version })
    if (!accounts) throw Error(t("请重新加载插件。", "Reload the plugin."))
    setAccounts(accounts)
    setSnapshot((current) => {
      if (!current) return current
      const ids = current.connected.filter((id) => id !== pid)
      if (connected) ids.push(pid)
      return { ...current, connected: ids, available: available ?? current.available }
    })
  }
  async function saveCollection(next: Providers, library?: Library) {
    const marks = { ...origins }
    for (const { path } of changes(providers, next))
      if (path.length === 4) delete marks[sourceKey(path[0], path[2], path[3])]
    const key = Object.keys(next).find((k) => !Object.hasOwn(providers, k)) ?? pid
    await persist(next, { marks, library, key })
    setSection("providers")
    narrow("")
  }
  function saveLibrary(library: Library, onSaved?: () => void) {
    void run(async () => {
      const result = await call({ kind: "library", version, revision: snapshot!.revision, library })
      setSnapshot({ ...snapshot!, library, revision: result.revision! })
      onSaved?.()
    })
  }
  async function readSection(next: Section, version: string) {
    if (next === "archives") setBackups((await call({ kind: "archives", version })).archives ?? [])
  }
  function canLeaveSection() {
    return !busy && (!pendingEditor || confirm(t("放弃未保存的编辑？", "Discard unsaved edits?")))
  }
  function showProvider(key: string) {
    if (!canLeaveSection()) return
    setSection("providers")
    pick(key)
    window.scrollTo(0, 0)
  }
  function navigate(next: Section) {
    if (next === section || !canLeaveSection()) return
    void run(async () => {
      await readSection(next, version)
      setSection(next)
    })
  }
  useEffect(() => {
    window.scrollTo(0, 0)
    document
      .querySelector('.sections [aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [section])
  useEffect(() => {
    const list = providerList.current
    const active = list?.querySelector(".active")
    if (!list || !active) return
    const observer = new ResizeObserver(() => {
      if (list.scrollHeight <= list.clientHeight) return
      const row = active.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      if (row.top < bounds.top - 1) list.scrollTop += Math.floor(row.top - bounds.top)
      else if (row.bottom > bounds.bottom + 1) list.scrollTop += Math.ceil(row.bottom - bounds.bottom)
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [pid, filter, version])
  function open(which?: Panel) {
    if (invalid && !confirm(t("放弃无效 JSON 文本？", "Discard invalid JSON?"))) return
    block(false)
    panelTo(which)
    setRemotePrefix("")
    fail("")
    note("")
  }
  function pick(key: string) {
    declare({})
    select(key)
    if (key !== pid) {
      clearFilters()
      sortBy("file")
    }
    open()
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    fail("")
    note("")
    try {
      await fn()
    } catch (e) {
      fail(e instanceof Error ? t(e.message, english(e.message)) : t("连接异常", "Connection failed"))
    } finally {
      setBusy(false)
    }
  }
  async function load(scope: Scope = "global", key = pid) {
    const s = (await call({ kind: "read", scope })).snapshot!
    await readSection(section, s.version)
    setSnapshot(s)
    pick(
      Object.hasOwn(s.providers, key)
        ? key
        : (s.listOrder.providers?.[0] ?? Object.keys(s.providers)[0] ?? ""),
    )
  }
  useEffect(() => {
    void run(() => load())
  }, [])
  useEffect(() => {
    if (error && !panel) document.querySelector('main > [role="alert"]')?.scrollIntoView({ block: "nearest" })
  }, [error, panel])
  useEffect(() => {
    if (!invalid && !pendingEditor) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [invalid, pendingEditor])
  useEffect(() => {
    if (panel) {
      backdropPress.current = false
      const d = document.querySelector("dialog")!
      d.showModal()
      if (panel === "match")
        d.querySelector<HTMLInputElement>('input[name="match-mode"]:checked')?.focus({ preventScroll: true })
      return () => d.close()
    }
    if (returnTo.current) {
      const target = returnTo.current
      returnTo.current = null
      const focus =
        target.isConnected && !target.matches(":disabled")
          ? target
          : document.querySelector<HTMLElement>('.sections [aria-current="page"]')
      focus?.focus({ preventScroll: true })
    }
  }, [panel])
  function settings(add: boolean) {
    create(add)
    rename(add ? "" : pid)
    update(add ? blank() : p!)
    open("provider")
  }
  function changeModels(models: Provider["models"], marks = origins, renameModel?: ModelRename) {
    void run(async () => {
      await persist({ ...providers, [pid]: { ...p!, models } }, { marks, renameModel })
      if (panel === "add" || renameModel) clearFilters()
    })
  }
  function deleteModel(key: string) {
    if (!p || busy || readOnly) return
    if (
      !confirm(
        t(
          `确定删除模型“${pid}/${key}”？此操作无法撤销。`,
          `Delete model “${pid}/${key}”? This cannot be undone.`,
        ),
      )
    )
      return
    const models = { ...p.models }
    delete models[key]
    changeModels(models)
  }
  function editModel(key: string, value: Model) {
    model(key)
    setDraftID(key)
    edit(value)
    open("edit")
  }
  function toggleModel(key: string, value: Model) {
    if (!p || busy || readOnly) return
    changeModels({ ...p.models, [key]: { ...value, disabled: !value.disabled } })
  }
  function addModel() {
    model("")
    setDraftID("")
    edit({})
    open("add")
  }
  function changeScope(scope: Scope) {
    if (
      !pendingEditor ||
      confirm(t("放弃未保存的更改并重新读取配置？", "Discard unsaved changes and reload?"))
    )
      void run(() => load(scope))
  }
  async function persist(
    next: Providers,
    {
      marks = origins,
      library,
      replacements,
      renameModel,
      key = pid,
    }: {
      marks?: Origins
      library?: Library
      replacements?: Record<string, Selection>
      renameModel?: ModelRename
      key?: string
    } = {},
  ) {
    const result = await call({
      kind: "save",
      origins: marks,
      version,
      providers: next,
      replacements,
      renameModel,
      metadata: library ? { revision: snapshot!.revision, library } : undefined,
    })
    try {
      await load(snapshot!.scope, key)
    } catch {
      throw Error(
        t(
          "已写入配置，但刷新失败。请重新加载页面核对结果。",
          "Configuration written, but refresh failed. Reload to check the result.",
        ),
      )
    }
    if (result.partial && result.message) fail(t(result.message, english(result.message)))
    else if (result.message) note(t(result.message, english(result.message)))
  }
  function saveProvider() {
    const valid = providerSchema.safeParse({
      ...form,
      name: form.name.trim(),
      url: form.url.trim(),
      env: form.env.trim(),
    })
    if (!valid.success)
      return fail(
        t(
          "请检查供应商地址、环境变量名和模型参数。",
          "Check the provider URL, environment variable name and model parameters.",
        ),
      )
    if (!fresh && p && URL.canParse(form.url) && new URL(form.url).origin !== new URL(p.url).origin) {
      create(true)
      rename(pid + "-2")
      update({ ...form, env: "", format: "manual" })
      fail(
        t(
          "服务地址跨源，已切换为新建供应商。请确认独立 ID，保存后重新认证。原供应商将保留。",
          "Different origin. Choose a new provider ID and authenticate after saving. The original provider is retained.",
        ),
      )
      return
    }
    const key = newID || slug(form.name)
    if (!id.safeParse(key).success || (fresh && Object.hasOwn(providers, key)))
      return fail(
        t(
          "请输入唯一 ID，使用英文、数字、点、横线或下划线。",
          "Use a unique ID with letters, numbers, dots, hyphens or underscores.",
        ),
      )
    const next = { ...valid.data, name: valid.data.name || key }
    const marks = { ...origins }
    for (const [mid, m] of Object.entries(next.models))
      for (const k of keys) {
        if (!equalValue(providers[key]?.models[mid]?.[k], m[k])) delete marks[sourceKey(key, mid, k)]
      }
    void run(async () => {
      await persist({ ...providers, [key]: next }, { marks, key })
      narrow("")
    })
  }
  function saveModel(value = fields, origin?: string) {
    const target = panel === "test" ? mid : draftID
    if (!modelID.safeParse(target).success || (target !== mid && Object.hasOwn(p!.models, target)))
      return fail(t("请检查模型 ID 是否重复或为空。", "Enter a unique model ID."))
    if (!modelSchema.safeParse(value).success)
      return fail(
        t(
          "请检查远端 ID、推理档位、数值和变体 ID（不可重复）。",
          "Check remote ID, reasoning, numbers and unique variant IDs.",
        ),
      )
    const marks = { ...origins }
    const original = mid || target
    for (const key of keys)
      if (!equalValue(value[key], p!.models[original]?.[key])) {
        const path = sourceKey(pid, original, key)
        if (origin) marks[path] = origin
        else delete marks[path]
      }
    changeModels(
      { ...p!.models, [original]: value },
      marks,
      original === target ? undefined : { pid, from: original, to: target },
    )
  }
  return (
    <Language.Provider value={en}>
      <div
        className="app"
        aria-busy={busy}
        onClickCapture={(e) => {
          if (!panel && e.target instanceof Element) returnTo.current = e.target.closest("button")
        }}
      >
        <a
          className="skip"
          href="#content"
          onClick={(e) => {
            e.preventDefault()
            document.getElementById("content")?.focus()
          }}
        >
          {t("跳到主内容", "Skip to content")}
        </a>
        <header>
          <div className="brand">
            <span className="logo" aria-hidden="true">{`{ }`}</span>
            <strong translate="no">Provider Studio</strong>
            <Tooltip
              text={
                prefs.collapsed ? t("展开导航", "Expand navigation") : t("折叠导航", "Collapse navigation")
              }
            >
              <Button
                className="nav-toggle"
                variant="ghost"
                size="icon"
                disabled={!snapshot || busy}
                aria-controls="sections"
                aria-expanded={!prefs.collapsed}
                aria-label={t("切换导航", "Toggle navigation")}
                onClick={() => prefer({ ...prefs, collapsed: !prefs.collapsed })}
              >
                <PanelLeft />
              </Button>
            </Tooltip>
          </div>
          <div className="project">
            <Folder aria-hidden="true" />
            <span className="for" translate="no">
              {snapshot?.project.split(/[\\/]/).at(-1) || "OpenCode"}
            </span>
          </div>
          <div className="flex gap-2 items-center">
            <Select
              name="scope"
              className="scope"
              label={t("配置范围", "Scope")}
              icon={<Globe2 />}
              disabled={busy}
              value={snapshot?.scope ?? "global"}
              onChange={(key) => changeScope(key as Scope)}
              options={{ global: t("全局配置", "Global"), project: t("当前项目", "Project") }}
            />
            <Tooltip text={t("刷新配置", "Refresh configuration")}>
              <Button
                variant="ghost"
                aria-label={t("刷新配置", "Refresh configuration")}
                size="icon"
                disabled={busy}
                onClick={() => changeScope(snapshot?.scope ?? "global")}
              >
                <RefreshCw className={busy ? "motion-safe:animate-spin" : ""} />
              </Button>
            </Tooltip>
          </div>
        </header>
        <div className="workspace">
          <aside>
            <nav
              id="sections"
              className={"sections " + (prefs.collapsed ? "folded" : "")}
              aria-label={t("主导航", "Main navigation")}
            >
              {sections.map(([key, zh, english, Icon]) => (
                <button
                  key={key}
                  aria-label={t(zh, english)}
                  title={t(zh, english)}
                  aria-current={section === key ? "page" : undefined}
                  className={section === key ? "active" : ""}
                  disabled={!snapshot}
                  aria-disabled={busy}
                  onClick={() => navigate(key)}
                >
                  <Icon aria-hidden="true" />
                  <span>{t(zh, english)}</span>
                </button>
              ))}
            </nav>
            <div className="row provider-heading">
              <h2>
                {t("供应商列表", "Provider list")}{" "}
                <small aria-live="polite">
                  {filter && `${shownProviders.length + locked.length} / `}
                  {Object.keys(providers).length + (snapshot?.locked.length ?? 0)}
                </small>
              </h2>
              <Select
                className="mobile-provider"
                name="provider"
                label={t("切换供应商", "Switch provider")}
                disabled={busy || !Object.keys(providers).length}
                value={section === "providers" ? pid : ""}
                onChange={showProvider}
                placeholder={pid ? t("选择供应商", "Select provider") : t("暂无供应商", "No providers")}
                options={[
                  ...providerEntries.map(([key, v]) => ({
                    value: key,
                    label: v.name && v.name !== key ? `${v.name} · ${key}` : key,
                  })),
                  ...(snapshot?.locked ?? []).map((key) => ({
                    value: key,
                    label: `${key} · ${t("只读", "Read-only")}`,
                    disabled: true,
                  })),
                ]}
              />
              {providerIDs.length > 1 && (
                <Button
                  className="mobile-reorder"
                  variant="ghost"
                  size="icon"
                  aria-label={t("供应商排序", "Sort providers")}
                  aria-expanded={showOrder}
                  onClick={() => {
                    narrow("")
                    setShowOrder(!showOrder)
                  }}
                >
                  <ListOrdered />
                </Button>
              )}
              <Tooltip text={t("添加供应商", "Add provider")}>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("添加供应商", "Add provider")}
                  disabled={!snapshot || busy}
                  onClick={() => settings(true)}
                >
                  <Plus />
                </Button>
              </Tooltip>
            </div>
            <SearchBox
              name="provider-search"
              value={filter}
              set={narrow}
              placeholder={t("搜索供应商", "Search providers")}
            />
            <SortList ids={shownProviders} move={(from, to) => reorder(from, to)}>
              <nav
                ref={providerList}
                className="provider-list"
                data-expanded={showOrder && providerIDs.length > 1}
                aria-label={t("供应商列表", "Provider list")}
              >
                {shownProviders.map((key) => {
                  const v = providers[key]
                  return (
                    <SortRow key={key} id={key} provider disabled={busy}>
                      <SortHandle />
                      <button
                        disabled={busy}
                        title={v.name && v.name !== key ? `${v.name} · ${key}` : key}
                        aria-current={key === pid ? "true" : undefined}
                        className={key === pid ? "active" : ""}
                        onClick={() => {
                          setShowOrder(false)
                          showProvider(key)
                        }}
                      >
                        <span translate="no" className={!v.name || v.name === key ? "identifier" : undefined}>
                          {v.name || key}
                          {v.name && v.name !== key && <span className="provider-id">{key}</span>}
                        </span>
                        <small>{Object.keys(v.models).length}</small>
                      </button>
                    </SortRow>
                  )
                })}
                {!shownProviders.length && !locked.length && (
                  <p>
                    {filter
                      ? t("没有匹配的供应商", "No matching providers")
                      : t("尚未添加供应商", "No providers yet")}
                  </p>
                )}
                {locked.map((k) => (
                  <p key={k}>
                    {k} · {t("特殊配置，只读", "Custom configuration, read-only")}
                  </p>
                ))}
              </nav>
            </SortList>
            <footer>
              <Monitor />
              {t("本机配置", "Local file")}
              <div translate="no" dir="ltr">
                {snapshot?.file.split(/(?<=[\\/])/).map((part, index) => (
                  <span key={index}>
                    {index > 0 && <wbr />}
                    {part}
                  </span>
                ))}
              </div>
            </footer>
          </aside>
          <main id="content" tabIndex={-1} inert={busy && !!snapshot}>
            {!panel && error && <div role="alert">{error}</div>}
            <div className="sr-only" aria-live="polite">
              {info}
            </div>
            {snapshot && section !== "providers" ? (
              <section className="section-page" key={snapshot.version} aria-labelledby="section-title">
                <h1 className="ts-title" id="section-title">
                  {t(heading, headingEn)}
                </h1>
                {section === "settings" && (
                  <Settings
                    {...shared}
                    update={setSnapshot}
                    prefer={prefer}
                    transfer={() => open("transfer")}
                  />
                )}
                {section === "archives" && (
                  <Backups
                    {...shared}
                    items={backups}
                    update={setBackups}
                    reload={async (message) => {
                      try {
                        await load(snapshot.scope)
                      } catch {
                        throw Error(
                          t(
                            "存档已切换，请刷新页面核对配置。",
                            "Backup applied. Reload to check the configuration.",
                          ),
                        )
                      }
                      narrow("")
                      clearFilters()
                      if (message) fail(t(message, english(message)))
                    }}
                  />
                )}
                {section === "templates" && (
                  <TemplateEditor
                    snapshot={snapshot}
                    busy={busy}
                    save={saveLibrary}
                    pending={setPendingEditor}
                  />
                )}
              </section>
            ) : p ? (
              <>
                <div className="row title">
                  <div className="identity">
                    <h1 className={!p.name || p.name === pid ? "identifier" : undefined} translate="no">
                      {p.name || pid}
                    </h1>
                    {p.name && p.name !== pid && <code translate="no">{pid}</code>}
                  </div>
                  <Button
                    variant="ghost"
                    title={t("编辑供应商", "Edit provider")}
                    onClick={() => settings(false)}
                  >
                    <Pencil />
                    {t("编辑供应商", "Edit provider")}
                  </Button>
                </div>
                <Endpoint url={p.url} key={p.url} />
                <div className="meta">
                  <span>
                    {t("默认协议", "Default protocol")} <strong translate="no">{p.protocol}</strong>
                  </span>
                  <span>
                    {p.format === "manual"
                      ? t("手动管理", "Manual")
                      : t("自动发现 · ", "Discovery · ") + p.format}
                  </span>
                  <button
                    className={connected ? "connected" : undefined}
                    disabled={!!p.env || busy || readOnly}
                    onClick={() =>
                      void run(async () => {
                        await readAccounts()
                        open("auth")
                      })
                    }
                  >
                    <KeyRound />
                    {p.env ||
                      (connected ? t("账号管理", "Manage accounts") : t("连接账号", "Connect account"))}
                  </button>
                  {!!snapshot?.usages.length && (
                    <button onClick={() => open("references")}>
                      {t("模型引用", "Model references")} ({snapshot.usages.length})
                    </button>
                  )}
                </div>
                {readOnly && (
                  <p className="hint">
                    {t(
                      "全局和项目配置中都有该 ID，当前只读。",
                      "This ID exists in both scopes and is read-only.",
                    )}
                  </p>
                )}
                <div className="row toolbar">
                  <h2 id="models-title">
                    {t("模型清单", "Models")}{" "}
                    <small aria-live="polite">
                      {filtering && `${models.length} / `}
                      {modelRows.length}
                    </small>
                  </h2>
                  <Select
                    className="mobile-order"
                    name="model-order"
                    label={t("模型排序", "Sort models")}
                    value={order}
                    options={orders}
                    onChange={(key) => sortBy(key as Order)}
                  />
                  <div className="flex gap-2 flex-wrap">
                    <Button
                      disabled={readOnly || busy}
                      onClick={() => {
                        listAs(p.format === "manual" ? "openai" : p.format)
                        setPath("")
                        setRemote([])
                        sync(undefined)
                        declare({})
                        mark([])
                        find("")
                        open("discover")
                        void run(async () => {
                          const r = await call({ kind: "discover", id: pid, version, provider: p })
                          setRemote(r.models ?? [])
                          sync(r.listing)
                          declare(r.declarations ?? {})
                        })
                      }}
                    >
                      <Download />
                      {t("获取模型", "Fetch models")}
                    </Button>
                    <Button variant="primary" onClick={addModel}>
                      <Plus />
                      {t("添加模型", "Add model")}
                    </Button>
                  </div>
                </div>
                <div className="model-filters">
                  <SearchBox
                    name="model-search"
                    value={query}
                    set={search}
                    placeholder={t("搜索模型名称或 ID", "Search by name or model ID")}
                  />
                  <Select
                    name="protocol-filter"
                    label={t("筛选调用协议", "Filter protocol")}
                    className={protocolFilter ? "filter-select selected" : "filter-select"}
                    emptyLabel={t("全部协议", "All protocols")}
                    options={protocols}
                    value={protocolFilter}
                    onChange={setProtocolFilter}
                  />
                  <Select
                    name="status-filter"
                    label={t("筛选状态", "Filter status")}
                    className={statusFilter ? "filter-select selected" : "filter-select"}
                    emptyLabel={t("全部状态", "All statuses")}
                    options={statusLabels}
                    value={statusFilter}
                    onChange={setStatusFilter}
                  />
                  {filtering && (
                    <Tooltip text={t("清空筛选", "Clear filters")}>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("清空筛选", "Clear filters")}
                        onClick={() => {
                          clearFilters()
                          document.querySelector<HTMLInputElement>("[name=model-search]")?.focus()
                        }}
                      >
                        <X />
                      </Button>
                    </Tooltip>
                  )}
                </div>
                <SortList ids={shownModels} move={(from, to) => reorder(from, to, pid)}>
                  <table className="model-table" aria-labelledby="models-title">
                    <thead>
                      <tr>
                        {sortHeading("name", t("模型名称", "Model name"))}
                        <th scope="col">{t("调用协议", "Protocol")}</th>
                        {sortHeading("context", t("上下文长度", "Context length"))}
                        <th scope="col">{t("状态", "Status")}</th>
                        <th scope="col">{t("操作", "Actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {models.map(({ key: k, value: m, status, protocol }) => (
                        <SortRow key={k} id={k} disabled={busy}>
                          <th scope="row">
                            <div className="model-name-row">
                              <SortHandle />
                              <button
                                className="model"
                                title={[m.name, k, m.remote].filter(Boolean).join(" · ")}
                                onClick={() => editModel(k, m)}
                              >
                                <span
                                  translate="no"
                                  className={!m.name || m.name === k ? "identifier" : undefined}
                                >
                                  {m.name || k}
                                  {m.name && m.name !== k && <small>{k}</small>}
                                  {m.remote && (
                                    <small>
                                      {t("远端", "Remote")} · {m.remote}
                                    </small>
                                  )}
                                </span>
                              </button>
                            </div>
                          </th>
                          <td translate="no">{protocol}</td>
                          <td>
                            <div className="context-value">
                              <span className="context-label">{t("上下文", "Context")} </span>
                              {m.context && (
                                <span
                                  className="scale"
                                  aria-hidden="true"
                                  title={
                                    t("此供应商最长上下文：", "Largest configured context: ") +
                                    formatNumber.format(maxContext)
                                  }
                                >
                                  <span style={{ width: `${(m.context / maxContext) * 100}%` }} />
                                </span>
                              )}
                              <span>{m.context ? formatNumber.format(m.context) : t("默认", "Default")}</span>
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={!m.disabled}
                              aria-label={`${k} · ${t("启用模型", "Enable model")}`}
                              title={
                                readOnly
                                  ? t("只读", "Read-only")
                                  : m.disabled
                                    ? t("点击启用", "Click to enable")
                                    : t("点击禁用", "Click to disable")
                              }
                              className={`model-status ${status}`}
                              disabled={busy || readOnly}
                              onClick={() => toggleModel(k, m)}
                            >
                              {statusLabels[status]}
                            </button>
                          </td>
                          <td>
                            <Button
                              variant="ghost"
                              title={t("匹配 ", "Match ") + k}
                              aria-label={t("匹配 ", "Match ") + k}
                              disabled={busy || readOnly}
                              onClick={() => matchModel(k)}
                            >
                              <ScanSearch data-icon="inline-start" />
                              <span>{t("匹配", "Match")}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              title={t("测试 ", "Test ") + k}
                              aria-label={t("测试 ", "Test ") + k}
                              disabled={readOnly || busy}
                              onClick={() => {
                                model(k)
                                open("test")
                              }}
                            >
                              <Play />
                              <span>{t("测试", "Test")}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              title={t("编辑 ", "Edit ") + k}
                              aria-label={t("编辑 ", "Edit ") + k}
                              onClick={() => editModel(k, m)}
                            >
                              <Pencil />
                              <span>{t("编辑", "Edit")}</span>
                            </Button>
                            <Button
                              variant="ghost"
                              className="delete-model"
                              title={t("删除 ", "Delete ") + k}
                              aria-label={t("删除 ", "Delete ") + k}
                              disabled={busy || readOnly}
                              onClick={() => deleteModel(k)}
                            >
                              <Trash2 />
                              <span>{t("删除", "Delete")}</span>
                            </Button>
                          </td>
                        </SortRow>
                      ))}
                    </tbody>
                  </table>
                </SortList>
                {!models.length && (
                  <div className="empty">
                    <Boxes />
                    <h3>
                      {filtering
                        ? t("没有匹配的模型", "No matching models")
                        : t("还没有配置模型", "No models configured")}
                    </h3>
                    <p>
                      {filtering
                        ? t(
                            "试试其他关键词，或清除协议和状态筛选。",
                            "Try a different query or clear your filters.",
                          )
                        : t("从供应商获取模型列表，或手动输入模型 ID。", "Fetch a list or enter a model ID.")}
                    </p>
                    {filtering && (
                      <Button onClick={clearFilters}>{t("显示全部模型", "Show all models")}</Button>
                    )}
                  </div>
                )}
              </>
            ) : snapshot ? (
              <div className="welcome">
                <div className="art">
                  <Server />
                </div>
                <h1 className="ts-title">{t("添加第一个供应商", "Add your first provider")}</h1>
                <p>
                  {t(
                    "填写服务地址和调用协议，保存后连接账号并选择模型。",
                    "Enter an endpoint and protocol, then save, connect and select models.",
                  )}
                </p>
                <Button variant="primary" onClick={() => settings(true)}>
                  <CirclePlus />
                  {t("添加供应商", "Add provider")}
                </Button>
              </div>
            ) : busy ? (
              <p>{t("正在读取配置…", "Loading configuration…")}</p>
            ) : null}
          </main>
        </div>
        {panel && (
          <dialog
            className={panel === "match" || panel === "transfer" ? "wide" : ""}
            aria-labelledby="panel-title"
            onPointerDown={(e) => {
              backdropPress.current = e.button === 0 && onBackdrop(e)
            }}
            onClick={(e) => {
              const dismiss = backdropPress.current && onBackdrop(e)
              backdropPress.current = false
              if (dismiss && !busy) open()
            }}
            onCancel={(e) => {
              e.preventDefault()
              if (!busy) open()
            }}
          >
            <div className="row">
              <h2 id="panel-title">
                {t(
                  captions[panel],
                  {
                    transfer: "Import and export",
                    references: "Model references",
                    provider: "Provider settings",
                    add: "Add model",
                    edit: "Edit model",
                    discover: "Fetch models",
                    auth: "Manage accounts",
                    delete: "Delete provider",
                    test: "Model tests",
                    match: "Match model",
                  }[panel],
                )}
              </h2>
              <Button variant="ghost" disabled={busy} aria-label={t("关闭", "Close")} onClick={() => open()}>
                <X />
              </Button>
            </div>
            {error && <div role="alert">{error}</div>}
            {panel === "transfer" && <Transfer {...shared} save={saveCollection} />}
            {panel === "references" && (
              <References
                snapshot={snapshot!}
                busy={busy}
                update={(replacements) => void run(() => persist(providers, { replacements }))}
              />
            )}
            {panel === "provider" && (
              <form
                className="drawer-layout"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!invalid) saveProvider()
                }}
              >
                <div className="drawer-scroll">
                  <Suspense>
                    <JsonEditor isProvider value={form} change={update} invalid={block} />
                  </Suspense>
                  <fieldset disabled={invalid || busy}>
                    <Field text={t("显示名称", "Display name")}>
                      <Input
                        name="provider-name"
                        autoComplete="off"
                        required
                        value={form.name}
                        onChange={(e) => update({ ...form, name: e.target.value })}
                        placeholder={t("我的中转站", "My gateway")}
                      />
                    </Field>
                    <Field text={t("供应商 ID", "Provider ID")}>
                      <Input
                        disabled={!fresh}
                        name="provider-id"
                        autoComplete="off"
                        spellCheck={false}
                        value={newID}
                        placeholder={slug(form.name) || "my-gateway"}
                        onChange={(e) => rename(e.target.value)}
                      />
                    </Field>
                    <Field text={t("服务地址 · Base URL", "Base URL")}>
                      <Input
                        required
                        type="url"
                        name="provider-url"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="https://api.example.com/v1"
                        value={form.url}
                        onChange={(e) => update({ ...form, url: e.target.value })}
                      />
                    </Field>
                    <Field text={t("默认调用协议", "Default protocol")}>
                      <Select
                        name="provider-protocol"
                        label={t("默认调用协议", "Default protocol")}
                        value={form.protocol}
                        options={protocols}
                        onChange={(key) => update({ ...form, protocol: key as Provider["protocol"] })}
                      />
                    </Field>
                    <Field text={t("模型管理", "Model management")}>
                      <Select
                        name="provider-format"
                        label={t("模型管理", "Model management")}
                        value={form.format}
                        options={[
                          { value: "manual", label: t("手动管理", "Manual") },
                          ...["openai", "openrouter", "litellm"].map((value) => ({
                            value,
                            label: `${t("自动发现", "Auto-discovery")} · ${value}`,
                          })),
                        ]}
                        onChange={(key) => update({ ...form, format: key as Provider["format"] })}
                      />
                    </Field>
                    <Field text={t("环境变量名（可选）", "Environment variable (optional)")}>
                      <Input
                        placeholder={t("留空使用 OpenCode 原生账号", "Leave blank for OpenCode accounts")}
                        name="provider-env"
                        autoComplete="off"
                        spellCheck={false}
                        value={form.env}
                        onChange={(e) => update({ ...form, env: e.target.value })}
                      />
                    </Field>
                  </fieldset>
                </div>
                <fieldset className="actions" disabled={invalid || busy}>
                  {!fresh && (
                    <Button type="button" variant="danger" onClick={() => open("delete")}>
                      <Trash2 />
                      {t("删除", "Delete")}
                    </Button>
                  )}
                  <Button variant="primary">{t("保存", "Save")}</Button>
                </fieldset>
              </form>
            )}
            {panel === "delete" && (
              <>
                <p>
                  {t(
                    `从配置中删除 ${pid} 及其模型，保留原生账号。`,
                    `Remove ${pid} and its models. The account remains connected.`,
                  )}
                </p>
                {snapshot?.usages
                  .filter((r) => r.from.startsWith(pid + "/"))
                  .map((r) => (
                    <p className="hint" key={r.key}>
                      {r.location} · {r.from} ·{" "}
                      {r.readonly ? t("只读", "Read-only") : t("需替换引用", "Replacement required")}
                    </p>
                  ))}
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    const copy = { ...providers }
                    delete copy[pid]
                    void run(() => persist(copy))
                  }}
                >
                  {t("确认移除", "Confirm removal")}
                </Button>
              </>
            )}
            {panel === "auth" && p && accounts && (
              <Accounts
                {...{ pid, version, accounts, busy, call, run }}
                url={p.url}
                refresh={readAccounts}
                clearError={() => fail("")}
              />
            )}
            {panel === "test" && p && snapshot && (
              <Tests
                {...{ call, pid, mid, p, snapshot }}
                apply={(item) =>
                  saveModel(
                    applyEvidence(p.models[mid], item.probe, item.protocol),
                    "测试 · " + item.protocol,
                  )
                }
              />
            )}
            {panel === "match" && p && snapshot && (
              <Suspense fallback={<p>{t("正在加载模型…", "Loading models…")}</p>}>
                <MatchModel
                  {...{ pid, mid, snapshot, catalog, busy }}
                  onFilters={(filters) => prefer({ ...prefs, ...filters })}
                  gateway={declarations[p.models[mid].remote ?? mid]}
                  commit={(next, marks) =>
                    changeModels({ ...p.models, [mid]: next }, { ...origins, ...marks })
                  }
                />
              </Suspense>
            )}
            {(panel === "edit" || panel === "add") && p && (
              <form
                className="drawer-layout"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!invalid) saveModel()
                }}
              >
                <div className="drawer-scroll">
                  <Suspense>
                    <JsonEditor isProvider={false} value={fields} change={edit} invalid={block} />
                  </Suspense>
                  <fieldset disabled={invalid || busy}>
                    <Field text={t("模型 ID", "Model ID")}>
                      <Input
                        required
                        name="model-id"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={readOnly}
                        value={draftID}
                        onChange={(e) => setDraftID(e.target.value)}
                      />
                    </Field>
                    <Field text={t("显示名称", "Display name")}>
                      <Input
                        name="model-name"
                        autoComplete="off"
                        placeholder={t("留空使用模型 ID", "Leave blank to use the model ID")}
                        value={fields.name ?? ""}
                        onChange={(e) => edit({ ...fields, name: e.target.value || undefined })}
                      />
                    </Field>
                    <Field text={t("远端模型 ID", "Remote model ID")}>
                      <Input
                        name="remote-model-id"
                        placeholder={t("留空使用模型 ID", "Leave blank to use the model ID")}
                        autoComplete="off"
                        spellCheck={false}
                        value={fields.remote ?? ""}
                        onChange={(e) => edit({ ...fields, remote: e.target.value || undefined })}
                      />
                    </Field>
                    <Field text={t("调用协议", "Protocol")}>
                      <Select
                        name="model-protocol"
                        label={t("调用协议", "Protocol")}
                        value={fields.protocol ?? ""}
                        emptyLabel={`${t("跟随供应商", "Inherit provider")} · ${p.protocol}`}
                        options={protocols}
                        onChange={(key) =>
                          edit({ ...fields, protocol: (key as Model["protocol"]) || undefined })
                        }
                      />
                    </Field>
                    {(["context", "output"] as const).map((k) => (
                      <Field
                        key={k}
                        text={
                          k === "context" ? t("上下文长度", "Context length") : t("最大输出", "Max output")
                        }
                      >
                        <Input
                          type="number"
                          name={k}
                          inputMode="numeric"
                          autoComplete="off"
                          min="1"
                          placeholder={t("默认", "Default")}
                          value={fields[k] ?? ""}
                          onChange={(e) =>
                            edit({ ...fields, [k]: e.target.value ? Number(e.target.value) : undefined })
                          }
                        />
                      </Field>
                    ))}
                    <Field text={t("工具调用", "Tool calls")}>
                      <Select
                        name="model-tools"
                        label={t("工具调用", "Tool calls")}
                        value={String(fields.tools)}
                        options={{
                          undefined: t("默认", "Default"),
                          true: t("启用", "Enabled"),
                          false: t("关闭", "Off"),
                        }}
                        onChange={(key) =>
                          edit({
                            ...fields,
                            tools: key === "undefined" ? undefined : key === "true",
                          })
                        }
                      />
                    </Field>
                    <Advanced
                      model={fields}
                      remote={fields.remote ?? draftID}
                      edit={edit}
                      blocked={keys.filter((k) => snapshot?.protected.includes(sourceKey(pid, mid, k)))}
                    />
                    <details className="studio mb-4">
                      <summary>{t("参数来源", "Field sources")}</summary>
                      {keys.map((k) => (
                        <small key={k}>
                          {t(labels[k], k)} ·{" "}
                          {fields[k] === undefined
                            ? t("默认", "Default")
                            : equalValue(fields[k], p.models[mid]?.[k])
                              ? origins[sourceKey(pid, mid, k)]
                                ? originLabel(
                                    en
                                      ? english(origins[sourceKey(pid, mid, k)])
                                      : origins[sourceKey(pid, mid, k)],
                                  )
                                : t("手动设置", "Manual")
                              : t("手动设置", "Manual")}
                        </small>
                      ))}
                    </details>
                    <label>
                      <input
                        type="checkbox"
                        checked={!!fields.disabled}
                        onChange={(e) => edit({ ...fields, disabled: e.target.checked })}
                      />{" "}
                      {t("禁用此模型", "Disable model")}
                    </label>
                    {panel === "edit" &&
                      snapshot?.usages
                        .filter((r) => r.from.split("#")[0] === pid + "/" + mid)
                        .map((r) => (
                          <p className="hint" key={r.key}>
                            {r.location} · {r.from} ·{" "}
                            {r.readonly
                              ? t("只读", "Read-only")
                              : draftID !== mid
                                ? t("改名时同步更新", "Updates on rename")
                                : t("移除前需替换引用", "Replace before removal")}
                          </p>
                        ))}
                  </fieldset>
                </div>
                <fieldset className="actions" disabled={invalid || busy || readOnly}>
                  {panel === "edit" && (
                    <Button variant="danger" type="button" onClick={() => deleteModel(mid)}>
                      <Trash2 />
                      {t("移除", "Remove")}
                    </Button>
                  )}
                  <Button variant="primary">{t("保存", "Save")}</Button>
                </fieldset>
              </form>
            )}
            {panel === "discover" && p && (
              <div className="drawer-layout discovery">
                <div className="drawer-scroll">
                  {listing && (p.format !== "manual" || listing.missing.length > 0 || listing.confirm) && (
                    <div className="studio">
                      {p.format !== "manual" && (
                        <small>
                          {t("自动发现由 OpenCode 刷新。", "OpenCode controls automatic discovery.")}
                        </small>
                      )}
                      {!!listing.missing.length && (
                        <details>
                          <summary>
                            {t("未返回的模型（保留现有配置）", "Missing models (configuration retained)")}
                          </summary>
                          {listing.missing.join(", ")}
                        </details>
                      )}
                      {listing.confirm && (
                        <>
                          <p>
                            {t(
                              "清单缩小或为空。请核实账号权限后再更新基线。",
                              "The list shrank or is empty. Verify permissions before accepting it.",
                            )}
                          </p>
                          <Button
                            disabled={busy}
                            onClick={() =>
                              run(async () => {
                                await call({ kind: "baseline", version, token: listing.confirm! })
                                sync({ ...listing, confirm: undefined })
                              })
                            }
                          >
                            {t("确认更新基线", "Accept baseline")}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                  <details className="mb-4">
                    <summary>{t("列表格式和同源路径", "List format and same-origin path")}</summary>
                    <Field text={t("本次请求的格式", "Request format")}>
                      <Select
                        name="list-format"
                        label={t("本次请求的格式", "Request format")}
                        value={listFormat}
                        options={["openai", "openrouter", "litellm"]}
                        onChange={(key) => listAs(key as typeof listFormat)}
                      />
                    </Field>
                    <Field text={t("路径（留空使用默认值）", "Path (blank for default)")}>
                      <Input
                        placeholder="/v1/models"
                        name="model-list-path"
                        autoComplete="off"
                        spellCheck={false}
                        value={listPath}
                        onChange={(e) => setPath(e.target.value)}
                      />
                    </Field>
                    <Button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          sync(undefined)
                          setRemote([])
                          declare({})
                          mark([])
                          const result = await call({
                            kind: "discover",
                            id: pid,
                            version,
                            provider: p,
                            format: listFormat,
                            path: listPath || undefined,
                          })
                          setRemote(result.models ?? [])
                          sync(result.listing)
                          declare(result.declarations ?? {})
                          mark([])
                          setRemotePrefix("")
                        })
                      }
                    >
                      {t("重新获取", "Fetch again")}
                    </Button>
                  </details>
                  <Field text={`${t("按 ID 前缀筛选", "ID prefix")} · ${visible.length} / ${remote.length}`}>
                    <Select
                      name="remote-prefix"
                      label={t("按 ID 前缀筛选", "ID prefix")}
                      value={remotePrefix}
                      onChange={setRemotePrefix}
                      emptyLabel={t("全部模型", "All models")}
                      options={families.filter(Boolean)}
                    />
                  </Field>
                  <SearchBox
                    name="remote-search"
                    value={term}
                    set={find}
                    placeholder={t("筛选远端模型", "Filter remote models")}
                  />
                  <div className="remote">
                    {!visible.length && (
                      <p>
                        {busy
                          ? t("正在加载…", "Loading…")
                          : t(
                              "没有匹配的模型。可关闭面板手动添加。",
                              "No matches. Close to add a model manually.",
                            )}
                      </p>
                    )}
                    {visible.map((m) => (
                      <label key={m}>
                        <input
                          type="checkbox"
                          checked={marked.includes(m)}
                          onChange={(e) =>
                            mark(e.target.checked ? [...marked, m] : marked.filter((k) => k !== m))
                          }
                        />
                        {m}
                        <small>
                          {listing?.added.includes(m)
                            ? t("新增", "New")
                            : listing?.changed.includes(m)
                              ? t("变化", "Changed")
                              : ""}{" "}
                          {Object.hasOwn(p.models, m) ? t("已配置", "Configured") : ""}
                        </small>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="actions">
                  <Button
                    disabled={!marked.some((m) => !Object.hasOwn(p.models, m)) || busy}
                    variant="primary"
                    onClick={() =>
                      changeModels({ ...Object.fromEntries(marked.map((m) => [m, {}])), ...p.models })
                    }
                  >
                    {t("添加选中模型", "Add selected")} (
                    {marked.filter((m) => !Object.hasOwn(p.models, m)).length})
                  </Button>
                </div>
              </div>
            )}
          </dialog>
        )}
      </div>
    </Language.Provider>
  )
}
createRoot(document.getElementById("root")!).render(
  <TooltipProvider delayDuration={450}>
    <App />
  </TooltipProvider>,
)
