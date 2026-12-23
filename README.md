<div align="center">

<img src="public/logo.svg" width="88" alt="Anabasis">

# Anabasis · Ἀνάβασις

**The training log for weighted calisthenics and skills.**
Phone, tablet and computer · works offline · English and Greek

[![CI](https://github.com/Frezzaroukos/anabasis/actions/workflows/ci.yml/badge.svg)](https://github.com/Frezzaroukos/anabasis/actions/workflows/ci.yml)
![typescript](https://img.shields.io/badge/TypeScript-strict-blue)
![backend](https://img.shields.io/badge/backend-Rust%2FAxum-orange)
![license](https://img.shields.io/badge/license-MIT-lightgrey)

**[Open Anabasis](https://anabasis.axonos.dev)** · 14 days to try it, no card · [How it works](https://anabasis.axonos.dev/guide)

<img src="docs/screenshots/hero.png" alt="Logging a workout, the front lever ladder, weighted pull-up progress and the calendar on a phone" width="100%">

</div>

---

> *Anabasis* — «η ανάβαση». Κάθε skill είναι μια σκάλα: tuck → advanced tuck →
> straddle → full. Η εφαρμογή υπάρχει για να δείχνει σε ποιο σκαλί είσαι και
> ποιο είναι το επόμενο.

## Why it exists

Generic gym apps treat **skills** as an afterthought. If you train front lever,
planche or muscle-up you are not logging "sets × reps": you are moving through
a chain of prerequisites, measured in hold times and technical milestones.

Anabasis is built for athletes doing both: weighted basics (pull-ups, dips,
pistol squats) and skill progressions.

## What it does

| | |
|---|---|
| **Logging** | Tap sets in, type `80 5,4,3,2`, or paste a whole workout from your notes, in English or Greek. Body weight and added weight are separate. Warm-ups, failure, drop sets, supersets, rest-pause, negatives, holds, RPE and tempo. |
| **Skill ladders** | 8 skills, 40 steps. Locked steps stay visible, so you see the road and not only your rung. |
| **Records and charts** | One rule for body weight everywhere. Records per exercise, estimated 1RM, volume, body weight against strength. |
| **Goals** | Sessions, volume, sets, reps, distance or time per week, month or in total. A weight to reach, a skill to master, or anything you count yourself. |
| **Programs and planner** | Multi-day programs, sessions planned on any day, weekly repeats. An open workout never blocks the rest of the app. |
| **Every device** | What you log on the phone is on the computer. With no network the app opens and logs as usual, and sends the changes later. |
| **Your data** | Import from Strong, Hevy and Notion. Export to CSV and JSON at any time, also without a plan. |
| **Friends** | Opt-in. Friends and leaderboards see totals only, never your training log. |
| **Accessible** | Checked with axe against WCAG 2.2 AA, readable in any accent colour, usable by keyboard, holds at 320 px. |

## Engineering notes

The parts worth reading, and why they are the way they are.

**The device writes first.** Everything lives in IndexedDB (Dexie). Every write
stamps `updated_at` and deletes are soft, which is what the sync needs: row-level
last-write-wins against a Rust and SQLite backend, a per-account `seq` cursor and
a database `epoch` that protects against a restored backup. Records are derived
data, so they are rebuilt from history instead of being merged.

**The server decides who has access.** One function (`server/src/access.rs`)
turns the account, the trial and the subscription into a single answer, and both
the sync routes and the interface read that same answer. Reading, exporting and
deleting your data stay open when a plan ends.

**Sessions, not JWTs.** Opaque tokens, stored as hashes, that can be revoked one
device at a time. Sign-in is a six-digit code by email, Google, or a password
(argon2id).

**Migrations never lose data.** The local schema is at v19 and every version has
its own upgrade step. v9 turned existing goals into *rolling* windows, because
that is how they were already counting: moving them to *calendar* weeks would have
changed the meaning of a goal somebody had already set.

**Components never touch the database.** All access goes through `lib/db/`, and
`lib/domain/` is pure functions with no database or interface in them, which is
why they are the easiest part to test.

**No invented data.** A run without a time shows no pace. A total that needs an
unknown body weight says so. A card with nothing to say does not appear.

**Tests follow the risks.** About 1,750 unit and server tests cover migrations,
sync, access, payments and the notes reader. Browser suites then use the real app
in Chromium, WebKit and Firefox, on the production file server, including a cold
start with the server switched off. See [scripts/e2e](scripts/e2e/README.md).

```
src/
├── app/          routes, the app frame, who sees what
├── features/     one folder per page
├── landing/      the public page, prerendered in both languages
├── components/   shared pieces
├── lib/
│   ├── db/       schema, migrations, queries
│   ├── sync/     push and pull, cursors, conflicts
│   ├── api/      typed client and session
│   └── domain/   pure logic: records, volume, body weight, goals
└── i18n/         en.json · el.json

server/           Rust · Axum · SQLite: accounts, access, billing, sync, admin
src-tauri/        desktop shell
serve.py          production file server: caching, languages, old releases
```

## Stack

**Frontend** — TypeScript (strict) · React 18 · Vite 5 · Tailwind 4 · Dexie 4 ·
React Router 6 · Recharts · i18next · Workbox · Vitest · Playwright
**Backend** — Rust · Axum 0.8 · SQLite (sqlx) · Stripe
**Desktop** — Tauri 2, same frontend

## Run it

The app needs an account, so start the server and the frontend together:

```bash
cd server && cargo run --release   # http://localhost:8121
npm install && npm run dev         # http://localhost:5173, in a second terminal
```

Without email and Google settings, sign-up is an address and a password. Without
Stripe settings nobody is asked for a plan. Every setting is listed in
[server/API-CONTRACT.md](server/API-CONTRACT.md).

```bash
npm test                    # unit tests
cd server && cargo test     # server tests
npm run e2e:account         # sign-up, two devices, trial, payment, offline start
npm run tauri build -- --no-bundle   # desktop app, needs Rust and webkit2gtk
```

Every picture of the app is generated from sample data:
`node scripts/screenshots/generate.mjs`.

---

Built by [Aggelos Frantzeskakis](https://github.com/Frezzaroukos) · MIT
