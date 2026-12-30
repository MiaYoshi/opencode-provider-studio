import { writeFile } from "node:fs/promises"
import { modelID, parameters } from "../src/shared.ts"
import { labEfforts } from "./lab-efforts.ts"

// Refresh the bundled index explicitly. Builds and matching must work offline.
const response = await fetch("https://models.dev/catalog.json?type=all", {
  signal: AbortSignal.timeout(30000),
})
if (!response.ok) throw Error(`Models.dev: ${response.status}`)
// The canonical model namespace is the lab. Provider listings also contain other labs' models.
const { models, providers } = await response.json()
const efforts = labEfforts(providers)
if (!efforts.size) throw Error("Missing provider effort data; keeping the previous index")
const rows = Object.keys(models)
  .sort()
  .map((key) => {
    const m = models[key]
    const slash = key.indexOf("/")
    if (key !== m.id || slash <= 0 || typeof m.name !== "string") throw Error(`Invalid model: ${key}`)
    const source = modelID.parse(key.slice(0, slash))
    const id = modelID.parse(key.slice(slash + 1))
    const values = parameters.parse({
      context: m.limit?.context || undefined,
      output: m.limit?.output || undefined,
      tools: m.tool_call,
      input: m.modalities?.input,
      outputModes: m.modalities?.output,
      reasoning:
        m.reasoning === true
          ? { supported: true, effort: efforts.get(key) }
          : m.reasoning === false
            ? { supported: false }
            : undefined,
    })
    return { source, id, name: m.name, values }
  })
const labs = new Set(rows.map((row) => row.source))
if (!["alibaba", "openai", "anthropic", "deepseek"].every((source) => labs.has(source)))
  throw Error("Incomplete Models.dev catalog; keeping the previous index")
await writeFile(
  new URL("../src/lab-models.json", import.meta.url),
  "[\n" + rows.map((row) => "  " + JSON.stringify(row)).join(",\n") + "\n]\n",
)
console.log(
  `Indexed ${rows.length} canonical models across ${labs.size} labs, ${rows.filter((row) => row.values.reasoning?.effort?.length).length} with effort levels`,
)
