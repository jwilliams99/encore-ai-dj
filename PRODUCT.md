# Encore product brief

Product facts agreed with the owner. Visual choices live in `DESIGN.md`. Open decisions are marked **Open**.

## The product

Encore is a social music app built around an AI DJ.

- A host plays music in the browser and invites friends into a listening room.
- Each DJ has a genre and a persona. Everything the DJ picks on its own stays within that genre.
- Guests request songs and chat with everyone and the DJ. People's requests play before the DJ's picks.
- The DJ comments on songs in chat and, with DJ voice on, speaks over the song's intro.
- Hosts can create their own DJs.
- Concerts and Merch are shown as "coming soon". Encore sells no tickets or merchandise.

## Users and jobs

- **Host:** starts a room, plays music, picks the DJ and shares the room.
- **Guest:** joins from an invite, requests songs and chats.
- Every host and guest signs in with Spotify. **Open:** whether guests may join with a display name instead (Spotify limits development-mode apps to five allowlisted users).

## Privacy promises

- Private listening history stays separate from the room. The DJ uses only the selected, permitted evidence.
- User-generated data, telemetry and chat logs are kept, and deletes only hide them. Sessions are credentials and are removed on sign-out.

## Marketing site (hitsbyencore.com)

Agreed 28 December 2026. Changed the same day from an improvement to a full redesign.

- **Audience:** the general public.
- **Purpose:** show what Encore does. It is a marketing site with a little interaction to show off the product, not a sign-up funnel.
- **Main action:** try the interactive parts: hear a DJ, use the example room, make an invite. There is no sign-up, no waitlist and no link to the app.
- **Nothing is sent anywhere.** The site has no server or form submissions, and no analytics today.
- **Scope now:** the home page. About, Contact, Privacy and Accessibility stay as they are. Their sample operator and contact details need real information from the owner before replacing.
- **Full redesign.** Carry over the three showcase DJs (Rusty Cole, Gigi Bloom, Vex Mercer) with their recorded intros and songs, and people: the page shows friends listening together. The example room, night story and invite maker stay only if the new design needs them. Showcase DJs, songs and artists are invented and are not the app's presets.
- **Platforms:** phones first, down to 320 px wide, then tablet and desktop.
- **Accessibility:** WCAG 2.2 AA. Sound only starts from a tap. Reduced motion keeps everything still. Without JavaScript the page still shows the room and the DJs.
- **Truthful copy:** every claim on the site must be something the app does today. Coming features are labelled as coming.

## Open decisions

- Guests joining without Spotify (above).
- When the site may link to the app.
- Real operator, contact and legal details for the supporting pages.
- Analytics: the privacy page names Cloudflare Web Analytics as planned; nothing is installed (#355).
