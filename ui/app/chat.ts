import {
  djChatRequestSchema,
  djChatResponseSchema,
  isDjAddressed,
  type DjChatActionCard,
  type DjChatMessage,
  type RoomTrack,
} from '@encore/contracts'

export type ChatConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected'

export function mergeChatMessages(
  existing: readonly DjChatMessage[],
  incoming: readonly DjChatMessage[],
): DjChatMessage[] {
  const byId = new Map<string, DjChatMessage>()
  for (const msg of existing) byId.set(msg.id, msg)
  for (const msg of incoming) byId.set(msg.id, msg)
  return Array.from(byId.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  )
}

export function getSenderAttribution(message: DjChatMessage): {
  isDj: boolean
  displayName: string
  badge: string | null
} {
  const isDj = message.sender === 'dj'
  return {
    isDj,
    displayName: message.senderName,
    badge: isDj ? 'DJ' : null,
  }
}

export function appendDjMention(text: string, djName: string): string {
  const mention = `@${djName}`
  const trimmed = text.trim()
  if (!trimmed) {
    return `${mention} `
  }
  if (trimmed.endsWith(mention)) {
    return `${trimmed} `
  }
  if (text.endsWith(' ')) {
    return `${text}${mention} `
  }
  return `${text} ${mention} `
}

export type ChatClientOptions = {
  url: string
  djName: string
  WebSocketClass?: typeof WebSocket
  onMessage?: (msg: DjChatMessage) => void
  // A live DJ announcement with a voice clip to play (never for history).
  onAnnouncement?: (announcementId: string, msg: DjChatMessage) => void
  onPresence?: (humans: number) => void
  onStatusChange?: (status: ChatConnectionStatus) => void
  onTypingChange?: (typing: boolean) => void
  onError?: (error: string) => void
  reconnectDelayMs?: number
  maxReconnectDelayMs?: number
}

export class ChatClient {
  private socket: WebSocket | null = null
  private status: ChatConnectionStatus = 'disconnected'
  private humansPresent = 1
  private intentionalClose = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private typingClearTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay: number
  private readonly maxReconnectDelay: number

  private readonly options: ChatClientOptions

  constructor(options: ChatClientOptions) {
    this.options = options
    this.reconnectDelay = options.reconnectDelayMs ?? 1000
    this.maxReconnectDelay = options.maxReconnectDelayMs ?? 10000
  }

  getStatus(): ChatConnectionStatus {
    return this.status
  }

  getHumansPresent(): number {
    return this.humansPresent
  }

  getSocket(): WebSocket | null {
    return this.socket
  }

  connect(): void {
    if (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1)) {
      return
    }
    this.intentionalClose = false
    this.setStatus('connecting')

    const WsClass =
      this.options.WebSocketClass ?? (typeof WebSocket !== 'undefined' ? WebSocket : null)
    if (!WsClass) {
      this.setStatus('disconnected')
      this.options.onError?.('WebSocket not supported in this environment')
      return
    }

    try {
      this.socket = new WsClass(this.options.url)
    } catch (err) {
      this.setStatus('disconnected')
      this.options.onError?.((err as Error).message || 'WebSocket creation failed')
      this.scheduleReconnect()
      return
    }

    if (typeof window !== 'undefined') {
      ;(window as unknown as { __encoreChatSocket?: WebSocket }).__encoreChatSocket = this.socket
      ;(window as unknown as { __encoreChatClose?: () => void }).__encoreChatClose = () => {
        try {
          this.socket?.close()
        } catch {
          // Socket already closed
        }
      }
    }

    this.socket.addEventListener('open', () => {
      this.reconnectDelay = this.options.reconnectDelayMs ?? 1000
      this.setStatus('connected')
    })

    this.socket.addEventListener('message', (event) => {
      this.handleIncomingData(event.data)
    })

    this.socket.addEventListener('close', () => {
      this.socket = null
      if (this.intentionalClose) {
        this.setStatus('disconnected')
      } else {
        this.setStatus('reconnecting')
        this.scheduleReconnect()
      }
    })

    this.socket.addEventListener('error', () => {
      // Errors terminate the socket and trigger reconnect through close
      try {
        this.socket?.close()
      } catch {
        // Socket already terminating
      }
    })
  }

  private handleIncomingData(raw: unknown): void {
    let text = ''
    if (typeof raw === 'string') {
      text = raw
    } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) {
      text = raw.toString('utf8')
    } else if (raw instanceof ArrayBuffer) {
      text = new TextDecoder().decode(raw)
    } else {
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return
    }

    const result = djChatResponseSchema.safeParse(parsed)
    if (!result.success) return
    const frame = result.data

    if (frame.type === 'message') {
      this.options.onMessage?.(frame.message)
      if (frame.announcementId) this.options.onAnnouncement?.(frame.announcementId, frame.message)
      if (frame.message.sender === 'dj') {
        this.clearTyping()
      }
    } else if (frame.type === 'presence') {
      this.humansPresent = frame.humans
      this.options.onPresence?.(frame.humans)
    } else if (frame.type === 'error') {
      this.options.onError?.(frame.message)
    }
  }

  send(text: string): boolean {
    const trimmed = text.trim()
    if (!trimmed) return false
    if (!this.socket || this.socket.readyState !== 1) {
      return false
    }

    const payload = djChatRequestSchema.safeParse({ type: 'send', text: trimmed })
    if (!payload.success) return false

    try {
      this.socket.send(JSON.stringify(payload.data))
    } catch {
      return false
    }

    const addressed = isDjAddressed({
      text: trimmed,
      djName: this.options.djName,
      humansPresent: this.humansPresent,
    })
    if (addressed) {
      this.setTyping(true)
    }

    return true
  }

  private setTyping(typing: boolean): void {
    if (this.typingClearTimer) {
      clearTimeout(this.typingClearTimer)
      this.typingClearTimer = null
    }
    this.options.onTypingChange?.(typing)
    if (typing) {
      // Auto-clear typing after 15 seconds if DJ does not respond
      this.typingClearTimer = setTimeout(() => {
        this.typingClearTimer = null
        this.options.onTypingChange?.(false)
      }, 15000)
    }
  }

  private clearTyping(): void {
    this.setTyping(false)
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.intentionalClose) {
        this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay)
        this.connect()
      }
    }, this.reconnectDelay)
  }

  disconnect(): void {
    this.intentionalClose = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.clearTyping()
    if (this.socket) {
      try {
        this.socket.close()
      } catch {
        // Socket already closed
      }
      this.socket = null
    }
    this.setStatus('disconnected')
  }

  private setStatus(status: ChatConnectionStatus): void {
    if (this.status !== status) {
      this.status = status
      this.options.onStatusChange?.(status)
    }
  }
}

// Where the DJ's suggestion (shown only on the host's device) sits in the
// conversation: after every message sent at or before it.
export function suggestionSlot(messages: readonly { createdAt: string }[], at: string): number {
  const when = Date.parse(at)
  return messages.filter((message) => Date.parse(message.createdAt) <= when).length
}

// "Title" – Artist, as the DJ writes songs in a list.
export function suggestionSongLine(track: { title: string; artist: string }): string {
  return `"${track.title}" – ${track.artist}`
}

// A song the DJ attached to its message, shown as a + line inside it.
export type CardSong = {
  track: RoomTrack
  line: string
  // A cover pick can only be queued by the host.
  hostOnly: boolean
}

const songKey = (title: string, artist: string) =>
  `${title}|${artist}`.toLowerCase().replace(/[^\p{L}\p{N}|]/gu, '')

// The attached songs the DJ's text does not already list, as + lines for the
// message. Nothing is drawn apart from the message.
export function cardSongs(
  card: DjChatActionCard | undefined,
  listed: readonly { title: string; artist: string }[],
): CardSong[] {
  if (!card) return []
  const already = new Set(listed.map((song) => songKey(song.title, song.artist)))
  const entries: CardSong[] =
    card.type === 'running_order'
      ? card.tracks.map((track) => ({ track, line: suggestionSongLine(track), hostOnly: false }))
      : card.type === 'queue_suggestion'
        ? [{ track: card.track, line: suggestionSongLine(card.track), hostOnly: false }]
        : [
            {
              track: card.track,
              line: card.original
                ? `${suggestionSongLine(card.track)} (a ${card.original.artist} cover${card.original.year ? `, ${card.original.year}` : ''})`
                : suggestionSongLine(card.track),
              hostOnly: true,
            },
          ]
  return entries.filter((entry) => !already.has(songKey(entry.track.title, entry.track.artist)))
}
