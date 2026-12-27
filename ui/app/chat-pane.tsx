'use client'

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  MAX_CHAT_MESSAGE_LENGTH,
  type DjChatActionCard,
  type DjChatMessage,
  type Party,
  type ResolvedSpotifyTrack,
} from '@encore/contracts'
import {
  ChatClient,
  appendDjMention,
  getSenderAttribution,
  mergeChatMessages,
  queueSuggestionAction,
  acceptRunningOrderAction,
  suggestionSlot,
  suggestionSongLine,
  type ChatConnectionStatus,
} from './chat'
import { addRequest, type RoomApiCall } from './transport'
import { listItemSong, parseDjText, type DjListSong, type DjSpan } from './dj-text'

// The + beside a song the DJ names: adds it to Coming up. onAdd says whether
// it worked; the button then shows a tick, or returns to + to try again.
function SongAddButton({ title, onAdd }: { title: string; onAdd: () => Promise<boolean> }) {
  const [state, setState] = useState<'adding' | 'added'>()
  return (
    <button
      type="button"
      className="icon-btn song-add"
      aria-label={state === 'added' ? `Added ${title}` : `Add ${title} to the queue`}
      data-tip={state === 'added' ? 'Added' : 'Add to queue'}
      disabled={!!state}
      onClick={async () => {
        setState('adding')
        setState((await onAdd()) ? 'added' : undefined)
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={state === 'added' ? 'M5 12l5 5 9-10' : 'M12 5v14M5 12h14'} />
      </svg>
    </button>
  )
}

// A DJ message laid out for reading: paragraphs, lists and bold, all as text.
// Songs in a DJ list get a + button that adds them to Coming up.
function DjText({ text, onAdd }: { text: string; onAdd?: (song: DjListSong) => Promise<boolean> }) {
  const line = (spans: DjSpan[]) =>
    spans.map((span, i) =>
      span.bold ? (
        <strong key={i}>{span.text}</strong>
      ) : span.italic ? (
        <em key={i}>{span.text}</em>
      ) : (
        span.text
      ),
    )
  const item = (spans: DjSpan[], key: string) => {
    const song = onAdd ? listItemSong(spans) : null
    return (
      <li key={key} className={song ? 'song-item' : undefined}>
        {song && <SongAddButton title={song.title} onAdd={() => onAdd!(song)} />}
        <span>{line(spans)}</span>
      </li>
    )
  }
  return (
    <div className="chat-text dj-text">
      {parseDjText(text).map((block, i) =>
        block.kind === 'p' ? (
          <p key={i}>{line(block.spans)}</p>
        ) : block.kind === 'ul' ? (
          <ul key={i}>{block.items.map((spans, j) => item(spans, `${i}:${j}`))}</ul>
        ) : (
          <ol key={i}>{block.items.map((spans, j) => item(spans, `${i}:${j}`))}</ol>
        ),
      )}
    </div>
  )
}

// The DJ's suggestion for the host, shown only on their device.
export type DjSuggestion = {
  dj: string
  // A sentence or two on why the DJ chose it.
  reason: string
  // The song to queue; absent when the DJ found nothing that fits.
  track?: { title: string; artist: string }
  // When it arrived, to place it in the conversation.
  at: string
}

export type ChatPaneProps = {
  room: Party
  callApi: RoomApiCall
  onPartyUpdated?: (party: Party) => void
  // Called for live DJ announcements that carry a voice clip.
  onAnnouncement?: (announcementId: string) => void
  // Only the host can queue the DJ's cover suggestions; guests see them.
  isHost?: boolean
  // Host controls shown at the right of the toolbar, beside the mention chip.
  toolbarEnd?: ReactNode
  // The DJ's suggested song (host only), shown as a DJ message with a +
  // that queues it; onQueueSuggestion says whether it was added.
  suggestion?: DjSuggestion
  onQueueSuggestion?: () => Promise<boolean>
  // Shows a message in the page's one status bar.
  onStatus?: (text: string) => void
  // Spotify is rate-limiting the app for this long: the page counts it down.
  onSpotifyLimited?: (retryAfterMs: number) => void
}

function formatChatTime(createdAt: string): string {
  try {
    const d = new Date(createdAt)
    if (isNaN(d.getTime())) return ''
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function ActionCardButton({
  status,
  pendingLabel,
  activeLabel,
  completedLabel,
  onClick,
}: {
  status?: 'queuing' | 'queued' | 'failed'
  pendingLabel: string
  activeLabel: string
  completedLabel: string
  onClick: () => void
}) {
  const isQueued = status === 'queued'
  const isQueuing = status === 'queuing'
  return (
    <button
      type="button"
      className="chat-action-button play"
      disabled={isQueuing || isQueued}
      onClick={onClick}
    >
      {isQueued ? completedLabel : isQueuing ? pendingLabel : activeLabel}
    </button>
  )
}

export function ChatPane({
  room,
  callApi,
  onPartyUpdated,
  onAnnouncement,
  isHost = false,
  toolbarEnd,
  suggestion,
  onQueueSuggestion,
  onStatus,
  onSpotifyLimited,
}: ChatPaneProps) {
  const { id: roomId, dj: djName } = room
  const [messages, setMessages] = useState<DjChatMessage[]>([])
  const [status, setStatus] = useState<ChatConnectionStatus>('disconnected')
  const [humansPresent, setHumansPresent] = useState(1)
  const [isDjTyping, setIsDjTyping] = useState(false)
  const [draftText, setDraftText] = useState('')
  const [cardStatusMap, setCardStatusMap] = useState<
    Record<string, 'queuing' | 'queued' | 'failed'>
  >({})

  const clientRef = useRef<ChatClient | null>(null)
  // The latest handler, so a new callback never reconnects the chat socket.
  const announcementRef = useRef(onAnnouncement)
  useEffect(() => {
    announcementRef.current = onAnnouncement
  }, [onAnnouncement])
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  // A new room or DJ gets its own socket and history.
  useEffect(() => {
    if (!roomId) return

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${protocol}//${window.location.host}/api/party/chat?room=${encodeURIComponent(roomId)}`

    const client = new ChatClient({
      url,
      djName,
      onMessage: (msg) => {
        if (msg.roomId === roomId && (!msg.dj || msg.dj === djName)) {
          setMessages((prev) => mergeChatMessages(prev, [msg]))
        }
      },
      onAnnouncement: (announcementId, msg) => {
        if (msg.roomId === roomId && (!msg.dj || msg.dj === djName)) {
          announcementRef.current?.(announcementId)
        }
      },
      onPresence: (count) => {
        setHumansPresent(count)
      },
      onStatusChange: (nextStatus) => {
        setStatus(nextStatus)
      },
      onTypingChange: (typing) => {
        setIsDjTyping(typing)
      },
    })

    clientRef.current = client
    client.connect()

    let active = true
    callApi<{ messages: DjChatMessage[] }>(
      `party/messages?dj=${encodeURIComponent(djName)}`,
      roomId,
    )
      .then(({ messages }) => {
        if (active) setMessages((prev) => mergeChatMessages(prev, messages))
      })
      .catch(() => {
        // The socket also replays persisted messages when it connects.
      })
    return () => {
      active = false
      client.disconnect()
      clientRef.current = null
    }
  }, [roomId, djName, callApi])

  // Auto-scroll to bottom as new messages arrive or typing changes
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isDjTyping, suggestion])

  const handleSend = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = draftText.trim()
    if (!trimmed || !clientRef.current) return
    const sent = clientRef.current.send(trimmed)
    if (sent) {
      setDraftText('')
    }
  }

  const handleMentionClick = () => {
    setDraftText((prev) => appendDjMention(prev, djName))
    inputRef.current?.focus()
  }

  // A song from a DJ list: confirmed on Spotify, then added to the end of
  // Coming up (the host's as a DJ pick, a guest's as their request).
  const addListedSong = async (song: DjListSong): Promise<boolean> => {
    const named = `"${song.title}" by ${song.artist}`
    try {
      const { track } = await callApi<{ track: ResolvedSpotifyTrack | null }>(
        'spotify/resolve',
        room.id,
        song,
      )
      if (!track) {
        onStatus?.(`Couldn't find ${named} on Spotify.`)
        return false
      }
      const updated = await addRequest(
        callApi,
        room,
        { ...track, provider: 'spotify' },
        { djPick: isHost },
      )
      onPartyUpdated?.(updated)
      onStatus?.(`Added ${named} to Coming up.`)
      return true
    } catch (err) {
      const { retryAfterMs, message } = err as Error & { retryAfterMs?: number }
      if (retryAfterMs) onSpotifyLimited?.(retryAfterMs)
      else onStatus?.(message || `Couldn't add ${named}.`)
      return false
    }
  }

  const handleActionCardClick = async (cardKey: string, card: DjChatActionCard) => {
    setCardStatusMap((prev) => ({ ...prev, [cardKey]: 'queuing' }))
    try {
      let updated: Party
      if (card.type === 'queue_suggestion' || card.type === 'cover_suggestion') {
        updated = await queueSuggestionAction(callApi, room, card, { djPick: isHost })
      } else {
        updated = await acceptRunningOrderAction(callApi, room, card, { djPick: isHost })
      }
      setCardStatusMap((prev) => ({ ...prev, [cardKey]: 'queued' }))
      if (onPartyUpdated && updated) {
        onPartyUpdated(updated)
      }
    } catch {
      setCardStatusMap((prev) => ({ ...prev, [cardKey]: 'failed' }))
    }
  }

  // The host's suggestion reads like any DJ message with a song list: the
  // DJ's words, then the song with its +, in its place in the conversation.
  const suggestionMessage = suggestion && (
    <div
      key={`suggestion:${suggestion.at}`}
      className="chat-message chat-message-dj"
      data-testid="dj-suggestion"
    >
      <div className="chat-message-header">
        <span className="chat-sender-name">{suggestion.dj}</span>
        <span className="dj-badge">DJ</span>
        <time className="chat-time">{formatChatTime(suggestion.at)}</time>
      </div>
      <div className="chat-text dj-text">
        <p>{suggestion.reason}</p>
        {suggestion.track && (
          <ul>
            <li className="song-item">
              {onQueueSuggestion && (
                <SongAddButton title={suggestion.track.title} onAdd={onQueueSuggestion} />
              )}
              <span>{suggestionSongLine(suggestion.track)}</span>
            </li>
          </ul>
        )}
      </div>
    </div>
  )
  const withSuggestion = (rendered: ReactNode[]): ReactNode[] => {
    if (!suggestion) return rendered
    const slot = suggestionSlot(messages, suggestion.at)
    return [...rendered.slice(0, slot), suggestionMessage, ...rendered.slice(slot)]
  }

  return (
    <aside className="chat-pane" aria-label="Room chat" data-testid="chat-pane">
      <div className="chat-pane-header">
        <h3>Room chat</h3>
        <span
          className="chat-presence"
          title={`${humansPresent} participant${humansPresent === 1 ? '' : 's'} connected`}
        >
          <i className={`presence-dot ${status === 'connected' ? 'online' : 'connecting'}`} />
          {humansPresent} online
        </span>
      </div>

      <div
        className="chat-pane-messages"
        role="log"
        aria-live="polite"
        aria-label="Party chat stream"
      >
        {messages.length === 0 && !suggestion ? (
          <p className="chat-empty">No messages yet. Say hello or mention @{djName}!</p>
        ) : (
          withSuggestion(
            messages.map((msg) => {
              const attr = getSenderAttribution(msg)
              return (
                <div
                  key={msg.id}
                  className={`chat-message chat-message-${msg.sender}`}
                  data-testid={`chat-message-${msg.id}`}
                >
                  <div className="chat-message-header">
                    <span className="chat-sender-name">{attr.displayName}</span>
                    {attr.badge && <span className="dj-badge">{attr.badge}</span>}
                    <time className="chat-time">{formatChatTime(msg.createdAt)}</time>
                  </div>
                  {msg.sender === 'dj' ? (
                    <DjText text={msg.text} onAdd={addListedSong} />
                  ) : (
                    <p className="chat-text">{msg.text}</p>
                  )}
                  {msg.actionCard && (
                    <div className="chat-action-card" data-testid="chat-action-card">
                      {msg.actionCard.type === 'queue_suggestion' ? (
                        <>
                          <span className="action-card-label">DJ Suggestion</span>
                          <div className="action-card-track">
                            <strong>{msg.actionCard.track.title}</strong>
                            <span className="action-card-artist">
                              {msg.actionCard.track.artist}
                            </span>
                          </div>
                          {msg.actionCard.reason && (
                            <small className="action-card-reason">{msg.actionCard.reason}</small>
                          )}
                          <ActionCardButton
                            status={cardStatusMap[msg.id]}
                            activeLabel="Queue suggestion"
                            pendingLabel="Queuing…"
                            completedLabel="Queued"
                            onClick={() => handleActionCardClick(msg.id, msg.actionCard!)}
                          />
                        </>
                      ) : msg.actionCard.type === 'cover_suggestion' ? (
                        <>
                          <span className="action-card-label">DJ Cover Pick</span>
                          <div className="action-card-track">
                            <strong>{msg.actionCard.track.title}</strong>
                            <span className="action-card-artist">
                              {msg.actionCard.track.artist}
                            </span>
                          </div>
                          {msg.actionCard.original && (
                            <small className="action-card-reason">
                              Originally by {msg.actionCard.original.artist}
                              {msg.actionCard.original.year
                                ? ` (${msg.actionCard.original.year})`
                                : ''}
                            </small>
                          )}
                          {isHost && (
                            <ActionCardButton
                              status={cardStatusMap[msg.id]}
                              activeLabel="Queue cover"
                              pendingLabel="Queuing…"
                              completedLabel="Queued"
                              onClick={() => handleActionCardClick(msg.id, msg.actionCard!)}
                            />
                          )}
                        </>
                      ) : (
                        <>
                          <span className="action-card-label">Running Order</span>
                          <ul className="action-card-running-order">
                            {msg.actionCard.tracks.map((t, idx) => (
                              <li key={t.id || idx}>
                                <strong>{t.title}</strong> · {t.artist}
                              </li>
                            ))}
                          </ul>
                          {msg.actionCard.reason && (
                            <small className="action-card-reason">{msg.actionCard.reason}</small>
                          )}
                          <ActionCardButton
                            status={cardStatusMap[msg.id]}
                            activeLabel="Accept running order"
                            pendingLabel="Accepting…"
                            completedLabel="Running order accepted"
                            onClick={() => handleActionCardClick(msg.id, msg.actionCard!)}
                          />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            }),
          )
        )}
        {isDjTyping && (
          <div className="chat-typing-indicator" role="status" aria-live="polite">
            <span className="typing-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="typing-text">{djName} is typing…</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <form className="chat-input-form" onSubmit={handleSend}>
        <div className="chat-input-toolbar">
          <button
            type="button"
            className="mention-affordance"
            aria-label={`Mention @${djName}`}
            onClick={handleMentionClick}
          >
            Mention @{djName}
          </button>
          {status === 'reconnecting' && (
            <span className="chat-reconnecting-status" role="status">
              Reconnecting…
            </span>
          )}
          {toolbarEnd && <div className="chat-toolbar-end">{toolbarEnd}</div>}
        </div>
        <div className="chat-input-row">
          <input
            ref={inputRef}
            type="text"
            className="chat-input"
            placeholder={`Message party or mention @${djName}…`}
            aria-label="Chat message"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            maxLength={MAX_CHAT_MESSAGE_LENGTH}
          />
          <button
            type="submit"
            className="chat-send-button play"
            disabled={!draftText.trim() || status !== 'connected'}
          >
            Send
          </button>
        </div>
      </form>
    </aside>
  )
}
