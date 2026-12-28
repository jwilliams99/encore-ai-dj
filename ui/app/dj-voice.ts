// Plays a DJ announcement's voice clip over the music on the host's device.
// The clip was prepared before the song started, so fetching it is quick and
// the music never waits. The music is lowered (ducked) while the DJ talks and
// restored when the clip ends, fails or is stopped.

type AudioLike = {
  play(): Promise<void>
  pause(): void
  onended: ((event: Event) => unknown) | null
  onerror: ((event: Event | string) => unknown) | null
}

// The DJ's voice plays 20% louder than the clip itself (owner direction,
// 28 December 2026). An audio element can't go past full volume, so the boost
// runs through a Web Audio gain in the browser.
export const DJ_VOICE_GAIN = 1.2
// How long to wait for the browser to start its audio engine before playing
// the clip at its normal level instead.
export const DJ_VOICE_BOOST_WAIT_MS = 250

export type DjVoiceOptions = {
  duck: (lowered: boolean) => void
  // Routes the clip through a gain; the clip plays unboosted if this fails.
  boost?: (audio: AudioLike, gain: number) => Promise<void>
  fetcher?: typeof fetch
  createAudio?: (url: string) => AudioLike
  createUrl?: (blob: Blob) => string
  revokeUrl?: (url: string) => void
}

let current: { audio: AudioLike; finish: () => void } | null = null
let context: AudioContext | null = null

// Connects the clip to a gain on the page's audio engine. Skipped (so the clip
// plays at its own level) when the engine is unavailable or not yet allowed to
// run: a clip routed into a stopped engine would be silent.
async function webAudioBoost(audio: AudioLike, gain: number): Promise<void> {
  const Engine =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Engine) return
  context ??= new Engine()
  const engine = context
  if (engine.state !== 'running')
    await Promise.race([
      engine.resume().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, DJ_VOICE_BOOST_WAIT_MS)),
    ])
  if (engine.state !== 'running') return
  const level = engine.createGain()
  level.gain.value = gain
  engine
    .createMediaElementSource(audio as unknown as HTMLMediaElement)
    .connect(level)
    .connect(engine.destination)
}

export function isDjVoicePlaying(): boolean {
  return current !== null
}

/** Stops the DJ's voice, restoring the music volume. */
export function stopDjVoice(): void {
  if (!current) return
  const { audio, finish } = current
  audio.pause()
  finish()
}

/** Resolves true once the clip starts playing; false if it could not. */
export async function playDjVoice(src: string, options: DjVoiceOptions): Promise<boolean> {
  stopDjVoice()
  const fetcher = options.fetcher ?? fetch
  const createUrl = options.createUrl ?? ((blob: Blob) => URL.createObjectURL(blob))
  const revokeUrl = options.revokeUrl ?? ((url: string) => URL.revokeObjectURL(url))
  const createAudio = options.createAudio ?? ((url: string): AudioLike => new Audio(url))
  let blob: Blob
  try {
    const response = await fetcher(src)
    if (!response.ok) return false
    blob = await response.blob()
  } catch {
    return false
  }
  // A newer announcement may have started while this one downloaded.
  if (current) return false
  const url = createUrl(blob)
  const audio = createAudio(url)
  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    if (current?.audio === audio) current = null
    options.duck(false)
    revokeUrl(url)
  }
  current = { audio, finish }
  audio.onended = finish
  audio.onerror = finish
  options.duck(true)
  await (options.boost ?? webAudioBoost)(audio, DJ_VOICE_GAIN).catch(() => {})
  // Stopped or replaced while the boost was set up.
  if (current?.audio !== audio) return false
  try {
    await audio.play()
    return true
  } catch {
    finish()
    return false
  }
}
