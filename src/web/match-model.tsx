import { useMemo, useState } from "react"
import {
  keys,
  sourceKey,
  type Model,
  type Origins,
  type ParametersModel,
  type Preferences,
  type Reference,
  type Snapshot,
} from "../shared.ts"
import {
  catalogSources,
  labels,
  modelChoices,
  originLabel,
  matchModes,
  propose,
  references,
  type MatchMode,
} from "../matching.ts"
import { english } from "../messages.ts"
import { Button } from "./button.tsx"
import { ReferenceCombobox, SourceCombobox } from "./reference-combobox.tsx"
import { useText } from "./language.ts"
import { referenceCatalog } from "../labs.ts"

type Props = {
  pid: string
  mid: string
  snapshot: Snapshot
  catalog: Reference[]
  gateway?: ParametersModel
  busy: boolean
  onFilters: (filters: Pick<Preferences, "autoMatch" | "officialOnly">) => void
  commit: (next: Model, marks: Origins) => void
}

export function MatchModel({ pid, mid, snapshot, catalog, gateway, busy, onFilters, commit }: Props) {
  const t = useText()
  const m = snapshot.providers[pid].models[mid]
  const remote = m.remote ?? mid
  const [mode, setMode] = useState<MatchMode>("id")
  const [source, setSource] = useState("")
  const [selection, setSelection] = useState<string>()
  const [overwrite, replace] = useState(false)
  const [include, setInclude] = useState<string[]>(keys)
  const templates = useMemo(() => references([], snapshot.library), [snapshot.library])
  const officialOnly = snapshot.preferences.officialOnly ?? true
  const filtered = referenceCatalog(catalog, officialOnly)
  const sources = useMemo(() => catalogSources(filtered), [filtered])
  const similarity = snapshot.preferences.autoMatch ?? true
  const { candidates, suggested } = useMemo(
    () => modelChoices(filtered, remote, similarity),
    [filtered, remote, similarity],
  )
  const refs =
    mode === "id"
      ? candidates
      : mode === "template"
        ? templates
        : (sources.find(([key]) => key === source)?.[1] ?? [])
  const target = selection ?? (mode === "id" ? suggested : "")
  const ref = refs.find((item) => item.key === target)
  const result =
    ref &&
    propose(pid, mid, m, snapshot.origins, {
      reference: ref,
      gateway: mode === "id" ? gateway : undefined,
      overwrite,
      include,
      blocked: snapshot.protected,
    })
  const count = result ? Object.keys(result.marks).length : 0
  function resetSelection() {
    setSelection(undefined)
    replace(false)
  }
  return (
    <div className="studio drawer-layout">
      <div className="drawer-scroll">
        <strong className="model-key" translate="no">
          {pid}/{mid}
        </strong>
        <fieldset className="match-modes" disabled={busy}>
          <legend className="sr-only">{t("匹配方式", "Match mode")}</legend>
          {matchModes.map(([key, zh, en]) => (
            <label key={key}>
              <input
                className="sr-only"
                type="radio"
                name="match-mode"
                value={key}
                checked={mode === key}
                onChange={() => {
                  setMode(key)
                  setSource("")
                  resetSelection()
                }}
              />
              <span>{t(zh, en)}</span>
            </label>
          ))}
        </fieldset>
        {mode !== "template" && (
          <div className="match-filter">
            {mode === "id" ? (
              <small aria-live="polite">
                {t("匹配 ID", "Matching ID")}
                {similarity && ` · ${t(`${candidates.length} 项`, `${candidates.length} matches`)}`}
              </small>
            ) : (
              <strong>{t("来源", "Source")}</strong>
            )}
            <div className="match-switches">
              {mode === "id" && (
                <button
                  type="button"
                  className="match-switch"
                  role="switch"
                  aria-checked={similarity}
                  disabled={busy}
                  onClick={() => {
                    resetSelection()
                    onFilters({ autoMatch: !similarity })
                  }}
                >
                  {t("相似度匹配", "Similarity match")}
                  <span aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="match-switch"
                role="switch"
                aria-checked={officialOnly}
                disabled={busy}
                title={t(
                  "仅显示 Models.dev Labs 按研发厂商收录的模型",
                  "Only show models grouped by their developer in Models.dev Labs",
                )}
                onClick={() => {
                  setSource("")
                  resetSelection()
                  onFilters({ officialOnly: !officialOnly })
                }}
              >
                {t("来源过滤", "Source filter")}
                <span aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {mode === "catalog" && (
          <>
            <SourceCombobox
              key={String(officialOnly)}
              sources={sources}
              value={source}
              disabled={busy || !sources.length}
              set={(key) => {
                if (key === source) return
                setSource(key)
                resetSelection()
              }}
            />
            {!sources.length && (
              <small>
                {t(
                  "请在设置中刷新参考目录，或使用模板匹配。",
                  "Refresh a catalog in Settings or choose Template.",
                )}
              </small>
            )}
          </>
        )}
        {(mode === "id" || refs.length > 0) && (
          <ReferenceCombobox
            key={mode === "id" ? `id:${similarity}:${officialOnly}` : mode + source}
            refs={refs}
            disabled={busy}
            value={target}
            set={setSelection}
            mode={mode}
            placeholder={
              mode === "id" && !similarity
                ? officialOnly
                  ? t("搜索官方模型…", "Search official models…")
                  : t("搜索全部参考模型…", "Search all reference models…")
                : undefined
            }
          />
        )}
        {mode === "id" && !candidates.length && (
          <small role="status">
            {officialOnly
              ? t(
                  "没有匹配的模型，请尝试关闭相似度匹配或来源过滤。",
                  "No matching models. Try turning off similarity matching or the source filter.",
                )
              : catalog.length
                ? t(
                    "没有匹配的模型，关闭相似度匹配可搜索全部模型。",
                    "No matching models. Turn off similarity matching to search all models.",
                  )
                : t(
                    "暂无可用的参考模型，请刷新参考目录或使用模板。",
                    "No reference models available. Refresh a catalog or choose a template.",
                  )}
          </small>
        )}
        {ref && (
          <details className="match-details match-parameters" key={ref.key}>
            <summary>
              {t("查看参数", "Parameters")} · {ref.id}
            </summary>
            {keys.map((k) =>
              ref.values[k] !== undefined ? (
                <div key={k}>
                  <b>{t(labels[k], k)}</b> · {JSON.stringify(ref.values[k])}
                </div>
              ) : null,
            )}
          </details>
        )}
        <div className="checks">
          {keys.map((k) => {
            const locked = snapshot.protected.includes(sourceKey(pid, mid, k))
            return (
              <label key={k}>
                <input
                  type="checkbox"
                  disabled={busy || locked}
                  checked={!locked && include.includes(k)}
                  onChange={(e) =>
                    setInclude(e.target.checked ? [...include, k] : include.filter((x) => x !== k))
                  }
                />
                {t(labels[k], k)}
              </label>
            )
          })}
        </div>
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={overwrite}
            onChange={(e) => replace(e.target.checked)}
          />{" "}
          {t(
            "允许覆盖已设置的字段（包括手动值）",
            "Allow replacing existing fields, including manual values",
          )}
        </label>
        {ref && result ? (
          <details className="match-details">
            <summary>
              {t("字段变更", "Field changes")}
              <span className="change-count" data-changed={count > 0} aria-live="polite" aria-atomic="true">
                {count
                  ? t(`有 ${count} 项改动`, count === 1 ? "1 change" : `${count} changes`)
                  : t("无改动", "No changes")}
              </span>
            </summary>
            {keys.map((k) => {
              const path = sourceKey(pid, mid, k)
              const origin = snapshot.origins[path]
              const mark = result.marks[path]
              return (
                <div key={k} className="delta">
                  <b>{t(labels[k], k)}</b> ·{" "}
                  {snapshot.protected.includes(path)
                    ? t("高级参数只读", "Advanced field is read-only")
                    : m[k] === undefined
                      ? t("默认", "Default")
                      : `${origin ? originLabel(t(origin, english(origin))) : t("手动设置", "Manual")} ${JSON.stringify(m[k])}`}
                  {mark && (
                    <small className="field-update">
                      {t("将更新为：", "Will change to: ")}
                      {JSON.stringify(result.next[k])} · {originLabel(t(mark, english(mark)))}
                    </small>
                  )}
                </div>
              )
            })}
          </details>
        ) : (
          refs.length > 0 && (
            <small>
              {mode === "template"
                ? t("请选择模板。", "Select a template.")
                : t("请选择参考模型。", "Select a reference model.")}
            </small>
          )
        )}
      </div>
      <div className="applybar">
        <Button
          variant="primary"
          disabled={busy || !count}
          onClick={() => result && commit(result.next, result.marks)}
        >
          {t("保存", "Save")}
        </Button>
      </div>
    </div>
  )
}
