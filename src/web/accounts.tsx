import { useState, type FormEvent } from "react"
import { Plus, RefreshCw } from "lucide-react"
import type { Account, AccountChange, AccountList, Call } from "../shared.ts"
import { Button } from "./button.tsx"
import { Input } from "./ui.tsx"
import { useText } from "./language.ts"

type Mode = { type: "list" | "add" } | { type: "edit" | "remove"; account: Account }
export function Accounts({
  pid,
  url,
  version,
  accounts,
  busy,
  call,
  run,
  refresh,
  clearError,
}: {
  pid: string
  url: string
  version: string
  accounts: AccountList
  busy: boolean
  call: Call
  run: (fn: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
  clearError: () => void
}) {
  const t = useText()
  const [mode, setMode] = useState<Mode>({ type: accounts.items.length ? "list" : "add" })
  const [message, notify] = useState("")
  const [changingKey, replace] = useState(false)
  const [query, search] = useState("")
  const { items, revision } = accounts
  const current = "account" in mode ? mode.account : undefined
  const rows = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()))
  const name = (item: Account) =>
    items.some((other) => other.id !== item.id && other.label === item.label)
      ? `${item.label} · …${item.id.slice(-6)}`
      : item.label
  function show(next: Mode) {
    clearError()
    notify("")
    replace(false)
    search("")
    setMode(next)
  }
  function save(action: Parameters<Call>[0], message: string, key?: string) {
    notify("")
    void run(async () => {
      await call(action, key)
      show({ type: "list" })
      notify(message)
      await refresh()
    })
  }
  function update(account: Account, change: AccountChange, message: string, key?: string) {
    save({ kind: "account", id: pid, version, revision, accountID: account.id, change }, message, key)
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const form = e.currentTarget
    const label = (form.elements.namedItem("label") as HTMLInputElement).value.trim()
    const input = form.elements.namedItem("key") as HTMLInputElement | null
    const key = input?.value.trim()
    if (input) input.value = ""
    if (mode.type === "add")
      save(
        { kind: "connect", id: pid, version, label },
        t("已添加账号并设为当前账号。", "Account added and activated."),
        key,
      )
    if (mode.type === "edit") {
      if (changingKey)
        update(
          mode.account,
          { type: "replace", label, confirmed: true },
          t("已更换密钥，建议重新测试模型。", "Key replaced. Retest your models."),
          key,
        )
      else update(mode.account, { type: "rename", label }, t("账号名称已更新。", "Account renamed."))
    }
  }
  return (
    <div className="drawer-layout accounts">
      <div className="drawer-scroll" key={mode.type}>
        <div className="account-heading">
          <div>
            <strong translate="no">{pid}</strong>
            <small>{url}</small>
          </div>
          <Button
            variant="ghost"
            size="icon"
            disabled={busy}
            aria-label={t("刷新账号", "Refresh accounts")}
            onClick={() => {
              show({ type: "list" })
              void run(refresh)
            }}
          >
            <RefreshCw className={busy ? "motion-safe:animate-spin" : ""} />
          </Button>
        </div>
        {message && <div role="status">{message}</div>}
        {mode.type === "list" && (
          <>
            <h3>
              {t("已连接账号", "Connected accounts")} · {items.length}
            </h3>
            {items.length > 1 && (
              <Input
                type="search"
                name="account-search"
                aria-label={t("搜索账号", "Search accounts")}
                placeholder={t("搜索账号…", "Search accounts…")}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            )}
            {!rows.length && (
              <p>
                {items.length
                  ? t("没有匹配的账号。", "No matching accounts.")
                  : t("暂无已保存的账号。", "No saved accounts.")}
              </p>
            )}
            <ul>
              {rows.map((item) => (
                <li key={item.id} className="account-row">
                  <div>
                    <strong>{name(item)}</strong>
                    <small>
                      {item.active && <span>{t("当前使用", "Active")} · </span>}
                      {item.method === "key"
                        ? "API Key"
                        : item.method === "oauth"
                          ? "OAuth"
                          : t("外部账号", "External")}
                    </small>
                  </div>
                  {item.method === "key" && !item.shared ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {!item.active && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() =>
                            update(
                              item,
                              { type: "activate" },
                              t("已切换当前账号。", "Active account changed."),
                            )
                          }
                        >
                          {t("切换", "Use")}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => show({ type: "edit", account: item })}
                      >
                        {t("修改", "Edit")}
                      </Button>
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => show({ type: "remove", account: item })}
                      >
                        {t("删除", "Delete")}
                      </Button>
                    </div>
                  ) : (
                    <small>{t("请在 OpenCode 中管理", "Manage in OpenCode")}</small>
                  )}
                </li>
              ))}
            </ul>
            <p className="account-note">
              {t(
                "账号由 OpenCode 管理，变更会立即影响使用该供应商的所有项目。",
                "OpenCode manages these accounts. Changes immediately affect all projects using this provider.",
              )}
            </p>
          </>
        )}
        {mode.type === "remove" && (
          <>
            <h3>
              {t("删除账号", "Delete account")}「{name(mode.account)}」?
            </h3>
            <p>
              {t(
                "将从 OpenCode 移除此账号，所有项目都会受到影响。供应商和模型配置会保留，存档无法恢复密钥。",
                "This removes the account from OpenCode across all projects. Provider and model settings stay in place. Backups cannot restore the key.",
              )}
            </p>
            {mode.account.active && (
              <p className="hint">
                {t(
                  "此账号正在使用。删除后可能切换到其他账号，或导致模型暂时无法调用。",
                  "This account is active. OpenCode may switch to another account or model requests may fail.",
                )}
              </p>
            )}
          </>
        )}
        {(mode.type === "add" || mode.type === "edit") && (
          <form id="account-form" onSubmit={submit} autoComplete="off">
            <h3>
              {current ? `${t("修改账号", "Edit account")} · ${name(current)}` : t("添加账号", "Add account")}
            </h3>
            <fieldset disabled={busy}>
              <label className="field">
                {t("账号名称", "Account name")}
                <Input
                  name="label"
                  defaultValue={current?.label}
                  maxLength={200}
                  required={!!current}
                  placeholder={
                    current ? undefined : t("留空由 OpenCode 自动命名", "Leave blank for an automatic name")
                  }
                />
              </label>
              {current && (
                <label className="flex items-center gap-2 mb-4">
                  <input type="checkbox" checked={changingKey} onChange={(e) => replace(e.target.checked)} />
                  {t("更换 API Key", "Replace API key")}
                </label>
              )}
              {(!current || changingKey) && (
                <label className="field">
                  {current ? t("新 API Key", "New API key") : "API Key"}
                  <Input type="password" name="key" autoComplete="new-password" required spellCheck={false} />
                </label>
              )}
            </fieldset>
            <p className="account-note">
              {changingKey
                ? t(
                    "将先保存新凭据，再移除旧凭据。不会验证新密钥是否可用，所有项目立即生效，旧密钥无法从存档恢复。",
                    "The new credential is saved before removing the old one. The new key is not tested. This affects all projects and backups cannot restore the old key.",
                  )
                : current
                  ? t(
                      "仅修改账号名称不会更换密钥。所有项目立即生效。",
                      "Renaming keeps the existing key and applies to all projects.",
                    )
                  : t(
                      "新账号会成为所有项目的当前账号。密钥由 OpenCode 保存。",
                      "OpenCode saves this key and activates the new account for all projects.",
                    )}
            </p>
          </form>
        )}
      </div>
      <div className="actions">
        {mode.type === "list" ? (
          <Button variant="primary" disabled={busy} onClick={() => show({ type: "add" })}>
            <Plus data-icon="inline-start" />
            {t("添加账号", "Add account")}
          </Button>
        ) : (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => show({ type: "list" })}>
              {t("取消", "Cancel")}
            </Button>
            {mode.type === "remove" ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  update(
                    mode.account,
                    { type: "remove", confirmed: true },
                    t("已删除账号。", "Account deleted."),
                  )
                }
              >
                {t("确认删除", "Confirm deletion")}
              </Button>
            ) : (
              <Button type="submit" form="account-form" disabled={busy} variant="primary">
                {current
                  ? changingKey
                    ? t("确认更换密钥", "Replace key")
                    : t("保存修改", "Save changes")
                  : t("确认连接", "Connect")}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  )
}
