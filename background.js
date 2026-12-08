/**
 * SCI Kanboard Tools — service worker.
 *  - Modelos de texto: sincronização e menu de contexto
 *  - Nova Solicitação SCI: preenchimento automático da Intranet
 *  - Monitor de cronômetro: avisos e pausa fora do expediente
 *  - Serviço da equipe (Cloudflare): pausa com o navegador fechado
 *  - Backlog de manutenção técnica
 *  - Controle de versão: aviso de versão nova e versão mínima exigida
 */

import "./shared/messages.js";
import "./shared/platform.js";
import { registerSnippets, syncSnippets, refreshContextMenus, scheduleSnippetSync } from "./service/snippets.js";
import { registerRequestAutomation } from "./service/request.js";
import { registerMonitor, schedule as scheduleMonitor, check } from "./service/monitor/index.js";
import { registerKeepAlive, scheduleKeepAlive } from "./service/keepalive.js";
import { registerCaptchaSolver } from "./service/captcha-solver.js";
import { registerCloud, scheduleCloud } from "./service/cloud.js";
import { registerBacklog } from "./service/backlog.js";
import { registerPainel } from "./service/painel.js";
import { registerVersao, scheduleVersao, aposAtualizar } from "./service/versao.js";

const Message = globalThis.SKTMessage;

registerSnippets();
registerRequestAutomation();
registerMonitor();
registerKeepAlive();
registerCaptchaSolver();
registerCloud();
registerBacklog();
registerPainel();
registerVersao();

async function boot({ firstRun = false } = {}) {
  scheduleSnippetSync();
  await refreshContextMenus();
  await scheduleMonitor();
  await scheduleKeepAlive();
  await scheduleCloud();
  await scheduleVersao();
  if (firstRun) await syncSnippets();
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
    chrome.runtime.openOptionsPage();
    sendResponse(true);
  }
  return false;
});
