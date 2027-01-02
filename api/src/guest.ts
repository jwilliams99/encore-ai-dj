import {
  guestJoinSchema,
  guestRequestSchema,
  roomTrackSchema,
  GUEST_WINDOW_MS,
  GUEST_RATE_KEYS,
  GUEST_JOINS_PER_MINUTE,
  GUEST_LOOKUPS_PER_MINUTE,
  GUEST_ROOM_LOOKUPS_PER_MINUTE,
  type Party,
  type RoomTrack,
} from '@encore/contracts'
import { buildStateCookie, randomBase64Url, readCookie } from './oauth.ts'
import { hashSecret } from './repositories/crypto.ts'
import { roomAccessId } from './repositories/invitation-repository.ts'
import type { RoomRepository, RoomRecord } from './repositories/room-repository.ts'
import type { QueueRepository } from './repositories/queue-repository.ts'
import type { RoomTrackRepository } from './repositories/room-track-repository.ts'

type Clock = () => number
export const guestRoute = /^\/api\/guest\/([a-f0-9]{32})\/(room|requests|leave|chat)$/
const cookieName = (id: string) => 'encore_guest_' + id
function credential(url: URL, id: string, value: string, maxAge: number) {
  return {
    'Set-Cookie': buildStateCookie({
      name: cookieName(id),
      value,
      maxAge,
      path: '/api/guest/' + id,
      secure: url.protocol === 'https:',
    }),
  }
}

// Per-process limits survive reconnects. Refuse new keys when at capacity.
export function guestBudget(clock: Clock) {
  const buckets = new Map<string, { end: number; count: number }>()
  return (key: string, limit: number) => {
    const now = clock()
    let bucket = buckets.get(key)
    if (!bucket || now >= bucket.end) {
      if (buckets.size >= GUEST_RATE_KEYS) {
        for (const [k, v] of buckets) if (v.end <= now) buckets.delete(k)
        if (buckets.size >= GUEST_RATE_KEYS) return false
      }
      bucket = { end: now + GUEST_WINDOW_MS, count: 0 }
      buckets.set(key, bucket)
    }
    return ++bucket.count <= limit
  }
}

export function guestDigest(req: Request, id: string) {
  const secret = readCookie(req, cookieName(id))
  return secret ? hashSecret(secret) : null
}

export async function bindGuest(
  rooms: RoomRepository,
  clock: Clock,
  digest: string | null,
  id: string,
  roomId: string | null,
) {
  const guest = digest && (await rooms.guests.find(digest, clock()))
  if (!guest || guest.account.id !== id) return 401
  const room = guest.roomId === roomId ? await rooms.findById(roomId) : null
  if (
    !room ||
    (await roomAccessId(room, id, rooms.invitations, clock())) !== guest.invitationId ||
    clock() >= guest.expiresAt
  )
    return 403
  return { guest, room, digest }
}

type Dependencies = {
  rooms: RoomRepository
  queue: QueueRepository
  tracks: RoomTrackRepository
  clock: Clock
  partyState: (room: RoomRecord) => Promise<Party>
  recordRequest: (
    room: RoomRecord,
    guestId: string,
    trackId: string,
    requests: string[],
  ) => Promise<void>
  resolve: ((title: string, artist: string) => Promise<RoomTrack | null>) | undefined
  error: (status: number, message: string) => Response
  queueError: (err: unknown) => Response
  isJson: (req: Request) => boolean
  readJson: (req: Request) => Promise<unknown>
}

export function createGuestApi({
  rooms,
  queue,
  tracks,
  clock,
  partyState,
  recordRequest,
  resolve,
  error,
  queueError,
  isJson,
  readJson,
}: Dependencies) {
  const take = guestBudget(clock)
  const limited = () => error(429, 'Please wait a minute and try again.')
  const ended = (status = 403) => error(status, 'Guest access has ended.')
  async function join(req: Request, url: URL) {
    if (!take('peer:' + req.headers.get('x-encore-peer'), GUEST_JOINS_PER_MINUTE)) return limited()
    const parsed = guestJoinSchema.safeParse(await readJson(req))
    if (!parsed.success) return error(400, 'Check your invitation and display name.')
    const { invite, name } = parsed.data
    const invitation = await rooms.invitations.findValidInvitation(invite, clock())
    if (!invitation) return ended()
    if (!take('invite:' + invitation.id, GUEST_JOINS_PER_MINUTE)) return limited()
    const room = await rooms.findById(invitation.roomId)
    if (!room) return ended()
    if (room.dj.normalize('NFKC').trim().toLowerCase() === name.toLowerCase())
      return error(400, 'Choose a different name from the DJ.')
    await rooms.guests.sweep(clock())
    const key = randomBase64Url()
    const guest = await rooms.guests.admit(invitation, name, key, clock)
    if (!guest) return ended()
    const guestId = guest.account.id
    return Response.json(
      { roomId: guest.roomId, guestId },
      {
        status: 201,
        headers: credential(url, guestId, key, Math.ceil((guest.expiresAt - clock()) / 1000)),
      },
    )
  }
  return async (req: Request, url: URL) => {
    const post = req.method === 'POST'
    if (post && req.headers.get('origin') !== url.origin)
      return error(403, 'Untrusted request origin')
    if (post && !isJson(req)) return error(415, 'Expected JSON')
    if (post && url.pathname === '/api/guest/join') return join(req, url)
    const route = guestRoute.exec(url.pathname)
    if (!route) return ended(404)
    const [, id, action] = route
    const current = () =>
      bindGuest(rooms, clock, guestDigest(req, id), id, url.searchParams.get('room'))
    const access = await current()
    if (typeof access === 'number') return ended(access)
    const { guest, room, digest } = access
    if (post && action === 'leave') {
      const body = await readJson(req)
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
        return error(400, 'Expected an empty object')
      await rooms.guests.remove(digest)
      return new Response(null, { status: 204, headers: credential(url, id, '', 0) })
    }
    if (post && action === 'requests') {
      const input = guestRequestSchema.safeParse(await readJson(req))
      if (!input.success) return error(400, 'Choose a song from the DJ.')
      const { title, artist, revision } = input.data
      if (room.revision !== revision) return error(409, 'Queue changed. Try again.')
      if (
        !take('guest:' + id, GUEST_LOOKUPS_PER_MINUTE) ||
        !take('room:' + room.id, GUEST_ROOM_LOOKUPS_PER_MINUTE)
      )
        return limited()
      const result = roomTrackSchema.safeParse(await resolve?.(title, artist).catch(() => null))
      if (!result.success || result.data.uri !== 'spotify:track:' + result.data.id)
        return error(422, 'The DJ could not find that song.')
      try {
        const status = await rooms.guests.request({
          guest,
          digest,
          track: result.data,
          revision,
          dj: room.dj,
          clock,
          queue,
          tracks,
        })
        if (status === 'denied') return ended()
        if (status === 'duplicate') return error(409, 'That song is already playing or queued.')
        await recordRequest(room, guest.account.id, result.data.id, status.requests)
      } catch (err) {
        return queueError(err)
      }
    } else if (req.method !== 'GET' || action !== 'room') return ended(404)
    const updated = post ? await rooms.findById(room.id) : room
    if (!updated) return ended()
    const party = await partyState(updated)
    for (const track of [party.currentTrack, ...party.requestTracks])
      if (track) delete track.previewUrl
    if (typeof (await current()) === 'number') return ended()
    return Response.json(
      { room: party, name: guest.account.name },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
