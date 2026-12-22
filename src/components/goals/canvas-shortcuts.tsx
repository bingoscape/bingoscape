"use client"

import { Keyboard } from "lucide-react"
import {
  ShortcutList,
  type Shortcut,
} from "@/components/event-workspace/shortcuts-help"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

/** The keys are handled in `use-canvas-moves.ts` and `use-canvas-view.ts`. */
const SHORTCUTS: Shortcut[] = [
  { keys: ["←", "↑", "↓", "→"], label: "Move between goals and groups" },
  { keys: ["Home", "End"], label: "First / last goal or group" },
  { keys: ["Tab"], label: "Buttons of the focused item" },
  { keys: ["Enter"], label: "Edit goal, or rename group" },
  { keys: ["M"], label: "Pick up; arrows choose a place, Space drops" },
  { keys: ["Space"], label: "Select or unselect" },
  { keys: ["A"], label: "Add to this group" },
  { keys: ["Delete"], label: "Delete" },
  { keys: ["Esc"], label: "Cancel a move, or clear the selection" },
  { keys: ["+", "−", "0"], label: "Zoom in, zoom out, fit" },
  { keys: ["Drag background"], label: "Pan (or scroll)" },
  { keys: ["Ctrl/⌘", "wheel"], label: "Zoom at the pointer" },
  { keys: ["Ctrl/⌘/Shift", "click"], label: "Select several" },
]

export function CanvasShortcuts({ className }: { className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={className}>
          <Keyboard aria-hidden="true" />
          Shortcuts
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        aria-label="Canvas shortcuts"
        className="max-h-(--radix-popover-content-available-height) w-96 overflow-y-auto"
      >
        <h4 className="osrs-heading text-foreground mb-2 text-sm">
          Canvas shortcuts
        </h4>
        <ShortcutList shortcuts={SHORTCUTS} />
      </PopoverContent>
    </Popover>
  )
}
