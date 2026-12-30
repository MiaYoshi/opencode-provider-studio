import { useState } from "react"
import {
  captureShortcut,
  normalizeShortcut,
  shortcutLabel,
  shortcutConflict,
  shortcutInputError,
  type Shortcuts,
} from "../shortcuts.ts"
import { Archive, Check, Pencil, Trash2 } from "lucide-react"
import {
  archiveName,
  id,
  library,
  type Providers,
  type Snapshot,
  type Library,
  type Call,
  type Reply,
  type ArchiveItem,
  type ArchiveCommand,
  type Selection,
  type Sources,
  type Preferences,
} from "../shared.ts"
import { Button } from "./button.tsx"
import { Input, Select } from "./ui.tsx"
import { useText } from "./language.ts"
import { english } from "../messages.ts"
import { version as studioVersion } from "../../package.json"

export type Shared = { snapshot: Snapshot; busy: boolean; call: Call; run: (fn: () => Promise<void>) => void }
type SaveCollection = (providers: Providers, data?: Library) => Promise<void>
export function Backups({
  snapshot,
  busy,
  call,
  run,
  items,
  update,
  reload,
}: Shared & {
  items: ArchiveItem[]
  update: (items: ArchiveItem[]) => void
  reload: (message?: string) => Promise<void>
}) {
  const t = useText()
  const [name, setName] = useState("")
  const [editing, edit] = useState("")
  const [renamed, rename] = useState("")
  const active = items.find((item) => item.current)
  const providers = Object.values(snapshot.providers)
  const counts = (n: number, m: number) =>
    t(`${n} 个供应商 · ${m} 个模型`, `${n} provider${n === 1 ? "" : "s"} · ${m} model${m === 1 ? "" : "s"}`)
  const date = new Intl.DateTimeFormat(t("zh-CN", "en"), { dateStyle: "medium", timeStyle: "short" })
  function submit(command: ArchiveCommand) {
    run(async () => {
      const result = await call({ kind: "archives", version: snapshot.version, command })
      if (command.type === "switch") return reload(result.partial ? result.message : undefined)
      update(result.archives!)
      if (command.type === "create") setName("")
      edit("")
    })
  }
  return (
    <div className="studio backups">
      <div className="backup-current" role="status">
        <strong>
          {t("当前配置", "Current configuration")}
          {active && ` · ${active.name}`}
        </strong>
        <span>
          {counts(
            providers.length,
            providers.reduce((n, p) => n + Object.keys(p.models).length, 0),
          )}
        </span>
      </div>
      {!active && (
        <form
          className="backup-form"
          onSubmit={(e) => {
            e.preventDefault()
            submit({ type: "create", name })
          }}
        >
          <Input
            name="archive-name"
            aria-label={t("存档名称", "Backup name")}
            autoComplete="off"
            maxLength={64}
            required
            disabled={busy}
            placeholder={t("存档名称，例如：日常开发", "Backup name, e.g. Development")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy || !archiveName.safeParse(name).success}>
            <Archive size={16} />
            {t("备份当前配置", "Create backup")}
          </Button>
        </form>
      )}
      <small>
        {t(
          "切换会替换当前范围内可编辑的供应商和模型。未备份的配置会在切换前自动存档。账号、密钥和请求头不随存档切换。",
          "Switching replaces editable providers and models in this scope. Unsaved configurations are backed up first. Accounts, keys and headers stay in place.",
        )}
      </small>
      <h2>
        {t("我的存档", "My backups")} · {items.length}
      </h2>
      {!items.length && (
        <p className="backup-empty">
          {t(
            "还没有存档。输入名称，备份当前配置后就能随时切回。",
            "Name your first backup above to return to this configuration later.",
          )}
        </p>
      )}
      <ul>
        {items.map((item) => {
          const id = item.id,
            editLabel = t(`重命名 ${item.name}`, `Rename ${item.name}`),
            removeLabel = t(`删除 ${item.name}`, `Delete ${item.name}`)
          return (
            <li key={id} className="backup-row">
              {editing === id ? (
                <form
                  className="backup-form"
                  onSubmit={(e) => {
                    e.preventDefault()
                    submit({ type: "rename", id, name: renamed })
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && !busy) edit("")
                  }}
                >
                  <Input
                    autoFocus
                    name="archive-rename"
                    aria-label={editLabel}
                    maxLength={64}
                    autoComplete="off"
                    value={renamed}
                    onChange={(e) => rename(e.target.value)}
                    disabled={busy}
                  />
                  <Button type="button" disabled={busy} variant="ghost" onClick={() => edit("")}>
                    {t("取消", "Cancel")}
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || !archiveName.safeParse(renamed).success}
                  >
                    {t("保存", "Save")}
                  </Button>
                </form>
              ) : (
                <>
                  <div>
                    <strong translate="no">{item.name}</strong>
                    <small>
                      {counts(item.count, item.models)}
                      <span> · </span>
                      <time dateTime={new Date(item.at).toISOString()}>{date.format(item.at)}</time>
                    </small>
                  </div>
                  <div className="backup-actions">
                    {item.current ? (
                      <span className="backup-active">
                        <Check size={16} />
                        {t("当前使用", "In use")}
                      </span>
                    ) : (
                      <Button
                        disabled={busy || !!editing}
                        aria-label={t(`切换到 ${item.name}`, `Switch to ${item.name}`)}
                        onClick={() => submit({ type: "switch", id })}
                      >
                        {t("切换", "Switch")}
                      </Button>
                    )}
                    <Button
                      disabled={busy || !!editing}
                      variant="ghost"
                      size="icon"
                      aria-label={editLabel}
                      title={editLabel}
                      onClick={() => {
                        edit(id)
                        rename(item.name)
                      }}
                    >
                      <Pencil size={16} />
                    </Button>
                    <Button
                      disabled={busy || !!editing}
                      variant="ghost"
                      size="icon"
                      aria-label={removeLabel}
                      title={removeLabel}
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              `删除存档“${item.name}”？当前配置不会改变。`,
                              `Delete backup “${item.name}”? Current settings will stay in place.`,
                            ),
                          )
                        )
                          submit({ type: "remove", id })
                      }}
                    >
                      <Trash2 size={16} />
                    </Button>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
export function Transfer({ snapshot, busy, call, run, save }: Shared & { save: SaveCollection }) {
  const t = useText(),
    [ids, select] = useState(Object.keys(snapshot.providers)),
    [bundle, setBundle] = useState(false),
    [out, show] = useState(""),
    [text, edit] = useState(""),
    [loaded, load] = useState<Reply>(),
    [mapping, map] = useState<Record<string, string>>({}),
    [include, toggle] = useState(false),
    [copied, copy] = useState(false)
  const version = snapshot.version
  const taken = new Set([...Object.keys(snapshot.providers), ...snapshot.locked, ...snapshot.other])
  function reset(s: string) {
    edit(s)
    load(undefined)
    map({})
    toggle(false)
  }
  function add() {
    const providers = { ...snapshot.providers }
    for (const [key, p] of Object.entries(loaded!.providers!)) {
      const dest = mapping[key]
      if (!dest) continue
      if (taken.has(dest) || Object.hasOwn(providers, dest) || !id.safeParse(dest).success)
        throw Error(t("请输入未占用的供应商 ID。", "Choose an unused provider ID."))
      providers[dest] = p
    }
    const old = snapshot.library,
      data = loaded?.library
    if (!data || !include) return save(providers)
    const templates = [
      ...old.templates,
      ...data.templates.filter((x) => !old.templates.some((y) => x.name === y.name)),
    ]
    return save(providers, library.parse({ templates }))
  }
  return (
    <div className="studio drawer-layout">
      <div className="drawer-scroll">
        <h3>{t("导出已保存配置", "Export saved configuration")}</h3>
        <small>
          {t(
            "仅导出允许字段，排除密钥、环境变量和请求头。分享前检查地址与名称。",
            "Only supported fields are exported. Keys, environment variables and headers are excluded. Check URLs and names before sharing.",
          )}
        </small>
        <div className="checks">
          {Object.keys(snapshot.providers).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={ids.includes(k)}
                onChange={(e) => {
                  select(e.target.checked ? [...ids, k] : ids.filter((x) => x !== k))
                  show("")
                }}
              />
              {k}
            </label>
          ))}
        </div>
        <Select
          name="export-format"
          label={t("导出格式", "Export format")}
          value={String(bundle)}
          options={{
            false: t("原生片段", "Native JSON"),
            true: t("配置包（含模板）", "Bundle with templates"),
          }}
          onChange={(key) => {
            setBundle(key === "true")
            show("")
          }}
        />
        <Button
          disabled={busy || (!bundle && !ids.length)}
          onClick={() =>
            run(async () => {
              copy(false)
              show((await call({ kind: "export", version, bundle, ids })).text!)
            })
          }
        >
          {t("预览导出", "Preview export")}
        </Button>
        {out && (
          <>
            <textarea aria-label={t("导出内容", "Export contents")} readOnly value={out} rows={8} />
            <div className="row">
              <Button
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(out)
                    copy(true)
                  })
                }
              >
                {copied ? t("已复制", "Copied") : t("复制", "Copy")}
              </Button>
              <Button
                onClick={() => {
                  const a = document.createElement("a")
                  a.download = bundle ? "studio.json" : "providers.json"
                  a.href = URL.createObjectURL(new Blob([out], { type: "application/json" }))
                  a.click()
                  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
                }}
              >
                {t("下载文件", "Download")}
              </Button>
            </div>
          </>
        )}
        <h3>{t("导入 JSON / JSONC", "Import JSON / JSONC")}</h3>
        <small>
          {t(
            "仅使用脱敏片段。导入后使用手动管理，需重新认证。重名资料跳过。",
            "Use sanitized snippets. Imported providers use manual mode and require new authentication. Existing names are skipped.",
          )}
        </small>
        <input
          type="file"
          aria-label={t("选择 JSON 或 JSONC 文件", "Select JSON or JSONC file")}
          name="import-file"
          accept=".json,.jsonc"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file)
              run(async () => {
                if (file.size > 1500000) throw Error(t("文件过大", "File too large"))
                reset(await file.text())
              })
          }}
        />
        <textarea
          rows={5}
          spellCheck={false}
          name="import-content"
          autoComplete="off"
          disabled={busy}
          aria-label={t("导入内容", "Import contents")}
          value={text}
          onChange={(e) => reset(e.target.value)}
        />
        <Button
          disabled={!text || busy}
          onClick={() =>
            run(async () => {
              const r = await call({ kind: "import", version, text })
              load(r)
              map(Object.fromEntries(Object.keys(r.providers!).map((k) => [k, taken.has(k) ? "" : k])))
            })
          }
        >
          {t("检查导入", "Check import")}
        </Button>
        {loaded && (
          <>
            {Object.entries(loaded.providers!).map(([k, p]) => (
              <label key={k} className="field">
                <code>
                  {k} · {p.url}
                </code>{" "}
                · {Object.keys(p.models).length} {t("个模型", "models")}
                {taken.has(k) && (
                  <small>
                    {t("ID 已占用，默认跳过。现有地址：", "ID taken, skipped by default. Existing URL: ")}
                    {snapshot.providers[k]?.url ?? t("其他配置来源", "another source")}
                  </small>
                )}
                <input
                  aria-label={k + " ID"}
                  placeholder={t(
                    "留空跳过，填写新 ID 可独立导入",
                    "Blank skips this provider. Enter a new ID to import.",
                  )}
                  value={mapping[k]}
                  onChange={(e) => map({ ...mapping, [k]: e.target.value })}
                />
              </label>
            ))}
            {loaded.library && (
              <label>
                <input type="checkbox" checked={include} onChange={(e) => toggle(e.target.checked)} />
                {t("合并模板", "Merge templates")}
              </label>
            )}
          </>
        )}
      </div>
      {loaded && (
        <div className="applybar">
          <Button
            disabled={busy || (!include && !Object.values(mapping).some(Boolean))}
            variant="primary"
            onClick={() => run(add)}
          >
            {t("导入并保存", "Import and save")}
          </Button>
        </div>
      )}
    </div>
  )
}
function ShortcutSettings({ snapshot, busy, call, run, update }: Shared & { update: (s: Snapshot) => void }) {
  const t = useText(),
    before = snapshot.shortcuts
  const [draft, setDraft] = useState<Shortcuts>(() => ({
    tui: shortcutLabel(before.tui),
    web: shortcutLabel(before.web),
  }))
  const tui = normalizeShortcut(draft.tui),
    web = normalizeShortcut(draft.web)
  const error =
    tui === undefined || web === undefined
      ? shortcutInputError(tui === undefined ? draft.tui : draft.web, t)
      : tui && tui === web
        ? t("两个快捷键不能相同。", "Choose different shortcuts.")
        : shortcutConflict(tui, web)
          ? t("单段快捷键不能与双段的第一段相同。", "A single shortcut cannot also start a sequence.")
          : ""
  const changed = tui !== before.tui || web !== before.web
  return (
    <>
      <h2>{t("全局快捷键", "Global shortcuts")}</h2>
      <small>
        {t(
          "单键仅限 F1–F12，字母和数字请搭配 Ctrl 或 Alt。双段用空格分隔，如 Ctrl+L ;。留空解除绑定。",
          "Only F1–F12 work alone. Use Ctrl or Alt with letters and numbers. Separate two strokes with a space, e.g. Ctrl+L ;. Leave blank to unbind.",
        )}
      </small>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!changed || error || tui === undefined || web === undefined) return
          run(async () => {
            const result = await call({ kind: "shortcuts", change: { before, value: { tui, web } } })
            update({ ...snapshot, shortcuts: result.shortcuts! })
            setDraft({ tui: shortcutLabel(tui), web: shortcutLabel(web) })
          })
        }}
      >
        <div className="form-pair">
          {(["tui", "web"] as const).map((target) => (
            <label key={target}>
              {target === "tui" ? t("打开 TUI", "Open TUI") : t("打开 Web", "Open Web")}
              <Input
                name={`shortcut-${target}`}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                placeholder={t("未设置", "Unassigned")}
                value={draft[target]}
                maxLength={48}
                onChange={(e) => setDraft({ ...draft, [target]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.metaKey || e.nativeEvent.isComposing || e.key === " ") return
                  if (e.ctrlKey && !e.shiftKey && !e.altKey && /^[acvxzy]$/i.test(e.key)) return
                  const stroke = [
                    e.ctrlKey && "Ctrl",
                    e.altKey && "Alt",
                    e.shiftKey && "Shift",
                    e.key.toUpperCase(),
                  ]
                    .filter(Boolean)
                    .join("+")
                  const field = e.currentTarget
                  const value = captureShortcut(
                    field.selectionStart === field.value.length ? field.value : "",
                    stroke,
                  )
                  if (value === undefined) return
                  e.preventDefault()
                  if (e.repeat) return
                  setDraft({ ...draft, [target]: value })
                }}
              />
            </label>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy || !changed || !!error}>
          {t("保存快捷键", "Save shortcuts")}
        </Button>
      </form>
    </>
  )
}
export function Settings({
  snapshot,
  busy,
  call,
  run,
  update,
  prefer,
  transfer,
}: Shared & {
  update: (s: Snapshot) => void
  prefer: (s: Preferences) => void
  transfer: () => void
}) {
  const t = useText(),
    [name, setName] = useState(""),
    [url, setURL] = useState(""),
    [msg, note] = useState("")
  const { version, preferences: p, sources } = snapshot
  function save(items: Sources) {
    run(async () => {
      await call({ kind: "sources", version, sources: items })
      update({ ...snapshot, sources: items })
      setName("")
      setURL("")
      note("")
    })
  }
  return (
    <div className="studio">
      <h2>{t("界面偏好", "Appearance")}</h2>
      <div className="form-pair">
        <label>
          {t("语言", "Language")}
          <Select
            name="language"
            label={t("语言", "Language")}
            disabled={busy}
            value={p.language}
            options={{ zh: "简体中文", en: "English" }}
            onChange={(language) => prefer({ ...p, language: language as Preferences["language"] })}
          />
        </label>
        <label>
          {t("主题", "Theme")}
          <Select
            name="theme"
            label={t("主题", "Theme")}
            disabled={busy}
            value={p.theme}
            options={{ system: t("跟随系统", "System"), light: t("浅色", "Light"), dark: t("深色", "Dark") }}
            onChange={(theme) => prefer({ ...p, theme: theme as Preferences["theme"] })}
          />
        </label>
      </div>
      <ShortcutSettings snapshot={snapshot} busy={busy} call={call} run={run} update={update} />
      <h2>{t("本机配置", "Local configuration")}</h2>
      <dl className="config-info">
        <dt>{t("当前项目", "Project")}</dt>
        <dd translate="no">{snapshot.project}</dd>
        <dt>{t("配置文件", "File")}</dt>
        <dd translate="no">{snapshot.file}</dd>
        <dt>{t("插件版本", "Version")}</dt>
        <dd translate="no">Provider Studio · {studioVersion}</dd>
      </dl>
      <Button disabled={busy} onClick={transfer}>
        {t("导入与导出", "Import and export")}
      </Button>
      <h2>{t("额外参考目录", "Additional catalogs")}</h2>
      <small>
        {t(
          "填写公开的 OpenAI 格式清单地址。仅在点击刷新时匿名读取，不发送供应商凭据。",
          "Use a public OpenAI-style listing URL. Refresh fetches it anonymously, without provider credentials.",
        )}
      </small>
      {sources.map((s) => (
        <div className="proposal" key={s.name}>
          <strong>{s.name}</strong>
          <small className="identifier">{s.url}</small>
          <small>
            {snapshot.refreshed[s.name]
              ? new Date(snapshot.refreshed[s.name]).toLocaleString()
              : t("未读取", "Not loaded")}
          </small>
          <div className="row">
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={s.enabled}
                onChange={() => save(sources.map((i) => (i === s ? { ...s, enabled: !s.enabled } : i)))}
              />
              {t("启用", "Enabled")}
            </label>
            <Button
              disabled={!s.enabled || busy}
              onClick={() =>
                run(async () => {
                  const result = await call({ kind: "refreshSource", version, name: s.name })
                  update({ ...snapshot, refreshed: { ...snapshot.refreshed, [s.name]: result.refreshed! } })
                  note(result.message!)
                })
              }
            >
              {t("刷新", "Refresh")}
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (confirm(t(`移除参考目录“${s.name}”？`, `Remove catalog “${s.name}”?`)))
                  save(sources.filter((i) => i !== s))
              }}
            >
              {t("移除", "Remove")}
            </Button>
          </div>
        </div>
      ))}
      {msg && <p role="status">{t(msg, english(msg))}</p>}
      <div className="form-pair catalog-inputs">
        <label>
          {t("目录 ID", "Catalog ID")}
          <Input
            name="catalog-id"
            autoComplete="off"
            spellCheck={false}
            placeholder="openai-compatible…"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t("清单地址", "Listing URL")}
          <Input
            type="url"
            name="catalog-url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://example.com/v1/models"
            value={url}
            onChange={(e) => setURL(e.target.value)}
          />
        </label>
      </div>
      <Button
        disabled={busy || !name || !url}
        onClick={() => save([...sources, { name, url, enabled: true }])}
      >
        {t("添加目录", "Add catalog")}
      </Button>
    </div>
  )
}
export function References({
  snapshot,
  busy,
  update,
}: {
  snapshot: Snapshot
  busy: boolean
  update: (v: Record<string, Selection>) => void
}) {
  const t = useText(),
    [target, set] = useState(""),
    [variant, choose] = useState(""),
    [checked, check] = useState<string[]>([])
  const options = Object.entries(snapshot.providers).flatMap(([providerID, p]) =>
    Object.entries(p.models)
      .filter(([, m]) => !m.disabled)
      .map(([model, m]) => ({ providerID, model, m, key: providerID + "/" + model })),
  )
  const dest = options.find((x) => x.key === target)
  return (
    <div className="studio">
      <p>
        {t(
          "扫描已读取的全局和项目配置。其他范围只读，旧会话不变。",
          "Scans the loaded global and project files. The other scope is read-only. Existing sessions stay unchanged.",
        )}
      </p>
      {snapshot.usages.map((u) => (
        <label key={u.key} className="field">
          <span>
            <input
              type="checkbox"
              checked={checked.includes(u.key)}
              disabled={u.readonly}
              onChange={(e) =>
                check(e.target.checked ? [...checked, u.key] : checked.filter((k) => k !== u.key))
              }
            />
            {u.location} · {u.from} {u.readonly ? t("只读", "Read-only") : ""}
          </span>
        </label>
      ))}
      <Select
        name="replacement-model"
        label={t("替代模型", "Replacement model")}
        value={target}
        emptyLabel={t("选择替代模型", "Select a replacement")}
        options={options.map((x) => x.key)}
        onChange={(key) => {
          set(key)
          choose("")
        }}
      />
      <Select
        name="replacement-variant"
        label={t("替代变体", "Replacement variant")}
        value={variant}
        onChange={choose}
        emptyLabel={t("默认档位", "Default variant")}
        options={[
          ...new Set([...(dest?.m.variants ?? []).map((v) => v.id), ...(snapshot.effective[target] ?? [])]),
        ]}
      />
      <Button
        disabled={busy || !dest || !checked.length}
        onClick={() =>
          update(
            Object.fromEntries(
              checked.map((k) => [
                k,
                { providerID: dest!.providerID, model: dest!.model, variant: variant || undefined },
              ]),
            ),
          )
        }
      >
        {t("替换引用", "Replace references")}
      </Button>
    </div>
  )
}
