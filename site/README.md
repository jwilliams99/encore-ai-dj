# Encore marketing site

`site/` is the independent static website for `hitsbyencore.com` and `www.hitsbyencore.com`. The apex domain is canonical on every page. The home page follows the owner's "Golden hour" design (29 December 2026, recorded in `DESIGN.md`), and the supporting pages share its header, footer, fonts and colours.

From the repository root, run `npm ci` and `npm run build:site`. The build writes `site/dist`, ready for Cloudflare Pages with:

- Root directory: repository root
- Build command: `npm run build:site`
- Build output directory: `site/dist`

The build copies the approved horizontal logos and favicon from `brand/`, the Fraunces and Figtree fonts (with their SIL Open Font Licences) from the pinned Fontsource packages, and the photos, DJ portraits and album covers in `site/src/assets/`. Edit the layout and page sources in `site/src/`; do not hand-edit `site/dist`. The site uses no runtime API or secrets. DNS and Pages project configuration are outside this scaffold.

The Terms, Privacy and Contact pages contain conspicuously fictional sample operator and contact details. They are temporary draft copy, accepted for this site stage; replace them before relying on these pages as final legal or contact information. Cloudflare Web Analytics is planned but no beacon is included in this build.

The marketing page must not link to `app.hitsbyencore.com`.

## Interactions

`site/src/js/` holds plain ES modules, served as they are with no bundler or third-party code. The content security policy allows only the site's own scripts, styles, images, fonts and audio (`'self'`), so pages carry no inline scripts, event handlers or style attributes.

- **Opening** (`scenes.js`, `djs.js`): the photo changes every 5 seconds through six scenes, and the end of the sentence under the headline changes with it ("…while you're _dancing with friends_"). The three couples (a man and a woman, two men, two women) never follow each other. Below it, a card moves to the next DJ every 3 seconds while it is on screen. The card pauses under the pointer or keyboard focus and while anything plays, and stops once a visitor picks a DJ.
- **DJs** (`djs.js`, `sound.js`): one DJ per genre: Rusty Cole (rock), Gigi Bloom (pop) and Vex Mercer (metalcore), each with an illustrated portrait, their own voice and an original song. "Hear" plays the DJ's intro and then their song; "Play the song" plays the song alone. A playing button reads "Stop playing". Choosing a DJ updates their name, quote, song and cover wherever the page shows them. These are the site's showcase DJs, separate from the app's presets.
- **A DJ that talks** (`chat.js`, `conversations.js`): the example chat plays out once it scrolls into view, voiced by the chosen DJ. Suggested songs can be added with their + button, and the DJ answers.
- **A quiet night for two** (`chat.js`, `conversations.js`): Ella, Kai and Velvet's nine messages appear over the photo 1.5 seconds apart, then fade away 5 seconds after the last.
- Both chats replay from the same round button at their bottom-right corner.
- **Pick a DJ** (`picker.js`): tapping a DJ's name shows them and plays their intro, then their song, as their "Hear" button does. Tapping the name of the DJ you are hearing stops them.
- **Accent flags** (`accents.js`): three flags at the top of the home page (Australia, United Kingdom, United States) choose the accent every DJ speaks in. Australian is the default. Changing accent stops whatever is playing. The choice isn't remembered between visits, and the flags are hidden without JavaScript and on the other pages. The flag also sets the language of the words: the DJs' quotes, intros and chat lines are written per accent (UK grammar for Australian and British, American for US), and the page's own text switches to American spelling under the US flag (`spelling.js`, text marked `data-localise` or `data-localise-alt`). Without JavaScript the page reads in Australian English.

Every song, band and person on the page is invented; no catalogue or Spotify data is used. Each track has one cover, used wherever it appears (`TRACKS` in `conversations.js`). The photos and portraits are AI-generated for this page.

Reduced motion keeps everything still: the photo and DJ card stay put, and both chats show in full. Without JavaScript the page shows the first scene, the first DJ, the example room and queue, the start of the example chat and the whole quiet-night conversation.

### DJ intros and songs

The seven bars on the portrait measure the combined voice and music after all volume adjustments. Each shows the peak FFT level in one frequency band. From left to right, the boundaries are 20, 100, 250, 500, 1,000, 2,000, 5,000 and 20,000 Hz, limited by the browser’s sample rate. The display stays still with reduced motion.

Each DJ has a spoken intro and an original song of just over 3 minutes, generated with ElevenLabs (leading silence trimmed) and kept as static files in `site/src/audio/` (`intros/` and `songs/`), listed in `site/src/js/audio-manifest.js`. A song plays once, then the buttons reset. Choosing another DJ stops whatever is playing. Without the files nothing plays: there is no synthesised fallback (owner, 29 December 2026). Vex's song, "Shatterline", is a supplied track (3 minutes 49 seconds) rather than one made by the generator, so regenerating songs with `--force` would replace it. Every song plays at the same loudness (-14 LUFS, before the master volume), and each DJ's loudest moment in their intro sits 4.5 LU above their song, so a DJ whose delivery swings from low lines to a shout isn't boosted until the shout drowns out the music. `npm run measure:loudness --workspace @encore/site` measures each file with ffmpeg (EBU R128: an intro's momentary maximum, a song's integrated loudness) and writes `src/js/loudness.js`, and the page sets each file's gain from it. Re-run it after adding or replacing audio; a test fails if a file has no measurement. The files themselves are not re-encoded.

- The shipped files were made with Eleven v4 (intros) and Eleven Music v2.5 (songs, lyrics written by the model). The owner wrote the song prompts; they, the voices and the intro delivery tags are recorded in `scripts/audio-plan.mjs`. Rusty's and Gigi's lyrics were transcribed and checked before publishing, and their songs are re-encoded to 128 kbps with metadata stripped (about 3 MB each). Vex's song is shipped as supplied: 192 kbps, about 5.5 MB, with ElevenLabs' content credentials (C2PA) kept. Vex's intro was regenerated on 29 December 2026 to name "Shatterline" (the song was first called "Still Here"), keeping the shouted "Let's go!". Each intro exists in three accents (`intros/au/`, `intros/uk/`, `intros/us/`), chosen with the flags at the top of the home page. The American takes are the originals. The Australian (Charlie, Anna, Russo) and British (Craig from Sheffield for Rusty, Blondie, a London radio host, for Gigi, and Scouse Lad from Liverpool for Vex) takes were added on 29 December 2026; the British ones use delivery tags written to the owner's briefs. Each accent has its own words, in its local language (`src/js/djs.js`): seven intros were remade with those words the same day (Rusty's Australian one again, to the owner's servo line, Vex's British one, to tell you to put your pint down, Gigi's American one, to stop everything for her favorite song, and the American Rusty and Vex, to the owner's Seattle and New York lines; Vex's American voice is now Leonard, a New York accent). Vex's American intro ends on an explicit shout, at the owner's direction. All are trimmed of leading silence and re-encoded to 128 kbps without metadata. Vex's shout ends at a different moment in each take, so his cue is set per accent. Vex's song starts under that shout, so its blast beats land 0.3 s after it (`src/js/cues.js`); re-measure the cue if either file changes. "Shatterline" also plays 21% louder (10%, then another 10%) than the loudness match gives (`src/js/trims.js`), so Vex's shout sits about 2.8 LU above it rather than 4.5.
- Preview the generator with `npm run generate:audio --workspace @encore/site -- --dry-run`. This needs no key and leaves the files and manifest unchanged.
- To generate audio, set `ELEVENLABS_API_KEY` in your environment or the root `.env`, then run `npm run generate:audio --workspace @encore/site`. The generator reads the key without writing it to disk or logging it.
- Pass options after `--`. Use `--only intros` or `--only songs` to select one group. Existing files are kept unless you add `--force`. **Forcing song generation replaces the supplied recording of “Shatterline”.**
- Override a voice with `ENCORE_VOICE_<ACCENT>_<DJ>` (for example, `ENCORE_VOICE_UK_VEX`). Use `ELEVENLABS_TTS_MODEL` for speech and `ELEVENLABS_MUSIC_MODEL` for songs.
- The ElevenLabs plan used (Creator) allows commercial use of the generated speech and music.

## Publishing

The `Publish marketing site` GitHub Actions workflow builds and publishes the site after an eligible change merges to `main`. It can also be run manually against `main`. PR #301 builds a separate Pages preview before merge. The workflow uses scoped Cloudflare Pages API tokens and never reads the Encore app's runtime secrets.

For a pull request preview, configure a separate GitHub `marketing-pages-preview` environment with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets, plus an `ENCORE_PAGES_PROJECT` variable naming the same Direct Upload project. Give this environment its own Pages Edit token and a required reviewer. The pull request build job has no Cloudflare secrets; the approved publish job downloads only its checked static output. The preview uses a non-production `pr-<number>` branch and is available at `https://pr-<number>.<project>.pages.dev/`. Approving this environment deployment allows a preview without approving or merging the pull request. No custom-domain DNS changes are needed for a preview.

The build gives every script, stylesheet, image and audio file a content-hashed name (`site.<hash>.js`) and rewrites every reference to it (`site/scripts/fingerprint.mjs`). Those files are cached for a year (`immutable` in `_headers`), while pages are always fetched fresh, so a page only ever loads files from its own build. A changed file gets a new name, and so does every script that imports it. The publish check blocks a build with an unhashed asset or a reference to a file that isn't there.

Production publishes in two steps (`site/scripts/release.mjs`), because #365 went live with its pages a moment before its files: the old site answered the new file names with its home page, the edge kept that for a year, and the live page lost its styles and script. Now:

1. **Step one** publishes the live pages (built from the previous revision) with the new files beside them. Nothing asks for the new files yet.
2. The workflow **waits** until hitsbyencore.com serves every new file with the right content type. Its probe adds a query string, so it never touches the real cache key, and each attempt uses a fresh one, since the edge caches probe answers too.
3. **Step two** publishes the new pages, keeping the previous files for pages already open.
4. The workflow **checks every file** as visitors fetch it, and fails if any is missing or of the wrong type.

A missing path gets the not-found page (`404.html`) with a 404 status, never the home page. If the final check ever fails, purge the listed URLs from the Cloudflare cache for hitsbyencore.com (Caching → Configuration → Custom Purge).

One-time setup:

1. Create a Cloudflare Pages project for **Direct Upload** with production branch `main`. Leave its Git build integration disabled so GitHub Actions is the sole publisher. This project is also used for non-production previews.
2. In the GitHub `marketing-pages` environment, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets and an `ENCORE_PAGES_PROJECT` variable containing the exact Pages project name. The token needs **Account → Cloudflare Pages → Edit** for the relevant Cloudflare account.
3. Run `npm run check:publish --workspace @encore/site` after the build to verify all expected pages exist, use the apex canonical URL, contain no application link, and refer only to hashed files that are in the build. The workflow runs this check automatically. The draft legal pages do not block publication.
4. Attach both `hitsbyencore.com` and `www.hitsbyencore.com` as custom domains on the same Pages project. Reconcile any existing apex DNS record that points to the legacy tunnel before cutover, and ensure `www` points to Pages too. Keep `app.hitsbyencore.com` and its tunnel route separate. The site advertises the apex as canonical, while both hostnames can serve it.

The workflow does not create or change DNS records. See [Cloudflare's Direct Upload CI guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) and [custom-domain guide](https://developers.cloudflare.com/pages/configuration/custom-domains/) for the account setup.
