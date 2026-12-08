// A Intranet tira as quebras de linha da descrição, e o Kanboard importa a solicitação
// já assim. Depois de criar, a extensão espera o card chegar ao Kanboard (a importação
// leva alguns minutos) e grava nele a descrição formatada em markdown, pela API.

import "../shared/messages.js";
import { getCreds, rpcOne } from "./monitor/api.js";
import { KANBOARD_URL } from "./monitor/config.js";

const Message = globalThis.SKTMessage;
const FILA = "descricaoCardPendente";
const ALARME = "descricao-card";
const PRAZO_MS = 2 * 60 * 60 * 1000; // depois de 2 h sem o card aparecer, desiste e avisa
const ICON = chrome.runtime.getURL("assets/icons/icon128.png");
const AVISO = "descricao:";

const normal = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function fila() {
  return (await chrome.storage.local.get(FILA))[FILA] ?? [];
}

async function salvarFila(itens) {
  await chrome.storage.local.set({ [FILA]: itens });
  if (itens.length) chrome.alarms.create(ALARME, { periodInMinutes: 1 });
  else chrome.alarms.clear(ALARME);
}

function avisar(item, titulo, mensagem) {
  const id = `${AVISO}${item.id}`;
  chrome.notifications.create(id, globalThis.SKTPlatform.notificationOptions({
    type: "basic", iconUrl: ICON, title: titulo, message: mensagem, contextMessage: "Clique para abrir o card",
  }));
  chrome.storage.session.set({ [`notif:${id}`]: item.link || "" });
}

/** Tenta cada pendente: card encontrado (mesmo número e título) recebe a descrição formatada. */
async function processar() {
  const itens = await fila();
  if (!itens.length) return salvarFila([]);
  const creds = await getCreds().catch(() => null);
  if (!creds) return salvarFila([]);
  const restantes = [];
  for (const item of itens) {
    let feito = false;
    try {
      const card = await rpcOne(creds, "getTask", { task_id: Number(item.id) });
      // o título pode ter sido ajustado na importação: confere pelo começo
      if (card && normal(card.title).startsWith(normal(item.titulo).slice(0, 40))) {
        if (String(card.description || "").trim() !== item.descricao.trim()) {
          await rpcOne(creds, "updateTask", { id: Number(card.id), description: item.descricao });
        }
        item.link = `${KANBOARD_URL}/sprint/${Number(card.project_id)}/solicitacao/${Number(card.id)}`;
        avisar(item, `Descrição formatada no card #${item.id}`, item.titulo);
        feito = true;
      }
    } catch (e) { /* card ainda não importado ou Kanboard fora: tenta no próximo minuto */ }
    if (feito) continue;
    if (Date.now() - item.desde > PRAZO_MS) {
      item.link = `${KANBOARD_URL}/sprint/${item.sistemaId}/solicitacao/${item.id}`;
      avisar(item, `Card #${item.id} sem a descrição formatada`, "Em 2 horas o card não apareceu no Kanboard. A descrição ficou como veio da Intranet, numa linha só.");
    } else {
      restantes.push(item);
    }
  }
  await salvarFila(restantes);
}

async function agendar({ solicitacaoId, titulo, descricao, sistemaId }) {
  if (!solicitacaoId || !descricao) return { ok: false };
  if (!(await getCreds().catch(() => null))) return { ok: true, semConta: true };
  const itens = (await fila()).filter((i) => String(i.id) !== String(solicitacaoId));
  itens.push({ id: String(solicitacaoId), titulo: String(titulo || ""), descricao: String(descricao), sistemaId: String(sistemaId || ""), desde: Date.now() });
  await salvarFila(itens);
  setTimeout(() => processar().catch(() => {}), 20_000);
  return { ok: true };
}

export function registerDescricaoCard() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || msg?.action !== Message.requestDescricaoCard) return false;
    agendar(msg).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARME) processar().catch(() => {});
  });
  chrome.notifications.onClicked.addListener(async (id) => {
    if (!id.startsWith(AVISO)) return;
    const key = `notif:${id}`;
    const { [key]: link } = await chrome.storage.session.get(key);
    if (link) chrome.tabs.create({ url: link });
    chrome.notifications.clear(id);
  });
  // retoma o que ficou pendente quando o navegador foi fechado
  fila().then((itens) => { if (itens.length) chrome.alarms.create(ALARME, { periodInMinutes: 1 }); }).catch(() => {});
}
