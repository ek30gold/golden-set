import * as THREE from 'three';
import type { Look } from '../sim/roster';
import type { PlayerBody, SwingKind } from '../sim/match';
import { SWING_LEAD } from '../sim/match';

/**
 * A stylised athlete built from primitives and posed entirely in code: two-bone
 * IK for limbs, a distance-driven run cycle, and keyed racket paths that always
 * pass through the exact point where the simulation meets the ball.
 *
 * Local space: +y up, -z is where the player faces, +x is the racket side.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const UPPER_ARM = 0.29;
const FOREARM = 0.3;
const THIGH = 0.45;
const SHIN = 0.46;
const RACKET_REACH = 0.5;

interface Key {
  /** Seconds relative to contact. */
  t: number;
  hand: [number, number, number];
  dir: [number, number, number];
  yaw: number;
  lean: number;
}

/** `null` marks the contact key, which is solved from the real ball position. */
type Path = { pre: Key[]; contactDir: [number, number, number]; contactYaw: number; post: Key[] };

const k = (t: number, hand: Key['hand'], dir: Key['dir'], yaw: number, lean = 0.08): Key => ({ t, hand, dir, yaw, lean });

const DRIVE_FH: Path = {
  pre: [k(-0.3, [0.6, 1.24, 0.28], [0.25, 0.8, 0.5], -1.15), k(-0.12, [0.66, 0.86, 0.26], [0.55, -0.1, 0.8], -0.95)],
  contactDir: [0.86, 0.12, -0.32],
  contactYaw: -0.1,
  post: [k(0.13, [-0.12, 1.42, -0.5], [-0.35, 0.75, -0.5], 0.55), k(0.27, [-0.4, 1.45, -0.12], [-0.45, 0.2, 0.85], 0.85)],
};
const DRIVE_BH: Path = {
  pre: [k(-0.3, [-0.52, 1.16, 0.2], [-0.25, 0.75, 0.55], 1.15), k(-0.12, [-0.58, 0.84, 0.2], [-0.5, -0.1, 0.8], 0.95)],
  contactDir: [-0.86, 0.12, -0.32],
  contactYaw: 0.1,
  post: [k(0.13, [0.14, 1.4, -0.5], [0.4, 0.75, -0.45], -0.45), k(0.27, [0.44, 1.5, -0.14], [0.45, 0.35, 0.8], -0.75)],
};
const PATHS: Record<SwingKind, Path> = {
  fh: DRIVE_FH,
  bh: DRIVE_BH,
  fhVolley: {
    pre: [k(-0.3, [0.45, 1.3, -0.2], [0.35, 0.9, 0.1], -0.55), k(-0.12, [0.5, 1.32, -0.12], [0.4, 0.88, 0.2], -0.5)],
    contactDir: [0.62, 0.72, -0.25],
    contactYaw: -0.2,
    post: [k(0.14, [0.2, 1.05, -0.58], [0.45, 0.7, -0.5], 0.05), k(0.27, [0.16, 1.05, -0.5], [0.2, 0.85, -0.4], 0)],
  },
  bhVolley: {
    pre: [k(-0.3, [-0.32, 1.3, -0.18], [-0.35, 0.9, 0.1], 0.7), k(-0.12, [-0.36, 1.32, -0.1], [-0.4, 0.88, 0.2], 0.65)],
    contactDir: [-0.62, 0.72, -0.25],
    contactYaw: 0.35,
    post: [k(0.14, [-0.1, 1.05, -0.56], [-0.45, 0.7, -0.5], 0.1), k(0.27, [0.0, 1.05, -0.5], [-0.2, 0.85, -0.4], 0)],
  },
  fhTouch: {
    pre: [k(-0.3, [0.55, 1.45, 0.12], [0.3, 0.85, 0.4], -0.95), k(-0.12, [0.6, 1.36, 0.08], [0.45, 0.75, 0.45], -0.8)],
    contactDir: [0.8, 0.35, -0.3],
    contactYaw: -0.25,
    post: [k(0.16, [0.24, 0.86, -0.58], [0.55, 0.45, -0.65], 0.1), k(0.3, [0.1, 0.98, -0.55], [0.3, 0.7, -0.6], 0.15)],
  },
  bhTouch: {
    pre: [k(-0.3, [-0.5, 1.45, 0.1], [-0.3, 0.85, 0.4], 1.0), k(-0.12, [-0.54, 1.36, 0.06], [-0.45, 0.75, 0.45], 0.85)],
    contactDir: [-0.8, 0.35, -0.3],
    contactYaw: 0.35,
    post: [k(0.16, [-0.05, 0.88, -0.58], [-0.5, 0.45, -0.65], 0), k(0.3, [0.05, 0.98, -0.55], [-0.2, 0.7, -0.6], -0.05)],
  },
  smash: {
    pre: [k(-0.3, [0.42, 1.62, 0.26], [0.1, 0.85, 0.45], -0.9, -0.1), k(-0.12, [0.4, 1.66, 0.24], [0.15, -0.6, 0.75], -0.7, -0.1)],
    contactDir: [0.1, 0.97, -0.18],
    contactYaw: 0,
    post: [k(0.13, [0.05, 1.2, -0.55], [-0.1, -0.2, -0.95], 0.4, 0.3), k(0.28, [-0.32, 0.8, -0.35], [-0.45, -0.75, -0.2], 0.6, 0.32)],
  },
  serve: {
    pre: [k(-0.3, [0.46, 1.52, 0.26], [0.08, 0.9, 0.35], -1.0, -0.16), k(-0.12, [0.4, 1.6, 0.26], [0.2, -0.7, 0.65], -0.75, -0.12)],
    contactDir: [0.1, 0.97, -0.15],
    contactYaw: 0,
    post: [k(0.13, [0.02, 1.15, -0.56], [-0.1, -0.25, -0.95], 0.45, 0.32), k(0.3, [-0.36, 0.72, -0.34], [-0.45, -0.8, -0.1], 0.65, 0.34)],
  },
};

const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
const damp = (a: number, b: number, rate: number, dt: number) => a + (b - a) * (1 - Math.exp(-rate * dt));

function std(color: string, rough = 0.78): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });
}

class Limb {
  mesh: THREE.Mesh;
  constructor(r: number, len: number, mat: THREE.Material, r2 = r) {
    // Tapered capsule: a cylinder with rounded joints reads as one smooth limb.
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 5; i++) {
      const a = -Math.PI / 2 + (i / 5) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.cos(a) * r, -len / 2 + Math.sin(a) * r));
    }
    for (let i = 0; i <= 5; i++) {
      const a = (i / 5) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.cos(a) * r2, len / 2 + Math.sin(a) * r2));
    }
    this.mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 12), mat);
    this.mesh.castShadow = true;
  }
  private static d = V();
  place(a: THREE.Vector3, b: THREE.Vector3): void {
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    Limb.d.subVectors(b, a).normalize();
    this.mesh.quaternion.setFromUnitVectors(UP, Limb.d);
  }
}

/** Elbow or knee position for a two-bone chain, bending toward `pole`. */
function solveJoint(root: THREE.Vector3, end: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): THREE.Vector3 {
  const d = V().subVectors(end, root);
  let len = d.length();
  const max = (a + b) * 0.999;
  if (len > max) {
    d.multiplyScalar(max / len);
    end.copy(root).add(d);
    len = max;
  }
  d.normalize();
  const x = (a * a - b * b + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return root.clone().addScaledVector(d, x).addScaledVector(p, h);
}

export type Mood = 'play' | 'pose' | 'won' | 'lost' | 'champion';

export interface AthleteFrame {
  body: PlayerBody;
  now: number;
  dt: number;
  ball: THREE.Vector3;
  serving: boolean;
  tossing: boolean;
  tossAt: number;
  mood: Mood;
  moodAge: number;
  /** True while waiting for the other player to strike. */
  alert: boolean;
}

export class Athlete {
  readonly group = new THREE.Group();
  readonly scale: number;
  private rig = new THREE.Group();
  private parts: Record<string, Limb> = {};
  private torso: THREE.Mesh;
  private pelvis: THREE.Mesh;
  private skirt: THREE.Mesh | null = null;
  private neck: Limb;
  private head = new THREE.Group();
  private tail: THREE.Group | null = null;
  private racket = new THREE.Group();
  private hands: THREE.Mesh[] = [];
  private shoes: THREE.Group[] = [];
  private phase = 0;
  private cur = {
    hand: V(0.12, 1.05, -0.42),
    dir: V(-0.3, 0.8, -0.5).normalize(),
    off: V(-0.1, 1.1, -0.4),
    yaw: 0,
    lean: 0.1,
    crouch: 0.1,
    hipYaw: 0,
    run: 0,
    shift: 0,
    tail: 0,
  };
  private seenSwing: PlayerBody['swing'] = null;

  constructor(
    look: Look,
    private readonly facing: 1 | -1,
    leftHanded = false,
    /** Extra size for the distant player, who is small on a phone. */
    boost = 1,
  ) {
    this.scale = 1.18 * look.height * boost;
    const racketColor = look.accent;
    const skin = std(look.skin, 0.65);
    const shirt = std(look.shirt);
    const shorts = std(look.shorts);
    const accent = std(look.accent, 0.5);
    const white = std('#ffffff');
    const hair = std(look.hair, 0.9);

    const limb = (name: string, r: number, len: number, mat: THREE.Material, r2?: number) => {
      this.parts[name] = new Limb(r, len, mat, r2);
      this.rig.add(this.parts[name].mesh);
    };
    for (const s of ['L', 'R']) {
      limb(`sleeve${s}`, 0.062, UPPER_ARM * 0.5, shirt, 0.066);
      limb(`upper${s}`, 0.04, UPPER_ARM, skin, 0.045);
      limb(`fore${s}`, 0.031, FOREARM, skin, 0.04);
      limb(`thigh${s}`, 0.055, THIGH, skin, 0.072);
      limb(`short${s}`, 0.088, THIGH * 0.42, shorts, 0.092);
      limb(`shin${s}`, 0.036, SHIN, skin, 0.054);
      limb(`sock${s}`, 0.043, 0.13, white, 0.046);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.047, 12, 10), skin);
      hand.castShadow = true;
      this.hands.push(hand);
      this.rig.add(hand);
      this.shoes.push(this.makeShoe(white, accent));
    }
    limb('band', 0.045, 0.05, accent);

    const t = new THREE.LatheGeometry(
      [
        [0.001, -0.27],
        [0.13, -0.26],
        [0.15, -0.2],
        [0.143, -0.06],
        [0.168, 0.1],
        [0.186, 0.2],
        [0.165, 0.265],
        [0.09, 0.305],
        [0.001, 0.315],
      ].map(([x, y]) => new THREE.Vector2(x!, y!)),
      20,
    );
    t.scale(1.08, 1, 0.74);
    this.torso = new THREE.Mesh(t, shirt);
    this.torso.castShadow = true;
    // A single accent stripe across the chest keeps the players readable from afar.
    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.181, 0.173, 0.045, 20, 1, true), accent);
    stripe.scale.set(1.09, 1, 0.752);
    stripe.position.y = 0.12;
    this.torso.add(stripe);
    this.pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), shorts);
    this.pelvis.scale.set(1.05, 0.78, 0.8);
    this.pelvis.castShadow = true;
    this.rig.add(this.torso, this.pelvis);
    if (look.skirt) {
      const g = new THREE.CylinderGeometry(0.145, 0.27, 0.27, 20, 1, true);
      const m = shorts.clone();
      m.side = THREE.DoubleSide;
      this.skirt = new THREE.Mesh(g, m);
      this.skirt.scale.z = 0.84;
      this.skirt.castShadow = true;
      this.rig.add(this.skirt);
    }
    this.neck = new Limb(0.047, 0.1, skin);
    this.rig.add(this.neck.mesh);
    this.buildHead(look, skin, hair, accent);
    this.rig.add(this.head);
    this.buildRacket(racketColor);
    this.rig.add(this.racket, ...this.shoes);

    this.rig.scale.setScalar(this.scale);
    if (leftHanded) this.rig.scale.x *= -1;
    this.group.add(this.rig);
    if (facing === -1) this.rig.rotation.y = Math.PI;
  }

  private makeShoe(white: THREE.Material, accent: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const upper = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 10), white);
    upper.scale.set(0.86, 0.8, 1.85);
    upper.position.set(0, 0.035, -0.045);
    const sole = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 8), accent);
    sole.scale.set(0.95, 0.32, 1.98);
    sole.position.set(0, 0.0, -0.045);
    upper.castShadow = true;
    g.add(upper, sole);
    return g;
  }

  private buildHead(look: Look, skin: THREE.Material, hair: THREE.Material, accent: THREE.Material): void {
    const R = 0.128;
    const add = (m: THREE.Mesh, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1) => {
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.castShadow = true;
      this.head.add(m);
      return m;
    };
    const ball = (r: number, mat: THREE.Material) => new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), mat);
    add(ball(R, skin), 0, 0, 0, 0.92, 1.14, 0.98);
    const eye = std('#1b1a20', 0.3);
    add(ball(0.0155, eye), -0.045, 0.012, -0.119, 0.8, 1.25, 0.5);
    add(ball(0.0155, eye), 0.045, 0.012, -0.119, 0.8, 1.25, 0.5);
    add(ball(0.016, skin), 0, -0.022, -0.13, 0.8, 1, 1);
    add(ball(0.026, skin), -0.117, -0.005, 0.005, 0.5, 1, 0.8);
    add(ball(0.026, skin), 0.117, -0.005, 0.005, 0.5, 1, 0.8);
    // Scalp: a tilted dome covering the back and top.
    const dome = new THREE.Mesh(new THREE.SphereGeometry(R * 1.07, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.54), hair);
    dome.rotation.x = 0.55;
    add(dome, 0, 0.018, 0.012, 0.96, 1.12, 1.02);

    if (look.hairStyle === 'cap') {
      const crown = new THREE.Mesh(new THREE.SphereGeometry(R * 1.14, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.46), accent);
      crown.rotation.x = 0.06;
      add(crown, 0, 0.034, 0.004, 0.96, 1.05, 1.02);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.115, 0.012, 20, 1, false, Math.PI / 2, Math.PI), accent);
      brim.rotation.x = 0.12;
      add(brim, 0, 0.05, -0.085, 1, 1, 1.15);
    }
    if (look.hairStyle === 'band' || look.hairStyle === 'pony') {
      const band = new THREE.Mesh(new THREE.TorusGeometry(R * 1.02, 0.017, 8, 28), accent);
      band.rotation.x = Math.PI / 2 - 0.16;
      add(band, 0, 0.055, 0.0, 0.96, 1.02, 1.3);
    }
    if (look.hairStyle === 'bun') add(ball(0.062, hair), 0, 0.1, 0.13);
    if (look.hairStyle === 'curly') {
      const spots: [number, number, number, number][] = [
        [0, 0.15, 0.0, 0.07], [0.075, 0.12, -0.02, 0.06], [-0.075, 0.12, -0.02, 0.06], [0.1, 0.06, 0.05, 0.06],
        [-0.1, 0.06, 0.05, 0.06], [0, 0.1, 0.1, 0.075], [0.06, 0.0, 0.11, 0.06], [-0.06, 0.0, 0.11, 0.06],
        [0.035, 0.14, -0.07, 0.05], [-0.035, 0.14, -0.07, 0.05],
      ];
      for (const [x, y, z, r] of spots) add(ball(r, hair), x, y, z);
    }
    if (look.hairStyle === 'pony') {
      this.tail = new THREE.Group();
      this.tail.position.set(0, 0.085, 0.125);
      const l = new Limb(0.018, 0.22, hair, 0.04);
      l.place(V(0, -0.26, 0.06), V(0, 0, 0.02));
      this.tail.add(l.mesh);
      this.head.add(this.tail);
    }
  }

  private buildRacket(color: string): void {
    const frame = std(color, 0.35);
    const grip = std('#f2f2ee', 0.9);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.2, 10), grip);
    handle.position.y = 0.03;
    const throatGeo = new THREE.CylinderGeometry(0.009, 0.01, 0.2, 8);
    for (const s of [-1, 1]) {
      const th = new THREE.Mesh(throatGeo, frame);
      th.position.set(s * 0.036, 0.215, 0);
      th.rotation.z = -s * 0.36;
      this.racket.add(th);
    }
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.0115, 8, 36), frame);
    hoop.scale.y = 1.25;
    hoop.position.y = 0.455;
    const strings = new THREE.Mesh(new THREE.CircleGeometry(0.124, 28), stringMaterial());
    strings.scale.y = 1.25;
    strings.position.y = 0.455;
    for (const m of [handle, hoop, strings]) {
      m.castShadow = m !== strings;
      this.racket.add(m);
    }
  }

  setVisible(v: boolean): void {
    this.group.visible = v;
  }

  /** Convert a world point into this athlete's local space. */
  private toLocal(p: THREE.Vector3): THREE.Vector3 {
    const l = p.clone().sub(this.group.position);
    l.x /= this.rig.scale.x * this.facing;
    l.z /= this.scale * this.facing;
    l.y /= this.scale;
    return l;
  }

  update(f: AthleteFrame): void {
    const { body, dt } = f;
    const c = this.cur;
    this.group.position.set(body.x, 0, body.z);

    const lx = (body.vx * this.facing) / (this.rig.scale.x < 0 ? -1 : 1);
    const lz = body.vz * this.facing;
    const speed = Math.hypot(lx, lz);
    c.run = damp(c.run, Math.min(1, speed / 3), 10, dt);

    // ---- racket target
    const hand = V();
    const dir = V();
    let yaw = 0;
    let lean = 0.12;
    let rate = 14;
    let offhand: THREE.Vector3 | null = null;
    let armed = false;

    const swing = body.swing ?? this.seenSwing;
    if (body.swing) this.seenSwing = body.swing;
    const plan = body.plan;
    let path: Path | null = null;
    let tau = 0;
    let contact: THREE.Vector3 | null = null;
    let kind: SwingKind | null = null;

    if (swing && f.now - swing.t < 0.42 && f.now - swing.t > -0.5 && f.mood === 'play') {
      kind = swing.kind;
      path = PATHS[kind];
      tau = f.now - swing.t;
      contact = this.toLocal(V(...swing.pos));
    } else if (plan && f.mood === 'play' && plan.t - f.now < 0.95) {
      // Racket back early, then wait at the top of the backswing.
      kind = plan.kind;
      path = PATHS[kind];
      tau = Math.min(f.now - plan.t, -SWING_LEAD);
      contact = this.toLocal(V(...plan.ball));
      if (tau < -0.3) tau = -0.3;
    } else if (!body.swing) this.seenSwing = null;

    if (path && kind && contact) {
      armed = true;
      const cd = V(...path.contactDir).normalize();
      if (kind !== 'serve' && kind !== 'smash') {
        // Angle the racket toward balls above or below the waist.
        cd.y += THREE.MathUtils.clamp((contact.y - 1.0) * 0.9, -0.55, 0.8);
        cd.normalize();
      }
      const ch = contact.clone().addScaledVector(cd, -RACKET_REACH);
      const keys = [
        ...path.pre.map((q) => ({ t: q.t, hand: V(...q.hand), dir: V(...q.dir).normalize(), yaw: q.yaw, lean: q.lean })),
        { t: 0, hand: ch, dir: cd, yaw: path.contactYaw, lean: kind === 'serve' ? 0.1 : 0.14 },
        ...path.post.map((q) => ({ t: q.t, hand: V(...q.hand), dir: V(...q.dir).normalize(), yaw: q.yaw, lean: q.lean })),
      ];
      const last = keys[keys.length - 1]!;
      if (tau >= last.t) {
        hand.copy(last.hand);
        dir.copy(last.dir);
        yaw = last.yaw;
        lean = last.lean;
      } else {
        let i = 0;
        while (i < keys.length - 2 && tau > keys[i + 1]!.t) i++;
        const a = keys[i]!;
        const b = keys[i + 1]!;
        const u = THREE.MathUtils.clamp((tau - a.t) / (b.t - a.t), 0, 1);
        const p0 = keys[Math.max(0, i - 1)]!.hand;
        const p3 = keys[Math.min(keys.length - 1, i + 2)]!.hand;
        for (const ax of ['x', 'y', 'z'] as const) hand[ax] = catmull(p0[ax], a.hand[ax], b.hand[ax], p3[ax], u);
        dir.copy(a.dir).lerp(b.dir, u).normalize();
        yaw = a.yaw + (b.yaw - a.yaw) * u;
        lean = a.lean + (b.lean - a.lean) * u;
      }
      rate = tau > -SWING_LEAD * 0.9 ? 70 : 16;
      // Lunge the body toward balls the arm cannot cover.
      const want = THREE.MathUtils.clamp(contact.x - Math.sign(contact.x) * 0.95, -0.55, 0.55);
      c.shift = damp(c.shift, Math.abs(contact.x) > 0.95 && tau > -0.25 && tau < 0.2 ? want : 0, 14, dt);
      if ((kind === 'bh' || kind === 'bhVolley') && kind === 'bh') offhand = hand.clone().addScaledVector(dir, 0.09);
      else if (tau < -0.05) offhand = V(-0.36, 1.32, -0.42);
      if (kind === 'serve' || kind === 'smash') {
        const raise = smooth(1 - Math.max(0, tau + 0.16) / 0.16);
        offhand = V(-0.16, 1.0 + raise * 0.92, -0.32);
      }
    } else {
      c.shift = damp(c.shift, 0, 10, dt);
      hand.set(0.13, 1.02, -0.43);
      dir.set(-0.42, 0.72, -0.5).normalize();
      if (c.run > 0.25) {
        // Pump the arms while running.
        const p = Math.sin(this.phase);
        hand.set(0.3, 1.0 + 0.06 * p, -0.25 + 0.16 * p * c.run);
        dir.set(0.1, 0.75, -0.6).normalize();
        offhand = V(-0.32, 1.0 - 0.06 * p, -0.2 - 0.2 * p * c.run);
      } else offhand = hand.clone().addScaledVector(dir, 0.2);
    }

    if (f.serving && f.mood === 'play' && !armed) {
      hand.set(0.2, 0.98, -0.36);
      dir.set(-0.1, 0.35, -0.93).normalize();
      offhand = V(-0.24, 0.92, -0.34);
      yaw = -0.45;
    }
    if (f.tossing) {
      const u = smooth(f.tossAt / 0.34);
      offhand = V(-0.12, 0.95 + u * 1.0, -0.36);
      if (!armed || tau <= -0.3) {
        const w = smooth((f.tossAt - 0.1) / 0.45);
        hand.set(0.2 + 0.26 * w, 0.95 + 0.57 * w, -0.3 + 0.56 * w);
        dir.set(0.05, 0.3 + 0.6 * w, -0.9 + 1.25 * w).normalize();
        yaw = -0.45 - 0.55 * w;
        lean = -0.16 * w;
        rate = 18;
      }
    }

    let headPitch = 0;
    if (f.mood === 'pose') {
      // Portrait stance: racket out to the side so it never hides the face.
      hand.set(0.4, 1.0, -0.14);
      dir.set(0.5, 0.84, -0.1).normalize();
      offhand = V(-0.3, 0.97, 0.0);
      yaw = 0.12;
      lean = 0;
    }
    if (f.mood === 'won' || f.mood === 'champion') {
      const p = Math.sin(f.moodAge * (f.mood === 'champion' ? 7 : 11)) * Math.max(0, 1 - f.moodAge * (f.mood === 'champion' ? 0 : 0.6));
      if (f.mood === 'champion') {
        hand.set(0.36, 1.92 + 0.05 * p, -0.08);
        dir.set(0.15, 0.95, 0).normalize();
        offhand = V(-0.38, 1.9 - 0.05 * p, -0.08);
        headPitch = -0.25;
      } else {
        hand.set(0.3, 0.92, -0.2);
        dir.set(0.2, -0.2, -0.95).normalize();
        offhand = V(-0.3, 1.38 + 0.1 * p, -0.36);
      }
      lean = 0.02;
      rate = 10;
    } else if (f.mood === 'lost') {
      hand.set(0.34, 0.76, -0.1);
      dir.set(0.15, -0.65, -0.7).normalize();
      offhand = V(-0.3, 0.8, -0.05);
      lean = 0.16;
      headPitch = 0.42;
      rate = 6;
    }

    // ---- blend toward the target pose
    const a = 1 - Math.exp(-rate * dt);
    c.hand.lerp(hand, a);
    c.dir.lerp(dir, a).normalize();
    c.off.lerp(offhand ?? V(-0.3, 1.05, -0.32), 1 - Math.exp(-Math.min(rate, 26) * dt));
    c.yaw = damp(c.yaw, yaw, Math.min(rate, 34), dt);
    c.lean = damp(c.lean, lean + c.run * 0.1, 12, dt);
    const crouch = f.mood !== 'play' ? 0.01 : armed ? 0.09 : f.serving ? 0.02 : f.alert ? 0.11 : 0.05;
    c.crouch = damp(c.crouch, crouch, 9, dt);

    // ---- hips and feet
    const idle = Math.sin(f.now * 7.5) * 0.014 * (f.alert ? 1 : 0.35) * (1 - c.run);
    const hop = f.mood === 'champion' ? Math.abs(Math.sin(f.moodAge * 6)) * 0.16 : 0;
    const airborne = kind === 'serve' && tau > -0.1 && tau < 0.16 ? Math.sin(((tau + 0.1) / 0.26) * Math.PI) * 0.1 : 0;
    const bob = Math.abs(Math.sin(this.phase)) * 0.035 * c.run;
    const hipY = 0.94 - c.crouch + idle + hop + airborne + bob;
    const wantHip = speed > 0.6 && !armed ? THREE.MathUtils.clamp(-lx * 0.22, -0.9, 0.9) : c.yaw * 0.45;
    c.hipYaw = damp(c.hipYaw, wantHip, 9, dt);
    const hips = V(c.shift, hipY, 0);
    const strideLen = 0.75 + speed * 0.23;
    this.phase += (speed * dt * Math.PI * 2) / (strideLen * 2 * this.scale) + (speed < 0.2 ? 0 : 0);

    const hipSide = V(Math.cos(c.hipYaw), 0, -Math.sin(c.hipYaw));
    const feet: THREE.Vector3[] = [];
    const vdir = speed > 0.05 ? V(lx / speed, 0, lz / speed) : V(0, 0, -1);
    [-1, 1].forEach((s, i) => {
      const ph = this.phase + (i ? Math.PI : 0);
      const stance = armed ? 0.27 : 0.2 - c.run * 0.09;
      const foot = hipSide.clone().multiplyScalar(s * stance);
      foot.x += c.shift * 0.35;
      if (armed) foot.z += -s * c.yaw * 0.16;
      foot.addScaledVector(vdir, Math.cos(ph) * strideLen * 0.42 * c.run);
      foot.y = 0.045 + Math.max(0, -Math.sin(ph)) * 0.2 * c.run + hop + airborne;
      feet.push(foot);
    });

    // ---- torso
    const chest = V(Math.sin(c.yaw) * -0.02, 0.36, -Math.sin(c.lean) * 0.34).add(hips);
    chest.x += c.shift * 0.25;
    this.torso.position.copy(hips).lerp(chest, 0.72);
    this.torso.rotation.set(-c.lean, c.yaw, -c.shift * 0.5, 'YXZ');
    this.pelvis.position.copy(hips);
    this.pelvis.rotation.y = c.hipYaw;
    if (this.skirt) {
      this.skirt.position.copy(hips).add(V(0, -0.07, 0));
      this.skirt.rotation.set(-lz * 0.02, c.hipYaw, lx * 0.02);
    }

    const sideDir = V(Math.cos(c.yaw), 0, -Math.sin(c.yaw));
    const neckBase = V(0, 0.255, 0).applyEuler(this.torso.rotation).add(this.torso.position);
    const shR = V(0.185, 0.185, 0).applyEuler(this.torso.rotation).add(this.torso.position);
    const shL = V(-0.185, 0.185, 0).applyEuler(this.torso.rotation).add(this.torso.position);

    // ---- arms
    const hR = c.hand.clone();
    const hL = c.off.clone();
    this.arm('R', shR, hR, sideDir.clone().multiplyScalar(0.7).add(V(0, -0.75, 0.25)));
    this.arm('L', shL, hL, sideDir.clone().multiplyScalar(-0.7).add(V(0, -0.75, 0.25)));
    this.hands[1]!.position.copy(hR);
    this.hands[0]!.position.copy(hL);

    // ---- racket: long axis along `dir`, face toward the net
    const y = c.dir;
    const z = V(0, 0, -1).addScaledVector(y, y.z).normalize();
    if (z.lengthSq() < 0.01) z.set(0, 1, 0);
    const x = V().crossVectors(y, z);
    this.racket.position.copy(hR);
    this.racket.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));

    // ---- legs
    [-1, 1].forEach((s, i) => {
      const n = s === -1 ? 'L' : 'R';
      const hip = hips.clone().addScaledVector(hipSide, s * 0.085);
      const ankle = feet[i]!.clone().add(V(0, 0.05, 0));
      const fwd = V(-Math.sin(c.hipYaw) + s * 0.18, 0, -Math.cos(c.hipYaw));
      const knee = solveJoint(hip, ankle, THIGH, SHIN, fwd);
      this.parts[`thigh${n}`]!.place(knee, hip);
      this.parts[`short${n}`]!.place(hip.clone().lerp(knee, 0.44), hip.clone().lerp(knee, 0.04));
      this.parts[`shin${n}`]!.place(ankle, knee);
      this.parts[`sock${n}`]!.place(ankle.clone().add(V(0, 0.01, 0)), ankle.clone().lerp(knee, 0.24));
      const shoe = this.shoes[i]!;
      shoe.position.copy(ankle).add(V(0, -0.055, 0));
      const lift = ankle.y - 0.095 - hop - airborne;
      shoe.rotation.set(-lift * 2.6, c.hipYaw - s * 0.16, 0, 'YXZ');
    });

    // ---- head follows the ball
    const headPos = neckBase.clone().add(V(0, 0.16, -0.02 - c.lean * 0.06));
    this.neck.place(neckBase.clone().add(V(0, -0.02, 0)), headPos.clone().add(V(0, -0.06, 0)));
    this.head.position.copy(headPos);
    const look = this.toLocal(f.ball).sub(headPos);
    const flat = Math.hypot(look.x, look.z);
    const yawTo = f.mood === 'play' ? THREE.MathUtils.clamp(Math.atan2(-look.x, -look.z), -1.15, 1.15) : 0;
    const pitchTo =
      f.mood === 'play' ? THREE.MathUtils.clamp(Math.atan2(look.y, Math.max(0.3, flat)), -0.6, 0.8) : -headPitch;
    this.head.rotation.set(
      damp(this.head.rotation.x, pitchTo, 12, dt),
      damp(this.head.rotation.y, yawTo, 12, dt),
      0,
      'YXZ',
    );
    if (this.tail) {
      c.tail = damp(c.tail, THREE.MathUtils.clamp(lz * -0.12 + Math.sin(this.phase * 2) * 0.2 * c.run, -0.8, 0.8), 7, dt);
      this.tail.rotation.set(c.tail, 0, THREE.MathUtils.clamp(-lx * 0.1, -0.6, 0.6));
    }
  }

  private arm(n: 'L' | 'R', shoulder: THREE.Vector3, hand: THREE.Vector3, pole: THREE.Vector3): void {
    const elbow = solveJoint(shoulder, hand, UPPER_ARM, FOREARM, pole);
    this.parts[`upper${n}`]!.place(elbow, shoulder);
    this.parts[`sleeve${n}`]!.place(shoulder.clone().lerp(elbow, 0.56), shoulder.clone().lerp(elbow, 0.04));
    this.parts[`fore${n}`]!.place(hand, elbow);
    if (n === 'R') this.parts['band']!.place(hand.clone().lerp(elbow, 0.16), hand.clone().lerp(elbow, 0.32));
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.group.removeFromParent();
  }
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  // Reduced tension: full Catmull-Rom overshoots on the short, fast contact segment.
  const m1 = (p2 - p0) * 0.35;
  const m2 = (p3 - p1) * 0.35;
  return (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2;
}

let strings: THREE.MeshBasicMaterial | null = null;
function stringMaterial(): THREE.MeshBasicMaterial {
  if (strings) return strings;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,0.85)';
  g.lineWidth = 2.5;
  for (let i = 8; i < 128; i += 11) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 128);
    g.moveTo(0, i);
    g.lineTo(128, i);
    g.stroke();
  }
  strings = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c),
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  return strings;
}
