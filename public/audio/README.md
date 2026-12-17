# Sound files (optional)

Drop real sound files here to replace the built-in Web Audio synth. Each name can be `.mp3` or `.wav`
(if both exist, `.mp3` wins). Any file that's missing falls back to the synth automatically, with no errors.
The build lists the files that exist in `audio/manifest.json`, so nothing else needs to change.

| File | Plays when |
| --- | --- |
| `bgm_phase1.mp3` | Phase 1 BGM (cozy farm, with rooster crows + bird song). Loops. |
| `bgm_phase2.mp3` | Phase 2 BGM (butterfly, brighter and more upbeat). Loops. |
| `bgm_phase3.mp3` | Phase 3 BGM (boss fight). Loops. |
| `eat.mp3` | Chomping a cabbage (pitch rises with the bite combo) |
| `bat_hit_chicken.mp3` | Butterfly Bat hits a chicken (thwack + "EGGK!") |
| `chicken_cluck.mp3` | A chicken spots you ("buk-buk-buk") |
| `chicken_peck.mp3` | Rapid pecking during the Spacebar QTE (repeats about every 0.5 s) |
| `farmer_spray.mp3` | Farmer / boss pesticide spray (long hiss) |
| `punch.mp3` | Phase 3 punch lands |
| `evo_levelup.mp3` | Evolution (caterpillar → butterfly, butterfly → human) |
| `caterpillar_walk.mp3` | Each caterpillar crawl step (keep it soft and very short) |
| `victory.mp3` | Boss defeated |
| `gameover.mp3` | Game Over screen |
| `item_get.mp3` | Weapon crafted from the gacha |

Only use relative/local files. Never load sounds from external URLs.
