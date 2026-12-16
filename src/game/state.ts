/** Top-level game state machine. */
export type Phase =
  | 'title'
  | 'hatching'
  | 'playing'
  | 'eating'
  | 'grabbed'
  | 'dying'
  | 'evolving'
  | 'winning'
  | 'victory'
  | 'gameover';

/** Story phase / player form: 1 Caterpillar, 2 Butterfly, 3 Human boss fight. */
export type Stage = 1 | 2 | 3;

export const STAGE_NAME: Record<Stage, string> = {
  1: 'Phase 1: Caterpillar',
  2: 'Phase 2: Butterfly',
  3: 'Phase 3: Human Boss Fight',
};

export type LoseReason = 'eaten' | 'sprayed' | 'pecked' | 'chickenKO' | 'boss';

export const LOSE_TEXT: Record<LoseReason, string> = {
  eaten: 'A mind-controlled chicken gobbled you up!',
  sprayed: 'The AI Farmer’s pesticide got you.',
  pecked: 'The mind-controlled chickens pecked you out of the sky.',
  chickenKO: 'โดนไก่คลั่งจัดการในร่างผีเสื้อ! A mind-controlled chicken took you down in ONE hit — butterflies are fragile, keep your distance and strike first!',
  boss: 'The AI Farmer overpowered you. Humanity needs you — try again!',
};

/** Per-run mutable stats. Reset on every new run. */
export class RunState {
  stage: Stage = 1;
  score = 0;
  elapsed = 0;
  bites = 0;
  cabbagesEaten = 0;
  hearts = 0;
  maxHearts = 0;
  chickensCured = 0;
  chickensTotal = 0;
  saltStreak = 0;
  saltCount = 0;
  weaponsCrafted = 0;
  weaponCharges = 0;
  bossHp = 0;
  loseReason: LoseReason | null = null;

  reset(hearts: number): void {
    this.stage = 1;
    this.score = 0;
    this.elapsed = 0;
    this.bites = 0;
    this.cabbagesEaten = 0;
    this.hearts = hearts;
    this.maxHearts = hearts;
    this.chickensCured = 0;
    this.chickensTotal = 0;
    this.saltStreak = 0;
    this.saltCount = 0;
    this.weaponsCrafted = 0;
    this.weaponCharges = 0;
    this.bossHp = 0;
    this.loseReason = null;
  }

  setHearts(n: number): void {
    this.hearts = n;
    this.maxHearts = n;
  }
}
