// Abertura de Solicitação SCI. Com a sessão da Intranet ativa, envia sem abrir
// aba (GET/POST direto do service worker). A aba só aparece quando a sessão
// expirou (login com reCAPTCHA) ou quando algo sai do roteiro automático.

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
const LOGIN_PAGE = 'https://www.s1991.com.br/index.php';
const KR_VALIDAR_MANUAL_MS = 3 * 60 * 1000;
const KR_PASSO_MS = 8000;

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
  if (request?.action === Message.intranetValidar) {
    krValidarLogin(request.creds).then(sendResponse, (e) => sendResponse({ ok: false, erro: e?.message || 'Não foi possível entrar na Intranet.' }));
    return true;
  }
  return false;
});
}

// ── Conferência do login (Configurações › Intranet › Conectar) ───────────

/**
 * Confere usuário e senha com uma entrada de verdade, numa aba em segundo plano:
 * resolve o reCAPTCHA, envia o login e lê a página seguinte. A tela de login
 * aparece mesmo com sessão ativa, então dá para conferir qualquer conta.
 * Sem solução automática do reCAPTCHA, a aba aparece preenchida (campos travados)
 * para a pessoa marcar o reCAPTCHA e clicar em Entrar.
 */
async function krValidarLogin(creds) {
  const user = String(creds?.user || '').trim();
  const pass = String(creds?.pass || '');
  if (!user || !pass) return { ok: false, erro: 'Usuário e senha são necessários para conectar.' };
  let tabId = null;
  try {
    tabId = (await chrome.tabs.create({ url: LOGIN_PAGE, active: false })).id;
    await krWaitForComplete(tabId);
    const status = await krNoPrazo(krExecInTab(tabId, krCheckPageStatus, []));
    if (!status?.looksLikeLogin) return { ok: false, erro: 'A Intranet não mostrou a tela de login. Tente de novo em instantes.' };

    const captcha = await solveRecaptchaV2(tabId).catch(() => null);
    if (captcha?.solved) {
      const antes = (await chrome.tabs.get(tabId)).url;
      const fill = await krNoPrazo(krExecInTab(tabId, krFillLoginForm, [{ user, pass }]));
      if (!fill?.ok) return { ok: false, erro: 'A tela de login da Intranet mudou e a extensão não encontrou os campos.' };
      await krWaitForLoginNavigation(tabId, antes);
      return await krResultadoLogin(tabId, user);
    }

    // reCAPTCHA manual: a aba aparece com usuário e senha preenchidos e travados
    const ok = await krNoPrazo(krExecInTab(tabId, krPreencherLogin, [{ user, pass }]));
    if (!ok) return { ok: false, erro: 'A tela de login da Intranet mudou e a extensão não encontrou os campos.' };
    await chrome.tabs.update(tabId, { active: true });
    const ate = Date.now() + KR_VALIDAR_MANUAL_MS;
    while (Date.now() < ate) {
      await krSleep(KR_LOGIN_POLL_INTERVAL_MS);
      let tab;
      try { tab = await chrome.tabs.get(tabId); } catch (e) {
        tabId = null;
        return { ok: false, erro: 'A aba da Intranet foi fechada antes da entrada.' };
      }
      if (tab.status !== 'complete') continue;
      // a marca some quando a página troca: o login foi enviado
      const marcada = await krNoPrazo(krExecInTab(tabId, () => !!window.__sktLoginPreenchido, []), true);
      if (!marcada) return await krResultadoLogin(tabId, user);
    }
    return { ok: false, erro: 'A entrada na Intranet não foi concluída em 3 minutos.' };
  } catch (e) {
    return { ok: false, erro: 'A Intranet não respondeu à entrada. Confira usuário e senha e tente de novo.' };
  } finally {
    if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
  }
}

/** Depois do envio: fora da tela de login é sucesso; na tela de login, recusado. */
async function krResultadoLogin(tabId, user) {
  const tab = await chrome.tabs.get(tabId);
  const status = await krNoPrazo(krExecInTab(tabId, krCheckPageStatus, []));
  if (status && !status.looksLikeLogin && !/loginCheck\.php/i.test(tab.url)) return { ok: true, usuario: user };
  const msg = status ? await krNoPrazo(krExecInTab(tabId, krMensagemLogin, [])) : '';
  return { ok: false, erro: msg ? `A Intranet recusou a entrada: ${msg}` : 'A Intranet recusou o usuário ou a senha.' };
}

/** Página parada num alert() não responde ao script: desiste depois de alguns segundos. */
function krNoPrazo(promise, fallback = null) {
  return Promise.race([promise.catch(() => fallback), krSleep(KR_PASSO_MS).then(() => fallback)]);
}

// Injetada na página de login: preenche sem enviar e trava os campos.
function krPreencherLogin(creds) {
  const user = document.getElementById('login');
  const pass = document.getElementById('password');
  if (!user || !pass) return false;
  user.value = creds.user;
  pass.value = creds.pass;
  [user, pass].forEach((el) => { el.readOnly = true; el.dispatchEvent(new Event('change', { bubbles: true })); });
  window.__sktLoginPreenchido = true;
  return true;
}

// Injetada na página de login: mensagem de erro visível, se houver.
function krMensagemLogin() {
  const el = [...document.querySelectorAll('.erro, .error, .alert, .msg, #msg, [class*="erro"], [class*="alert"], [id*="erro"]')]
    .find((e) => e.offsetParent && e.textContent.trim().length > 3 && e.textContent.trim().length < 200);
  return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

async function runKanboardRequestAutomation(payload) {
  // Tenta sem abrir aba. Só desiste para o fluxo com aba antes de gravar nada.
  try {
    const headless = await krTryHeadless(payload);
    if (headless) return headless;
  } catch (e) { /* qualquer falha cai no fluxo com aba */ }
  return runTabbedAutomation(payload);
}

// ── Envio sem aba (sessão ativa) ─────────────────────────────────────────

/**
 * Cria a solicitação por GET/POST direto. Retorna null apenas ANTES do primeiro
 * POST (sessão expirada, formulário mudou): depois de gravar, nunca reenvia —
 * no máximo abre a aba na página atual para o usuário concluir a etapa 2.
 */
async function krTryHeadless(payload) {
  const url = formUrl(payload?.sistemaId);
  const getRes = await fetch(url, { credentials: 'include', cache: 'no-store' });
  // A Intranet responde em ISO-8859-1: o texto é lido e enviado nesse charset, senão
  // "integração" chega como "integraÃ§Ã£o".
  const { text: html1, charset } = await krLerPagina(getRes);
  if (!getRes.ok || krLooksLikeLogin(getRes.url, html1) || !html1.includes('clienteId')) return null;

  const form1 = krParseFormWith(html1, 'btnSubmit');
  const names1 = {
    clienteId: krNameById(html1, 'clienteId'),
    nomeSolicitante: 'nomeSolicitante',
    tipoSolicitacao: krNameById(html1, 'tipoSolicitacao'),
    emailParaRetorno: krNameById(html1, 'emailParaRetorno'),
    titulo: krNameById(html1, 'titulo'),
    descricaoSolicitacao: 'descricaoSolicitacao',
  };
  if (!form1 || Object.values(names1).some((n) => !n)) return null;

  const body1 = new URLSearchParams(form1.fields);
  for (const [key, name] of Object.entries(names1)) body1.set(name, String(payload?.[key] ?? ''));
  const btn1 = krButtonData(html1, 'btnSubmit');
  if (btn1) body1.set(btn1[0], btn1[1]);

  const post1 = await fetch(krFormAction(form1.action, url), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: krCorpoForm(body1, charset),
  });
  const html2 = (await krLerPagina(post1)).text;
  // Sessão caiu antes de gravar, ou o formulário voltou (validação barrou):
  // o fluxo com aba recomeça e mostra o motivo ao usuário.
  if (!post1.ok || krLooksLikeLogin(post1.url, html2)) return null;
  if (html2.includes('btnSubmit') && html2.includes('clienteId')) return null;

  const info = krExtractInfoFrom(post1.url, html2);

  // Etapa 2 (classificação, criticidade e status) na mesma pegada.
  const hasStep2Data = payload?.classificacao && payload?.criticidade && payload?.statusForm;
  if (html2.includes('btnConfirmaStatus') && hasStep2Data) {
    const step2 = krStep2Body(html2, payload);
    if (step2) {
      await fetch(krFormAction(step2.action, post1.url), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: krCorpoForm(step2.body, charset),
      });
      return { solicitacaoId: info.solicitacaoId, resultUrl: info.url, manualStep2: false };
    }
  }

  // A etapa 2 existe mas não deu para concluir sem aba: mostra a página atual.
  if (html2.includes('btnConfirmaStatus')) {
    const tab = await chrome.tabs.create({ url: post1.url, active: true });
    return { solicitacaoId: info.solicitacaoId, resultUrl: info.url, tabId: tab.id, manualStep2: true };
  }
  return { solicitacaoId: info.solicitacaoId, resultUrl: info.url, manualStep2: false };
}

/** Lê a resposta no charset da página (cabeçalho, ou meta charset do HTML). */
async function krLerPagina(res) {
  const buf = await res.arrayBuffer();
  let cs = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') || '')?.[1];
  if (!cs) cs = /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(buf.slice(0, 4096)))?.[1];
  // sem charset declarado, o navegador lê como windows-1252: aqui também
  cs = (cs || 'windows-1252').toLowerCase();
  try {
    return { text: new TextDecoder(cs).decode(buf), charset: cs };
  } catch (e) {
    return { text: new TextDecoder().decode(buf), charset: 'utf-8' };
  }
}

// Fora do ISO-8859-1: a Intranet descarta (o "—" sumia). Troca pelo equivalente simples.
const SIMPLES = { '\u2014': '-', '\u2013': '-', '\u2012': '-', '\u2212': '-', '\u2018': "'", '\u2019': "'", '\u201A': "'",
  '\u201C': '"', '\u201D': '"', '\u201E': '"', '\u2026': '...', '\u2022': '*', '\u00B7': '\u00B7', '\u20AC': 'EUR',
  '\u2122': '(TM)', '\u2192': '->', '\u2190': '<-', '\u2713': 'ok', '\u00A0': ' ' };

/**
 * Corpo x-www-form-urlencoded no charset da página, como o navegador faria ao enviar o
 * formulário: em ISO-8859-1 cada letra acentuada vira um byte; travessão, aspas curvas e
 * reticências viram o equivalente simples, e o resto que não cabe vira "?".
 */
export function krCorpoForm(params, charset = 'utf-8') {
  // O navegador envia as quebras de linha de um textarea como CRLF; só "\n" a Intranet
  // junta tudo numa linha e a descrição em markdown perde a formatação.
  params = new URLSearchParams([...params.entries()].map(([k, v]) => [k, String(v).replace(/\r?\n/g, '\r\n')]));
  if (/utf-?8/i.test(charset)) return params.toString();
  const byte = (b) => '%' + b.toString(16).toUpperCase().padStart(2, '0');
  function codificar(str) {
    let out = '';
    for (const ch of String(str)) {
      const cp = ch.codePointAt(0);
      if (/[A-Za-z0-9*\-._]/.test(ch)) out += ch;
      else if (ch === ' ') out += '+';
      else if (SIMPLES[ch] && SIMPLES[ch] !== ch) out += codificar(SIMPLES[ch]);
      else if (cp < 0x80 || (cp >= 0xA0 && cp <= 0xFF)) out += byte(cp);
      else out += '%3F'; // sem equivalente no ISO-8859-1: "?" em vez de sumir ou virar código
    }
    return out;
  }
  return [...params.entries()].map(([k, v]) => `${codificar(k)}=${codificar(v)}`).join('&');
}

/** Monta o POST da etapa 2. Null se algum select não tem a opção pedida. */
function krStep2Body(html, payload) {
  const form = krParseFormWith(html, 'btnConfirmaStatus');
  if (!form) return null;
  const wanted = {
    classificacao: payload.classificacao,
    criticidade: payload.criticidade,
    statusForm: payload.statusForm,
  };
  const body = new URLSearchParams(form.fields);
  for (const [id, value] of Object.entries(wanted)) {
    const name = krNameById(html, id);
    if (!name) return null;
    const opts = form.selects[name] ?? [];
    if (opts.length && !opts.some((o) => o.value === String(value) && !o.disabled)) return null;
    body.set(name, String(value));
  }
  const btn = krButtonData(html, 'btnConfirmaStatus');
  if (btn) body.set(btn[0], btn[1]);
  return { action: form.action, body };
}

// ── Leitura de formulário sem DOM (o service worker não tem DOMParser) ────

function krAttr(tag, name) {
  return new RegExp(String.raw`(?:^|\s)${name}\s*=\s*"([^"]*)"`, 'i').exec(tag)?.[1]
      ?? new RegExp(String.raw`(?:^|\s)${name}\s*=\s*'([^']*)'`, 'i').exec(tag)?.[1]
      ?? '';
}

function krDecode(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

const krText = (html) => krDecode(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function krLooksLikeLogin(url, html) {
  return /index\.php/i.test(url) || /\bid=["']login["']/i.test(html) || /\bname=["']pwd["']/i.test(html);
}

/** name do campo a partir do id (o formulário da Intranet usa id ≠ name em alguns). */
function krNameById(html, id) {
  const tag = new RegExp(`<(?:input|select|textarea)\\b(?=[^>]*\\bid=["']${id}["'])[^>]*>`, 'i').exec(html)?.[0];
  return krAttr(tag ?? '', 'name') || null;
}

/** name/value do botão de submit, quando ele tem name (o clique envia junto). */
function krButtonData(html, id) {
  const tag = new RegExp(`<(?:button|input)\\b(?=[^>]*\\bid=["']${id}["'])[^>]*>`, 'i').exec(html)?.[0] ?? '';
  const name = krAttr(tag, 'name');
  return name ? [name, krDecode(krAttr(tag, 'value'))] : null;
}

const krFormAction = (action, pageUrl) => new URL(action || pageUrl, pageUrl).href;

/** Primeiro <form> que contém o marcador, com inputs, selects e textareas. */
function krParseFormWith(html, marker) {
  for (const m of String(html).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    if (!m[0].includes(marker)) continue;
    const fields = new Map();
    const selects = {};
    for (const im of m[2].matchAll(/<input\b[^>]*>/gi)) {
      const name = krAttr(im[0], 'name');
      if (!name) continue;
      const type = (krAttr(im[0], 'type') || 'text').toLowerCase();
      if (['submit', 'button', 'reset', 'file', 'image'].includes(type)) continue;
      if (['checkbox', 'radio'].includes(type) && !/\bchecked\b/i.test(im[0])) continue;
      fields.set(name, krDecode(krAttr(im[0], 'value')));
    }
    for (const sm of m[2].matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
      const name = krAttr(sm[1], 'name');
      if (!name) continue;
      const opts = [...sm[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((o) => ({
        value: /\bvalue\s*=/i.test(o[1]) ? krDecode(krAttr(o[1], 'value')) : krText(o[2]),
        disabled: /\bdisabled\b/i.test(o[1]),
        selected: /\bselected\b/i.test(o[1]),
      }));
      selects[name] = opts;
      const sel = opts.find((o) => o.selected) ?? opts[0];
      fields.set(name, sel?.value ?? '');
    }
    for (const tm of m[2].matchAll(/<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
      const name = krAttr(tm[1], 'name');
      if (name) fields.set(name, krText(tm[2]));
    }
    return { action: krDecode(krAttr(m[1], 'action')), fields, selects };
  }
  return null;
}

/** Número da solicitação pela URL final ou pelo texto da página de resultado. */
function krExtractInfoFrom(url, html) {
  let solicitacaoId = /solicitacaoId=(\d{3,7})/i.exec(url)?.[1] ?? null;
  if (!solicitacaoId) {
    solicitacaoId = /solicita[cç][aã]o[^\d]{0,20}(\d{4,7})/i.exec(krText(html))?.[1] ?? null;
  }
  return { solicitacaoId, url };
}

// ── Envio com aba (login, captcha e imprevistos) ─────────────────────────

async function runTabbedAutomation(payload) {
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