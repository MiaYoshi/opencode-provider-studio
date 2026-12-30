import { createContext, useContext, type ReactNode } from "react"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Modifier,
} from "@dnd-kit/core"
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical } from "lucide-react"
import { useText } from "./language.ts"

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 })
const Handle = createContext<ReactNode>(null)

export function SortList({
  ids,
  move,
  children,
}: {
  ids: string[]
  move: (from: string, to: string) => void
  children: ReactNode
}) {
  const t = useText()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[vertical]}
      accessibility={{
        screenReaderInstructions: {
          draggable: t(
            "按空格开始排序，使用上下方向键移动，再按空格放下，Esc 取消。",
            "Press Space to start sorting, use the arrow keys to move, Space to drop, or Escape to cancel.",
          ),
        },
        announcements: {
          onDragStart: ({ active }) => t(`开始移动 ${active.id}`, `Moving ${active.id}`),
          onDragOver: ({ over }) =>
            over
              ? t(`第 ${ids.indexOf(String(over.id)) + 1} 位`, `Position ${ids.indexOf(String(over.id)) + 1}`)
              : undefined,
          onDragEnd: ({ active, over }) =>
            over
              ? t(
                  `${active.id} 放在第 ${ids.indexOf(String(over.id)) + 1} 位`,
                  `${active.id} dropped at position ${ids.indexOf(String(over.id)) + 1}`,
                )
              : t("已取消排序", "Sorting cancelled"),
          onDragCancel: () => t("已取消排序", "Sorting cancelled"),
        },
      }}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) move(String(active.id), String(over.id))
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

export function SortRow({
  id,
  provider = false,
  disabled,
  children,
}: {
  id: string
  provider?: boolean
  disabled: boolean
  children: ReactNode
}) {
  const t = useText()
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging, items } =
    useSortable({ id, disabled })
  const title = provider
    ? t(`拖动排序供应商 ${id}`, `Reorder provider ${id}`)
    : t(`拖动排序模型 ${id}`, `Reorder model ${id}`)
  const Row = provider ? "div" : "tr"
  const handle =
    items.length > 1 ? (
      <button
        type="button"
        className="sort-handle"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        disabled={disabled}
        aria-label={title}
        title={title}
      >
        <GripVertical aria-hidden="true" />
      </button>
    ) : null
  return (
    <Row
      ref={setNodeRef}
      className={provider ? "provider-row" : "model-row"}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <Handle.Provider value={handle}>{children}</Handle.Provider>
    </Row>
  )
}

export function SortHandle() {
  return useContext(Handle)
}
