# Pictures of the app

```bash
node scripts/screenshots/generate.mjs
```

One script makes every published picture: the three screens of the landing page in
both languages, the pictures the app makes for sharing, the link previews (`public/og*.png`), the pictures in the install
prompt and the README hero. Needs ImageMagick.

It builds the app, serves it on a free loopback port and signs in with the demo
account of the browser checks (`src/features/demo/rows.ts`). Nothing reaches a
server and no real training data is shown. The same code always gives the same
files, so a changed picture in `git status` means that the screen changed.

`E2E_DIST=<folder>` uses a finished build and skips building.
