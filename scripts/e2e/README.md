# Browser checks

Three suites drive the real app with Playwright. None of them touches a live
service: each one builds a throwaway bundle, serves it with the production file server
(`serve.py`, needs `python3`) on a free loopback port and stops only the processes it
started.

| Command | Data | What it proves |
| --- | --- | --- |
| `npm run e2e` | signed-in demo account, no server | 12 flows on 390 px and 320 px: log, edit, delete and undo sets and workouts, body, CSV export, activities, planner, goals, programs, exercises, keyboard skip link |
| `npm run e2e:flows` | signed-in demo account, no server | 8 flows in one session, three times: what is written on one page appears correctly on every other page |
| `npm run e2e:account` | the real server with an empty database | sign-up, setup, two devices in sync, offline changes, end of the trial, payment, gift code, log out and in, a cold start with the server down, account deletion |

A step fails on a missing element, a console or page error, and sideways overflow.
Screenshots, including one of every failure, go to `/tmp/anabasis-e2e-*/<browser>/`.

`e2e:account` never calls Stripe: plans and Checkout are answered by the script, and
the paid plan is written to its own database. It starts the server with only the
variables listed in the script, so no key of the machine reaches it.

## Options

| Variable | Meaning |
| --- | --- |
| `E2E_BROWSER` | `chromium` (default), `webkit` or `firefox`. Every iPhone browser is WebKit, so run it before a release. |
| `E2E_DIST` | folder of a finished build, to skip building |
| `E2E_RUNS` | repeat the suite, to find unstable steps |
| `E2E_API_BIN` | finished server binary for `e2e:account`; otherwise it runs `cargo build` |

On a Linux distribution that Playwright does not list, WebKit also needs
`PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`.

Shared pieces live in `scripts/lib/`: `app.mjs` (build, server, devices),
`steps.mjs` (what a user does) and `src/features/demo/rows.ts` (the demo account).
