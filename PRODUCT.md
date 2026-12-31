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
- **Current access** — Every host and guest signs in with Spotify.
- **Approved guest access** — The [guest access plan](docs/ai-planning/guest_access.md) lets an invited friend enter a display name without Spotify, chat in that room and request songs from the DJ. They can see messages sent since they joined. Access ends when they leave, the invitation expires or is replaced or revoked, or the host closes the room. Hosting and personal music still require Spotify.

## Privacy promises

- Private listening history stays separate from the room. The DJ uses only the selected, permitted evidence.
- User-generated data, telemetry and chat logs are kept, and deletes only hide them. Sessions are credentials and are removed on sign-out.

## Marketing site (hitsbyencore.com)

Agreed 28 December 2026. Changed the same day from an improvement to a full redesign.

- **Audience:** the general public.
- **Purpose:** show what Encore does. It is a marketing site with a little interaction to show off the product, not a sign-up funnel.
- **Main action:** hear a DJ bring in their song. Visitors can switch the DJs between Australian, British and American accents with the flags at the top of the page (owner, 29 December 2026). The flag also switches the words: the DJs speak in their accent's local language, and the page uses American spelling under the US flag and UK spelling otherwise. The example chats show how the DJ talks to the room. There is no sign-up, no waitlist and no link to the app.
- **Nothing is sent anywhere.** The site has no server or form submissions, and no analytics today.
- **Scope now:** the home page. About, Contact, Privacy, Accessibility and Terms are restyled to match it, with their wording unchanged (owner, 29 December 2026). Their sample operator and contact details need real information from the owner before replacing.
- **Full redesign, built as "Golden hour"** (owner approved 29 December 2026; see `DESIGN.md`). It carries over the three showcase DJs (Rusty Cole, Gigi Bloom, Vex Mercer) with their recorded intros and songs, and people: friends, couples (including same-sex couples) and mates using Encore together in Sydney. The example room, night story and invite maker were removed. Showcase DJs, songs, artists and people are invented and are not the app's presets.
- **Platforms:** phones first, down to 320 px wide, then tablet and desktop.
- **Accessibility:** WCAG 2.2 AA. Sound only starts from a tap. Reduced motion keeps everything still. Without JavaScript the page still shows the example room, the first DJ and the example conversations.
- **Truthful copy:** every claim on the site must be something the app does today. Coming features are labelled as coming.

## Open decisions

- When the site may link to the app.
- Real operator, contact and legal details for the supporting pages.
- Analytics: the privacy page names Cloudflare Web Analytics as planned; nothing is installed (#355).
