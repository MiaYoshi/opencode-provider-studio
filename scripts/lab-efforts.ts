type Offering = {
  canonical_model_id?: string
  reasoning?: boolean
  reasoning_options?: { type: string; values?: string[] }[]
}

// Only the lab's own provider can supply levels. Never infer them from another host or a nearby release.
export function labEfforts(providers: Record<string, { models: Record<string, Offering> }>) {
  const groups = new Map<string, string[][]>()
  for (const [provider, { models }] of Object.entries(providers)) {
    for (const [id, model] of Object.entries(models)) {
      const key = model.canonical_model_id ?? `${provider}/${id}`
      if (!key.startsWith(`${provider}/`) || !model.reasoning) continue
      const values = model.reasoning_options?.find((option) => option.type === "effort")?.values
      if (!values?.length) continue
      const aliases = groups.get(key) ?? []
      aliases.push([...new Set(values)])
      groups.set(key, aliases)
    }
  }
  const levels = new Map<string, string[]>()
  for (const [key, aliases] of groups) {
    const common = aliases[0].filter((value) => aliases.every((list) => list.includes(value)))
    if (common.length) levels.set(key, common)
  }
  return levels
}
