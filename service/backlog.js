// Backlog de manutenção técnica: ponte entre a página do backlog, o serviço da
// equipe e o Kanboard (conferência e ligação do card; o card nasce pela Nova solicitação).

import { serviceCall } from "./cloud.js";
import { getCreds, rpc } from "./monitor/api.js";
import { KANBOARD_URL } from "./monitor/config.js";
import { linkDoCard } from "./solicitacao-card.js";

const Message = globalThis.SKTMessage;

async function kanboard(method, params) {
  const creds = await getCreds();
  if (!creds) throw new Error("Conta do Kanboard não conectada.");
  const [res] = await rpc(creds, [{ method, params }]);
  if (res?.error) throw new Error(res.error.message || "O Kanboard recusou a operação.");
  return res?.result;
}

const cardUrl = (projeto, tarefa) => `${KANBOARD_URL}/sprint/${projeto}/solicitacao/${tarefa}`;

async function kanboardOp(msg) {
  switch (msg.op) {
    case "lerCard": {
      const t = await kanboard("getTask", { task_id: Number(msg.tarefa) });
      if (!t) throw new Error(`O card #${Number(msg.tarefa)} não existe no Kanboard.`);
      return { projeto: Number(t.project_id), tarefa: Number(t.id), titulo: t.title, url: cardUrl(t.project_id, t.id) };
    }
    case "linkSolicitacao": {
      // a solicitação vira card com o mesmo número; confere pelo título (como no painel de erros)
      const r = await linkDoCard(msg);
      const m = /\/sprint\/(\d+)\/solicitacao\/(\d+)/.exec(r.link);
      return { projeto: Number(m?.[1] || msg.sistemaId), tarefa: Number(m?.[2] || msg.solicitacaoId), conferido: r.conferido };
    }
    case "abrirCard":
      await chrome.tabs.create({ url: cardUrl(msg.projeto, msg.tarefa) });
      return true;
    default:
      throw new Error("Operação desconhecida.");
  }
}

export function registerBacklog() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    const reply = (p) => p.then(
      (data) => sendResponse({ ok: true, data }),
      (e) => sendResponse({ ok: false, error: String(e?.message ?? e), code: e?.code }),
    );
    switch (msg?.action) {
      case Message.backlogApi:
        if (!String(msg.path ?? "").startsWith("/v1/backlog")) return false;
        reply(serviceCall(msg.method ?? "GET", msg.path, msg.body));
        return true;
      case Message.backlogKanboard:
        reply(kanboardOp(msg));
        return true;
      case Message.backlogOpen:
        chrome.tabs.create({ url: chrome.runtime.getURL("backlog/backlog.html") });
        return false;
      default:
        return false;
    }
  });
}
