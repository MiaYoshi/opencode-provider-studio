import { createServer } from "node:http"
import { inflateSync } from "node:zlib"
export async function fixture(options: { slowTools?: boolean } = {}) {
  const requests: { path: string; model?: string; temperature?: number; effort?: string }[] = []
  const server = createServer(async (req, res) => {
    const path = req.url!
    let body = ""
    for await (const chunk of req) body += chunk
    const input = body ? JSON.parse(body) : {}
    requests.push({
      path,
      model: input.model,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.reasoning_effort ? { effort: input.reasoning_effort } : {}),
    })
    res.setHeader("Content-Type", "application/json")
    const text = { type: "text", text: "OK" }
    if (path.startsWith("/empty/")) {
      res.end("{}")
      return
    }
    if (path.startsWith("/slow/")) {
      req.socket.setTimeout(2000, () => req.socket.destroy())
      return
    }
    if ((input.stream && path.endsWith("/messages")) || path.endsWith(":streamGenerateContent?alt=sse")) {
      res.setHeader("Content-Type", "text/event-stream")
      const event = input.stream
        ? { type: "content_block_delta", delta: { type: "text_delta", text: "OK" } }
        : { candidates: [{ content: { parts: [{ text: "OK" }] } }] }
      res.end("data: " + JSON.stringify(event) + "\n\n")
      return
    }
    const tools = input.tools?.[0],
      reason =
        input.reasoning || input.thinking || input.reasoning_effort || input.generationConfig?.thinkingConfig
    const image = body.match(/iVBOR[\w+/=]+/)?.[0]
    if (tools && options.slowTools) {
      req.socket.setTimeout(25000, () => req.socket.destroy())
      return
    }
    if (!input.stream && (tools || reason || image)) {
      const name = tools?.function?.name ?? tools?.functionDeclarations?.[0]?.name ?? tools?.name
      if (image) {
        const buf = Buffer.from(image, "base64")
        const rgb = inflateSync(buf.subarray(41, 41 + buf.readUInt32BE(33))).subarray(1, 4)
        text.text = ["red", "green", "blue"][rgb.indexOf(255)]
      }
      if (path.endsWith("/messages"))
        res.end(
          JSON.stringify({
            content: [
              tools ? { type: "tool_use", name } : reason ? { type: "thinking", thinking: "fixture" } : text,
            ],
          }),
        )
      else if (path.endsWith("/responses"))
        res.end(
          JSON.stringify({
            output: [
              tools ? { type: "function_call", name } : reason ? { type: "reasoning" } : { content: [text] },
            ],
          }),
        )
      else if (path.endsWith(":generateContent"))
        res.end(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    tools ? { functionCall: { name } } : reason ? { thought: true, text: "fixture" } : text,
                  ],
                },
              },
            ],
          }),
        )
      else
        res.end(
          JSON.stringify({
            choices: [
              {
                message: tools
                  ? { tool_calls: [{ function: { name } }] }
                  : reason
                    ? { reasoning_content: "fixture" }
                    : { content: text.text },
              },
            ],
          }),
        )
      return
    }
    if (path.endsWith("/chat/completions") && body && JSON.parse(body).stream) {
      res.setHeader("Content-Type", "text/event-stream")
      for (const part of [
        { delta: { role: "assistant", content: "OK" }, finish_reason: null },
        { delta: {}, finish_reason: "stop" },
      ])
        res.write(
          "data: " +
            JSON.stringify({
              id: "fixture",
              object: "chat.completion.chunk",
              model: "test-model",
              created: 1,
              choices: [{ index: 0, ...part }],
            }) +
            "\n\n",
        )
      res.end("data: [DONE]\n\n")
      return
    }
    const data = Array.from({ length: 300 }, (_, i) => ({
      id: `studio-model-${i}`,
      context_length: 131072,
      supported_parameters: ["tools"],
    }))
    const response = {
      id: "resp_fixture",
      object: "response",
      model: "coder",
      created_at: 1,
      status: "completed",
      output: [
        {
          type: "message",
          id: "msg_fixture",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: "OK", annotations: [] }],
        },
      ],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }
    if (path.endsWith("/responses") && input.stream) {
      res.setHeader("Content-Type", "text/event-stream")
      for (const event of [
        { type: "response.created", response: { ...response, output: [], status: "in_progress" } },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...response.output[0], content: [], status: "in_progress" },
        },
        {
          type: "response.output_text.delta",
          item_id: "msg_fixture",
          output_index: 0,
          content_index: 0,
          delta: "OK",
        },
        { type: "response.output_item.done", output_index: 0, item: response.output[0] },
        { type: "response.completed", response },
      ])
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      res.end()
      return
    }
    res.end(
      JSON.stringify(
        path.endsWith("/models")
          ? { data }
          : path.endsWith("/responses")
            ? response
            : path.endsWith("/messages")
              ? { content: [text] }
              : path.endsWith(":generateContent")
                ? { candidates: [{ content: { parts: [text] } }] }
                : {
                    id: "fixture",
                    object: "chat.completion",
                    created: 1,
                    model: "test-model",
                    choices: [
                      { index: 0, finish_reason: "stop", message: { role: "assistant", content: "OK" } },
                    ],
                    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
                  },
      ),
    )
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw Error()
  return { url: `http://127.0.0.1:${address.port}/v1`, requests, close: () => server.close() }
}
