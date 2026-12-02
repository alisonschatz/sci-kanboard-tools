// Resolvedor de reCAPTCHA v2 (checkbox) para a aba da Intranet.
//
// Fluxo inspirado no projeto PyPasser:
// clica no checkbox; se o Google abrir desafio, troca para o desafio de áudio,
// baixa o MP3, transcreve com Vosk (offscreen/asr.js) e envia a resposta,
// repetindo até esgotar as tentativas. A interação com os iframes acontece no
// content script content/recaptcha-solver.js.

import "../shared/messages.js";
import "../shared/platform.js";

const Message = globalThis.SKTMessage;

const FRAME_ANCHOR = /recaptcha\/(api2|enterprise)\/anchor/;
const FRAME_CHALLENGE = /recaptcha\/(api2|enterprise)\/bframe/;

const POLL_MS = 200;
const CHECKBOX_GRACE_MS = 2500;
const CHALLENGE_OPEN_MS = 5000;
const VERIFY_WAIT_MS = 5000;
const MAX_MP3_BYTES = 2_000_000;
const OFFSCREEN_URL = "offscreen/asr.html";
const ASR_CLOSE_ALARM = "asrOffscreenClose";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Comunicação com os iframes do reCAPTCHA ─────────────────────────────
async function sendToFrame(tabId, frameId, command, extra = {}) {
  return chrome.tabs.sendMessage(
    tabId,
    { action: Message.captchaFrame, command, ...extra },
    { frameId },
  );
}

async function findFrames(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  return {
    anchor: frames.find((f) => FRAME_ANCHOR.test(f.url || "")),
    challenge: frames.find((f) => FRAME_CHALLENGE.test(f.url || "")),
  };
}

async function anchorState(tabId, frameId) {
  try {
    return await sendToFrame(tabId, frameId, "state");
  } catch (e) {
    return null; // frame navegando: tenta de novo no próximo ciclo
  }
}

async function waitForChecked(tabId, frameId, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await anchorState(tabId, frameId);
    if (state?.checked) return true;
    await sleep(POLL_MS);
  }
  return false;
}

async function challengeState(tabId, frameId) {
  try {
    return await sendToFrame(tabId, frameId, "state");
  } catch (e) {
    return null;
  }
}

// ── Documento offscreen (Vosk) ───────────────────────────────────────────
let offscreenPromise = null;

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  if (!offscreenPromise) {
    const reasons = chrome.offscreen.Reason?.WORKERS ? ["WORKERS"] : ["DOM_PARSER"];
    offscreenPromise = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons,
        justification: "Transcrever o desafio de áudio do reCAPTCHA com o modelo Vosk (WASM) em um worker.",
      })
      .finally(() => { offscreenPromise = null; });
  }
  return offscreenPromise;
}

function scheduleOffscreenClose() {
  chrome.alarms.create(ASR_CLOSE_ALARM, { delayInMinutes: 2 });
}

// A transcrição usa o documento offscreen, que só o Chrome tem. Sem ele (Firefox),
// o login da Intranet segue o fluxo manual: a pessoa confirma o acesso na aba.
const supported = () => globalThis.SKTPlatform.features.offscreen;

export function registerCaptchaSolver() {
  if (!supported()) return;
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ASR_CLOSE_ALARM) {
      chrome.offscreen.closeDocument().catch(() => { });
    }
  });
}

// ── Áudio do desafio ─────────────────────────────────────────────────────
function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** Baixa o MP3 do desafio. Lança {blocked:true} se o Google devolveu bloqueio. */
async function fetchAudio(href) {
  const res = await fetch(href, { credentials: "omit", cache: "no-store" });
  if (!res.ok) {
    const err = new Error(`audio-http-${res.status}`);
    err.blocked = res.status === 429;
    throw err;
  }
  const buffer = await res.arrayBuffer();
  const head = new TextDecoder().decode(buffer.slice(0, 400)).toLowerCase();
  if (head.includes("<html") || head.includes("<!doctype") || head.includes("automated queries")) {
    const err = new Error("audio-blocked");
    err.blocked = true;
    throw err;
  }
  if (buffer.byteLength < 2000 || buffer.byteLength > MAX_MP3_BYTES) {
    throw new Error("audio-invalid");
  }
  return bufferToBase64(buffer);
}

// ── Fluxo principal ──────────────────────────────────────────────────────
/**
 * Tenta resolver o reCAPTCHA v2 da aba. Retorna:
 *   { solved: true, mode: 'checkbox' | 'audio', attempts }
 *   { solved: false, reason: 'no-captcha' | 'blocked' | 'asr-unavailable' | ... }
 */
export async function solveRecaptchaV2(tabId, { attempts = 3 } = {}) {
  if (!supported()) return { solved: false, reason: "unsupported" };
  const finish = (result) => {
    scheduleOffscreenClose();
    return result;
  };

  let { anchor, challenge } = await findFrames(tabId);
  if (!anchor) return finish({ solved: false, reason: "no-captcha" });

  // O modelo (~41 MB) leva alguns segundos para carregar: aquece em paralelo.
  const warmup = ensureOffscreen()
    .then(() => chrome.runtime.sendMessage({ action: Message.asrWarmup }))
    .then((r) => r ?? { ok: false, error: "no-response" })
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));

  try {
    await sendToFrame(tabId, anchor.frameId, "clickCheckbox");
  } catch (e) {
    return finish({ solved: false, reason: "checkbox-unavailable" });
  }

  // Com boa reputação de IP o checkbox passa direto.
  if (await waitForChecked(tabId, anchor.frameId, CHECKBOX_GRACE_MS)) {
    return finish({ solved: true, mode: "checkbox", attempts: 0 });
  }

  // ── Desafio ──
  if (!challenge) ({ challenge } = await findFrames(tabId));
  if (!challenge) return finish({ solved: false, reason: "no-challenge-frame" });

  const openedAt = Date.now();
  let state = null;
  while (Date.now() - openedAt < CHALLENGE_OPEN_MS) {
    state = await challengeState(tabId, challenge.frameId);
    if (!state || state.open || state.blocked) break;
    if (await anchorState(tabId, anchor.frameId).then((s) => s?.checked)) {
      return finish({ solved: true, mode: "checkbox", attempts: 0 });
    }
    await sleep(POLL_MS);
  }
  if (state?.blocked) return finish({ solved: false, reason: "blocked" });

  try {
    const switched = await sendToFrame(tabId, challenge.frameId, "switchAudio");
    if (switched?.error === "blocked") return finish({ solved: false, reason: "blocked" });
  } catch (e) {
    return finish({ solved: false, reason: "audio-unavailable" });
  }

  let lastError = "failed";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let link;
    try {
      link = await sendToFrame(tabId, challenge.frameId, "audioLink");
    } catch (e) {
      break; // frame sumiu: página navegou
    }
    if (link?.error === "blocked") return finish({ solved: false, reason: "blocked" });

    if (link?.href) {
      try {
        const mp3 = await fetchAudio(link.href);

        const warm = await warmup;
        if (!warm?.ok) return finish({ solved: false, reason: "asr-unavailable" });

        const tr = await chrome.runtime.sendMessage({ action: Message.asrTranscribe, audio: mp3 });
        const text = (tr?.text || "").trim();
        if (text) {
          await sendToFrame(tabId, challenge.frameId, "submitAnswer", { text }).catch(() => null);
          if (await waitForChecked(tabId, anchor.frameId, VERIFY_WAIT_MS)) {
            return finish({ solved: true, mode: "audio", attempts: attempt });
          }
          // "Multiple correct solutions required": o loop pega um áudio novo.
          lastError = "rejected";
        } else {
          lastError = "empty-transcript";
        }
      } catch (e) {
        if (e?.blocked) return finish({ solved: false, reason: "blocked" });
        lastError = String(e?.message || e);
      }
    }
    await sleep(400);
  }

  return finish({ solved: false, reason: lastError });
}
