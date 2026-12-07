// Backlog de manutenção técnica: ponte entre a página do backlog, o serviço da
// equipe e o Kanboard (projetos, responsáveis e criação do card).

import { serviceCall } from "./cloud.js";
import { getCreds, rpc } from "./monitor/api.js";
import { KANBOARD_URL } from "./monitor/config.js";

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
    case "projetos": {
      const list = (await kanboard("getMyProjects", {})) ?? [];
      return list
        .filter((p) => String(p.is_active ?? "1") === "1")
        .map((p) => ({ id: Number(p.id), nome: p.name }))
        .sort((a, b) => b.id - a.id);
    }
    case "responsaveis": {
      const map = (await kanboard("getAssignableUsers", { project_id: Number(msg.projeto) })) ?? {};
      return Object.entries(map).map(([id, nome]) => ({ id: Number(id), nome })).filter((u) => u.id);
    }
    case "colunas": {
      const list = (await kanboard("getColumns", { project_id: Number(msg.projeto) })) ?? [];
      return list.map((c) => ({ id: Number(c.id), nome: c.title }));
    }
    case "criarCard": {
      const params = {
        project_id: Number(msg.projeto),
        title: String(msg.titulo).slice(0, 200),
        description: String(msg.descricao ?? ""),
      };
      if (msg.responsavel) params.owner_id = Number(msg.responsavel);
      if (msg.coluna) params.column_id = Number(msg.coluna);
      const tarefa = await kanboard("createTask", params);
      if (!tarefa) throw new Error("O Kanboard não criou o card.");
      return { projeto: params.project_id, tarefa: Number(tarefa), url: cardUrl(params.project_id, tarefa) };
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
