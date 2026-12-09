// Painel de erros SQL: login salvo para entrar sozinho quando a sessão vence
// e o link do card criado a partir de um erro.

import "../shared/messages.js";
import "../shared/crypto.js";
import { linkDoCard } from "./solicitacao-card.js";

const Message = globalThis.SKTMessage;

export const PAINEL_KEY = "painelErros";
export const PAINEL_URL = "https://painel-erros-sql.sci.com.br";
/** Origens onde o painel roda: produção e o painel rodando no computador do dev. */
export const PAINEL_ORIGENS = [PAINEL_URL, "http://localhost:5173", "http://127.0.0.1:8765", "http://localhost:8765"];

/** { user, pass, auto } com a senha descriptografada. */
export async function getPainelSettings() {
  const { [PAINEL_KEY]: cfg } = await chrome.storage.local.get(PAINEL_KEY);
  const s = { user: "", pass: "", auto: true, ...(cfg || {}) };
  if (s.pass) s.pass = SKTCrypto.isEncrypted(s.pass) ? (await SKTCrypto.decryptText(s.pass)) || "" : s.pass;
  return s;
}

/**
 * Confere usuário e senha no painel sem mexer na sessão do navegador.
 * Com creds, confere o que foi digitado nas configurações antes de salvar.
 */
async function testar(creds) {
  const s = creds ? { user: String(creds.user || "").trim(), pass: String(creds.pass || "") } : await getPainelSettings();
  if (!s.user || !s.pass) return { ok: false, erro: "Usuário e senha do painel não estão salvos." };
  try {
    const r = await fetch(`${PAINEL_URL}/api/entrar`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "X-Painel": "1" },
      body: JSON.stringify({ usuario: s.user, senha: s.pass }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, usuario: d.usuario || s.user };
    return { ok: false, erro: d.erro || `O painel respondeu com erro ${r.status}.` };
  } catch (e) {
    return { ok: false, erro: "Sem conexão com o painel de erros SQL." };
  }
}

const doPainel = (sender) => {
  try {
    return PAINEL_ORIGENS.includes(new URL(sender?.url || "").origin);
  } catch (e) {
    return false;
  }
};

export function registerPainel() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    const responder = (p) => {
      p.then((r) => sendResponse({ ok: true, ...r }), (e) => sendResponse({ ok: false, erro: e?.message || String(e) }));
      return true;
    };
    switch (msg?.action) {
      case Message.painelCredenciais:
        // só a página do próprio painel recebe o login salvo
        if (!doPainel(sender)) return sendResponse({ ok: false, erro: "Origem não permitida." }), false;
        return responder(getPainelSettings().then((s) => (s.auto && s.user && s.pass ? { usuario: s.user, senha: s.pass } : { usuario: "" })));
      case Message.painelLinkCard:
        return responder(linkDoCard(msg));
      case Message.painelTestar:
        return responder(testar(msg.creds));
      default:
        return false;
    }
  });
}
