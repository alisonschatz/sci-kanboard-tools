/**
 * ASR offscreen: transcreve o desafio de áudio do reCAPTCHA com Vosk (WASM).
 *
 * Modelo: vosk-model-small-en-us-0.15 (~41 MB). Ordem de obtenção:
 *   1. cópia empacotada em assets/vosk/ (padrão);
 *   2. cache do navegador (download anterior);
 *   3. download único de ccoreilly.github.io/vosk-browser (fica em cache).
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;

  const hasRuntime = typeof chrome !== 'undefined' && !!chrome.runtime?.getURL;
  // URL absoluta: quem busca o modelo é o worker, que resolve caminhos
  // relativos contra a própria URL, não contra a página.
  const MODEL_LOCAL = hasRuntime
    ? chrome.runtime.getURL('assets/vosk/vosk-model-small-en-us-0.15.tar.gz')
    : new URL('../assets/vosk/vosk-model-small-en-us-0.15.tar.gz', location.href).href;
  const MODEL_REMOTE = 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz';
  const CACHE_NAME = 'skt-vosk-model';
  const SAMPLE_RATE = 16000;
  const TRANSCRIBE_TIMEOUT_MS = 45000;

  let modelPromise = null;

  async function resolveModelUrl() {
    try {
      const local = await fetch(MODEL_LOCAL, { method: 'HEAD' });
      if (local.ok) return MODEL_LOCAL;
    } catch (e) { /* arquivo não empacotado: cai no cache/download */ }

    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(MODEL_REMOTE);
    if (hit) return URL.createObjectURL(await hit.blob());

    const res = await fetch(MODEL_REMOTE);
    if (!res.ok) throw new Error(`model-download-${res.status}`);
    await cache.put(MODEL_REMOTE, res.clone());
    return URL.createObjectURL(await res.blob());
  }

  function loadModel() {
    if (!modelPromise) {
      modelPromise = (async () => {
        const url = await resolveModelUrl();
        return Vosk.createModel(url, -1);
      })();
      modelPromise.catch(() => { modelPromise = null; });
    }
    return modelPromise;
  }

  function base64ToBuffer(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /** MP3 → PCM mono 16 kHz (o formato que o modelo espera), sem ffmpeg. */
  async function decodeToPcm(buffer) {
    const audioCtx = new AudioContext();
    try {
      const decoded = await audioCtx.decodeAudioData(buffer);
      const frames = Math.max(1, Math.ceil(decoded.duration * SAMPLE_RATE));
      const off = new OfflineAudioContext(1, frames, SAMPLE_RATE);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.connect(off.destination);
      src.start();
      const rendered = await off.startRendering();
      return rendered.getChannelData(0);
    } finally {
      audioCtx.close().catch(() => { });
    }
  }

  function recognize(model, pcm) {
    return new Promise((resolve, reject) => {
      const recognizer = new model.KaldiRecognizer(SAMPLE_RATE);
      const timer = setTimeout(() => {
        try { recognizer.remove(); } catch (e) { /* já removido */ }
        reject(new Error('asr-timeout'));
      }, TRANSCRIBE_TIMEOUT_MS);
      recognizer.on('result', (msg) => {
        clearTimeout(timer);
        try { recognizer.remove(); } catch (e) { /* já removido */ }
        resolve(String(msg?.result?.text || '').trim());
      });
      try {
        recognizer.acceptWaveformFloat(pcm, SAMPLE_RATE);
        recognizer.retrieveFinalResult();
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  async function transcribe(base64) {
    const [model, pcm] = await Promise.all([loadModel(), decodeToPcm(base64ToBuffer(base64))]);
    return recognize(model, pcm);
  }

  // Teste fora da extensão (página HTTP comum): expõe ganchos em window.__asr.
  if (!hasRuntime) {
    window.__asr = { warmup: () => loadModel().then(() => true), transcribe };
    return;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action === Message.asrWarmup) {
      loadModel().then(
        () => sendResponse({ ok: true }),
        (error) => sendResponse({ ok: false, error: String(error?.message || error) }),
      );
      return true;
    }
    if (msg?.action === Message.asrTranscribe) {
      transcribe(msg.audio || '').then(
        (text) => sendResponse({ ok: true, text }),
        (error) => sendResponse({ ok: false, error: String(error?.message || error) }),
      );
      return true;
    }
    return false;
  });
})();
