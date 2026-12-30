import rows from "./lab-models.json" with { type: "json" }
import type { Reference } from "./shared.ts"

// Generated and validated by scripts/update-labs.mjs. Keep the canonical and provider catalogs separate.
const labs: Reference[] = rows.map((row) => ({
  ...row,
  key: `catalog:lab:${row.source}/${row.id}`,
}))

export function referenceCatalog(catalog: Reference[], officialOnly: boolean) {
  return officialOnly ? labs : catalog
}

export function exactLabEffort(remote: string) {
  const id = remote.slice(remote.lastIndexOf("/") + 1).toLowerCase()
  const matches = labs.filter((row) => row.id.toLowerCase() === id)
  if (matches.length !== 1) return
  const reasoning = matches[0].values.reasoning
  return reasoning?.supported ? reasoning.effort : undefined
}
