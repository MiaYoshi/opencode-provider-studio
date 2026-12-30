import { useEffect, useMemo, useState } from "react"
import { keys, library, parameters, type Library, type Snapshot } from "../shared.ts"
import { copyFields } from "../matching.ts"
import { Button } from "./button.tsx"
import { Input, Select } from "./ui.tsx"
import { useText } from "./language.ts"

export function TemplateEditor({
  snapshot,
  busy,
  save,
  pending,
}: {
  snapshot: Snapshot
  busy: boolean
  save: (library: Library, onSaved?: () => void) => void
  pending: (value: boolean) => void
}) {
  const t = useText()
  const data = snapshot.library
  const [title, name] = useState(""),
    [text, edit] = useState("{}"),
    [error, fail] = useState("")
  const editing = !!(title.trim() || text.trim() !== "{}")
  useEffect(() => {
    pending(editing)
    return () => pending(false)
  }, [pending, editing])
  const models = useMemo(
    () =>
      Object.entries(snapshot.providers).flatMap(([pid, p]) =>
        Object.entries(p.models).map(([mid, m]) => ({
          key: pid + "/" + mid,
          values: copyFields({ ...m, protocol: m.protocol ?? p.protocol }),
        })),
      ),
    [snapshot.providers],
  )
  function reset() {
    name("")
    edit("{}")
    fail("")
  }
  function add() {
    const key = title.trim(),
      previous = data.templates.find((t) => t.name === key)
    try {
      const values = parameters.parse(JSON.parse(text))
      if (!Object.keys(values).length) throw Error()
      const next = library.parse({
        templates: [
          ...data.templates.filter((t) => t !== previous),
          { name: key, values, version: (previous?.version ?? (previous ? 1 : 0)) + 1 },
        ],
      })
      save(next, reset)
    } catch {
      fail(
        t(
          "请填写名称和有效的模型参数。模板仅支持下列字段，不能包含地址、账号、请求头或密钥。",
          "Enter a name and valid parameters. Only the listed fields are allowed. Omit URLs, accounts, headers and keys.",
        ),
      )
    }
  }
  return (
    <div className="studio">
      <small>
        {snapshot.scope === "global" ? t("全局", "Global") : t("项目", "Project")} ·{" "}
        {t("保存模板不会改变现有模型。", "Saving templates leaves existing models unchanged.")}
      </small>
      <h2>{t("自定义模板", "Custom templates")}</h2>
      {data.templates.map((item) => (
        <div className="row" key={item.name}>
          <strong>
            {item.name} · v{item.version ?? 1}
          </strong>
          <Button
            onClick={() => {
              name(item.name)
              edit(JSON.stringify(item.values, null, 2))
            }}
          >
            {t("编辑", "Edit")}
          </Button>
          <Button
            variant="danger"
            onClick={() => save({ templates: data.templates.filter((x) => x !== item) })}
          >
            {t("删除", "Delete")}
          </Button>
        </div>
      ))}
      <div className="form-pair">
        <label>
          {t("参数来源", "Copy parameters from")}
          <Select
            name="template-source"
            label={t("从模型复制", "Copy from model")}
            value=""
            placeholder={t("从已保存的模型复制参数…", "Copy from a saved model…")}
            disabled={!models.length}
            options={models.map((m) => m.key)}
            onChange={(key) => {
              const model = models.find((m) => m.key === key)
              if (model) {
                name(model.key)
                edit(JSON.stringify(model.values, null, 2))
              }
            }}
          />
        </label>
        <label>
          {t("模板名称", "Template name")}
          <Input
            aria-label={t("模板名称", "Template name")}
            name="template-name"
            autoComplete="off"
            placeholder={t("模板名称…", "Template name…")}
            value={title}
            onChange={(e) => name(e.target.value)}
          />
        </label>
      </div>
      <label>
        {t("模板参数", "Template parameters")} (JSON)
        <textarea
          name="template-json"
          autoComplete="off"
          rows={7}
          aria-label={t("模板参数", "Template parameters")}
          spellCheck={false}
          value={text}
          onChange={(e) => edit(e.target.value)}
        />
      </label>
      <details>
        <summary>{t("可用参数", "Supported parameters")}</summary>
        <small>{keys.join(" · ")}</small>
      </details>
      <Button variant="primary" disabled={busy} onClick={add}>
        {data.templates.some((t) => t.name === title.trim())
          ? t("更新同名模板", "Update template")
          : t("添加模板", "Add template")}
      </Button>
      {error && <div role="alert">{error}</div>}
      {editing && (
        <Button variant="ghost" disabled={busy} onClick={reset}>
          {t("取消编辑", "Cancel edits")}
        </Button>
      )}
    </div>
  )
}
