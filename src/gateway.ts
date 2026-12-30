import { get, modelID, Notice, parameters, type ParametersModel, type Provider } from "./shared.ts"

export function declared(m: unknown): ParametersModel {
  const info = get(m, ["model_info"]) ?? m,
    params = get(m, ["supported_parameters"])
  const fields = {
    context: get(info, ["context_length"]) ?? get(info, ["max_input_tokens"]),
    output: get(info, ["max_output_tokens"]) ?? get(m, ["top_provider", "max_completion_tokens"]),
    tools:
      get(info, ["supports_function_calling"]) ??
      (Array.isArray(params) ? params.includes("tools") : undefined),
    input: get(m, ["architecture", "input_modalities"]),
    outputModes: get(m, ["architecture", "output_modalities"]),
    reasoning:
      get(info, ["supports_reasoning"]) === true || (Array.isArray(params) && params.includes("reasoning"))
        ? { supported: true }
        : undefined,
  }
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([k, v]) => v !== undefined && parameters.shape[k as keyof ParametersModel].safeParse(v).success,
    ),
  )
}

export async function request(
  p: Provider,
  key: string | undefined,
  model?: string,
  path?: string,
  exactList = false,
) {
  const base = p.url.replace(/\/+$/, ""),
    headers: Record<string, string> = { "Content-Type": "application/json" }
  const messages = [{ role: "user", content: "Reply OK" }]
  let url = base + "/models",
    body: unknown
  if (key) headers.Authorization = `Bearer ${key}`
  if (!model) {
    if (p.format === "litellm") url = base.replace(/\/v1$/, "") + "/v1/model/info"
    if (path) url = new URL(path, base).href
    if (exactList) url = p.url
  } else if (p.protocol === "Chat") {
    url = base + "/chat/completions"
    body = { model, messages, max_tokens: 16 }
  } else if (p.protocol === "Responses") {
    url = base + "/responses"
    body = { model, input: "Reply OK", max_output_tokens: 16 }
  } else if (p.protocol === "Anthropic") {
    url = base + "/messages"
    delete headers.Authorization
    if (key) headers["x-api-key"] = key
    headers["anthropic-version"] = "2023-06-01"
    body = { model, messages, max_tokens: 16 }
  } else {
    url = base + "/models/" + encodeURIComponent(model.replace(/^models\//, "")) + ":generateContent"
    delete headers.Authorization
    if (key) headers["x-goog-api-key"] = key
    body = {
      contents: [{ role: "user", parts: [{ text: "Reply OK" }] }],
      generationConfig: { maxOutputTokens: 16 },
    }
  }
  if (new URL(url).origin !== new URL(base).origin) throw new Notice("模型列表地址必须同源。")
  const response = await fetch(url, {
    method: model ? "POST" : "GET",
    body: JSON.stringify(body),
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw new Notice("连接失败、发生重定向或请求超时，请检查地址。")
  })
  if (!response.ok)
    throw new Notice(
      [401, 403].includes(response.status)
        ? `认证或权限不足 (${response.status})`
        : `上游返回 HTTP ${response.status}`,
    )
  const data = (await response.json().catch(() => null)) as {
    data?: { id?: string; model_name?: string }[]
    choices?: { message?: { content?: string } }[]
    output?: { content?: { text?: string }[] }[]
    content?: { text?: string }[]
    candidates?: { content?: { parts?: { text?: string }[] } }[]
    has_more?: boolean
    next_page_token?: string
    next?: unknown
    nextPageToken?: unknown
    hasMore?: boolean
    total?: number
  } | null
  if (!model) {
    if (
      !Array.isArray(data?.data) ||
      data.has_more ||
      data.hasMore ||
      data.next_page_token ||
      data.nextPageToken ||
      data.next ||
      get(data, ["links", "next"]) ||
      get(data, ["pagination", "next"]) ||
      (data.total !== undefined && data.total !== data.data.length) ||
      response.status === 206 ||
      /rel="?next/i.test(response.headers.get("link") ?? "")
    )
      throw new Notice("列表格式不支持或分页不完整，可手动添加模型。")
    const ids = data.data.map((m) => (p.format === "litellm" ? m?.model_name : m?.id))
    if (new Set(ids).size !== ids.length) throw new Notice("列表包含重复 ID，无法确定完整清单。")
    if (!ids.every((s) => modelID.safeParse(s).success)) throw new Notice("远端模型 ID 无效。")
    const declarations = Object.fromEntries(data.data.map((m, i) => [ids[i]!, declared(m)]))
    return { models: [...new Set(ids as string[])].sort(), declarations }
  }
  const text = {
    Chat: data?.choices?.[0]?.message?.content,
    Responses: data?.output?.flatMap((m) => m.content ?? []).find((c) => c.text)?.text,
    Anthropic: data?.content?.find((c) => c.text)?.text,
    Gemini: data?.candidates?.[0]?.content?.parts?.[0]?.text,
  }[p.protocol]
  if (typeof text !== "string" || !text.trim()) throw new Notice("未收到预期的文本响应，请核对协议。")
  return { message: `${p.protocol} · 文本调用成功` }
}
