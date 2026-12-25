import * as THREE from 'three';
import { BALL_R, type Side } from '../sim/court';
import type { Look, VenueId } from '../sim/roster';
import type { Match } from '../sim/match';
import { Athlete, type Mood } from './athlete';
import { Effects } from './effects';
import { feltTexture } from './textures';
import { glowTexture, Venue } from './venue';

export type Shot = 'play' | 'menu' | 'versus' | 'victory' | 'locker';

/** Drawn larger than life so it reads on a phone, but small enough to look fast. */
const BALL_VISUAL = 0.078;
/** It never shrinks below this many pixels across, however far away. */
const BALL_PIXELS = 3.8;

/** Owns the WebGL scene: venue, athletes, ball and camera. Reads the match, never changes it. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.3, 600);
  venue!: Venue;
  effects: Effects;
  athletes: [Athlete, Athlete] | null = null;
  shot: Shot = 'menu';
  victor: Side = 0;
  private ball: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private camPos = new THREE.Vector3(0, 8, 24);
  private camLook = new THREE.Vector3(0, 1, 0);
  private camFov = 50;
  private follow = 0;
  private shake = 0;
  private clock = 0;
  private spin = 0;
  private moods: [Mood, Mood] = ['play', 'play'];
  /** Soft dark patch that seats each player on the court. */
  private grounding: THREE.Mesh[] = [];
  private moodAt = 0;
  private pixelRatio: number;
  private drawnAt = -1;
  private slowFrames = 0;
  private frames = 0;

  /** `lite` is for automated tests on machines with no graphics hardware. */
  constructor(canvas: HTMLCanvasElement, private readonly lite = false) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !lite, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = !lite;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.pixelRatio = lite ? 0.2 : Math.min(window.devicePixelRatio || 1, 2);

    this.ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_VISUAL, 20, 16),
      new THREE.MeshStandardMaterial({ map: feltTexture(), emissive: '#b6e000', emissiveIntensity: 0.32, roughness: 0.95 }),
    );
    this.ball.castShadow = true;
    // A soft blob straight below the ball: the sun's own shadow lands too far away to judge height by.
    const blob = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.4, depthWrite: false });
    this.ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL_VISUAL * 1.25, 20), blob);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.ball, this.ballShadow);
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.5), new THREE.MeshBasicMaterial({ color: '#000000', map: glowTexture(), transparent: true, opacity: 0.5, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.012;
      this.grounding.push(m);
      this.scene.add(m);
    }
    this.effects = new Effects(this.scene);
    this.resize();
  }

  setVenue(id: VenueId, eventName: string): void {
    this.venue?.dispose();
    this.venue = new Venue(id, eventName, this.renderer);
    this.scene.environment = this.venue.environment;
    // Dusk skies would dye everything their own colour; the floodlights do more of the work there.
    this.scene.environmentIntensity = id === 'rooftop' || id === 'aurora' ? 0.4 : 0.9;
    this.scene.add(this.venue.group);
    const f = this.venue.theme.fog;
    this.scene.fog = new THREE.Fog(f[0], f[1], f[2]);
    this.effects.reset(this.venue.theme);
  }

  setAthletes(near: { look: Look; left: boolean }, far: { look: Look; left: boolean }): void {
    this.athletes?.forEach((a) => a.dispose());
    this.athletes = [new Athlete(near.look, 1, near.left), new Athlete(far.look, -1, far.left, 1.12)];
    for (const a of this.athletes) this.scene.add(a.group);
    this.moods = ['play', 'play'];
  }

  setMoods(near: Mood, far: Mood): void {
    this.moods = [near, far];
    this.moodAt = this.clock;
  }

  bump(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Jump straight to the current framing instead of easing to it. */
  cut(match: Match): void {
    const v = this.framing(match);
    this.camPos.copy(v.pos);
    this.camLook.copy(v.look);
    this.camFov = v.fov;
  }

  private framing(match: Match): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
    const aspect = this.camera.aspect;
    // 0 = tall phone, 1 = wide screen.
    const wide = THREE.MathUtils.clamp((aspect - 0.5) / 1.1, 0, 1);
    const mix = (a: number, b: number) => a + (b - a) * wide;
    const t = this.clock;
    if (this.shot === 'menu') {
      const a = Math.sin(t * 0.05) * mix(0.22, 0.5) + mix(0.2, 0.35);
      const r = mix(29, 20);
      return {
        pos: new THREE.Vector3(Math.sin(a) * r, mix(7.5, 4.6), Math.cos(a) * r),
        // Aim off-centre so the players sit clear of the menu.
        look: wide > 0.5 ? new THREE.Vector3(Math.cos(a) * 4.2, 1.6, -Math.sin(a) * 4.2) : new THREE.Vector3(0, -4.4, 0),
        fov: mix(56, 38),
      };
    }
    if (this.shot === 'versus') {
      const b = match.bodies[1];
      const drift = Math.sin(t * 0.4) * 0.3;
      return {
        pos: new THREE.Vector3(b.x + mix(0.9, 1.7) + drift, mix(1.5, 1.45), b.z + mix(5.6, 4.6)),
        look: new THREE.Vector3(b.x + mix(0, 1.05), mix(0.62, 1.12), b.z),
        fov: mix(46, 36),
      };
    }
    if (this.shot === 'locker') {
      const b = match.bodies[0];
      const a = Math.PI + this.spin;
      const r = mix(5.6, 4.7);
      const side = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a));
      return {
        pos: new THREE.Vector3(b.x + Math.sin(a) * r, 1.6, b.z + Math.cos(a) * r),
        look: new THREE.Vector3(b.x, mix(0.05, 1.05), b.z).addScaledVector(side, mix(0, 1.15)),
        fov: mix(46, 38),
      };
    }
    if (this.shot === 'victory') {
      const b = match.bodies[this.victor];
      const f = this.victor === 0 ? -1 : 1;
      const a = t * 0.22;
      return {
        pos: new THREE.Vector3(b.x + Math.sin(a) * 1.8, 1.35, b.z + f * mix(7, 5.6)),
        look: new THREE.Vector3(b.x + f * mix(0, 1.35), mix(0.35, 1.2), b.z),
        fov: mix(46, 40),
      };
    }
    // Play: behind the baseline, high enough to read depth. Portrait sits higher and further back.
    const x = this.follow;
    const pos = new THREE.Vector3(x * mix(0.8, 0.6), mix(15.6, 9.4), mix(27, 25.4));
    const look = new THREE.Vector3(x * mix(0.7, 0.42), 0, mix(5.6, 4.1)); // Low, so the thumbs cover clay and not the player.
    // Fit the near baseline across the screen whatever the shape.
    const dist = Math.hypot(pos.y, pos.z - 12);
    const halfW = mix(5.0, 9.4);
    const need = 2 * Math.atan(halfW / dist / aspect) * (180 / Math.PI);
    return { pos, look, fov: THREE.MathUtils.clamp(need, mix(54, 37), 66) };
  }

  rotateLocker(d: number): void {
    this.spin += d;
  }

  project(p: [number, number, number]): { x: number; y: number } {
    const v = new THREE.Vector3(...p).project(this.camera);
    return { x: ((v.x + 1) / 2) * window.innerWidth, y: ((1 - v.y) / 2) * window.innerHeight };
  }

  /** `simDt` is slowed match time; `dt` is real time; `ahead` is how far this frame falls past the last match step. */
  render(match: Match, dt: number, simDt: number, showCue: boolean, ahead = 0): void {
    this.clock += dt;
    this.adapt(dt);
    const p = match.ballAt(ahead);
    const pos = new THREE.Vector3(...p);
    const perPixel = (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.position.distanceTo(pos)) / window.innerHeight;
    const size = Math.max(1, (perPixel * BALL_PIXELS) / 2 / BALL_VISUAL);
    this.ball.scale.setScalar(size);
    this.ball.position.copy(pos);
    this.ball.position.y += BALL_VISUAL * size - BALL_R; // Sit on the court, not in it.
    this.ball.rotation.x += simDt * -Math.sign(match.ballVelocity[2]) * match.leg.top * -40;
    this.ballShadow.position.set(p[0], 0.014, p[2]);
    const h = Math.max(0, p[1]);
    this.ballShadow.scale.setScalar(size * (1 + h * 0.22));
    (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = 0.42 / (1 + h * 0.4);
    const hideBall = this.shot === 'versus' || this.shot === 'locker' || this.shot === 'victory';
    this.ball.visible = this.ballShadow.visible = !hideBall;

    if (this.athletes) {
      const server = match.server;
      const lastHitter = match.phase === 'rally' ? (match.bodies[0].plan ? 1 : 0) : -1;
      this.athletes.forEach((a, i) => {
        const b = match.bodies[i as Side];
        const body = { ...b, x: b.x + b.vx * ahead, z: b.z + b.vz * ahead };
        const shown = !(this.shot === 'versus' && i === 0);
        a.setVisible(shown);
        this.grounding[i]!.visible = shown;
        this.grounding[i]!.position.x = body.x;
        this.grounding[i]!.position.z = body.z;
        a.update({
          body,
          now: match.now + ahead,
          dt: Math.max(simDt, dt * 0.15),
          ball: pos,
          serving: match.phase === 'ready' && server === i && match.opts.mode !== 'rally' && !(match.opts.mode === 'practice' && server === 1),
          tossing: match.phase === 'toss' && server === i,
          tossAt: match.phase === 'toss' ? match.now + ahead - match.leg.t0 : 0,
          mood: this.shot === 'versus' || this.shot === 'locker' ? 'pose' : this.moods[i as Side],
          moodAge: this.clock - this.moodAt,
          alert: match.phase !== 'dead' && lastHitter !== i,
        });
      });
    }

    this.effects.update(match, pos, this.camera, dt, simDt, showCue, !hideBall);
    this.venue.update(dt);

    // Track the player and lean toward the ball without ever swinging enough to disorient.
    const b = match.bodies[0];
    const aim = match.phase === 'rally' ? b.x * 0.92 + p[0] * 0.08 : b.x * 0.8;
    this.follow += (aim - this.follow) * (1 - Math.exp(-dt * 3.2));
    const f = this.framing(match);
    const ease = 1 - Math.exp(-dt * (this.shot === 'play' ? 5 : 3.2));
    this.camPos.lerp(f.pos, ease);
    this.camLook.lerp(f.look, ease);
    this.camFov += (f.fov - this.camFov) * ease;
    this.shake *= Math.exp(-dt * 9);
    const s = this.shake * 0.22;
    this.camera.position.set(
      this.camPos.x + Math.sin(this.clock * 71) * s,
      this.camPos.y + Math.cos(this.clock * 83) * s,
      this.camPos.z,
    );
    this.camera.lookAt(this.camLook);
    if (Math.abs(this.camera.fov - this.camFov) > 0.001) {
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
    // Without graphics hardware, drawing every frame would starve the game itself.
    if (this.lite && this.clock - this.drawnAt < 0.12) return;
    this.drawnAt = this.clock;
    this.renderer.render(this.scene, this.camera);
  }

  /** Drop quality one notch if the device cannot hold a smooth frame rate. */
  private adapt(dt: number): void {
    this.frames++;
    if (this.frames < 90 || dt > 0.25) return;
    this.slowFrames = dt > 1 / 45 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames > 50 && (this.pixelRatio > 1 || this.venue.sun.castShadow)) {
      // Then give up sun shadows; the soft patch under each player remains.
      if (this.pixelRatio <= 1) this.venue.sun.castShadow = false;
      this.pixelRatio = Math.max(1, this.pixelRatio - 0.35);
      this.slowFrames = 0;
      this.frames = 0;
      this.resize();
    }
  }
}
