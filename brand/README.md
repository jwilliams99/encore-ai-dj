# Encore | Brand assets

**v1.1 — colour palette, typography and colour logo variants added to the approved v1.0 monochrome design**

The approved reference is preserved byte-for-byte at `reference/approved-logo.png`. The master artwork contains outlined vector paths, including the original wordmark, so no font install is required. No symbol geometry was redesigned. The traced silhouette is a close conversion, not a mathematically identical reconstruction: at the source resolution the thresholded black-pixel intersection-over-union is 99.61%. See `reference/vector-proof.svg` for the source-size proof.

## Contents

- **master/** – outlined symbol, wordmark, stacked (approved lockup), horizontal (new arrangement), and stacked alias `encore-logo.svg`.
- **variants/** – black/white transparent SVG and PNG; white-on-black and black-on-white icons and stacked locks; **colour/** holds the v1.1 colour lockups and single-colour symbols.
- **web/** – favicon (SVG, dark SVG and legacy multi-size ICO), Apple touch icon, PWA icons and maskable icon, manifest icon snippet.
- **android/res/** – adaptive launcher and themed icon layers, API 26/33 adaptive-icon definitions, traditional and round launcher icons at five densities, splash vector and night variant, tintable status vector and colour resources.
- **android/notification-png/** – optional notification bitmap densities for older integration paths.
- **android/play-store/** – app icon and feature artwork.
- **android/previews/** – previews only; not Android resources.
- **marketing/** – open graph artwork.
- **guidelines/** – v1.0 usage guide (PDF). Its logo geometry, clear space and minimum sizes still apply; for colour and typography, the v1.1 sections below take precedence.
- **scripts/** – reproducible generation from vector masters plus validation.

Version 1.0 approved a monochrome system (#000000, #FFFFFF) with no accent palette or typeface. Version 1.1 (owner-approved direction, 26 December 2026) adds the warm colour palette and typography below, which the Encore app now uses. Monochrome logos remain valid wherever colour is unavailable or inappropriate. The original wordmark is traced into outlines; it is not a font identification. The tagline “Your music. Your DJ.” and the horizontal lockup are in use in the app.

## Colour (v1.1)

Encore should feel like listening at a friend's place late at night: a deep purple room, warm light, and one bright colour for the thing to press.

| Role | Name | Hex | Use |
| --- | --- | --- | --- |
| Background | Aubergine | `#1C1029` | App background; text on amber or cream |
| Surface | Plum | `#2B1A3D` | Cards, panels, inputs |
| Surface, raised | Grape | `#3F2A57` | Hover rows, secondary buttons, menus on dark |
| Conversation | Lavender | `#44345F` | The room chat panel and other social areas |
| Text | Cream | `#FCEBD5` | Body text and headings on dark |
| Text, secondary | Lilac grey | `#BBA9D6` | Supporting text on dark |
| Brand accent | Violet | `#6A4BD6` | Default now-playing card, badges, selected genres |
| Brand accent, light | Soft violet | `#9B7BFF` | Emphasis in headings, avatars, focus on inputs |
| Primary action | Amber | `#FFB547` | One main action per view: Play, Invite friends, Send, Save, focus rings |
| Warm accents | Terracotta `#D9673F`, Rose `#E8A598`, Mint `#9FE3C1` | | Album art placeholders and avatars only |

Rules:

- **Amber is for doing, not decorating.** Keep it to the primary action and the live indicator, so it always means “press this”.
- **Purple is the foundation.** Surfaces step up from aubergine to plum to grape; avoid pure black and pure white in the interface.
- **The now-playing card may take its colour from the album art.** The app darkens the sampled colour until white text on it reaches at least 4.5:1, and falls back to violet. Everything around it stays purple.
- **Contrast:** body text must meet WCAG AA (4.5:1). Cream on aubergine, plum and lavender, and aubergine on amber, all pass.

## Typography (v1.1)

- **Display:** Fraunces (variable, weight 800) for headings and song titles, with italics in soft violet for emphasis, as in “Your music. *Your DJ.*”
- **Interface:** Figtree (variable) for everything else, at 600–800 weight for buttons and labels.
- Both are open-source (SIL OFL) and bundled with the app through Fontsource, so nothing loads from a third-party font service.
- The wordmark itself stays the outlined artwork; never re-set “encore” in either typeface.

## Logo colour (v1.1)

| File (in `variants/colour/`) | Use on |
| --- | --- |
| `encore-horizontal-on-dark`, `encore-stacked-on-dark` | Aubergine or plum: amber symbol, cream wordmark. The app header and welcome screen use this. |
| `encore-horizontal-on-light`, `encore-stacked-on-light` | Cream or white: violet symbol, aubergine wordmark |
| `encore-symbol-amber`, `-violet`, `-lavender`, `-cream` | Single-colour symbol for avatars, badges and small marks |

- Use only these combinations; don't recolour the symbol and wordmark in other pairs, and don't put a two-colour logo on a photo or on the album-tinted card (use the cream symbol there).
- Clear space, minimum sizes and the do-nots from v1.0 still apply, including never joining the play triangle to the stroke.
- App icons, favicons and Android resources remain monochrome until colour versions are reviewed.

## Web integration

Copy the files from `web/` into the project's public/static directory (adjust URLs for the hosting base path). Merge the manifest icons array into the existing web app manifest.

```html
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/svg+xml" href="/favicon-dark.svg" media="(prefers-color-scheme: dark)">
<link rel="alternate icon" href="/favicon.ico">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta property="og:image" content="https://YOUR-HOST/og-image.png">
```

Copy `marketing/og-image.png` into that same public directory. Use the full absolute URL in Open Graph metadata. Use the transparent black or white SVG symbol/lockup as appropriate, not the icon with a baked-in background.

## Android and Android Auto

Merge **contents** of `android/res/` into your app module's `src/main/res/`; preserve existing resources and resolve naming collisions deliberately. This is a brand asset pack, not a complete Android app or an automatically modified repository.

Add/merge these attributes and metadata in the existing manifest, **not a new application element**:

```xml
<application
    android:icon="@mipmap/ic_launcher"
    android:roundIcon="@mipmap/ic_launcher_round">
    <meta-data
        android:name="androidx.car.app.TintableAttributionIcon"
        android:resource="@drawable/ic_encore_status" />
    <!-- Existing activities and media service -->
</application>
```

Android Auto and AAOS use the application launcher icon by default. The attribution icon is a monochrome vector for media cards. There is no need for a separate car launcher icon unless you explicitly want different branding. These resources do not declare the media service nor grant Android Auto eligibility.

Set notification small icon via your notification/Media3 integration to `R.drawable.ic_encore_status`. If using the AndroidX SplashScreen API, merge these into your existing starting theme (requires androidx.core:core-splashscreen):

```xml
<item name="windowSplashScreenBackground">@color/encore_splash_background</item>
<item name="windowSplashScreenAnimatedIcon">@drawable/ic_encore_splash</item>
```

Keep your existing postSplashScreenTheme and launch lifecycle; call installSplashScreen() where applicable.

Adaptive artwork occupies a central 62 dp diameter of the 108 dp layers (within the 66 dp safe region). Themed icon artwork uses alpha/monochrome paths; background is a solid white colour resource. API-33+ XML declares the monochrome layer. The static splash artwork fits within the 192 dp safe area of a 288 dp canvas. The system controls clipping, tinting and animation. Test actual rendering on a phone and Android Auto DHU before release. The smallest icons may lose the fine vinyl groove detail through normal rasterisation; the approved geometry is unchanged.

The Play Store icon is 512×512 RGBA PNG; feature artwork is 1024×500 RGB PNG. These are not screenshots or a complete Play listing. Review them in Play Console.

## Regenerate

Use Python 3.14 in an isolated environment. Run the parser tests from this folder before regenerating any files. Both scripts reject document type declarations in XML and SVG. Only render reviewed masters.

```sh
env_dir=$(mktemp -d)
python3 -m venv "$env_dir"
. "$env_dir/bin/activate"
python -m pip install -r requirements.txt
python scripts/test_xml.py
```

Regeneration also needs Inkscape CLI and ImageMagick 7 (`magick` on PATH).

```sh
bash scripts/generate-assets.sh
python3 scripts/verify-assets.py
```

The verification script uses Pillow and checks raster sizes/format, XML validity, SVG vector-only master integrity and multi-size favicon. It does not replace building/validating the Android project with Gradle/aapt2. Do not manually edit derived assets. Colour variants come from the `COLOUR_LOCKUPS` and single-colour symbol lists in `generate-assets.py`; change colours there, not in the SVGs. If the design is deliberately revised, replace the canonical `master/encore-symbol.svg` and/or `master/encore-wordmark.svg`, review the stacked positioning and regenerate the variants and layout masters. The supplied layout masters correspond to this approved version.

## References

- Android adaptive icons: https://developer.android.com/develop/ui/compose/system/icon_design_adaptive
- Android splash screen: https://developer.android.com/develop/ui/views/launch/splash-screen/
- Android Auto media icons: https://developer.android.com/training/cars/media/configure-manifest
- Google Play preview artwork: https://support.google.com/googleplay/android-developer/answer/9866151
