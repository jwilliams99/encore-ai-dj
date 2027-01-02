import { KnexRoomRepository } from '../repositories/room-repository.ts'
import { KnexQueueRepository } from '../repositories/queue-repository.ts'
import { createEvidence } from './evidence.ts'
import { createApi } from '../api.ts'
import type { Auth } from '../auth.ts'
import { resetConfigForTesting, setConfigForTesting } from '../config/index.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID, randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import { createDb, createDbConfig } from '../db/connection.ts'
import { KnexAccountRepository } from '../repositories/account-repository.ts'
import { KnexPlaybackEventRepository } from '../repositories/playback-event-repository.ts'

async function isolated(run: (db: Knex) => Promise<void>) {
  const schema = 'mi_' + randomUUID().replaceAll('-', '')
  const admin = createDb()
  const db = createDb({ ...createDbConfig(), searchPath: [schema] })
  try {
    await admin.schema.createSchema(schema)
    await db.migrate.latest()
    await run(db)
  } finally {
    await db.destroy()
    try {
      await admin.schema.dropSchemaIfExists(schema, true)
    } finally {
      await admin.destroy()
    }
  }
}

// Queue entries and playback events are stamped by PostgreSQL. Start the
// synthetic timeline there too, even when the test runner's clock is ahead.
async function databaseTime(db: Knex) {
  const [row] = await db.select({ time: db.fn.now() })
  return (row.time as Date).getTime()
}

test('0027 supports fresh databases, populated upgrades and lossless rollback without importing history', async () => {
  await isolated(async (db) => {
    const tables = [
      'mi_access',
      'mi_permissions',
      'mi_rights_requests',
      'mi_exposures',
      'mi_attempts',
      'mi_observations',
    ]
    for (const table of tables) assert.equal(await db.schema.hasTable(table), true, table)
    await db.migrate.down({ name: '0027_mi_evidence.ts' })
    for (const table of tables) assert.equal(await db.schema.hasTable(table), false)
    const host = await new KnexAccountRepository(db).upsertBySpotifyId('fixture', 'Fixture')
    const events = new KnexPlaybackEventRepository(db)
    const legacy = await events.recordEvent({
      accountId: host.id,
      trackId: null,
      actorClass: 'host',
      kind: 'room-close',
    })
    await db.migrate.latest()
    assert.deepEqual(await events.findByAccount(host.id), [legacy])
    assert.deepEqual(await db('mi_observations').select('*'), [])
  })
})

test('only the authenticated listener can see the notice, authorise optional uses or leave', async (t) => {
  t.after(resetConfigForTesting)
  await isolated(async (db) => {
    const accounts = new KnexAccountRepository(db)
    const host = await accounts.upsertBySpotifyId('host', 'Host')
    const guest = await accounts.upsertBySpotifyId('guest', 'Guest')
    let user: typeof host | null = null
    const auth: Auth = {
      handle: async () => null,
      current: async () => user,
      accessToken: async () => null,
    }
    const time = Date.now()
    const clock = () => time
    setConfigForTesting({ server: { env: 'test' } })
    const api = createApi(auth, { syntheticEvidence: db, clock })
    const account = (data?: unknown, handler = api) =>
      handler(
        new Request('http://localhost/api/mi', {
          method: data ? 'POST' : 'GET',
          headers: { origin: 'http://localhost', 'content-type': 'application/json' },
          body: data ? JSON.stringify(data) : undefined,
        }),
      )
    assert.equal((await account()).status, 401)
    user = host
    assert.equal((await account(undefined, createApi(auth))).status, 404)
    assert.equal(
      (await account({ type: 'permission', purpose: 'core', allowed: false })).status,
      400,
    )
    assert.equal((await account({ type: 'notice', at: time })).status, 400)
    assert.equal((await account({ type: 'exit', accountId: guest.id })).status, 400)
    assert.equal(
      (await account({ type: 'permission', purpose: 'research', allowed: true })).status,
      409,
    )
    const mi = createEvidence(db, clock)
    const notice = {
      type: 'notice',
      at: time - 10,
      cohort: 'existing',
      joinedAt: time - 20,
      effectiveAt: time - 5,
      expiresAt: time + 1000,
      noticeVersion: 'example-1',
      policy: 'core-1',
      rights: 'fixture-1',
    } as const
    assert.equal(await mi.change(host.id, notice), true)
    const current = async () => {
      const response = await account()
      assert.equal(response.status, 200)
      return response.json()
    }
    const view = await current()
    assert.equal(view.eligible, true)
    assert.equal(
      (await account({ type: 'right', right: 'restriction', accountId: guest.id })).status,
      400,
    )
    assert.equal((await account({ type: 'right', right: 'erasure' })).status, 200)
    assert.equal((await account({ type: 'right', right: 'erasure' })).status, 200)
    assert.deepEqual((await current()).requested, ['erasure'])
    assert.equal((await current()).eligible, true)
    assert.match(view.notice.text, /across rooms/)
    assert.equal(view.notice.version, notice.noticeVersion)
    assert.deepEqual(view.permissions, { research: false, commercial: false, disclosure: false })
    for (const allowed of [true, false]) {
      const r = await account({ type: 'permission', purpose: 'research', allowed })
      assert.equal(r.status, 200)
      assert.equal((await current()).permissions.research, allowed)
      assert.equal((await current()).eligible, true)
    }
    user = guest
    assert.equal((await current()).eligible, false)
    assert.equal((await current()).notice, null)
    assert.deepEqual((await current()).requested, [])
    user = host
    assert.equal((await account({ type: 'exit' })).status, 200)
    assert.equal((await current()).eligible, false)
    assert.equal(await mi.change(host.id, { ...notice, at: time, effectiveAt: time + 1 }), false)
    await assert.rejects(db.migrate.down({ name: '0027_mi_evidence.ts' }), /Preserve MI evidence/)
  })
})

test('only attributable host choices cross rooms, never automatic picks, guest requests or stale player reports', async (t) => {
  t.after(resetConfigForTesting)
  setConfigForTesting({ server: { env: 'test' } })
  await isolated(async (db) => {
    const accounts = new KnexAccountRepository(db)
    const host = await accounts.upsertBySpotifyId('fixture-host', 'Host')
    const guest = await accounts.upsertBySpotifyId('fixture-guest', 'Guest')
    const rooms = new KnexRoomRepository(db)
    const queue = new KnexQueueRepository(db)
    const events = new KnexPlaybackEventRepository(db)
    const open = () =>
      rooms.create({
        ownerId: host.id,
        hostKey: randomUUID(),
        guestKey: randomUUID(),
        dj: 'Rusty',
        currentTrack: null,
      })
    const a = await open(),
      b = await open()
    let now = await databaseTime(db)
    const clock = () => now
    const mi = createEvidence(db, clock)
    let user = host
    const api = createApi(
      { handle: async () => null, current: async () => user, accessToken: async () => null },
      { syntheticEvidence: db, clock },
    )
    const send = async (body: unknown) =>
      (
        await api(
          new Request('http://localhost/api/mi', {
            method: 'POST',
            headers: { origin: 'http://localhost', 'content-type': 'application/json' },
            body: JSON.stringify(body),
          }),
        )
      ).status
    const decision = {
      roomId: a.id,
      revision: a.revision,
      dj: a.dj,
      djVersion: 'fixture',
      recording: 'song',
      surface: 'suggestion',
      source: 'dj',
      session: randomUUID(),
      rank: 1,
      alternatives: ['other'],
      reason: 'genre',
      accessRevision: 1,
    } as const
    assert.equal(await send({ type: 'visible', exposureId: randomUUID(), recording: 'song' }), 409)
    assert.equal(await mi.decide(host.id, decision), null)
    const notice = {
      type: 'notice',
      cohort: 'new',
      at: now - 10,
      joinedAt: now - 5,
      effectiveAt: now,
      expiresAt: now + 10000,
      policy: 'core-1',
      rights: 'fixture-1',
      noticeVersion: 'example-1',
    } as const
    await mi.change(host.id, notice)
    await mi.change(guest.id, notice)
    assert.equal(await mi.decide(guest.id, decision), null)
    const old = await mi.decide(host.id, decision)
    const offer = await mi.decide(host.id, decision)
    assert.ok(offer && old && offer !== old)
    const visible = { type: 'visible', exposureId: offer, recording: 'song' }
    user = guest
    assert.equal(await send(visible), 409)
    user = host
    assert.equal(await send({ ...visible, exposureId: old }), 409)
    assert.equal(await send({ ...visible, actor: 'host' }), 400)
    assert.equal(await send({ ...visible, recording: 'different' }), 409)
    assert.deepEqual(await mi.read(host.id), [])
    assert.equal(await send(visible), 200)
    assert.equal(await send(visible), 200)
    const add = async (
      roomId: string,
      by: string | undefined,
      trackId: string,
      exposure: string,
    ) => {
      const added = await queue.addTrack(roomId, trackId, by, undefined, 'Rusty')
      const e = await events.recordEvent({
        accountId: by ?? host.id,
        actorClass: by === guest.id ? 'guest' : 'host',
        roomId,
        kind: by === guest.id ? 'request' : 'queue-add',
        trackId,
        trackSource: !by ? 'dj' : by === host.id ? 'host' : 'request',
        origin: by ? 'queue' : 'dj-pick',
        dj: 'Rusty',
      })
      return mi.placed(host.id, exposure, e.id, added.revision)
    }
    assert.equal(await add(a.id, host.id, 'song', offer), true)
    const pick = await mi.decide(host.id, { ...decision, roomId: b.id, surface: 'rotation' })
    assert.ok(pick)
    assert.equal(await add(b.id, undefined, 'song', pick), true)
    const requested = await mi.decide(host.id, {
      ...decision,
      roomId: b.id,
      revision: b.revision + 1,
      recording: 'other',
      source: 'guest',
      surface: 'queue',
    })
    assert.ok(requested)
    assert.equal(await add(b.id, guest.id, 'other', requested), true)
    assert.deepEqual((await mi.read(host.id)).map((e) => e.kind).sort(), [
      'automatic',
      'choice',
      'guest',
      'visible',
    ])
    assert.deepEqual(await mi.read(guest.id), [])
    const play = async (roomId: string, id: string) => {
      const r = await rooms.updateCurrentTrack(roomId, 'song', 'Rusty')
      assert.ok(r)
      const event = await events.recordEvent({
        roomId,
        accountId: host.id,
        actorClass: 'host',
        trackId: 'song',
        kind: 'play',
        trackSource: 'request',
        dj: 'Rusty',
      })
      return mi.attempt(host.id, id, event.id, r.revision)
    }
    const attemptId = await play(a.id, offer)
    assert.ok(attemptId)
    const start = { type: 'started', exposureId: offer, attemptId, recording: 'song' }
    assert.equal(await send({ ...start, recording: 'wrong' }), 409)
    assert.deepEqual(await Promise.all([send(start), send(start)]), [200, 200])
    assert.equal(await send({ ...start, type: 'failed' }), 409)
    const replay = await play(a.id, offer)
    assert.ok(replay && replay !== attemptId)
    assert.equal(await send(start), 409)
    assert.equal(await send({ ...start, attemptId: replay, type: 'failed' }), 200)
    const delivered = await mi.read(host.id)
    assert.deepEqual(delivered.map((e) => e.kind).sort(), [
      'automatic',
      'choice',
      'failed',
      'guest',
      'started',
      'visible',
    ])
    assert.equal(delivered.find((e) => e.kind === 'started')?.attemptId, attemptId)
    assert.equal(delivered.find((e) => e.kind === 'choice')?.roomId, a.id)
    assert.equal(delivered.find((e) => e.kind === 'automatic')?.roomId, b.id)
    await rooms.updateCurrentTrack(a.id, undefined, 'Nyx')
    assert.equal(await send({ ...start, attemptId: replay }), 409)
    await rooms.updateCurrentTrack(a.id, undefined, 'Rusty')
    assert.equal(
      await play(a.id, offer),
      null,
      'a DJ switch and return must not revive the old placement',
    )
    await events.deleteByRoom(a.id)
    assert.deepEqual((await mi.read(host.id)).map((e) => e.kind).sort(), [
      'automatic',
      'guest',
      'visible',
    ])
    await mi.change(host.id, { type: 'restrict', at: ++now })
    assert.deepEqual(await mi.read(host.id), [])
    await mi.change(host.id, { type: 'reinstate', at: ++now })
    assert.equal(await mi.decide(host.id, decision), null)
    assert.deepEqual(await mi.read(host.id), [])
  })
})
test('party routes link a synthetic selection, queue row, command and callback without exposing private fields to the room', async (t) => {
  t.after(resetConfigForTesting)
  setConfigForTesting({ server: { env: 'test' } })
  await isolated(async (db) => {
    const host = await new KnexAccountRepository(db).upsertBySpotifyId('fixture', 'Host')
    const rooms = new KnexRoomRepository(db)
    const room = await rooms.create({
      ownerId: host.id,
      hostKey: randomUUID(),
      guestKey: randomUUID(),
      dj: 'Rusty',
      currentTrack: null,
    })
    const auth: Auth = {
      handle: async () => null,
      current: async () => host,
      accessToken: async () => null,
    }
    const now = await databaseTime(db)
    const clock = () => now
    const options = {
      clock,
      syntheticEvidence: db,
      roomRepo: rooms,
      queueRepo: new KnexQueueRepository(db),
      playbackEventRepo: new KnexPlaybackEventRepository(db),
    }
    const api = createApi(auth, options)
    const mi = createEvidence(db, clock)
    await mi.change(host.id, {
      type: 'notice',
      cohort: 'existing',
      at: now - 10,
      joinedAt: now - 20,
      effectiveAt: now - 1,
      expiresAt: now + 60000,
      noticeVersion: 'example-1',
      policy: 'core-1',
      rights: 'fixture-1',
    })
    const track = {
      id: 'fixture',
      provider: 'spotify',
      uri: 'spotify:track:fixture',
      title: 'Fixture',
      artist: 'Test',
    }
    const select = (revision: number) =>
      mi.decide(host.id, {
        roomId: room.id,
        revision,
        dj: 'Rusty',
        djVersion: 'v1',
        recording: track.id,
        surface: 'queue',
        source: 'host',
        session: randomUUID(),
        rank: 1,
        alternatives: [],
        reason: 'manual',
        accessRevision: 1,
      })
    const id = await select(room.revision)
    assert.ok(id)
    const post = (path: string, body: unknown, exposure: string = id) =>
      api(
        new Request('http://localhost/api/' + path, {
          method: 'POST',
          headers: {
            origin: 'http://localhost',
            'content-type': 'application/json',
            'x-encore-exposure': exposure,
          },
          body: JSON.stringify(body),
        }),
      )
    const add = await post('party/requests', { track, revision: room.revision, origin: 'queue' })
    assert.equal(add.status, 200)
    assert.deepEqual(
      (await mi.read(host.id)).map((row) => row.kind),
      ['choice'],
    )
    const { revision } = await add.json()
    const play = await post('party/current', { current: track, revision, dj: 'Rusty' })
    assert.equal(play.status, 200)
    const attemptId = play.headers.get('x-encore-attempt')
    assert.ok(attemptId)
    assert.equal((await play.text()).includes(id), false)
    const started = { type: 'started', attemptId, recording: track.id, exposureId: id }
    assert.equal((await post('mi', started)).status, 200)
    assert.equal((await post('mi', started)).status, 200)
    assert.deepEqual((await mi.read(host.id)).map((row) => row.kind).sort(), ['choice', 'started'])
    const wrong = await post('party/current', {
      current: { ...track, uri: 'spotify:track:other' },
      dj: 'Rusty',
    })
    assert.equal(wrong.status, 200)
    assert.equal(wrong.headers.has('x-encore-attempt'), false)
    assert.equal((await post('mi', started)).status, 409)
    assert.equal(
      (await post('party/playback/events', { kind: 'play', trackId: track.id, exposureId: id }))
        .status,
      400,
    )
    setConfigForTesting({
      server: { env: 'production' },
      secrets: { tokenKey: randomBytes(32).toString('hex') },
    })
    const disabled = createApi(auth, options)
    assert.equal((await disabled(new Request('http://localhost/api/mi'))).status, 404)
    assert.throws(() => createEvidence(db, Date.now), /only in tests/)
  })
})
