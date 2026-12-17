/**
 * Central tuning file for "Save Me Plz".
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
    /** How many whole cabbages' worth of bites fill the Evolution Bar (Phase 1). */
    cabbagesToEvolve: 5, // Session 15: 9 -> 5, reach the butterfly sooner
    /** Victory time bonus: (parTime - elapsed) * timeBonusPerSecond, never negative. */
    parTime: 420,
    timeBonusPerSecond: 5,
    /** Score for each chicken cured / for defeating the boss. */
    scorePerCure: 250,
    scoreBossDefeat: 1500,
  },

  /** Discrete hearts per form (refilled on every evolution). */
  hearts: {
    caterpillar: 3,
    butterfly: 3,
    human: 5,
    /** Invulnerability after losing a heart (seconds). */
    invulnTime: 2,
    /** Knockback strength when hit. */
    knockback: 3.2,
  },

  player: {
    speed: 3.2,
    backSpeed: 1.6,
    turnSpeed: 3.4,
    radius: 0.35,
    /** Invulnerability after escaping a chicken. */
    invulnTime: 2,
    hatchTime: 1.6,
    /** Spawn point must be at least this far from every enemy. */
    spawnMinEnemyDist: 9,
  },

  cabbage: {
    radius: 0.7,
    /** Left-clicks needed to fully eat one cabbage (caterpillar). */
    bitesToEat: 4, // Session 15: 8 -> 4 clicks per cabbage
    scorePerBite: 10,
    scoreFullBonus: 50,
    /** Minimum time between registered chomps (keeps mashing fair). */
    biteCooldown: 0.07,
    /** Max distance from the cabbage surface at which you can chomp it. */
    eatRange: 0.75,
    /** Cabbage visual/cover scale when it is on its last bite. */
    minScale: 0.4,
  },

  /** Phase 1 close-up eating mode. */
  eating: {
    /** Close-up camera offset: angle from the caterpillar's forward (radians), distance, height. */
    camAngle: deg(62),
    camDistance: 1.7,
    camHeight: 0.75,
    camLerp: 7,
    /** Enemies closer than this trigger the red danger vignette. */
    dangerRange: 8,
    /** Minimum vignette strength while any enemy is alerted. */
    alertedDanger: 0.65,
  },

  /**
   * ▶ Session 9: Line-of-sight occlusion (Phase 1). Enemies cast a sight line to the caterpillar;
   * ANY intact cabbage / in-field prop crossing that line hides you (no need to hug the cabbage).
   */
  sight: {
    /** Occluder radius multiplier for the sight-line test (>1 = a little more forgiving cover). */
    occluderScale: 1.05,
    /** Phase 1: the farmer's elevated view is blocked by cover too (false = only tight cover counts). */
    farmerFullCoverStage1: true,
  },

  chicken: {
    /**
     * ▶ Session 9: four chickens, one per band of the field. Routes ping-pong along the paths
     * between rows (and the side lanes), and each starts at a different corner so they never bunch up.
     */
    routes: [
      // north band (paths z = -12 / -8), starts north-west
      [
        { x: -14.2, z: -12 },
        { x: 14.2, z: -12 },
        { x: 14.2, z: -8 },
        { x: -14.2, z: -8 },
      ],
      // centre-north band (paths z = -4 / 0), starts east
      [
        { x: 14.2, z: -4 },
        { x: -14.2, z: -4 },
        { x: -14.2, z: 0 },
        { x: 14.2, z: 0 },
      ],
      // centre-south band (paths z = 4 / 8), starts west
      [
        { x: -14.2, z: 4 },
        { x: 14.2, z: 4 },
        { x: 14.2, z: 8 },
        { x: -14.2, z: 8 },
      ],
      // south path + east side lane, starts south-centre
      [
        { x: -6, z: 12 },
        { x: 14.2, z: 12 },
        { x: 14.2, z: 2 },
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
    /**
     * ▶ Session 11: how long the chicken that grabbed you stays stunned after you escape its beak (Phase 1 QTE,
     * win or lose a heart) — long enough to crawl away and find cover. Spec: 3.5-4.0 s.
     */
    escapeStunTime: 3.8,
    radius: 0.45,
    /** Chance per second while patrolling to stop and peck. */
    peckChance: 0.18,
    peckTime: 1.1,
  },

  qte: {
    /** ▶ Session 8: a touch more forgiving — ~14-16 frantic presses inside ~5.8 s. */
    duration: 5.8,
    /** Gauge fill per Spacebar press (gauge is 0..1). ▶ Session 15: 0.075 -> 0.15, ~7 presses to break free. */
    fillPerPress: 0.15,
    /** Gauge drain per second (gentler, so a brief pause doesn't undo your progress). ▶ Session 15: 0.05 -> 0.04. */
    decayPerSec: 0.04,
    knockback: 3.2,
    /**
     * ▶ Session 11: grace period after getting out of the beak — every other chicken and the farmer ignore you
     * (no SPOTTED, no chase) so a neighbouring chicken can't snatch you straight back. Spec: 2.5-3.0 s.
     * The caterpillar glows / pulses softly while it lasts.
     */
    graceTime: 2.8,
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
    /** Phase 2 / 3 follow distances. */
    butterflyDistance: 7.4,
    butterflyHeight: 5.2,
    humanDistance: 6.4,
    humanHeight: 4.0,
  },

  evolve: {
    /** Caterpillar -> butterfly cinematic. */
    duration: 3.4,
    /** Butterfly -> human + boss power-up cinematic. */
    humanDuration: 4.2,
    /** Boss defeated -> victory screen. */
    victoryDuration: 3.2,
  },

  /** Phase 2: butterfly. */
  butterfly: {
    /** ▶ Session 9: ~36-37% faster + snappier than before (5.6 / 3 / 3.8), well clear of chicken.chaseSpeed. */
    speed: 7.6,
    backSpeed: 4.1,
    turnSpeed: 5.2,
    /** Throttle response (higher = reaches top speed sooner). ▶ Session 15: 9 -> 12 (camera-relative flight). */
    accel: 12,
    /** ▶ Session 15: braking response when no key is held (higher = stops sooner, no sliding). */
    brake: 16,
    /** ▶ Session 15: how fast the head turns to face the flight direction. */
    faceTurn: 12,
    /** Turn-input smoothing (higher = changes direction sooner). Was 12. */
    turnResponse: 18,
    hoverHeight: 1.1,
    scale: 2.2,
    radius: 0.4,
    /**
     * ▶ Session 9: deadly body-contact range vs a chasing / circling chicken in Phase 2
     * (was chicken.grabRange = 0.8). Smaller = grazes don't kill, it has to really connect.
     */
    contactRange: 0.6,
    /** Cabbage bites per chomp. ▶ Session 15: 3 -> 2 with bitesToEat 4, so exactly 2 clicks finish a cabbage (was 3). */
    bitesPerChomp: 2,
    eatRange: 0.9,
    /** Eaten cabbages regrow after this many seconds (no softlocks). */
    regrowTime: 7,
    /**
     * Reach (from chicken centre) at which a weapon click cures it. Deliberately a bit longer than the
     * chicken's deadly body contact (lunge.hitRange / chicken.grabRange ≈ 0.85), so swinging at a dazed
     * chicken from bat range never bumps into its hitbox.
     */
    cureRange: 2.5,
    cureCooldown: 0.25, // Session 15: 0.4 -> 0.25
    /** ▶ Weapon hits needed to free ONE mind-controlled chicken (shown as pips over its head). */
    chickenHitsToCure: 3,
    /** Hitstop / camera shake on every connecting weapon hit. */
    hitStop: 0.06, // Session 15: 0.07 -> 0.06, on every connecting swing
    hitShake: 0.18, // Session 15: 0.13 -> 0.18
    /** Knockback speed (units/s, decays fast) and stagger time after each weapon hit. */
    hitKnockback: 16,
    hitStagger: 0.5,
    /** A chicken peck/charge in butterfly form is an instant Game Over (one-shot). */
    chickenOneShot: true,
    /**
     * ▶ Session 8: Phase 2 mind-controlled chickens attack with a telegraphed straight-line lunge:
     * wind-up (red ground warning) -> lunge along a locked direction -> dazed recovery if it whiffs.
     */
    lunge: {
      /** A chasing chicken starts its wind-up once the butterfly is this close (and in sight). */
      triggerRange: 3.4,
      /** Wind-up (crouch + red warning strip + warning squawk) before the dash. */
      windupTime: 0.65,
      /** Aim follows the butterfly during the wind-up, then locks this many seconds before the dash. */
      lockTime: 0.25,
      /** Turn rate while still aiming. */
      aimTurnSpeed: 9,
      /** Dash speed and total straight-line distance (it never steers mid-dash). */
      speed: 12,
      distance: 5,
      /** Distance (chicken centre -> butterfly) at which the dash connects = one-shot K.O. */
      hitRange: 0.65,
      /** Dazed recovery after a whiffed dash — the window to fly in and bonk it. */
      recoverTime: 1.3,
      /** Width of the red warning strip on the ground. */
      warnWidth: 0.95,
    },
    /** Feeding animation length (s) after each chomp on a cabbage. */
    feedTime: 0.5,
    /**
     * ▶ Pop-out spiked bat (Phase 2 weapon). Hidden while flying; on click it pops out,
     * smashes down, then shrinks away. Units are butterfly-local (the butterfly is ~1.5 wide
     * before ×scale). Angles are rotation.x of the bat: 0 = straight up, π/2 = pointing forward,
     * > π/2 = pointing forward-and-down.
     */
    bat: {
      /** Wrist→tip length (butterfly is 1.5 wide -> comically oversized). ▶ Session 9: 1.75 -> 2.0 to match the longer reach. */
      size: 2.0,
      /** Wrist position: x < 0 = butterfly's right, y = up, z = forward. */
      offset: { x: -0.5, y: 0.12, z: 0.3 },
      /** Yaw (rad) turning the bat in toward the centre line so the tip lands in front. */
      yaw: 0.28,
      /** Wind-up angle (tip up, leaning back) and the smash angle (tip forward-down into the chicken). */
      windupAngle: -0.45,
      smashAngle: 1.95,
      /** Sideways tilt (rad, rotation.z) for a bit of a diagonal chop. */
      roll: -0.2,
      /** Timeline (s): pop + wind-up -> smash -> hold + shrink. ▶ Session 15: 0.08/0.12 -> 0.03/0.07, hit lands 0.1 s after the click (total 0.25 s). */
      popTime: 0.03,
      smashTime: 0.07,
      holdTime: 0.05,
      shrinkTime: 0.1,
      /** Pop scale overshoot (0 -> popOvershoot -> 1). */
      popOvershoot: 1.15,
      /** A swing still connects if the chicken drifted this far past cureRange during the wind-up. */
      reachSlack: 0.8,
    },
    /**
     * ▶ Session 9: anti-mobbing. Only `maxAttackers` chickens may chase / wind up / lunge at once;
     * the rest circle at a distance waiting for their turn.
     */
    swarm: {
      maxAttackers: 2,
      /** Min seconds between two chickens being let in to attack (staggers the pressure). */
      engageGap: 0.9,
      /** Waiting chickens orbit the butterfly at this distance and speed. */
      circleRadius: 6,
      circleSpeed: 1.9,
    },
    /** ▶ Session 9: Spacebar "Flutter Dodge" — short dash toward the held WASD direction. */
    dodge: {
      /** Dash length (s) and initial speed (units/s, eases out) -> ≈ 2.9 units. */
      duration: 0.24,
      speed: 16,
      /** Invulnerability from the moment you press Space. */
      iframes: 0.4,
      cooldown: 1.8,
    },
  },

  /** Phase 2 gacha roll when a cabbage is finished. */
  gacha: {
    saltChance: 0.55,
    /** After this many salts in a row the next roll is a guaranteed weapon. */
    pityAfterSalts: 2,
    /** ▶ Weapon hits per crafted weapon (= butterfly.chickenHitsToCure, enough for one chicken). Stacks up to maxCharges. */
    chargesPerWeapon: 3,
    maxCharges: 6,
    saltScore: 15,
    weaponScore: 60,
    rollTime: 0.55,
  },

  /** Phase 3: human scientist. */
  human: {
    speed: 4.6,
    strafeSpeed: 4.2,
    backSpeed: 3.4,
    radius: 0.45,
    punchRange: 1.35,
    punchCooldown: 0.32,
    punchDamage: 8,
    /** Damage multiplier while the boss is in its vulnerable recovery. */
    vulnerableMultiplier: 2.5,
    hitstop: 0.05,
    hitstopHeavy: 0.09,
  },

  /** Phase 3: AI Farmer boss. */
  boss: {
    maxHp: 240,
    radius: 0.7,
    scale: 1.15,
    speed: 2.3,
    enragedSpeed: 2.9,
    /** Below this HP fraction the boss attacks more often. */
    enrageBelow: 0.5,
    introTime: 1.2,
    /** Pause between attacks. */
    attackCooldown: 1.5,
    enragedCooldown: 0.9,
    sweepWindup: 0.7,
    sweepTime: 0.9,
    sweepRange: 5.2,
    sweepHalfAngle: deg(32),
    sweepRecover: 0.6,
    slamWindup: 0.75,
    slamRadius: 2.9,
    /** Vulnerable recovery window after a slam. */
    slamRecover: 1.2,
    /** Boss prefers the slam when the player is this close. */
    slamPreferDist: 2.6,
    /** Knockback the boss takes per punch (units). */
    punchPush: 0.25,
    vulnerablePush: 0.55,
  },

  /** Delay between the losing event and the Game Over screen. */
  deathDelay: 1.4,
} as const;
