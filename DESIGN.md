# Encore design system

The agreed visual system. Product facts live in `PRODUCT.md`. Open decisions are marked **Open**.

## Precedence

When guidance conflicts, follow this order: the owner's explicit instruction, the agreed brief (`PRODUCT.md` and this file), then the defaults of whichever design skill leads.

- **Marketing site:** `design-taste-frontend` leads (agreed 28 December 2026).
- **App:** `impeccable` leads. **Open:** the app's system is not yet recorded here; the owner's chosen direction is the I2 concept (aubergine base, lavender chat, album-tinted now playing).

## App invitations

Keep the room link on the existing welcome screen. Guests see the display name field, a short explanation of who sees the name and how chat is used, then **Join as guest** in amber. **Continue with Spotify** sits beneath it. Keep errors near the field and preserve the name on retry.

Use the existing lavender room chat for named guests. Show their guest label, the DJ, current song and expandable **Coming up** alongside chat on desktop and above it on phones. Keep **Leave party** visible. Reuse the DJ mention and song buttons. Show confirmation after a request reaches the queue. Leave out account navigation and playback controls.

## Brand (shared by the app and the site)

The brand guide is the source for colour values, type and logo use: [`brand/README.md`](brand/README.md) (v1.1). In short:

- **Purple is the foundation:** aubergine, then plum, then grape surfaces. No pure black or white in the interface.
- **Amber is for doing:** one main action per view, plus the live indicator.
- **Type:** Fraunces (weight 800) for headings, with soft-violet italics for emphasis; Figtree for everything else.
- **Logo:** only the approved colour pairs; never re-set the wordmark in a typeface.
- **Contrast:** body text meets WCAG AA (4.5:1).

### Skill defaults set aside by the brand

`design-taste-frontend` avoids purple and serif headings by default. The brand uses both, and the brand wins (owner, 28 December 2026).

## Marketing site

### Current design: Golden hour (owner approved 29 December 2026)

The owner chose this direction from three drafts and refined it on a local preview. It is built in `site/src`; `site/README.md` describes how each part behaves.

- **Mood:** Sydney at golden hour and after dark. Every photo is AI-generated, shows people using Encore together, and has a Sydney landmark (usually the Harbour Bridge) behind them where possible.
- **Colours:** brand guide v1.1. Light sections are cream `#FCEBD5` with paper cards `#FFF6EA`, ink `#1C1029` and muted text `#5B4A6B`. Dark sections are aubergine `#1C1029` with plum surfaces and lilac `#BBA9D6` text. The chat is lavender `#44345F` with violet `#6A4BD6` DJ messages. Amber `#FFB547` is the one main button. The DJ section takes the chosen DJ's colours: Rusty Cole `#FF6B35` `#F7C548` `#3D5A80`; Gigi Bloom `#FF5FA2` `#FFD166` `#7B5CFF`; Vex Mercer `#E63946` `#A8B2C1` `#2B2D42`.
- **Type:** Fraunces 800 for headings and Figtree for text, self-hosted (no third-party requests). The headline is `clamp(3rem, 5.6vw, 5.5rem)` on desktop, always two lines, and `clamp(2.1rem, 12.2vw, 3.6rem)` on phones. Changing words in the opening sentence are cream italic.
- **Opening:** a full-width photo that crossfades every 5 seconds through six scenes (friends, three couples, dancing, mates), each changing the end of the sentence. The words sit in a translucent aubergine box (`#1C1029B8`, blurred) that hugs the headline with even padding and keeps its height whichever line shows. On phones the photo sits above a solid plum box. A DJ card below moves to the next DJ every 3 seconds.
- **Sections, alternating light and dark:**
  1. how friends join (photo, example room);
  2. the DJs (list, portrait card, Hear and Play the song);
  3. requests go first (photo banner, example queue);
  4. a DJ that talks (photo, example chat);
  5. make a DJ (photo, example DJ);
  6. privacy (photo banner);
  7. a quiet night for two (photo with messages floating over it);
  8. closing photo.

  Banners never sit directly next to each other.

- **Cards and buttons:** rounded cards (1.25 to 1.75 rem) that overlap their photo; pill buttons; one round replay button (2.75 rem, circle arrow) at the bottom right of both chats.
- **Album covers:** every track shown has a generated square cover, the same one wherever the track appears.
- **Motion:** photo crossfade 900 ms, sentence fade 300 ms, DJ card swap 350 ms, messages 1.5 s apart. No decoration-only motion. Reduced motion keeps everything still and shows both chats in full.
- **Header:** the logo, accent flags and menu stay at the top of the screen while the page scrolls underneath (owner, 29 December 2026). On the home page the bar is translucent aubergine with a blur, so the cream text reads over the photo and every band; on other pages it is cream with a faint bottom line. Links within the page stop below it (`--header-height`).
- **Accent flags:** three small flags (28 × 18 px in 44 px buttons) in the home page header, before the links: Australia, United Kingdom, United States. The chosen one is fully opaque with an amber ring; the others are dimmed.
- **Breakpoint:** one, at 860 px.
- **Supporting pages:** same header, footer, fonts and colours on cream, in a single readable column.

### Before the redesign (28 December 2026, at `main` 2c86b83)

The previous page opened with a photo and an example room, then feature tiles, three DJ cards, a pinned night story and an invite maker, with a beat-linked glow, a typed headline word, magnetic buttons, tilting cards and confetti. Checking it from 1440 px to 320 px found:

- the headline clipped at 320 px;
- the navigation 170 px too wide at 32 px text;
- most text under 14 px;
- labels above headings.

The owner approved removing those features on 29 December 2026.

### Agreed direction (owner, 28 December 2026)

The owner first agreed an improvement, then chose a full redesign the same day. This direction replaces the improvement.

- **Full redesign of the site; the brand stays.** Brand guide v1.1 (logo, colours, Fraunces and Figtree) is kept, because the app shares it.
- **Carry over:** the three showcase DJs with their recorded intros and songs, and people: friends listening together are part of the page, including on phones.
- **Everything else is open:** the example room, night story, invite maker, headline and section list stay only if the new concept needs them.
- **Hero:** sophisticated, led by people.
- **Choosing the look:** three clearly different directions, built as rough opening screens for phone and desktop on a local preview; the owner picks one or mixes them. Reference sites come from the web and are named, because Mobbin is unavailable.
- **No labels above headings,** and no decoration-only motion (magnetic buttons, tilting cards).
- **Accessibility and size:** phones first down to 320 px; WCAG 2.2 AA; tap targets at least 44 px; the page works at 200% text size without horizontal scrolling; nothing pinned or scrolling is ever cut off. A browser test checks the layout rules (`tests/e2e/site-layout.mjs`).

### Build notes

- `design-taste-frontend` keeps working files in `.taste-skill/`, which is not committed.
