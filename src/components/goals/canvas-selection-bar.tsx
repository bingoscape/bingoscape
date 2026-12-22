"use client"

import { useId } from "react"
import { Layers, SquareCheckBig, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { countSelected, type useCanvasSelection } from "./use-canvas-selection"

interface CanvasSelectionBarProps {
  selection: ReturnType<typeof useCanvasSelection>
  onGroup: () => void
}

/** Covers the summary while something is selected, so the canvas stays put. */
export function CanvasSelectionBar({
  selection: { selectedIds, groupingHint, clearByUser, barRef },
  onGroup,
}: CanvasSelectionBarProps) {
  const hintId = useId()
  if (selectedIds.length === 0) return null
  return (
    <div
      ref={barRef}
      role="group"
      aria-label="Selection"
      className="osrs-panel border-info! absolute inset-0 z-10 flex min-h-10 items-center gap-2.5 rounded-md border-2! pr-1.5 pl-3 whitespace-nowrap"
    >
      <SquareCheckBig
        aria-hidden="true"
        className="text-info size-[18px] shrink-0"
      />
      <span className="text-info shrink-0 font-medium">
        {countSelected(selectedIds.length)}
      </span>
      {groupingHint && (
        <span
          id={hintId}
          title={groupingHint}
          className="text-muted-foreground min-w-0 truncate text-xs"
        >
          {groupingHint}
        </span>
      )}
      <Button
        type="button"
        disabled={groupingHint !== null}
        aria-describedby={groupingHint ? hintId : undefined}
        className="ml-auto h-7"
        onClick={onGroup}
      >
        <Layers aria-hidden="true" />
        Group selected
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-7"
        onClick={clearByUser}
      >
        <X aria-hidden="true" />
        Clear
      </Button>
    </div>
  )
}
