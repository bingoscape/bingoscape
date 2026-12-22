# Goal canvas

The Goal canvas shows and edits **one Tile's** Goal tree as nested boxes on a surface that pans and zooms. It is optional: the list in the Goals tab stays the default, and both show the same tree. Terms are in `CONTEXT.md`.

- **URL:** `?tile=<id>&view=canvas` on the Event page. Only for `board:manage` and windows at least 1024 px wide; everybody else gets the Board (`showCanvas` in `event-workspace.tsx`).
- **Nothing of its own is stored.** The layout is worked out from the tree every time.
- **No undo and no live sync.** Two managers editing the same Tile: the last change wins.

## Where things are

In `src/components/goals/`:

| File                                                      | What it does                                                   |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| `goal-canvas.tsx`                                         | Puts everything together; the Tile box with its columns        |
| `canvas-node.tsx`, `canvas-controls.tsx`                  | A Goal card or a group, and the controls in it                 |
| `canvas-overlays.tsx`                                     | Popovers, delete dialog and drawer, outside the zoomed element |
| `canvas-selection-bar.tsx`, `canvas-shortcuts.tsx`        | The bar for a selection, the list of shortcuts                 |
| `use-canvas-view.ts`                                      | Columns, pan, zoom, layout animation                           |
| `use-canvas-moves.ts`                                     | Dragging, keyboard, focus                                      |
| `use-canvas-edits.ts`, `use-canvas-selection.ts`          | What is open for editing, what is selected                     |
| `use-optimistic-tree.ts`                                  | Shows changes at once and saves them                           |
| `canvas-columns.ts`, `canvas-drop.ts`, `canvas-camera.ts` | Pure geometry                                                  |
| `canvas-moves.ts`, `canvas-edits.ts`                      | Pure changes of the tree                                       |

The server actions are in `src/app/actions/goal-groups.ts`. `placeGoalItems` saves every move of the canvas and of the list, `groupGoalItems` saves "Group selected". Both change everything or nothing.

## Order

Goals and groups under one parent share one `orderIndex` sequence. Old rows can have equal numbers; `childrenOf` in `src/lib/goal-tree.ts` then puts groups first, then the older row. Always read the tree through it, so that the place a browser computes is the place the server uses.

An `index` in a move never counts the moved items: take them out, then insert them there.

## Saving a change

Every change goes through `change({ apply, save, failure })` of `useOptimisticTree`:

- **`apply` runs many times**, also on newer page data and after an earlier change failed. It must be pure, find items by id, and return the tree unchanged when there is nothing to do (any more).
- **`save` gets the tree the server has by then.** Work out indexes from that tree, not from the one on screen (`followPlace` does it for moves).
- Saves run one after another. After the last one the page is refreshed once. Do not call `router.refresh()` and do not show a success toast.
- A failed change is taken out and a toast explains. Later changes stay.
- **New items get their id in the browser** and the server stores it, so that they can be edited and moved before they are saved.
- Do not mix transition updates and normal updates in one state. React then reruns the updaters on every render, and the layout effects loop. That is why `absorbed` is a state of its own.

## Layout

- **Constants must match the CSS.** `COLUMN_GAP`, `TILE_*` (`canvas-columns.ts`), `GROUP_GAP` and `GROUP_PADDING_X` (`canvas-drop.ts`) are used as inline styles, so changing them is safe. `GROUP_HEADER` is the header (`h-10`) plus the top border (3 px) of a group in `canvas-node.tsx`, and has to be changed along with them.
- **A name must never set a width.** Headers use `contain-inline-size`, so renaming a group does not move anything.
- The number of columns is chosen on opening, on "Fit to screen" and when the window width changes. In between it only grows. Nothing is laid out again during a drag.
- An item that changes its column or parent is mounted again and loses its state. Keep such state above the items, as `useCanvasEdits` does.

## Dragging

`@dnd-kit` only starts and ends a drag and draws the chip at the pointer. Its collision detection is not used: it works with old rectangles after a pan or zoom during a drag. Instead, `findDropPosition` reads all rectangles fresh from the screen on every move. For the same reason the pointer's position comes from our own listeners, because `delta` in `onDragEnd` can be behind.

## Keyboard and screen readers

- The tree is one tab stop. The controls of an item can be reached with Tab only while the focus is in that item, so new controls need `useControlTabIndex`.
- Keys are handled in `use-canvas-moves.ts` (items) and `use-canvas-view.ts` (zoom). Add new ones to `canvas-shortcuts.tsx` and to `aria-keyshortcuts` in `canvas-node.tsx`.
- The surface has `role="application"`, so that a screen reader passes the keys on. All an item has to say must therefore be in its `aria-label`.
- Moves and selections are announced through `announce` in `goal-canvas.tsx`.

## Tests

- Component tests: `goal-canvas*.test.tsx`. `canvas-page.tsx` has the page, the helpers and a small fake layout, as jsdom has none.
- In a real browser: `npm run test:e2e -- tests/goal-canvas.spec.ts`.
