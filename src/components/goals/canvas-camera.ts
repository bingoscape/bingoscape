import { VIEW_MARGIN_X, VIEW_MARGIN_Y, type Size } from "./canvas-columns"
import type { Point } from "./canvas-drop"

export const MIN_ZOOM = 0.4
const MAX_ZOOM = 1.5

/** Where the canvas is in the view: moved by `x`, `y` screen px, then scaled. */
export interface Camera extends Point {
  zoom: number
}

/** Zooms while the point of the canvas under `at` (px in the view) stays put. */
export function zoomAt(camera: Camera, zoom: number, at: Point): Camera {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
  const factor = next / camera.zoom
  return {
    zoom: next,
    x: at.x - (at.x - camera.x) * factor,
    y: at.y - (at.y - camera.y) * factor,
  }
}

/**
 * Centres the Tile (unscaled size) in the view as large as it fits, at most at
 * 100%. What does not fit at `minZoom` starts at its top left corner.
 */
export function fitCamera(tile: Size, view: Size, minZoom: number): Camera {
  const zoom = Math.min(
    1,
    Math.max(
      minZoom,
      Math.min(
        (view.width - VIEW_MARGIN_X) / tile.width,
        (view.height - VIEW_MARGIN_Y) / tile.height
      )
    )
  )
  const margin = VIEW_MARGIN_X / 2
  const bottom = VIEW_MARGIN_Y - margin
  return {
    zoom,
    x: Math.max(margin, (view.width - tile.width * zoom) / 2),
    y: Math.max(
      margin,
      (view.height + margin - bottom - tile.height * zoom) / 2
    ),
  }
}

/** Space kept between a revealed place and the edge of the view. */
const REVEAL_MARGIN = 30
/** Same at the bottom, where the buttons would hide it. */
const REVEAL_MARGIN_BOTTOM = VIEW_MARGIN_Y - VIEW_MARGIN_X / 2

/** Pans just far enough to show a part of the canvas (unscaled, in the Tile). */
export function revealPlace(
  camera: Camera,
  place: Point & Size,
  view: Size
): Camera {
  // 0 while it is in view. What is larger than the view shows its start.
  const shift = (
    start: number,
    size: number,
    available: number,
    margin = REVEAL_MARGIN
  ) => {
    const toEnd = Math.min(0, available - margin - (start + size))
    return Math.max(toEnd, REVEAL_MARGIN - start)
  }
  const { x, y, zoom } = camera
  return {
    zoom,
    x: x + shift(x + place.x * zoom, place.width * zoom, view.width),
    y:
      y +
      shift(
        y + place.y * zoom,
        place.height * zoom,
        view.height,
        REVEAL_MARGIN_BOTTOM
      ),
  }
}
