import { OpenCode, type OpenCodeClient } from "@opencode/client"
import { Service } from "@opencode/client/service"
import { Notice, type Account } from "./shared.ts"

// Plugin context exposes only activate. Use the local SDK for label changes and removal,
// and refuse to operate on a different OpenCode instance (e.g. a standalone server).
export async function localCredentials() {
  const endpoint = await Service.discover()
  if (endpoint && ["127.0.0.1", "localhost", "[::1]"].includes(new URL(endpoint.url).hostname)) {
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    if ((await client.server.info()).pid === process.pid) return client.credential
  }
  throw new Notice("无法确认本机 OpenCode 服务，请从本机 OpenCode 重新打开面板。")
}

type Credentials = Pick<OpenCodeClient["credential"], "create" | "remove">

// The public update API only accepts a label. Create first, retaining the active
// selection, and retire the old ID only after verifying both connections.
export async function replaceKey(
  credentials: Credentials,
  integrationID: string,
  previous: Account,
  label: string,
  key: string,
  list: () => Promise<Account[]>,
) {
  const { id } = await credentials.create({
    integrationID,
    label,
    activate: previous.active,
    value: { type: "key", key },
  })
  try {
    const rows = await list()
    const next = rows.find((c) => c.id === id)
    const old = rows.find((c) => c.id === previous.id)
    if (
      id === previous.id ||
      !next ||
      next.method !== "key" ||
      next.shared ||
      next.label !== label ||
      next.active !== previous.active ||
      !old ||
      old.method !== "key" ||
      old.shared ||
      old.label !== previous.label ||
      old.active
    )
      throw new Error()
    await credentials.remove({ credentialID: previous.id })
  } catch {
    throw new Notice("新账号已创建，旧账号的移除状态未确认。请刷新并核对账号列表，勿重复提交。")
  }
}
