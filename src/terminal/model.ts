import {
  model,
  modelID,
  keys,
  protocols,
  sourceKey,
  equalValue,
  probes,
  probeLabels,
  type Call,
  type Model,
  type ParametersModel,
  type Reply,
  type Snapshot,
} from "../shared.ts"
import {
  labels,
  applyEvidence,
  originLabel,
  matchModes,
  modelChoices,
  catalogLabel,
  catalogSources,
  propose,
  references,
} from "../matching.ts"
import { exactLabEffort, referenceCatalog } from "../labs.ts"
import type { Panel, Translate } from "./list.ts"

type Session = {
  dialog: Panel
  call: Call
  s: Snapshot
  pid: string
  t: Translate
  local: (s: string) => string
  notify: (reply: Reply) => void
}
const split = (text: string) => text.split(/[,，\s]+/).filter(Boolean)
const json = (v: unknown) => JSON.stringify(v) ?? ""
function displayValue(value: unknown, t: Translate): string {
  if (value === undefined) return t("默认", "Default")
  if (typeof value === "boolean") return value ? t("支持", "Supported") : t("不支持", "Unsupported")
  if (typeof value === "number") return value.toLocaleString("en-US")
  if (typeof value === "string") return value
  if (Array.isArray(value)) return value.map((item) => displayValue(item, t)).join(", ") || "[]"
  if (value && typeof value === "object")
    return (
      Object.entries(value)
        .map(([key, v]) =>
          key === "supported"
            ? displayValue(v, t)
            : `${key === "effort" ? t("档位", "Levels") : key}: ${displayValue(v, t)}`,
        )
        .join(" · ") || "{}"
    )
  return json(value)
}
export async function editModel({ dialog, call, s, pid, t, notify, local }: Session, mid = "") {
  const p = s.providers[pid]
  const original = mid ? p.models[mid] : {}
  let m: Model = { ...original },
    target: string = mid || (await dialog.prompt({ title: t("模型 ID", "Model ID") }))?.trim() || ""
  if (!target) return
  const locked = (k: string) => s.protected.includes(sourceKey(pid, mid, k))
  const fields = {
    id: t("模型 ID", "Model ID"),
    name: t("显示名称", "Display name"),
    remote: t("远端模型 ID", "Remote model ID"),
    ...Object.fromEntries(keys.map((k) => [k, t(labels[k], k)])),
  }
  let current = "save"
  for (;;) {
    const levels: string[] | undefined =
      m.reasoning?.supported && !m.reasoning.effort?.length && !locked("reasoning")
        ? exactLabEffort(m.remote ?? target)
        : undefined
    const values: Record<string, unknown> = { ...m, id: target }
    const options = [
      { value: "save", title: t("保存", "Save") },
      ...Object.entries(fields).map(([value, title]) => ({
        value,
        title,
        disabled: locked(value),
        footer: locked(value)
          ? t("只读", "Read only")
          : typeof values[value] === "string"
            ? String(values[value])
            : json(values[value]) || t("默认", "Default"),
      })),
      ...(m.reasoning?.supported && !locked("reasoning")
        ? [
            {
              value: "effort",
              title: t("推理档位", "Reasoning levels"),
              footer: m.reasoning.effort?.join(", ") ?? "",
            },
          ]
        : []),
      ...(levels
        ? [{ value: "fill", title: t("填入厂商档位", "Use provider levels"), footer: levels.join(", ") }]
        : []),
      { value: "origins", title: t("参数来源", "Parameter sources") },
    ]
    const key = await dialog.select({ title: `${pid}/${target}`, options, current })
    if (!key) return
    current = key
    if (key === "origins") {
      await dialog.alert({
        title: t("参数来源", "Parameter sources"),
        message: keys
          .map((k) => {
            const source = s.origins[sourceKey(pid, mid, k)]
            return `${t(labels[k], k)} · ${m[k] === undefined ? t("默认", "Default") : source && equalValue(m[k], original[k]) ? originLabel(local(source)) : t("手动设置", "Manual")}`
          })
          .join("\n"),
      })
      continue
    }
    if (key === "save") {
      if (!modelID.safeParse(target).success || (target !== mid && Object.hasOwn(p.models, target))) {
        await dialog.alert({ title: pid, message: t("模型 ID 无效或重复", "Invalid or duplicate model ID") })
        current = "id"
        continue
      }
      if (mid === target && equalValue(m, original)) return mid
      p.models[mid || target] = m
      notify(
        await call({
          kind: "save",
          version: s.version,
          providers: s.providers,
          renameModel: mid && mid !== target ? { pid, from: mid, to: target } : undefined,
        }),
      )
      return target
    }
    if (key === "fill" && levels && m.reasoning?.supported) {
      m.reasoning = { ...m.reasoning, effort: levels }
      current = "save"
      continue
    }
    const title = options.find((x) => x.value === key)!.title
    let value: unknown
    if (key === "protocol" || key === "tools" || key === "reasoning") {
      const selected = await dialog.select({
        title,
        options: [
          { value: "default", title: t("默认", "Default") },
          ...(key === "protocol"
            ? protocols.map((value) => ({ value, title: value }))
            : [
                { value: "yes", title: t("支持", "Supported") },
                { value: "no", title: t("不支持", "Unsupported") },
              ]),
        ],
      })
      if (!selected) continue
      if (selected !== "default")
        value =
          key === "protocol"
            ? selected
            : key === "tools"
              ? selected === "yes"
              : selected === "yes" && m.reasoning?.supported
                ? m.reasoning
                : { supported: selected === "yes" }
    } else {
      const old = key === "effort" && m.reasoning?.supported ? m.reasoning.effort : values[key]
      const array = ["input", "outputModes", "effort"].includes(key)
      const structured = ["settings", "compatibility", "variants"].includes(key)
      const text = (
        await dialog.prompt({
          title: title + (structured ? " · JSON" : ""),
          value: array && Array.isArray(old) ? old.join(", ") : structured ? json(old) : String(old ?? ""),
          placeholder:
            key === "remote" || key === "name"
              ? t("留空使用模型 ID", "Leave blank to use model ID")
              : undefined,
        })
      )?.trim()
      if (text === undefined) continue
      if (key === "id") {
        target = text
        continue
      }
      if (text) {
        try {
          value = array
            ? split(text)
            : structured
              ? JSON.parse(text)
              : key === "context" || key === "output"
                ? Number(text)
                : text
        } catch {
          await dialog.alert({ title, message: t("JSON 无效", "Invalid JSON") })
          continue
        }
      }
    }
    const next =
      key === "effort" ? { ...m, reasoning: { ...m.reasoning, effort: value } } : { ...m, [key]: value }
    const parsed = model.safeParse(next)
    if (!parsed.success) {
      await dialog.alert({ title, message: t("请检查参数值", "Check the field value") })
      continue
    }
    m = parsed.data
  }
}

async function match(
  { dialog, call, s, pid, t, notify, local }: Session,
  mid: string,
  gateway?: ParametersModel,
) {
  const m = s.providers[pid].models[mid],
    title = `${pid}/${mid}`
  const prefs = s.preferences
  for (;;) {
    const mode = await dialog.select({
      title,
      options: [
        ...matchModes.map(([value, zh, en]) => ({ value, title: t(zh, en) })),
        ...(["autoMatch", "officialOnly"] as const).map((value) => ({
          value,
          title: value === "autoMatch" ? t("相似度匹配", "Similarity match") : t("来源过滤", "Source filter"),
          footer: (prefs[value] ?? true) ? t("开启", "On") : t("关闭", "Off"),
        })),
      ],
    })
    if (!mode) return
    if (mode === "autoMatch" || mode === "officialOnly") {
      prefs[mode] = !(prefs[mode] ?? true)
      await call({ kind: "preferences", value: prefs })
      continue
    }
    const official = prefs.officialOnly ?? true
    const catalog =
      mode === "template"
        ? []
        : official
          ? referenceCatalog([], true)
          : ((await call({ kind: "catalog", version: s.version })).catalog ?? []).filter(
              (r) => r.source !== pid,
            )
    let refs = references([], s.library),
      suggested = ""
    if (mode === "id") {
      const choices = modelChoices(catalog, m.remote ?? mid, prefs.autoMatch ?? true)
      refs = choices.candidates
      suggested = choices.suggested ?? ""
    } else if (mode === "catalog") {
      const sources = catalogSources(catalog)
      const source = await dialog.list({
        title: t("选择来源", "Choose source"),
        rows: sources.map(([value, items]) => ({
          value,
          title: catalogLabel(value),
          detail: String(items.length),
        })),
      })
      if (source?.type !== "select") continue
      refs = sources.find(([value]) => value === source.value)![1]
    }
    const position = { query: "", value: suggested }
    for (;;) {
      const picked = await dialog.list({
        title: mode === "id" ? t(`匹配 ID · ${refs.length} 项`, `${refs.length} matches`) : title,
        subtitle: mode === "id" ? mid : undefined,
        position,
        empty:
          !refs.length && mode === "id"
            ? t("无匹配，Esc 返回调整过滤", "No matches. Esc to adjust filters")
            : undefined,
        rows: refs.map((r) => ({
          value: r.key,
          title: mode === "template" ? local(r.name) : `${catalogLabel(r.source)}/${r.id}`,
          detail: mode === "template" ? local(r.source) : r.name,
        })),
      })
      if (picked?.type !== "select") break
      const reference = refs.find((r) => r.key === picked.value)!
      const include = new Set(keys)
      let overwrite = false,
        current = "save"
      for (;;) {
        const result = propose(pid, mid, m, s.origins, {
          reference,
          include: [...include],
          overwrite,
          blocked: s.protected,
          gateway: mode === "id" ? gateway : undefined,
        })
        const count = Object.keys(result.marks).length
        const op = await dialog.select({
          title,
          current,
          options: [
            { value: "save", title: t("保存", "Save"), disabled: !count },
            {
              value: "changes",
              title: t("字段变更", "Field changes"),
              footer: count ? t(`有 ${count} 项改动`, `${count} changes`) : t("无改动", "No changes"),
            },
            { value: "params", title: t("查看参数", "Parameters"), footer: reference.id },
            {
              value: "overwrite",
              title: t("允许覆盖手动值", "Allow replacing manual values"),
              footer: overwrite ? t("开启", "On") : t("关闭", "Off"),
            },
            ...keys.map((value) => {
              const locked = s.protected.includes(sourceKey(pid, mid, value))
              return {
                value,
                title: t(labels[value], value),
                disabled: locked,
                footer: locked ? t("只读", "Read only") : include.has(value) ? "[✓]" : "[ ]",
              }
            }),
          ],
        })
        if (!op) break
        current = op
        if (op === "save" && count) {
          s.providers[pid].models[mid] = result.next
          notify(
            await call({ kind: "save", version: s.version, providers: s.providers, origins: result.marks }),
          )
          return true
        }
        if (op === "overwrite") overwrite = !overwrite
        if (op === "changes" || op === "params") {
          const groups = new Map<string, string[]>()
          for (const k of keys) {
            const field = t(labels[k], k),
              path = sourceKey(pid, mid, k),
              mark = result.marks[path]
            if (op === "changes" ? !mark : reference.values[k] === undefined) continue
            const source = mark && op === "changes" ? originLabel(local(mark)) : reference.id
            const rows = groups.get(source) ?? []
            const value =
              op === "params"
                ? displayValue(reference.values[k], t)
                : `${displayValue(m[k], t)} → ${displayValue(result.next[k], t)}`
            rows.push(`${field}  ${value}`)
            groups.set(source, rows)
          }
          const message = [...groups].map(([source, rows]) => [source, "", ...rows].join("\n")).join("\n\n")
          await dialog.alert({
            title:
              op === "params"
                ? t("参考参数", "Reference parameters")
                : t(`字段变更 · ${count} 项`, `Field changes · ${count}`),
            message: message || t("无改动", "No changes"),
          })
        }
        const field = keys.find((k) => k === op)
        if (field) {
          if (include.has(field)) include.delete(field)
          else include.add(field)
        }
      }
    }
  }
}

async function testModel({ dialog, call, s, pid, t, local, notify }: Session, mid: string) {
  const p = s.providers[pid],
    m = p.models[mid],
    title = `${pid}/${mid}`
  const request = { version: s.version, id: pid, model: mid }
  const protocol = await dialog.select({
    title,
    current: m.protocol ?? p.protocol,
    options: protocols.map((value) => ({ value, title: value })),
  })
  if (!protocol) return
  const evidence = (await call({ kind: "evidence", ...request })).evidence ?? []
  const probe = await dialog.select({
    title,
    options: probes.map((value) => {
      const entry = evidence.find((e) => e.protocol === protocol && e.probe === value)
      return {
        value,
        title: t(probeLabels[value], value),
        footer: entry ? (entry.stale ? t("已过期", "Stale") : local(entry.status)) : undefined,
      }
    }),
  })
  if (
    !probe ||
    !(await dialog.confirm({
      title: t("发送一次请求，可能计费", "Send one potentially billable request?"),
      message: `${p.url} · ${m.remote ?? mid} · ${protocol} · ${t(probeLabels[probe], probe)}`,
    }))
  )
    return
  const reply = await dialog.wait(
    t("正在测试模型", "Testing model"),
    `${title} · ${protocol} · ${t(probeLabels[probe], probe)}`,
    () => call({ kind: "probe", ...request, protocol, probe, confirmed: true }),
  )
  if (!reply) return
  const entry = reply.evidence![0]
  const next = applyEvidence(m, probe, protocol),
    key = keys.find((k) => !equalValue(m[k], next[k]))
  if (
    !key ||
    entry.status !== "通过" ||
    s.protected.includes(sourceKey(pid, mid, key)) ||
    (key !== "protocol" && protocol !== (m.protocol ?? p.protocol))
  ) {
    await dialog.alert({ title: local(entry.status), message: local(entry.detail) })
    return
  }
  if (
    !(await dialog.confirm({
      title: local(entry.detail),
      message: `${t("应用测试结果？", "Apply result? ")}${t(labels[key], key)} → ${json(next[key])}`,
    }))
  )
    return
  p.models[mid] = next
  notify(
    await call({
      kind: "save",
      version: s.version,
      providers: s.providers,
      origins: { [sourceKey(pid, mid, key)]: "测试 · " + protocol },
    }),
  )
}

export async function modelActions(args: Session, mid: string, gateway?: ParametersModel) {
  const { dialog, call, s, pid, t, notify } = args,
    p = s.providers[pid],
    m = p.models[mid],
    title = `${pid}/${mid}`
  let current = "match"
  for (;;) {
    const op = await dialog.select({
      title,
      current,
      options: [
        { value: "match", title: t("匹配", "Match") },
        { value: "test", title: t("测试", "Test") },
        { value: "edit", title: t("编辑", "Edit") },
        { value: "delete", title: t("删除", "Delete") },
        {
          value: "status",
          title: m.disabled ? t("启用模型", "Enable model") : t("禁用模型", "Disable model"),
        },
      ],
    })
    if (!op) return
    current = op
    if (op === "edit") {
      const target = await editModel(args, mid)
      if (target) return target
      continue
    }
    if (op === "match") {
      if (await match(args, mid, gateway)) return
      continue
    }
    if (op === "test") return testModel(args, mid)
    if (op === "status") m.disabled = !m.disabled
    else if (
      op === "delete" &&
      (await dialog.confirm({ title: t("删除模型？", "Delete model?"), message: title }))
    )
      delete p.models[mid]
    else return
    notify(await call({ kind: "save", version: s.version, providers: s.providers }))
    return
  }
}
