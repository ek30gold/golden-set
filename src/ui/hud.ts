import type { Match } from '../sim/match';
import { h, svg } from './dom';

export type Tone = 'plain' | 'ball' | 'hot' | 'soft';

/** Scoreboard, calls and hints drawn over live play. */
export class Hud {
  private names: HTMLElement[] = [];
  private games: HTMLElement[] = [];
  private points: HTMLElement[] = [];
  private rows: HTMLElement[] = [];
  private board: HTMLElement;
  private flag: HTMLElement;
  private grade: HTMLElement;
  private call: HTMLElement;
  private hint: HTMLElement;
  private heat: HTMLElement;
  private rally: HTMLElement;
  private rallyScore: HTMLElement;
  private rallyLives: HTMLElement;
  private rallyMult: HTMLElement;
  private last = '';
  private callTimer = 0;

  constructor(
    private readonly root: HTMLElement,
    onPause: () => void,
  ) {
    const row = () => {
      const name = h('span', { class: 'name' });
      const g = h('span', { class: 'games' });
      const p = h('span', { class: 'points' });
      const r = h('div', { class: 'row' }, h('i', { class: 'dot' }), name, g, p);
      this.names.push(name);
      this.games.push(g);
      this.points.push(p);
      this.rows.push(r);
      return r;
    };
    this.flag = h('div', { class: 'flag' });
    this.board = h('div', { class: 'board' }, row(), row(), this.flag);
    this.rallyScore = h('b', null, '0');
    this.rallyMult = h('span', { class: 'mult' });
    this.rallyLives = h('span', { class: 'lives' });
    this.rally = h('div', { class: 'rally' }, this.rallyScore, this.rallyMult, this.rallyLives);
    this.grade = h('div', { class: 'grade', 'aria-hidden': 'true' });
    this.call = h('div', { class: 'call', role: 'status' });
    this.hint = h('div', { class: 'hint' });
    this.heat = h('div', { class: 'heat' }, h('i'), h('span', null, 'Heat shot ready'));
    const pause = h(
      'button',
      { class: 'pause', 'aria-label': 'Pause', onclick: onPause },
      svg('0 0 24 24', ['M7 5h3.4v14H7z', 'M13.6 5H17v14h-3.4z']),
    );
    root.append(h('div', { class: 'corner' }, this.board, this.rally, this.heat), pause, this.grade, this.call, this.hint);
  }

  show(kind: 'match' | 'rally' | 'coach' | null, names: [string, string] = ['', '']): void {
    this.root.hidden = kind === null;
    this.board.hidden = kind !== 'match';
    this.rally.hidden = kind !== 'rally';
    this.names.forEach((n, i) => (n.textContent = names[i]!));
    this.last = '';
    this.setHint('');
    this.call.className = 'call';
    this.grade.className = 'grade';
  }

  update(m: Match): void {
    this.heat.style.setProperty('--v', String(m.heat));
    this.heat.classList.toggle('some', m.heat > 0);
    this.heat.classList.toggle('full', m.heat >= 1);
    if (this.board.hidden) return;
    const s = m.score;
    const pts = s.pointText();
    const flag =
      m.phase === 'over'
        ? ''
        : s.isMatchPoint(0) || s.isMatchPoint(1)
          ? 'Match point'
          : s.isBreakPoint()
            ? 'Break point'
            : s.tiebreak && s.format.games > 0
              ? 'Tiebreak'
              : m.secondServe
                ? 'Second serve'
                : '';
    const key = `${s.games}|${pts}|${s.server}|${flag}`;
    if (key === this.last) return;
    this.last = key;
    for (const i of [0, 1] as const) {
      this.games[i]!.textContent = s.format.games ? String(s.games[i]) : '';
      this.points[i]!.textContent = pts[i];
      this.rows[i]!.classList.toggle('serving', s.server === i);
    }
    this.flag.textContent = flag;
    this.flag.classList.toggle('on', flag !== '');
  }

  setRally(score: number, mult: number, lives: number): void {
    this.rallyScore.textContent = score.toLocaleString('en-US');
    this.rallyMult.textContent = mult > 1 ? `×${mult}` : '';
    this.rallyLives.replaceChildren(...[0, 1, 2].map((i) => h('i', { class: i < lives ? 'on' : '' })));
  }

  /** Quick word about the strike, just above the player. */
  flashGrade(text: string, tone: Tone, sub = '', at?: { x: number; y: number }): void {
    if (at) {
      const w = window.innerWidth;
      this.grade.style.left = `${Math.min(w - 80, Math.max(80, at.x))}px`;
      this.grade.style.top = `${at.y}px`;
    }
    this.grade.replaceChildren(h('b', null, text), sub ? h('small', null, sub) : '');
    this.replay(this.grade, `grade show ${tone}`);
  }

  /** The umpire. */
  say(text: string, sub = '', tone: Tone = 'plain', ms = 1500): void {
    this.call.replaceChildren(h('b', null, text), sub ? h('small', null, sub) : '');
    this.replay(this.call, `call show ${tone}`);
    clearTimeout(this.callTimer);
    this.callTimer = window.setTimeout(() => this.call.classList.remove('show'), ms);
  }

  setHint(text: string): void {
    if (this.hint.textContent === text) return;
    this.hint.textContent = text;
    this.hint.classList.toggle('on', text !== '');
  }

  private replay(el: HTMLElement, cls: string): void {
    el.className = cls.replace(' show', '');
    void el.offsetWidth; // Restart the animation even if the same word repeats.
    el.className = cls;
  }
}
