# Encore design system

The agreed visual system. Product facts live in `PRODUCT.md`. Open decisions are marked **Open**.

## Precedence

When guidance conflicts, follow this order: the owner's explicit instruction, the agreed brief (`PRODUCT.md` and this file), then the defaults of whichever design skill leads.

- **Marketing site:** `design-taste-frontend` leads (agreed 28 December 2026).
- **App:** `impeccable` leads. **Open:** the app's system is not yet recorded here; the owner's chosen direction is the I2 concept (aubergine base, lavender chat, album-tinted now playing).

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

### Current design (recorded 28 December 2026, at `main` 2c86b83, before the redesign)

- **Page colours:** cream page `#FCEBD5`, paper panels `#FFF8EE`, ink `#1C1029`, muted text `#74677B` (4.53:1 on cream, just above AA), violet focus rings `#6A4BD6`, amber buttons `#FFB547` (hover `#FFC977`).
- **Evening shift:** the page opens light (cream) and darkens to purple through the DJ and night-story sections.
- **DJ themes:** choosing a DJ re-tints the page. Rusty Cole `#FF6B35` `#F7C548` `#3D5A80`; Gigi Bloom `#FF5FA2` `#FFD166` `#7B5CFF`; Vex Mercer `#E63946` `#A8B2C1` `#2B2D42`.
- **Type:** the hero headline is `clamp(4.8rem, 7.7vw, 8.2rem)` (line height 0.94), and `clamp(3.45rem, 14vw, 5.5rem)` at 700 px and below. That minimum is why it is clipped at 320 px. Other headings use the base `clamp(3.4rem, 8vw, 7.8rem)`.
- **Buttons:** pill shape (`border-radius: 100px`), amber main button and a cream ghost button.
- **Layout:** header with logo, links and "Make your invite"; then five sections: opening (photo and example room), "A more social way" tiles, "Pick a DJ" (three cards), "A night in Encore" (pinned story) and "Make your invite".
- **Breakpoints:** 700 px, 900 px and 1100 px.
- **Motion:** beat-linked glow, DJ re-theming, typed changing headline word, pinned story, floating reactions, magnetic buttons, tilting cards, confetti. Reduced motion keeps everything still.
- **Problems found** (look tool, 1440 to 320 px):
  - headline clipped at 320 px and three lines at every size;
  - 32 px browser text makes the navigation 170 px too wide;
  - small text (11 of 16 groups under 14 px) and 13 scattered text groups in the opening;
  - labels above headings;
  - room controls need tap-size checks.

### Agreed direction (owner, 28 December 2026)

The owner first agreed an improvement, then chose a full redesign the same day. This direction replaces the improvement.

- **Full redesign of the site; the brand stays.** Brand guide v1.1 (logo, colours, Fraunces and Figtree) is kept, because the app shares it.
- **Carry over:** the three showcase DJs with their recorded intros and songs, and people: friends listening together are part of the page, including on phones.
- **Everything else is open:** the example room, night story, invite maker, headline and section list stay only if the new concept needs them.
- **Hero:** sophisticated, led by people.
- **Choosing the look:** three clearly different directions, built as rough opening screens for phone and desktop on a local preview; the owner picks one or mixes them. Reference sites come from the web and are named, because Mobbin is unavailable.
- **No labels above headings,** and no decoration-only motion (magnetic buttons, tilting cards).
- **Accessibility and size:** phones first down to 320 px; WCAG 2.2 AA; tap targets at least 44 px; the page works at 200% text size without horizontal scrolling; nothing pinned or scrolling is ever cut off. A browser test checks the layout rules (`tests/e2e/site-layout.mjs`, arriving with the redesign).

### Build notes

- `design-taste-frontend` keeps working files in `.taste-skill/`, which is not committed.
