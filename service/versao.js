// Controle de versão da extensão.
//  - Versão nova: no Chrome, pergunta à loja (requestUpdateCheck) e escuta
//    onUpdateAvailable; o serviço da equipe informa a maior versão em uso.
//  - Versão mínima: o serviço recusa versões antigas (HTTP 426) e informa a
//    mínima em /v1/versao. Abaixo dela, as páginas mostram "Atualização necessária".
// O estado fica em chrome.storage.local, e as páginas leem por mensagem.

import "../shared/messages.js";
import "../shared/platform.js";
import { SERVICE_URL } from "../shared/service-config.js";
import { cabecalhosVersao } from "../shared/atualizacao.js";

const Message = globalThis.SKTMessage;
const KEY = "versao";
const ALARM = "versao-check";
const INTERVALO_MIN = 6 * 60; // a cada 6 horas
const atual = () => chrome.runtime.getManifest().version;

/** Compara "5.10.0" e "5.9.2" número a número. */
export function compararVersao(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}
const maior = (a, b) => (!a ? b : !b ? a : compararVersao(a, b) >= 0 ? a : b);

async function ler() {
  const { [KEY]: v } = await chrome.storage.local.get(KEY);
  return v ?? {};
}
async function salvar(patch) {
  const v = { ...(await ler()), ...patch };
  await chrome.storage.local.set({ [KEY]: v });
  return v;
}

/** O serviço recusou esta versão: guarda a mínima para as páginas avisarem. */
export async function marcarVersaoRecusada(minima) {
  await salvar({ minima: minima || null, recusada: atual() });
}

/** Depois de atualizar, limpa o que se referia à versão anterior. */
export async function aposAtualizar() {
  const v = await ler();
  await salvar({
    loja: v.loja && compararVersao(v.loja, atual()) > 0 ? v.loja : null,
    pendente: false,
    reiniciarAoBaixar: false,
    recusada: null,
  });
}

async function perguntarLoja() {
  if (!chrome.runtime.requestUpdateCheck) return null; // Firefox com pasta local
  try {
    const r = await chrome.runtime.requestUpdateCheck();
    // Chrome devolve { status, version }; versões antigas devolviam um array.
    const status = r?.status ?? r?.[0];
    const version = r?.version ?? r?.[1]?.version;
    return { status, version };
  } catch {
    return null;
  }
}

async function perguntarServico() {
  if (!SERVICE_URL) return null;
  try {
    const res = await fetch(`${SERVICE_URL.replace(/\/+$/, "")}/v1/versao`, {
      headers: cabecalhosVersao(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json();
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

export async function verificar() {
  const [loja, servico] = await Promise.all([perguntarLoja(), perguntarServico()]);
  const patch = { verificadoEm: Date.now() };
  if (loja?.status === "update_available" && loja.version) patch.loja = loja.version;
  if (servico) {
    patch.minima = servico.minima || null;
    patch.maisRecente = servico.maisRecente || null;
    if (!servico.minima || compararVersao(atual(), servico.minima) >= 0) patch.recusada = null;
  }
  return salvar(patch);
}

/** O que as páginas precisam para decidir o aviso. */
async function estado() {
  const v = await ler();
  // Página aberta e última verificação com mais de 1 hora: confere de novo em
  // segundo plano; a página atualiza o aviso quando o resultado chegar.
  if (!v.verificadoEm || Date.now() - v.verificadoEm > 60 * 60 * 1000) verificar().catch(() => {});
  const versao = atual();
  const nova = [v.loja, v.maisRecente].reduce(maior, null);
  const minima = v.minima || null;
  return {
    atual: versao,
    nova: nova && compararVersao(nova, versao) > 0 ? nova : null,
    minima,
    obrigatoria: Boolean((minima && compararVersao(versao, minima) < 0) || v.recusada === versao),
    pronta: Boolean(v.pendente), // Chrome já baixou; falta só reiniciar a extensão
    manual: !chrome.runtime.requestUpdateCheck, // Firefox: troca de pasta
  };
}

/** Aplica a atualização: reinicia se já baixou; senão pede à loja e espera. */
async function atualizar() {
  const v = await ler();
  if (v.pendente) {
    setTimeout(() => chrome.runtime.reload(), 150);
    return { status: "reiniciando" };
  }
  if (!chrome.runtime.requestUpdateCheck) return { status: "manual" };
  const loja = await perguntarLoja();
  if (loja?.status === "update_available") {
    await salvar({ loja: loja.version || v.loja });
    // O download termina em segundos e dispara onUpdateAvailable, que reinicia.
    await salvar({ reiniciarAoBaixar: true });
    return { status: "baixando" };
  }
  if (loja?.status === "throttled") return { status: "aguarde" };
  return { status: "sem-atualizacao" };
}

export async function scheduleVersao() {
  const alarm = await chrome.alarms.get(ALARM);
  if (!alarm) chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: INTERVALO_MIN });
  verificar().catch(() => {});
}

export function registerVersao() {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) verificar().catch(() => {});
  });

  // Chrome: a versão nova já foi baixada e espera a extensão reiniciar.
  chrome.runtime.onUpdateAvailable?.addListener(async (details) => {
    const v = await salvar({ loja: details?.version || null, pendente: true });
    if (v.reiniciarAoBaixar) chrome.runtime.reload();
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg?.action === Message.versaoEstado) {
      estado().then(sendResponse, () => sendResponse(null));
      return true;
    }
    if (msg?.action === Message.versaoAtualizar) {
      atualizar().then(sendResponse, (e) => sendResponse({ status: "erro", erro: String(e?.message ?? e) }));
      return true;
    }
    return false;
  });
}
