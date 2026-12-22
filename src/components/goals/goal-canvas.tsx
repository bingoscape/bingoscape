"use client"

import { memo, useContext, useMemo, useRef, useState } from "react"
import { DndContext, DragOverlay } from "@dnd-kit/core"
import { ArrowLeft, Check, LoaderCircle, Minus, Plus } from "lucide-react"
import type { GoalTreeNode } from "@/app/actions/goal-groups"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { summarizeGoalCompletion } from "@/lib/goal-summary"
import { buildGoalTree } from "@/lib/goal-tree"
import { cn } from "@/lib/utils"
import type { Tile } from "@/types/model"
import {
  COLUMN_GAP,
  TILE_HEADER,
  TILE_PADDING,
  type ColumnRun,
} from "./canvas-columns"
import { listNodes } from "./canvas-moves"
import { AddMenu, EmptyTileActions } from "./canvas-controls"
import { CanvasNode, DROP_TARGET } from "./canvas-node"
import { CanvasOverlays } from "./canvas-overlays"
import { CanvasShortcuts } from "./canvas-shortcuts"
import { CanvasSelectionBar } from "./canvas-selection-bar"
import { CanvasStateContext, type CanvasState } from "./canvas-state"
import { CompletionSummary } from "./completion-summary"
import { GoalsEmptyState } from "./goals-empty-state"
import { useCanvasEdits } from "./use-canvas-edits"
import { useCanvasMoves, useItemFocus, type Move } from "./use-canvas-moves"
import { useCanvasSelection } from "./use-canvas-selection"
import { useCanvasView } from "./use-canvas-view"
import { useOptimisticTree } from "./use-optimistic-tree"

/** Distance of the dots on the surface at 100%. */
const DOT_GRID = 20

const NOT_MOVED: readonly string[] = []
/** dnd-kit would announce ids; the canvas has its own announcements. */
const SILENT = {
  announcements: {
    onDragStart: () => undefined,
    onDragOver: () => undefined,
    onDragEnd: () => undefined,
    onDragCancel: () => undefined,
  },
  screenReaderInstructions: { draggable: "" },
}

interface GoalCanvasProps {
  tile: Tile
  /** Back to the Board. */
  onBack: () => void
  /** Loads the page data again. */
  onRefresh: () => void
  /** Whether the Board has a Wise Old Man competition (feeds XP / Kills progress). */
  womLinked: boolean
  /** Opens the tracker settings, where the competition is linked. */
  onOpenTrackerSettings?: () => void
}

/**
 * One Tile's Goal tree as nested boxes on a surface that pans and zooms. Reads
 * the same tree as the list in the Goals tab. Render it with the Tile's id as
 * `key`, so that every Tile opens fitted into the view.
 */
export function GoalCanvas({
  tile,
  onBack,
  onRefresh,
  womLinked,
  onOpenTrackerSettings,
}: GoalCanvasProps) {
  const saved = useMemo(
    () => buildGoalTree(tile.goals, tile.goalGroups),
    [tile.goals, tile.goalGroups]
  )
  const { tree, isSaving, change } = useOptimisticTree(saved, onRefresh)
  const summary = summarizeGoalCompletion(tree)
  const viewRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const [started, setMove] = useState<Move | null>(null)
  // An item that is gone (deleted elsewhere) cannot be moved on.
  const move = useMemo(() => {
    const ids = listNodes(tree).map(({ node }) => node.id)
    return started?.ids.every((id) => ids.includes(id)) ? started : null
  }, [started, tree])
  const focus = useItemFocus(worldRef)
  const { focusElement } = focus
  const [announcement, announce] = useState("")
  const selection = useCanvasSelection(tree, {
    isMoving: move !== null,
    announce,
    focusTabStop: focus.focusTabStop,
  })
  const { selectedIds, toggle } = selection
  const edits = useCanvasEdits({ tileId: tile.id, tree, focusElement, change })
  const { editing, draft, actions, returnFocus } = edits
  const {
    columns,
    camera,
    zoomIn,
    zoomOut,
    fitToScreen,
    onZoomKey,
    panHandlers,
    ...pan
  } = useCanvasView(tree, {
    viewRef,
    worldRef,
    isFrozen: move !== null,
    onLayout: focus.restoreFocus,
    onBackgroundClick: selection.clearByUser,
  })
  const {
    marker,
    tabStopId,
    isFocusInside,
    placeText,
    movedName,
    pickUp,
    finishAnimations,
    chipAtPointer,
    keyHandlers,
    dndProps,
  } = useCanvasMoves({
    tileId: tile.id,
    tree,
    viewRef,
    worldRef,
    camera,
    ...pan,
    focus,
    move,
    setMove,
    selection,
    announce,
    change,
    edits: actions,
  })
  const movedIds = move?.ids ?? NOT_MOVED
  const dropParentId = move?.place?.parentId
  // Kept while panning and zooming, which then do not render the tree again.
  const state = useMemo<CanvasState>(
    () => ({
      movedIds,
      selectedIds,
      dropParentId,
      tabStopId,
      isFocusInside,
      onPickUp: pickUp,
      onFocusItem: focusElement,
      onToggleSelected: toggle,
      editing,
      draft,
      actions,
      returnFocus,
    }),
    [
      movedIds,
      selectedIds,
      dropParentId,
      tabStopId,
      isFocusInside,
      pickUp,
      focusElement,
      toggle,
      editing,
      draft,
      actions,
      returnFocus,
    ]
  )
  const { x, y, zoom } = camera ?? { x: 0, y: 0, zoom: 1 }
  const dots = DOT_GRID * zoom

  return (
    <DndContext {...dndProps} accessibility={SILENT}>
      <section
        aria-label={`Goal canvas: ${tile.title}`}
        className="flex min-h-0 flex-1 flex-col gap-2"
      >
        <div className="flex min-w-0 items-center gap-3">
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            Back to board
          </Button>
          <h3 className="osrs-heading min-w-0 truncate text-base">
            Goals: {tile.title}
          </h3>
          <span
            role="status"
            className="text-muted-foreground ml-auto flex shrink-0 items-center gap-1.5 text-xs"
          >
            {isSaving ? (
              <>
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
                Saving...
              </>
            ) : (
              <>
                <Check aria-hidden="true" className="size-3.5" />
                All changes saved
              </>
            )}
          </span>
        </div>

        <div className="relative">
          {summary && <CompletionSummary text={summary} />}
          <CanvasSelectionBar
            selection={selection}
            onGroup={() => {
              actions.groupItems(selectedIds)
              selection.clear()
            }}
          />
          {move?.by === "keyboard" && (
            <div className="osrs-panel border-ring! absolute inset-0 z-10 flex min-h-10 items-center gap-2.5 rounded-md border-2! px-3 whitespace-nowrap">
              <p className="min-w-0 truncate">
                Moving <strong>{movedName}</strong>: {placeText}
              </p>
              <p className="ml-auto shrink-0 text-xs">
                <Key>↑</Key> <Key>↓</Key> choose <Key>Space</Key> drop{" "}
                <Key>Esc</Key> cancel
              </p>
            </div>
          )}
        </div>
        <p
          aria-live="assertive"
          data-testid="canvas-announcement"
          className="sr-only"
        >
          {announcement}
        </p>

        <div
          ref={viewRef}
          onKeyDown={onZoomKey}
          className="osrs-panel-inset relative min-h-0 flex-1 overflow-clip"
        >
          <div
            // The items have keys of their own, which a screen reader would
            // otherwise keep for itself.
            role="application"
            aria-label="Goals and groups"
            {...panHandlers}
            {...keyHandlers}
            onPointerDownCapture={finishAnimations}
            className="absolute inset-0 cursor-grab touch-none bg-[radial-gradient(circle,hsl(var(--muted-foreground)/0.34)_1px,transparent_1.4px)] select-none active:cursor-grabbing"
            style={{
              backgroundSize: `${dots}px ${dots}px`,
              backgroundPosition: `${x}px ${y}px`,
            }}
          >
            <div
              ref={worldRef}
              data-canvas-world
              className={cn(
                "absolute top-0 left-0 w-min origin-top-left",
                !camera && "invisible"
              )}
              style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}
            >
              <CanvasStateContext value={state}>
                <TileBox title={tile.title} tree={tree} columns={columns} />
              </CanvasStateContext>
            </div>
          </div>
          {marker && (
            <div
              data-testid="drop-marker"
              style={marker}
              className="bg-ring pointer-events-none absolute shadow-[0_0_0_1px_black]"
            />
          )}

          <CanvasShortcuts className="absolute bottom-3 left-3" />
          <div className="osrs-panel absolute right-3 bottom-3 flex items-center rounded-md p-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={zoomOut}
            >
              <Minus aria-hidden="true" />
              <span className="sr-only">Zoom out</span>
            </Button>
            <span className="w-[46px] text-center text-xs tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={zoomIn}
            >
              <Plus aria-hidden="true" />
              <span className="sr-only">Zoom in</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8"
              onClick={fitToScreen}
            >
              Fit to screen
            </Button>
          </div>
        </div>
      </section>
      <DragOverlay
        dropAnimation={null}
        modifiers={[chipAtPointer]}
        className="pointer-events-none"
        style={{ width: "auto", height: "auto" }}
      >
        {move?.by === "pointer" && (
          <div className="osrs-panel w-max max-w-[280px] rounded-md px-2.5 py-1.5 text-sm shadow-[3px_3px_0_rgb(0_0_0/0.7)]">
            <strong className="block wrap-anywhere">{movedName}</strong>
            <span className="text-muted-foreground block text-xs">
              {placeText}
            </span>
          </div>
        )}
      </DragOverlay>
      <CanvasOverlays
        tileId={tile.id}
        tree={tree}
        edits={edits}
        elementOf={focus.elementOf}
        onRefresh={onRefresh}
        womLinked={womLinked}
        onOpenTrackerSettings={onOpenTrackerSettings}
      />
    </DndContext>
  )
}

function Key({ children }: { children: string }) {
  return (
    <kbd className="border-muted-foreground/60 rounded-sm border px-1.5 font-sans font-semibold">
      {children}
    </kbd>
  )
}

interface TileBoxProps {
  title: string
  tree: readonly GoalTreeNode[]
  columns: readonly ColumnRun[]
}

/** The Tile with its columns. Memoized: panning and zooming do not change it. */
const TileBox = memo(function TileBox({ title, tree, columns }: TileBoxProps) {
  // Items that were just added are in no column until they are measured, which
  // they can only be once drawn, so the last column takes all the rest.
  const isTarget = useContext(CanvasStateContext).dropParentId === null
  const runs = columns.length > 0 ? columns : [{ start: 0, end: 0 }]

  return (
    <div
      className={cn("osrs-panel rounded-md text-sm", isTarget && DROP_TARGET)}
    >
      <div
        style={{
          height: TILE_HEADER,
          paddingInline: TILE_PADDING,
        }}
        className="flex items-center gap-2.5 pt-3 contain-inline-size"
      >
        <h4 title={title} className="osrs-heading min-w-0 truncate text-base">
          {title}
        </h4>
        <Badge variant="outline" className="shrink-0">
          All required
        </Badge>
        {tree.length > 0 && (
          <AddMenu
            parentId={null}
            parentName="the top level"
            className="ml-auto"
          />
        )}
      </div>
      <div
        style={{
          gap: COLUMN_GAP,
          padding: TILE_PADDING,
          paddingTop: COLUMN_GAP,
        }}
        className="flex min-w-[300px] items-start"
      >
        {tree.length === 0 ? (
          <div className="w-[420px]">
            <GoalsEmptyState canManage>
              <EmptyTileActions />
            </GoalsEmptyState>
          </div>
        ) : (
          runs.map(({ start, end }, i) => (
            <div
              key={i}
              data-canvas-column
              style={{ gap: COLUMN_GAP }}
              className="flex flex-col"
            >
              {tree
                .slice(start, i === runs.length - 1 ? undefined : end)
                .map((node) => (
                  <CanvasNode key={node.id} node={node} />
                ))}
            </div>
          ))
        )}
      </div>
    </div>
  )
})
