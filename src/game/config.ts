/**
 * Central tuning file for "Save My World".
 * Every gameplay number lives here so difficulty can be tuned in one place.
 * Distances are in world units (1 unit ≈ a caterpillar body length), times in seconds,
 * angles in radians.
 */
const deg = (d: number): number => (d * Math.PI) / 180;

export const CONFIG = {
  world: {
    /** Fence sits at ±halfSize on X and Z. */
    halfSize: 17,
    /** Z positions of the cabbage rows (rows run along X). */
    rowZ: [-10, -6, -2, 2, 6, 10],
    /** Z positions of the walkable paths between rows (used for spawning). */
    pathZ: [-12, -8, -4, 0, 4, 8, 12],
    cabbageXStart: -12,
    cabbageXEnd: 12,
    cabbageSpacing: 3,
    cabbageJitter: 0.3,
  },

  run: {
    /** Countdown in seconds. */
    timeLimit: 150,
    /** How many whole cabbages' worth of bites fill the Evolution Bar. */
    cabbagesToEvolve: 10,
    /** Bonus score per remaining second on victory. */
    timeBonusPerSecond: 5,
  },

  player: {
    speed: 3.2,
    backSpeed: 1.6,
    turnSpeed: 3.4,
    radius: 0.35,
    maxHp: 100,
    /** Invulnerability after escaping a chicken. */
    invulnTime: 2,
    hatchTime: 1.6,
    /** Spawn point must be at least this far from every enemy. */
    spawnMinEnemyDist: 9,
  },

  cabbage: {
    radius: 0.7,
    /** Left-clicks needed to fully eat one cabbage. */
    bitesToEat: 6,
    scorePerBite: 10,
    scoreFullBonus: 50,
    /** Minimum time between registered chomps (keeps mashing fair). */
    biteCooldown: 0.07,
    /** Max distance from the cabbage surface at which you can chomp it. */
    eatRange: 0.75,
    /** Max distance from the cabbage surface that counts as "tight" cover. */
    coverRange: 0.6,
    /** Cabbage visual/cover scale when it is on its last bite. */
    minScale: 0.4,
  },

  chicken: {
    /** One chicken per route; routes ping-pong along the paths between rows. */
    routes: [
      [
        { x: -14.2, z: -8 },
        { x: 14.2, z: -8 },
        { x: 14.2, z: -4 },
        { x: -14.2, z: -4 },
      ],
      [
        { x: 14.2, z: 4 },
        { x: -14.2, z: 4 },
        { x: -14.2, z: 8 },
        { x: 14.2, z: 8 },
      ],
    ],
    patrolSpeed: 1.5,
    chaseSpeed: 3.9,
    turnSpeed: 7,
    visionRange: 7,
    visionHalfAngle: deg(32),
    /** "!" pause before the chicken rushes you. */
    alertTime: 0.45,
    /** Seconds without line-of-sight before a chase is abandoned. */
    loseSightTime: 1.3,
    grabRange: 0.8,
    stunTime: 2.4,
    radius: 0.45,
    /** Chance per second while patrolling to stop and peck. */
    peckChance: 0.18,
    peckTime: 1.1,
  },

  qte: {
    duration: 3.0,
    /** Gauge fill per Spacebar press (gauge is 0..1). */
    fillPerPress: 0.085,
    /** Gauge drain per second. */
    decayPerSec: 0.22,
    knockback: 3.2,
  },

  farmer: {
    route: [
      { x: -14.5, z: -12 },
      { x: 14.5, z: -12 },
      { x: 14.5, z: 0 },
      { x: -14.5, z: 0 },
      { x: -14.5, z: 12 },
      { x: 14.5, z: 12 },
    ],
    patrolSpeed: 1.35,
    pursueSpeed: 2.0,
    radius: 0.6,
    visionRange: 9,
    visionHalfAngle: deg(50),
    /** Radius of all-around awareness at the farmer's feet. */
    nearRadius: 2.4,
    /** The farmer's gaze sweeps left/right by this angle. */
    sweepAngle: deg(35),
    sweepSpeed: 0.9,
    /** Elevated view: a cabbage only hides you if you are within this distance of its surface. */
    tightCoverRange: 0.55,
    windupTime: 0.7,
    sprayTime: 1.3,
    sprayRange: 4.2,
    sprayHalfAngle: deg(26),
    sprayDps: 55,
    windupTurnSpeed: 2.6,
    cooldown: 1.8,
    loseSightTime: 2.0,
  },

  camera: {
    distance: 6.2,
    height: 4.4,
    lookAhead: 1.6,
    followLerp: 6,
    yawLerp: 4,
    fov: 55,
  },

  evolve: {
    duration: 4.8,
  },

  /** Delay between the losing event and the Game Over screen. */
  deathDelay: 1.4,
} as const;
