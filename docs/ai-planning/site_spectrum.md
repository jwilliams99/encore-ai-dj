# Site spectrum

Created: 2026-12-30 11:06 Australia/Sydney\
Completed: Not completed\
Approved by: Jason Williams\
Approved date: 2026-12-30 11:05 Australia/Sydney (approval received in the task handover)\
Mirrors: None

The owner requested an immediate fix so each DJ’s seven bars show the Fourier frequencies of the voice and music being heard. Local Docker preview and Firefox display are authorised. No merge or public deployment.

## Pre-implementation gates

### Prior art and reuse

Checked site, UI, API, shared code and browser tests. No existing FFT mapper. Extend the master mix in `site/src/js/sound.js` with a passive Web Audio analyser and a site-local helper for sample-rate-aware bands. Reuse the playback controls in `site.js`, the seven existing bars and the site browser checks. Keep the existing audio assets, gains, cues, design and reduced motion behaviour.

### Threat model

Protect the static page and local audio. Only same-origin showcase MP3s enter the existing audio graph. Read levels in memory after master gain. No microphone, storage, telemetry, new dependencies, permissions or external requests. Keep the existing content security policy and loopback-only preview. App playback, authentication and production infrastructure are outside scope.

## Phase 1 — DJ spectrum

🟡 In Progress

### MU1 — Follow the live mix

One branch `plan/site-spectrum/phase-1-MU1-live-bands` and [PR #373](https://github.com/jwilliams99/encore-ai-dj/pull/373) to main. Acceptance requires distinct low-to-high bands following speech, songs, fades and overlaps for each DJ. Silence and stop must settle the bars, with no stale display or movement under reduced motion.

- Step: P1.1
  Status: 🔎 Under Review
  Implementation action: Replace the decorative CSS loop with frequency measurements from the combined output.
  Verification action: Start with failing tests. Check known tones across sample rates, actual DJ playback in Chromium and Firefox, switching, stopping and reduced motion. Run npm run check, npm run test:e2e and verify the local Docker preview.
  Evidence: At 2075588 the stale start replayed the intro twice and the spectrum callback received no frame. Chrome also showed seven equal heights during speech. With the fix, the sound tests passed (18), as did all 714 repository tests and both builds. Chrome and Firefox exercised all three voices and songs, the Vex overlap, seven calibration tones, master silence, stop and reduced motion. The Firefox stop check uses rendered pixels to avoid fractional rounding differences. The local Docker preview matched the tested build at 0504c3e. At 44.1, 48 and 96 kHz, Chrome mapped all seven tones correctly and tracked four decreasing gain levels to zero.

## Deviations

None recorded.
