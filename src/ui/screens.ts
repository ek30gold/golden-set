import {
  HAIRS,
  HAIR_STYLES,
  KITS,
  MAX_LEVEL,
  SKINS,
  UPGRADES,
  freeStars,
  nextOpponent,
  profile,
  saveProfile,
  totalStars,
  unlocked,
  type Assist,
  type Upgrade,
} from '../profile';
import { FORMATS, TOUR, type Opponent, type TourStop } from '../sim/roster';
import type { Match, SideStats } from '../sim/match';
import { THEMES } from '../render/venue';
import { h, starIcon, stars, svg } from './dom';

export interface Actions {
  home(): void;
  tour(): void;
  versus(stop: number, round: number): void;
  playTour(stop: number, round: number): void;
  quick(): void;
  playQuick(): void;
  rally(): void;
  coach(): void;
  locker(): void;
  settings(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  lookChanged(): void;
  settingsChanged(): void;
  venuePreview(i: number): void;
  resetAll(): void;
  tap(): void;
}

const ALL = TOUR.flatMap((s, si) => s.opponents.map((o, r) => ({ o, s, si, r })));
export const findOpponent = (id: string) => ALL.find((e) => e.o.id === id)!;
export const allOpponents = ALL;

const BACK = 'M15 5l-7 7 7 7';

export class Screens {
  portraits = new Map<string, string>();
  constructor(
    private readonly root: HTMLElement,
    private readonly act: Actions,
  ) {}

  clear(): void {
    this.root.replaceChildren();
    this.root.className = '';
  }

  private set(cls: string, ...nodes: (HTMLElement | null)[]): void {
    this.root.className = `screen ${cls}`;
    this.root.replaceChildren(...nodes.filter((n) => n !== null));
    this.root.scrollTop = 0;
  }

  private btn(label: string, fn: () => void, cls = '', attrs: Record<string, string | boolean> = {}): HTMLButtonElement {
    return h('button', { class: `btn ${cls}`, ...attrs, onclick: () => (this.act.tap(), fn()) }, label);
  }

  private header(title: string, back: () => void, right: HTMLElement | null = null): HTMLElement {
    return h(
      'header',
      { class: 'top' },
      h('button', { class: 'back', 'aria-label': 'Back', onclick: () => (this.act.tap(), back()) }, svg('0 0 24 24', [BACK])),
      h('h1', null, title),
      right,
    );
  }

  private purse(n = totalStars(), label = 'stars'): HTMLElement {
    return h('span', { class: 'purse', 'aria-label': `${n} ${label}` }, starIcon(), n);
  }

  private face(id: string): HTMLElement {
    const src = this.portraits.get(id);
    return h('span', { class: 'face' }, src ? h('img', { src, alt: '' }) : null);
  }

  // ------------------------------------------------------------------ home

  home(): void {
    const next = nextOpponent();
    const e = next ? findOpponent(next) : null;
    const cell = (cls: string, title: string, sub: string, fn: () => void) =>
      h('button', { class: `cell ${cls}`, onclick: () => (this.act.tap(), fn()) }, h('b', null, title), h('small', null, sub));
    this.set(
      'home',
      h(
        'div',
        { class: 'wordmark', role: 'heading', 'aria-level': 1, 'aria-label': 'Golden Set' },
        h('span', { 'aria-hidden': 'true' }, 'G', h('i', { class: 'ballo' }, svg('0 0 100 100', ['M17 12C44 34 44 66 17 88', 'M83 12C56 34 56 66 83 88'])), 'LDEN'),
        h('span', { 'aria-hidden': 'true' }, 'SET'),
      ),
      h(
        'nav',
        { class: 'court', 'aria-label': 'Main menu' },
        h('div', { class: 'netting' }),
        cell('quick', 'Quick match', 'Any rival, any court', this.act.quick),
        cell('rallybox', 'Rally', profile.bestRally ? `Best ${profile.bestRally.toLocaleString('en-US')}` : 'How long can you last?', this.act.rally),
        h(
          'button',
          { class: 'cell tour', onclick: () => (this.act.tap(), this.act.tour()) },
          h('b', null, 'World Tour'),
          h('small', null, e ? `Next: ${e.o.name}, ${e.s.place}` : 'Every rival beaten. Go for three stars.'),
          this.purse(),
        ),
        cell('small', 'Locker', freeStars() > 0 ? `${freeStars()} to spend` : 'Kit, training', this.act.locker),
        cell('small', 'Lesson', 'Learn to play', this.act.coach),
        cell('small', 'Settings', 'Sound, assist', this.act.settings),
      ),
    );
  }

  // ------------------------------------------------------------------ tour

  tour(): void {
    const next = nextOpponent();
    const stopEl = (s: TourStop, si: number) => {
      const th = THEMES[s.venue].ui;
      return h(
        'section',
        { class: 'stop', '--court': th.court, '--line': th.line },
        h('div', { class: 'stophead' }, h('h2', null, s.event), h('p', null, `${s.place}, ${surfaceName(s.surface)}`)),
        h(
          'div',
          { class: 'draw' },
          s.opponents.map((o, r) => {
            const open = unlocked(o.id);
            const won = profile.stars[o.id] ?? 0;
            return h(
              'button',
              {
                class: `rival ${o.id === next ? 'next' : ''}`,
                disabled: !open,
                onclick: () => (this.act.tap(), this.act.versus(si, r)),
              },
              this.face(o.id),
              h('b', null, o.name),
              open ? (won ? stars(won) : h('small', null, o.id === next ? 'Play next' : '')) : h('small', null, 'Locked'),
            );
          }),
        ),
      );
    };
    this.set('sheet tourscreen', this.header('World Tour', this.act.home, this.purse()), h('div', { class: 'stops' }, TOUR.map(stopEl)));
    this.root.querySelector('.next')?.scrollIntoView({ block: 'center' });
  }

  versus(stop: number, round: number): void {
    const s = TOUR[stop]!;
    const o = s.opponents[round]!;
    const final = round === 2;
    this.set(
      'versus',
      this.header('', this.act.tour),
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'where' }, `${s.event} ${['first round', 'semi-final', 'final'][round]}`),
        h('h2', null, o.name),
        h('p', { class: 'from' }, o.from),
        h('p', { class: 'style' }, o.style),
        this.bars(o),
        h('p', { class: 'tip' }, h('b', null, 'Coach: '), o.tip),
        h('p', { class: 'fine' }, `First to ${final ? 3 : 2} games. Stars for the win, for five perfect strikes, and for not dropping a game.`),
        this.btn('Play', () => this.act.playTour(stop, round), 'primary wide'),
      ),
    );
  }

  private bars(o: Opponent): HTMLElement {
    const rows: [string, number][] = [
      ['Speed', o.stats.speed / 0.7],
      ['Power', o.stats.power / 0.78],
      ['Control', o.stats.control / 0.68],
      ['Serve', o.stats.serve / 0.82],
    ];
    return h(
      'dl',
      { class: 'bars' },
      rows.map(([n, v]) => h('div', null, h('dt', null, n), h('dd', { '--v': Math.min(1, v).toFixed(2) }))),
    );
  }

  // ------------------------------------------------------------------ quick match

  quick(): void {
    const q = profile.quick;
    const chip = (label: string, sub: string, on: boolean, fn: () => void, disabled = false) =>
      h(
        'button',
        { class: `chip ${on ? 'on' : ''}`, 'aria-pressed': String(on), disabled, onclick: () => (this.act.tap(), fn(), saveProfile(), this.quick()) },
        h('b', null, label),
        sub ? h('small', null, sub) : null,
      );
    const scroll = this.root.querySelector('.scroll')?.scrollTop ?? 0;
    const strip = this.root.querySelector('.strip')?.scrollLeft ?? null;
    this.set(
      'sheet',
      this.header('Quick match', this.act.home),
      h(
        'div',
        { class: 'scroll' },
        h('h2', null, 'Rival'),
        h(
          'div',
          { class: 'strip' },
          ALL.map(({ o }, i) =>
            h(
              'button',
              {
                class: `rival ${q.opponent === i ? 'on' : ''}`,
                'aria-pressed': String(q.opponent === i),
                onclick: () => {
                  this.act.tap();
                  q.opponent = i;
                  saveProfile();
                  this.quick();
                },
              },
              this.face(o.id),
              h('b', null, o.name),
            ),
          ),
        ),
        h('p', { class: 'fine' }, ALL[q.opponent]!.o.style),
        h('h2', null, 'Court'),
        h(
          'div',
          { class: 'grid2' },
          TOUR.map((s, i) =>
            chip(s.place, surfaceName(s.surface), q.venue === i, () => {
              q.venue = i;
              this.act.venuePreview(i);
            }),
          ),
        ),
        h('h2', null, 'Length'),
        h('div', { class: 'grid2' }, FORMATS.map((f, i) => chip(f.label, f.note, q.format === i, () => (q.format = i)))),
      ),
      h('footer', null, this.btn('Play', this.act.playQuick, 'primary wide')),
    );
    this.root.querySelector('.scroll')!.scrollTop = scroll;
    const el = this.root.querySelector('.strip')!;
    if (strip !== null) el.scrollLeft = strip;
    else this.root.querySelector('.strip .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  // ------------------------------------------------------------------ locker

  locker(): void {
    const total = totalStars();
    const free = freeStars();
    const change = (fn: () => void) => () => {
      this.act.tap();
      fn();
      saveProfile();
      this.act.lookChanged();
      this.locker();
    };
    const scroll = this.root.querySelector('.scroll')?.scrollTop ?? 0;
    const swatch = (c: string, on: boolean, label: string, fn: () => void) =>
      h('button', { class: `swatch ${on ? 'on' : ''}`, '--c': c, 'aria-label': label, 'aria-pressed': String(on), onclick: change(fn) });
    const seg = (label: string, on: boolean, fn: () => void) =>
      h('button', { class: on ? 'on' : '', 'aria-pressed': String(on), onclick: change(fn) }, label);
    const names: Record<Upgrade, string> = { speed: 'Speed', power: 'Power', control: 'Control', serve: 'Serve' };
    this.set(
      'half',
      this.header('Locker', this.act.home, this.purse()),
      h(
        'div',
        { class: 'scroll' },
        h('h2', null, 'Training', h('small', null, free === 1 ? '1 star to spend' : `${free} stars to spend`)),
        h(
          'div',
          { class: 'train' },
          UPGRADES.map((u) => {
            const lv = profile.upgrades[u];
            return h(
              'div',
              null,
              h('span', null, names[u]),
              h('span', { class: 'pips', role: 'img', 'aria-label': `Level ${lv} of ${MAX_LEVEL}` }, Array.from({ length: MAX_LEVEL }, (_, i) => h('i', { class: i < lv ? 'on' : '' }))),
              h('button', { class: 'step', 'aria-label': `Lower ${names[u]}`, disabled: lv === 0, onclick: change(() => profile.upgrades[u]--) }, '−'),
              h('button', { class: 'step', 'aria-label': `Raise ${names[u]}`, disabled: free < 1 || lv >= MAX_LEVEL, onclick: change(() => profile.upgrades[u]++) }, '+'),
            );
          }),
        ),
        h('h2', null, 'Kit'),
        h(
          'div',
          { class: 'kits' },
          KITS.map((k, i) =>
            h(
              'button',
              {
                class: `kit ${profile.kit === i ? 'on' : ''}`,
                disabled: total < k.stars,
                'aria-pressed': String(profile.kit === i),
                '--a': k.shirt,
                '--b': k.shorts,
                '--d': k.accent,
                onclick: change(() => (profile.kit = i)),
              },
              h('i'),
              h('b', null, k.name),
              total < k.stars ? h('small', null, starIcon(), k.stars) : null,
            ),
          ),
        ),
        h('div', { class: 'seg' }, seg('Shorts', !profile.skirt, () => (profile.skirt = false)), seg('Skirt', profile.skirt, () => (profile.skirt = true))),
        h('h2', null, 'Skin'),
        h('div', { class: 'swatches' }, SKINS.map((c, i) => swatch(c, profile.skin === i, `Skin tone ${i + 1}`, () => (profile.skin = i)))),
        h('h2', null, 'Hair'),
        h('div', { class: 'swatches' }, HAIRS.map((c, i) => swatch(c, profile.hair === i, `Hair colour ${i + 1}`, () => (profile.hair = i)))),
        h(
          'div',
          { class: 'seg wrap' },
          HAIR_STYLES.map((s, i) => seg({ short: 'Short', band: 'Headband', cap: 'Cap', pony: 'Ponytail', bun: 'Bun', curly: 'Curls' }[s], profile.hairStyle === i, () => (profile.hairStyle = i))),
        ),
        h('h2', null, 'Plays'),
        h('div', { class: 'seg' }, seg('Right-handed', !profile.leftHanded, () => (profile.leftHanded = false)), seg('Left-handed', profile.leftHanded, () => (profile.leftHanded = true))),
      ),
    );
    this.root.querySelector('.scroll')!.scrollTop = scroll;
  }

  // ------------------------------------------------------------------ settings

  settings(): void {
    const s = profile.settings;
    const apply = (fn: () => void) => () => {
      fn();
      saveProfile();
      this.act.settingsChanged();
      this.act.tap();
      this.settings();
    };
    const toggle = (label: string, note: string, key: 'sound' | 'music' | 'haptics' | 'runForMe' | 'swapSides') =>
      h(
        'button',
        { class: 'toggle', role: 'switch', 'aria-checked': String(s[key]), onclick: apply(() => (s[key] = !s[key])) },
        h('span', null, h('b', null, label), note ? h('small', null, note) : null),
        h('i'),
      );
    const assists: [Assist, string, string][] = [
      ['relaxed', 'Relaxed', 'Wide timing, slower ball, more help with footwork'],
      ['standard', 'Standard', 'As designed'],
      ['pro', 'Pro', 'Tight timing, no help'],
    ];
    this.set(
      'sheet',
      this.header('Settings', this.act.home),
      h(
        'div',
        { class: 'scroll' },
        h('h2', null, 'Difficulty'),
        h(
          'div',
          { class: 'grid3' },
          assists.map(([id, l, n]) =>
            h('button', { class: `chip ${s.assist === id ? 'on' : ''}`, 'aria-pressed': String(s.assist === id), onclick: apply(() => (s.assist = id)) }, h('b', null, l), h('small', null, n)),
          ),
        ),
        toggle('Run for me', 'Your player chases the ball whenever you let go of the stick', 'runForMe'),
        toggle('Swap sides', 'Shots on the left, stick on the right', 'swapSides'),
        toggle('Sound', '', 'sound'),
        toggle('Music', '', 'music'),
        toggle('Haptics', 'Feel the strike on iPhone', 'haptics'),
        h('h2', null, 'Progress'),
        this.btn('Erase all progress', () => this.confirmReset(), 'danger'),
        h('p', { class: 'fine' }, `Golden Set ${__APP_VERSION__}`),
      ),
    );
  }

  private confirmReset(): void {
    this.set(
      'modal',
      h(
        'div',
        { class: 'card' },
        h('h2', null, 'Erase all progress?'),
        h('p', null, 'Stars, training and your best rally will be gone for good.'),
        this.btn('Erase progress', () => (this.act.resetAll(), this.act.home()), 'danger wide'),
        this.btn('Keep it', () => this.settings(), 'wide'),
      ),
    );
  }

  // ------------------------------------------------------------------ in play

  pause(canRestart: boolean): void {
    this.set(
      'modal',
      h(
        'div',
        { class: 'card' },
        h('h2', null, 'Paused'),
        this.btn('Resume', this.act.resume, 'primary wide'),
        canRestart ? this.btn('Start over', this.act.restart, 'wide') : null,
        this.btn('Leave the court', this.act.quit, 'wide'),
      ),
    );
  }

  coach(step: number, total: number, title: string, body: string, progress: string): void {
    this.root.className = 'screen coachbar';
    this.root.replaceChildren(
      h(
        'div',
        { class: 'coach' },
        h('div', { class: 'coachtext' }, h('b', null, title), h('p', null, body)),
        h('span', { class: 'count' }, progress),
        h('div', { class: 'dots', role: 'img', 'aria-label': `Step ${step + 1} of ${total}` }, Array.from({ length: total }, (_, i) => h('i', { class: i <= step ? 'on' : '' }))),
      ),
    );
  }

  coachDone(): void {
    this.set(
      'modal low',
      h(
        'div',
        { class: 'card' },
        h('h2', null, 'You are ready'),
        h('p', null, 'Perfect strikes fill the heat meter. When it is full, your next perfect strike is a heat shot.'),
        this.btn('Start the World Tour', this.act.tour, 'primary wide'),
        this.btn('Home', this.act.home, 'wide'),
      ),
    );
  }

  result(o: {
    won: boolean;
    match: Match;
    rival: Opponent;
    tour: { stop: number; round: number; stars: number; goals: [string, boolean][]; nextUp: string | null } | null;
  }): void {
    const { won, match: m, rival, tour } = o;
    const s = m.score;
    const line = s.format.games ? `${s.games[0]}–${s.games[1]}` : `${s.points[0]}–${s.points[1]}`;
    const [a, b] = m.stats;
    const row = (label: string, f: (x: SideStats) => string | number) => h('tr', null, h('td', null, f(a)), h('th', { scope: 'row' }, label), h('td', null, f(b)));
    const last = rival.name.split(' ')[0]!;
    this.set(
      `result ${won ? 'won' : 'lost'}`,
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'where' }, won ? `You beat ${rival.name}` : `${rival.name} wins`),
        h('h2', { class: 'big' }, line),
        tour
          ? h(
              'ul',
              { class: 'goals' },
              tour.goals.map(([label, got]) => h('li', { class: got ? 'got' : '' }, svg('0 0 24 24', ['M12 2.6l2.8 6 6.6.8-4.9 4.5 1.3 6.5L12 17.2l-5.8 3.2 1.3-6.5L2.6 9.4l6.6-.8z']), label)),
            )
          : null,
        h(
          'table',
          null,
          h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'You'), h('td'), h('th', { scope: 'col' }, last))),
          h(
            'tbody',
            null,
            row('Winners', (x) => x.winners + x.aces),
            row('Aces', (x) => x.aces),
            row('Errors', (x) => x.errors + x.doubleFaults),
            row('Top speed', (x) => `${mph(x.topSpeed)} mph`),
            row('Points', (x) => x.points),
          ),
        ),
        h('p', { class: 'fine' }, `${a.perfects} perfect ${a.perfects === 1 ? 'strike' : 'strikes'}. Longest rally ${m.longestRally} shots.`),
        won && tour?.nextUp
          ? this.btn(`Next: ${findOpponent(tour.nextUp).o.name}`, () => {
              const e = findOpponent(tour.nextUp!);
              this.act.versus(e.si, e.r);
            }, 'primary wide')
          : null,
        h(
          'div',
          { class: 'pair' },
          this.btn('Rematch', this.act.restart, won && tour?.nextUp ? '' : 'primary'),
          tour ? this.btn('Tour', this.act.tour) : this.btn('Change match', this.act.quick),
          this.btn('Home', this.act.home),
        ),
      ),
    );
  }

  rallyResult(score: number, best: boolean, hits: number, perfects: number): void {
    this.set(
      'modal low',
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'where' }, best ? 'New personal best' : `Best ${profile.bestRally.toLocaleString('en-US')}`),
        h('h2', { class: 'big' }, score.toLocaleString('en-US')),
        h('p', null, `${hits} shots returned, ${perfects} of them perfect.`),
        this.btn('Go again', this.act.restart, 'primary wide'),
        this.btn('Home', this.act.home, 'wide'),
      ),
    );
  }

  error(message: string): void {
    this.set('modal', h('div', { class: 'card' }, h('h2', null, 'The court would not load'), h('p', null, message), this.btn('Try again', () => location.reload(), 'primary wide')));
  }
}

export function surfaceName(s: string): string {
  return { hard: 'hard court', clay: 'clay', grass: 'grass', carpet: 'glass court' }[s] ?? s;
}

/**
 * Speeds in the simulation are scaled down to be playable. This puts them back
 * into the range people know from television.
 */
export const mph = (ms: number) => Math.round(ms * 2.237 * 1.55);
