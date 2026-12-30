#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"
import { Service } from "@opencode/client/service"
import { OpenCode } from "@opencode/client"
import open from "open"
import { decode, patch, read, roots, save, target } from "./config.ts"
import { studio } from "./rpc.ts"
import { name, Notice, type Reply } from "./shared.ts"

async function run() {
  const [command, ...args] = process.argv.slice(2)
  if (command && !["install", "remove", "doctor"].includes(command))
    throw new Notice("用法：opencode-provider-studio [install [--local] | remove | doctor]")
  const directory = process.cwd(),
    paths = roots(directory),
    file = target(paths.global, "global")
  const local = fileURLToPath(new URL("../", import.meta.url))
    .replace(/\\/g, "/")
    .replace(/\/$/, "")
  const original = read(file),
    config = decode(original),
    plugins = config.plugins ?? []
  if (!Array.isArray(plugins)) throw new Notice("plugins 配置无效。")
  const ref = (p: unknown) => String(p && typeof p === "object" && "package" in p ? p.package : p)
  const index = plugins.findIndex((p) => {
    const s = ref(p)
    return s === name || s.startsWith(name + "@") || s === local
  })
  const disabled = plugins.some((p) => {
    const s = ref(p)
    return (
      s.startsWith("-") &&
      [name, local].some((v) =>
        new RegExp(
          "^" +
            s
              .slice(1)
              .split("*")
              .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
              .join(".*") +
            "$",
        ).test(v),
      )
    )
  })
  if (command === "install" && disabled) throw new Notice("配置已显式禁用插件，请先检查 plugins。")
  let version = ""
  try {
    version = (
      process.platform === "win32"
        ? execFileSync("cmd.exe", ["/d", "/c", "opencode --version"], { encoding: "utf8", timeout: 10000 })
        : execFileSync("opencode", ["--version"], { encoding: "utf8", timeout: 10000 })
    ).trim()
  } catch {}
  console.log(version || "未找到 OpenCode", file, disabled ? "已显式禁用" : index < 0 ? "未注册" : "已注册")
  if (command === "install" && !/\b[v]?2\./.test(version))
    throw new Notice("请先安装 OpenCode V2（验证基线 2.7.0）。")
  if (command === "install" || command === "remove") {
    const add = command === "install",
      entry = args.includes("--local") || !local.includes("/node_modules/") ? local : name
    if (add === index < 0) {
      const updated = patch(
        original,
        plugins.length ? ["plugins", add ? plugins.length : index] : ["plugins"],
        add ? (plugins.length ? entry : [entry]) : undefined,
      )
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      const confirm = await rl
        .question(`${add ? "+ " + entry : "- " + ref(plugins[index])} · 仅修改 plugins，确认？[y/N] `)
        .finally(() => rl.close())
      if (!/^y(es)?$/i.test(confirm.trim())) return
      save(file, original, updated)
      console.log(add ? "已写入注册。" : "已移除注册，保留供应商、模型、账号与存档。")
    } else console.log("无需修改。")
    if (!add) return
  }
  if (command === "doctor" && disabled) throw new Notice("配置已显式禁用插件，请先检查 plugins。")
  const endpoint = await Service.discover()
  if (!endpoint) {
    const message = "本机服务未启动，无法验证激活状态。启动 OpenCode 后运行 doctor。"
    if (command === "install") {
      console.log(message)
      return
    }
    throw new Notice(message)
  }
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
  const location = { directory }
  for (let i = 0; i < 20; i++) {
    const list = await client.plugin.list({ location })
    const plugin = list.data.find((p) => p.id === name)
    if (!plugin && command !== "install" && index < 0 && i === 19)
      throw new Notice("未找到插件。请从插件目录运行 node dist/cli.js install --local。")
    if (plugin?.state.status === "failed") throw new Notice("插件加载失败，请检查插件版本和路径。")
    if (plugin?.state.status === "active") {
      if (command) {
        console.log("插件已激活。")
        return
      }
      const result = (await client
        .rpc(studio)
        .manage({ payload: JSON.stringify({ kind: "web" }) }, { location })) as { payload: string }
      const reply: Reply = JSON.parse(result.payload)
      if (!reply.url) throw new Notice(reply.error ?? "打开失败。")
      await open(reply.url).catch(() => console.log("请在本机打开一次性地址：", reply.url))
      return
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Notice("未检测到激活的插件，请检查注册或在 OpenCode 中运行 /reload。")
}
run().catch((e) => {
  console.error(e instanceof Notice ? e.message : "无法完成操作，请检查本机服务、文件权限和配置。")
  process.exitCode = 1
})
