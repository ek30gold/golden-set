import { BALL_R, NET_HALF_SPAN, WALL_Z, netHeight, type Surface } from './court';

export type Vec3 = [number, number, number];
/** Real gravity. */
export const G = 9.81;
/** Air density x ball area / (2 x mass) for a regulation ball, per metre. */
const AIR = 0.0367;
const DRAG_COEFF = 0.55;
/** How fast the ball's skin moves at full spin, m/s: about 3000 rpm. */
const SPIN = 10.5;
/** Rotational inertia of a hollow ball, as a share of mass x radius squared. */
const INERTIA = 0.55;
/** Integration step, seconds. */
const H = 1 / 120;
const MAX_FLIGHT = 6;
const ROLL_TIME = 1.4;

/**
 * One leg of the ball's path, from a hit or bounce to the next event. In the
 * air it feels gravity, drag that grows with the square of speed, and the
 * sideways pull of its spin. The path is worked out once and shared, so the
 * live ball and every prediction (AI, footwork, timing ring) cannot disagree.
 */
export interface Leg {
  t0: number;
  p: Vec3;
  v: Vec3;
  /** Topspin (+) or backspin (-). 1 is about 3000 rpm. */
  top: number;
  /** Sidespin; positive bends toward +x. */
  side: number;
  mode: 'fly' | 'roll' | 'rest';
  /** Position and velocity every H seconds, filled in on first use. */
  path?: number[];
  /** The event that ends this leg, once worked out. */
  ends?: { on: Surface; event: BallEvent | null };
}

export type BallEventType = 'net' | 'cord' | 'bounce' | 'wall' | 'stop';
export interface BallEvent {
  type: BallEventType;
  t: number;
  pos: Vec3;
  /** Vertical impact speed, for sound and particles. */
  impact: number;
  next: Leg;
}

export const fly = (t0: number, p: Vec3, v: Vec3, top = 0, side = 0): Leg => ({ t0, p, v, top, side, mode: 'fly' });
const roll = (t0: number, p: Vec3, vx: number, vz: number): Leg => ({ t0, p, v: [vx, 0, vz], top: 0, side: 0, mode: 'roll' });
export const rest = (t0: number, p: Vec3): Leg => ({ t0, p, v: [0, 0, 0], top: 0, side: 0, mode: 'rest' });

/** Sideways pull from spin: grows with spin, fades as the ball outruns it. */
const lift = (spin: number, speed: number) => (spin === 0 ? 0 : (Math.sign(spin) * AIR * speed * speed) / (2 + speed / (Math.abs(spin) * SPIN)));

function accel(vx: number, vy: number, vz: number, top: number, side: number, out: Vec3): void {
  const speed = Math.hypot(vx, vy, vz);
  const h = Math.max(1e-6, Math.hypot(vx, vz));
  const drag = AIR * DRAG_COEFF * speed;
  const dip = speed > 0 ? lift(top, speed) / speed : 0;
  const bend = lift(side, speed) / h;
  out[0] = -drag * vx + (dip * vy * vx) / h + bend * Math.abs(vz);
  out[1] = -G - drag * vy - dip * h;
  out[2] = -drag * vz + (dip * vy * vz) / h - bend * vx * Math.sign(vz);
}

const a1: Vec3 = [0, 0, 0];
const a2: Vec3 = [0, 0, 0];
/** Advance state `s` (position, velocity) by `h` seconds: midpoint method. */
function advance(s: number[], h: number, top: number, side: number): void {
  accel(s[3]!, s[4]!, s[5]!, top, side, a1);
  accel(s[3]! + a1[0] * h * 0.5, s[4]! + a1[1] * h * 0.5, s[5]! + a1[2] * h * 0.5, top, side, a2);
  for (let i = 0; i < 3; i++) {
    s[i]! += s[i + 3]! * h + 0.5 * a1[i]! * h * h;
    s[i + 3]! += a2[i]! * h;
  }
}

function pathOf(l: Leg): number[] {
  if (l.path) return l.path;
  const s = [...l.p, ...l.v];
  const path = [...s];
  for (let t = 0; t < MAX_FLIGHT; t += H) {
    advance(s, H, l.top, l.side);
    path.push(...s);
    if ((s[1]! < BALL_R && s[4]! < 0) || Math.abs(s[2]!) > WALL_Z + 1) break;
  }
  return (l.path = path);
}

function rolled(d: number): number {
  const k = Math.min(d, ROLL_TIME);
  return k - (k * k) / (2 * ROLL_TIME);
}

export function posAt(l: Leg, t: number): Vec3 {
  const d = t - l.t0;
  if (l.mode === 'rest') return [...l.p];
  if (l.mode === 'roll') return [l.p[0] + l.v[0] * rolled(d), l.p[1], l.p[2] + l.v[2] * rolled(d)];
  const path = pathOf(l);
  const last = path.length / 6 - 1;
  const i = Math.max(0, Math.min(last - 1, Math.floor(d / H))) * 6;
  const u = d / H - i / 6;
  if (u > 1) return [0, 1, 2].map((k) => path[i + 6 + k]! + path[i + 9 + k]! * (u - 1) * H) as Vec3;
  // Cubic through both ends, matching their velocities.
  const u2 = u * u;
  const u3 = u2 * u;
  const out: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] =
      path[i + k]! * (2 * u3 - 3 * u2 + 1) +
      path[i + 3 + k]! * H * (u3 - 2 * u2 + u) +
      path[i + 6 + k]! * (3 * u2 - 2 * u3) +
      path[i + 9 + k]! * H * (u3 - u2);
  }
  return out;
}

export function velAt(l: Leg, t: number): Vec3 {
  const d = t - l.t0;
  if (l.mode === 'rest') return [0, 0, 0];
  if (l.mode === 'roll') {
    const k = Math.max(0, 1 - d / ROLL_TIME);
    return [l.v[0] * k, 0, l.v[2] * k];
  }
  const path = pathOf(l);
  const last = path.length / 6 - 1;
  const i = Math.max(0, Math.min(last - 1, Math.floor(d / H))) * 6;
  const u = Math.min(1, d / H - i / 6);
  return [3, 4, 5].map((k) => path[i + k]! * (1 - u) + path[i + 6 + k]! * u) as Vec3;
}

/** Seconds until coordinate `axis` first crosses `target`, or Infinity. `sign` limits the direction of travel. */
function crossing(l: Leg, axis: 0 | 1 | 2, target: number, sign = 0): number {
  if (l.mode === 'rest') return Infinity;
  if (l.mode === 'roll') {
    const need = (target - l.p[axis]) / l.v[axis];
    if (axis === 1 || !(need > 1e-6) || need > ROLL_TIME / 2) return Infinity;
    return ROLL_TIME * (1 - Math.sqrt(1 - (2 * need) / ROLL_TIME));
  }
  const path = pathOf(l);
  for (let i = 0; i + 6 < path.length; i += 6) {
    const a = path[i + axis]! - target;
    const b = path[i + 6 + axis]! - target;
    if (a === 0 || a * b > 0 || (sign !== 0 && Math.sign(b - a) !== sign)) continue;
    let lo = (i / 6) * H;
    let hi = lo + H;
    for (let n = 0; n < 24; n++) {
      const mid = (lo + hi) / 2;
      if ((posAt(l, l.t0 + mid)[axis] - target) * a > 0) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  return Infinity;
}

/**
 * Bounce off the court. Friction works on the bottom of the ball, so topspin
 * (already rolling forward) keeps its pace, and backspin digs in and slows.
 */
function rebound(t: number, p: Vec3, v: Vec3, l: Leg, surface: Surface): Leg {
  const h = Math.hypot(v[0], v[2]);
  // Backspin takes the life out of the bounce; topspin adds a little kick.
  const vy = -v[1] * surface.bounce * (1 + (l.top > 0 ? 0.03 : 0.18) * l.top);
  const slip = h - l.top * SPIN;
  const grip = (Math.abs(slip) * INERTIA) / (1 + INERTIA);
  const slow = Math.sign(slip) * Math.min(grip, surface.friction * (vy - v[1]));
  const keep = h > 0 ? Math.max(0, h - slow) / h : 0;
  const vx = v[0] * keep;
  const vz = v[2] * keep;
  if (vy < 0.7) return roll(t, p, vx, vz);
  return fly(t, p, [vx, vy, vz], l.top + slow / INERTIA / SPIN, l.side * 0.4);
}

/** The next thing that happens to a ball on this leg, or null once it is at rest. */
export function nextEvent(l: Leg, surface: Surface): BallEvent | null {
  if (l.ends?.on !== surface) l.ends = { on: surface, event: findEvent(l, surface) };
  return l.ends.event;
}

function findEvent(l: Leg, surface: Surface): BallEvent | null {
  if (l.mode === 'rest') return null;
  const rolling = l.mode === 'roll';
  const dBounce = rolling ? Infinity : crossing(l, 1, BALL_R, -1);
  const dNet = crossing(l, 2, 0);
  const dWall = Math.min(crossing(l, 2, WALL_Z, 1), crossing(l, 2, -WALL_Z, -1));
  const dStop = rolling ? ROLL_TIME : Infinity;

  if (dNet < Math.min(dBounce, dWall, dStop)) {
    const t = l.t0 + dNet;
    const pos = posAt(l, t);
    const h = netHeight(pos[0]);
    if (Math.abs(pos[0]) <= NET_HALF_SPAN && pos[1] < h + BALL_R * 0.7) {
      const v = velAt(l, t);
      const dir = Math.sign(v[2]);
      const cord = pos[1] > h - 0.05;
      const next = cord
        ? fly(t, [pos[0], h + BALL_R, dir * 0.05], [v[0] * 0.45, 1.9, v[2] * 0.3])
        : fly(t, [pos[0], pos[1], -dir * 0.08], [v[0] * 0.15, Math.min(0, v[1]) * 0.2, -v[2] * 0.05]);
      return { type: cord ? 'cord' : 'net', t, pos, impact: Math.abs(v[2]), next };
    }
  }

  const d = Math.min(dBounce, dWall, dStop);
  if (d === Infinity) return null;
  const t = l.t0 + d;
  const pos = posAt(l, t);
  const v = velAt(l, t);

  if (d === dStop) return { type: 'stop', t, pos, impact: 0, next: rest(t, pos) };
  if (d === dWall) {
    pos[2] = Math.sign(v[2]) * (WALL_Z - 0.02);
    const next = rolling ? roll(t, pos, v[0] * 0.6, -v[2] * 0.25) : fly(t, pos, [v[0] * 0.6, v[1] * 0.6, -v[2] * 0.25]);
    return { type: 'wall', t, pos, impact: Math.abs(v[2]), next };
  }
  pos[1] = BALL_R;
  return { type: 'bounce', t, pos, impact: Math.abs(v[1]), next: rebound(t, pos, v, l, surface) };
}

/** Legs from `leg` onward: used to look ahead at where the ball will go. */
export function predict(leg: Leg, surface: Surface, maxBounces: number): { legs: Leg[]; events: BallEvent[] } {
  const legs: Leg[] = [leg];
  const events: BallEvent[] = [];
  let cur = leg;
  let bounces = 0;
  for (let i = 0; i < 12 && bounces < maxBounces; i++) {
    const e = nextEvent(cur, surface);
    if (!e) break;
    events.push(e);
    if (e.type === 'bounce') bounces++;
    if (e.type === 'stop') break;
    cur = e.next;
    legs.push(cur);
  }
  return { legs, events };
}

export interface ShotSpec {
  from: Vec3;
  target: [number, number];
  /** Average horizontal speed, m/s. Slowed automatically if needed to clear the net. */
  speed: number;
  top: number;
  /** Sideways curve, -1..1 (positive bends toward +x late in flight). */
  side: number;
  /** Desired gap above the net tape. */
  clearance: number;
}

/** Solve for a launch that lands exactly on the target and clears the net. */
export function solveShot(t0: number, s: ShotSpec): Leg {
  const goal: Vec3 = [s.target[0], BALL_R, s.target[1]];
  let T = Math.max(0.12, Math.hypot(goal[0] - s.from[0], goal[2] - s.from[2]) / s.speed);
  const v: Vec3 = [(goal[0] - s.from[0]) / T, (goal[1] - s.from[1]) / T + 0.5 * G * T, (goal[2] - s.from[2]) / T];
  let leg!: Leg;
  for (let i = 0; i < 90; i++) {
    // Fire, see how far off the ball is when it should land, and correct.
    for (let n = 0; n < 40; n++) {
      const end = [...s.from, ...v];
      const steps = Math.floor(T / H);
      for (let k = 0; k < steps; k++) advance(end, H, s.top, s.side);
      advance(end, T - steps * H, s.top, s.side);
      let off = 0;
      for (let k = 0; k < 3; k++) {
        const miss = goal[k]! - end[k]!;
        v[k]! += (miss / T) * 1.1;
        off = Math.max(off, Math.abs(miss));
      }
      if (off < 1e-5) break;
    }
    leg = fly(t0, [...s.from], [...v], s.top, s.side);
    if (s.from[2] * s.target[1] >= 0) break; // Never crosses the net.
    const p = posAt(leg, t0 + crossing(leg, 2, 0));
    if (p[1] >= netHeight(p[0]) + BALL_R + s.clearance) break;
    T *= 1.025; // Too low: a slower ball needs a higher arc.
  }
  return leg;
}
