// Adapted from shadcn/ui (new-york-v4). See docs/shadcn-license.md.
import { useCallback, useState, type ComponentProps, type ReactElement, type ReactNode } from "react"
import * as SelectPrimitive from "@radix-ui/react-select"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react"
import { twMerge } from "tailwind-merge"

export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={twMerge(
        "h-9 w-full min-w-0 rounded-md border border-[var(--control)] bg-transparent px-3 py-1 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-red-600",
        className,
      )}
      {...props}
    />
  )
}

export const TooltipProvider = TooltipPrimitive.Provider

export function Tooltip({ text, children }: { text: string; children: ReactElement }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          data-slot="tooltip-content"
          sideOffset={5}
          collisionPadding={8}
          className="z-50 max-w-80 rounded-md bg-[var(--ink)] px-3 py-1.5 text-[13px] text-[var(--bg)] [overflow-wrap:anywhere]"
        >
          {text}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

function SelectContent({
  children,
  container,
}: {
  children: ReactNode
  container: HTMLDialogElement | null
}) {
  return (
    <SelectPrimitive.Portal container={container}>
      <SelectPrimitive.Content
        data-slot="select-content"
        position="popper"
        align="end"
        sideOffset={4}
        collisionPadding={8}
        className="relative overflow-hidden rounded-md border border-[var(--control)] bg-[var(--bg)] text-[var(--ink)] shadow-md"
      >
        <SelectPrimitive.ScrollUpButton className="flex cursor-default justify-center py-1">
          <ChevronUpIcon />
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="w-full p-1">
          <SelectPrimitive.Group>{children}</SelectPrimitive.Group>
        </SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="flex cursor-default justify-center py-1">
          <ChevronDownIcon />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

type Choice = { value: string; label: string; disabled?: boolean }

// Prefix every key so the empty choice and user-defined IDs such as "all" stay distinct.
function SelectItem({ value, label, disabled }: Choice) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      value={":" + value}
      disabled={disabled}
      className="relative flex w-full cursor-default select-none items-center gap-2 rounded-sm py-2 pr-9 pl-2 text-[14px] outline-hidden data-[disabled]:opacity-50 data-[highlighted]:bg-[var(--hover)]"
    >
      <SelectPrimitive.ItemText>{label}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2">
        <CheckIcon />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  )
}

export function Select({
  name,
  label,
  value,
  options,
  emptyLabel,
  placeholder,
  onChange,
  disabled,
  icon,
  className,
}: {
  name: string
  label: string
  value: string
  options: Record<string, string> | readonly (string | Choice)[]
  emptyLabel?: string
  placeholder?: string
  onChange: (value: string) => void
  disabled?: boolean
  icon?: ReactNode
  className?: string
}) {
  // A modal <dialog> makes portals on document.body inert. Keep its menus in the same top layer.
  const [container, setContainer] = useState<HTMLDialogElement | null>(null)
  const trigger = useCallback(
    (node: HTMLButtonElement | null) => setContainer(node?.closest("dialog") ?? null),
    [],
  )
  const items: readonly (string | Choice)[] = Array.isArray(options)
    ? options
    : Object.entries(options).map(([value, label]) => ({ value, label }))
  return (
    <SelectPrimitive.Root
      disabled={disabled}
      value={!value && placeholder ? "" : ":" + value}
      onValueChange={(key) => onChange(key.slice(1))}
    >
      <SelectPrimitive.Trigger
        ref={trigger}
        data-slot="select-trigger"
        data-name={name}
        aria-label={label}
        className={twMerge(
          "flex min-h-9 min-w-0 items-center justify-between gap-2 rounded-md px-2 text-[13px] whitespace-nowrap hover:bg-[var(--hover)] data-[state=open]:bg-[var(--hover)]",
          className,
        )}
      >
        {icon}
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon asChild>
          <ChevronDownIcon className="opacity-70" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectContent container={container}>
        {emptyLabel && <SelectItem value="" label={emptyLabel} />}
        {items.map((item) =>
          typeof item === "string" ? (
            <SelectItem key={item} value={item} label={item} />
          ) : (
            <SelectItem key={item.value} {...item} />
          ),
        )}
      </SelectContent>
    </SelectPrimitive.Root>
  )
}
