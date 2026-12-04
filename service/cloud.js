// Conexão com o serviço da equipe na Cloudflare (servidor/).
//
// O serviço guarda o token do Kanboard (criptografado), pausa os cronômetros no fim
// do expediente mesmo com o navegador fechado e guarda os modelos pessoais de cada
// pessoa. Aqui ficam o cadastro, o envio do horário e do "Iniciar/Encerrar expediente",
// a leitura das pausas que o serviço fez e a sincronização dos modelos pessoais.
// Todo o contato com o serviço, menos os modelos padrão (service/snippets.js), passa por aqui.

import "../shared/messages.js";
import "../shared/crypto.js";
import "../shared/snippet-library.js";
import { SERVICE_URL } from "../shared/service-config.js";
import { SETTINGS_KEY, getSettings } from "./monitor/config.js";
import { getCreds } from "./monitor/api.js";
import { addPausesFromService } from "./monitor/index.js";

const Message = globalThis.SKTMessage;

const STATE_KEY = "cloudState";
const OVERRIDE_KEY = "monitorWorkOverride";
const ALARM = "cloudSync";
const SYNC_MINUTES = 5;
const TIMEOUT_MS = 15000;
const DAY = 86_400_000;
const LIBRARY_KEY = "snippetLibrary";
const Library = globalThis.SCILibrary;

let inflight = null;

export const cloudAvailable = () => Boolean(SERVICE_URL);
const baseUrl = () => SERVICE_URL.replace(/\/+$/, "");

// ── Estado local ─────────────────────────────────────────────────────────
// { key (criptografada), user, userId, name, connectedAt, lastSync, lastError,
//   dirtyConfig, dirtyOverride, seenPauseAt, lastPause }

async function loadState() {
  const { [STATE_KEY]: state } = await chrome.storage.local.get(STATE_KEY);
  return state ?? {};
}

async function saveState(patch) {
  const state = { ...(await loadState()), ...patch };
  await chrome.storage.local.set({ [STATE_KEY]: state });
  return state;
}

async function deviceKey(state) {
  if (!state.key) return "";
  return SKTCrypto.isEncrypted(state.key) ? (await SKTCrypto.decryptText(state.key)) || "" : state.key;
}

// ── HTTP ─────────────────────────────────────────────────────────────────

async function call(method, path, { body, key } = {}) {
  let res;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(e?.name === "TimeoutError" ? "O serviço da equipe demorou demais para responder." : "Sem conexão com o serviço da equipe.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw Object.assign(new Error(data.erro || `O serviço respondeu com erro ${res.status}.`), { status: res.status });
  }
  return data;
}

// ── O que é enviado ──────────────────────────────────────────────────────

async function configPayload() {
  const cfg = await getSettings();
  return {
    enabled: cfg.enabled,
    autoPause: cfg.autoPause,
    days: cfg.days,
    workIntervals: cfg.workIntervals,
    sprintIds: cfg.sprintIds,
    myName: cfg.myName,
    workingColumnPattern: cfg.workingColumnPattern,
    pausedColumnPattern: cfg.pausedColumnPattern,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

async function overridePayload() {
  const { [OVERRIDE_KEY]: o } = await chrome.storage.local.get(OVERRIDE_KEY);
  return o?.mode && o.until > Date.now() ? o : null;
}

// ── Modelos pessoais ─────────────────────────────────────────────────────
// Documento único por pessoa ({ custom, overrides, hidden }). Vale a alteração mais
// recente; na primeira sincronização de um navegador, o que já existia aqui e no
// serviço é somado, para ninguém perder modelos.

async function libraryHash(lib) {
  const data = new TextEncoder().encode(JSON.stringify(Library.normalize(lib)));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isEmptyLibrary = (lib) => !lib.custom.length && !Object.keys(lib.overrides).length && !lib.hidden.length;

/** Soma duas bibliotecas: modelos próprios por id e atalho, edições por padrão, ocultos juntos. */
function mergeLibraries(a, b) {
  const left = Library.normalize(a);
  const right = Library.normalize(b);
  const custom = [...left.custom];
  for (const item of right.custom) {
    const same = custom.findIndex((c) => c.id === item.id || c.trigger === item.trigger);
    if (same < 0) custom.push(item);
    else if (String(item.updatedAt) > String(custom[same].updatedAt)) custom[same] = item;
  }
  const overrides = { ...right.overrides };
  for (const [key, over] of Object.entries(left.overrides)) {
    if (!overrides[key] || String(over.updatedAt) >= String(overrides[key].updatedAt)) overrides[key] = over;
  }
  return Library.normalize({ custom, overrides, hidden: [...new Set([...left.hidden, ...right.hidden])] });
}

/** Grava a biblioteca vinda do serviço sem que a gravação conte como alteração local. */
async function applyRemoteLibrary(lib, at) {
  const clean = Library.normalize(lib);
  await saveState({ libraryHash: await libraryHash(clean), libraryRemoteAt: at, dirtyLibrary: false });
  await chrome.storage.local.set({ [LIBRARY_KEY]: clean });
}

async function pushLibrary(key, lib, at) {
  const clean = Library.normalize(lib);
  const data = await call("PUT", "/v1/modelos/meus", { key, body: { biblioteca: clean, atualizadoEm: at } });
  await saveState({ libraryHash: await libraryHash(clean), libraryRemoteAt: data.atualizadoEm, dirtyLibrary: false });
}

async function syncLibrary(key) {
  let state = await loadState();
  const remote = await call("GET", "/v1/modelos/meus", { key });
  const { [LIBRARY_KEY]: stored } = await chrome.storage.local.get(LIBRARY_KEY);
  const local = Library.normalize(stored);
  const remoteLib = remote.biblioteca ? Library.normalize(remote.biblioteca) : null;
  const firstSync = state.libraryRemoteAt === undefined;

  if (firstSync) {
    if (remoteLib && !isEmptyLibrary(local)) {
      const merged = mergeLibraries(local, remoteLib);
      await applyRemoteLibrary(merged, remote.atualizadoEm);
      return pushLibrary(key, merged, Date.now());
    }
    if (remoteLib) return applyRemoteLibrary(remoteLib, remote.atualizadoEm);
    if (!isEmptyLibrary(local)) return pushLibrary(key, local, Date.now());
    return saveState({ libraryRemoteAt: 0, libraryHash: await libraryHash(local) });
  }

  if (state.dirtyLibrary) {
    // Outro navegador salvou depois da alteração feita aqui: vale a dele.
    if (remoteLib && remote.atualizadoEm > (state.libraryLocalAt ?? 0)) return applyRemoteLibrary(remoteLib, remote.atualizadoEm);
    try {
      return await pushLibrary(key, local, state.libraryLocalAt ?? Date.now());
    } catch (e) {
      if (e.status !== 409) throw e;
      const again = await call("GET", "/v1/modelos/meus", { key });
      return applyRemoteLibrary(again.biblioteca, again.atualizadoEm);
    }
  }

  if (remoteLib && remote.atualizadoEm > (state.libraryRemoteAt ?? 0)) return applyRemoteLibrary(remoteLib, remote.atualizadoEm);
  return state;
}

// ── Ações ────────────────────────────────────────────────────────────────

/** Cadastra esta extensão no serviço com o usuário e o token salvos nas configurações. */
async function connect() {
  const creds = await getCreds();
  if (!creds) throw new Error("Conecte a conta do Kanboard antes de ativar o serviço.");
  const data = await call("POST", "/v1/cadastro", {
    body: { usuario: creds.user, token: creds.token, config: await configPayload(), expediente: await overridePayload() },
  });
  return saveState({
    key: await SKTCrypto.encryptText(data.chave),
    user: creds.user,
    userId: String(data.usuario?.id ?? ""),
    name: data.usuario?.nome ?? "",
    connectedAt: Date.now(),
    lastError: "",
    dirtyConfig: false,
    dirtyOverride: false,
    seenPauseAt: Date.now(),
    libraryRemoteAt: undefined,
    dirtyLibrary: false,
  });
}

/** Apaga o cadastro e o token no serviço e esquece a chave local. */
async function removeRemote() {
  const state = await loadState();
  const key = await deviceKey(state);
  if (key) {
    try {
      await call("DELETE", "/v1/cadastro", { key });
    } catch (e) {
      if (e.status !== 401) throw e; // já não existia: segue
    }
  }
  await chrome.storage.local.remove(STATE_KEY);
}

/** Lê o que o serviço fez e envia o que mudou aqui. */
async function syncOnce() {
  if (!cloudAvailable()) return loadState();
  const cfg = await getSettings();
  if (!cfg.cloudEnabled) return loadState();
  if (!(await getCreds())) return saveState({ lastError: "Conta do Kanboard não conectada." });

  let state = await loadState();
  try {
    if (!state.key) state = await connect();
    let key = await deviceKey(state);
    const run = async () => {
      if (state.dirtyConfig) {
        await call("PUT", "/v1/config", { key, body: { config: await configPayload() } });
        state = await saveState({ dirtyConfig: false });
      }
      if (state.dirtyOverride) {
        await call("PUT", "/v1/expediente", { key, body: { expediente: await overridePayload() } });
        state = await saveState({ dirtyOverride: false });
      }
      return call("GET", "/v1/situacao", { key });
    };
    let info;
    try {
      info = await run();
    } catch (e) {
      // Cadastro apagado no serviço: cadastra de novo e tenta mais uma vez.
      if (e.status !== 401) throw e;
      state = await connect();
      key = await deviceKey(state);
      info = await run();
    }
    try {
      await syncLibrary(key);
    } catch (e) {
      console.warn("Modelos pessoais não sincronizaram:", e);
    }
    state = await loadState();
    const pause = info.ultimaPausa;
    if (pause?.at && pause.at > (state.seenPauseAt ?? 0) && Date.now() - pause.at < DAY) {
      await addPausesFromService(pause.itens, pause.at);
      state = await saveState({ seenPauseAt: pause.at });
    }
    return saveState({
      lastSync: Date.now(),
      lastError: info.ultimoErro || "",
      name: info.usuario?.nome ?? state.name,
      lastPause: pause ?? state.lastPause ?? null,
    });
  } catch (e) {
    return saveState({ lastError: String(e?.message ?? e) });
  }
}

export function syncCloud() {
  if (!inflight) inflight = syncOnce().finally(() => { inflight = null; });
  return inflight;
}

async function status() {
  const cfg = await getSettings();
  const state = await loadState();
  return {
    available: cloudAvailable(),
    enabled: cfg.cloudEnabled,
    connected: Boolean(state.key),
    name: state.name ?? "",
    connectedAt: state.connectedAt ?? 0,
    lastSync: state.lastSync ?? 0,
    lastError: state.lastError ?? "",
    lastPause: state.lastPause ?? null,
    pending: Boolean(state.dirtyConfig || state.dirtyOverride || state.dirtyLibrary),
    librarySynced: state.libraryRemoteAt !== undefined,
  };
}

// ── Registro ─────────────────────────────────────────────────────────────

/** Agenda a sincronização periódica (só cria o alarme se ainda não existir). */
export async function scheduleCloud() {
  if (!cloudAvailable()) return;
  const existing = await chrome.alarms.get(ALARM);
  if (!existing) await chrome.alarms.create(ALARM, { periodInMinutes: SYNC_MINUTES });
  syncCloud().catch(console.error);
}

export function registerCloud() {
  if (!cloudAvailable()) return;

  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) syncCloud().catch(console.error);
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "sync" && changes[SETTINGS_KEY]) {
      const before = changes[SETTINGS_KEY].oldValue?.cloudEnabled;
      const after = changes[SETTINGS_KEY].newValue?.cloudEnabled;
      if (before !== false && after === false) {
        removeRemote().catch(async (e) => saveState({ lastError: String(e?.message ?? e) }));
        return;
      }
      await saveState({ dirtyConfig: true });
      syncCloud();
    }
    if (area === "local" && changes[LIBRARY_KEY]) {
      const state = await loadState();
      if (!state.key) return;
      if ((await libraryHash(changes[LIBRARY_KEY].newValue)) === state.libraryHash) return; // veio do serviço
      await saveState({ dirtyLibrary: true, libraryLocalAt: Date.now() });
      syncCloud();
    }
    if (area === "local" && changes[OVERRIDE_KEY]) {
      await saveState({ dirtyOverride: true });
      syncCloud();
    }
    if (area === "local" && changes.kbCreds) {
      const state = await loadState();
      if (!state.key) return syncCloud();
      const creds = await getCreds();
      if (!creds) return;
      if (creds.user !== state.user) {
        // Outra conta: apaga o cadastro antigo e cadastra a nova.
        await removeRemote().catch(() => chrome.storage.local.remove(STATE_KEY));
        return syncCloud();
      }
      try {
        await call("PUT", "/v1/token", { key: await deviceKey(state), body: { token: creds.token } });
        await saveState({ lastError: "" });
      } catch (e) {
        await saveState({ lastError: String(e?.message ?? e) });
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.action) {
      case Message.cloudStatus:
        status().then(sendResponse);
        return true;
      case Message.cloudSync:
        syncCloud().then(status).then(sendResponse);
        return true;
      case Message.cloudRemove:
        removeRemote()
          .then(async () => {
            const { [SETTINGS_KEY]: saved = {} } = await chrome.storage.sync.get(SETTINGS_KEY);
            await chrome.storage.sync.set({ [SETTINGS_KEY]: { ...saved, cloudEnabled: false } });
            return status();
          })
          .then((s) => sendResponse({ ok: true, status: s }), (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }));
        return true;
      default:
        return false;
    }
  });
}
