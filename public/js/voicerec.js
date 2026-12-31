// =====================================================
// AI kade - simple voice recorder for customers (search + shopping list)
// Tap to start, tap again to stop. Stops by itself after maxMs.
//   const rec = await startVoice({ maxMs, onLevel });   rec.stop() → { mimeType, data } | rec.cancel()
// =====================================================
import { audioToWav } from "./media.js";

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export async function startVoice({ maxMs = 20000, onLevel = null, onAutoStop = null } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    throw new Error("Please allow the microphone to search by voice.");
  }
  const chunks = [];
  const recorder = new MediaRecorder(stream);
  recorder.ondataavailable = e => e.data.size && chunks.push(e.data);
  recorder.start();

  // Mic level for the animation
  let ctx = null, raf = 0;
  if (onLevel) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        onLevel(Math.min(1, peak / 64));
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch { /* no level, no problem */ }
  }

  let done = false;
  const finish = () => {
    done = true;
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    ctx?.close().catch(() => {});
    stream.getTracks().forEach(t => t.stop());
  };
  const stopped = () => new Promise(resolve => {
    if (recorder.state === "inactive") return resolve();
    recorder.onstop = resolve;
    recorder.stop();
  });
  const timer = setTimeout(() => { if (!done) onAutoStop?.(); }, maxMs);

  return {
    async stop() {
      if (done) return null;
      await stopped();
      finish();
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      try {
        return await audioToWav(blob);
      } catch (err) {
        if (err.code === "silent") throw new Error("I didn't hear anything. Tap the mic and speak again.");
        throw new Error("Could not read the recording. Please try again.");
      }
    },
    cancel() {
      if (done) return;
      stopped().finally(finish);
    }
  };
}
