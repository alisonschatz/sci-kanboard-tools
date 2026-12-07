// Conexão com o serviço da equipe na Cloudflare (servidor/).
//
// A conta do Kanboard é a identidade: com usuário e token salvos, a extensão se cadastra
// e tudo da pessoa fica no serviço (configurações, modelos pessoais e token criptografado).
// Em outro navegador, o mesmo token recupera tudo. O serviço também pausa os cronômetros
// no fim do expediente com o navegador fechado. A senha da Intranet nunca sai daqui.
// Todo o contato com o serviço, menos os modelos padrão (service/snippets.js), passa por aqui.

import "../shared/messages.js";
import "../shared/crypto.js";
import "../shared/snippet-library.js";
import { SERVICE_URL } from "../shared/service-config.js";
import { SETTINGS_KEY, getSettings } from "./monitor/config.js";
import { normalizeSettings } from "../shared/settings.js";
import { getCreds } from "./monitor/api.js";
import { addPausesFromService } from "./monitor/index.js";
import { marcarVersaoRecusada } from "./versao.js";
import { cabecalhosVersao } from "../shared/atualizacao.js";

const Message = globalThis.SKTMessage;

const STATE_KEY = "cloudState";
const OVERRIDE_KEY = "monitorWorkOverride";
const ALARM = "cloudSync";
const SYNC_MINUTES = 5;
const TIMEOUT_MS = 15000;
const DAY = 86_400_000;
const LIBRARY_KEY = "snippetLibrary";
const PROFILE_KEY = "userInfo";
const REQUEST_KEY = "kanboardRequestDefaults";
const INTRANET_KEY = "intranet";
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
        ...cabecalhosVersao(),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(e?.name === "TimeoutError" ? "O serviço da equipe não respondeu." : "Sem conexão com o serviço da equipe.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 426 && data.codigo === "versao-antiga") {
    await marcarVersaoRecusada(data.minima);
    throw Object.assign(new Error(data.erro || "Esta versão da extensão não é mais aceita."), { status: 426, code: "versao-antiga" });
  }
  if (!res.ok || data.ok === false) {
    throw Object.assign(new Error(data.erro || `O serviço respondeu com erro ${res.status}.`), { status: res.status });
  }
  return data;
}

/**
 * Chamada autenticada para outras partes da extensão (backlog). Conecta se ainda
 * não houver chave; sem conta do Kanboard, avisa.
 */
export async function serviceCall(method, path, body) {
  if (!cloudAvailable()) throw new Error("Serviço da equipe não configurado nesta extensão.");
  let key = await deviceKey(await loadState());
  if (!key) {
    if (!(await getCreds())) throw Object.assign(new Error("Conta do Kanboard não conectada."), { code: "sem-conta" });
    await syncOnce();
    key = await deviceKey(await loadState());
    if (!key) throw new Error((await loadState()).lastError || "Sem conexão com o serviço da equipe.");
  }
  return call(method, path, { key, body });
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

// ── Configurações da pessoa ──────────────────────────────────────────────
// Perfil, horário, avisos e dados da solicitação. Vale a alteração mais recente. Na
// primeira sincronização deste navegador, o que está na conta substitui o daqui.

const str = (v) => (typeof v === "string" ? v : "");

function normalizePrefs(p = {}) {
  const perfil = p.perfil ?? {};
  const req = p.solicitacao ?? {};
  return {
    settings: normalizeSettings(p.settings),
    perfil: { name: str(perfil.name), role: str(perfil.role), sector: str(perfil.sector) },
    solicitacao: Object.fromEntries(
      ["clienteId", "nomeSolicitante", "emailParaRetorno"].map((k) => [k, str(req[k])]).filter(([, v]) => v),
    ),
    intranet: { keepAlive: p.intranet?.keepAlive !== false, user: str(p.intranet?.user) },
  };
}

async function localPrefs() {
  const sync = await chrome.storage.sync.get(SETTINGS_KEY);
  const local = await chrome.storage.local.get([PROFILE_KEY, REQUEST_KEY, INTRANET_KEY]);
  return normalizePrefs({
    settings: sync[SETTINGS_KEY],
    perfil: local[PROFILE_KEY],
    solicitacao: local[REQUEST_KEY],
    intranet: local[INTRANET_KEY],
  });
}

async function prefsHash(prefs) {
  const data = new TextEncoder().encode(JSON.stringify(normalizePrefs(prefs)));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Grava as configurações vindas do serviço sem que a gravação conte como alteração local. */
async function applyRemotePrefs(remote, at) {
  const p = normalizePrefs(remote);
  await saveState({ prefsHash: await prefsHash(p), prefsRemoteAt: at, dirtyPrefs: false, prefsAppliedAt: Date.now() });
  const { [INTRANET_KEY]: intranet = {} } = await chrome.storage.local.get(INTRANET_KEY);
  await chrome.storage.local.set({
    [PROFILE_KEY]: p.perfil,
    [REQUEST_KEY]: p.solicitacao,
    [INTRANET_KEY]: { ...intranet, keepAlive: p.intranet.keepAlive, user: p.intranet.user }, // a senha fica
  });
  await chrome.storage.sync.set({ [SETTINGS_KEY]: p.settings });
}

async function pushPrefs(key, prefs, at) {
  const data = await call("PUT", "/v1/preferencias", { key, body: { preferencias: prefs, atualizadoEm: at } });
  await saveState({ prefsHash: await prefsHash(prefs), prefsRemoteAt: data.atualizadoEm, dirtyPrefs: false });
}

async function syncPrefs(key) {
  const state = await loadState();
  const remote = await call("GET", "/v1/preferencias", { key });
  const local = await localPrefs();

  if (state.prefsRemoteAt === undefined) {
    if (remote.preferencias) return applyRemotePrefs(remote.preferencias, remote.atualizadoEm);
    return pushPrefs(key, local, Date.now());
  }
  if (state.dirtyPrefs) {
    if (remote.preferencias && remote.atualizadoEm > (state.prefsLocalAt ?? 0)) {
      return applyRemotePrefs(remote.preferencias, remote.atualizadoEm);
    }
    try {
      return await pushPrefs(key, local, state.prefsLocalAt ?? Date.now());
    } catch (e) {
      if (e.status !== 409) throw e;
      const again = await call("GET", "/v1/preferencias", { key });
      return applyRemotePrefs(again.preferencias, again.atualizadoEm);
    }
  }
  if (remote.preferencias && remote.atualizadoEm > (state.prefsRemoteAt ?? 0)) {
    return applyRemotePrefs(remote.preferencias, remote.atualizadoEm);
  }
  return state;
}

// ── Ações ────────────────────────────────────────────────────────────────

/** Cadastra esta extensão no serviço com o usuário e o token salvos nas configurações. */
async function connect() {
  const creds = await getCreds();
  if (!creds) throw new Error("Conta do Kanboard não conectada.");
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
    prefsRemoteAt: undefined,
    dirtyPrefs: false,
  });
}

/** Desconecta só este navegador: os dados continuam na conta. */
async function disconnect() {
  const state = await loadState();
  const key = await deviceKey(state);
  if (key) await call("DELETE", "/v1/chave", { key }).catch(() => {});
  await chrome.storage.local.remove(STATE_KEY);
}

/** Apaga a pessoa do serviço (token, configurações e modelos) e esquece a chave local. */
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
  if (!(await getCreds())) return loadState();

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
      await syncPrefs(key);
    } catch (e) {
      console.warn("Configurações não sincronizaram:", e);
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
  const state = await loadState();
  return {
    available: cloudAvailable(),
    connected: Boolean(state.key),
    prefsAppliedAt: state.prefsAppliedAt ?? 0,
    name: state.name ?? "",
    connectedAt: state.connectedAt ?? 0,
    lastSync: state.lastSync ?? 0,
    lastError: state.lastError ?? "",
    lastPause: state.lastPause ?? null,
    pending: Boolean(state.dirtyConfig || state.dirtyOverride || state.dirtyLibrary || state.dirtyPrefs),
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
    if (area === "sync" && changes[SETTINGS_KEY]) await saveState({ dirtyConfig: true });
    const prefsChanged = (area === "sync" && changes[SETTINGS_KEY])
      || (area === "local" && (changes[PROFILE_KEY] || changes[REQUEST_KEY] || changes[INTRANET_KEY]));
    if (prefsChanged) {
      const state = await loadState();
      if (state.key && state.prefsRemoteAt !== undefined && (await prefsHash(await localPrefs())) !== state.prefsHash) {
        await saveState({ dirtyPrefs: true, prefsLocalAt: Date.now() });
      }
      if (state.key) syncCloud();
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
      if (!creds) return disconnect(); // conta removida: sai deste navegador
      if (creds.user !== state.user) {
        // Outra conta: sai da antiga e entra na nova.
        await disconnect();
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
      case Message.cloudDelete:
        removeRemote()
          .then(() => chrome.storage.local.remove("kbCreds")) // sem a conta, não se cadastra de novo
          .then(
          () => sendResponse({ ok: true }),
          (e) => sendResponse({ ok: false, error: String(e?.message ?? e) }),
        );
        return true;
      default:
        return false;
    }
  });
}
