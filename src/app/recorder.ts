export const MAX_SECONDS = 120;

export interface Recording { stop(): void; cancel(): void; level(): number }

/** Starts the microphone. `done` gets the audio when stopped, or after 2 minutes. */
export async function record(done: (audio: Blob, seconds: number) => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const type = ['audio/webm;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 48_000 });
  const context = new AudioContext();
  const meter = context.createAnalyser();
  meter.fftSize = 512;
  context.createMediaStreamSource(stream).connect(meter);
  const samples = new Float32Array(meter.fftSize);

  const chunks: Blob[] = [];
  let cancelled = false;
  const started = performance.now();
  const limit = setTimeout(() => stop(), MAX_SECONDS * 1000);
  const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = () => {
    clearTimeout(limit);
    stream.getTracks().forEach((t) => t.stop());
    void context.close();
    if (!cancelled) done(new Blob(chunks, { type: recorder.mimeType.split(';')[0] }), (performance.now() - started) / 1000);
  };
  recorder.start();
  return {
    stop,
    cancel() { cancelled = true; stop(); },
    level() {
      meter.getFloatTimeDomainData(samples);
      return Math.min(1, Math.sqrt(samples.reduce((n, s) => n + s * s, 0) / samples.length) * 6);
    },
  };
}
