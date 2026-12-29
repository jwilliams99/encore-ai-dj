# Encore marketing site

`site/` is the independent static website for `hitsbyencore.com` and `www.hitsbyencore.com`. The apex domain is canonical on every page. The site follows the approved people-led homepage concept, with a shared footer and supporting pages.

From the repository root, run `npm ci` and `npm run build:site`. The build writes `site/dist`, ready for Cloudflare Pages with:

- Root directory: repository root
- Build command: `npm run build:site`
- Build output directory: `site/dist`

The build copies the approved horizontal logos and favicon from `brand/`, together with the generated hero photograph. Edit the layout and page sources in `site/src/`; do not hand-edit `site/dist`. The site uses no runtime API or secrets. DNS and Pages project configuration are outside this scaffold.

The Terms, Privacy and Contact pages contain conspicuously fictional sample operator and contact details. They are temporary draft copy, accepted for this site stage; replace them before relying on these pages as final legal or contact information. Cloudflare Web Analytics is planned but no beacon is included in this build.

The marketing page must not link to `app.hitsbyencore.com`.

## Interactions

`site/src/js/` holds plain ES modules, served as they are with no bundler or third-party code. The content security policy allows only the site's own scripts (`script-src 'self'`), so pages carry no inline scripts, event handlers or style attributes; scripts set styles only through CSS custom properties.

- **Example room** (`party.js`, drawn by `party-view.js`): a made-up Encore room in the hero where guests join, request, vote and chat, and the DJ introduces each song. Visitors can add a song, vote, react or pause it. The songs and artists are invented; no catalogue or Spotify data is used.
- **Glow and beat** (`glow.js`, `sound.js`): colour blobs behind the hero follow the chosen DJ. "Turn it up" plays a short loop synthesised with the Web Audio API, and the page pulses with it through the `--beat` property. Sound only ever starts from a tap.
- **Meet the DJs** (`djs.js`): one DJ per genre: Rusty Cole (rock), Gigi Bloom (pop) and Vex Mercer (metalcore). Each has their own voice and an original song. Choosing one re-themes the page, switches the music and has the DJ speak in the example room. These are the site's showcase DJs, separate from the app's presets.
- **Touches** (`motion.js`): floating reactions, magnetic buttons, tilting cards and scroll reveals.
- **Headline scenes** (`scenes.js`): "Every _room_ / _kitchen_ / _road trip_… has a soundtrack", typed out in turn, tinting the glow until a visitor picks a DJ. Screen readers get the one steady sentence.
- **A night in Encore** (`story.js`): on larger screens the story pins while you scroll from 7 pm to 1 am; the sky darkens and a phone shows each step. Phones, reduced motion and no-JavaScript visitors get the same steps as a list.
- **Bento tiles**: each feature has a small CSS-only demo (queue shuffling, chat bubbles, the DJ's waveform, friends joining).
- **Make your invite** (`invite.js`, `confetti.js`): visitors name their night and pick a DJ and a vibe; the card is drawn in the browser to download or share, with a confetti burst. Nothing is sent anywhere, the form never submits, and the invite carries no links.

Without JavaScript the pages show the static room and DJ cards.

### DJ intros and songs

Each DJ has a spoken intro and an original song of just over 3 minutes, generated with ElevenLabs (leading silence trimmed) and kept as static files in `site/src/audio/` (`intros/` and `songs/`), listed in `site/src/js/audio-manifest.js`. "Turn it up" starts a run with the chosen DJ: they announce their song and it plays once, then the next DJ takes over (Rusty, Gigi, Vex, wrapping round), and the music stops after every DJ has played. Picking another DJ while the music is on starts a new run from them; "Hear" picks that DJ and does the same. The playing DJ's "Hear" button turns into a stop button, alongside "Turn it down" and "Stop the music". Without the files, the page falls back to a beat synthesised in the browser and typed lines. Vex's song, "Shatterline", is a supplied track (3 minutes 49 seconds) rather than one made by the generator, so regenerating songs with `--force` would replace it. Every song plays at the same loudness (-14 LUFS, before the master volume), and each DJ's loudest moment in their intro sits 4.5 LU above their song, so a DJ whose delivery swings from low lines to a shout isn't boosted until the shout drowns out the music. `npm run measure:loudness --workspace @encore/site` measures each file with ffmpeg (EBU R128: an intro's momentary maximum, a song's integrated loudness) and writes `src/js/loudness.js`, and the page sets each file's gain from it. Re-run it after adding or replacing audio; a test fails if a file has no measurement. The files themselves are not re-encoded.

- The shipped files were made with Eleven v4 (intros) and Eleven Music v2.5 (songs, lyrics written by the model). The owner wrote the song prompts; they, the voices and the intro delivery tags are recorded in `scripts/audio-plan.mjs`. Rusty's and Gigi's lyrics were transcribed and checked before publishing, and their songs are re-encoded to 128 kbps with metadata stripped (about 3 MB each). Vex's song is shipped as supplied: 192 kbps, about 5.5 MB, with ElevenLabs' content credentials (C2PA) kept. Vex's intro was regenerated on 29 December 2026 to name "Shatterline" (the song was first called "Still Here"), keeping the shouted "Let's go!". Vex's song starts under that shout, so its blast beats land 0.3 s after it (`src/js/cues.js`); re-measure the cue if either file changes. "Shatterline" also plays 21% louder (10%, then another 10%) than the loudness match gives (`src/js/trims.js`), so Vex's shout sits about 2.8 LU above it rather than 4.5.
- To make them again with your own key: `ELEVENLABS_API_KEY=... npm run generate:audio --workspace @encore/site`, or put the key in the root `.env`. Add `--dry-run` to see what it would make, `--only intros` or `--only songs`, and `--force` to replace existing files. Override a voice with `ENCORE_VOICE_RUSTY`, `ENCORE_VOICE_GIGI` or `ENCORE_VOICE_VEX`, and the models with `ELEVENLABS_TTS_MODEL` and `ELEVENLABS_MUSIC_MODEL`. The key is never written to disk or logged.
- The ElevenLabs plan used (Creator) allows commercial use of the generated speech and music. Reduced motion keeps everything still, pointer effects are for mice and trackpads only, and the glow pauses while off screen.

## Publishing

The `Publish marketing site` GitHub Actions workflow builds and publishes the site after an eligible change merges to `main`. It can also be run manually against `main`. PR #301 builds a separate Pages preview before merge. The workflow uses scoped Cloudflare Pages API tokens and never reads the Encore app's runtime secrets.

For a pull request preview, configure a separate GitHub `marketing-pages-preview` environment with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets, plus an `ENCORE_PAGES_PROJECT` variable naming the same Direct Upload project. Give this environment its own Pages Edit token and a required reviewer. The pull request build job has no Cloudflare secrets; the approved publish job downloads only its checked static output. The preview uses a non-production `pr-<number>` branch and is available at `https://pr-<number>.<project>.pages.dev/`. Approving this environment deployment allows a preview without approving or merging the pull request. No custom-domain DNS changes are needed for a preview.

The build gives every script, stylesheet, image and audio file a content-hashed name (`site.<hash>.js`) and rewrites every reference to it (`site/scripts/fingerprint.mjs`). Those files are cached for a year (`immutable` in `_headers`), while pages are always fetched fresh, so a page only ever loads files from its own build. A changed file gets a new name, and so does every script that imports it. The publish check blocks a build with an unhashed asset or a reference to a file that isn't there.

One-time setup:

1. Create a Cloudflare Pages project for **Direct Upload** with production branch `main`. Leave its Git build integration disabled so GitHub Actions is the sole publisher. This project is also used for non-production previews.
2. In the GitHub `marketing-pages` environment, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets and an `ENCORE_PAGES_PROJECT` variable containing the exact Pages project name. The token needs **Account → Cloudflare Pages → Edit** for the relevant Cloudflare account.
3. Run `npm run check:publish --workspace @encore/site` after the build to verify all expected pages exist, use the apex canonical URL, contain no application link, and refer only to hashed files that are in the build. The workflow runs this check automatically. The draft legal pages do not block publication.
4. Attach both `hitsbyencore.com` and `www.hitsbyencore.com` as custom domains on the same Pages project. Reconcile any existing apex DNS record that points to the legacy tunnel before cutover, and ensure `www` points to Pages too. Keep `app.hitsbyencore.com` and its tunnel route separate. The site advertises the apex as canonical, while both hostnames can serve it.

The workflow does not create or change DNS records. See [Cloudflare's Direct Upload CI guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) and [custom-domain guide](https://developers.cloudflare.com/pages/configuration/custom-domains/) for the account setup.
