import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { serve } from "@hono/node-server"
import { randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Call } from "./shared.ts"

export async function listen(call: Call, dir: string) {
  const app = new Hono(),
    tokens = new Map<string, number>(),
    tickets = new Map<string, number>()
  let origin = ""
  const issue = (store: Map<string, number>, ttl: number) => {
    const value = randomBytes(32).toString("hex")
    store.set(value, Date.now() + ttl)
    return value
  }
  app.use("*", async (c, next) => {
    if ("http://" + c.req.header("host") !== origin) return c.body(null, 403)
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    await next()
  })
  app.use("/api/*", bodyLimit({ maxSize: 2 * 1024 * 1024 }))
  app.post("/api/:operation", async (c) => {
    const op = c.req.param("operation"),
      token = c.req.header("authorization")?.replace(/^Bearer /, "") ?? ""
    if (c.req.header("origin") !== origin || c.req.header("content-type") !== "application/json")
      return c.body(null, 403)
    if (op === "session" && (tickets.get(token) ?? 0) > Date.now()) {
      tickets.delete(token)
      return c.json({ token: issue(tokens, 3600000) })
    }
    if (op !== "manage" || (tokens.get(token) ?? 0) <= Date.now()) return c.body(null, 401)
    const { input, key } = await c.req.json()
    if (input?.kind === "web") return c.body(null, 403)
    return c.json(await call(input, key, c.req.raw.signal))
  })
  app.get("/favicon.ico", (c) => c.body(null, 204))
  app.get("*", async (c) => {
    const path = c.req.path === "/" ? "index.html" : c.req.path.slice(1)
    if (!/^(index\.html|OFL\.txt|assets\/[\w.-]+\.(css|js|woff2))$/.test(path)) return c.notFound()
    if (path.endsWith(".woff2"))
      return c.body(new Uint8Array(await readFile(join(dir, path))), 200, { "Content-Type": "font/woff2" })
    const mime = path.endsWith(".js")
      ? "text/javascript"
      : path.endsWith(".css")
        ? "text/css"
        : path.endsWith(".txt")
          ? "text/plain"
          : "text/html"
    return c.body(new Uint8Array(await readFile(join(dir, path))), 200, {
      "Content-Type": mime + "; charset=utf-8",
    })
  })
  app.onError((_, c) => c.json({ error: "请求失败" }, 400))
  const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 })
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve)
    server.once("error", reject)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw Error("listen")
  origin = `http://127.0.0.1:${address.port}`
  return {
    url() {
      for (const map of [tokens, tickets]) for (const [k, exp] of map) if (exp < Date.now()) map.delete(k)
      return origin + "/#" + issue(tickets, 60000)
    },
    close() {
      tokens.clear()
      tickets.clear()
      server.close()
    },
  }
}
