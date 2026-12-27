// Which lines and faces of a folded package can be seen, worked out exactly.
//
// A drawing made by tracing a rendered picture is only as good as its pixels: corners round off
// and a crease that runs along another panel's edge breaks up. Every panel here is a flat polygon,
// so nothing has to be traced. Points come in already projected: x right, y up, and z toward the
// viewer. Each edge is then cut where a nearer panel starts or stops covering it, and the panels
// are put in an order that paints the near ones last. The projection only has to keep straight
// lines straight, which both an orthographic and a perspective camera do (see camera.ts).

export type P2 = readonly [number, number];
export type P3 = readonly [number, number, number];
type Triangle = readonly [number, number, number];

export type SolidFace = {
  /** The outline, in projected space. */
  loop: P3[];
  /** The outline cut into triangles, as indices into `loop`. */
  triangles: Triangle[];
};

export type SolidEdge = {
  points: P3[];
  /** The faces this is an edge of. */
  faces: number[];
};

/** Of two faces lying in one plane, which is nearer: positive when `a` is, 0 when neither is known to be. */
export type LayerOrder = (a: number, b: number, at: P2) => number;

export type PaintedFace = { face: number; loop: P3[] };

const cross2 = (a: P2 | P3, b: P2 | P3, c: P2 | P3): number =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const mix = (a: P3, b: P3, t: number): P3 =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Signed area as seen: positive when the loop runs anticlockwise, showing its front. */
export function projectedArea(loop: ReadonlyArray<P2 | P3>): number {
  let sum = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

/** The plane through a triangle, as z = ax + by + c. */
type Plane = readonly [number, number, number];
const planeOf = (a: P3, b: P3, c: P3): Plane => {
  const area = cross2(a, b, c);
  const dx = ((b[2] - a[2]) * (c[1] - a[1]) - (c[2] - a[2]) * (b[1] - a[1])) / area;
  const dy = ((c[2] - a[2]) * (b[0] - a[0]) - (b[2] - a[2]) * (c[0] - a[0])) / area;
  return [dx, dy, a[2] - dx * a[0] - dy * a[1]];
};
const planeAt = (plane: Plane, p: P2 | P3): number => plane[0] * p[0] + plane[1] * p[1] + plane[2];

type Tile = {
  points: readonly [P3, P3, P3];
  plane: Plane;
  minX: number; maxX: number; minY: number; maxY: number;
};

function tilesOf(loop: readonly P3[], triangles: readonly Triangle[], eps: number): Tile[] {
  return triangles.flatMap((triangle) => {
    const [a, second, third] = triangle.map((index) => loop[index]);
    const area = cross2(a, second, third);
    const [b, c] = area < 0 ? [third, second] : [second, third];
    const longest = Math.max(
      Math.hypot(b[0] - a[0], b[1] - a[1]),
      Math.hypot(c[0] - b[0], c[1] - b[1]),
      Math.hypot(a[0] - c[0], a[1] - c[1]),
    );
    // Seen edge-on it covers nothing.
    if (longest < eps || Math.abs(area) / longest < eps) return [];
    return [{
      points: [a, b, c] as const,
      plane: planeOf(a, b, c),
      minX: Math.min(a[0], b[0], c[0]), maxX: Math.max(a[0], b[0], c[0]),
      minY: Math.min(a[1], b[1], c[1]), maxY: Math.max(a[1], b[1], c[1]),
    }];
  });
}

const apart = (a: Item["box"], b: Item["box"], eps: number): boolean =>
  a.minX > b.maxX - eps || b.minX > a.maxX - eps || a.minY > b.maxY - eps || b.minY > a.maxY - eps;

/** The part of a convex polygon on the left of a → b (or on the right, when `keep` is −1). */
function clip<T extends P2 | P3>(polygon: readonly T[], a: P2 | P3, b: P2 | P3, keep: 1 | -1): T[] {
  const side = (p: T): number => cross2(a, b, p) * keep;
  return clipBy(polygon, side);
}

/** The part of a convex polygon where `side` is positive; `side` must be linear. */
export function clipBy<T extends P2 | P3>(polygon: readonly T[], side: (point: T) => number): T[] {
  const kept: T[] = [];
  polygon.forEach((from, index) => {
    const to = polygon[(index + 1) % polygon.length];
    const [d0, d1] = [side(from), side(to)];
    if (d0 >= 0) kept.push(from);
    if ((d0 > 0 && d1 < 0) || (d0 < 0 && d1 > 0)) {
      const t = d0 / (d0 - d1);
      kept.push(from.map((value, axis) => value + (to[axis] - value) * t) as unknown as T);
    }
  });
  return kept;
}

const overlap = (a: Tile, b: Tile): P3[] => {
  let polygon: P3[] = [...a.points];
  for (let i = 0; i < 3 && polygon.length > 2; i += 1) {
    polygon = clip(polygon, b.points[i], b.points[(i + 1) % 3], 1);
  }
  return polygon;
};

const centreOf = (points: readonly P3[]): P3 => {
  const sum = points.reduce<[number, number, number]>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]);
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
};

function onOutline(loop: readonly P3[], at: P3, within: number): boolean {
  return loop.some((a, index) => {
    const b = loop[(index + 1) % loop.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + dx * t - at[0], a[1] + dy * t - at[1]) < within;
  });
}

type Interval = [number, number];

/** What is left of 0–1 once the hidden stretches are taken out. */
function gapsBetween(hidden: Interval[], tolerance: number): Interval[] {
  const gaps: Interval[] = [];
  let from = 0;
  for (const [start, end] of hidden.sort((a, b) => a[0] - b[0])) {
    if (start - from > tolerance) gaps.push([from, start]);
    from = Math.max(from, end);
  }
  if (1 - from > tolerance) gaps.push([from, 1]);
  return gaps;
}

/**
 * The stretches of each edge that can be seen, as polylines. `eps` is the largest gap, in
 * projected units, that still counts as touching.
 */
export function visibleEdges(
  faces: readonly SolidFace[],
  edges: readonly SolidEdge[],
  layerOrder: LayerOrder,
  eps: number,
): P3[][][] {
  const tiles = faces.map((face) => tilesOf(face.loop, face.triangles, eps));

  /** Whether a face this edge lies on comes between the viewer and face `own`. */
  const covers = (front: number, tile: Tile, own: number, at: P3): boolean => {
    let far = 0;
    for (const point of faces[own].loop) {
      const gap = point[2] - planeAt(tile.plane, point);
      if (Math.abs(gap) > Math.abs(far)) far = gap;
    }
    if (Math.abs(far) <= eps * 4) return layerOrder(front, own, [at[0], at[1]]) > 0;
    // Where two panels meet at a corner neither covers the other's edge.
    return far < 0 && !onOutline(faces[front].loop, at, eps * 3);
  };

  return edges.map((edge) => {
    const runs: P3[][] = [];
    for (let index = 0; index + 1 < edge.points.length; index += 1) {
      const a = edge.points[index];
      const b = edge.points[index + 1];
      const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (span < eps * 0.05) continue;
      const hidden: Interval[] = [];
      const [minX, maxX] = a[0] < b[0] ? [a[0], b[0]] : [b[0], a[0]];
      const [minY, maxY] = a[1] < b[1] ? [a[1], b[1]] : [b[1], a[1]];
      tiles.forEach((faceTiles, face) => {
        if (edge.faces.includes(face)) return;
        for (const tile of faceTiles) {
          if (tile.minX > maxX || tile.maxX < minX || tile.minY > maxY || tile.maxY < minY) continue;
          let [t0, t1] = [0, 1];
          for (let i = 0; i < 3 && t1 > t0; i += 1) {
            const p = tile.points[i];
            const q = tile.points[(i + 1) % 3];
            const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
            // A hair outside still counts, so no line shows through where two triangles meet.
            const d0 = cross2(p, q, a) / length + eps * 0.05;
            const d1 = cross2(p, q, b) / length + eps * 0.05;
            if (d0 < 0 && d1 < 0) t1 = -1;
            else if (d0 < 0) t0 = Math.max(t0, d0 / (d0 - d1));
            else if (d1 < 0) t1 = Math.min(t1, d0 / (d0 - d1));
          }
          if ((t1 - t0) * span < Math.min(eps, span) * 0.2) continue;
          const [from, to] = [mix(a, b, t0), mix(a, b, t1)];
          const near = planeAt(tile.plane, from) - from[2];
          const far = planeAt(tile.plane, to) - to[2];
          if (near <= eps && far <= eps) {
            if (Math.max(Math.abs(near), Math.abs(far)) > eps) continue;
            const middle = mix(from, to, 0.5);
            if (edge.faces.length > 0 && edge.faces.every((own) => covers(face, tile, own, middle))) {
              hidden.push([t0, t1]);
            }
          } else if (near >= -eps && far >= -eps) {
            hidden.push([t0, t1]);
          } else {
            // The edge passes through this face: hidden up to there, or from there on.
            const pierce = t0 + (t1 - t0) * (near / (near - far));
            hidden.push(near > far ? [t0, pierce] : [pierce, t1]);
          }
        }
      });
      for (const [from, to] of gapsBetween(hidden, Math.min(0.5, eps / span))) {
        const start = mix(a, b, from);
        const last = runs.at(-1)?.at(-1);
        if (last && Math.hypot(last[0] - start[0], last[1] - start[1]) < eps) runs.at(-1)!.push(mix(a, b, to));
        else runs.push([start, mix(a, b, to)]);
      }
    }
    return runs;
  });
}

type Item = { face: number; loop: P3[]; tiles: Tile[]; flat: boolean; depth: number; box: Pick<Tile, "minX" | "maxX" | "minY" | "maxY"> };

const MAX_SPLITS = 200;

/**
 * The faces from back to front, so painting them in turn leaves the near ones on top. A face that
 * passes through another is cut in two along it, and one that ends up covered is left out.
 */
export function paintOrder(faces: readonly SolidFace[], layerOrder: LayerOrder, eps: number): PaintedFace[] {
  const item = (face: number, loop: P3[], tiles: Tile[], flat = true): Item => ({
    face, loop, tiles, flat,
    depth: centreOf(tiles.flatMap((tile) => tile.points))[2],
    box: {
      minX: Math.min(...tiles.map((tile) => tile.minX)), maxX: Math.max(...tiles.map((tile) => tile.maxX)),
      minY: Math.min(...tiles.map((tile) => tile.minY)), maxY: Math.max(...tiles.map((tile) => tile.maxY)),
    },
  });
  const queue: Item[] = faces.flatMap((face, index) => {
    const tiles = tilesOf(face.loop, face.triangles, eps);
    if (tiles.length === 0) return [];
    const plane = tiles.reduce((a, b) => (areaOf(a) > areaOf(b) ? a : b)).plane;
    const flat = face.loop.every((point) => Math.abs(point[2] - planeAt(plane, point)) < eps * 2);
    // A bowed panel is one shape until part of it turns away and it covers itself.
    const facings = new Set(face.triangles.map((triangle) => Math.sign(projectedArea(triangle.map((i) => face.loop[i])))));
    return flat || facings.size === 1
      ? [item(index, face.loop, tiles, flat)]
      : tiles.map((tile) => item(index, [...tile.points], [tile]));
  });

  const items: Item[] = [];
  /** behind[i] holds the items that must be painted before item i. */
  const behind: Set<Item>[] = [];
  let splits = 0;
  while (queue.length > 0) {
    const next = queue.shift()!;
    const under = new Set<Item>();
    const over: number[] = [];
    let cut: Plane | null = null;
    for (let index = 0; index < items.length && !cut; index += 1) {
      const other = items[index];
      if (apart(next.box, other.box, eps)) continue;
      let [nearer, farther] = [0, 0];
      let tieAt: P3 | null = null;
      let tieArea = 0;
      let plane: Plane | null = null;
      for (const a of next.tiles) {
        for (const b of other.tiles) {
          if (apart(a, b, eps)) continue;
          const shared = overlap(a, b);
          const area = shared.length > 2 ? Math.abs(projectedArea(shared)) : 0;
          if (area < eps * eps * 4) continue;
          for (const point of shared) {
            const gap = point[2] - planeAt(b.plane, point);
            if (gap > nearer) nearer = gap;
            if (gap < farther) farther = gap;
          }
          plane ??= b.plane;
          if (area > tieArea) { tieArea = area; tieAt = centreOf(shared); }
        }
      }
      if (!tieAt) continue;
      if (nearer > eps && farther < -eps && next.flat && other.flat && splits < MAX_SPLITS) cut = plane;
      else if (nearer <= eps && farther >= -eps) {
        const order = next.face === other.face ? 0 : layerOrder(next.face, other.face, [tieAt[0], tieAt[1]]);
        if (order > 0) under.add(other);
        if (order < 0) over.push(index);
      } else if (nearer > -farther) under.add(other);
      else over.push(index);
    }
    if (cut) {
      const plane = cut;
      splits += 1;
      const pieces = ([1, -1] as const).flatMap((side) => {
        const keep = (point: P3): number => (point[2] - planeAt(plane, point)) * side;
        const tiles = next.tiles.flatMap((tile) => {
          const part = clipBy([...tile.points], keep);
          return part.length < 3 ? [] : tilesOf(part, part.slice(2).map((_, i) => [0, i + 1, i + 2] as const), eps);
        });
        return tiles.length > 0 ? [item(next.face, clipBy(next.loop, keep), tiles)] : [];
      });
      if (pieces.length === 2) {
        queue.unshift(...pieces);
        continue;
      }
    }
    for (const index of over) behind[index].add(next);
    items.push(next);
    behind.push(under);
  }

  const order: Item[] = [];
  const ahead = new Map<Item, number[]>();
  behind.forEach((before, index) => before.forEach((other) => {
    ahead.set(other, [...(ahead.get(other) ?? []), index]);
  }));
  const waits = behind.map((before) => before.size);
  const waiting = new Set(items.keys());
  while (waiting.size > 0) {
    // Panels tucked round in a ring have no true order; the farthest goes first.
    let best = -1;
    for (const index of waiting) {
      if (best < 0 || waits[index] < waits[best]
        || (waits[index] === waits[best] && items[index].depth < items[best].depth)) best = index;
    }
    waiting.delete(best);
    order.push(items[best]);
    for (const index of ahead.get(items[best]) ?? []) waits[index] -= 1;
  }

  return order.filter((entry, index) => {
    const nearer = order.slice(index + 1).filter((other) => !apart(entry.box, other.box, 0));
    // Most panels show the middle of one of their triangles, which settles it at once.
    if (entry.tiles.some((tile) => {
      const middle = centreOf(tile.points);
      return !nearer.some((other) => other.tiles.some((over) => contains(over, middle)));
    })) return true;
    let left: P3[][] = entry.tiles.map((tile) => [...tile.points]);
    for (const other of nearer) {
      if (left.length === 0) break;
      for (const tile of other.tiles) {
        if (!entry.tiles.some((own) => !apart(own, tile, 0))) continue;
        left = left.flatMap((piece) => subtract(piece, tile, eps * eps));
      }
    }
    return left.some((piece) => Math.abs(projectedArea(piece)) > eps * eps * 4);
  }).map(({ face, loop }) => ({ face, loop }));
}

const contains = ({ points: [a, b, c] }: Tile, p: P3): boolean =>
  cross2(a, b, p) >= 0 && cross2(b, c, p) >= 0 && cross2(c, a, p) >= 0;

const areaOf = (tile: Tile): number => Math.abs(cross2(...tile.points));

/** A convex polygon less a triangle, as convex pieces. */
function subtract(polygon: P3[], tile: Tile, minArea: number): P3[][] {
  const pieces: P3[][] = [];
  let inside = polygon;
  for (let i = 0; i < 3 && inside.length > 2; i += 1) {
    const [a, b] = [tile.points[i], tile.points[(i + 1) % 3]];
    const outside = clip(inside, a, b, -1);
    if (outside.length > 2 && Math.abs(projectedArea(outside)) > minArea) pieces.push(outside);
    inside = clip(inside, a, b, 1);
  }
  return pieces;
}

/** Drops the stretches of later lines that run over earlier ones: a seam is two panels' edges. */
export function withoutRepeats<T extends { points: P3[] }>(lines: readonly T[], eps: number): T[] {
  const kept: Array<[P3, P3]> = [];
  return lines.flatMap((line) => {
    const runs: P3[][] = [];
    const fresh: Array<[P3, P3]> = [];
    for (let index = 0; index + 1 < line.points.length; index += 1) {
      const [a, b] = [line.points[index], line.points[index + 1]];
      const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (span < eps * 0.05) continue;
      const along: P2 = [(b[0] - a[0]) / span, (b[1] - a[1]) / span];
      const hidden: Interval[] = [];
      for (const [p, q] of kept) {
        const spots = [p, q].map((point) => {
          const [dx, dy] = [point[0] - a[0], point[1] - a[1]];
          return { at: (dx * along[0] + dy * along[1]) / span, off: Math.abs(dx * along[1] - dy * along[0]) };
        });
        if (spots.some(({ off }) => off > eps * 1.5)) continue;
        const [from, to] = [Math.min(spots[0].at, spots[1].at), Math.max(spots[0].at, spots[1].at)];
        if (to > 0 && from < 1) hidden.push([Math.max(0, from), Math.min(1, to)]);
      }
      for (const [from, to] of gapsBetween(hidden, Math.min(0.5, (eps * 2) / span))) {
        const [start, end] = [mix(a, b, from), mix(a, b, to)];
        fresh.push([start, end]);
        const last = runs.at(-1)?.at(-1);
        if (last && Math.hypot(last[0] - start[0], last[1] - start[1]) < eps) runs.at(-1)!.push(end);
        else runs.push([start, end]);
      }
    }
    kept.push(...fresh);
    return runs.map((points) => ({ ...line, points }));
  });
}
