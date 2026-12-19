# @ezoic/react-sdk

[![CI](https://github.com/ezoic/ezoic-react-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/ezoic/ezoic-react-sdk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

The official [Ezoic](https://www.ezoic.com) SDK for React. It wraps the Ezoic
standalone ad integration so a React app can manage consent scripts, display ad
placeholders, single-page-app navigation, rewarded ads, and video without
hand-writing the raw snippets.

> **Status: 1.2.** This release includes shared game hooks and bounded rewarded
> loader waits, alongside the package foundation,
> `<EzoicProvider>` for consent + script management, the `<EzoicAd>` display
> component with batched `showAds` and the `useEzoic()` ad-serving passthroughs,
> single-page-app routing (`useEzoicPageView`), zero-config location
> placements (`<EzoicAd location="…" />`), rewarded ads (`useEzoicRewarded`),
> and video (`<EzoicVideo>`, `<EzoicVideoEmbed>`) — see the
> [Roadmap](#roadmap). Follow
> [Ezoic Ads integration docs](https://docs.ezoic.com/docs/ezoicads/integration/)
> for the underlying behavior.

## Requirements

- React 18 or newer (declared as a peer dependency)

## Install

```sh
npm install @ezoic/react-sdk
```

`react` and `react-dom` are peer dependencies and must already be installed in
your app.

## Quickstart

Wrap your app once in `<EzoicProvider>`, drop an `<EzoicAd>` where you want an
ad, done.

```tsx
import { EzoicProvider, EzoicAd } from '@ezoic/react-sdk';

export default function App() {
  return (
    <EzoicProvider>
      <h1>My site</h1>
      {/* sizes is optional — pass it to restrict which sizes may serve. */}
      <EzoicAd id={101} sizes={['728x90', '300x250']} required />
    </EzoicProvider>
  );
}
```

See [Usage](#usage) below for SPA routing, zero-config placements, consent,
rewarded, and video.

## Usage

### Provider setup

Wrap your app (or the subtree that shows ads) in a single `<EzoicProvider>`. It
injects the required scripts once, in the order Ezoic requires — the Gatekeeper
consent (CMP) scripts first, then the `ezstandalone.cmd` queue stub, then the
async `sa.min.js` bundle. Injection runs in an effect, so it is safe under
server-side rendering and the Next.js app router (it never touches `window`
during render). It is idempotent: it will not double-inject, and it tolerates
scripts already present in your host HTML.

By default the provider also marks the page as a single-page application at boot
(`setIsSinglePageApplication(true)`), which is correct for React apps that
navigate client-side — see [Single-page-app routing](#single-page-app-routing).
Pass `singlePageApp={false}` only for a provider that renders on one page that
never navigates.

If your site runs its own CMP instead of Ezoic's, pass `consent="third-party"`
so the provider skips the Gatekeeper scripts — see
[Consent & privacy](#consent--privacy).

```tsx
import { EzoicProvider, useEzoic } from '@ezoic/react-sdk';

export default function App() {
  return (
    <EzoicProvider>
      <YourApp />
    </EzoicProvider>
  );
}
```

Queue commands against `ezstandalone` with the `push` helper from `useEzoic()`.
Commands are run after `sa.min.js` initializes, so it is safe to push before the
scripts finish loading:

```tsx
function ShowAdsOnMount() {
  const { push } = useEzoic();
  useEffect(() => {
    push(() => {
      // Runs after sa.min.js initializes. Prefer <EzoicAd> and the typed
      // passthroughs below; use `push` only for raw ezstandalone calls the SDK
      // does not wrap yet.
    });
  }, [push]);
  return null;
}
```

`isReady` becomes `true` once the provider has injected the scripts on the
client. It does **not** mean ads have rendered — pushed commands are queued
until the bundle initializes.

### Display ads

Render a display placeholder with `<EzoicAd id={101} />`. It outputs a bare
`<div id="ezoic-pub-ad-placeholder-101">` and requests the slot for you — no raw
snippets, no manual `showAds`.

```tsx
import { EzoicProvider, EzoicAd } from '@ezoic/react-sdk';

export default function Article() {
  return (
    <EzoicProvider>
      <EzoicAd id={101} />
      <p>…article content…</p>
      <EzoicAd id={102} required sizes={['728x90', '970x250']} />
    </EzoicProvider>
  );
}
```

Behavior:

- **One request per commit.** Every `<EzoicAd>` that mounts in the same React
  commit is coalesced into a single `showAds(...)` call, so a page full of
  placeholders makes one ad request (Ezoic adds its own debounce on top).
- **Cleanup on unmount.** Unmounting an `<EzoicAd>` calls
  `destroyPlaceholders(id)` so the slot is torn down.
- **`required` / `sizes` props** map to the `showAds` object form. `sizes` is
  optional — when omitted, Ezoic selects and optimizes ad sizes automatically;
  when provided, each entry must be `"WxH"` (e.g. `"728x90"`) and restricts
  which sizes may serve (invalid entries are dropped with a warning). These are
  read once when the slot is first shown — to change them, remount with a new
  React `key`.
- **Never styled.** The placeholder div carries no styling of its own — Ezoic
  manages its dimensions. Wrap `<EzoicAd>` in your own element for layout.
- **Fail-safe id validation.** Ids must be integers 1–999. An invalid id logs an
  error and renders nothing; it never throws (a bad id must not crash the page).
- **Duplicate guard.** Mounting two `<EzoicAd>` with the same id renders a single
  div and warns; the duplicate is suppressed.

For imperative control, `useEzoic()` exposes typed passthroughs to the
`ezstandalone` API:

```tsx
function DynamicContent() {
  const { showAds, destroyPlaceholders, refreshAds } = useEzoic();
  // Reveal ads in newly loaded content (infinite scroll, etc.):
  showAds(201, 202);
  // Tear placeholders down / refresh existing slots:
  destroyPlaceholders(201);
  refreshAds(101);
  return null;
}
```

`showAds`, `displayMore`, `destroyPlaceholders`, `destroyAll`, `refreshAds`, and
`isEzoicUser` all queue onto the `ezstandalone.cmd` queue, so they are safe to
call before the bundle finishes loading. `isEzoicUser(percentage?, callback?)`
returns `boolean | undefined` — `undefined` until the bundle is loaded; pass a
callback to be notified once it resolves.

### Zero-config placements

Instead of picking numeric ids, name a semantic position and let Ezoic choose a
reserved id in the 900–999 range:

```tsx
import { EzoicProvider, EzoicAd } from '@ezoic/react-sdk';

export default function Article() {
  return (
    <EzoicProvider>
      <EzoicAd location="top_of_page" sizes={['728x90', '320x50']} />
      <p>…intro…</p>
      <EzoicAd location="under_first_paragraph" sizes={['728x90', '320x50']} />
      <p>…more content…</p>
      <EzoicAd location="mid_content" sizes={['300x250']} />
    </EzoicProvider>
  );
}
```

Behavior:

- **Runtime resolution.** When the bundle is loaded, the id is resolved with
  `ezstandalone.GetGeneratedIdAsync`, which allocates a free id on the page (so
  repeated locations get distinct ids). Until then the id is unknown, so a
  `location` placeholder renders once resolved on the client — it is not present
  in server-rendered HTML (use a numeric `id` for an SSR placeholder).
- **Static fallback.** If the bundle never loads, the SDK resolves the name from
  the documented id→location map so the placeholder still renders.
- **Documented names + aliases.** All names on the
  [Ezoic integration docs](https://docs.ezoic.com/docs/ezoicads/integration/) are
  supported — `top_of_page`, `under_first_paragraph`, `under_second_paragraph`,
  `mid_content`, the `sidebar_*` family, `incontent_5`…`incontent_88`, and
  aliases like `incontent_1`. An unknown name logs an error and renders nothing.
- **Either `id` or `location`.** Provide one, not both.
- **`required` defaults to `true` for `location=`.** The ad server only treats a
  placeholder as zero-config when its id is in the reserved range AND it is
  flagged `required`, so a `location` placement is sent as `required: true`
  unless you pass `required={false}` to opt out. Numeric `id` placements are
  unaffected — `required` stays optional and defaults to unset.
- **`sizes` is optional.** When omitted, Ezoic selects and optimizes ad sizes
  automatically — including for `location` placements. When provided, `sizes`
  restricts which sizes may serve, which is useful when the surrounding layout
  only fits certain sizes.

For custom containers you can resolve an id yourself with
`resolveGeneratedId(location)` (returns a promise), or use the pure
`resolveLocationIdFromMap(location)` and the exported `ID_TO_LOCATION` map.

### Single-page-app routing

In a single-page app, the browser never does a full page load between routes, so
Ezoic needs to know when a client-side navigation is a new pageview. Two things
handle this:

1. **Boot flag.** `<EzoicProvider>` calls `setIsSinglePageApplication(true)` at
   boot (unless you pass `singlePageApp={false}`). After that, the first
   `showAds` following a navigation reloads ads as a **new pageview** rather than
   appending to the previous one.
2. **Route-change hook.** `useEzoicPageView(pageKey, { ids })` tears down the
   departing route's placeholders and requests the new route's placeholders when
   `pageKey` changes.

Pass any value that is stable within a page and changes on navigation — a router
pathname or route key. On the **first** render the hook only records a baseline
and fires nothing (the initial page's ads load via `<EzoicAd>` mounts). On each
later `pageKey` change it calls `destroyPlaceholders(...departingIds)` then
`showAds(...newIds)`, in that order. If you omit `ids`, a route change calls
`destroyAll()` then `showAds()` (rescan every placeholder div) — use that for
pages whose placeholder divs you render manually and cannot enumerate.

The SDK never calls `newPage()` itself. The `sa.min.js` bundle ships a monitor
that patches `history.pushState`/`replaceState` and calls `newPage()` on the
client-side URL change on its own; the SDK coalesces with it rather than
double-firing.

Use the hook for **manually-rendered** placeholder divs, or to force a
new-pageview reload when the **same** `<EzoicAd>` ids persist across routes. When
each route renders a **different** set of `<EzoicAd>` components, those already
destroy on unmount and show on mount — do not also pass the same ids to the hook,
or the ad is requested twice.

#### React Router (v6)

```tsx
import { useLocation } from 'react-router-dom';
import { EzoicAd, useEzoicPageView } from '@ezoic/react-sdk';

function RouteAds() {
  // Re-key ads on every pathname change.
  useEzoicPageView(useLocation().pathname, { ids: [101, 102] });
  return (
    <>
      <EzoicAd id={101} />
      <EzoicAd id={102} />
    </>
  );
}
```

#### Next.js (app router)

```tsx
'use client';
import { usePathname } from 'next/navigation';
import { EzoicAd, useEzoicPageView } from '@ezoic/react-sdk';

export function RouteAds() {
  useEzoicPageView(usePathname(), { ids: [101, 102] });
  return (
    <>
      <EzoicAd id={101} />
      <EzoicAd id={102} />
    </>
  );
}
```

Render `<EzoicProvider>` once in the root layout (a client component), then use
`RouteAds` in the pages that show ads. For the Next.js pages router, use
`useRouter().asPath` (or subscribe to `routeChangeComplete`) as the `pageKey`.

#### Infinite scroll / dynamic content

For content appended to the **same** pageview (infinite scroll, "load more"),
call `showAds(...newIds)` directly with the ids of the newly added placeholders —
do not use `useEzoicPageView`, which is for full route changes:

```tsx
const { showAds } = useEzoic();
// after appending divs for ids 201, 202 to the DOM:
showAds(201, 202);
```

### Consent & privacy

Ezoic's Gatekeeper CMP is injected first by `<EzoicProvider>` and manages consent
automatically.

#### Using a third-party CMP

If your site runs another CMP (for example one supplied by a different ad
partner), pass `consent="third-party"` to the provider. The Gatekeeper scripts
are then not injected; the `ezstandalone.cmd` stub and `sa.min.js` still load in
order, and idempotency is unchanged.

```tsx
<EzoicProvider consent="third-party">
  <YourApp />
</EzoicProvider>
```

You must **also** select the third-party CMP option under Consent Management in
the Ezoic dashboard (Settings > Privacy > Consent Management). That dashboard
setting is server-side only: on its own it does not stop the SDK from injecting
Gatekeeper, so without this prop both CMPs load on every page and conflict over
`window.__tcfapi`. Conversely, the prop only controls script injection and does
not change the dashboard setting. Set both. `cmpScriptUrls` is ignored when
`consent` is `"third-party"`.

#### Driving Ezoic's consent

These passthroughs let you drive Ezoic's consent behavior, and
`useEzoicConsent()` reads live IAB TCF v2.2 consent state:

```tsx
import {
  enableConsent,
  setDisablePersonalizedStatistics,
  setDisablePersonalizedAds,
  useEzoicConsent,
} from '@ezoic/react-sdk';

// Signal that Ezoic manages consent for this visitor:
enableConsent();
// Honor a "do not sell/share" style choice:
setDisablePersonalizedAds(true);
setDisablePersonalizedStatistics(true);

function ConsentGate({ children }: { children: React.ReactNode }) {
  const { tcfReady, gdprApplies, tcString } = useEzoicConsent();
  if (gdprApplies && !tcfReady) return <p>Loading consent…</p>;
  return <>{children}</>;
}
```

`useEzoicConsent()` returns `{ cmpPresent, tcfReady, tcString, gdprApplies,
eventStatus, cmpStatus }`. It subscribes via `window.__tcfapi('addEventListener',
…)` when a TCF CMP is present, updates as the consent string changes, and removes
its listener on unmount. It is SSR-safe (returns `{ cmpPresent: false, tcfReady:
false }` on the server and until a CMP appears) and never throws when no CMP is
present.

### Configuration & format toggles

`config()` applies publisher configuration. Only the documented keys are accepted
(TypeScript enforces this; unknown keys are dropped with a warning). It is
**write-only** — the bundle's public wrapper does not return the stored config.
Call it **before** the first `showAds` so the config affects that request:

```tsx
import {
  config,
  setEzoicAnchorAd,
  setInterstitialAllowed,
  isInterstitialAllowed,
} from '@ezoic/react-sdk';

config({
  anchorAdPosition: 'top',
  reservePlaceholderSpace: true,
  disableSidebarFloating: true,
});

// Format toggles:
setEzoicAnchorAd(true);
setInterstitialAllowed(false);
const allowed = isInterstitialAllowed(); // boolean | undefined (undefined until sa.min.js loads)
```

Accepted `config` keys: `anchorAdPosition`, `anchorAdExpansion`, `disableVideo`,
`disableInterstitial`, `disableLeftSideRail`, `disableRightSideRail`,
`disableSidebarFloating`, `reservePlaceholderSpace`, `limitCookies`,
`vignetteDesktop`, `vignetteMobile`, `vignetteTablet`.

The anchor / interstitial / outstream toggles are `setEzoicAnchorAd(bool)`,
`hasAnchorAdBeenClosed()`, `setInterstitialAllowed(bool, opts?)`,
`isInterstitialAllowed()`, `setOutstreamAllowed(bool, opts?)` (returns a promise),
and `isOutstreamAllowed()`. The `is*` / `has*` getters return `boolean |
undefined` (undefined until `sa.min.js` loads).

### Rewarded ads

Rewarded ads let a visitor watch an ad in exchange for a reward (unlock content,
in-game currency, etc.). They are served by a **separate** bundle
(`window.ezRewardedAds`) with its own `cmd` queue, independent of `sa.min.js`.

**No loader URL on Ezoic JS-integrated pages.** Because this SDK bootstraps the
Ezoic header scripts, the default mode does **not** inject a loader script.
Instead `useEzoicRewarded()` schedules `ezstandalone.initRewardedAds(...)` once,
and the Ezoic runtime serves the host-correct rewarded loader (with your domain
config) inside its own response and drains `window.ezRewardedAds.cmd`. You do
not supply, and should not hardcode, a per-site loader URL. The init call is
**deferred, not fired on mount**: the runtime's `initRewardedAds` runs
`showAds([12])` internally, and issuing that before the page's first `showAds`
has started the initial ad load wedges the whole page. The hook waits until the
initial ad load has started — detected via the `/sa.go` ad request in resource
timing, a GPT container rendered inside an Ezoic placeholder, or
`ezstandalone.enabled` when a publisher opts into the public `enable()` — before
dispatching, or, on a rewarded-only page with no display ads mounted, fires after
a short grace window.
The hook wraps every rewarded method as a promise and surfaces the
`ezRewardedInitiated` / `ezRewardedDisplayed` / `ezRewardedClosed` window events
as state:

```tsx
import { useEzoicRewarded } from '@ezoic/react-sdk';

function UnlockButton() {
  // Default mode: no loaderUrl — the Ezoic runtime serves the loader for you.
  const { requestWithOverlay, displayed } = useEzoicRewarded();

  async function onClick() {
    try {
      const { reward, msg } = await requestWithOverlay(
        { header: 'Unlock this article', body: ['Watch a short ad to continue.'] },
        { rewardName: 'premium_article' },
      );
      if (reward) unlockContent();
      else console.log('No reward:', msg);
    } catch (error) {
      console.error('Rewarded ad unavailable:', error);
    }
  }

  return <button onClick={onClick}>{displayed ? 'Ad playing…' : 'Watch ad to unlock'}</button>;
}
```

**Scope the placements (optional).** Pass `placements` to control which
site-wide rewarded formats the runtime enables (omitted keys default to
enabled). The first mount's placements win; the hook triggers the runtime init
once per page:

```tsx
const rewarded = useEzoicRewarded({
  placements: { anchor: false, interstitial: false, video: true, sideRails: false },
});
```

**Escape hatch — `loaderUrl`.** Only for pages that are **not** Ezoic
JS-integrated (they do not load `sa.min.js` through this SDK). Pass
`useEzoicRewarded({ loaderUrl })` to inject the site-specific
`https://<your-domain-handler-host>/porpoiseant/ezadloadrewarded.js` script
(from your Ezoic dashboard rewarded snippet) as a `<script>` tag instead of
letting the runtime serve it. `placements` is ignored in this mode.

Outcome shapes match the rewarded API:

- `request(config?)` → `{ status, msg, adInfo? }` — pre-fetches an ad without showing it.
- `show(config?)`, `requestAndShow(config?)`, `requestWithOverlay(text?, config?)`
  → `{ status, reward, msg, adInfo?, userInfo? }`. `reward` is `true` only when
  the visitor earned the reward; it is `false` for closed-early and cancelled
  outcomes. No-fill also returns `false` unless the caller explicitly enables
  `rewardOnNoFill` (`msg` distinguishes the outcome).
- `contentLocker(action, config?)` gates an `action` (a URL to redirect to, or a
  function to run) behind watching an ad; use `config.readyCallback` to observe
  the ad becoming ready.

For site-wide rewarded formats (anchor, interstitial, floating video, side
rails), the default `useEzoicRewarded({ placements })` calls
`ezstandalone.initRewardedAds` for you once per page. Call `initRewardedAds(placements?)`
directly only to reconfigure the runtime's site-wide rewarded formats later. Every
format defaults to **enabled**: with no argument all four are on, and omitting a
key leaves that format on. Only an explicit `false` disables a format — e.g.
`initRewardedAds({ video: false })` keeps anchor, interstitial, and side rails on
while turning off floating video.

SSR-safe: on the server the hook returns its initial state and the promise
wrappers reject with a clear "browser only" error rather than touching `window`.
Promise calls wait up to 15 seconds for the rewarded loader, then reject. Set
`useEzoicRewarded({ loaderTimeoutMs: 10000 })` to change that deadline, or pass
`{ loaderTimeoutMs, signal }` as the last argument to a promise method. The
signal is an `AbortSignal`. A script error rejects waiting calls immediately.
The deadline stops when the native method begins; it never cuts off a playing ad.

Cancelled, timed-out and unmounted calls cannot start when a loader arrives late.
Unmount also rejects pending hook promises with `AbortError` and suppresses late
reward callbacks. It does not forcibly close a native ad already playing. Until
that ad ends, another promise call rejects as busy. Duplicate calls receive their
own busy error, so they cannot grant the same reward twice.

`requestAndShow` and `requestWithOverlay` force `alwaysCallback: true`, including
when a caller passes `false`: a promise needs the native no-fill/cancel callback
to settle. Catch rejected promises for loader failures, aborts and busy calls.
Fire-and-forget helpers retain their existing return types.

### Web games

`useEzoicGame` connects a React game to `@ezoic/game-sdk`. It uses the shared
core for transport, test/live mode and ad results. It owns its core instance for
the mounted hook; initialization runs in an effect, so server rendering is safe.

```tsx
import { useEzoicGame } from '@ezoic/react-sdk';

const game = useEzoicGame({
  mode: 'live',
  lifecycle: {
    isPaused: () => engine.paused,
    pause: () => engine.pause(),
    resume: () => engine.resume(),
    isMuted: () => engine.muted,
    mute: () => engine.mute(),
    unmute: () => engine.unmute(),
  },
});

async function earnLife() {
  const result = await game.rewardedBreak({ rewardName: 'extra-life' });
  if (result.success && result.rewarded) engine.addLife();
}
```

The lifecycle callbacks pause and mute when the core reports that an ad starts.
After success, no-fill, cancellation or cleanup, the hook restores only the
states it changed. A game already paused stays paused; muted audio stays muted.
A second click receives a busy failure instead of sharing the first reward.
Unmount retires pending results and ignores late callbacks.

Use `game.ready` and `game.busy` to gate controls, and show failed outcomes to the
player. `commercialBreak` handles natural pauses between levels;
`gameplayStart` and `gameplayStop` signal active play. Keep the lifecycle object
connected to the game's own state, using refs where a React update is asynchronous.

Use explicit `mode: 'test'` for development. Test outcomes are simulated and do
not prove real ad fill. Live mode needs an approved Ezoic integration and consent;
wrap a live top-page game in `<EzoicProvider>`. See the starter READMEs for setup.
Changing `video` alone does not disable every site-wide video or Qubit format.

Ready-to-run games are in [`starters/react-vite`](./starters/react-vite) and
[`starters/nextjs`](./starters/nextjs). Both start in test mode and label test
rewards. The Next.js game is a client component (`'use client'`); its page and
layout can remain server components.

### Video

The SDK supports two independent video paths.

**Ezoic outstream/instream video** (`<EzoicVideo>`) runs on the same standalone
bundle as display ads. It renders a publisher-chosen `<div id>` and loads it via
a batched `displayMoreVideo`, which both registers the placeholder and requests
its ad code. Every `<EzoicVideo>` that mounts in the same commit is coalesced
into one `displayMoreVideo(...divIds)` call; the bundle appends to its video
registry without clobbering, so same-tick mounts share one call and later mounts
add ids safely. On unmount the slot is torn down with
`destroyVideoPlaceholders(divId)`.

**Requires page-level ad init first.** The Ezoic runtime only requests queued
video placeholders once the page's ad scripts have loaded — which happens when
the page runs some page-level ad init (any `<EzoicAd>` / `showAds` display
placement, or rewarded init via `useEzoicRewarded`). A page whose only Ezoic
surface is `<EzoicVideo>` never triggers that load, so the video stays queued and
never fills. Mount at least one display ad (or enable rewarded ads) on any page
that uses `<EzoicVideo>`.

```tsx
import { EzoicProvider, EzoicVideo } from '@ezoic/react-sdk';

function Article() {
  return (
    <EzoicProvider>
      <EzoicVideo divId="900001" />
      <EzoicVideo divId="900002" style={{ minHeight: 240 }} />
    </EzoicProvider>
  );
}
```

**Open Video** (`<EzoicVideoEmbed>`) embeds a player from Ezoic's video platform
at [open.video](https://open.video), independent of `sa.min.js` (no
`<EzoicProvider>` required). It injects `https://open.video/video.js` once and
pushes a player entry onto `window.openVideoPlayers` targeting its own container
div. Mount-once semantics: `videoId`, `float`, and `scriptUrl` are read on mount
— to play a different video, remount with a new React `key`.

```tsx
import { EzoicVideoEmbed } from '@ezoic/react-sdk';

function VideoBlock() {
  // Use your own Open Video content id from the dashboard. An Open Video embed
  // renders nothing for a nonexistent id — the id below is a real Ezoic-owned
  // demo video.
  return <EzoicVideoEmbed videoId="zn0TPhaPiju" float />;
}
```

Unlike display placeholders, **video containers may be styled**: both
`<EzoicVideo>` and `<EzoicVideoEmbed>` accept `className`/`style` on their
publisher-chosen container div. (Display placeholder divs — `<EzoicAd>` — must
never be styled; Ezoic manages their dimensions.)

Both paths are SSR-safe: the container div renders on the server, and every
imperative call (`defineVideo`, `displayMoreVideo`, `destroyVideoPlaceholders`,
`ensureOpenVideoScript`, `pushOpenVideoPlayer`) is a no-op there.

### Placeholder helpers

Most apps should use `<EzoicAd>` above. These low-level helpers are exported for
advanced or non-React callers that build placeholder divs themselves. A display
placeholder is a bare `<div id="ezoic-pub-ad-placeholder-<id>">` element (never
style the placeholder div itself — Ezoic manages its dimensions).

```tsx
import { placeholderDomId, isValidPlaceholderId } from '@ezoic/react-sdk';

// Valid display placeholder ids are integers in the inclusive range 1–999.
isValidPlaceholderId(101); // true
isValidPlaceholderId(1000); // false

// Build an Ezoic display placeholder div id:
function AdSlot({ id }: { id: number }) {
  return <div id={placeholderDomId(id)} />;
}
```

### Migrating from raw Ezoic snippets

If you already integrated Ezoic by hand, replace the raw snippet with the SDK.

Before — hand-written cmd-queue stub, a bare placeholder div, and a manual
`showAds` call:

```html
<script>
  window.ezstandalone = window.ezstandalone || {};
  ezstandalone.cmd = ezstandalone.cmd || [];
</script>

<div id="ezoic-pub-ad-placeholder-101"></div>

<script>
  ezstandalone.cmd.push(function () {
    ezstandalone.showAds(101);
  });
</script>
```

After — the SDK equivalent:

```tsx
import { EzoicProvider, EzoicAd } from '@ezoic/react-sdk';

export default function App() {
  return (
    <EzoicProvider>
      <EzoicAd id={101} sizes={['728x90']} required />
    </EzoicProvider>
  );
}
```

The Provider owns the CMP + `ezstandalone.cmd` queue + `sa.min.js` injection, and
each `<EzoicAd>` handles its own `showAds` on mount and `destroyPlaceholders` on
unmount. No manual queue calls are needed.

## API

| Export                                                              | Description                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<EzoicProvider singlePageApp? consent?>`                           | Injects the consent + `sa.min.js` scripts, marks SPA mode at boot (default on), and provides SDK context. `consent="third-party"` skips the Gatekeeper CMP scripts for sites running their own CMP (also select it in the Ezoic dashboard under Settings > Privacy > Consent Management; the dashboard setting alone does not stop the injection).                                                                                        |
| `<EzoicAd id\|location required? sizes?>`                           | Renders a bare display placeholder div and requests it via batched `showAds`. Pass a numeric `id` (1–999) or a semantic `location` name (zero-config, resolved to a 900-range id).                                                                                                                                                                                                                                                        |
| `useEzoic()`                                                        | Hook returning `{ isReady, push, showAds, displayMore, destroyPlaceholders, destroyAll, refreshAds, isEzoicUser, setIsSinglePageApplication }`. Must be used inside `<EzoicProvider>`.                                                                                                                                                                                                                                                    |
| `useEzoicPageView(pageKey, { ids? })`                               | On `pageKey` change, destroys the departing route's ids then `showAds` the new ids (or `destroyAll()` + `showAds()` when `ids` is omitted). Fires nothing on first render.                                                                                                                                                                                                                                                                |
| `showAds(...placeholders)`                                          | Batched request for ids or `{ id, required?, sizes? }` objects; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                          |
| `displayMore(...ids)`                                               | Reveals additional placeholders (dynamic content); queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                       |
| `destroyPlaceholders(...ids)`                                       | Tears down the given placeholders; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `destroyAll()`                                                      | Tears down every placeholder; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                            |
| `refreshAds(...ids)`                                                | Refreshes the given (or all) placeholders; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                               |
| `isEzoicUser(pct?, cb?)`                                            | `boolean \| undefined` (undefined until loaded); pass a callback to resolve async.                                                                                                                                                                                                                                                                                                                                                        |
| `setIsSinglePageApplication(bool)`                                  | Marks the page as a single-page app; queues on `cmd`. Called at boot by the provider.                                                                                                                                                                                                                                                                                                                                                     |
| `useEzoicConsent()`                                                 | Hook returning live IAB TCF v2.2 consent state `{ cmpPresent, tcfReady, tcString, gdprApplies, eventStatus, cmpStatus }` via `window.__tcfapi`. SSR-safe; never throws without a CMP.                                                                                                                                                                                                                                                     |
| `enableConsent()`                                                   | Signals that Ezoic manages consent for this visitor; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                     |
| `setDisablePersonalizedStatistics(bool)`                            | Disables/enables personalized statistics; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                |
| `setDisablePersonalizedAds(bool)`                                   | Disables/enables personalized ads; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                       |
| `config(options)`                                                   | Write-only publisher config. Only accepted keys are forwarded (unknown keys dropped with a warning). Call before the first `showAds`.                                                                                                                                                                                                                                                                                                     |
| `CONFIG_KEYS`                                                       | Read-only tuple of the accepted `config` keys.                                                                                                                                                                                                                                                                                                                                                                                            |
| `setEzoicAnchorAd(bool)`                                            | Enables/disables the anchor ad; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                          |
| `hasAnchorAdBeenClosed()`                                           | `boolean \| undefined` — whether the visitor closed the anchor ad (undefined until loaded).                                                                                                                                                                                                                                                                                                                                               |
| `setInterstitialAllowed(bool, opts?)`                               | Allows/disallows the interstitial format; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                                |
| `isInterstitialAllowed()`                                           | `boolean \| undefined` — whether the interstitial is allowed (undefined until loaded).                                                                                                                                                                                                                                                                                                                                                    |
| `setOutstreamAllowed(bool, opts?)`                                  | Allows/disallows floating outstream. Returns `Promise<boolean \| undefined>` (resolves the bundle result, or `undefined` if queued before load).                                                                                                                                                                                                                                                                                          |
| `isOutstreamAllowed()`                                              | `boolean \| undefined` — whether floating outstream is allowed (undefined until loaded).                                                                                                                                                                                                                                                                                                                                                  |
| `useEzoicRewarded({ placements?, loaderUrl?, loaderTimeoutMs? })`   | Hook for rewarded ads. Default (runtime-served) mode needs no URL: it triggers `ezstandalone.initRewardedAds(placements)` once so Ezoic serves the loader. `loaderUrl` is an escape hatch for non-Ezoic-integrated pages (injects the loader; `placements` ignored). Returns `{ ready, initiated, displayed, closed, lastEvent, register, request, show, requestAndShow, requestWithOverlay, contentLocker, initRewardedAds }`. SSR-safe. |
| `requestRewarded(config?, options?)`                                | Promise wrapper for `ezRewardedAds.request` → `{ status, msg, adInfo? }`.                                                                                                                                                                                                                                                                                                                                                                 |
| `showRewarded(config?, options?)`                                   | Promise wrapper for `ezRewardedAds.show` → `{ status, reward, msg, adInfo?, userInfo? }`.                                                                                                                                                                                                                                                                                                                                                 |
| `requestAndShowRewarded(config?, options?)`                         | Promise wrapper for `ezRewardedAds.requestAndShow` (no call-to-action modal) → show outcome.                                                                                                                                                                                                                                                                                                                                              |
| `requestRewardedWithOverlay(text?, cfg?, options?)`                 | Promise wrapper for `ezRewardedAds.requestWithOverlay` (recommended CTA flow) → show outcome.                                                                                                                                                                                                                                                                                                                                             |
| `rewardedContentLocker(action, config?)`                            | Gates `action` (URL or function) behind watching a rewarded ad; queues on the rewarded `cmd`.                                                                                                                                                                                                                                                                                                                                             |
| `registerRewarded()`                                                | Records that a rewarded implementation is present (tracking only); queues on the rewarded `cmd`.                                                                                                                                                                                                                                                                                                                                          |
| `initRewardedAds(placements?)`                                      | Configures site-wide rewarded formats and triggers the slot via `ezstandalone.initRewardedAds`. Every format defaults to enabled; only an explicit `false` disables one.                                                                                                                                                                                                                                                                  |
| `<EzoicVideo divId className? style?>`                              | Renders a publisher-chosen video container div and loads it via batched `displayMoreVideo`. Destroys it on unmount. May be styled. Requires `<EzoicProvider>`.                                                                                                                                                                                                                                                                            |
| `<EzoicVideoEmbed videoId float? scriptUrl? id? className? style?>` | Embeds an Open Video (open.video) player: injects `open.video/video.js` once and pushes to `window.openVideoPlayers`. Independent of `sa.min.js` — no provider required. May be styled. Mount-once (change `videoId` via a new `key`).                                                                                                                                                                                                    |
| `defineVideo(...entries)`                                           | Registers video placeholders (register-only; resets the registry, then appends the passed entries — does not request ad code); queues on `cmd`.                                                                                                                                                                                                                                                                                           |
| `displayMoreVideo(...divIds)`                                       | Registers (if new) and loads video ad code for the given divs; appends without clobbering; queues on `cmd`.                                                                                                                                                                                                                                                                                                                               |
| `destroyVideoPlaceholders(...divIds)`                               | Tears down the given video divs and their players; queues on `cmd`.                                                                                                                                                                                                                                                                                                                                                                       |
| `ensureOpenVideoScript(scriptUrl?)`                                 | Imperative, idempotent injection of the Open Video script; guard-seeds `window.openVideoPlayers` (never resets it). No-op on the server.                                                                                                                                                                                                                                                                                                  |
| `pushOpenVideoPlayer(entry)`                                        | Pushes an `{ target, videoID?, playlist?, float? }` entry onto `window.openVideoPlayers` (guard-only init, never reset). No-op on the server.                                                                                                                                                                                                                                                                                             |
| `OPEN_VIDEO_SCRIPT_URL`                                             | The Open Video (`open.video/video.js`) script URL.                                                                                                                                                                                                                                                                                                                                                                                        |
| `ensureRewardedScript(loaderUrl)`                                   | Imperative, idempotent injection of the rewarded loader + `cmd` stub (advanced / non-React).                                                                                                                                                                                                                                                                                                                                              |
| `isRewardedLoaderPresent()`                                         | `true` when a real rewarded loader `<script>` is on the page (SDK-injected or a host `/porpoiseant/ezadloadrewarded.js` include). Ignores the SDK's own `cmd`-queue stub. `false` on the server.                                                                                                                                                                                                                                          |
| `pushToRewardedCmd(fn)`                                             | Queues a command on `window.ezRewardedAds.cmd`; no-op on the server.                                                                                                                                                                                                                                                                                                                                                                      |
| `REWARDED_EVENTS`                                                   | Read-only map of the rewarded window event names (`ezRewardedInitiated`, etc.).                                                                                                                                                                                                                                                                                                                                                           |
| `ensureEzoicScripts(opts)`                                          | Imperative, order-safe, idempotent script injection (advanced / non-React).                                                                                                                                                                                                                                                                                                                                                               |
| `pushToEzoicCmd(fn)`                                                | Queues a command on `window.ezstandalone.cmd`; no-op on the server.                                                                                                                                                                                                                                                                                                                                                                       |
| `CMP_SCRIPT_URL_1/2`                                                | The Gatekeeper consent (CMP) script URLs.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SA_SCRIPT_URL`                                                     | The `sa.min.js` standalone bundle URL.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `placeholderDomId(id)`                                              | Builds `ezoic-pub-ad-placeholder-<id>`. Throws `RangeError` on an invalid id.                                                                                                                                                                                                                                                                                                                                                             |
| `isValidPlaceholderId(id)`                                          | Type guard for a scannable display placeholder id (integer 1–999).                                                                                                                                                                                                                                                                                                                                                                        |
| `resolveGeneratedId(location)`                                      | Resolves a location name to a 900-range id via `GetGeneratedIdAsync`, falling back to the static map. Returns a promise.                                                                                                                                                                                                                                                                                                                  |
| `resolveLocationIdFromMap(location)`                                | Pure static resolver: location name → 900-range id from `ID_TO_LOCATION` (no bundle needed).                                                                                                                                                                                                                                                                                                                                              |
| `isKnownLocation(name)`                                             | Type guard for a documented location name or alias.                                                                                                                                                                                                                                                                                                                                                                                       |
| `ID_TO_LOCATION`                                                    | The documented 900–999 id→location map (read-only).                                                                                                                                                                                                                                                                                                                                                                                       |
| `LOCATION_ALIASES`                                                  | Read-only map of location-name aliases to their canonical names.                                                                                                                                                                                                                                                                                                                                                                          |
| `EZOIC_PLACEHOLDER_PREFIX`                                          | The `ezoic-pub-ad-placeholder-` DOM id prefix.                                                                                                                                                                                                                                                                                                                                                                                            |
| `MIN_PLACEHOLDER_ID`                                                | `1` — lowest scannable placeholder id.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `MAX_PLACEHOLDER_ID`                                                | `999` — highest scannable placeholder id.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `VERSION`                                                           | The installed SDK version string.                                                                                                                                                                                                                                                                                                                                                                                                         |

## Roadmap

- [x] Package skeleton (TypeScript, dual ESM/CJS build, tests, lint, CI)
- [x] `<EzoicProvider>` — consent + `sa.min.js` script management
- [x] `<EzoicAd>` display placeholders with batched `showAds`
- [x] Single-page-app routing helpers (`useEzoicPageView`)
- [x] Zero-config location placements (`<EzoicAd location="…" />`)
- [x] Consent + config passthroughs (`useEzoicConsent`, `config`, format toggles)
- [x] Rewarded ads (`useEzoicRewarded`) with bounded loader waits
- [x] Web game hooks (`useEzoicGame`) with shared game core
- [x] React/Vite and Next.js game starters
- [x] Video (Ezoic + Open Video)
- [ ] Docs site + example app

## Examples

The [`examples/`](./examples) Vite demo app exercises every feature. Run it with:

```bash
cd examples
npm install
npm run dev
```

It demonstrates provider setup, display ads, zero-config locations, dynamic
`showAds`, SPA routing, consent, rewarded, and video, with an on-page event log.
Ads will not fill on localhost (no demand) — the demo is for verifying wiring and
structure.

## Development

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
```

The library is built with [tsup](https://tsup.egoist.dev/) into dual ESM/CJS
output with TypeScript declarations. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
