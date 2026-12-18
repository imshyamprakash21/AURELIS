# AURELIS Universe Prototype Plan

## Product intent and prototype boundary

Build a desktop-first, local-first music application prototype named **AURELIS**. The experience should feel like entering and inhabiting a private musical environment rather than using a streaming dashboard or conventional library browser.

The prototype will cover these connected moments:

1. Cinematic launch from darkness into a restrained AURELIS wordmark reveal.
2. Arrival in the persistent **Universe**: a navigable spatial map of the fictional local library.
3. Selection and focus of a musical object (artist/album/track) within the Universe.
4. Immersive Now Playing for the selected track.
5. Return from Now Playing to the same Universe context.

Out of scope: filesystem ingestion, real audio playback, authentication, network requests, catalog search, queue management, full settings, mobile-first layouts, and separate route/page infrastructure.

## Implementation surface

- Replace the empty `src/App.tsx` with the complete prototype, extracting only small local presentational components if the file becomes difficult to navigate.
- Extend `src/index.css` with global foundations, custom properties, keyframes, spatial-field utilities, album-art treatments, and reduced-motion overrides. Keep the existing Tailwind v4 import first.
- Do not add packages: use React 19, native CSS, inline SVG, and browser `localStorage`, which are already sufficient for this interactive visual prototype.
- Keep the prototype as a single React application state machine rather than adding React Router:
  - `intro` → `universe`
  - `universe` ↔ `nowPlaying`
  - `focus` as an overlay/detail state retained while in the Universe

## Visual system

Establish a bespoke AURELIS visual language because the starter repository has no design-system package, components, or tokens:

- **Foundation:** near-black, desaturated observatory surfaces; layered radial gradients and extremely subtle grain/noise rather than illustrative space imagery.
- **Color:** no permanent brand accent. Each selected album contributes a low-saturation environmental tint through CSS custom properties (e.g. shadow, glow, edge), while controls remain neutral and legible.
- **Typography:** refined high-contrast display treatment for the wordmark and key title moments paired with a precise, compact sans-serif UI voice; use the browser/system serif and sans stacks instead of adding an external font dependency.
- **Geometry:** soft circular nodes, hairline orbital/connections, translucent focus panels, shallow blur, quiet borders, and generous negative space. Avoid dashboard cards, neon, dense data tables, and stock/space photography.
- **Art:** represent fictional album covers as authored CSS/SVG-like geometric compositions so they are self-contained and can generate corresponding environmental palettes.

## Data and musical-gravity model

Define a typed in-memory fictional library in `App.tsx` (or a local data module if the component is split):

- 5–6 fictional artists, 7–9 albums, and approximately 12 tracks.
- Each album/track includes ids, title, artist, album, duration, genre tags, year, cover treatment/palette, and audio/profile attributes (energy, warmth, density, motion).
- Each universe entity includes a stable base coordinate and a normalized `gravity` score derived from a readable combination of the fictional attributes:
  - library relationship (artist/album family),
  - audio similarity,
  - recent listening or affinity,
  - and selected/current-track proximity.
- Render the map from this data: strong relationships appear closer and brighter; weak relationships sit farther away and dimmer; selected/current nodes gain a quiet halo and connected edges.

The visualization should remain intentionally calm and intelligible. It needs only a handful of visible relationships, labels at appropriate zoom/focus levels, and an optional legend/copy that names the current “gravity” lens without exposing fake analytics.

## State, interactions, and persistence

Create a typed app state that holds:

- current screen (`intro`, `universe`, `nowPlaying`);
- selected/focused universe entity;
- current track id;
- whether simulated playback is active;
- elapsed playback seconds;
- a bounded universe viewpoint/pan offset;
- a per-track listening/affinity record sufficient to affect prominence;
- whether the intro has already been seen.

Persist this state in a versioned `localStorage` record. On boot:

- restore valid saved state, bypassing the full intro for returning users;
- use a first-run default for new or invalid state;
- provide a discreet in-app “replay introduction” control and “reset demo state” control in a small contextual menu/overlay;
- reset clears only the AURELIS namespaced storage key and restores the default prototype state.

Implement interactions:

- **Intro:** click/keyboard activation of an “Enter your universe” control; allow the timed reveal to complete before presenting it.
- **Universe:** click a node to select it; reveal a compact focus panel with metadata and primary “Play” action; activate a track/albums’ representative track through mouse and keyboard; pan the field via pointer drag (with bounded offset) and keyboard-friendly controls/semantics for all actionable entities.
- **Playback:** Play/pause toggles a `setInterval`/effect-based elapsed timer; the progress bar, elapsed timestamp, and node illumination update without actual audio. Automatically advance to the next demo track on completion, looping through the library.
- **Now Playing:** open from the persistent bottom transport or focus panel; show large album art, title, artist/album context, playback controls, scrubber behavior, and a related-gravity visualization. “Return to Universe” restores the existing selected node, pan, and playback state rather than resetting the environment.
- **Persistent transport:** visible in Universe and Now Playing, showing cover thumbnail, track identity, progress, play/pause, and a clear Now Playing affordance.

Use semantic native controls with explicit labels, visible keyboard focus, `aria-pressed` / `aria-current` where applicable, and non-color indicators for selection/playback.

## Motion and reduced motion

Motion is a core part of the first-run narrative but must never block use:

- Sequence the intro as darkness → wordmark emergence → fine lines/atmospheric light → Universe reveal.
- Use slow, irregular-feeling CSS transforms/opacity for field drift, node breathing, and panel transitions; do not use perpetual fast rotations, flashes, or parallax wallpaper.
- For `prefers-reduced-motion: reduce`, remove or greatly shorten nonessential animation, immediately reveal actionable content, stop node drift/pulses, and use simple opacity changes for navigation.
- Avoid JavaScript animation libraries; derive dynamic visual parameters from React state and use CSS transitions/keyframes for the rest.

## Responsive behavior

Optimize the composition for desktop/laptop preview dimensions (the product is a desktop application).

- Preserve the visual field as the primary surface at common landscape widths.
- At narrower widths, collapse optional metadata, reposition the focus panel above the transport, keep targets at usable sizes, and avoid horizontal clipping.
- Keep Now Playing readable as a centered immersive composition rather than converting it into a dashboard grid.

## Implementation order

1. Create the typed fictional library, helpers for time formatting/gravity calculation, local-storage serialization/validation, and app state/effects.
2. Build the global visual foundation and all responsive/reduced-motion CSS in `src/index.css`.
3. Implement the intro and its first-run/replay behavior.
4. Implement the Universe field: node placement, relationship SVG layer, selection/focus panel, pan behavior, and contextual reset/replay affordances.
5. Add persistent simulated transport and playback timing/progression.
6. Implement the Now Playing composition and restore-to-Universe behavior.
7. Refine keyboard access, focus states, aria labels, empty/error-safe storage handling, and visual behavior at narrower desktop sizes.

## Verification

- Run `pnpm build` after implementation to validate TypeScript, JSX, Tailwind processing, and the production bundle.
- Use the existing Figma Make preview (do not start another dev server) to manually verify:
  - first launch plays the cinematic entry and Enter control works;
  - returning launch restores saved context;
  - selecting nodes changes focus, environmental tint, and available track actions;
  - play/pause updates time and progress, and track advance works;
  - entering and exiting Now Playing retains Universe context;
  - reset and replay-intro controls behave independently as specified;
  - keyboard controls are focusable and labeled;
  - reduced-motion mode avoids decorative animation and immediately exposes content.
