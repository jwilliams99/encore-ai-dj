// The seven bars run from bass to treble. Each shows the strongest FFT bin
// in its own range, on the same fixed decibel scale even in a quiet passage.
const EDGES_HZ = [20, 100, 250, 500, 1000, 2000, 5000, 20000]

export function followSpectrum(context, master, current, draw) {
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  analyser.minDecibels = -82
  analyser.maxDecibels = -28
  analyser.smoothingTimeConstant = 0.45
  // A separate tap leaves the single path to the speakers intact. Each
  // playback gets a fresh window so the last DJ's samples cannot bleed in.
  master.connect(analyser)
  const bins = new Uint8Array(analyser.frequencyBinCount)
  const bars = new Uint8Array(EDGES_HZ.length - 1)
  const hzPerBin = context.sampleRate / analyser.fftSize
  const edges = EDGES_HZ.map((hz) => Math.min(bins.length, Math.ceil(hz / hzPerBin)))
  const frame = () => {
    if (!current()) {
      master.disconnect(analyser)
      return
    }
    analyser.getByteFrequencyData(bins)
    bars.fill(0)
    for (let band = 0; band < bars.length; band++) {
      for (let bin = edges[band]; bin < edges[band + 1]; bin++)
        bars[band] = Math.max(bars[band], bins[bin])
    }
    draw(bars)
    window.requestAnimationFrame(frame)
  }
  window.requestAnimationFrame(frame)
}
