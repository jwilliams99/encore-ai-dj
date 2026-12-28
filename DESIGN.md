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
- **Type:** headings `clamp(3.4rem, 8vw, 7.8rem)`, weight 800, line height 1.04. The 3.4rem minimum is why the headline is clipped at 320 px.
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

- **Improve, don't replace.** Keep the example room, the three DJs and their songs, the night story and the invite maker.
- **Brand first:** follow brand guide v1.1; keep the cream-to-purple evening shift.
- **Opening:** keep the photo of friends at every size, phones included, with the live example room shown with it.
- **Headline:** keep "Every room has a soundtrack. Make yours together." and the changing word; fit it in two lines at every width from 320 px, with no clipping.
- **Eight sections:** the current five plus three that are true today:
  - How joining works (open the invite, sign in with Spotify, chat and request);
  - Make your own DJ;
  - Your listening stays yours (privacy).
- **The DJs:** one DJ shown large at a time, with a switcher for the others. No labels above headings.
- **Motion:** keep the beat glow, DJ re-theming, the pinned story and the invite confetti. Remove magnetic buttons and tilting cards.
- **Accessibility and size:** phones first down to 320 px; WCAG 2.2 AA; tap targets at least 44 px; the page works at 200% text size without horizontal scrolling.

### Build notes

- `design-taste-frontend` keeps working files in `.taste-skill/`, which is not committed.
