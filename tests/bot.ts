import { Match, type MatchEvent, type MatchOptions, type ShotType } from '../src/sim/match';
import { Rng } from '../src/sim/rng';

/** How well a pretend person plays. */
export interface Skill {
  /** Spread of release timing error, seconds. */
  timing: number;
  /** Seconds before they start running. */
  react: number;
  /** How far from the right spot they settle, metres. */
  feet: number;
}
export const SKILLS: Record<'novice' | 'casual' | 'good' | 'expert', Skill> = {
  novice: { timing: 0.15, react: 0.42, feet: 0.8 },
  casual: { timing: 0.1, react: 0.32, feet: 0.55 },
  good: { timing: 0.065, react: 0.24, feet: 0.35 },
  expert: { timing: 0.035, react: 0.17, feet: 0.2 },
};

/** Plays the human side through the joystick and buttons, exactly as the touch layer does. */
export function playWithBot(opts: MatchOptions, skill: Skill, seed: number, maxTime = 1800) {
  const m = new Match({ ...opts, seed });
  const rng = new Rng(seed ^ 0x55aa);
  const log: MatchEvent[] = [];
  let key = '';
  let ideal = 0;
  let error = 0;
  let seen = 0;
  let off: [number, number] = [0, 0];
  let aim: [number, number] = [0, 0];
  let shot: ShotType = 'topspin';
  while (m.phase !== 'over' && m.now < maxTime) {
    const me = m.bodies[0];
    const foe = m.bodies[1];
    const id = `${m.phase}:${m.rally}:${m.stats[0].points + m.stats[1].points}:${m.secondServe}`;
    if (id !== key) {
      key = id;
      seen = m.now;
      error = rng.gauss(skill.timing);
      off = [rng.gauss(skill.feet), rng.gauss(skill.feet)];
      // Mostly hits away from the opponent, as a person would.
      aim = [rng.chance(0.55) ? -Math.sign(foe.x || 1) * rng.range(0.45, 0.85) : rng.range(-0.7, 0.7), rng.range(-0.6, 0.2)];
      const p = rng.next();
      shot = m.phase === 'toss' || m.phase === 'ready' ? (m.secondServe ? 'topspin' : 'flat') : Math.abs(foe.z) < 7 && p < 0.4 ? 'lob' : p < 0.62 ? 'topspin' : p < 0.85 ? 'flat' : p < 0.95 ? 'slice' : 'drop';
    }
    const cue = m.cue;
    if (m.phase === 'ready' && m.server === 0) {
      m.setStick(0, 0);
      m.press(shot);
    } else if (cue && !cue.swung) {
      ideal = cue.ideal;
      if (m.winding) {
        m.setStick(...aim);
        if (m.now >= ideal + error) m.release(m.now);
      } else if (cue.plan) {
        const dx = cue.plan.standX + off[0] - me.x;
        const dz = cue.plan.standZ + off[1] - me.z;
        const d = Math.hypot(dx, dz);
        if (m.now - seen < skill.react) m.setStick(0, 0);
        else if (d > 0.5 && ideal - m.now > 0.4) m.setStick(dx / d, dz / d);
        else m.press(shot);
      }
    } else m.setStick(0, 0);
    m.step(1 / 120);
    log.push(...m.drainEvents());
  }
  return { m, log };
}
