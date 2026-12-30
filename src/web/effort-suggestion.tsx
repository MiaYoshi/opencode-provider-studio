import { exactLabEffort } from "../labs.ts"
import { useText } from "./language.ts"

export default function EffortSuggestion({
  remote,
  apply,
}: {
  remote: string
  apply: (levels: string[]) => void
}) {
  const t = useText()
  const levels = exactLabEffort(remote)
  if (!levels?.length) return null
  return (
    <button type="button" className="effort-suggestion" onClick={() => apply([...levels])}>
      {t("填入厂商档位", "Use provider levels")} · {levels.join(", ")}
    </button>
  )
}
