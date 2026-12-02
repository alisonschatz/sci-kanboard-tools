// Keep-alive da sessão da Intranet: um GET periódico evita que a sessão PHP
// expire, reduzindo as vezes em que a criação de solicitações cai na tela de
// login (reCAPTCHA). Não faz nada quando não há sessão ativa.

import "../shared/messages.js";
import { INTRANET_HOME, INTRANET_KEY, getIntranetSettings } from "./intranet.js";

const Message = globalThis.SKTMessage;

const ALARM = "intranetKeepAlive";
const PERIOD_MINUTES = 4;
const FORM_PROBE = `${INTRANET_HOME}solicitacaoInternoForm.php?sistemaId=43`;

async function ping() {
  const cfg = await getIntranetSettings();
  if (!cfg.keepAlive) return;
  try {
    // O service worker tem permissão de host para a Intranet: lê a resposta
    // sem CORS. O resultado (logado ou não) não interessa — o acesso em si
    // já renova a sessão no servidor.
    await fetch(INTRANET_HOME, { credentials: "include", cache: "no-store" });
  } catch (e) {
    // Rede/VPN indisponível: tenta de novo no próximo ciclo.
  }
}

/**
 * Testa se este navegador está com a sessão da Intranet ativa, lendo a página
 * do formulário: sessão expirada redireciona ao login (index.php).
 */
export async function checkIntranetSession() {
  try {
    const res = await fetch(FORM_PROBE, { credentials: "include", cache: "no-store" });
    const html = await res.text();
    if (/index\.php/i.test(res.url) || /\bid=["']login["']/i.test(html) || /\bname=["']pwd["']/i.test(html)) {
      return { ok: true, active: false };
    }
    if (/\bid=["']?clienteId["'>\s]/i.test(html)) {
      return { ok: true, active: true };
    }
    return { ok: true, active: false, unexpected: true };
  } catch (e) {
    return { ok: false, error: "Sem conexão com a Intranet. Verifique a rede ou a VPN." };
  }
}

export async function scheduleKeepAlive() {
  const cfg = await getIntranetSettings();
  if (!cfg.keepAlive) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  await chrome.alarms.create(ALARM, { periodInMinutes: PERIOD_MINUTES });
}

export function registerKeepAlive() {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) ping();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[INTRANET_KEY]) scheduleKeepAlive();
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action === Message.intranetTest) {
      checkIntranetSession().then(sendResponse);
      return true;
    }
    return false;
  });
}
