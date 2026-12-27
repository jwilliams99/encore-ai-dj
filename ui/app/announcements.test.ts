import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatAnnouncement,
  playAnnouncement,
  cancelAnnouncement,
  executeQueueTransition,
  type MockSpeechSynthesis,
  type MockSpeechSynthesisUtterance,
} from './announcements.ts'

class FakeUtterance implements MockSpeechSynthesisUtterance {
  text: string
  onend: (() => void) | null = null
  onerror: ((error: unknown) => void) | null = null

  constructor(text: string) {
    this.text = text
  }
}

class FakeSpeechSynthesis implements MockSpeechSynthesis {
  spoken: FakeUtterance[] = []
  cancelled = 0

  cancel(): void {
    this.cancelled += 1
  }

  speak(utterance: MockSpeechSynthesisUtterance): void {
    this.spoken.push(utterance as FakeUtterance)
  }
}

test('formatAnnouncement formats DJ attribution and announcement text including title when present', () => {
  const withTitle = formatAnnouncement({
    dj: 'Rusty',
    title: 'Sun Room',
    reason: 'Builds from your shared ListenBrainz evidence.',
  })
  assert.equal(
    withTitle,
    'Rusty announcing Sun Room: Builds from your shared ListenBrainz evidence.',
  )

  const withoutTitle = formatAnnouncement({
    dj: 'Gigi',
    reason: 'Genre continuity selection.',
  })
  assert.equal(withoutTitle, 'Gigi: Genre continuity selection.')
})

test('playAnnouncement synthesises speech and resolves after onend when voice is enabled', async () => {
  const synth = new FakeSpeechSynthesis()
  let speechFinished = false

  const promise = playAnnouncement({
    text: 'Rusty: Next up is Sun Room.',
    voiceEnabled: true,
    speechSynthesis: synth,
    utteranceFactory: (text) => new FakeUtterance(text),
  })

  assert.equal(synth.cancelled, 1, 'Cancels prior speech before speaking')
  assert.equal(synth.spoken.length, 1, 'Speaks new utterance')
  assert.equal(synth.spoken[0].text, 'Rusty: Next up is Sun Room.')
  assert.equal(speechFinished, false, 'Playback must wait for announcement to complete')

  // Simulate browser speech ending
  synth.spoken[0].onend?.()
  speechFinished = true

  const result = await promise
  assert.equal(result.spoken, true)
  assert.equal(result.cancelled, false)
  assert.equal(result.text, 'Rusty: Next up is Sun Room.')
})

test('playAnnouncement silences speech and resolves immediately when voice-off toggle is active', async () => {
  const synth = new FakeSpeechSynthesis()

  const result = await playAnnouncement({
    text: 'Gigi: Playing deep cut.',
    voiceEnabled: false,
    speechSynthesis: synth,
    utteranceFactory: (text) => new FakeUtterance(text),
  })

  assert.equal(synth.cancelled, 1, 'Cancels ongoing speech when voice is toggled off')
  assert.equal(synth.spoken.length, 0, 'Does not speak when voice is disabled')
  assert.equal(result.spoken, false)
  assert.equal(result.cancelled, false)
  assert.equal(result.text, 'Gigi: Playing deep cut.')
})

test('playAnnouncement handles utterance error as degraded speech without cancelling track playback', async () => {
  const synth = new FakeSpeechSynthesis()

  const promise = playAnnouncement({
    text: 'Vex: Vibe check.',
    voiceEnabled: true,
    speechSynthesis: synth,
    utteranceFactory: (text) => new FakeUtterance(text),
  })

  synth.spoken[0].onerror?.(new Error('Audio synthesis error'))

  const result = await promise
  assert.equal(result.spoken, false)
  assert.equal(result.cancelled, false)
})

test('playAnnouncement treats synthesis-failed and audio-busy as degraded speech', async () => {
  for (const code of ['synthesis-failed', 'audio-busy'] as const) {
    const synth = new FakeSpeechSynthesis()
    const promise = playAnnouncement({
      text: `Rusty: ${code}`,
      voiceEnabled: true,
      speechSynthesis: synth,
      utteranceFactory: (text) => new FakeUtterance(text),
    })
    synth.spoken[0].onerror?.({ error: code })
    const result = await promise
    assert.equal(result.spoken, false, code)
    assert.equal(result.cancelled, false, code)
  }
})

test('playAnnouncement treats interrupted and canceled as explicit cancellation', async () => {
  for (const code of ['interrupted', 'canceled'] as const) {
    const synth = new FakeSpeechSynthesis()
    const promise = playAnnouncement({
      text: `Rusty: ${code}`,
      voiceEnabled: true,
      speechSynthesis: synth,
      utteranceFactory: (text) => new FakeUtterance(text),
    })
    synth.spoken[0].onerror?.({ error: code })
    const result = await promise
    assert.equal(result.spoken, false, code)
    assert.equal(result.cancelled, true, code)
  }
})

test('cancelAnnouncement stops speech synthesis', () => {
  const synth = new FakeSpeechSynthesis()
  cancelAnnouncement(synth)
  assert.equal(synth.cancelled, 1)
})

test('playAnnouncement times out as degraded speech without cancelling track playback', async () => {
  const synth = new FakeSpeechSynthesis()
  const promise = playAnnouncement({
    text: 'Rusty: Lengthy announcement.',
    voiceEnabled: true,
    speechSynthesis: synth,
    utteranceFactory: (text) => new FakeUtterance(text),
    timeoutMs: 10,
  })

  const result = await promise
  assert.equal(result.spoken, false)
  assert.equal(result.cancelled, false)
  assert.equal(synth.cancelled, 2, 'Must call cancel on timeout to silence speech')
  assert.equal(synth.spoken[0].onend, null, 'Must detach onend handler on timeout')
})

test('executeQueueTransition stops prior audio before announcement and preserves new playback stop handle without premature silencing', async () => {
  const callOrder: string[] = []
  let previewAudioStopped = false

  const result = await executeQueueTransition({
    announcementText: 'Rusty announcing Sun Room: Great song.',
    voiceEnabled: true,
    stopPriorAudio: () => {
      callOrder.push('stopPriorAudio')
    },
    playAnnouncement: async () => {
      callOrder.push('playAnnouncement')
      return { cancelled: false }
    },
    changeTrack: async () => {
      callOrder.push('changeTrack')
    },
    initiatePlayback: async () => {
      callOrder.push('initiatePlayback')
      return {
        label: 'Playing Spotify Audio Preview Clip (30s fallback)',
        stop: () => {
          previewAudioStopped = true
        },
      }
    },
    isStale: () => false,
    onStatus: (status) => {
      callOrder.push(`status:${status}`)
    },
  })

  assert.equal(result.success, true)
  assert.equal(
    previewAudioStopped,
    false,
    'Preview audio stop handle must NOT be invoked by the queue transition',
  )
  assert.ok(result.stopHandle, 'Stop handle must be preserved for subsequent user stop/change')
  assert.deepEqual(callOrder, [
    'stopPriorAudio',
    'playAnnouncement',
    'changeTrack',
    'initiatePlayback',
    'status:Playing Spotify Audio Preview Clip (30s fallback)',
  ])
})

test('executeQueueTransition clears status and aborts before track change or playback when announcement is cancelled', async () => {
  const callOrder: string[] = []

  const result = await executeQueueTransition({
    announcementText: 'Rusty announcing Sun Room: Great song.',
    voiceEnabled: true,
    stopPriorAudio: () => {
      callOrder.push('stopPriorAudio')
    },
    playAnnouncement: async () => {
      callOrder.push('playAnnouncement')
      return { cancelled: true }
    },
    changeTrack: async () => {
      callOrder.push('changeTrack')
    },
    initiatePlayback: async () => {
      callOrder.push('initiatePlayback')
      return { label: 'Playing' }
    },
    isStale: () => false,
    onStatus: (status) => {
      callOrder.push(`status:${status}`)
    },
  })

  assert.equal(result.success, false)
  assert.deepEqual(callOrder, ['stopPriorAudio', 'playAnnouncement', 'status:'])
})

test('executeQueueTransition still initiates playback when announcement fails or times out as degraded speech', async () => {
  const callOrder: string[] = []

  const result = await executeQueueTransition({
    announcementText: 'Rusty announcing Sun Room: Great song.',
    voiceEnabled: true,
    stopPriorAudio: () => {
      callOrder.push('stopPriorAudio')
    },
    playAnnouncement: async () => {
      callOrder.push('playAnnouncement')
      // TTS error/timeout: spoken false, cancelled false — queue must continue.
      return { cancelled: false }
    },
    changeTrack: async () => {
      callOrder.push('changeTrack')
    },
    initiatePlayback: async () => {
      callOrder.push('initiatePlayback')
      return { label: 'Playing via Spotify Web Playback (Premium)' }
    },
    isStale: () => false,
    onStatus: (status) => {
      callOrder.push(`status:${status}`)
    },
  })

  assert.equal(result.success, true)
  assert.deepEqual(callOrder, [
    'stopPriorAudio',
    'playAnnouncement',
    'changeTrack',
    'initiatePlayback',
    'status:Playing via Spotify Web Playback (Premium)',
  ])
})

test('executeQueueTransition aborts when real playAnnouncement reports canceled error', async () => {
  const synth = new FakeSpeechSynthesis()
  const callOrder: string[] = []

  const transition = executeQueueTransition({
    announcementText: 'Rusty announcing Sun Room: Great song.',
    voiceEnabled: true,
    stopPriorAudio: () => {
      callOrder.push('stopPriorAudio')
    },
    playAnnouncement: (opts) => {
      callOrder.push('playAnnouncement')
      const promise = playAnnouncement({
        ...opts,
        speechSynthesis: synth,
        utteranceFactory: (text) => new FakeUtterance(text),
      })
      queueMicrotask(() => synth.spoken[0]?.onerror?.({ error: 'canceled' }))
      return promise
    },
    changeTrack: async () => {
      callOrder.push('changeTrack')
    },
    initiatePlayback: async () => {
      callOrder.push('initiatePlayback')
      return { label: 'Playing' }
    },
    isStale: () => false,
    onStatus: (status) => {
      callOrder.push(`status:${status}`)
    },
  })

  const result = await transition
  assert.equal(result.success, false)
  assert.deepEqual(callOrder, ['stopPriorAudio', 'playAnnouncement', 'status:'])
})

test('executeQueueTransition continues when real playAnnouncement reports synthesis-failed', async () => {
  const synth = new FakeSpeechSynthesis()
  const callOrder: string[] = []

  const transition = executeQueueTransition({
    announcementText: 'Rusty announcing Sun Room: Great song.',
    voiceEnabled: true,
    stopPriorAudio: () => {
      callOrder.push('stopPriorAudio')
    },
    playAnnouncement: (opts) => {
      callOrder.push('playAnnouncement')
      const promise = playAnnouncement({
        ...opts,
        speechSynthesis: synth,
        utteranceFactory: (text) => new FakeUtterance(text),
      })
      queueMicrotask(() => synth.spoken[0]?.onerror?.({ error: 'synthesis-failed' }))
      return promise
    },
    changeTrack: async () => {
      callOrder.push('changeTrack')
    },
    initiatePlayback: async () => {
      callOrder.push('initiatePlayback')
      return { label: 'Playing via Spotify Web Playback (Premium)' }
    },
    isStale: () => false,
    onStatus: (status) => {
      callOrder.push(`status:${status}`)
    },
  })

  const result = await transition
  assert.equal(result.success, true)
  assert.deepEqual(callOrder, [
    'stopPriorAudio',
    'playAnnouncement',
    'changeTrack',
    'initiatePlayback',
    'status:Playing via Spotify Web Playback (Premium)',
  ])
})
