import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { useText } from "./language.ts"
import { english } from "../messages.ts"
import {
  equalValue,
  keys,
  probeLabels,
  probes,
  protocols,
  sourceKey,
  type Call,
  type Evidence,
  type Model,
  type Probe,
  type Provider,
  type Snapshot,
} from "../shared.ts"
import { labels, applyEvidence } from "../matching.ts"
import { Button } from "./button.tsx"
import { Select } from "./ui.tsx"

type Variant = NonNullable<Model["variants"]>[number]
const EffortSuggestion = lazy(() => import("./effort-suggestion.tsx"))
const split = (value: string) => value.split(/[,，\s]+/).filter(Boolean)
export function Advanced({
  model,
  remote,
  edit,
  blocked,
}: {
  model: Model
  remote: string
  edit: (m: Model) => void
  blocked: string[]
}) {
  const t = useText()
  const effortInput = useRef<HTMLInputElement>(null)
  const reasoning = model.reasoning,
    variants = model.variants ?? []
  function update(index: number, value?: Variant) {
    const next = [...variants]
    if (value) next[index] = value
    else next.splice(index, 1)
    edit({ ...model, variants: next.length ? next : undefined })
  }
  return (
    <div className="studio">
      {blocked.length > 0 && (
        <p className="hint">
          {t("已保护手写参数：", "Protected fields:")}
          {keys
            .filter((k) => blocked.includes(k))
            .map((k) => labels[k])
            .join("、")}
        </p>
      )}
      <details>
        <summary>{t("模态、推理和变体", "Modalities, reasoning and variants")}</summary>
        {(["input", "outputModes"] as const).map((k) => (
          <label className="field" key={k}>
            {t(labels[k] + "（逗号分隔）", k + " (comma-separated)")}
            <input
              placeholder="text, image"
              disabled={blocked.includes(k)}
              defaultValue={model[k]?.join(", ")}
              onChange={(e) =>
                edit({ ...model, [k]: e.target.value.trim() ? split(e.target.value) : undefined })
              }
            />
          </label>
        ))}
        <label className="field">
          {t("推理能力", "Reasoning")}
          <Select
            name="reasoning"
            label={t("推理能力", "Reasoning")}
            disabled={blocked.includes("reasoning")}
            value={String(reasoning?.supported)}
            options={{
              undefined: t("跟随默认", "Default"),
              true: t("支持", "Supported"),
              false: t("关闭", "Off"),
            }}
            onChange={(key) =>
              edit({
                ...model,
                reasoning: key === "undefined" ? undefined : { supported: key === "true" },
              })
            }
          />
        </label>
        {reasoning?.supported && (
          <>
            <label className="field">
              {t("推理档位", "Reasoning levels")}
              <input
                name="reasoning-effort"
                ref={effortInput}
                disabled={blocked.includes("reasoning")}
                defaultValue={reasoning.effort?.join(", ")}
                placeholder={t("留空仅声明支持推理", "Leave blank to declare support only")}
                onChange={(e) =>
                  edit({
                    ...model,
                    reasoning: {
                      ...reasoning,
                      effort: e.target.value.trim() ? split(e.target.value) : undefined,
                    },
                  })
                }
              />
            </label>
            {!blocked.includes("reasoning") && !reasoning.effort?.length && remote && (
              <Suspense fallback={null}>
                <EffortSuggestion
                  remote={remote}
                  apply={(effort) => {
                    if (effortInput.current) effortInput.current.value = effort.join(", ")
                    edit({ ...model, reasoning: { ...reasoning, effort } })
                    effortInput.current?.focus()
                  }}
                />
              </Suspense>
            )}
          </>
        )}
        {variants.map((v, i) => (
          <div className="proposal" key={i}>
            <div className="row">
              <strong>
                {t("自定义变体", "Custom variant")} {i + 1}
              </strong>
              <Button variant="danger" type="button" onClick={() => update(i)}>
                {t("移除变体", "Remove variant")}
              </Button>
            </div>
            <label>
              {t("变体 ID", "Variant ID")}
              <input required value={v.id} onChange={(e) => update(i, { ...v, id: e.target.value })} />
            </label>
            <label>
              {t("推理强度", "Reasoning effort")}
              <input
                placeholder="reasoningEffort"
                value={v.settings?.reasoningEffort ?? ""}
                onChange={(e) =>
                  update(i, {
                    ...v,
                    settings: { ...v.settings, reasoningEffort: e.target.value || undefined },
                  })
                }
              />
            </label>
            <label>
              {t("思考预算", "Thinking budget")}
              <input
                type="number"
                min="1"
                value={v.settings?.thinking?.budgetTokens ?? ""}
                onChange={(e) =>
                  update(i, {
                    ...v,
                    settings: {
                      ...v.settings,
                      thinking: e.target.value
                        ? { type: "enabled", budgetTokens: Number(e.target.value) }
                        : undefined,
                    },
                  })
                }
              />
            </label>
            {(["temperature", "top_p"] as const).map((k) => (
              <label key={k}>
                {k}
                <input
                  type="number"
                  step="any"
                  min="0"
                  max={k === "temperature" ? 2 : 1}
                  value={v.body?.[k] ?? ""}
                  onChange={(e) =>
                    update(i, {
                      ...v,
                      body: { ...v.body, [k]: e.target.value ? Number(e.target.value) : undefined },
                    })
                  }
                />
              </label>
            ))}
          </div>
        ))}
        <Button
          type="button"
          disabled={blocked.includes("variants")}
          onClick={() => update(variants.length, { id: "" })}
        >
          {t("添加变体", "Add variant")}
        </Button>
      </details>
    </div>
  )
}

export function Tests({
  call,
  pid,
  mid,
  p,
  snapshot,
  apply,
}: {
  call: Call
  pid: string
  mid: string
  p: Provider
  snapshot: Snapshot
  apply: (e: Evidence) => void
}) {
  const t = useText()
  const [protocol, select] = useState(p.models[mid].protocol ?? p.protocol),
    [items, check] = useState<Probe[]>(["text"]),
    [history, show] = useState<Evidence[]>([]),
    [error, fail] = useState(""),
    [active, setActive] = useState<Probe>()
  const controller = useRef<AbortController | null>(null)
  const version = snapshot.version
  useEffect(() => {
    const c = new AbortController()
    void call({ kind: "evidence", id: pid, model: mid, version }, undefined, c.signal)
      .then((r) => {
        if (!c.signal.aborted) show((prev) => (prev.length ? prev : (r.evidence ?? [])))
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(e.message)
      })
    return () => {
      c.abort()
      controller.current?.abort()
    }
  }, [call, version, pid, mid])
  async function start() {
    const c = new AbortController()
    controller.current = c
    fail("")
    try {
      for (const probe of items) {
        if (c.signal.aborted) break
        setActive(probe)
        const result = await call(
          { kind: "probe", version, id: pid, model: mid, protocol, probe, confirmed: true },
          undefined,
          c.signal,
        )
        show(result.evidence ?? [])
      }
    } catch (e) {
      if (!c.signal.aborted) fail(e instanceof Error ? e.message : t("测试失败", "Test failed"))
    } finally {
      if (c.signal.aborted) fail(t("已取消，剩余测试未发送。", "Cancelled. Remaining requests skipped."))
      setActive(undefined)
    }
  }
  const current = p.models[mid].protocol ?? p.protocol
  return (
    <div className="studio">
      <strong className="model-key" translate="no">
        {pid}/{mid}
      </strong>
      <small className="identifier">{p.url}</small>
      <label>
        {t("本次协议", "Test protocol")}
        <Select
          name="test-protocol"
          label={t("本次协议", "Test protocol")}
          disabled={!!active}
          value={protocol}
          options={protocols}
          onChange={(key) => select(key as typeof protocol)}
        />
      </label>
      <div className="checks">
        {probes.map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={items.includes(k)}
              disabled={!!active}
              onChange={(e) => check(e.target.checked ? [...items, k] : items.filter((i) => i !== k))}
            />
            {t(probeLabels[k], k)}
          </label>
        ))}
      </div>
      <p>
        {t(`将发送 ${items.length} 次请求，可能产生费用。`, `${items.length} requests may incur charges. `)}
        {items.includes("reasoning")
          ? t("推理测试最多请求 1,200 个输出 token。", "Reasoning requests up to 1,200 output tokens.")
          : ""}
        {t("测试使用固定样例，不执行工具。", "Tests use sample inputs and never execute tools.")}
      </p>
      {active ? (
        <Button onClick={() => controller.current?.abort()}>
          {t("取消测试", "Cancel tests")} · {t(probeLabels[active], active)}
        </Button>
      ) : (
        <Button variant="primary" disabled={!items.length} onClick={start}>
          {t("确认测试", "Confirm tests")}
        </Button>
      )}
      {error && <div role="alert">{t(error, english(error))}</div>}
      <h3>{t("测试记录", "Test history")}</h3>
      <small>
        {t(
          "失败或未确认不会关闭模型能力。点击应用后会直接保存。",
          "Failures and inconclusive results never disable features. Applying a result saves it immediately.",
        )}
      </small>
      {history.map((item, i) => {
        const field =
          item.probe === "image"
            ? "input"
            : item.probe === "tools" || item.probe === "reasoning"
              ? item.probe
              : "protocol"
        const applicable =
          field === "protocol"
            ? item.protocol !== current
            : item.protocol === current &&
              !snapshot.protected.includes(sourceKey(pid, mid, field)) &&
              !equalValue(p.models[mid], applyEvidence(p.models[mid], item.probe, item.protocol))
        return (
          <div className="proposal" key={item.at + ":" + i}>
            <div className="row">
              <strong>
                {item.protocol} · {t(probeLabels[item.probe], item.probe)}
              </strong>
              <span>
                {t(item.status, { 通过: "Passed", 未确认: "Inconclusive", 失败: "Failed" }[item.status])}
                {item.stale ? t(" · 已过期", " · Expired") : ""}
              </span>
            </div>
            <small>
              {new Date(item.at).toLocaleString()} · {item.ms} ms
            </small>
            {t(item.detail, english(item.detail))}
            {!active && applicable && !item.stale && item.status === "通过" && (
              <Button onClick={() => apply(item)}>{t("应用" + labels[field], "Apply " + field)}</Button>
            )}
          </div>
        )
      })}
    </div>
  )
}
