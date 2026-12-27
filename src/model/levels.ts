import type { Level, Rect, Room } from './types'

/*
 * Floor heights. A level's `elevation` is its floor number (0 ground, 1 first floor, ...), which also decides the floor it
 * is drawn at when no height is given: FLOOR_H (2.8 m) per floor number. `Level.height` (optional, metres) overrides the
 * distance from this level's floor to the floor of the level above, so floors can have their own storey height (3.2 m,
 * 2.5 m, ...) and neighbours can sit closer or further apart than one floor number. Plans without `height` and with
 * elevations 0, 1, 2 keep exactly their old positions; a gap of 0.5 or 2 floor numbers keeps (diff * FLOOR_H).
 */

/** Default height between levels (wall 2.6 + slab 0.2): lower levels are drawn this far down in the scene. */
export const FLOOR_H = 2.8

/** Storey height of a level (distance from its floor to the floor above): Level.height when set, else 2.8 m. */
export function levelHeight(level: Pick<Level, 'height'>): number {
  const h = level.height
  return typeof h === 'number' && Number.isFinite(h) && h > 0 ? h : FLOOR_H
}

/** Levels ordered from the lowest floor up (same elevation keeps the plan order). */
export function levelsUp(levels: Level[]): Level[] {
  return levels
    .map((l, i) => ({ l, i }))
    .sort((a, b) => (a.l.elevation ?? 0) - (b.l.elevation ?? 0) || a.i - b.i)
    .map((x) => x.l)
}

/**
 * Floor height (world y) of every level. The lowest level sits at elevation * FLOOR_H (as before); every level above
 * sits one storey height over the one below: the lower level's `height` when set, else (elevation difference) * FLOOR_H.
 */
export function levelYMap(levels: Level[]): Map<string, number> {
  const out = new Map<string, number>()
  const up = levelsUp(levels)
  let y = 0
  up.forEach((l, i) => {
    const e = l.elevation ?? 0
    if (i === 0) y = e * FLOOR_H
    else {
      const prev = up[i - 1]
      const de = e - (prev.elevation ?? 0)
      if (de > 0) y += prev.height != null && Number.isFinite(prev.height) && prev.height > 0 ? prev.height : de * FLOOR_H
    }
    out.set(l.id, y)
  })
  return out
}

/** Floor height (world y) of one level; falls back to elevation * FLOOR_H when the level is not in the plan. */
export function levelY(levels: Level[], level: Pick<Level, 'id' | 'elevation' | 'height'> | null | undefined): number {
  if (!level) return 0
  const y = levelYMap(levels).get(level.id)
  return y ?? (level.elevation ?? 0) * FLOOR_H
}

/** The next level above (by elevation order), or null for the top floor. */
export function levelAbove(levels: Level[], level: Pick<Level, 'id' | 'elevation'>): Level | null {
  const up = levelsUp(levels)
  const i = up.findIndex((l) => l.id === level.id)
  return i >= 0 && i + 1 < up.length ? up[i + 1] : null
}

/** The next level below (by elevation order), or null for the lowest floor. */
export function levelBelow(levels: Level[], level: Pick<Level, 'id' | 'elevation'>): Level | null {
  const up = levelsUp(levels)
  const i = up.findIndex((l) => l.id === level.id)
  return i > 0 ? up[i - 1] : null
}

/**
 * Height a flight of stairs on this level rises: from its floor to the floor of the level above (this level's storey
 * height, or the elevation gap when no level stands above).
 */
export function stairsRise(levels: Level[], level: Level): number {
  const above = levelAbove(levels, level)
  if (!above) return levelHeight(level)
  const rise = levelY(levels, above) - levelY(levels, level)
  return rise > 0.2 ? rise : levelHeight(level)
}

/** Height of the storey below this level's floor (0 on the lowest floor). */
export function gapBelow(levels: Level[], level: Level): number {
  const below = levelBelow(levels, level)
  return below ? Math.max(0, levelY(levels, level) - levelY(levels, below)) : 0
}

/** Default wall height when no upper floor covers a room (matches geometry.WALL_H) */
const DEFAULT_WALL_H = 2.6
/** Thickness of a floor slab: walls stop this far below the floor above (WALL_H 2.6 in a 2.8 m storey) */
const SLAB_H = 0.2

const roomRects = (r: Room): Rect[] => [{ x: r.x, z: r.z, w: r.w, d: r.d }, ...(r.parts ?? [])]
const areaOf = (r: Rect) => r.w * r.d
const overlapArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.z + a.d, b.z + b.d) - Math.max(a.z, b.z))
/** A room sits over another when at least 30% of its area is above it (ignores a wall-thin or corner overlap) */
const covers = (upper: Room, lower: Room) => {
  const mine = roomRects(lower)
  const area = mine.reduce((s, r) => s + areaOf(r), 0)
  if (area <= 0) return false
  let hits = 0
  for (const b of roomRects(upper)) for (const a of mine) hits += overlapArea(a, b)
  return hits / area >= 0.3
}

/**
 * Height of a room's walls above its level's floor: up to the underside of the lowest level above that actually has a
 * room over this room's footprint (minus the slab), else the default wall height. With standard 2.8 m storeys covered by
 * the floor above this is exactly WALL_H (2.6); a double-height room with no floor directly above (e.g. a living room
 * open to the third floor) rises to the next floor that does cover it, and a room under a split-level floor stays below
 * that floor instead of poking through it.
 */
export function roomWallHeight(levels: Level[], level: Level, room: Room): number {
  const y0 = levelY(levels, level)
  let best = Infinity
  for (const o of levels) {
    if (o.id === level.id) continue
    const yo = levelY(levels, o)
    if (yo <= y0 + 0.05) continue
    if (o.rooms.some((r) => covers(r, room))) best = Math.min(best, yo)
  }
  if (!Number.isFinite(best)) return DEFAULT_WALL_H
  return Math.max(0.2, best - y0 - SLAB_H)
}

/**
 * Wall height of one wall run (room side): the room's own height, raised to its neighbor's on a shared interior wall so
 * both halves of the wall end at the same height.
 */
export function runWallHeight(levels: Level[], level: Level, roomId: string, neighborId?: string | null): number {
  const me = level.rooms.find((r) => r.id === roomId)
  if (!me) return DEFAULT_WALL_H
  let h = roomWallHeight(levels, level, me)
  if (neighborId) {
    const nb = level.rooms.find((r) => r.id === neighborId)
    if (nb) h = Math.max(h, roomWallHeight(levels, level, nb))
  }
  return h
}
