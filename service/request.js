// Abertura de Solicitação SCI: preenche o formulário da Intranet em uma aba de segundo plano.

import "../shared/messages.js";
import { getIntranetSettings } from "./intranet.js";
import { solveRecaptchaV2 } from "./captcha-solver.js";

const Message = globalThis.SKTMessage;

const FORM_PAGE = 'https://www.s1991.com.br/solicitacaoInternoForm.php';
const SISTEMAS = new Set(['43', '216']);

function formUrl(sistemaId) {
  const id = String(sistemaId || '');
  if (!SISTEMAS.has(id)) throw new Error('Selecione o backlog da solicitação.');
  return `${FORM_PAGE}?sistemaId=${id}`;
}
const KR_NAV_TIMEOUT_MS = 20000;
const KR_POLL_INTERVAL_MS = 300;
const KR_LOGIN_WAIT_TIMEOUT_MS = 5 * 60 * 1000;
const KR_LOGIN_POLL_INTERVAL_MS = 1000;

export function registerRequestAutomation() {
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request?.action === Message.requestSubmit) {
    runKanboardRequestAutomation(request.payload)
      .then(result => sendResponse({ success: true, ...result }))
      .catch(error => sendResponse({
        success: false,
        error: error.message,
        tabId: error.tabId || null,
        partial: !!error.partial,
        solicitacaoId: error.solicitacaoId || null
      }));
    return true;
  }
  return false;
});
}

async function runKanboardRequestAutomation(payload) {
  const url = formUrl(payload?.sistemaId);
  const tab = await chrome.tabs.create({ url, active: false });
  const tabId = tab.id;

  try {
    // ─── ETAPA 1: criar a solicitação ───────────────────────────────
    await krWaitForComplete(tabId);
    await krEnsureOnFormPage(tabId, url);

    const fillResult = await krExecInTab(tabId, krFillStep1Form, [payload]);
    if (!fillResult.ok) throw krTaggedError(fillResult.error, tabId);

    const beforeUrl1 = (await chrome.tabs.get(tabId)).url;

    const clickResult1 = await krExecInTab(tabId, krClickSubmit, []);
    if (!clickResult1.ok) throw krTaggedError(clickResult1.error, tabId);

    await krWaitForNavigation(tabId, beforeUrl1);

    const info = await krExecInTab(tabId, krExtractResultInfo, []);

    // ─── ETAPA 2: classificação, criticidade e status ───────────────
    const onStep2Page = await krExecInTab(tabId, krIsStep2Page, []);
    const hasStep2Data = payload.classificacao && payload.criticidade && payload.statusForm;

    if (onStep2Page && hasStep2Data) {
      const fillResult2 = await krExecInTab(tabId, krFillStep2Form, [payload]);
      if (!fillResult2.ok) {
        const err = krTaggedError(fillResult2.error, tabId);
        err.partial = true;
        err.solicitacaoId = info.solicitacaoId;
        throw err;
      }

      const beforeUrl2 = (await chrome.tabs.get(tabId)).url;

      const clickResult2 = await krExecInTab(tabId, krClickConfirmStatus, []);
      if (!clickResult2.ok) {
        const err = krTaggedError(clickResult2.error, tabId);
        err.partial = true;
        err.solicitacaoId = info.solicitacaoId;
        throw err;
      }

      await krWaitForNavigation(tabId, beforeUrl2);

      try { await chrome.tabs.remove(tabId); } catch (e) { /* aba já fechada */ }

      return {
        solicitacaoId: info.solicitacaoId,
        resultUrl: info.url,
        manualStep2: false
      };
    }

    // Etapa 2 não pôde ser concluída automaticamente: mostra a aba ao usuário.
    await chrome.tabs.update(tabId, { active: true });

    return {
      solicitacaoId: info.solicitacaoId,
      resultUrl: info.url,
      tabId,
      manualStep2: true
    };
  } catch (err) {
    // Em caso de erro, a aba fica aberta e em foco para o usuário conferir.
    try { await chrome.tabs.update(tabId, { active: true }); } catch (e) { /* aba já fechada */ }
    throw err;
  }
}

function krTaggedError(message, tabId) {
  const err = new Error(message);
  err.tabId = tabId;
  return err;
}

async function krExecInTab(tabId, func, args) {
  const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result;
}

function krWaitForComplete(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('A Intranet demorou demais para responder. Tente novamente em instantes.'));
    }, KR_NAV_TIMEOUT_MS);

    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);

    chrome.tabs.get(tabId).then(tab => {
      if (tab.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    });
  });
}

async function krWaitForNavigation(tabId, previousUrl) {
  const start = Date.now();
  while (Date.now() - start < KR_NAV_TIMEOUT_MS) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' && tab.url !== previousUrl) return;
    await krSleep(KR_POLL_INTERVAL_MS);
  }
  throw new Error('A Intranet não avançou após a confirmação. Confira a mensagem exibida na aba aberta.');
}

function krSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Garante que a aba está no formulário. Se a sessão da Intranet expirou, tenta
 * entrar sem ação do usuário (resolve o reCAPTCHA e, se houver credenciais
 * salvas nas Configurações, envia o login). Sem sucesso, mostra a tela de
 * login ao usuário e aguarda o acesso manual.
 */
async function krEnsureOnFormPage(tabId, url) {
  let status = await krExecInTab(tabId, krCheckPageStatus, []);
  if (status.formReady) return;

  if (!status.looksLikeLogin) {
    await chrome.tabs.update(tabId, { url });
    await krWaitForComplete(tabId);
    status = await krExecInTab(tabId, krCheckPageStatus, []);
    if (status.formReady) return;
    if (!status.looksLikeLogin) {
      throw krTaggedError('A Intranet abriu uma página inesperada. Confira a aba aberta.', tabId);
    }
  }

  if (await krTryAutoLogin(tabId, url)) return;

  await chrome.tabs.update(tabId, { active: true });

  const start = Date.now();
  let reNavigated = false;

  while (Date.now() - start < KR_LOGIN_WAIT_TIMEOUT_MS) {
    await krSleep(KR_LOGIN_POLL_INTERVAL_MS);

    const tab = await chrome.tabs.get(tabId);
    if (tab.status !== 'complete') continue;

    const s = await krExecInTab(tabId, krCheckPageStatus, []);
    if (s.formReady) return;

    if (!s.looksLikeLogin && !reNavigated) {
      reNavigated = true;
      await chrome.tabs.update(tabId, { url });
      await krWaitForComplete(tabId);
    }
  }

  throw krTaggedError('O acesso à Intranet não foi concluído em 5 minutos. Entre na aba aberta e envie novamente.', tabId);
}

/**
 * Login sem ação do usuário: resolve o reCAPTCHA da tela de login. Com
 * credenciais da Intranet salvas, preenche e envia o formulário; sem elas,
 * o captcha resolvido ao menos libera o botão "Entrar" para o acesso manual.
 */
async function krTryAutoLogin(tabId, formUrl) {
  let result;
  try {
    result = await solveRecaptchaV2(tabId);
  } catch (e) {
    return false;
  }
  if (!result?.solved) return false;

  const cfg = await getIntranetSettings();
  if (!cfg.user || !cfg.pass) return false;

  const fill = await krExecInTab(tabId, krFillLoginForm, [{ user: cfg.user, pass: cfg.pass }]);
  if (!fill?.ok) return false;

  const beforeUrl = (await chrome.tabs.get(tabId)).url;
  await krWaitForLoginNavigation(tabId, beforeUrl);

  const status = await krExecInTab(tabId, krCheckPageStatus, []);
  if (status.formReady) return true;

  await chrome.tabs.update(tabId, { url: formUrl });
  await krWaitForComplete(tabId);
  return (await krExecInTab(tabId, krCheckPageStatus, [])).formReady;
}

/** O submit do login nem sempre muda a URL de imediato: espera a troca e o complete. */
async function krWaitForLoginNavigation(tabId, previousUrl) {
  const start = Date.now();
  while (Date.now() - start < KR_NAV_TIMEOUT_MS) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.url !== previousUrl) return krWaitForComplete(tabId);
    await krSleep(KR_POLL_INTERVAL_MS);
  }
  // Sem navegação (ex.: erro de login na mesma página): segue para a checagem.
}

// Injetada na página de login da Intranet: precisa ser autocontida.
function krFillLoginForm(creds) {
  const user = document.getElementById('login');
  const pass = document.getElementById('password');
  const btn = document.getElementById('botao');
  if (!user || !pass || !btn) return { ok: false };
  user.value = creds.user;
  user.dispatchEvent(new Event('input', { bubbles: true }));
  pass.value = creds.pass;
  pass.dispatchEvent(new Event('input', { bubbles: true }));
  btn.disabled = false;
  btn.click();
  return { ok: true };
}

function krCheckPageStatus() {
  const formReady = !!document.getElementById('clienteId');
  const looksLikeLogin = !formReady && !!document.querySelector('input[type="password"]');
  return { formReady, looksLikeLogin };
}

// Funções injetadas na página da Intranet: precisam ser autocontidas.

function krFillStep1Form(payload) {
  function setValue(selector, value) {
    const el = document.querySelector(selector);
    if (!el) return false;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  const missing = [];
  if (!setValue('#clienteId', payload.clienteId)) missing.push('Cliente ID');
  if (!setValue('input[name="nomeSolicitante"]', payload.nomeSolicitante)) missing.push('Nome do Solicitante');
  if (!setValue('#tipoSolicitacao', payload.tipoSolicitacao)) missing.push('Tipo de Solicitação');
  if (!setValue('#emailParaRetorno', payload.emailParaRetorno)) missing.push('E-mail para Retorno');
  if (!setValue('#titulo', payload.titulo)) missing.push('Título');
  if (!setValue('textarea[name="descricaoSolicitacao"]', payload.descricaoSolicitacao)) missing.push('Descrição');

  if (missing.length) {
    return { ok: false, error: 'O formulário da Intranet mudou e alguns campos não foram encontrados: ' + missing.join(', ') + '.' };
  }
  return { ok: true };
}

function krClickSubmit() {
  const btn = document.getElementById('btnSubmit');
  if (!btn) return { ok: false, error: 'O botão "Confirmar" não foi encontrado no formulário da Intranet.' };
  btn.click();
  return { ok: true };
}


function krIsStep2Page() {
  return !!document.getElementById('btnConfirmaStatus');
}

/** Etapa 2. O valor de cada opção é o próprio texto (ex.: "Pertinente"). */
function krFillStep2Form(payload) {
  function setSelect(selector, value) {
    const el = document.querySelector(selector);
    if (!el) return { ok: false, reason: 'campo não encontrado' };

    const option = Array.from(el.options).find(o => o.value === value);
    if (!option) return { ok: false, reason: 'opção não existe' };
    if (option.disabled) return { ok: false, reason: 'opção indisponível para o status atual' };

    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }

  const problems = [];

  const r1 = setSelect('#classificacao', payload.classificacao);
  if (!r1.ok) problems.push(`Classificação (${r1.reason})`);

  const r2 = setSelect('#criticidade', payload.criticidade);
  if (!r2.ok) problems.push(`Criticidade (${r2.reason})`);

  const r3 = setSelect('#statusForm', payload.statusForm);
  if (!r3.ok) problems.push(`Status (${r3.reason})`);

  if (problems.length) {
    return { ok: false, error: 'Não foi possível preencher a classificação: ' + problems.join('; ') + '.' };
  }
  return { ok: true };
}

/** Clica em "Confirmar e alterar status" (o botão nasce desabilitado). */
function krClickConfirmStatus() {
  const btn = document.getElementById('btnConfirmaStatus');
  if (!btn) return { ok: false, error: 'O botão "Confirmar e alterar status" não foi encontrado na Intranet.' };
  if (btn.disabled) btn.disabled = false;
  btn.click();
  return { ok: true };
}

/** Obtém o número da solicitação pela URL ou pelo texto da página de resultado. */
function krExtractResultInfo() {
  const url = location.href;
  let solicitacaoId = null;

  const urlMatch = url.match(/solicitacaoId=(\d{3,7})/i);
  if (urlMatch) solicitacaoId = urlMatch[1];

  if (!solicitacaoId) {
    const bodyText = document.body ? document.body.innerText || '' : '';
    const textMatch = bodyText.match(/solicita[cç][aã]o[^\d]{0,20}(\d{4,7})/i);
    if (textMatch) solicitacaoId = textMatch[1];
  }

  return { solicitacaoId, url, title: document.title };
}