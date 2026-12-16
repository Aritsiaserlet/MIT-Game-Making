/** Top-level game phases. */
export type Phase =
  | 'title'
  | 'hatching'
  | 'playing'
  | 'grabbed'
  | 'dying'
  | 'evolving'
  | 'victory'
  | 'gameover';

export type LoseReason = 'eaten' | 'sprayed' | 'timeout';

export const LOSE_TEXT: Record<LoseReason, string> = {
  eaten: 'The chicken gobbled you up!',
  sprayed: 'The farmer’s pesticide got you.',
  timeout: 'Time ran out before you could evolve.',
};

/** Per-run mutable stats. Reset on every new run. */
export class RunState {
  score = 0;
  timeLeft = 0;
  elapsed = 0;
  bites = 0;
  cabbagesEaten = 0;
  hp = 0;
  loseReason: LoseReason | null = null;

  reset(timeLimit: number, maxHp: number): void {
    this.score = 0;
    this.timeLeft = timeLimit;
    this.elapsed = 0;
    this.bites = 0;
    this.cabbagesEaten = 0;
    this.hp = maxHp;
    this.loseReason = null;
  }
}
