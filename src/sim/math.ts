export const WORLD_W = 1200;
export const WORLD_H = 675;
export const FIXED_DT = 1 / 60;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Segment {
  a: Vec2;
  b: Vec2;
}

export interface Rng {
  next(): number;
  range(min: number, max: number): number;
  int(min: number, max: number): number;
  pick<T>(arr: readonly T[]): T;
  cloneState(): number;
  restoreState(state: number): void;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
  }

  function range(min: number, max: number): number {
    return lerp(min, max, next());
  }

  // Integer bounds are inclusive.
  function int(min: number, max: number): number {
    const first = Math.ceil(min);
    const last = Math.floor(max);
    return first + Math.floor(next() * (last - first + 1));
  }

  return {
    next,
    range,
    int,
    pick<T>(arr: readonly T[]): T {
      if (arr.length === 0) throw new RangeError('Cannot pick from an empty array');
      return arr[int(0, arr.length - 1)];
    },
    cloneState: () => state,
    restoreState(saved) {
      state = saved >>> 0;
    },
  };
}

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (v: Vec2, factor: number): Vec2 => ({ x: v.x * factor, y: v.y * factor });
export const len = (v: Vec2): number => Math.hypot(v.x, v.y);
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const perp = (v: Vec2): Vec2 => ({ x: 0 - v.y, y: v.x });
export const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function norm(v: Vec2): Vec2 {
  const length = len(v);
  return length === 0 ? { x: 0, y: 0 } : { x: v.x / length, y: v.y / length };
}

// Screen Y increases downward. Positive quarter turns are clockwise: (x, y) becomes (-y, x).
export function rot90(v: Vec2, steps: number): Vec2 {
  switch (((steps % 4) + 4) % 4) {
    case 1: return perp(v);
    case 2: return { x: 0 - v.x, y: 0 - v.y };
    case 3: return { x: v.y, y: 0 - v.x };
    default: return { x: v.x, y: v.y };
  }
}

export function worldToShardLocal(pt: Vec2, shardCenter: Vec2, rotationSteps: number): Vec2 {
  return rot90(sub(pt, shardCenter), -rotationSteps);
}

export function shardLocalToWorld(localPt: Vec2, shardCenter: Vec2, rotationSteps: number): Vec2 {
  return add(shardCenter, rot90(localPt, rotationSteps));
}

export function rotatedGravity(rotationSteps: number): Vec2 {
  return rot90({ x: 0, y: 1 }, rotationSteps);
}

export interface RayHit {
  t: number;
  point: Vec2;
  normal: Vec2;
}

// t parameterizes origin + t * dir; a ray starting inside hits the exit surface.
export function rayIntersectRect(origin: Vec2, dir: Vec2, rect: Rect): RayHit | null {
  if (rect.w <= 0 || rect.h <= 0 || (dir.x === 0 && dir.y === 0)) return null;
  const min = { x: rect.x, y: rect.y };
  const max = { x: rect.x + rect.w, y: rect.y + rect.h };
  let near = -Infinity;
  let far = Infinity;
  let nearNormal: Vec2 = { x: 0, y: 0 };
  let farNormal = nearNormal;
  let boundaryNormal: Vec2 | null = null;

  for (const axis of ['x', 'y'] as const) {
    const start = origin[axis];
    const direction = dir[axis];
    if (boundaryNormal === null && (start === min[axis] || start === max[axis])) {
      boundaryNormal = { x: 0, y: 0 };
      boundaryNormal[axis] = start === min[axis] ? -1 : 1;
    }

    if (direction === 0) {
      if (start < min[axis] || start > max[axis]) return null;
      continue;
    }

    const forward = direction > 0;
    const entry = ((forward ? min[axis] : max[axis]) - start) / direction;
    const exit = ((forward ? max[axis] : min[axis]) - start) / direction;
    if (entry > near) {
      near = entry;
      nearNormal = { x: 0, y: 0 };
      nearNormal[axis] = forward ? -1 : 1;
    }
    if (exit < far) {
      far = exit;
      farNormal = { x: 0, y: 0 };
      farNormal[axis] = forward ? 1 : -1;
    }
    if (near > far) return null;
  }

  if (far < 0) return null;
  if (near <= 0 && boundaryNormal !== null) {
    return { t: 0, point: { ...origin }, normal: boundaryNormal };
  }
  const entering = near >= 0;
  const t = entering ? near : far;
  return { t, point: add(origin, scale(dir, t)), normal: entering ? nearNormal : farNormal };
}

export function rayIntersectCircle(origin: Vec2, dir: Vec2, center: Vec2, radius: number): RayHit | null {
  const dirLength = len(dir);
  if (radius <= 0 || dirLength === 0) return null;
  const unit = { x: dir.x / dirLength, y: dir.y / dirLength };
  const offset = sub(origin, center);
  const offsetLength = len(offset);
  if (offsetLength === radius) return { t: 0, point: { ...origin }, normal: norm(offset) };

  const projection = dot(offset, unit);
  const perpendicular = Math.abs(dot(offset, perp(unit)));
  const gap = radius - perpendicular;
  // The cross product can lose precision when the ray is nearly tangent.
  const tolerance = 4 * Number.EPSILON * Math.max(radius, offsetLength);
  if (gap < -tolerance) return null;

  const halfChord = gap <= tolerance ? 0 : Math.sqrt(gap * (radius + perpendicular));
  const constant = (offsetLength - radius) * (offsetLength + radius);
  const distantRoot = -projection - (projection < 0 ? -halfChord : halfChord);
  // Recover the other root from their product to avoid cancellation near the surface.
  const otherRoot = halfChord === 0 ? distantRoot : constant / distantRoot;
  const near = Math.min(distantRoot, otherRoot);
  const far = Math.max(distantRoot, otherRoot);
  if (far < 0) return null;
  const distance = Math.max(0, near >= 0 ? near : far);
  const point = add(origin, scale(unit, distance));
  return { t: distance / dirLength, point, normal: norm(sub(point, center)) };
}

// Edge contact has no focus area.
export function rectOverlap(a: Rect, b: Rect): (Rect & { area: number }) | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h, area: w * h } : null;
}

export interface VoronoiSplinter {
  vertices: Vec2[];
  centroid: Vec2;
  area: number;
  velocity: Vec2;
  angularVelocity: number;
}

function biasTowardImpact(sample: number, extent: number, impact: number): number {
  const fraction = (impact + extent / 2) / extent;
  const side = sample < fraction ? fraction : 1 - fraction;
  const spread = Math.sign(sample - fraction) * (Math.abs(sample - fraction) / side) ** 1.65;
  return impact + side * extent * spread;
}

function clipVoronoiCell(polygon: Vec2[], site: Vec2, neighbor: Vec2): Vec2[] {
  const midpoint = scale(add(site, neighbor), 0.5);
  const normal = sub(neighbor, site);
  const clipped: Vec2[] = [];
  let from = polygon[polygon.length - 1];
  let fromDistance = dot(sub(from, midpoint), normal);
  for (const to of polygon) {
    const toDistance = dot(sub(to, midpoint), normal);
    if ((fromDistance < 0 && toDistance > 0) || (fromDistance > 0 && toDistance < 0)) {
      const t = fromDistance / (fromDistance - toDistance);
      clipped.push({ x: lerp(from.x, to.x, t), y: lerp(from.y, to.y, t) });
    }
    if (toDistance <= 0) clipped.push(to);
    from = to;
    fromDistance = toDistance;
  }
  return clipped;
}

// Vertices and centroids are centered shard-local coordinates; velocities are local units per second.
export function generateVoronoiSplinters(
  w: number,
  h: number,
  impactLocal: Vec2,
  count = 32,
  rng: Rng = createRng(0),
): VoronoiSplinter[] {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0
    || !Number.isSafeInteger(count) || count < 1) return [];

  const halfW = w / 2;
  const halfH = h / 2;
  const impact = { x: clamp(impactLocal.x, -halfW, halfW), y: clamp(impactLocal.y, -halfH, halfH) };
  const farthest = Math.hypot(halfW + Math.abs(impact.x), halfH + Math.abs(impact.y));
  const rows = clamp(Math.round(Math.sqrt(count * h / w)), 1, count);
  const sites: Vec2[] = [];

  // Jittered strata keep sites distinct; the monotonic warp makes cells smaller near the hit.
  for (let row = 0; row < rows; row++) {
    const cols = Math.floor((row + 1) * count / rows) - Math.floor(row * count / rows);
    for (let col = 0; col < cols; col++) {
      const u = (col + rng.range(0.15, 0.85)) / cols;
      const v = (row + rng.range(0.15, 0.85)) / rows;
      sites.push({ x: biasTowardImpact(u, w, impact.x), y: biasTowardImpact(v, h, impact.y) });
    }
  }

  return sites.map((site, index) => {
    let vertices: Vec2[] = [
      { x: -halfW, y: -halfH }, { x: halfW, y: -halfH },
      { x: halfW, y: halfH }, { x: -halfW, y: halfH },
    ];
    for (let j = 0; j < sites.length; j++) {
      if (j !== index) vertices = clipVoronoiCell(vertices, site, sites[j]);
    }

    // A fan around the first vertex avoids subtracting large, nearly equal world-coordinate areas.
    let twiceArea = 0;
    let weightedX = 0;
    let weightedY = 0;
    const base = vertices[0];
    for (let i = 1; i < vertices.length - 1; i++) {
      const a = sub(vertices[i], base);
      const b = sub(vertices[i + 1], base);
      const weight = a.x * b.y - a.y * b.x;
      twiceArea += weight;
      weightedX += (a.x + b.x) * weight;
      weightedY += (a.y + b.y) * weight;
    }
    const centroid = add(base, { x: weightedX / (3 * twiceArea), y: weightedY / (3 * twiceArea) });
    const outward = sub(centroid, impact);
    const distance = len(outward);
    const proximity = 1 - clamp(distance / farthest, 0, 1);
    let direction = norm(outward);
    if (distance === 0) {
      const angle = rng.range(0, 2 * Math.PI);
      direction = { x: Math.cos(angle), y: Math.sin(angle) };
    }

    return {
      vertices,
      centroid,
      area: twiceArea / 2,
      velocity: scale(direction, lerp(85, 500, proximity * proximity)),
      angularVelocity: rng.range(-1, 1) * lerp(3, 16, proximity),
    };
  });
}
