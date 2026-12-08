// Painel de erros SQL dentro da extensão, sem repetir o painel:
//  - resumo dos projetos para a aba Erros do popup (pendentes, novos, que voltaram);
//  - aviso quando um erro já resolvido volta a acontecer, para todos com a conta do painel.
// A extensão só lê: as decisões continuam no painel.

import "../shared/messages.js";
import { PAINEL_KEY, PAINEL_URL, getPainelSettings } from "./painel.js";

const Message = globalThis.SKTMessage;
const ALARME = "painel-erros";
const PERIODO_MIN = 10;
const RESUMO_KEY = "painelResumo";
const VISTOS_KEY = "painelRetornosVistos";
const AVISO = "retorno:";
const ICON = chrome.runtime.getURL("assets/icons/icon128.png");
/** Na primeira verificação, só avisa o que voltou nas últimas 24 h; o resto entra como já visto. */
const JANELA_PRIMEIRA_MS = 24 * 60 * 60 * 1000;

const chaveRetorno = (r) => `${r.projeto?.id}|${r.fp}|${r.voltou_em}`;

/** Link do painel já aberto no erro. */
export function linkPainel(projeto, fp) {
  const p = new URLSearchParams();
  if (projeto) p.set("projeto", projeto);
  if (fp) p.set("erro", fp);
  const q = p.toString();
  return `${PAINEL_URL}/${q ? `?${q}` : ""}`;
}

async function entrar(s) {
  const r = await fetch(`${PAINEL_URL}/api/entrar`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-Painel": "1" },
    body: JSON.stringify({ usuario: s.user, senha: s.pass }),
  });
  return r.ok;
}

/** GET na API do painel com a sessão do navegador; sem sessão, entra com o login salvo e tenta de novo. */
async function lerApi(caminho, s) {
  const pedir = () => fetch(`${PAINEL_URL}${caminho}`, { credentials: "include", cache: "no-store", headers: { "X-Painel": "1" } });
  let r = await pedir();
  if (r.status === 401 && (await entrar(s))) r = await pedir();
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw new Error(d.erro || `O painel respondeu com erro ${r.status}.`);
  }
  return r.json();
}

async function avisarRetorno(r) {
  const id = `${AVISO}${r.projeto?.id}:${r.fp}`;
  const empresas = r.empresas === 1 ? "1 empresa" : `${r.empresas} empresas`;
  const ocorrencias = r.ocorrencias === 1 ? "1 ocorrência" : `${r.ocorrencias} ocorrências`;
  const numero = String(r.card || "").match(/solicitacao\/(\d+)/)?.[1];
  const buttons = [];
  if (r.card) buttons.push({ title: numero ? `Abrir o card #${numero}` : "Abrir o card" });
  buttons.push({ title: "Ver no painel" });
  chrome.notifications.create(id, globalThis.SKTPlatform.notificationOptions({
    type: "basic",
    iconUrl: ICON,
    title: `Erro resolvido voltou · ${r.projeto?.nome || "Painel"}`,
    message: `${r.path || r.mensagem || "Erro SQL"}\n${ocorrencias} em ${empresas} nos últimos 7 dias`,
    contextMessage: numero ? `Tinha sido resolvido pelo card #${numero}` : "Volta para os pendentes do painel",
    buttons,
    priority: 1,
  }));
  await chrome.storage.session.set({ [`notif:${id}`]: { card: r.card || "", painel: linkPainel(r.projeto?.id, r.fp) } });
}

let emAndamento = null;

/** Atualiza o resumo e avisa os retornos novos. Sem a conta do painel, só limpa o resumo. */
export function verificar() {
  if (!emAndamento) emAndamento = executar().finally(() => { emAndamento = null; });
  return emAndamento;
}

async function executar() {
  const s = await getPainelSettings();
  if (!s.user || !s.pass) {
    await chrome.storage.local.remove(RESUMO_KEY);
    return { ok: false, semConta: true };
  }
  try {
    const [{ projetos = [] }, { retornos = [] }] = await Promise.all([lerApi("/api/projetos", s), lerApi("/api/retornos", s)]);
    await chrome.storage.local.set({ [RESUMO_KEY]: { projetos, retornos, em: Date.now(), erro: "" } });
    if (s.avisos !== false) await avisarNovos(retornos);
    return { ok: true };
  } catch (e) {
    const anterior = (await chrome.storage.local.get(RESUMO_KEY))[RESUMO_KEY] || {};
    const erro = e instanceof TypeError ? "Sem conexão com o painel de erros SQL." : e.message;
    await chrome.storage.local.set({ [RESUMO_KEY]: { ...anterior, erro, falhouEm: Date.now() } });
    return { ok: false, erro };
  }
}

async function avisarNovos(retornos) {
  const { [VISTOS_KEY]: vistos } = await chrome.storage.local.get(VISTOS_KEY);
  const primeira = !Array.isArray(vistos);
  const conhecidos = new Set(vistos || []);
  for (const r of retornos) {
    const chave = chaveRetorno(r);
    if (conhecidos.has(chave)) continue;
    conhecidos.add(chave);
    const recente = Date.now() - new Date(r.voltou_em || 0).getTime() < JANELA_PRIMEIRA_MS;
    if (!primeira || recente) await avisarRetorno(r);
  }
  // guarda só os que ainda estão na lista (e um limite), para não crescer para sempre
  const atuais = new Set(retornos.map(chaveRetorno));
  await chrome.storage.local.set({ [VISTOS_KEY]: [...conhecidos].filter((k) => atuais.has(k)).slice(-300) });
}

async function agendar() {
  const s = await getPainelSettings();
  if (s.user && s.pass) chrome.alarms.create(ALARME, { periodInMinutes: PERIODO_MIN, delayInMinutes: 1 });
  else {
    await chrome.alarms.clear(ALARME);
    await chrome.storage.local.remove(RESUMO_KEY);
  }
}

async function abrir(id, alvo) {
  const key = `notif:${id}`;
  const { [key]: links } = await chrome.storage.session.get(key);
  const url = alvo === "card" ? links?.card || links?.painel : links?.painel;
  if (url) chrome.tabs.create({ url });
  chrome.notifications.clear(id);
}

export function registerPainelErros() {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARME) verificar().catch(() => {});
  });
  chrome.storage.onChanged.addListener((mudou, area) => {
    if (area !== "local" || !mudou[PAINEL_KEY]) return;
    const antes = mudou[PAINEL_KEY].oldValue || {};
    const depois = mudou[PAINEL_KEY].newValue || {};
    agendar().catch(() => {});
    // conta trocada ou recém-conectada: começa do zero, sem avisar o histórico
    if (antes.user !== depois.user) chrome.storage.local.remove(VISTOS_KEY).then(() => verificar()).catch(() => {});
  });
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || msg?.action !== Message.painelResumo) return false;
    verificar().then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  });
  chrome.notifications.onClicked.addListener((id) => {
    if (id.startsWith(AVISO)) abrir(id, "card");
  });
  chrome.notifications.onButtonClicked.addListener(async (id, index) => {
    if (!id.startsWith(AVISO)) return;
    const { [`notif:${id}`]: links } = await chrome.storage.session.get(`notif:${id}`);
    abrir(id, links?.card && index === 0 ? "card" : "painel");
  });
  agendar().catch(() => {});
}
