import { other, type Side } from './court';

export interface MatchFormat {
  /** Games to win the set. 0 means a single tiebreak decides the match. */
  games: number;
  /** Points to win a tiebreak (by two). */
  tiebreakTo: number;
}

export interface PointResult {
  game?: Side;
  match?: Side;
  tiebreakStarted?: boolean;
}

const CALLS = ['0', '15', '30', '40'];

/** One-set tennis scoring with advantage games and a deciding tiebreak. */
export class Score {
  points: [number, number] = [0, 0];
  games: [number, number] = [0, 0];
  tiebreak: boolean;
  winner: Side | null = null;
  private gameServer: Side;

  constructor(
    readonly format: MatchFormat,
    firstServer: Side,
  ) {
    this.gameServer = firstServer;
    this.tiebreak = format.games === 0;
  }

  /** Short sets break at N-1 all; a full six-game set breaks at six all. */
  get tiebreakAt(): number {
    return this.format.games < 6 ? this.format.games - 1 : 6;
  }

  get server(): Side {
    if (!this.tiebreak) return this.gameServer;
    // First server serves one point, then players alternate two at a time.
    const n = this.points[0] + this.points[1];
    return Math.floor((n + 1) / 2) % 2 === 0 ? this.gameServer : other(this.gameServer);
  }

  get deuceCourt(): boolean {
    return (this.points[0] + this.points[1]) % 2 === 0;
  }

  pointTo(s: Side): PointResult {
    if (this.winner !== null) return {};
    this.points[s]++;
    const me = this.points[s];
    const them = this.points[other(s)];
    const need = this.tiebreak ? this.format.tiebreakTo : 4;
    if (me < need || me - them < 2) return {};

    this.games[s]++;
    const wasTiebreak = this.tiebreak;
    if (wasTiebreak || this.setWon(s)) {
      this.winner = s;
      return { game: s, match: s };
    }
    this.points = [0, 0];
    this.gameServer = other(this.gameServer);
    if (this.games[0] === this.tiebreakAt && this.games[1] === this.tiebreakAt) {
      this.tiebreak = true;
      return { game: s, tiebreakStarted: true };
    }
    return { game: s };
  }

  private setWon(s: Side): boolean {
    const g = this.games[s];
    const o = this.games[other(s)];
    if (g < this.format.games) return false;
    return this.format.games < 6 || g - o >= 2;
  }

  /** Would `s` win the match by taking the next point? */
  isMatchPoint(s: Side): boolean {
    const copy = this.clone();
    return copy.pointTo(s).match === s;
  }

  isBreakPoint(): boolean {
    if (this.tiebreak) return false;
    const r = other(this.server);
    return this.clone().pointTo(r).game === r;
  }

  private clone(): Score {
    const c = new Score(this.format, this.gameServer);
    c.points = [...this.points];
    c.games = [...this.games];
    c.tiebreak = this.tiebreak;
    return c;
  }

  /** Display strings for the scoreboard. */
  pointText(): [string, string] {
    const [a, b] = this.points;
    if (this.tiebreak) return [String(a), String(b)];
    if (a >= 3 && b >= 3) {
      if (a === b) return ['40', '40'];
      return a > b ? ['AD', '40'] : ['40', 'AD'];
    }
    return [CALLS[Math.min(a, 3)]!, CALLS[Math.min(b, 3)]!];
  }

  /** Umpire's call after a point, server's score first. */
  call(names: [string, string]): string {
    const [a, b] = this.points;
    const sv = this.server;
    if (this.tiebreak) {
      if (a === b) return `${a} all`;
      const lead: Side = a > b ? 0 : 1;
      return `${this.points[lead]}–${this.points[other(lead)]}, ${names[lead]}`;
    }
    if (a >= 3 && b >= 3) {
      if (a === b) return 'Deuce';
      return `Advantage ${names[a > b ? 0 : 1]}`;
    }
    const words = ['Love', '15', '30', '40'];
    if (a === b) return `${words[a]} all`;
    return `${words[this.points[sv]]}–${words[this.points[other(sv)]]!.toLowerCase()}`;
  }
}
