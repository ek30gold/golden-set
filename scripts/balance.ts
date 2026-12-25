/** Win rates for bots with human-like timing error. Run: npm run balance */
import { SURFACES } from '../src/sim/court';
import { BASE_STATS, TOUR, tourFormat, tourForgiveness } from '../src/sim/roster';
import { SKILLS, playWithBot, type Skill } from '../tests/bot';

const N = Number(process.env.N ?? 24);
const skills = Object.entries(SKILLS) as [string, Skill][];
console.log('opponent'.padEnd(10), skills.map(([n]) => n.padStart(8)).join(''), '  rally  mins  bot% ace/win/err | ai ace/win/err/df (casual)');
TOUR.forEach((stop, si) => {
  // One tour stop per process, so the four can run side by side.
  if (process.env.STOP && Number(process.env.STOP) !== si) return;
  stop.opponents.forEach((o, r) => {
    const cells: string[] = [];
    let info = '';
    for (const [n, skill] of skills) {
      let whiffs = 0, w = 0, t = 0, rl = 0, pts = 0;
      const a = [0, 0, 0], b = [0, 0, 0, 0];
      const bonus = (si * 3 + r) * 0.03;
      const stats = { ...BASE_STATS, speed: BASE_STATS.speed + bonus, power: BASE_STATS.power + bonus, control: BASE_STATS.control + bonus, serve: BASE_STATS.serve + bonus };
      for (let i = 0; i < N; i++) {
        const { m, log } = playWithBot(
          { mode: 'match', surface: SURFACES[stop.surface], format: tourFormat(r), players: [{ name: 'You', stats }, o], human: [true, false], firstServer: (i % 2) as 0 | 1, forgiveness: tourForgiveness(si, r), autoRun: false, footwork: 0.6 },
          skill, i * 97 + 1, 900);
        if (m.score.winner === 0) w++;
        t += m.now;
        for (const e of log) { if (e.type === 'point') { rl += e.rally; pts++; } if (e.type === 'whiff') whiffs++; }
        const [x, y] = m.stats;
        a[0]! += x.aces; a[1]! += x.winners; a[2]! += x.errors + x.doubleFaults;
        b[0]! += y.aces; b[1]! += y.winners; b[2]! += y.errors; b[3]! += y.doubleFaults;
      }
      cells.push(`${Math.round((w / N) * 100)}%`.padStart(8));
      if (n === 'casual') info = `  ${(rl / pts).toFixed(1).padStart(5)} ${(t / N / 60).toFixed(1).padStart(5)}  ${a.map((v) => Math.round((v / pts) * 100)).join('/')} wh${Math.round((whiffs / pts) * 100)} | ${b.map((v) => Math.round((v / pts) * 100)).join('/')}`;
    }
    console.log(o.id.padEnd(10), cells.join(''), info);
  });
});
