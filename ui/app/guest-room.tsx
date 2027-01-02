'use client'
import { useEffect, useState, useRef } from 'react'
import { GUEST_POLL_MS, guestPath, type Party, type ResolveTrackInput } from '@encore/contracts'
import { ChatPane } from './chat-pane'

type Snapshot = { room: Party; name: string }
type Props = { guestId: string; roomId: string; onEnd: (left: boolean) => void }

export function GuestRoom({ guestId, roomId, onEnd }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [notice, setNotice] = useState('')
  const [offline, setOffline] = useState(false)
  const end = useRef(onEnd)
  useEffect(() => {
    end.current = onEnd
  }, [onEnd])

  function update(next: Snapshot) {
    setSnapshot((prev) => (prev && prev.room.revision > next.room.revision ? prev : next))
  }

  useEffect(() => {
    const controller = new AbortController()
    const poll = async () => {
      try {
        const res = await fetch(guestPath(guestId, 'room', roomId), { signal: controller.signal })
        if ([401, 403, 404].includes(res.status)) return end.current(false)
        if (!res.ok) throw new Error()
        const data = (await res.json()) as Snapshot
        if (!controller.signal.aborted) {
          update(data)
          setOffline(false)
        }
      } catch {
        if (!controller.signal.aborted) setOffline(true)
      }
    }
    void poll()
    const timer = setInterval(poll, GUEST_POLL_MS)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [guestId, roomId])

  async function submit(song?: ResolveTrackInput) {
    try {
      const body = song
        ? { title: song.title, artist: song.artist, revision: snapshot?.room.revision }
        : {}
      const response = await fetch(guestPath(guestId, song ? 'requests' : 'leave', roomId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if ([401, 403, 404].includes(response.status)) {
        onEnd(false)
        return false
      }
      if (!response.ok) {
        setNotice((await response.json()).error)
        return false
      }
      if (!song) onEnd(true)
      else {
        update(await response.json())
        setNotice('Added ' + song.title + ' to Coming up.')
      }
      return true
    } catch {
      setNotice(
        song
          ? 'Could not confirm your request. Check Coming up before trying again.'
          : 'Could not leave the party. Please try again.',
      )
      return false
    }
  }
  const room = snapshot?.room
  const playing = room?.currentTrack
  return (
    <main className="guest-room">
      <header>
        <img src="/brand/encore-horizontal.svg" alt="encore" width={112} height={31} />
        <button className="pill" onClick={() => void submit()}>
          Leave party
        </button>
      </header>
      <div role="status">
        {offline ? 'Reconnecting to the room…' : notice || (!room ? 'Opening the room…' : '')}
      </div>
      {room && (
        <div className="guest-layout">
          <section aria-label="Room music">
            <h1>{room.dj}</h1>
            <p>
              {playing ? (
                <>
                  Now playing <strong>{playing.title}</strong> by {playing.artist}
                </>
              ) : (
                'Waiting for the first song'
              )}
            </p>
            <details>
              <summary>Coming up ({room.requestTracks.length})</summary>
              {room.requestTracks.length ? (
                <ol>
                  {room.requestTracks.map((track) => (
                    <li key={track.id}>
                      <strong>{track.title}</strong> · {track.artist}
                    </li>
                  ))}
                </ol>
              ) : (
                <p>Ask the DJ for a song in chat, then tap + to request it.</p>
              )}
            </details>
            <small>Chatting as {snapshot.name}</small>
          </section>
          <ChatPane key={room.dj} room={room} namedGuest={{ id: guestId, request: submit }} />
        </div>
      )}
    </main>
  )
}
