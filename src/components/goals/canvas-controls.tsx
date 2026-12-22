"use client"

import { useContext, useLayoutEffect, useRef, useState } from "react"
import type { ComponentProps, FocusEvent, RefObject } from "react"
import {
  ClipboardList,
  Layers,
  Pencil,
  Plus,
  Target,
  Trash2,
} from "lucide-react"
import type { GoalGroup } from "@/app/actions/goal-groups"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { toast } from "@/hooks/use-toast"
import { validateGroupNumber } from "@/lib/goal-validation"
import {
  formatNumber,
  parseTargetInput,
  validateNumberInput,
} from "@/lib/number-input"
import { cn } from "@/lib/utils"
import { CanvasStateContext } from "./canvas-state"
import { GroupOperatorControl } from "./group-operator-control"
import { controlKey, type Draft } from "./use-canvas-edits"

/** Tab goes on from an item to its controls, and to those of no other item. */
const useControlTabIndex = (itemId: string) => {
  const { tabStopId, isFocusInside } = useContext(CanvasStateContext)
  return isFocusInside && itemId === tabStopId ? 0 : -1
}

const HEADER_BUTTON =
  "hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"

function DeleteButton({ id, label }: { id: string; label: string }) {
  const { actions } = useContext(CanvasStateContext)
  return (
    <IconButton
      data-control={controlKey("delete", id)}
      tabIndex={useControlTabIndex(id)}
      aria-label={label}
      onClick={() => actions.open({ kind: "delete", id }, id)}
      className="text-danger hover:text-danger"
    >
      <Trash2 aria-hidden="true" className="size-3.5!" />
    </IconButton>
  )
}

function IconButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="ghost"
      className={cn(
        "size-[26px] shrink-0 cursor-pointer p-0 pointer-coarse:min-h-0",
        className
      )}
      {...props}
    />
  )
}

/** Name, operator, number and delete button in the header of a group. */
export function GroupControls({ group }: { group: GoalGroup }) {
  const { editing, draft, actions, onFocusItem } =
    useContext(CanvasStateContext)
  const { id, logicalOperator: operator, minRequiredGoals } = group
  const name = group.name || "Group"
  const tabIndex = useControlTabIndex(id)
  const open = editing?.id === id ? editing.kind : null

  const saveName = (text: string) => {
    const next = text.trim() || null
    if (next !== (group.name || null)) actions.updateGroup(id, { name: next })
    return true
  }
  const saveNumber = (text: string) => {
    const error = validateNumberInput(text, validateGroupNumber)
    const next = parseTargetInput(text)
    if (error !== null || next === null) {
      toast({
        title: "Number not changed",
        description: error,
        variant: "destructive",
      })
      return false
    }
    if (next !== minRequiredGoals)
      actions.updateGroup(id, { minRequiredGoals: next })
    return true
  }

  return (
    <>
      {open === "name" ? (
        <InlineField
          key="name"
          draft={draft}
          onType={actions.keepDraft}
          onSave={saveName}
          onClose={() => actions.close("name")}
          onDone={() => onFocusItem(id)}
          aria-label="Group name"
          placeholder="Group name (optional)"
          className="w-0 min-w-0 flex-1"
        />
      ) : (
        <button
          type="button"
          data-control={controlKey("name", id)}
          tabIndex={tabIndex}
          title={name}
          aria-label={`Rename group: ${name}`}
          onClick={() => actions.editText("name", id, group.name ?? "")}
          className={cn(
            HEADER_BUTTON,
            "mr-auto min-w-0 cursor-text truncate px-1 py-0.5 text-left font-semibold"
          )}
        >
          {name}
        </button>
      )}
      <GroupOperatorControl
        operator={operator}
        hasSufficientRights
        onChange={(logicalOperator) =>
          actions.updateGroup(id, { logicalOperator })
        }
        open={open === "operator"}
        onOpenChange={(isOpen) =>
          isOpen
            ? actions.open({ kind: "operator", id })
            : actions.close("operator")
        }
        triggerProps={{
          "data-control": controlKey("operator", id),
          tabIndex,
          className: "h-[26px] shrink-0 cursor-pointer py-0",
        }}
      />
      {operator !== "AND" &&
        (open === "number" ? (
          <InlineField
            key="number"
            draft={draft}
            onType={actions.keepDraft}
            onSave={saveNumber}
            onClose={() => actions.close("number")}
            onDone={() => onFocusItem(id)}
            aria-label={
              operator === "SUM" ? "Group target" : "Minimum required goals"
            }
            inputMode="numeric"
            className="w-[92px] shrink-0"
          />
        ) : (
          <button
            type="button"
            data-control={controlKey("number", id)}
            tabIndex={tabIndex}
            title={
              operator === "SUM"
                ? "Edit group target"
                : "Edit minimum required goals"
            }
            onClick={() =>
              actions.editText("number", id, String(minRequiredGoals))
            }
            className={cn(
              HEADER_BUTTON,
              "osrs-panel-inset h-[26px] shrink-0 cursor-text px-1.5 text-[11px] font-semibold whitespace-nowrap"
            )}
          >
            {operator === "SUM" ? "Target" : "Min"}:{" "}
            {formatNumber(minRequiredGoals)}
          </button>
        ))}
      <DeleteButton id={id} label={`Delete group: ${name}`} />
    </>
  )
}

interface InlineFieldProps extends Omit<
  ComponentProps<typeof Input>,
  "onSave" | "ref"
> {
  /** The text outlives this field, which is mounted again with its item. */
  draft: RefObject<Draft>
  onType: (draft: Draft) => void
  /** Whether the text is acceptable. */
  onSave: (text: string) => boolean
  onClose: () => void
  /** After Enter or Escape: the focus has to go somewhere. */
  onDone: () => void
}

/** Text edited in place: Enter and leaving it save, Escape does not. */
function InlineField({
  draft,
  onType,
  onSave,
  onClose,
  onDone,
  className,
  ...props
}: InlineFieldProps) {
  const ref = useRef<HTMLInputElement>(null)
  const isDone = useRef(false)
  const [isInvalid, setIsInvalid] = useState(false)

  useLayoutEffect(() => {
    const input = ref.current
    if (!input) return
    const { text, start, end } = draft.current
    input.value = text
    input.focus({ preventScroll: true })
    input.setSelectionRange(start, end)
  }, [draft])

  const remember = () => {
    const { value, selectionStart, selectionEnd } = ref.current!
    onType({
      text: value,
      start: selectionStart ?? value.length,
      end: selectionEnd ?? value.length,
    })
  }
  const finish = () => {
    isDone.current = true
    onClose()
    onDone()
  }

  return (
    <Input
      {...props}
      ref={ref}
      autoComplete="off"
      aria-invalid={isInvalid}
      onChange={() => {
        remember()
        setIsInvalid(false)
      }}
      onSelect={remember}
      onKeyDown={(event) => {
        if (event.key === "Escape") finish()
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return
        event.preventDefault()
        if (onSave(event.currentTarget.value)) finish()
        else setIsInvalid(true)
      }}
      onBlur={(event: FocusEvent<HTMLInputElement>) => {
        // Not when only the window lost the focus.
        if (isDone.current || document.activeElement === event.target) return
        isDone.current = true
        onSave(event.target.value)
        onClose()
      }}
      className={cn(
        "h-7 cursor-text px-1.5 text-sm select-text pointer-coarse:min-h-0",
        isInvalid && "border-danger focus-visible:ring-danger",
        className
      )}
    />
  )
}

/** Edit and delete, over the right end of a Goal card. */
export function GoalControls({ id, label }: { id: string; label: string }) {
  const { movedIds, actions } = useContext(CanvasStateContext)
  const tabIndex = useControlTabIndex(id)
  if (movedIds.length > 0) return null
  return (
    <span className="bg-card pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 opacity-0 group-focus-within/card:pointer-events-auto group-focus-within/card:opacity-100 group-hover/card:pointer-events-auto group-hover/card:opacity-100">
      <IconButton
        data-control={controlKey("edit", id)}
        tabIndex={tabIndex}
        aria-label={`Edit goal: ${label}`}
        onClick={() => actions.open({ kind: "goal", id }, id)}
      >
        <Pencil aria-hidden="true" className="size-3.5!" />
      </IconButton>
      <DeleteButton id={id} label={`Delete goal: ${label}`} />
    </span>
  )
}

interface AddMenuProps {
  /** `null` adds to the top level of the Tile. */
  parentId: string | null
  parentName: string
  className?: string
}

/** "+ Add": a Goal, a group or several Goals, at the end of the parent. */
export function AddMenu({ parentId, parentName, className }: AddMenuProps) {
  const { editing, actions, returnFocus } = useContext(CanvasStateContext)
  const itemTabIndex = useControlTabIndex(parentId ?? "")
  const key = controlKey("add", parentId)

  return (
    // Not modal: that would hold the focus which the next step takes.
    <DropdownMenu
      modal={false}
      open={editing?.kind === "menu" && editing.id === parentId}
      onOpenChange={(isOpen) =>
        isOpen
          ? actions.open({ kind: "menu", id: parentId }, key)
          : actions.close("menu")
      }
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-control={key}
          tabIndex={parentId === null ? 0 : itemTabIndex}
          aria-label={`Add to ${parentName}`}
          className={cn(
            HEADER_BUTTON,
            "text-primary flex shrink-0 cursor-pointer items-center gap-1.5 px-2 py-1.5 text-[13px] font-medium",
            className
          )}
        >
          <Plus aria-hidden="true" className="size-4" />
          Add
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[250px]"
        onCloseAutoFocus={returnFocus}
      >
        <AddMenuItem
          Icon={Target}
          label="Goal"
          hint="Item, XP / Kills or other"
          onSelect={() => actions.open({ kind: "quick-add", id: parentId })}
        />
        <AddMenuItem
          Icon={Layers}
          label="Group"
          hint="An empty AND group"
          onSelect={() => actions.addGroup(parentId)}
        />
        <AddMenuItem
          Icon={ClipboardList}
          label="Several goals"
          hint="Pick many or paste a list"
          onSelect={() => actions.openDrawer(parentId)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

interface AddMenuItemProps {
  Icon: typeof Target
  label: string
  hint: string
  onSelect: () => void
}

function AddMenuItem({ Icon, label, hint, onSelect }: AddMenuItemProps) {
  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon aria-hidden="true" />
      <span>
        {label}
        <span className="text-muted-foreground block text-xs in-data-highlighted:text-inherit">
          {hint}
        </span>
      </span>
    </DropdownMenuItem>
  )
}

/** The two ways to start on a Tile without Goals. */
export function EmptyTileActions() {
  const { actions } = useContext(CanvasStateContext)
  const key = controlKey("add", null)
  return (
    <div className="mt-3 flex gap-2">
      <Button
        type="button"
        size="sm"
        data-control={key}
        onClick={() => actions.open({ kind: "quick-add", id: null }, key)}
      >
        Add goal
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => actions.addGroup(null)}
      >
        Create Group
      </Button>
    </div>
  )
}
