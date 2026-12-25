import type { Swipe } from './sim/match';

interface Pt {
  x: number;
  y: number;
  t: number;
}

export interface InputHandlers {
  press(): void;
  /** `age` is how many seconds ago the flick began. */
  swipe(s: Omit<Swipe, 'at'>, age: number): void;
  tap(x: number, y: number): void;
  drag?(dx: number): void;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Turns raw pointer movement into flicks. Timing is taken from the moment the
 * finger starts moving fast, not from release, so "when I flicked" matches what
 * the player felt even if their finger was already resting on the glass.
 */
export class Input {
  private id: number | null = null;
  private pts: Pt[] = [];
  private start: Pt | null = null;
  private down: Pt | null = null;
  private done = false;
  enabled = true;

  constructor(
    el: HTMLElement,
    private readonly h: InputHandlers,
  ) {
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.id) this.id = null;
    });
    // iOS would otherwise scroll, zoom or select during fast play.
    el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private onDown(e: PointerEvent): void {
    // A new finger always takes over, so a resting palm cannot block a swing.
    if (!this.enabled) return;
    const p = { x: e.clientX, y: e.clientY, t: performance.now() };
    this.id = e.pointerId;
    this.pts = [p];
    this.start = this.down = p;
    this.done = false;
    this.h.press();
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.id || !this.start) return;
    const p = { x: e.clientX, y: e.clientY, t: performance.now() };
    const last = this.pts[this.pts.length - 1]!;
    this.h.drag?.(p.x - last.x);
    if (this.done) return;
    const dt = Math.max(1, p.t - last.t);
    const slow = Math.hypot(p.x - last.x, p.y - last.y) / dt < 0.14;
    if (slow && Math.hypot(p.x - this.start.x, p.y - this.start.y) < 26) {
      this.start = p;
      this.pts = [p];
      return;
    }
    this.pts.push(p);
    if (p.t - this.start.t > 150 && this.length() > this.minLength() * 1.6) this.commit();
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId !== this.id) return;
    this.id = null;
    if (this.done || !this.start || !this.down) return;
    if (this.length() >= this.minLength()) this.commit();
    else if (performance.now() - this.down.t < 350) this.h.tap(e.clientX, e.clientY);
  }

  /** The ball is on the racket: use whatever movement exists so far. */
  flush(): void {
    if (this.id !== null && !this.done && this.start && this.length() >= this.minLength()) this.commit();
  }

  private minLength(): number {
    return clamp(Math.min(window.innerWidth, window.innerHeight) * 0.055, 18, 44);
  }

  private length(): number {
    const a = this.start!;
    const b = this.pts[this.pts.length - 1]!;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  private commit(): void {
    const a = this.start!;
    const b = this.pts[this.pts.length - 1]!;
    this.done = true;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const unit = Math.min(window.innerWidth, window.innerHeight, 720);
    const speed = len / unit / Math.max(0.03, (b.t - a.t) / 1000);
    let bow = 0;
    for (const p of this.pts) {
      const d = ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
      if (Math.abs(d) > Math.abs(bow)) bow = d;
    }
    const touch = dy > 0 && Math.abs(dy) > Math.abs(dx) * 0.6;
    const age = (performance.now() - a.t) / 1000;
    this.h.swipe(
      {
        angle: clamp(Math.atan2(dx, Math.abs(dy)), -1.1, 1.1),
        power: clamp((speed - 0.8) / 3.4, 0, 1),
        // The ball bends the way the finger did: bulge right, and it swings out right.
        curve: Math.abs(bow) / len < 0.06 ? 0 : clamp((bow / len) * 4.5, -1, 1),
        touch,
      },
      age,
    );
  }
}
