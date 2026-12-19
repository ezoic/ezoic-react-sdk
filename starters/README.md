# Game starters

Two small games use `useEzoicGame` from this SDK: [React + Vite](react-vite) and [Next.js App Router](nextjs). Both default to explicit **test mode**, including labels for simulated breaks and test rewards. Neither loads Ezoic consent/ad scripts in test mode.

## Run from this repository

Use Node 24 or newer. The tests use Node's built-in TypeScript stripping.

```sh
# At the SDK repository root:
npm ci
npm run build
cd starters/react-vite # or starters/nextjs
npm ci
npm run dev
```

Vite serves port 5173; Next.js serves port 3000. Run `npm test` for game rules and `npm run build` for the production build. Vite also has `npm run preview`; Next.js has `npm start`.

These folders depend on `"@ezoic/react-sdk": "file:../.."` for in-repository development. When copying a starter elsewhere, change that dependency to `"@ezoic/react-sdk": "^1.2.0"`, remove its lockfile and run `npm install` to create the standalone lockfile.

## Play and breaks

Press Play. Tap the lit tile, or use Tab then Enter/Space, to earn a point. Each ten seconds of play costs one life. Restart begins a fresh paused game. A completed rewarded break grants one life, including after game over; cancelled, unavailable and failed breaks grant nothing. The optional commercial checkbox adds a break at a level transition; no-fill still allows the next level.

Pause and mute state use refs as the source of truth. The game hook snapshots both at ad start and restores the exact prior state. Buttons lock while a break is pending. Only the returned rewarded outcome grants a life; no event listener also grants rewards. Unmount guards prevent stale results updating the game. Sound is a local Web Audio tick created only by a player tapping a target. No autoplay or remote assets are used.

## Enable real ads

Live mode requires an Ezoic-enabled domain and valid consent/ad configuration. Set one value in that starter's `.env.local` and restart/rebuild:

- Vite: `VITE_EZOIC_GAME_MODE=live`
- Next.js: `NEXT_PUBLIC_EZOIC_GAME_MODE=live`

The default is test mode when unset or empty; `test` selects it explicitly. Only `live` opts into real ads. Any other value shows a configuration error without starting the game or SDK. Public values are bundled at build time. Live mode wraps the game in `EzoicProvider`, which loads the CMP followed by the standalone ad runtime. Keep this provider unless your host already supplies the same approved integration.

The shared Game SDK owns live break initialization and loading; these starters do not inject a second rewarded loader or call native initialization on mount. Before going live, have Ezoic configure game-only formats for the account so automatic floating video, UVP/Qubit and other site ads cannot cover the game. A rewarded placement setting such as `video: false` does not disable all site formats.

The UI reports loader errors and break outcome messages. Test mode proves integration flow; it does not prove live demand, fill, consent or production revenue. Never describe test lives as paid rewards.
