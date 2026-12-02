// Cliente da API JSON-RPC do Kanboard. O token fica criptografado em chrome.storage.local.

import "../../shared/crypto.js";
import { KANBOARD_URL as BASE } from "./config.js";

const CHUNK = 40; // várias chamadas num único envio: cada ida ao Kanboard custa vários segundos
const REQUEST_TIMEOUT_MS = 20000;

/** fetch com limite. Sem isso, uma VPN ou o Kanboard parado deixam o popup girando para sempre. */
export async function fetchKanboard(url, options = {}, ms = REQUEST_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    if (e?.name === "AbortError") {
      throw new Error("O Kanboard demorou demais para responder. Verifique a VPN e tente de novo.");
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** { user, token } salvos nas Configurações, ou null. O token vem descriptografado. */
export async function getCreds() {
  const { kbCreds } = await chrome.storage.local.get("kbCreds");
  if (!kbCreds?.user || !kbCreds?.token) return null;
  if (SKTCrypto.isEncrypted(kbCreds.token)) {
    const token = await SKTCrypto.decryptText(kbCreds.token);
    return token ? { user: kbCreds.user, token } : null;
  }
  // Legado em texto puro: migra para criptografado na primeira leitura.
  chrome.storage.local.get("kbCreds").then(async (cur) => {
    if (cur.kbCreds?.token === kbCreds.token) {
      const token = await SKTCrypto.encryptText(kbCreds.token);
      await chrome.storage.local.set({ kbCreds: { user: kbCreds.user, token } });
    }
  }).catch(() => {});
  return kbCreds;
}

/**
 * Executa várias chamadas em lote.
 * calls: [{ method, params }] -> [{ result } | { error }] na mesma ordem.
 * Lança Error("token-invalido") em 401 e Error("kanboard HTTP n") em outros HTTP não-ok.
 */
export async function rpc(creds, calls, stats) {
  const out = [];
  for (let i = 0; i < calls.length; i += CHUNK) {
    const slice = calls.slice(i, i + CHUNK);
    const body = slice.map((c, k) => ({
      jsonrpc: "2.0",
      id: k + 1,
      method: c.method,
      params: c.params ?? {},
    }));
    const res = await fetchKanboard(`${BASE}/jsonrpc.php`, {
      method: "POST",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${btoa(`${creds.user}:${creds.token}`)}`,
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401) throw new Error("token-invalido");
    if (!res.ok) throw new Error(`O Kanboard respondeu com erro ${res.status}.`);
    if (stats) stats.fetched += 1;
    const json = await res.json();
    const byId = new Map((Array.isArray(json) ? json : [json]).map((r) => [r.id, r]));
    for (let k = 0; k < slice.length; k++) {
      const r = byId.get(k + 1);
      out.push(r?.error ? { error: r.error.message ?? "Erro desconhecido" } : { result: r?.result });
    }
  }
  return out;
}

/** Uma chamada; lança Error com a mensagem do Kanboard se falhar. */
export async function rpcOne(creds, method, params, stats) {
  const [r] = await rpc(creds, [{ method, params }], stats);
  if (r.error) throw new Error(`${method}: ${r.error}`);
  return r.result;
}
