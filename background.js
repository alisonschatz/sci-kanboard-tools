/**
 * SCI Kanboard Tools — service worker.
 *  - Modelos de texto: menu de contexto
 *  - Nova Solicitação SCI: preenchimento automático da Intranet
 *  - Monitor de cronômetro: avisos e pausa fora do expediente
 *  - Serviço da equipe (Cloudflare): pausa com o navegador fechado
 *  - Backlog de manutenção técnica
 *  - Controle de versão: aviso de versão nova e versão mínima exigida
 *  - Visual do Kanboard: original ou otimizado pela extensão
 */

import "./shared/messages.js";
import "./shared/platform.js";
import { registerSnippets, refreshContextMenus, limparPadroesAntigos } from "./service/snippets.js";
import { registerRequestAutomation } from "./service/request.js";
import { registerMonitor, schedule as scheduleMonitor, check } from "./service/monitor/index.js";
import { registerKeepAlive, scheduleKeepAlive } from "./service/keepalive.js";
import { registerCaptchaSolver } from "./service/captcha-solver.js";
import { registerCloud, scheduleCloud } from "./service/cloud.js";
import { registerBacklog } from "./service/backlog.js";
import { registerPainel } from "./service/painel.js";
import { registerPainelErros } from "./service/painel-erros.js";
import { registerDescricaoCard } from "./service/descricao-card.js";
import { registerContaKanboard } from "./service/conta-kanboard.js";
import { registerVersao, scheduleVersao, aposAtualizar } from "./service/versao.js";
import { registerVisualKanboard, sincronizarRegistro as sincronizarVisual } from "./service/visual-kanboard.js";

const Message = globalThis.SKTMessage;

registerSnippets();
registerRequestAutomation();
registerMonitor();
registerKeepAlive();
registerCaptchaSolver();
registerCloud();
registerBacklog();
registerPainel();
registerPainelErros();
registerDescricaoCard();
registerContaKanboard();
registerVersao();
registerVisualKanboard();

async function boot({ firstRun = false } = {}) {
  if (firstRun) await limparPadroesAntigos();
  await refreshContextMenus();
  await scheduleMonitor();
  await scheduleKeepAlive();
  await scheduleCloud();
  await scheduleVersao();
  await sincronizarVisual().catch(console.error);
  check({ force: true }).catch(console.error);
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "update") aposAtualizar().catch(console.error);
  boot({ firstRun: true });
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(() => boot());

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === Message.optionsOpen) {
    // com seção: abre direto nela (ex.: #kanboard, quando falta a conta)
    if (/^[a-z]+$/.test(message.secao || "")) chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html#${message.secao}`) });
    else chrome.runtime.openOptionsPage();
    sendResponse(true);
  }
  return false;
});
