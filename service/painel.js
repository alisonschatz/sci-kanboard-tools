// Painel de erros SQL: login salvo para entrar sozinho quando a sessão vence
// e o link do card criado a partir de um erro.

import "../shared/messages.js";
import "../shared/crypto.js";
import { getCreds, rpcOne } from "./monitor/api.js";
import { KANBOARD_URL } from "./monitor/config.js";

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

const normal = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Link do card da solicitação criada. O Kanboard mostra a solicitação como card com o
 * mesmo número; confere pelo título antes de usar o projeto (sprint) que ele informa.
 * Sem achar (conta não conectada, card ainda não sincronizado), monta pelo backlog e avisa.
 */
async function linkDoCard({ solicitacaoId, titulo, sistemaId }) {
  const id = Number(solicitacaoId);
  const montado = { link: `${KANBOARD_URL}/sprint/${sistemaId}/solicitacao/${id}`, conferido: false };
  if (!id) return montado;
  const creds = await getCreds().catch(() => null);
  if (!creds) return montado;
  for (let i = 0; i < 5; i++) {
    try {
      const t = await rpcOne(creds, "getTask", { task_id: id });
      if (t && normal(t.title) === normal(titulo)) {
        return { link: `${KANBOARD_URL}/sprint/${Number(t.project_id)}/solicitacao/${Number(t.id)}`, conferido: true };
      }
    } catch (e) { /* tenta de novo */ }
    await espera(3000);
  }
  return montado;
}

/** Confere usuário e senha no painel sem mexer na sessão do navegador. */
async function testar() {
  const s = await getPainelSettings();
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
        return responder(testar());
      default:
        return false;
    }
  });
}
