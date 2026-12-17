# 🐛 Save Me Plz

> **Survive. Evolve. Save the world.**
> A cozy low-poly 3D stealth-action browser game, built by **Team Throne Room (team09)** for **AI Game Making 2026**.

A rogue **AI Farmer** has shrunk a scientist into a tiny caterpillar and turned the farm's chickens into mind-controlled guards.
Sneak, eat, evolve, free the chickens, and finally punch the AI offline.

---

## 🌍 Story & Theme: *Save The World*

To a caterpillar, the farm is the whole world. Saving the world starts with saving yourself, then the chickens around you, and finally everyone, by taking down the AI that took over the farm. The run is split into **3 phases**, each with its own body, controls and goal:

| Phase | Form | Goal | Gameplay |
| --- | --- | --- | --- |
| **1** | 🐛 **Caterpillar** | Eat cabbages to evolve | Stealth. Stay out of sight of 4 patrolling chickens and the farmer by keeping cabbages and props on the line of sight. If a chicken grabs you, mash **Space** to wriggle free. |
| **2** | 🦋 **Butterfly** | Cure the mind-controlled chickens | Action. Fly, eat to roll for a spiked bat, **bonk** each chicken 3× to free it, and **dodge** the red-telegraphed lunges. |
| **3** | 🧑‍🔬 **Human** | Defeat the AI Farmer (Boss) | Lock-on boxing. Circle-strafe the giant AI Farmer, dodge its sweeps and slams, and punch it when it's vulnerable. |

---

## 🎮 Controls

| Input | Phase 1 – Caterpillar | Phase 2 – Butterfly | Phase 3 – Human |
| --- | --- | --- | --- |
| `W` `A` `S` `D` | Crawl | Fly | Approach / retreat / strafe |
| `Left-Click` | Eat cabbage | Eat / Bonk with the bat | Punch |
| `Spacebar` | Escape a chicken's beak (mash!) | Flutter dodge | — |

Arrow keys also move. The pause and mute buttons are in the top-right corner.

---

## 🛠️ Tech Stack

- **[Vite](https://vitejs.dev/)**: dev server and production bundler (`base: './'`, so the build runs from any folder or on itch.io)
- **TypeScript** (strict)
- **[Three.js](https://threejs.org/)**: WebGL rendering, ACES filmic tone mapping, soft PCF shadows, `GLTFLoader` + `SkeletonUtils`, and a procedural bone-driven animation rig
- **Web Audio API**: a 14-sound hybrid audio system (real files from `public/audio/` when present, otherwise a built-in synth), plus 3 BGM tracks
- **Tripo 3D**: AI-generated `.glb` character and prop models (caterpillar, butterfly, chickens, farmer, scientist, spiked bat, scarecrow)

---

## 🚀 Getting Started

Requires **Node.js 18+**.

```bash
npm install       # install dependencies
npm run dev       # start the dev server -> http://localhost:5173
npm run build     # type-check (tsc --noEmit) + production build into dist/
npm run preview   # serve the built dist/ locally
```

### Publishing to itch.io

1. Run `npm run build`.
2. Zip the **contents** of `dist/` (so `index.html` is at the root of the zip).
3. Upload it to itch.io as an **HTML** game and tick *"This file will be played in the browser"*.

---

## 📁 Project Structure

```
src/
  main.ts            entry: title screen + .glb loading progress, then boots the game
  game/              loop.ts (state machine, phases, camera), config.ts (all tuning values), input, collision, sight
  entities/          caterpillar, butterflyPlayer, human, chicken, farmer, boss, cabbage
  assets/            glbModels.ts (GLB loading / normalising / clip player / bone drivers), modelFactory.ts
  world/             farm.ts (scenery), lighting.ts (sun / sky / fog), particles, effects
  audio/sfx.ts       Web Audio SFX + BGM
  ui/                HUD, menus, floating text, world labels, styles.css
public/
  models/            Tripo 3D .glb models
  audio/             optional real sound files (see public/audio/README.md)
ai-logs/             exported AI-assisted development session logs
```

Gameplay balance (speeds, stun and grace times, QTE difficulty and so on) lives in **`src/game/config.ts`**. Lighting and colour live in **`src/world/lighting.ts`**.

---

## 🤖 AI Logs (`ai-logs/`)

The game was developed in AI-assisted sessions with **Claude Code**. Every session's full transcript is exported to `ai-logs/` for transparency:

```
ai-logs/
  claude-kit-<MMDD>-<NN>.txt    e.g. claude-kit-1216-01.txt = Dec 16, session 1
```

- `MMDD`: date of the session
- `NN`: running session number for that day

The files are in chronological order and cover the whole process: the first prototype, the 3D model pipeline, audio, UX/UI passes, balancing, and this final polish pass.

---

## 👥 Credits

**Team Throne Room (team09)**, AI Game Making 2026
3D models generated with Tripo 3D · Code written with Claude Code
