import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { Match, type Hit, type MatchEvent, type MatchOptions, type Mode } from './sim/match';
import { SURFACES, type Side } from './sim/court';
import { FORMATS, TOUR, tourForgiveness, tourFormat, type Opponent } from './sim/roster';
import type { MatchFormat } from './sim/score';
import { loadBodies } from './render/body';
import { Stage } from './render/stage';
import { THEMES } from './render/venue';
import { Controls } from './controls';
import { Hud } from './ui/hud';
import { Screens, allOpponents, findOpponent, mph } from './ui/screens';
import { sound } from './platform/audio';
import { buzz, onBackground, setHaptics } from './platform/native';
import { assistFactor, footworkHelp, loadProfile, myLook, myStats, nextOpponent, profile, resetProfile, saveProfile } from './profile';

type Scene = 'attract' | 'match' | 'rally' | 'coach';

const STEP = 1 / 120;
const PARTNER: Opponent = { ...TOUR[0]!.opponents[1]!, name: 'Coach' };

const COACH = [
  { title: 'Run', body: 'Drag the stick to move. Reach each marker.', goal: 2 },
  { title: 'Hold, then let go', body: 'Press the big button as the ball comes. Let go when the ring meets the ball.', goal: 3 },
  { title: 'Aim with the stick', body: 'While you hold a shot, the stick aims it. Pink means close to the line: riskier. Hit one left and one right.', goal: 2 },
  { title: 'Change the shot', body: 'Press the other buttons, or swipe toward them from the middle. Hit three different ones.', goal: 3 },
  { title: 'Your serve', body: 'Press to toss. Let go as the ring closes. The stick picks the corner.', goal: 1 },
] as const;

class Game {
  private readonly stage: Stage;
  private readonly hud: Hud;
  private readonly screens: Screens;
  private readonly controls: Controls;
  private match!: Match;
  private scene: Scene = 'attract';
  private rival: Opponent = TOUR[0]!.opponents[0]!;
  private tour: { stop: number; round: number } | null = null;
  private replay: () => void = () => undefined;
  private paused = false;
  private inPlay = false;
  private lastFrame = 0;
  private debt = 0;
  private slow = 1;
  private slowUntil = 0;
  private slowEase = 9;
  private rally = { score: 0, streak: 0, lives: 3, hits: 0 };
  private coach = { step: 0, done: 0, left: false, right: false, shots: new Set<string>() };
  private timers = new Set<number>();
  private venueKey = '';

  constructor(lite: boolean) {
    const canvas = document.querySelector<HTMLCanvasElement>('#court')!;
    this.stage = new Stage(canvas, lite);
    this.hud = new Hud(document.querySelector<HTMLElement>('#hud')!, () => this.pause());
    this.screens = new Screens(document.querySelector<HTMLElement>('#screen')!, {
      home: () => this.home(),
      tour: () => this.openTour(),
      versus: (s, r) => this.versus(s, r),
      playTour: (s, r) => this.playTour(s, r),
      quick: () => this.openQuick(),
      playQuick: () => this.playQuick(),
      rally: () => this.playRally(),
      coach: () => this.playCoach(),
      locker: () => this.openLocker(),
      settings: () => this.screens.settings(),
      resume: () => this.resume(),
      restart: () => this.replay(),
      quit: () => this.home(),
      lookChanged: () => this.dress(),
      settingsChanged: () => this.applySettings(),
      venuePreview: (i) => this.attract(i),
      resetAll: () => {
        resetProfile();
        this.dress();
      },
      tap: () => {
        sound.unlock();
        sound.ui();
        buzz('light');
      },
    });
    this.controls = new Controls(document.querySelector<HTMLElement>('#controls')!, canvas, {
      stick: (x, z) => this.match?.setStick(x, z),
      press: (shot) => {
        sound.unlock();
        if (this.live) this.match.press(shot);
      },
      change: (shot) => this.live && this.match.change(shot),
      release: () => {
        if (!this.live) return;
        // The simulation is up to a frame behind the finger.
        const since = Math.min((performance.now() - this.lastFrame) / 1000, 0.05);
        this.match.release(this.match.now + this.debt + since * this.tempo);
      },
      drag: (dx) => {
        if (this.stage.shot === 'locker') this.stage.rotateLocker(-dx * 0.012);
      },
    });
    window.addEventListener('resize', () => this.stage.resize());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.inPlay) this.paused ? this.resume() : this.pause();
    });
    onBackground(() => {
      if (this.inPlay) this.pause();
      sound.suspend();
    });
    document.addEventListener('visibilitychange', () => !document.hidden && sound.unlock());
  }

  start(): void {
    this.applySettings();
    this.screens.portraits = new Map(allOpponents.map(({ o }) => [o.id, `${import.meta.env.BASE_URL}players/${o.id}.webp`]));
    this.home();
    this.stage.cut(this.match);
    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  /** Is the human able to act right now? */
  private get live(): boolean {
    return this.inPlay && !this.paused && this.match.phase !== 'over';
  }

  /** Match seconds per real second, before any slow motion. */
  private get tempo(): number {
    return this.scene !== 'attract' && profile.settings.assist === 'relaxed' ? 0.86 : 1;
  }

  // ------------------------------------------------------------------ loop

  private frame(t: number): void {
    requestAnimationFrame((n) => this.frame(n));
    const dt = Math.min(0.1, Math.max(0, (t - this.lastFrame) / 1000));
    this.lastFrame = t; // Frame time to frame time, or the match quietly runs slow.
    if (t > this.slowUntil) this.slow += (1 - this.slow) * Math.min(1, dt * this.slowEase);
    const simDt = this.paused ? 0 : dt * this.tempo * this.slow;
    this.debt += simDt;
    while (this.debt >= STEP) {
      this.match.step(STEP);
      this.debt -= STEP;
      for (const e of this.match.drainEvents()) this.on(e);
    }
    if (this.inPlay) {
      this.hud.update(this.match);
      this.controls.update(this.match.winding);
      if (this.scene === 'coach') this.coachMove();
    }
    this.stage.render(this.match, dt, simDt, this.live, this.debt);
  }

  private slowmo(factor: number, ms: number, ease = 9): void {
    this.slow = factor;
    this.slowEase = ease;
    this.slowUntil = performance.now() + ms;
  }

  private later(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private clearTimers(): void {
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  // ------------------------------------------------------------------ setting up

  private applySettings(): void {
    const s = profile.settings;
    sound.configure(s.sound, s.music);
    setHaptics(s.haptics);
  }

  private setVenue(i: number): void {
    const stop = TOUR[i]!;
    if (this.venueKey === stop.venue) return;
    this.venueKey = stop.venue;
    this.stage.setVenue(stop.venue, stop.event);
    const ui = THEMES[stop.venue].ui;
    for (const [k, v] of Object.entries({ '--court': ui.court, '--deep': ui.deep, '--line': ui.line })) document.documentElement.style.setProperty(k, v);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', ui.deep);
  }

  private begin(scene: Scene, venue: number, rival: Opponent, over: Partial<MatchOptions> & { mode: Mode; format: MatchFormat }): void {
    this.clearTimers();
    this.scene = scene;
    this.rival = rival;
    this.setVenue(venue);
    const demo = scene === 'attract';
    this.match = new Match({
      surface: SURFACES[TOUR[venue]!.surface],
      players: [
        { name: 'You', stats: demo ? { ...rival.stats, speed: 0.6, control: 0.75, aggression: 0.3, net: 0.05 } : myStats(), leftHanded: profile.leftHanded },
        { name: rival.name, stats: demo ? { ...rival.stats, speed: 0.6, control: 0.75, aggression: 0.3 } : rival.stats, leftHanded: rival.leftHanded },
      ],
      human: [!demo, false],
      firstServer: 0,
      forgiveness: 1.3 * assistFactor(),
      autoRun: demo || profile.settings.runForMe,
      footwork: footworkHelp(),
      ...over,
    });
    this.stage.setAthletes({ look: myLook(), left: profile.leftHanded }, { look: rival.look, left: !!rival.leftHanded });
    this.paused = false;
    this.inPlay = !demo;
    this.slow = 1;
    this.slowUntil = 0;
    this.debt = 0;
    this.controls.show(false, false);
  }

  private attract(venue: number): void {
    const next = nextOpponent();
    const rival = next ? findOpponent(next).o : TOUR[3]!.opponents[2]!;
    this.begin('attract', venue, rival, { mode: 'match', format: { games: 6, tiebreakTo: 7 } });
    this.hud.show(null);
    this.stage.shot = 'menu';
  }

  /** Rebuild the player after a kit change without disturbing the scene. */
  private dress(): void {
    this.stage.setAthletes({ look: myLook(), left: profile.leftHanded }, { look: this.rival.look, left: !!this.rival.leftHanded });
  }

  private home(): void {
    const closeUp = this.stage.shot === 'locker' || this.stage.shot === 'versus' || this.stage.shot === 'victory';
    const next = nextOpponent();
    this.attract(next ? findOpponent(next).si : 1);
    if (closeUp) this.stage.cut(this.match);
    sound.music(true);
    this.screens.home();
  }

  private openTour(): void {
    this.home();
    this.screens.tour();
  }

  private openQuick(): void {
    this.attract(profile.quick.venue);
    sound.music(true);
    this.screens.quick();
  }

  private openLocker(): void {
    this.stage.shot = 'locker';
    // Hold still for the fitting: a fresh match has the player standing at the baseline.
    this.match = new Match({ ...this.match.opts, human: [true, false], firstServer: 0 });
    this.stage.setMoods('play', 'play');
    this.stage.cut(this.match);
    this.screens.locker();
  }

  private versus(stop: number, round: number): void {
    const o = TOUR[stop]!.opponents[round]!;
    this.begin('attract', stop, o, { mode: 'match', format: { games: 6, tiebreakTo: 7 }, human: [true, false], firstServer: 0 });
    this.hud.show(null);
    this.stage.shot = 'versus';
    this.stage.cut(this.match);
    sound.music(true);
    this.screens.versus(stop, round);
  }

  private enterCourt(kind: 'match' | 'rally' | 'coach'): void {
    this.screens.clear();
    this.controls.show(true, profile.settings.swapSides);
    const intro = this.stage.shot === 'versus' || this.stage.shot === 'victory';
    this.stage.shot = 'play';
    if (intro) this.stage.cut(this.match);
    this.hud.show(kind, ['You', this.rival.name.split(' ')[0]!]);
    sound.music(false);
    sound.applause(0.45);
  }

  private playTour(stop: number, round: number): void {
    this.replay = () => this.playTour(stop, round);
    this.tour = { stop, round };
    this.begin('match', stop, TOUR[stop]!.opponents[round]!, {
      mode: 'match',
      format: tourFormat(round),
      forgiveness: tourForgiveness(stop, round) * assistFactor(),
      firstServer: Math.random() < 0.5 ? 0 : 1,
    });
    this.enterCourt('match');
    this.hud.say(TOUR[stop]!.event, this.match.server === 0 ? 'You to serve' : `${this.rival.name} to serve`, 'plain', 1800);
  }

  private playQuick(): void {
    const q = profile.quick;
    this.replay = () => this.playQuick();
    this.tour = null;
    this.begin('match', q.venue, allOpponents[q.opponent]!.o, {
      mode: 'match',
      format: FORMATS[q.format]!.format,
      forgiveness: 1.2 * assistFactor(),
      firstServer: Math.random() < 0.5 ? 0 : 1,
    });
    this.enterCourt('match');
    this.hud.say(FORMATS[q.format]!.note, this.match.server === 0 ? 'You to serve' : `${this.rival.name} to serve`, 'plain', 1800);
  }

  private playRally(): void {
    this.replay = () => this.playRally();
    this.tour = null;
    this.rally = { score: 0, streak: 0, lives: 3, hits: 0 };
    const next = nextOpponent();
    this.begin('rally', next ? findOpponent(next).si : 3, PARTNER, { mode: 'rally', format: { games: 0, tiebreakTo: 7 }, firstServer: 1 });
    this.enterCourt('rally');
    this.hud.setRally(0, 1, 3);
    this.hud.say('Keep it alive', 'Land in the circle for a bonus', 'plain', 2200);
  }

  private playCoach(): void {
    this.replay = () => this.playCoach();
    this.tour = null;
    this.coach = { step: 0, done: 0, left: false, right: false, shots: new Set() };
    this.begin('coach', 0, PARTNER, { mode: 'practice', format: { games: 0, tiebreakTo: 7 }, firstServer: 1, forgiveness: 1.6, autoRun: true });
    this.match.setDrill('move');
    this.enterCourt('coach');
    this.showCoach();
  }

  private pause(): void {
    if (this.paused || !this.inPlay || this.match.phase === 'over') return;
    this.paused = true;
    this.controls.show(false, false);
    this.match.letGo();
    this.screens.pause(true);
  }

  private resume(): void {
    this.paused = false;
    this.screens.clear();
    this.controls.show(true, profile.settings.swapSides);
    if (this.scene === 'coach') this.showCoach();
  }

  // ------------------------------------------------------------------ match events

  private on(e: MatchEvent): void {
    const demo = this.scene === 'attract';
    const fx = this.stage.effects;
    switch (e.type) {
      case 'hit':
        fx.onHit(e);
        if (!demo) this.onHit(e);
        return;
      case 'bounce':
        fx.onBounce(this.vec(e.pos), e.impact, e.first);
        if (demo) return;
        sound.bounce(e.impact);
        if (e.first && this.scene === 'coach') this.coachBounce(e.in, e.pos);
        return;
      case 'net':
        this.stage.venue.hitNet(e.pos[0], e.impact);
        if (!demo) sound.net();
        return;
      case 'wall':
        if (!demo) sound.bounce(e.impact);
        return;
    }
    if (demo) {
      if (e.type === 'point') this.stage.venue.excite(0.6);
      return;
    }
    switch (e.type) {
      case 'ready':
        this.stage.setMoods('play', 'play');
        sound.hush();
        this.hud.setHint(e.server === 0 && this.scene !== 'coach' ? 'Hold a shot to toss, let go as the ring closes' : '');
        return;
      case 'toss':
        this.hud.setHint('');
        return;
      case 'whiff':
        this.hud.flashGrade('Out of reach', 'soft', '', this.overhead());
        sound.swish();
        return;
      case 'heatReady':
        sound.chime(3);
        buzz('success');
        return;
      case 'let':
        this.hud.say('Let', 'Serve again');
        return;
      case 'fault':
        this.hud.say('Fault', e.reason === 'net' ? 'Into the net' : 'Out');
        if (this.scene === 'coach') this.coachMiss();
        return;
      case 'target': {
        this.rally.score += 50 * this.multiplier();
        this.hud.flashGrade('Bullseye', 'ball', `+${50 * this.multiplier()}`, this.overhead());
        this.hud.setRally(this.rally.score, this.multiplier(), this.rally.lives);
        sound.chime(this.rally.streak % 7);
        buzz('success');
        this.stage.venue.excite(0.5);
        return;
      }
      case 'point':
        this.onPoint(e);
    }
  }

  private vec(p: [number, number, number]) {
    const v = this.stage.camera.position.clone();
    return v.set(p[0], p[1], p[2]);
  }

  private onHit(e: Hit): void {
    const clean = { perfect: 1, great: 0.85, good: 0.65, early: 0.35, late: 0.35 }[e.grade ?? 'great'];
    sound.hit(Math.min(1, e.speed / 42), clean, e.side === 0);
    if (e.side === 1 || !e.grade) return;
    const word = { perfect: 'Perfect', great: 'Great', good: 'Good', early: 'Early', late: 'Late' }[e.grade];
    const speed = e.serve || e.heat ? `${mph(e.speed)} mph` : '';
    if (e.heat) {
      sound.heat();
      buzz('heavy');
      this.stage.bump(1);
      this.stage.venue.excite(0.5);
      this.slowmo(0.04, 85, 60);
      this.hud.flashGrade('Heat', 'hot', speed, this.overhead());
    } else if (e.grade === 'perfect') {
      buzz('heavy');
      this.stage.bump(0.3);
      this.slowmo(0.04, 32, 60); // A beat of impact, then straight back to full speed.
      this.hud.flashGrade(word, 'ball', speed, this.overhead());
    } else {
      buzz(e.grade === 'great' ? 'medium' : 'light');
      this.hud.flashGrade(word, e.grade === 'early' || e.grade === 'late' ? 'soft' : 'plain', speed, this.overhead());
    }
    if (this.scene === 'rally') {
      this.rally.hits++;
      this.rally.streak++;
      this.rally.score += (e.grade === 'perfect' ? 20 : e.grade === 'great' ? 14 : 10) * this.multiplier();
      this.match.tempo = Math.min(1, this.rally.hits / 55);
      this.hud.setRally(this.rally.score, this.multiplier(), this.rally.lives);
      if (this.rally.streak % 10 === 0) this.stage.venue.excite(0.6);
    }
    if (this.scene === 'coach') this.coachHit(e);
  }

  /** Screen position just above the player's head. */
  private overhead(): { x: number; y: number } {
    const b = this.match.bodies[0];
    return this.stage.project([b.x, 2.5, b.z]);
  }

  private multiplier(): number {
    return 1 + Math.min(4, Math.floor(this.rally.streak / 8));
  }

  private onPoint(e: Extract<MatchEvent, { type: 'point' }>): void {
    if (this.scene === 'rally') return this.rallyMiss(e.to);
    if (this.scene === 'coach') {
      if (e.to === 1) this.coachMiss();
      return;
    }
    const mine = e.to === 0;
    const words = { ace: 'Ace', winner: 'Winner', out: 'Out', net: 'Net', doubleFault: 'Double fault', doubleBounce: 'Winner' };
    const m = this.match;
    const first = this.rival.name.split(' ')[0]!;
    const big = e.reason === 'ace' || (e.reason === 'winner' && e.rally > 4) || e.rally > 9;
    const cheer = Math.min(1, 0.3 + e.rally * 0.05 + (big ? 0.25 : 0) + (e.result.game !== undefined ? 0.2 : 0));
    this.stage.venue.excite(cheer);
    sound.applause(cheer);
    this.stage.setMoods(mine ? 'won' : 'lost', mine ? 'lost' : 'won');
    this.hud.say(words[e.reason], e.rally > 7 ? `${e.rally}-shot rally` : '', mine ? 'ball' : 'plain', 1000);
    if (e.result.match !== undefined) return this.finish(e.result.match);
    this.later(1050, () => {
      if (this.paused) return;
      if (e.result.game !== undefined) {
        const who = e.result.game === 0 ? 'Your game' : `Game, ${first}`;
        this.hud.say(who, e.result.tiebreakStarted ? 'Tiebreak' : `${m.score.games[0]}–${m.score.games[1]}`, e.result.game === 0 ? 'ball' : 'plain', 1500);
        if (e.result.game === 0) sound.chime();
      } else this.hud.say(m.score.call(['you', first]), '', 'plain', 1100);
    });
  }

  private finish(winner: Side): void {
    const won = winner === 0;
    const m = this.match;
    this.slowmo(0.3, 900);
    this.stage.venue.excite(1);
    sound.applause(1);
    this.later(1300, () => {
      this.inPlay = false;
      this.controls.show(false, false);
      this.hud.show(null);
      this.stage.victor = winner;
      this.stage.shot = 'victory';
      this.stage.cut(m);
      this.stage.setMoods(won ? 'champion' : 'lost', won ? 'lost' : 'champion');
      sound.fanfare(won);
      buzz(won ? 'success' : 'error');
      const b = m.bodies[winner];
      if (won) this.stage.effects.confetti(this.vec([b.x, 0, b.z]));
      let tour = null;
      if (this.tour) {
        const { stop, round } = this.tour;
        const goals: [string, boolean][] = [
          ['Win the match', won],
          ['Five perfect strikes', won && m.stats[0].perfects >= 5],
          ['Drop no games', won && m.score.games[1] === 0],
        ];
        const n = goals.filter(([, g]) => g).length;
        const before = profile.stars[this.rival.id] ?? 0;
        if (n > before) profile.stars[this.rival.id] = n;
        saveProfile();
        const flat = allOpponents.findIndex((x) => x.o.id === this.rival.id);
        tour = { stop, round, stars: n, goals, nextUp: won ? (allOpponents[flat + 1]?.o.id ?? null) : null };
      }
      const shown = m;
      this.later(1500, () => {
        sound.music(true);
        this.screens.result({ won, match: shown, rival: this.rival, tour });
      });
    });
  }

  // ------------------------------------------------------------------ rally mode

  private rallyMiss(to: Side): void {
    if (to === 0) return;
    this.rally.lives--;
    this.rally.streak = 0;
    buzz('error');
    this.hud.setRally(this.rally.score, 1, this.rally.lives);
    // Ease off a little after a miss so the next ball is a fair one.
    this.rally.hits = Math.max(0, this.rally.hits - 6);
    this.match.tempo = Math.min(1, this.rally.hits / 55);
    if (this.rally.lives > 0) {
      this.hud.say('Missed', this.rally.lives === 1 ? 'Last life' : `${this.rally.lives} lives left`);
      return;
    }
    this.match.finish();
    const best = this.rally.score > profile.bestRally;
    if (best) {
      profile.bestRally = this.rally.score;
      saveProfile();
    }
    sound.fanfare(best);
    sound.applause(best ? 1 : 0.5);
    this.stage.venue.excite(best ? 1 : 0.5);
    this.hud.say('Rally over', '', 'plain', 900);
    this.later(1200, () => {
      this.inPlay = false;
      this.controls.show(false, false);
      this.hud.show(null);
      sound.music(true);
      const s = this.match.stats[0];
      this.screens.rallyResult(this.rally.score, best, this.match.shots, s.perfects);
    });
  }

  // ------------------------------------------------------------------ lesson

  private showCoach(): void {
    const s = COACH[this.coach.step]!;
    this.screens.coach(this.coach.step, COACH.length, s.title, s.body, `${this.coach.done}/${s.goal}`);
  }

  /** First step: stand on two markers. */
  private coachMove(): void {
    const c = this.coach;
    const goal = c.step === 0 && c.done < 2 ? { x: c.done ? 2.6 : -2.6, z: c.done ? 10.4 : 13.4 } : null;
    this.stage.effects.goal = goal;
    if (!goal) return;
    const b = this.match.bodies[0];
    if (Math.hypot(b.x - goal.x, b.z - goal.z) < 0.7) this.coachScore();
  }

  private coachMiss(): void {
    this.hud.say('Try that again', '', 'plain', 1100);
  }

  private coachHit(e: Hit): void {
    const c = this.coach;
    if (c.step === 1 && e.grade !== 'early' && e.grade !== 'late') this.coachScore();
    else if (c.step === 2) {
      if (e.target[0] < -1.2 && !c.left) {
        c.left = true;
        this.coachScore();
      } else if (e.target[0] > 1.2 && !c.right) {
        c.right = true;
        this.coachScore();
      }
    } else if (c.step === 3 && e.shot !== 'topspin' && !c.shots.has(e.shot)) {
      c.shots.add(e.shot);
      this.coachScore();
    }
  }

  private coachBounce(good: boolean, pos: [number, number, number]): void {
    if (this.coach.step === 4 && good && pos[2] < 0) this.coachScore();
  }

  private coachScore(): void {
    const c = this.coach;
    c.done++;
    sound.chime(c.done);
    buzz('success');
    this.showCoach();
    if (c.done < COACH[c.step]!.goal) return;
    this.later(1300, () => {
      c.done = 0;
      c.step++;
      if (c.step < COACH.length) {
        if (c.step === 1) this.match.setDrill('rally');
        if (c.step === 4) this.match.setDrill('serve');
        this.showCoach();
        return;
      }
      profile.coached = true;
      saveProfile();
      this.match.finish();
      this.inPlay = false;
      this.controls.show(false, false);
      this.hud.show(null);
      this.stage.effects.confetti(this.vec([0, 0, 11]));
      this.stage.venue.excite(1);
      sound.fanfare(true);
      sound.applause(0.9);
      sound.music(true);
      this.screens.coachDone();
    });
  }

  /** Only used by the automated browser tests. */
  get test() {
    return { match: this.match, stage: this.stage, screens: this.screens, scene: this.scene, coach: this.coach, rally: this.rally, profile };
  }
}

async function boot(): Promise<void> {
  // The courtside boards are drawn with the display face, so it has to be ready first.
  await Promise.race([
    Promise.all([document.fonts.load('800 40px "Archivo Variable"'), document.fonts.load('500 16px "Archivo Variable"')]),
    new Promise((r) => setTimeout(r, 2500)),
  ]);
  await Promise.all([loadProfile(), loadBodies()]);
  const query = new URLSearchParams(location.search);
  const game = new Game(query.has('lite'));
  game.start();
  if (query.has('test')) (window as unknown as Record<string, unknown>).game = game;
  document.body.classList.add('ready');
}

boot().catch((e: unknown) => {
  console.error(e);
  const main = document.querySelector<HTMLElement>('#screen')!;
  const gl = document.createElement('canvas').getContext('webgl2');
  const message = gl ? 'Something went wrong while starting up. Reloading usually fixes it.' : 'This browser has 3D graphics (WebGL 2) turned off. Turn it on, or open the game in Safari or Chrome.';
  new Screens(main, {} as never).error(message);
  document.body.classList.add('ready');
});
