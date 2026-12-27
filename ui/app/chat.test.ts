import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { DjChatActionCard, DjChatMessage, RoomTrack } from '@encore/contracts'
import {
  mergeChatMessages,
  suggestionSlot,
  cardSongs,
  suggestionSongLine,
  getSenderAttribution,
  appendDjMention,
  ChatClient,
} from './chat.ts'

const sampleTrack: RoomTrack = {
  id: 'sp-sun-1',
  provider: 'spotify',
  uri: 'spotify:track:spsun1',
  title: 'Sun Room',
  artist: 'Mira Lane',
  previewUrl: 'https://p.scdn.co/mp3-preview/sun',
  genre: 'disco',
}

const sampleHumanMsg: DjChatMessage = {
  id: 'msg-1',
  roomId: 'room-1',
  sender: 'human',
  senderId: 'user-1',
  senderName: 'Alice',
  text: 'Hey @Rusty play something upbeat',
  mentions: ['Rusty'],
  createdAt: '2026-12-20T10:00:00.000Z',
}

const sampleDjMsg: DjChatMessage = {
  id: 'msg-2',
  roomId: 'room-1',
  sender: 'dj',
  senderId: 'dj-rusty',
  senderName: 'Rusty',
  text: 'Right on! Spinning this upbeat classic for you.',
  mentions: [],
  actionCard: {
    type: 'queue_suggestion',
    track: sampleTrack,
    reason: 'Upbeat groove for the room',
  },
  createdAt: '2026-12-20T10:00:02.000Z',
}

test('mergeChatMessages deduplicates by id and maintains chronological order', () => {
  const existing = [sampleHumanMsg]
  const replayed = [
    sampleHumanMsg,
    sampleDjMsg,
    {
      id: 'msg-0',
      roomId: 'room-1',
      sender: 'human' as const,
      senderId: 'user-2',
      senderName: 'Bob',
      text: 'Hello room',
      mentions: [],
      createdAt: '2026-12-20T09:59:00.000Z',
    },
  ]

  const merged = mergeChatMessages(existing, replayed)
  assert.equal(merged.length, 3)
  assert.equal(merged[0].id, 'msg-0')
  assert.equal(merged[1].id, 'msg-1')
  assert.equal(merged[2].id, 'msg-2')
})

test('getSenderAttribution clearly distinguishes humans from DJs with Australian/UK labelling', () => {
  const humanAttr = getSenderAttribution(sampleHumanMsg)
  assert.equal(humanAttr.isDj, false)
  assert.equal(humanAttr.displayName, 'Alice')
  assert.equal(humanAttr.badge, null)

  const djAttr = getSenderAttribution(sampleDjMsg)
  assert.equal(djAttr.isDj, true)
  assert.equal(djAttr.displayName, 'Rusty')
  assert.equal(djAttr.badge, 'DJ')
})

test('appendDjMention inserts @<djName> affordance cleanly into input text', () => {
  assert.equal(appendDjMention('', 'Rusty'), '@Rusty ')
  assert.equal(appendDjMention('   ', 'Rusty'), '@Rusty ')
  assert.equal(appendDjMention('Hello', 'Rusty'), 'Hello @Rusty ')
  assert.equal(appendDjMention('Hello ', 'Rusty'), 'Hello @Rusty ')
  assert.equal(appendDjMention('Hey @Steel DJ', 'Steel DJ'), 'Hey @Steel DJ ')
})

test('ChatClient lifecycle: connection, messages, typing indicator and presence', async () => {
  class MockWebSocket {
    static OPEN = 1
    static CLOSED = 3
    readyState = 1
    sent: string[] = []
    listeners: Record<string, ((...args: unknown[]) => void)[]> = {}

    addEventListener(event: string, cb: (...args: unknown[]) => void) {
      ;(this.listeners[event] ??= []).push(cb)
    }
    removeEventListener(event: string, cb: (...args: unknown[]) => void) {
      this.listeners[event] = (this.listeners[event] ?? []).filter((l) => l !== cb)
    }
    send(data: string) {
      this.sent.push(data)
    }
    close() {
      this.readyState = 3
      this.emit('close', {})
    }
    emit(event: string, data: unknown) {
      for (const cb of this.listeners[event] ?? []) cb(data)
    }
  }

  const messages: DjChatMessage[] = []
  let typingState = false
  let presenceCount = 0
  let connectionStatus = ''

  const createdSockets: MockWebSocket[] = []
  const client = new ChatClient({
    url: 'ws://127.0.0.1:3000/api/party/chat?room=room-1',
    djName: 'Rusty',
    WebSocketClass: class extends MockWebSocket {
      constructor() {
        super()
        createdSockets.push(this)
      }
    } as unknown as typeof WebSocket,
    onMessage: (msg) => messages.push(msg),
    onTypingChange: (typing) => {
      typingState = typing
    },
    onPresence: (count) => {
      presenceCount = count
    },
    onStatusChange: (status) => {
      connectionStatus = status
    },
  })

  client.connect()
  const activeWs = createdSockets[0]
  assert.ok(activeWs)
  assert.equal(connectionStatus, 'connecting')

  // Simulate socket open
  activeWs.emit('open', {})
  assert.equal(connectionStatus, 'connected')

  // Inbound presence frame
  activeWs.emit('message', {
    data: JSON.stringify({ type: 'presence', roomId: 'room-1', humans: 2 }),
  })
  assert.equal(presenceCount, 2)

  // Send message addressing DJ -> typing indicator activates
  client.send('Hey @Rusty play disco')
  assert.equal(typingState, true)
  assert.equal(activeWs.sent.length, 1)
  assert.deepEqual(JSON.parse(activeWs.sent[0]), { type: 'send', text: 'Hey @Rusty play disco' })

  // DJ replies -> typing indicator clears
  activeWs.emit('message', {
    data: JSON.stringify({ type: 'message', message: sampleDjMsg }),
  })
  assert.equal(typingState, false)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].id, 'msg-2')

  client.disconnect()
  assert.equal(connectionStatus, 'disconnected')
})

test('a DJ suggestion takes its place in the conversation by time', () => {
  const at = (iso: string) => ({ createdAt: iso })
  const messages = [
    at('2026-12-27T09:00:00.000Z'),
    at('2026-12-27T09:05:00.000Z'),
    at('2026-12-27T09:10:00.000Z'),
  ]
  assert.equal(
    suggestionSlot(messages, '2026-12-27T09:07:00.000Z'),
    2,
    'after the messages before it',
  )
  assert.equal(
    suggestionSlot(messages, '2026-12-27T09:05:00.000Z'),
    2,
    'after a message at the same moment',
  )
  assert.equal(suggestionSlot(messages, '2026-12-27T08:00:00.000Z'), 0)
  assert.equal(suggestionSlot(messages, '2026-12-27T09:30:00.000Z'), 3)
  assert.equal(suggestionSlot([], '2026-12-27T09:30:00.000Z'), 0)
})

test('a DJ suggestion names its song the way DJ lists do', () => {
  assert.equal(
    suggestionSongLine({ title: 'Masochist', artist: 'Polaris' }),
    '"Masochist" – Polaris',
  )
})

test('every song the DJ suggests shows in its message: card songs become + lines, never repeated', () => {
  const song = (id: string, title: string, artist: string): RoomTrack => ({
    id,
    provider: 'spotify',
    uri: `spotify:track:${id}`,
    title,
    artist,
  })
  const order: DjChatActionCard = {
    type: 'running_order',
    tracks: [
      song('a', 'Heaven in Hiding', 'Imminence'),
      song('b', 'Temptation', 'Imminence'),
      song('c', 'The Black', 'Imminence'),
    ],
  }
  // The DJ's text already lists two of them (case aside).
  const listed = [
    { title: 'heaven in hiding', artist: 'Imminence' },
    { title: 'Temptation', artist: 'IMMINENCE' },
  ]
  assert.deepEqual(
    cardSongs(order, listed).map((entry) => [entry.track.id, entry.line, entry.hostOnly]),
    [['c', '"The Black" – Imminence', false]],
  )
  assert.deepEqual(cardSongs(undefined, listed), [])
  const suggestion: DjChatActionCard = {
    type: 'queue_suggestion',
    track: song('d', 'Masochist', 'Polaris'),
  }
  assert.deepEqual(
    cardSongs(suggestion, []).map((entry) => entry.line),
    ['"Masochist" – Polaris'],
  )
  const cover: DjChatActionCard = {
    type: 'cover_suggestion',
    track: song('e', 'Since U Been Gone', 'A Day to Remember'),
    original: { title: 'Since U Been Gone', artist: 'Kelly Clarkson', year: 2004 },
  }
  assert.deepEqual(
    cardSongs(cover, []).map((entry) => [entry.line, entry.hostOnly]),
    [['"Since U Been Gone" – A Day to Remember (a Kelly Clarkson cover, 2004)', true]],
  )
})
