// Adapted from shadcn/ui Combobox (new-york-v4). See docs/shadcn-license.md.
import { useCallback, useContext, useMemo, useRef, useState } from "react"
import { Combobox } from "@base-ui/react/combobox"
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react"
import { english } from "../messages.ts"
import { catalogLabel, type MatchMode } from "../matching.ts"
import type { Reference } from "../shared.ts"
import { Language, useText } from "./language.ts"
import { Input } from "./ui.tsx"

type Option = { value: string; label: string; modelName?: string; search: string }
type Selection = { value: string; set: (key: string) => void; disabled?: boolean }

export function SourceCombobox({ sources, ...selection }: Selection & { sources: [string, Reference[]][] }) {
  const t = useText()
  const options = useMemo(
    () =>
      sources.map(([value]) => {
        const label = catalogLabel(value)
        return { value, label, search: label.toLowerCase() }
      }),
    [sources],
  )
  return (
    <SearchCombobox
      {...selection}
      options={options}
      name="reference-source"
      label={t("来源", "Source")}
      placeholder={
        options.length ? t("搜索来源…", "Search sources…") : t("暂无可用来源", "No sources available")
      }
      empty={t("没有找到匹配的来源", "No matching sources")}
    />
  )
}

export function ReferenceCombobox({
  refs,
  mode,
  placeholder,
  ...selection
}: Selection & {
  refs: Reference[]
  mode: MatchMode
  placeholder?: string
}) {
  const t = useText()
  const en = useContext(Language)
  const template = mode === "template"
  const options = useMemo(() => {
    return refs.map((ref) => {
      const source = template && en ? english(ref.source) : ref.source
      const name = en ? english(ref.name) : ref.name
      const label = template
        ? `${source} · ${name}`
        : mode === "id"
          ? `${catalogLabel(source)} / ${ref.id}`
          : ref.id
      const modelName = !template && ref.id !== name ? name : undefined
      return {
        value: ref.key,
        label,
        modelName,
        search: `${ref.key} ${label} ${modelName ?? ""}`.toLowerCase(),
      }
    })
  }, [refs, en, mode, template])
  return (
    <SearchCombobox
      {...selection}
      options={options}
      name="reference"
      label={template ? t("选择模板", "Select template") : t("选择参考模型", "Select reference model")}
      placeholder={
        placeholder ??
        (template
          ? t("搜索模板…", "Search templates…")
          : mode === "id"
            ? t("选择匹配的候选模型…", "Choose a matching model…")
            : t("搜索该来源的模型…", "Search models from this source…"))
      }
      empty={
        template
          ? t("没有找到匹配的模板", "No matching templates")
          : t("没有找到匹配的模型", "No matching models")
      }
      limit={80}
    />
  )
}

function SearchCombobox({
  options,
  name,
  label,
  placeholder,
  empty,
  value,
  set,
  disabled,
  limit = options.length,
}: Selection & {
  options: Option[]
  name: "reference" | "reference-source"
  label: string
  placeholder: string
  empty: string
  limit?: number
}) {
  const t = useText()
  const isSource = name === "reference-source"
  const [query, search] = useState<string | null>(null)
  const anchor = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLElement | null>(null)
  const attach = useCallback((node: HTMLDivElement | null) => {
    anchor.current = node
    // Portals outside a modal dialog are inert.
    container.current = node?.closest("dialog") ?? document.body
  }, [])
  const selected = value ? (options.find((item) => item.value === value) ?? null) : null
  const term = query?.trim().toLowerCase() ?? ""
  const { visible, total } = useMemo(() => {
    const words = term.split(/\s+/)
    const hits = term ? options.filter((item) => words.every((word) => item.search.includes(word))) : options
    const visible = hits.slice(0, limit)
    if (!term && selected && !visible.includes(selected)) {
      visible.pop()
      visible.unshift(selected)
    }
    return { visible, total: hits.length }
  }, [options, term, selected, limit])

  return (
    <Combobox.Root<Option>
      // Base UI shows all supplied items when reopening a selection. Keep that list bounded too.
      items={visible}
      disabled={disabled}
      filter={null}
      value={selected}
      inputValue={query ?? selected?.label ?? ""}
      autoHighlight
      openOnInputClick
      onInputValueChange={(text, { reason }) => {
        if (reason !== "input-change") return
        search(text)
        if (value) set("")
      }}
      onValueChange={(item) => {
        search(null)
        set(item?.value ?? "")
      }}
      onOpenChange={(open, details) => {
        if (open) return
        if (details.reason === "escape-key") details.event.preventDefault()
        search(null)
      }}
    >
      <Combobox.InputGroup ref={attach} className="reference-input">
        <label className="reference-value">
          <Combobox.Input
            render={<Input />}
            name={`${name}-search`}
            data-name={name}
            aria-label={label}
            aria-description={query === null ? selected?.modelName : undefined}
            title={query === null ? selected?.label : undefined}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            onClick={(event) => {
              if (selected) event.currentTarget.select()
            }}
          />
          {query === null && selected?.modelName && (
            <span className="option-model-name" title={selected.modelName}>
              {selected.modelName}
            </span>
          )}
        </label>
        <Combobox.Clear
          aria-label={isSource ? t("清空来源", "Clear source") : t("清空参考来源", "Clear reference")}
          className="ghost"
        >
          <XIcon />
        </Combobox.Clear>
        <Combobox.Trigger
          aria-label={
            isSource ? t("展开来源列表", "Toggle source list") : t("展开参考列表", "Toggle reference list")
          }
          className="ghost"
        >
          <ChevronDownIcon />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal container={container}>
        {/* Keep viewport coordinates on the first frame so scrolling to the selection can't pan the dialog. */}
        <Combobox.Positioner
          positionMethod="fixed"
          anchor={anchor}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="isolate z-50"
        >
          <Combobox.Popup
            data-slot="combobox-content"
            className="flex flex-col overflow-hidden rounded-md border border-[var(--control)] bg-[var(--bg)] text-[var(--ink)] shadow-md"
          >
            <Combobox.Empty className="px-3 py-3 text-[var(--muted)] empty:hidden">{empty}</Combobox.Empty>
            <Combobox.List className="min-h-0 scroll-py-1 overflow-y-auto overscroll-contain p-1 empty:hidden">
              {(item: Option) => (
                <Combobox.Item
                  key={item.value}
                  value={item}
                  data-slot="combobox-item"
                  className="relative flex cursor-pointer items-center rounded-sm py-2 pr-9 pl-2 select-none data-highlighted:bg-[var(--hover)] data-selected:text-[var(--accent)]"
                >
                  <span className="min-w-0 wrap-anywhere">{item.label}</span>
                  {item.modelName && <span className="option-model-name">{item.modelName}</span>}
                  <Combobox.ItemIndicator className="absolute right-2">
                    <CheckIcon />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
            {total > limit && (
              <div className="border-t border-[var(--line)] px-3 py-2 text-[13px] text-[var(--muted)]">
                {t(
                  `显示 ${limit} / ${total.toLocaleString()} 项，继续输入可缩小范围`,
                  `Showing ${limit} of ${total.toLocaleString()}. Type to narrow results.`,
                )}
              </div>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
