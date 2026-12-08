// Conferência da conta do Kanboard antes da Nova solicitação: usuário e token salvos
// e aceitos pelo Kanboard (getMe). Toda abertura confere de novo; a conferência começa
// quando o menu de backlog abre, e o clique logo depois aproveita esse resultado.

import "../shared/messages.js";
import { getCreds, rpcOne } from "./monitor/api.js";

const Message = globalThis.SKTMessage;
/** Só cobre o intervalo entre abrir o menu e escolher o backlog. */
const MESMA_ABERTURA_MS = 15 * 1000;
let ultima = null; // { user, ok, nome, em }
let emAndamento = null;

/** { ok: true, nome } ou { ok: false, motivo: "sem-conta" | "token-invalido" | "sem-conexao" } */
export async function validarConta({ forcar = false } = {}) {
  const creds = await getCreds().catch(() => null);
  if (!creds) return { ok: false, motivo: "sem-conta" };
  if (!forcar && ultima?.ok && ultima.user === creds.user && Date.now() - ultima.em < MESMA_ABERTURA_MS) {
    return { ok: true, nome: ultima.nome };
  }
  // menu e clique ao mesmo tempo dividem a mesma conferência
  emAndamento ??= (async () => {
    try {
      const eu = await rpcOne(creds, "getMe", {});
      const nome = eu?.name || eu?.username || creds.user;
      ultima = { user: creds.user, ok: true, nome, em: Date.now() };
      return { ok: true, nome };
    } catch (e) {
      ultima = null;
      const msg = String(e?.message || "");
      // 401 ou erro do próprio Kanboard na chamada: a conta não vale. Rede/tempo: não deu para conferir.
      const recusado = msg === "token-invalido" || msg.startsWith("getMe:");
      return { ok: false, motivo: recusado ? "token-invalido" : "sem-conexao" };
    } finally {
      emAndamento = null;
    }
  })();
  return emAndamento;
}

export function registerContaKanboard() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || msg?.action !== Message.kanboardValidarConta) return false;
    validarConta({ forcar: !!msg.forcar }).then(sendResponse, () => sendResponse({ ok: false, motivo: "sem-conexao" }));
    return true;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.kbCreds) ultima = null;
  });
  // limpa o resultado guardado pela versão anterior
  chrome.storage.local.remove("kbContaValidada").catch(() => {});
}
