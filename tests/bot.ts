import { Match, SWING_LEAD, type MatchEvent, type MatchOptions } from '../src/sim/match';
import { Rng } from '../src/sim/rng';

/** Plays the human side through the same input calls the touch layer makes. */
export function playWithBot(opts: MatchOptions, sigma: number, seed: number, maxTime = 1800) {
  const m = new Match({ ...opts, seed });
  const rng = new Rng(seed ^ 0x55aa);
  const log: MatchEvent[] = [];
  let planned: number | null = null;
  let key = '';
  while (m.phase !== 'over' && m.now < maxTime) {
    m.press();
    const cue = m.cue;
    if (cue && !cue.swung) {
      const id = `${m.phase}:${m.rally}:${m.stats[0].points + m.stats[1].points}:${m.secondServe}`;
      if (id !== key) {
        key = id;
        planned = rng.gauss(sigma);
      }
      if (planned !== null && m.now >= cue.ideal + planned) {
        m.swing({
          at: m.now,
          // Mostly hits away from the opponent, as a person would.
          angle: rng.chance(0.55) ? -Math.sign(m.bodies[1].x || 1) * rng.range(0.25, 0.5) : rng.range(-0.42, 0.42),
          power: rng.range(0.4, 0.9),
          curve: 0,
          touch: rng.chance(0.04),
        });
      }
    }
    m.step(1 / 120);
    log.push(...m.drainEvents());
  }
  return { m, log };
}
export { SWING_LEAD };
