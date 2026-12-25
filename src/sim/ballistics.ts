import { BALL_R, NET_HALF_SPAN, WALL_Z, netHeight, type Surface } from './court';

export type Vec3 = [number, number, number];
/** Real gravity. */
export const G = 9.81;
/** Share of horizontal speed lost to the air each second. */
const DRAG = 0.2;
/** Topspin drags the ball down into the court; backspin holds it up. */
export const spinGravity = (top: number) => G * (1 + (top > 0 ? 0.6 : 0.4) * top);

/**
 * One leg of the ball's path under constant acceleration. Because every leg is
 * a closed-form parabola, the live ball and every prediction (AI, footwork,
 * timing ring) share exactly the same maths and can never disagree.
 */
export interface Leg {
  t0: number;
  p: Vec3;
  v: Vec3;
  a: Vec3;
  /** Topspin (+) or backspin (-), about -1..1. */
  top: number;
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

export function posAt(l: Leg, t: number): Vec3 {
  const d = t - l.t0;
  return [
    l.p[0] + l.v[0] * d + 0.5 * l.a[0] * d * d,
    l.p[1] + l.v[1] * d + 0.5 * l.a[1] * d * d,
    l.p[2] + l.v[2] * d + 0.5 * l.a[2] * d * d,
  ];
}

export function velAt(l: Leg, t: number): Vec3 {
  const d = t - l.t0;
  return [l.v[0] + l.a[0] * d, l.v[1] + l.a[1] * d, l.v[2] + l.a[2] * d];
}

const ROLL_TIME = 1.4;

/** Earliest strictly-future root of p + v d + a d²/2 = target, or Infinity. */
function crossing(p: number, v: number, a: number, target: number): number {
  const c = p - target;
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(v) < 1e-9) return Infinity;
    const d = -c / v;
    return d > 1e-6 ? d : Infinity;
  }
  const disc = v * v - 2 * a * c;
  if (disc < 0) return Infinity;
  const r = Math.sqrt(disc);
  const roots = [(-v - r) / a, (-v + r) / a].filter((d) => d > 1e-6);
  return roots.length ? Math.min(...roots) : Infinity;
}

/** The next thing that happens to a ball on this leg, or null once it is at rest. */
export function nextEvent(l: Leg, surface: Surface): BallEvent | null {
  const rolling = l.a[1] === 0;
  const dBounce = rolling ? Infinity : crossing(l.p[1], l.v[1], l.a[1], BALL_R);
  const dNet = crossing(l.p[2], l.v[2], l.a[2], 0);
  const dWall = l.v[2] === 0 ? Infinity : crossing(l.p[2], l.v[2], l.a[2], Math.sign(l.v[2]) * WALL_Z);
  const speed = Math.hypot(l.v[0], l.v[2]);
  const dStop = rolling ? (speed > 0.01 ? ROLL_TIME : Infinity) : Infinity;

  if (dNet < Math.min(dBounce, dWall, dStop)) {
    const t = l.t0 + dNet;
    const pos = posAt(l, t);
    const h = netHeight(pos[0]);
    if (Math.abs(pos[0]) <= NET_HALF_SPAN && pos[1] < h + BALL_R * 0.7) {
      const v = velAt(l, t);
      const dir = Math.sign(v[2]);
      const cord = pos[1] > h - 0.05;
      const next: Leg = cord
        ? {
            t0: t,
            p: [pos[0], h + BALL_R, dir * 0.05],
            v: [v[0] * 0.45, 1.9, v[2] * 0.3],
            a: [0, -G, 0],
            top: 0,
          }
        : {
            t0: t,
            p: [pos[0], pos[1], -dir * 0.08],
            v: [v[0] * 0.15, Math.min(0, v[1]) * 0.2, -v[2] * 0.05],
            a: [0, -G, 0],
            top: 0,
          };
      return { type: cord ? 'cord' : 'net', t, pos, impact: Math.abs(v[2]), next };
    }
  }

  const d = Math.min(dBounce, dWall, dStop);
  if (d === Infinity) return null;
  const t = l.t0 + d;
  const pos = posAt(l, t);
  const v = velAt(l, t);

  if (d === dStop) {
    return { type: 'stop', t, pos, impact: 0, next: { t0: t, p: pos, v: [0, 0, 0], a: [0, 0, 0], top: 0 } };
  }
  if (d === dWall) {
    pos[2] = Math.sign(v[2]) * (WALL_Z - 0.02);
    const next: Leg = {
      t0: t,
      p: pos,
      v: [v[0] * 0.6, rolling ? 0 : v[1] * 0.6, -v[2] * 0.25],
      a: rolling ? [0, 0, 0] : [0, -G, 0],
      top: 0,
    };
    if (rolling) next.a = [-next.v[0] / ROLL_TIME, 0, -next.v[2] / ROLL_TIME];
    return { type: 'wall', t, pos, impact: Math.abs(v[2]), next };
  }

  pos[1] = BALL_R;
  // Topspin kicks up and forward; backspin stays low and checks.
  const vy = -v[1] * surface.bounce * (1 + 0.18 * l.top);
  const keep = surface.skid * (1 + 0.12 * l.top);
  const vx = v[0] * keep;
  const vz = v[2] * keep;
  const next: Leg =
    vy < 0.7
      ? { t0: t, p: pos, v: [vx, 0, vz], a: [-vx / ROLL_TIME, 0, -vz / ROLL_TIME], top: 0 }
      : { t0: t, p: pos, v: [vx, vy, vz], a: [-vx * DRAG, -G, -vz * DRAG], top: l.top * 0.3 };
  return { type: 'bounce', t, pos, impact: Math.abs(v[1]), next };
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
  const g = spinGravity(s.top);
  const dx = s.target[0] - s.from[0];
  const dz = s.target[1] - s.from[2];
  const dist = Math.hypot(dx, dz);
  let T = Math.max(0.12, dist / s.speed);
  let leg!: Leg;
  for (let i = 0; i < 90; i++) {
    // Launch faster than the average speed to pay for what the air takes.
    const held = T * (1 - 0.5 * DRAG * T);
    const vz = dz / held;
    const ax = s.side * 7 - DRAG * (dx / held);
    leg = {
      t0,
      p: [...s.from],
      v: [(dx - 0.5 * ax * T * T) / T, (BALL_R - s.from[1] + 0.5 * g * T * T) / T, vz],
      a: [ax, -g, -DRAG * vz],
      top: s.top,
    };
    if (s.from[2] * s.target[1] >= 0) break; // Never crosses the net.
    const p = posAt(leg, t0 + crossing(leg.p[2], leg.v[2], leg.a[2], 0));
    if (p[1] >= netHeight(p[0]) + BALL_R + s.clearance) break;
    T *= 1.025;
  }
  return leg;
}
