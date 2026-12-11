/**
 * Visual do Kanboard (original ou otimizado pela extensão).
 *
 * As telas otimizadas entram por registro dinâmico de content scripts: no modo original
 * nada é injetado nelas, nem o CSS, então não há custo nem piscada.
 *
 * Ao trocar, as abas abertas do Kanboard reagem na hora:
 *  - tela ligada: CSS e script entram na página aberta, sem recarregar;
 *  - tela desligada: o script para de agir (flag global `__sktVisual`) e, se já tinha
 *    mexido na página, a aba entra na lista para recarregar (a pessoa decide quando,
 *    para não perder um texto em edição).
 */

import { VISUAL_KEY, VISUAL_KEY_ANTIGA, VISUAL_AREAS, KANBOARD_MATCHES, normalizarVisual, areasAtivas } from "../shared/visual.js";

const Message = globalThis.SKTMessage;
const PREFIXO = "skt-visual-";

const ler = async () => normalizarVisual((await chrome.storage.sync.get(VISUAL_KEY))[VISUAL_KEY]);

// Trocas seguidas (cliques rápidos) rodam uma de cada vez, na ordem.
let fila = Promise.resolve();
const emFila = (fn) => (fila = fila.then(fn, fn));

// ── Registro ─────────────────────────────────────────────────────────────

function registroDe(area) {
  return {
    id: PREFIXO + area.id,
    matches: KANBOARD_MATCHES,
    js: area.js,
    ...(area.css ? { css: area.css } : {}),
    runAt: area.runAt || "document_end",
    allFrames: false,
    persistAcrossSessions: true,
  };
}

const assinatura = (lista) =>
  JSON.stringify(lista.map((s) => [s.id, s.js || [], s.css || [], s.runAt || "document_idle", s.matches || []]).sort());

/** Deixa registradas só as telas ligadas. Não faz nada se já estiver certo. */
async function sincronizar(cfg) {
  cfg ??= await ler();
  const ativas = areasAtivas(cfg);
  const desejados = VISUAL_AREAS.filter((a) => ativas.has(a.id)).map(registroDe);
  const atuais = (await chrome.scripting.getRegisteredContentScripts()).filter((s) => s.id.startsWith(PREFIXO));
  if (assinatura(atuais) === assinatura(desejados)) return;
  if (atuais.length) await chrome.scripting.unregisterContentScripts({ ids: atuais.map((s) => s.id) });
  if (!desejados.length) return;
  try {
    await chrome.scripting.registerContentScripts(desejados);
  } catch (e) {
    // Firefox antigo não aceita persistAcrossSessions; o registro é refeito ao abrir o navegador.
    // eslint-disable-next-line no-unused-vars
    await chrome.scripting.registerContentScripts(desejados.map(({ persistAcrossSessions, ...s }) => s));
  }
}

// ── Abas abertas ─────────────────────────────────────────────────────────

/** Roda na aba (mundo isolado da extensão): publica o estado e conta o que já está na página. */
function sondar(estado, areas) {
  globalThis.__sktVisual = estado;
  return {
    carregadas: areas.filter((a) => globalThis[a.flag]).map((a) => a.id),
    marcadas: areas.filter((a) => document.querySelector(a.marca)).map((a) => a.id),
  };
}

async function sondarAbas(cfg) {
  const ativas = areasAtivas(cfg);
  const estado = Object.fromEntries(VISUAL_AREAS.map((a) => [a.id, ativas.has(a.id)]));
  const areas = VISUAL_AREAS.map(({ id, flag, marca }) => ({ id, flag, marca }));
  const abas = await chrome.tabs.query({ url: KANBOARD_MATCHES });
  const res = await Promise.all(abas.map(async (tab) => {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: sondar, args: [estado, areas] });
      return r?.result ? { tab, ...r.result } : null;
    } catch (e) {
      return null; // aba descartada, carregando ou página de erro
    }
  }));
  return { ativas, abas: res.filter(Boolean) };
}

/** Abas que ainda mostram uma tela que foi desligada. */
const pendentes = ({ ativas, abas }) =>
  abas.filter((a) => a.marcadas.some((id) => !ativas.has(id))).map((a) => a.tab.id);

async function aplicarNasAbas(cfg) {
  const sonda = await sondarAbas(cfg);
  await Promise.all(sonda.abas.map(async ({ tab, carregadas }) => {
    const target = { tabId: tab.id };
    for (const area of VISUAL_AREAS) {
      if (!sonda.ativas.has(area.id) || carregadas.includes(area.id)) continue;
      try {
        if (area.css) await chrome.scripting.insertCSS({ target, files: area.css });
        await chrome.scripting.executeScript({ target, files: area.js });
      } catch (e) { /* a aba mudou no meio: o registro cobre o próximo carregamento */ }
    }
  }));
  return pendentes(sonda);
}

// ── Mensagens ────────────────────────────────────────────────────────────

async function estado() {
  const cfg = await ler();
  return { cfg, recarregar: pendentes(await sondarAbas(cfg)).length };
}

async function salvar(novo) {
  const cfg = normalizarVisual(novo);
  await chrome.storage.sync.set({ [VISUAL_KEY]: cfg });
  await sincronizar(cfg);
  const recarregar = await aplicarNasAbas(cfg);
  return { cfg, recarregar: recarregar.length };
}

async function recarregar() {
  const ids = pendentes(await sondarAbas(await ler()));
  await Promise.all(ids.map((id) => chrome.tabs.reload(id).catch(() => {})));
  return { recarregadas: ids.length };
}

const responder = (p, reply) => { p.then(reply, (e) => reply({ erro: String(e?.message || e) })); return true; };

export function registerVisualKanboard() {
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.action === Message.visualEstado) return responder(emFila(estado), reply);
    if (msg?.action === Message.visualSalvar) return responder(emFila(() => salvar(msg.cfg)), reply);
    if (msg?.action === Message.visualRecarregar) return responder(emFila(recarregar), reply);
    return false;
  });
  // mudança vinda de outro navegador (storage.sync): só o registro, sem mexer nas abas
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[VISUAL_KEY]) sincronizarRegistro().catch(console.error);
  });
  // a configuração antiga (visual ligado por padrão) sai: todos começam com o visual desligado
  chrome.storage.sync.remove(VISUAL_KEY_ANTIGA).catch(() => {});
  // barato e idempotente: garante o registro mesmo se o navegador o perdeu
  sincronizarRegistro().catch(console.error);
}

/** Para o boot: entra na mesma fila das trocas, sem registrar em dobro. */
export const sincronizarRegistro = () => emFila(() => sincronizar());
