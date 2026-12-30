import { get, type Provider, type Probe, type Evidence } from "./shared.ts"
import { randomInt } from "node:crypto"

type Protocol = Provider["protocol"]
const images = [
  [
    "red",
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLep8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3IPanc8OLDQitxAAAAAElFTkSuQmCC",
  ],
  [
    "blue",
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdNvJ8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ2oPcf88OIhvJ6vAAAAAElFTkSuQmCC",
  ],
  [
    "green",
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAb0lEQVR4nO3PAQkAAAyEwO9feoshgnABdLu58QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ3I8QUNyPEFDcjxBQ24Pbjs8OLsrFddAAAAAElFTkSuQmCC",
  ],
]
const tool = {
  name: "studio_check",
  description: "Return an empty object for a test",
  parameters: { type: "object", properties: {} },
}
function payload(protocol: Protocol, model: string, probe: Probe, image: string) {
  const text =
    probe === "image"
      ? "What color is the image? Reply red, green or blue only."
      : probe === "tools"
        ? "Call studio_check now."
        : probe === "reasoning"
          ? "Solve 37*43 and give the number."
          : "Reply OK"
  const stream = probe === "stream",
    tools = probe === "tools",
    reason = probe === "reasoning",
    picture = probe === "image"
  const url = "data:image/png;base64," + image
  const max = reason ? 1200 : 96
  switch (protocol) {
    case "Chat":
      return {
        model,
        stream,
        max_tokens: max,
        messages: [
          {
            role: "user",
            content: picture
              ? [
                  { type: "text", text },
                  { type: "image_url", image_url: { url } },
                ]
              : text,
          },
        ],
        tools: tools ? [{ type: "function", function: tool }] : undefined,
        reasoning_effort: reason ? "low" : undefined,
      }
    case "Responses":
      return {
        model,
        stream,
        max_output_tokens: max,
        input: picture
          ? [
              {
                role: "user",
                content: [
                  { type: "input_text", text },
                  { type: "input_image", image_url: url },
                ],
              },
            ]
          : text,
        tools: tools ? [{ type: "function", ...tool }] : undefined,
        reasoning: reason ? { effort: "low" } : undefined,
      }
    case "Anthropic":
      return {
        model,
        stream,
        max_tokens: max,
        messages: [
          {
            role: "user",
            content: picture
              ? [
                  { type: "image", source: { type: "base64", media_type: "image/png", data: image } },
                  { type: "text", text },
                ]
              : text,
          },
        ],
        tools: tools
          ? [{ name: tool.name, description: tool.description, input_schema: tool.parameters }]
          : undefined,
        thinking: reason ? { type: "enabled", budget_tokens: 1024 } : undefined,
      }
    case "Gemini":
      return {
        contents: [
          {
            role: "user",
            parts: picture ? [{ inlineData: { mimeType: "image/png", data: image } }, { text }] : [{ text }],
          },
        ],
        tools: tools ? [{ functionDeclarations: [tool] }] : undefined,
        generationConfig: {
          maxOutputTokens: max,
          thinkingConfig: reason ? { includeThoughts: true } : undefined,
        },
      }
  }
}
function array(data: unknown, ...path: string[]): unknown[] {
  const x = get(data, path)
  return Array.isArray(x) ? x : []
}
const nonempty = (x: unknown) => typeof x === "string" && !!x.trim()
function inspect(data: unknown, protocol: Protocol) {
  const message = get(data, ["choices", "0", "message"]),
    output = array(data, "output"),
    blocks = array(data, "content"),
    parts = array(data, "candidates", "0", "content", "parts")
  switch (protocol) {
    case "Chat":
      return {
        text: get(message, ["content"]),
        tool: array(message, "tool_calls").some((v) => get(v, ["function", "name"]) === tool.name),
        reason:
          nonempty(get(message, ["reasoning_content"])) ||
          nonempty(get(message, ["reasoning"])) ||
          Number(get(data, ["usage", "completion_tokens_details", "reasoning_tokens"])) > 0,
      }
    case "Responses":
      return {
        text: output
          .flatMap((o) => array(o, "content"))
          .map((v) => get(v, ["text"]))
          .find(nonempty),
        tool: output.some((v) => get(v, ["type"]) === "function_call" && get(v, ["name"]) === tool.name),
        reason:
          output.some((v) => get(v, ["type"]) === "reasoning") ||
          Number(get(data, ["usage", "output_tokens_details", "reasoning_tokens"])) > 0,
      }
    case "Anthropic":
      return {
        text: blocks.map((v) => get(v, ["text"])).find(nonempty),
        tool: blocks.some((v) => get(v, ["type"]) === "tool_use" && get(v, ["name"]) === tool.name),
        reason: blocks.some((v) => get(v, ["type"]) === "thinking" && nonempty(get(v, ["thinking"]))),
      }
    case "Gemini":
      return {
        text: parts
          .filter((v) => !get(v, ["thought"]))
          .map((v) => get(v, ["text"]))
          .find(nonempty),
        tool: parts.some((v) => get(v, ["functionCall", "name"]) === tool.name),
        reason:
          parts.some((v) => get(v, ["thought"]) === true) ||
          Number(get(data, ["usageMetadata", "thoughtsTokenCount"])) > 0,
      }
  }
}
function streamEvidence(text: string, protocol: Protocol) {
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:") || line.includes("[DONE]")) continue
    try {
      const event = JSON.parse(line.slice(5))
      if (protocol === "Chat" && nonempty(get(event, ["choices", "0", "delta", "content"]))) return true
      if (protocol === "Responses" && event.type === "response.output_text.delta" && nonempty(event.delta))
        return true
      if (protocol === "Anthropic" && event.type === "content_block_delta" && nonempty(event.delta?.text))
        return true
      if (protocol === "Gemini" && nonempty(inspect(event, protocol).text)) return true
    } catch {
      continue
    }
  }
  return false
}
export async function probe(
  base: string,
  model: string,
  key: string | undefined,
  protocol: Protocol,
  item: Probe,
  signal?: AbortSignal,
  timeoutMs = 20000,
): Promise<Evidence> {
  const at = Date.now(),
    [color, image] = images[randomInt(images.length)]
  const paths = {
    Chat: "/chat/completions",
    Responses: "/responses",
    Anthropic: "/messages",
    Gemini:
      "/models/" +
      encodeURIComponent(model.replace(/^models\//, "")) +
      (item === "stream" ? ":streamGenerateContent?alt=sse" : ":generateContent"),
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (protocol === "Anthropic") headers["anthropic-version"] = "2023-06-01"
  if (key) {
    if (protocol === "Anthropic") headers["x-api-key"] = key
    else if (protocol === "Gemini") headers["x-goog-api-key"] = key
    else headers.Authorization = "Bearer " + key
  }
  const result = (status: Evidence["status"], detail: string) => ({
    status,
    detail,
    probe: item,
    protocol,
    ms: Date.now() - at,
    at,
  })
  const timeout = AbortSignal.timeout(timeoutMs)
  try {
    const response = await fetch(base.replace(/\/+$/, "") + paths[protocol], {
      method: "POST",
      headers,
      body: JSON.stringify(payload(protocol, model, item, image)),
      redirect: "error",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    })
    if (!response.ok) return result("失败", `HTTP ${response.status} · 请检查权限和协议`)
    if (item === "stream")
      return response.headers.get("content-type")?.includes("text/event-stream") &&
        streamEvidence(await response.text(), protocol)
        ? result("通过", "收到文本增量事件")
        : result("未确认", "未收到有效流式事件")
    const { text, tool, reason } = inspect(await response.json(), protocol)
    const passed = {
      text: nonempty(text),
      tools: tool,
      image: typeof text === "string" && text.trim().toLowerCase().replace(/[.!]$/, "") === color,
      reasoning: reason,
    }[item]
    return passed
      ? result(
          "通过",
          {
            text: "收到文本",
            tools: "收到指定工具调用，未执行",
            image: "正确识别测试色块",
            reasoning: "收到推理事件或用量",
          }[item],
        )
      : result("未确认", "未观测到对应能力的证据")
  } catch {
    return result(
      "未确认",
      signal?.aborted ? "已取消" : timeout.aborted ? "请求超时" : "连接异常或响应格式不匹配",
    )
  }
}
