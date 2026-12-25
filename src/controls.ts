import type { ShotType } from './sim/match';
import { h, svg } from './ui/dom';

export interface ControlHandlers {
  /** x right, z toward the camera, each -1..1. */
  stick(x: number, z: number): void;
  press(shot: ShotType): void;
  change(shot: ShotType): void;
  release(): void;
  /** Sideways drag on the court itself, used to turn the player in the locker. */
  drag(dx: number): void;
}

/** The pad is laid out so that each button sits in the direction you would swipe for it. */
const PAD: { shot: ShotType; label: string; dir: [number, number]; path: string }[] = [
  { shot: 'topspin', label: 'Topspin', dir: [0, 0], path: 'M3 19C9 3 24 1 37 20' },
  { shot: 'lob', label: 'Lob', dir: [0, -1], path: 'M5 21C10 -3 30 -3 35 21' },
  { shot: 'flat', label: 'Flat', dir: [1, 0], path: 'M3 13L37 17' },
  { shot: 'slice', label: 'Slice', dir: [-1, 0], path: 'M3 9C14 21 26 21 37 17' },
  { shot: 'drop', label: 'Drop', dir: [0, 1], path: 'M5 12C10 2 17 4 19 20' },
];
const KEYS: Record<string, ShotType> = { KeyK: 'topspin', Space: 'topspin', KeyI: 'lob', KeyL: 'flat', KeyJ: 'slice', KeyM: 'drop', Comma: 'drop' };
const MOVES: Record<string, [number, number]> = {
  KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const DEAD_ZONE = 0.16;
/** How far a thumb slides before a press becomes a swipe, px. */
const SWIPE = 24;

/**
 * Joystick on one side, shots on the other. The stick appears wherever the
 * thumb lands. Shots can be tapped or held on their buttons, or swiped from
 * anywhere on that half of the screen.
 */
export class Controls {
  private stickEl: HTMLElement;
  private knob: HTMLElement;
  private padEl: HTMLElement;
  private buttons = new Map<ShotType, HTMLElement>();
  private move: { id: number; x: number; y: number } | null = null;
  private hit: { id: number; x: number; y: number; from: ShotType; shot: ShotType } | null = null;
  private keys = new Set<string>();
  private keyShot: string | null = null;
  private dragging: { id: number; x: number } | null = null;
  private live = false;
  private swapped = false;

  constructor(
    private readonly root: HTMLElement,
    canvas: HTMLElement,
    private readonly on: ControlHandlers,
  ) {
    this.knob = h('i');
    this.stickEl = h('div', { class: 'stick' }, this.knob);
    this.padEl = h(
      'div',
      { class: 'pad' },
      PAD.map(({ shot, label, dir, path }) => {
        const b = h('div', { class: `shot ${shot}`, '--x': String(dir[0]), '--y': String(dir[1]) }, svg('0 0 40 24', [path]), h('span', null, label));
        this.buttons.set(shot, b);
        return b;
      }),
    );
    root.append(this.stickEl, this.padEl);

    root.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointerdown', (e) => (this.dragging = { id: e.pointerId, x: e.clientX }));
    window.addEventListener('pointermove', (e) => this.moved(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    window.addEventListener('keydown', (e) => this.key(e, true));
    window.addEventListener('keyup', (e) => this.key(e, false));
    window.addEventListener('blur', () => this.reset());
    // iOS would otherwise scroll, zoom or select during fast play.
    for (const el of [root, canvas]) {
      el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  show(on: boolean, swapped: boolean): void {
    this.live = on;
    this.swapped = swapped;
    this.root.hidden = !on;
    this.root.classList.toggle('swapped', swapped);
    this.reset();
  }

  /** Light the shot being wound up. */
  update(winding: { shot: ShotType; charge: number } | null): void {
    for (const [shot, el] of this.buttons) {
      const on = winding?.shot === shot;
      el.classList.toggle('on', on);
      if (on) el.style.setProperty('--charge', winding!.charge.toFixed(3));
    }
  }

  /** Let go of everything, for pauses and scene changes. */
  reset(): void {
    this.move = this.hit = this.dragging = null;
    this.keys.clear();
    this.keyShot = null;
    this.stickEl.removeAttribute('style');
    this.knob.removeAttribute('style');
    this.stickEl.classList.remove('on');
    this.on.stick(0, 0);
  }

  private get reach(): number {
    return this.stickEl.offsetWidth * 0.42 || 50;
  }

  private down(e: PointerEvent): void {
    if (!this.live) return;
    const stickSide = e.clientX < window.innerWidth * (this.swapped ? 0.54 : 0.46) !== this.swapped;
    if (stickSide) {
      if (this.move) return;
      const half = this.stickEl.offsetWidth / 2;
      // Keep the whole stick on screen when the thumb lands near an edge.
      const x = Math.min(window.innerWidth - half, Math.max(half, e.clientX));
      const y = Math.min(window.innerHeight - half, Math.max(half, e.clientY));
      this.move = { id: e.pointerId, x, y };
      Object.assign(this.stickEl.style, { left: `${x - half}px`, top: `${y - half}px`, right: 'auto', bottom: 'auto' });
      this.stickEl.classList.add('on');
      this.push(e.clientX, e.clientY);
      return;
    }
    if (this.hit) return;
    const from = this.under(e.clientX, e.clientY);
    this.hit = { id: e.pointerId, x: e.clientX, y: e.clientY, from, shot: from };
    this.on.press(from);
  }

  /** The button beneath a touch. Anywhere else counts as the middle one, ready to swipe. */
  private under(x: number, y: number): ShotType {
    let best: ShotType = 'topspin';
    let closest = 1.18; // Slightly forgiving edges.
    for (const [shot, el] of this.buttons) {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) / (r.width / 2);
      if (d < closest) {
        closest = d;
        best = shot;
      }
    }
    return best;
  }

  private moved(e: PointerEvent): void {
    if (e.pointerId === this.move?.id) this.push(e.clientX, e.clientY);
    else if (e.pointerId === this.hit?.id && this.hit.from === 'topspin') {
      const dx = e.clientX - this.hit.x;
      const dy = e.clientY - this.hit.y;
      const far = Math.hypot(dx, dy) > SWIPE;
      const shot: ShotType = !far ? 'topspin' : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'flat' : 'slice') : dy < 0 ? 'lob' : 'drop';
      if (shot !== this.hit.shot) {
        this.hit.shot = shot;
        this.on.change(shot);
      }
    } else if (e.pointerId === this.dragging?.id) {
      this.on.drag(e.clientX - this.dragging.x);
      this.dragging.x = e.clientX;
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.move?.id) {
      this.move = null;
      this.stickEl.removeAttribute('style');
      this.knob.removeAttribute('style');
      this.stickEl.classList.remove('on');
      this.on.stick(0, 0);
    } else if (e.pointerId === this.hit?.id) {
      this.hit = null;
      this.on.release();
    } else if (e.pointerId === this.dragging?.id) this.dragging = null;
  }

  private push(x: number, y: number): void {
    let dx = (x - this.move!.x) / this.reach;
    let dy = (y - this.move!.y) / this.reach;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    this.knob.style.transform = `translate(${dx * this.reach}px, ${dy * this.reach}px)`;
    // Full speed arrives before the rim, so running does not take a long stretch.
    const push = len < DEAD_ZONE ? 0 : Math.min(1, (Math.min(len, 1) - DEAD_ZONE) / 0.6);
    const n = Math.min(len, 1) || 1;
    this.on.stick((dx / n) * push, (dy / n) * push);
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.live) return;
    if (MOVES[e.code]) {
      if (down) this.keys.add(e.code);
      else this.keys.delete(e.code);
      let x = 0;
      let z = 0;
      for (const k of this.keys) {
        x += MOVES[k]![0];
        z += MOVES[k]![1];
      }
      const n = Math.max(1, Math.hypot(x, z));
      this.on.stick(x / n, z / n);
      e.preventDefault();
    } else if (KEYS[e.code]) {
      e.preventDefault();
      if (down && !e.repeat && !this.keyShot) {
        this.keyShot = e.code;
        this.on.press(KEYS[e.code]!);
      } else if (!down && this.keyShot === e.code) {
        this.keyShot = null;
        this.on.release();
      }
    }
  }
}
