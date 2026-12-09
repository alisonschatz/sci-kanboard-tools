import "../shared/messages.js";
import { SETTINGS_KEY, normalizeSettings } from "../shared/settings.js";

// Popup: cinco abas fixas (Horas, Erros, Solicitação, Modelos, Atalhos).
// "Horas" mostra o expediente e o apontamento de horas nos cards; "Atalhos"
// reúne os sites e as páginas que a extensão complementa.

const { icons, escapeHtml, relativeTime, clockTime, send } = UI;
const Message = globalThis.SKTMessage;
const KANBOARD_URL = 'https://kanboard.sci.com.br';
const PAINEL_URL = 'https://painel-erros-sql.sci.com.br/';
const INTRANET_URL = 'https://www.s1991.com.br/';
const DEFAULT_BACKLOG = '43';
const REQUEST_DEFAULTS_KEY = 'kanboardRequestDefaults';
const $ = (id) => document.getElementById(id);
const esc = escapeHtml;
const sm = (svg, size = 14) => svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);

// Motivos da pausa: escolher é obrigatório; "Sem motivo" grava o comentário padrão.
const PAUSE_REASONS = ['Almoço', 'Reunião', 'Intervalo', 'Fim do expediente'];

const TAB_ICONS = {
  agora: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>',
  modelos: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  solicitacao: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>',
  erros: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v5.5c0 1.66 3.36 3 7.5 3M19.5 6v4M4.5 11.5V17c0 1.66 3.36 3 7.5 3"/><path d="M18 14v3.2M18 20.2v.1"/></svg>',
  atalhos: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
};
const SITE_ICONS = {
  kanboard: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></svg>',
  painel: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/></svg>',
  intranet: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  backlog: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h4M3 12h4M3 19h4M10 5h11M10 12h11M10 19h11"/></svg>',
};
const CHEVRON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

let view = 'agora';
let catalog = [];
let library = null;
let snippets = [];
let usage = {};
let monitorStatus = null;
let settings = normalizeSettings({});
let syncInfo = { status: null, lastSync: null };
let requestDefaults = {};
let profile = null;
let checking = false;
let accessMissing = false;
let contas = { kanboard: false, intranet: false, painel: false };
let cloudAvailable = false;
let painelResumo = null;
let atualizandoErros = false;
let busy = '';          // ação do expediente em andamento ("pausar", "retomar"…), para o botão mostrar o progresso
let flashError = '';     // erro curto mostrado no cartão do expediente

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "hoje às 13:30", "amanhã às 08:00", "segunda às 08:00". */
function whenText(t) {
  if (!t) return '';
  const d = new Date(t);
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  const time = clockTime(t);
  if (days <= 0) return `hoje, ${time}`;
  if (days === 1) return `amanhã, ${time}`;
  if (days < 7) return `${WEEKDAYS[d.getDay()]}, ${time}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, ${time}`;
}
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "38 min", "1 h 05 min". */
function duration(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

const minOf = (t) => { const d = new Date(t); return d.getHours() * 60 + d.getMinutes(); };
const hhmmMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

/** Onde caiu um início fora do horário: "antes do horário", "no intervalo" ou "depois do horário". */
function foraDoHorario(t) {
  const d = new Date(t);
  if (!settings.days.includes(d.getDay())) return 'fora dos dias de trabalho';
  const ivs = settings.workIntervals.map((i) => ({ s: hhmmMin(i.start), e: hhmmMin(i.end) })).sort((a, b) => a.s - b.s);
  const m = minOf(t);
  if (!ivs.length || m < ivs[0].s) return 'antes do horário';
  if (m >= ivs.at(-1).e) return 'depois do horário';
  return 'no intervalo';
}

/** Textos de cada fase. Só desenvolvimento e teste têm pausa e retomada pela extensão. */
const FASE = {
  desenvolvimento: { andamento: 'Em desenvolvimento', parado: 'Desenvolvimento parado', o: 'o desenvolvimento' },
  teste: { andamento: 'Em teste', parado: 'Teste parado', o: 'o teste' },
};
const faseDe = (c) => FASE[c?.fase] || null;
/** "o teste do #123" / "o desenvolvimento do #123" / "o #123" */
const oQue = (c) => (faseDe(c) ? `${faseDe(c).o} do #${c.taskId}` : `o #${c.taskId}`);
const pausavel = (c) => c.running && c.acao;
const retomavel = (c) => c.paused && !c.running && c.acao;

const ORIGEM_PAUSA = {
  manual: 'pela extensão', 'pausa-dia': 'na pausa do expediente', fim: 'no fim do expediente',
  kanboard: 'no Kanboard', troca: 'ao retomar outro card',
};

/** "EM DESENVOLVIMENTO" → "Em desenvolvimento". */
function tidyColumn(name) {
  const text = String(name || '').trim();
  if (!text || text !== text.toUpperCase()) return text;
  const lower = text.toLocaleLowerCase('pt-BR');
  return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
}

document.addEventListener('DOMContentLoaded', init);

async function init() {
  $('openOptions').innerHTML = icons.settings;
  $('searchIcon').innerHTML = icons.search;
  document.querySelectorAll('[data-ico]').forEach((el) => { el.innerHTML = TAB_ICONS[el.dataset.ico]; });
  document.querySelectorAll('.backlog-go').forEach((el) => { el.innerHTML = CHEVRON; });
  send({ action: Message.cloudStatus }).then((s) => { cloudAvailable = !!s?.available; if (view === 'atalhos') renderAtalhos(); });

  const [data, sync] = await Promise.all([
    chrome.storage.local.get(['userInfo', 'teamSnippets', 'snippetLibrary', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus', REQUEST_DEFAULTS_KEY, 'painelResumo', ...CONTA_KEYS]),
    chrome.storage.sync.get(SETTINGS_KEY),
  ]);
  settings = normalizeSettings(sync[SETTINGS_KEY] || {});
  catalog = data.teamSnippets || [];
  library = data.snippetLibrary || null;
  publishSnippets();
  usage = data.usageStats || {};
  syncInfo = { status: data.syncStatus, lastSync: data.lastSync };
  monitorStatus = data.monitorStatus || null;
  requestDefaults = data[REQUEST_DEFAULTS_KEY] || {};
  profile = data.userInfo || null;
  contas = lerContas(data);
  painelResumo = data.painelResumo || null;

  bindEvents();
  renderRequest();
  atualizarBadgeErros();
  showView('agora');
  checkAccess();
  setInterval(() => { if (view === 'agora') renderAgora(); else if (view === 'modelos') renderSync(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('atalhos').addEventListener('click', onAtalhosClick);
  $('erros').addEventListener('click', onErrosClick);
  $('requestGate').addEventListener('click', (e) => { const b = e.target.closest('[data-conectar]'); if (b) openOptions(b.dataset.conectar); });
  document.querySelectorAll('.tab[data-view]').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));
  document.querySelectorAll('.backlog').forEach((btn) => btn.addEventListener('click', () => openBacklog(btn.dataset.backlog)));
  $('search').addEventListener('input', renderSnippets);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('snippetGroups').querySelector('.snippet')?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); $('snippetGroups').querySelector('.snippet')?.focus(); }
  });
  $('snippetGroups').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...$('snippetGroups').querySelectorAll('.snippet')];
    const i = all.indexOf(e.target.closest('.snippet'));
    if (i < 0) return;
    e.preventDefault();
    const next = all[i + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) next.focus(); else if (e.key === 'ArrowUp') $('search').focus();
  });
  $('syncNow').addEventListener('click', syncNow);
  $('agora').addEventListener('click', onAgoraClick);
  $('sheetBackdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('sheet').hidden) { e.preventDefault(); closeSheet(); }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[SETTINGS_KEY]) {
      settings = normalizeSettings(changes[SETTINGS_KEY].newValue || {});
      if (view === 'agora') renderAgora();
    }
    if (area !== 'local') return;
    if (changes.teamSnippets) catalog = changes.teamSnippets.newValue || [];
    if (changes.snippetLibrary) library = changes.snippetLibrary.newValue || null;
    if (changes.teamSnippets || changes.snippetLibrary) { publishSnippets(); if (view === 'modelos') renderSnippets(); }
    if (changes.usageStats) usage = changes.usageStats.newValue || {};
    if (changes.syncStatus || changes.lastSync) {
      chrome.storage.local.get(['syncStatus', 'lastSync']).then((d) => { syncInfo = { status: d.syncStatus, lastSync: d.lastSync }; renderSync(); });
    }
    if (changes.monitorStatus) { monitorStatus = changes.monitorStatus.newValue; if (view === 'agora' && $('sheet').hidden) renderAgora(); }
    if (changes.userInfo) { profile = changes.userInfo.newValue; renderHeader(); }
    if (changes[REQUEST_DEFAULTS_KEY]) { requestDefaults = changes[REQUEST_DEFAULTS_KEY].newValue || {}; renderRequest(); }
    if (CONTA_KEYS.some((k) => changes[k])) {
      chrome.storage.local.get(CONTA_KEYS).then((d) => { contas = lerContas(d); renderRequest(); if (view === 'atalhos') renderAtalhos(); if (view === 'erros') renderErros(); });
    }
    if (changes.painelResumo) { painelResumo = changes.painelResumo.newValue || null; if (view === 'erros') renderErros(); else atualizarBadgeErros(); }
  });
}

/** Só a presença das contas salvas; o token é conferido quando a Nova solicitação abre. */
const CONTA_KEYS = ['kbCreds', 'intranet', 'painelErros'];
function lerContas(d) {
  return {
    kanboard: !!(d.kbCreds?.user && d.kbCreds?.token),
    intranet: !!(d.intranet?.user && d.intranet?.pass),
    painel: !!(d.painelErros?.user && d.painelErros?.pass),
  };
}

function publishSnippets() {
  snippets = globalThis.SCILibrary ? SCILibrary.resolve(catalog, library) : catalog;
}

function openOptions(section) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html${section ? '#' + section : ''}`) });
  window.close();
}

function showView(name) {
  view = ['agora', 'modelos', 'solicitacao', 'erros', 'atalhos'].includes(name) ? name : 'agora';
  $('viewAgora').hidden = view !== 'agora';
  $('viewModelos').hidden = view !== 'modelos';
  $('viewSolicitacao').hidden = view !== 'solicitacao';
  $('viewErros').hidden = view !== 'erros';
  $('viewAtalhos').hidden = view !== 'atalhos';
  document.querySelectorAll('.tab[data-view]').forEach((t) => {
    if (t.dataset.view === view) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  renderHeader();
  if (view === 'agora') renderAgora();
  if (view === 'modelos') { renderSnippets(); renderSync(); $('search').focus(); }
  if (view === 'solicitacao') ($('requestGate').hidden ? document.querySelector('.backlog.is-last') || document.querySelector('.backlog') : $('requestGate').querySelector('button'))?.focus();
  if (view === 'atalhos') renderAtalhos();
  if (view === 'erros') { renderErros(); if (contas.painel && Date.now() - (painelResumo?.em || 0) > 2 * 60000) atualizarErros(); }
}

// ── Cabeçalho ────────────────────────────────────────────────────────────

function renderHeader() {
  const title = { agora: 'Controle de horas', modelos: 'Modelos', solicitacao: 'Nova solicitação', erros: 'Erros SQL', atalhos: 'Atalhos' }[view];
  $('screenTitle').textContent = title;
  const sub = $('screenSub');
  const actions = $('headerActions');
  actions.innerHTML = '';
  if (view === 'modelos') {
    sub.textContent = 'Clique para copiar o atalho';
    actions.innerHTML = '<button type="button" class="link-btn" id="manageModels" title="Criar, editar ou ocultar modelos">Gerenciar</button>';
    $('manageModels').addEventListener('click', () => openOptions('modelos'));
    return;
  }
  if (view === 'solicitacao') {
    sub.textContent = 'Abre no Kanboard e fica registrada na Intranet';
    return;
  }
  if (view === 'atalhos') {
    sub.textContent = 'Os sistemas que a extensão complementa';
    return;
  }
  if (view === 'erros') {
    sub.textContent = 'Resumo do painel de erros SQL';
    if (contas.painel) {
      const em = painelResumo?.em;
      actions.innerHTML = `<button type="button" class="check-btn${atualizandoErros ? ' spinning' : ''}" id="atualizarErros" title="${em ? `Atualizado às ${clockTime(em)}. Atualizar agora.` : 'Atualizar agora'}" aria-label="Atualizar o resumo do painel">
        <span>${atualizandoErros ? 'Atualizando…' : em ? relativeTime(em) : ''}</span>${sm(icons.refresh, 14)}</button>`;
      $('atualizarErros').addEventListener('click', atualizarErros);
    }
    return;
  }
  const name = profile?.name?.trim();
  if (name) {
    sub.textContent = [name, profile.role].filter(Boolean).join(' · ');
  } else {
    sub.innerHTML = '<button type="button" class="link-btn" title="Nome, cargo e setor entram na assinatura dos modelos">Preencher meu perfil</button>';
    sub.querySelector('button').addEventListener('click', () => openOptions('perfil'));
  }
  const live = ['working', 'off', 'day-paused', 'ended', 'error'].includes(monitorStatus?.state);
  if (live && !accessMissing) {
    const at = monitorStatus?.at;
    actions.innerHTML = `<button type="button" class="check-btn${checking ? ' spinning' : ''}" id="checkNow" title="${at ? `Última verificação às ${clockTime(at)}. Verificar agora.` : 'Verificar agora'}" aria-label="Verificar os cards agora">
      <span>${checking ? 'Verificando…' : at ? relativeTime(at) : ''}</span>${sm(icons.refresh, 14)}</button>`;
    $('checkNow').addEventListener('click', checkNow);
  }
}

// ── Agora ────────────────────────────────────────────────────────────────

/** Períodos de hoje (minutos desde 0h) se hoje é dia de trabalho. */
function todayIntervals() {
  if (!settings.days.includes(new Date().getDay())) return [];
  return settings.workIntervals.map((i) => ({ start: hhmmMin(i.start), end: hhmmMin(i.end), from: i.start, to: i.end }))
    .filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
}

/** Linha do tempo do dia: cada período entre os seus horários, o que já passou e onde está agora. */
function dayBar() {
  const ivs = todayIntervals();
  if (!ivs.length) return '';
  const nowMin = minOf(Date.now());
  const segs = ivs.map((i, n) => {
    const pct = ((Math.min(Math.max(nowMin, i.start), i.end) - i.start) / (i.end - i.start)) * 100;
    const aqui = nowMin >= i.start && nowMin < i.end ? `<i class="tl-agora" style="left:${pct.toFixed(1)}%"></i>` : '';
    return `${n ? '<span class="tl-pausa" aria-hidden="true"></span>' : ''}<span class="tl-hora">${i.from}</span>`
      + `<span class="tl-seg" style="flex:${i.end - i.start}"><i class="tl-feito" style="width:${pct.toFixed(1)}%"></i>${aqui}</span><span class="tl-hora">${i.to}</span>`;
  }).join('');
  return `<div class="timeline" role="img" aria-label="Horário de hoje: ${ivs.map((i) => `${i.from} às ${i.to}`).join(' e ')}">${segs}</div>`;
}

const STATE_META = {
  working: { dot: 'green', title: 'Em expediente' },
  off: { dot: 'gray', title: 'Fora do expediente' },
  'day-paused': { dot: 'amber', title: 'Expediente pausado' },
  ended: { dot: 'gray', title: 'Expediente encerrado' },
  error: { dot: 'red', title: 'Sem resposta do Kanboard' },
};

function button(id, label, { kind = 'secondary', icon = '', title = '', block = false } = {}) {
  const loading = busy === id;
  return `<button type="button" class="btn btn-${kind}${block ? ' btn-block' : ''}${loading ? ' loading' : ''}" data-act="${id}"${title ? ` title="${esc(title)}"` : ''}${loading ? ' disabled aria-busy="true"' : ''}>
    ${loading ? '<span class="spinner" aria-hidden="true"></span>' : icon}<span>${esc(loading ? BUSY_LABEL[id] || 'Aguarde…' : label)}</span></button>`;
}
/** Botão arredondado do cartão do expediente. */
function chipButton(id, label, { icon = '', title = '' } = {}) {
  const loading = busy === id;
  return `<button type="button" class="chip-btn" data-act="${id}"${title ? ` title="${esc(title)}"` : ''}${loading ? ' disabled aria-busy="true"' : ''}>
    ${loading ? '<span class="spinner" aria-hidden="true"></span>' : icon}<span>${esc(loading ? BUSY_LABEL[id] || 'Aguarde…' : label)}</span></button>`;
}
const BUSY_LABEL = { start: 'Iniciando…', resume: 'Retomando…', end: 'Encerrando…', pauseDay: 'Pausando…', retry: 'Verificando…', pauseNow: 'Pausando…', overtime: 'Aguarde…' };

function heroCard(s) {
  const meta = STATE_META[s.state];
  const snoozed = (s.snoozedUntil || 0) > Date.now() && ['working', 'off'].includes(s.state);
  const sch = s.schedule || {};
  const err = flashError ? `<p class="hero-error" role="alert">${esc(flashError)}</p>` : '';

  if (s.state === 'working') {
    const ov = s.override;
    const notes = [];
    let origem = '';
    if (ov?.mode === 'on' && ov.horaExtra) {
      notes.push(`A pausa automática volta às ${clockTime(ov.until)}, com 5 minutos de aviso.`);
    } else if (ov?.mode === 'on') {
      const onde = foraDoHorario(ov.since);
      if (ov.origem?.taskId) {
        origem = `<button type="button" class="origem" data-act="open" data-ref="${esc(ov.origem.ref)}" title="Abrir o card no Kanboard">
            ${CLOCK}<span>Começou às <b>${clockTime(ov.since)}</b>, ${onde}, ${ov.auto ? 'quando o card' : 'ao retomar o card'} <b>#${esc(ov.origem.taskId)}</b> ${esc(ov.origem.title || '')} ${ov.auto ? 'começou a contar tempo' : ''}</span></button>`;
      } else {
        origem = `<p class="origem">${CLOCK}<span>Começou às <b>${clockTime(ov.since)}</b>, ${onde}, pelo botão Iniciar expediente.</span></p>`;
      }
    }
    if (snoozed) notes.push(`Avisos em silêncio até ${clockTime(s.snoozedUntil)}.`);
    const fimPerto = !ov?.horaExtra && sch.until && sch.until - Date.now() <= 15 * 60000 && sch.until > Date.now();
    const title = ov?.horaExtra ? 'Hora extra' : 'Expediente';
    const faltam = sch.until && sch.until > Date.now() ? `<span class="hero-side">faltam <b>${duration(sch.until - Date.now()).replace(/(\d+ h \d+) min$/, '$1')}</b></span>` : '';
    const sino = `<button type="button" class="icon-btn chip-icon" data-act="snooze" aria-label="${snoozed ? 'Reativar avisos' : 'Silenciar avisos por 1 hora'}" title="${snoozed ? 'Reativar avisos agora' : 'Silenciar avisos por 1 hora. A pausa automática continua valendo.'}">${sm(snoozed ? icons.bell : icons.bellOff, 15)}</button>`;
    return `<section class="hero hero-compacto" aria-label="Expediente">
        <div class="hero-head"><span class="dot green"></span><strong>${title}</strong>${sch.until ? `<span class="hero-sub">até ${clockTime(sch.until)}</span>` : ''}${faltam}</div>
        ${ov?.horaExtra ? '' : dayBar()}
        ${origem}
        ${notes.length ? `<p class="hero-note">${notes.join(' ')}</p>` : ''}
        ${fimPerto ? `<p class="hero-hint">O expediente termina às ${clockTime(sch.until)}. <button type="button" class="link-btn" data-act="overtime">Vou fazer hora extra</button></p>` : ''}${err}
        <div class="hero-chips">
          ${ov?.horaExtra
            ? chipButton('overtime', 'Estender', { icon: sm(icons.clock, 13), title: 'Mais tempo de hora extra' })
            : chipButton('pauseDay', 'Pausar', { icon: sm(icons.pause, 13), title: 'Pausa os apontamentos em andamento, com o motivo, e silencia os avisos até a retomada.' })}
          ${chipButton('end', 'Encerrar o dia', { icon: sm(icons.moon, 13), title: 'Pausa os cards em andamento e desliga os avisos até o próximo expediente.' })}
          ${sino}
        </div>
      </section>`;
  }

  if (s.state === 'day-paused') {
    const p = s.dayPause || {};
    return `<section class="hero amber" aria-label="Expediente">
        <div class="hero-head"><span class="dot amber"></span><strong>${meta.title}</strong></div>
        ${p.since ? `<div class="hero-big"><span class="big">${duration(Date.now() - p.since)}</span><span class="big-sub">${p.reason ? `de ${esc(p.reason.toLowerCase())}, ` : ''}desde ${clockTime(p.since)}</span></div>` : ''}
        <p class="hero-text">Avisos em silêncio. Ao retomar, você escolhe qual card volta a contar tempo.</p>${err}
        ${button('resume', 'Retomar expediente', { kind: 'primary', icon: PLAY, block: true })}
        ${button('end', 'Encerrar o dia', { kind: 'ghost', block: true })}
      </section>`;
  }

  if (s.state === 'off' && s.grace && s.grace.pauseAt > Date.now()) {
    const g = s.grace;
    const faltam = Math.max(0, Math.ceil((g.pauseAt - Date.now()) / 60000));
    return `<section class="hero amber" aria-label="Fim do expediente">
        <div class="hero-head"><span class="dot amber"></span><strong>Expediente terminou às ${clockTime(g.endedAt)}</strong></div>
        <div class="hero-big"><span class="big">${faltam} min</span><span class="big-sub">até a pausa automática, às ${clockTime(g.pauseAt)}</span></div>
        <p class="hero-text">${g.cards === 1 ? 'O card em andamento será pausado.' : `Os ${g.cards} cards em andamento serão pausados.`} Com hora extra, eles continuam contando.</p>${err}
        <div class="hero-actions">
          ${button('overtime', 'Fazer hora extra', { kind: 'primary', icon: sm(icons.clock) })}
          ${button('pauseNow', 'Pausar agora', { icon: sm(icons.pause) })}
        </div>
      </section>`;
  }

  if (s.state === 'off' || s.state === 'ended') {
    const ended = s.state === 'ended';
    return `<section class="hero" aria-label="Expediente">
        <div class="hero-head"><span class="dot gray"></span><strong>${meta.title}</strong>${ended && s.override?.since ? `<span class="hero-side">às ${clockTime(s.override.since)}</span>` : ''}</div>
        ${sch.nextStart ? `<div><p class="hero-label">Próximo expediente</p><p class="hero-when">${cap(whenText(sch.nextStart))}</p></div>` : ''}
        <p class="hero-text">${ended ? 'Os avisos ficam desligados até o próximo expediente.' : 'Fora do horário, os apontamentos não são acompanhados e os avisos ficam desligados.'}${snoozed ? ` Avisos em silêncio até ${clockTime(s.snoozedUntil)}.` : ''}</p>${err}
        ${ended
          ? button('start', 'Retomar expediente', { kind: 'primary', icon: PLAY, block: true, title: 'Desfaz o encerramento e volta a acompanhar agora.' })
          : button('start', 'Iniciar expediente agora', { icon: PLAY, block: true, title: 'Começa agora. Os apontamentos não são pausados até o fim do próximo período.' })}
      </section>`;
  }

  // error
  return `<section class="hero red" aria-label="Expediente">
      <div class="hero-head"><span class="dot red"></span><strong>${meta.title}</strong></div>
      <p class="hero-text">${esc(s.error || 'O Kanboard não respondeu. Os cards atualizam sozinhos quando ele voltar.')}</p>${err}
      <div class="hero-actions">
        ${button('retry', 'Tentar de novo', { kind: 'primary', icon: sm(icons.refresh) })}
        <button type="button" class="btn btn-ghost" data-act="account">Revisar conta</button>
      </div>
    </section>`;
}

function cardWhere(c) {
  const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let column = tidyColumn(c.column);
  if (c.paused && /^(pausad|parad)/.test(fold(column))) column = '';
  const since = c.paused && c.pausedAt ? `pausado ${relativeTime(c.pausedAt)}${ORIGEM_PAUSA[c.origem] ? ` ${ORIGEM_PAUSA[c.origem]}` : ''}` : '';
  return [since, column, c.subtask].filter(Boolean).join(' · ');
}

const cardTitle = (c) => `<span class="card-id">#${esc(c.taskId)}</span> ${esc(c.title)}`;

function cardLists(s) {
  const cards = s.cards || [];
  const running = cards.filter(pausavel);
  const outros = cards.filter((c) => c.running && !c.acao);
  const paused = cards.filter(retomavel);
  const openBtn = (c, cls) => `<button type="button" class="${cls}-open" data-act="open" data-ref="${esc(c.ref)}" title="Abrir o requisito no Kanboard">`;
  let html = '';
  if (running.length) {
    html += `<section aria-label="Apontando agora"><h2 class="section-title">Apontando agora</h2>
      ${running.map((c) => `<div class="card running" data-ref="${esc(c.ref)}">
          ${openBtn(c, 'card')}
            <span class="card-title">${cardTitle(c)}</span>
            <span class="card-meta"><span class="pill green"><i></i>${faseDe(c)?.andamento || "Apontando"}</span>${esc(c.since ? `desde ${clockTime(c.since)} · ${duration(Date.now() - c.since)}` : cardWhere(c))}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="pauseCard" data-ref="${esc(c.ref)}" title="Pausar ${esc(oQue(c))}" aria-label="Pausar ${esc(oQue(c))}">Pausar</button>
        </div>`).join('')}</section>`;
  }
  const voltou = s.reprovados || [];
  if (voltou.length) {
    html += `<section aria-label="Voltou do teste"><h2 class="section-title">Voltou do teste · ${voltou.length}</h2><div class="list">
      ${voltou.map((r) => `<button type="button" class="row-open row-go" data-act="open" data-ref="${esc(r.ref)}" title="Abrir o card no Kanboard">
          <span><span class="row-title">${cardTitle(r)}</span><span class="row-meta"><span class="pill red">Reprovado no teste</span>${esc(r.subtaskTitle)}</span></span>${CHEVRON}</button>`).join('')}</div></section>`;
  }
  if (paused.length) {
    html += `<section aria-label="Pausados"><h2 class="section-title">Pausados · ${paused.length}</h2><div class="list">
      ${paused.map((c) => {
        const pill = `<span class="pill amber">${faseDe(c)?.parado || 'Parado'}</span>`;
        const acao = busy === `resume:${c.ref}`
          ? '<span class="spinner" aria-label="Retomando"></span>'
          : `<button type="button" class="btn btn-secondary btn-sm btn-retomar" data-act="resumeCard" data-ref="${esc(c.ref)}" title="Retomar ${esc(oQue(c))}" aria-label="Retomar ${esc(oQue(c))}">${PLAY}Retomar</button>`;
        return `<div class="row" data-ref="${esc(c.ref)}">
          ${openBtn(c, 'row')}
            <span class="row-title">${cardTitle(c)}</span><span class="row-meta">${pill}${esc(cardWhere(c))}</span>
          </button>
          ${acao}
        </div>`;
      }).join('')}</div></section>`;
  }
  if (outros.length) {
    html += `<section aria-label="Outros apontamentos"><h2 class="section-title">Outros apontamentos · ${outros.length}</h2>
      <p class="section-note">Status fora de desenvolvimento e teste: pausa e retomada só no Kanboard.</p><div class="list">
      ${outros.map((c) => `<div class="row">${openBtn(c, 'row')}
          <span class="row-title">${cardTitle(c)}</span><span class="row-meta"><span class="pill gray">${esc(c.statusName || 'Em andamento')}</span>${esc(cardWhere(c))}</span></button></div>`).join('')}</div></section>`;
  }
  if (!cards.length && !voltou.length && ['working', 'off', 'day-paused', 'ended'].includes(s.state)) {
    html += '<p class="empty-note"><strong>Nenhum card em andamento ou pausado</strong>Os cards em andamento nas sprints acompanhadas aparecem aqui.</p>';
  }
  return html;
}

function alertsHtml(s) {
  const alerts = s.alerts || [];
  return alerts.map((a) => (a.ref
    ? `<button type="button" class="alert" data-act="open" data-ref="${esc(a.ref)}" title="${esc(a.message || '')}">${CLOCK}<span class="alert-text"><strong>${esc(a.title || 'Atenção')}</strong> ${esc(a.message || '')}</span><span class="alert-go">Abrir</span></button>`
    : `<div class="alert">${CLOCK}<span class="alert-text"><strong>${esc(a.title || 'Atenção')}</strong> ${esc(a.message || '')}</span></div>`)).join('');
}

/** Primeiros passos dentro do popup: conta, sprints e horário. */
function setupHtml(s) {
  const connected = s.state !== 'not-configured';
  const sprintsOk = !['not-configured', 'choose-sprint'].includes(s.state);
  const step = (n, done, current, title, text, action) => `<li class="step${done ? ' done' : ''}${!done && !current ? ' later' : ''}">
      <span class="step-num" aria-hidden="true">${done ? sm(icons.check, 13) : n}</span>
      <div class="step-body"><strong>${title}</strong><p>${text}</p>${current ? action : ''}</div>
      ${done ? '<span class="sr-only">concluído</span>' : ''}</li>`;
  const p = settings.workIntervals.map((i) => `${i.start}–${i.end}`).join(' e ');
  return `<div class="intro"><h2>Primeiros passos</h2>
      <p>Avisos de apontamento parado e pausa automática no intervalo e no fim do dia, com a conta do Kanboard conectada.</p></div>
    <ol class="steps">
      ${step(1, connected, !connected, 'Conta do Kanboard', 'Usuário e token da API. Configurações salvas antes voltam sozinhas.', '<button type="button" class="btn btn-primary" data-act="connect">Conectar</button>')}
      ${step(2, sprintsOk, connected && !sprintsOk, 'Sprints acompanhadas', connected ? 'Onde estão os seus cards.' : 'Onde estão os seus cards. Disponível depois de conectar.', '<button type="button" class="btn btn-primary" data-act="sprints">Escolher sprints</button>')}
      ${step(3, false, false, 'Horário de trabalho', `Já vem com ${p}. Dá para mudar nas configurações.`, '')}
    </ol>`;
}

function renderAgora() {
  const s = accessMissing ? { state: 'no-access' } : (monitorStatus || { state: 'idle' });
  renderHeader();
  const host = $('agora');
  if (['not-configured', 'choose-sprint'].includes(s.state)) { host.innerHTML = setupHtml(s); return; }
  if (s.state === 'idle') {
    host.innerHTML = '<section class="hero" aria-busy="true"><div class="hero-head"><span class="spinner" aria-hidden="true"></span><strong>Verificando seus cards…</strong></div><p class="hero-text">A primeira verificação leva até 1 minuto.</p></section>';
    return;
  }
  if (s.state === 'disabled') {
    host.innerHTML = `<section class="hero"><div class="hero-head"><span class="dot gray"></span><strong>Controle de horas desligado</strong></div>
      <p class="hero-text">Ligado, a extensão avisa sobre apontamento parado e pausa os cards no intervalo e no fim do dia.</p>
      <button type="button" class="btn btn-primary btn-block" data-act="enable">Ligar nas configurações</button></section>`;
    return;
  }
  if (s.state === 'no-access') {
    host.innerHTML = `<section class="hero red"><div class="hero-head"><span class="dot red"></span><strong>Acesso aos sites desativado</strong></div>
      <p class="hero-text">Sem esse acesso, a extensão não lê seus cards nem cria solicitações.</p>
      <button type="button" class="btn btn-primary btn-block" data-act="grant">Permitir acesso</button></section>`;
    return;
  }
  host.innerHTML = heroCard(s) + alertsHtml(s) + cardLists(s);
}

async function onAgoraClick(e) {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const ref = el.dataset.ref;
  switch (el.dataset.act) {
    case 'open': return openCard(ref);
    case 'pauseCard': return openPauseSheet({ ref });
    case 'pauseDay': return openPauseSheet({});
    case 'end': return askEndDay();
    case 'start': return askStart();
    case 'resume': return askResumeDay();
    case 'resumeCard': return askResumeCard(ref);
    case 'overtime': return openOvertimeSheet();
    case 'pauseNow': return runAction('pauseNow', Message.monitorPauseNow, 'Não foi possível pausar.');
    case 'retry': return checkNow();
    case 'snooze': return toggleSnooze();
    case 'account': case 'connect': return openOptions('kanboard');
    case 'sprints': case 'enable': return openOptions('cronometro');
    case 'grant': return grantAccess();
    default: return undefined;
  }
}

/** Ação do expediente com o botão em andamento e o estado novo em seguida. */
async function runAction(id, action, failText, extra = {}) {
  busy = id;
  renderAgora();
  const res = await send({ action, ...extra });
  busy = '';
  if (res?.status) monitorStatus = res.status;
  if (!res?.ok) showError(res?.error || failText);
  else if (res.failed > 0) showError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'} no Kanboard.`);
  renderAgora();
  return res;
}

function showError(text) {
  flashError = text;
  if (view === 'agora') renderAgora();
  setTimeout(() => { flashError = ''; if (view === 'agora') renderAgora(); }, 6000);
}

// ── Painel inferior (pausa e encerrar o dia) ─────────────────────────────

function openSheet(html) {
  const sheet = $('sheet');
  sheet.innerHTML = html;
  sheet.hidden = false;
  $('sheetBackdrop').hidden = false;
  requestAnimationFrame(() => sheet.classList.add('open'));
  sheet.querySelector('[data-close]')?.addEventListener('click', closeSheet);
  return sheet;
}

function closeSheet() {
  const sheet = $('sheet');
  if (sheet.hidden || sheet.classList.contains('saving')) return;
  sheet.classList.remove('open');
  $('sheetBackdrop').hidden = true;
  sheet.hidden = true;
  if (view === 'agora') renderAgora();
}

/** Escolha do motivo. Sem ref: pausa o expediente; com ref: só aquele card. */
function openPauseSheet({ ref }) {
  const card = ref ? (monitorStatus?.cards || []).find((c) => c.ref === ref) : null;
  const running = (monitorStatus?.cards || []).filter(pausavel);
  const outros = (monitorStatus?.cards || []).filter((c) => c.running && !c.acao).length;
  const reasons = PAUSE_REASONS.filter((r) => ref || r !== 'Fim do expediente');
  const nextBack = monitorStatus?.schedule?.until;
  const who = card ? oQue(card) : running.length === 1 ? oQue(running[0]) : running.length ? `os ${running.length} apontamentos de desenvolvimento e teste` : 'nenhum apontamento';
  const resumo = card
    ? `${cap(esc(who))} fica parado no Kanboard (${(faseDe(card)?.parado || "parado").toLowerCase()}), com o motivo como comentário.`
    : `${running.length ? `${cap(esc(who))} ${running.length > 1 ? 'ficam parados' : 'fica parado'} no Kanboard, com o motivo como comentário.` : 'Nenhum apontamento de desenvolvimento ou teste em andamento.'} Os avisos ficam em silêncio até a volta.${outros ? ` ${outros === 1 ? 'O apontamento em outro status continua' : `Os ${outros} apontamentos em outros status continuam`} como ${outros === 1 ? 'está' : 'estão'}.` : ''}`;
  let chosen = null;
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">${card ? `Pausar ${esc(oQue(card))}` : 'Pausar o expediente'}</h2>
      <p>${resumo}</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Fechar">${sm(icons.close, 16)}</button>
    </div>
    <fieldset class="reasons"><legend class="section-title">Motivo</legend>
      <div class="chips">${reasons.map((r) => `<button type="button" class="chip" data-reason="${esc(r)}" aria-pressed="false">${esc(r)}</button>`).join('')}
        <button type="button" class="chip quiet" data-reason="" aria-pressed="false">Sem motivo</button></div>
    </fieldset>
    ${!card && nextBack ? `<p class="sheet-note">${CLOCK}O expediente atual vai até ${clockTime(nextBack)}.</p>` : ''}
    <p class="sheet-error" role="alert" hidden></p>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="sheetOk" disabled>Nenhum motivo escolhido</button>
    </div>`);
  const ok = $('sheetOk');
  sheet.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('click', () => {
    chosen = chip.dataset.reason;
    sheet.querySelectorAll('.chip').forEach((c) => { c.classList.toggle('on', c === chip); c.setAttribute('aria-pressed', String(c === chip)); });
    ok.disabled = false;
    ok.textContent = chosen ? `Pausar · ${chosen}` : 'Pausar sem motivo';
  }));
  sheet.querySelector('.chip')?.focus();
  ok.addEventListener('click', async () => {
    sheet.classList.add('saving');
    ok.disabled = true;
    ok.innerHTML = '<span class="spinner" aria-hidden="true"></span>Pausando…';
    const res = card
      ? await send({ action: Message.monitorPause, ref, comment: chosen ? `pausa: ${chosen.toLowerCase()}` : '' })
      : await send({ action: Message.monitorDayPause, reason: chosen });
    sheet.classList.remove('saving');
    if (!res?.ok) {
      const err = sheet.querySelector('.sheet-error');
      err.hidden = false;
      err.textContent = res?.error || 'Não foi possível pausar.';
      ok.disabled = false;
      ok.textContent = 'Tentar de novo';
      return;
    }
    if (!card && monitorStatus) {
      // O service worker publica o estado em seguida; adianta a resposta na tela.
      monitorStatus = { ...monitorStatus, state: 'day-paused', dayPause: { reason: chosen, since: Date.now() }, alerts: [] };
    }
    if (res.failed > 0) showError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'} no Kanboard.`);
    closeSheet();
  });
}

function askEndDay() {
  const running = (monitorStatus?.cards || []).filter(pausavel).length;
  if (!running) { runAction('end', Message.monitorWorkEnd, 'Não foi possível encerrar o dia.'); return; }
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">Encerrar o dia</h2>
      <p>${running === 1 ? 'O apontamento de desenvolvimento ou teste em andamento fica parado' : `Os ${running} apontamentos de desenvolvimento e teste em andamento ficam parados`} no Kanboard. Os avisos ficam desligados até o próximo expediente.</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Fechar">${sm(icons.close, 16)}</button>
    </div>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="sheetOk">Encerrar o dia</button>
    </div>`);
  const ok = $('sheetOk');
  ok.focus();
  ok.addEventListener('click', async () => {
    sheet.classList.add('saving');
    ok.disabled = true;
    ok.innerHTML = '<span class="spinner" aria-hidden="true"></span>Encerrando…';
    const res = await send({ action: Message.monitorWorkEnd });
    sheet.classList.remove('saving');
    if (res?.status) monitorStatus = res.status;
    if (!res?.ok) showError(res?.error || 'Não foi possível encerrar o dia.');
    else if (res.failed > 0) showError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'} no Kanboard.`);
    closeSheet();
  });
}

// ── Retomar ──────────────────────────────────────────────────────────────

const pausados = () => (monitorStatus?.cards || []).filter(retomavel).sort((a, b) => (b.pausedAt || 0) - (a.pausedAt || 0));
const emAndamento = () => (monitorStatus?.cards || []).filter(pausavel);

/**
 * Escolha única num painel inferior: lista de opções, uma marcada, e o botão diz o que vai acontecer.
 * options: [{ value, label, sub }]; confirmLabel(value) -> texto do botão.
 */
function openChoiceSheet({ title, text, options, value, confirmLabel, onConfirm }) {
  let chosen = value;
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">${esc(title)}</h2>${text ? `<p>${text}</p>` : ''}</div>
      <button type="button" class="icon-btn" data-close aria-label="Fechar">${sm(icons.close, 16)}</button>
    </div>
    <div class="opcoes" role="radiogroup" aria-labelledby="sheetTitle">
      ${options.map((o) => `<button type="button" class="opcao" role="radio" data-value="${esc(o.value)}" aria-checked="${o.value === chosen}">
        <span class="opcao-marca" aria-hidden="true"></span><span class="opcao-text"><strong>${o.label}</strong>${o.sub ? `<span>${esc(o.sub)}</span>` : ''}</span></button>`).join('')}
    </div>
    <p class="sheet-error" role="alert" hidden></p>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="sheetOk"></button>
    </div>`);
  const ok = $('sheetOk');
  const sync = () => {
    sheet.querySelectorAll('.opcao').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.value === chosen)));
    ok.textContent = confirmLabel(chosen);
  };
  sheet.querySelectorAll('.opcao').forEach((b) => b.addEventListener('click', () => { chosen = b.dataset.value; sync(); }));
  sheet.querySelector('.opcoes').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...sheet.querySelectorAll('.opcao')];
    const i = all.findIndex((b) => b.dataset.value === chosen);
    const next = all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    chosen = next.dataset.value; sync(); next.focus();
  });
  sync();
  (sheet.querySelector('.opcao[aria-checked="true"]') || ok).focus();
  ok.addEventListener('click', async () => {
    sheet.classList.add('saving');
    ok.disabled = true;
    ok.innerHTML = '<span class="spinner" aria-hidden="true"></span>Aguarde…';
    const res = await onConfirm(chosen);
    sheet.classList.remove('saving');
    if (res && !res.ok) {
      const errEl = sheet.querySelector('.sheet-error');
      errEl.hidden = false;
      errEl.textContent = res.error || 'Não foi possível concluir.';
      ok.disabled = false;
      sync();
      return;
    }
    closeSheet();
  });
}

const rotuloCard = (c) => `<b>#${esc(c.taskId)}</b> ${esc(c.title || '')}`;
const curto = (c) => `#${c.taskId}`;

async function enviarERenderizar(msg) {
  const res = await send(msg);
  if (res?.status) monitorStatus = res.status;
  return res;
}

/** Retomar um card: com outro contando, pergunta se pausa o outro; fora do expediente, avisa que ele começa. */
function askResumeCard(ref) {
  const card = (monitorStatus?.cards || []).find((c) => c.ref === ref);
  if (!card || !retomavel(card)) return;
  const outros = emAndamento().filter((c) => c.ref !== ref);
  const state = monitorStatus?.state;
  const fora = state === 'off' || state === 'ended';
  const alvo = oQue(card);
  if (outros.length) {
    const quem = outros.length === 1 ? oQue(outros[0]) : `os ${outros.length} apontamentos em andamento`;
    openChoiceSheet({
      title: `Retomar ${alvo}`,
      text: outros.length === 1
        ? `${cap(esc(oQue(outros[0])))} está contando tempo agora.`
        : `${outros.length} apontamentos estão contando tempo agora.`,
      options: [
        { value: 'trocar', label: `Pausar ${esc(quem)} e retomar ${esc(alvo)}`, sub: 'Só um apontamento contando tempo' },
        { value: 'ambos', label: 'Manter os dois contando', sub: 'Os dois apontamentos seguem abertos' },
      ],
      value: 'trocar',
      confirmLabel: (v) => (v === 'trocar' ? `Pausar e retomar ${alvo}` : `Retomar ${alvo}`),
      onConfirm: (v) => resumeCard(ref, v === 'trocar'),
    });
    return;
  }
  if (fora) {
    openChoiceSheet({
      title: `Retomar ${alvo}`,
      text: `Fora do horário, retomar ${esc(alvo)} inicia o expediente agora, com este card como origem.`,
      options: [{ value: 'sim', label: `Iniciar o expediente e retomar ${esc(alvo)}`, sub: 'A pausa automática volta no fim do próximo período' }],
      value: 'sim',
      confirmLabel: () => 'Iniciar expediente e retomar',
      onConfirm: () => resumeCard(ref, false),
    });
    return;
  }
  resumeCard(ref, false).then((res) => { if (res && !res.ok) showError(res.error); });
}

async function resumeCard(ref, pausarOutros) {
  busy = `resume:${ref}`;
  renderAgora();
  const res = await enviarERenderizar({ action: Message.monitorResume, ref, pausarOutros });
  busy = '';
  renderAgora();
  return res?.ok ? res : { ok: false, error: res?.error || 'Não foi possível retomar.' };
}

/** Voltar ao trabalho com no máximo um card: a pessoa escolhe qual (ou nenhum). */
function askWithCard({ candidatos, title, text, semCardLabel, comCardLabel, action, busyId }) {
  if (!candidatos.length) return runAction(busyId, action, 'Não foi possível retomar.');
  openChoiceSheet({
    title,
    text,
    options: [
      ...candidatos.slice(0, 5).map((c) => ({ value: c.ref, label: rotuloCard(c), sub: [faseDe(c)?.parado, cardWhere(c)].filter(Boolean).join(' · ') })),
      { value: '', label: 'Nenhum card agora', sub: 'Os cards continuam pausados' },
    ],
    value: candidatos[0].ref,
    confirmLabel: (v) => {
      const c = candidatos.find((x) => x.ref === v);
      return c ? `${comCardLabel} com ${oQue(c)}` : semCardLabel;
    },
    onConfirm: async (v) => {
      const res = await enviarERenderizar({ action, ref: v || '' });
      renderAgora();
      return res?.ok ? res : { ok: false, error: res?.error || 'Não foi possível retomar.' };
    },
  });
  return undefined;
}

function askResumeDay() {
  const since = monitorStatus?.dayPause?.since || 0;
  const candidatos = pausados().filter((c) => c.origem === 'pausa-dia' && (c.pausedAt || 0) >= since - 60000);
  return askWithCard({
    candidatos, busyId: 'resume', action: Message.monitorDayResume,
    title: 'Retomar expediente',
    text: candidatos.length === 1 ? 'Este card foi pausado junto com o expediente.' : `${candidatos.length} cards foram pausados junto com o expediente. Só o card escolhido volta a contar tempo.`,
    comCardLabel: 'Retomar', semCardLabel: 'Retomar sem card',
  });
}

function askStart() {
  const ended = monitorStatus?.state === 'ended';
  const since = monitorStatus?.override?.since || 0;
  const candidatos = ended ? pausados().filter((c) => c.origem === 'fim' && (c.pausedAt || 0) >= since - 60000) : pausados();
  return askWithCard({
    candidatos, busyId: 'start', action: Message.monitorWorkStart,
    title: ended ? 'Retomar expediente' : 'Iniciar expediente agora',
    text: ended
      ? 'Só o card escolhido volta a contar tempo. Os outros continuam pausados.'
      : 'Fora do horário, o expediente vale até o fim do próximo período. O card escolhido já volta a contar tempo.',
    comCardLabel: ended ? 'Retomar' : 'Iniciar', semCardLabel: ended ? 'Retomar sem card' : 'Iniciar sem card',
  });
}

/** Hora extra: quanto tempo a mais, sem pausa automática até lá. */
function openOvertimeSheet() {
  const ov = monitorStatus?.override;
  const estendendo = ov?.mode === 'on' && ov.horaExtra;
  const label = { 30: '30 minutos', 60: '1 hora', 120: '2 horas', 0: 'Até encerrar o dia' };
  openChoiceSheet({
    title: estendendo ? 'Estender a hora extra' : 'Fazer hora extra',
    text: estendendo
      ? `A hora extra vai até ${clockTime(ov.until)}. O tempo escolhido entra depois disso.`
      : 'Os cards seguem contando e a pausa automática fica desligada até o horário escolhido. Depois dele, os mesmos 5 minutos de aviso valem de novo.',
    options: [30, 60, 120, 0].map((m) => ({ value: String(m), label: label[m], sub: m ? `até ${clockTime((estendendo ? ov.until : Date.now()) + m * 60000)}` : 'Termina com Encerrar o dia ou à meia-noite' })),
    value: '60',
    confirmLabel: (v) => (v === '0' ? 'Hora extra até encerrar o dia' : `Hora extra · ${label[v]}`),
    onConfirm: async (v) => {
      const res = await enviarERenderizar({ action: Message.monitorOvertime, minutes: Number(v) });
      renderAgora();
      return res;
    },
  });
}

// ── Ações dos cards ──────────────────────────────────────────────────────

function grantAccess() {
  SKTPlatform.requestOrigins().then(checkAccess).catch(() => {});
}

async function checkAccess() {
  accessMissing = (await SKTPlatform.missingOrigins()).length > 0;
  if (view === 'agora') renderAgora();
}

async function toggleSnooze() {
  const active = (monitorStatus?.snoozedUntil || 0) > Date.now();
  const until = await send({ action: Message.monitorSnooze, minutes: active ? 0 : 60 });
  if (monitorStatus) monitorStatus.snoozedUntil = until || 0;
  renderAgora();
}

async function checkNow() {
  if (checking) return;
  checking = true;
  busy = monitorStatus?.state === 'error' ? 'retry' : busy;
  renderAgora();
  let status = null;
  try {
    status = await Promise.race([
      send({ action: Message.monitorCheck }),
      new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 60000)),
    ]);
  } finally {
    checking = false;
    if (busy === 'retry') busy = '';
  }
  if (status?.timedOut) {
    monitorStatus = { ...(monitorStatus || { alerts: [], cards: [] }), state: 'error', error: 'O Kanboard demorou demais para responder. Os cards atualizam sozinhos quando ele voltar.' };
  } else if (status) {
    monitorStatus = status;
  }
  renderAgora();
}

function openCard(ref) {
  const [sprint, task] = String(ref || '').split('/');
  chrome.tabs.create({ url: task ? `${KANBOARD_URL}/sprint/${sprint}/solicitacao/${task}` : `${KANBOARD_URL}/listar/${DEFAULT_BACKLOG}` });
  window.close();
}

// ── Modelos ──────────────────────────────────────────────────────────────

function snippetRow(item) {
  const guided = item.interactive === true && globalThis.SCIUtils && SCIUtils.extractEditableFields(item.replace || '').length > 0;
  const badge = item.source && item.source !== 'team' ? '<span class="mini-tag">meu</span>' : item.customized ? '<span class="mini-tag">editado</span>' : '';
  return `<button type="button" class="snippet" data-trigger="${esc(item.trigger)}" title="${guided ? 'Clique para copiar o atalho. No Kanboard, abre um formulário para preencher.' : 'Clique para copiar o atalho. No Kanboard, insere o texto direto.'}">
      <span class="snippet-name">${esc(item.name || item.trigger)}${badge}</span>
      ${guided ? '<span class="snippet-kind">formulário</span>' : ''}
      <span class="snippet-trigger">${esc(item.trigger)}</span>
    </button>`;
}

function renderSnippets() {
  const host = $('snippetGroups');
  const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const raw = $('search').value.trim();
  const q = fold(raw);
  const byName = (a, b) => String(a.name || a.trigger).localeCompare(String(b.name || b.trigger), 'pt-BR');

  if (!snippets.length) {
    host.innerHTML = '<p class="empty-note"><strong>Nenhum modelo ainda</strong>Os padrões da equipe ainda não chegaram.</p><button type="button" class="btn btn-secondary btn-sm" data-create>Criar modelo</button>';
  } else if (q) {
    const found = snippets.filter((s) => fold(s.name).includes(q) || fold(s.trigger).includes(q))
      .sort((a, b) => (usage[b.trigger] || 0) - (usage[a.trigger] || 0) || byName(a, b));
    host.innerHTML = found.length
      ? `<section><h2 class="section-title">${found.length} ${found.length === 1 ? 'resultado' : 'resultados'}</h2><div class="list">${found.map(snippetRow).join('')}</div></section>`
      : `<p class="empty-note"><strong>Nenhum modelo encontrado</strong>Nada corresponde a “${esc(raw)}”. Busque pelo nome ou pelo atalho, como :erro.</p><button type="button" class="btn btn-secondary btn-sm" data-create>Criar modelo</button>`;
  } else {
    const top = snippets.filter((s) => usage[s.trigger] > 0).sort((a, b) => usage[b.trigger] - usage[a.trigger]).slice(0, 3);
    const rest = [...snippets].sort(byName);
    host.innerHTML = (top.length ? `<section><h2 class="section-title">Mais usados</h2><div class="list">${top.map(snippetRow).join('')}</div></section>` : '')
      + `<section><h2 class="section-title">Todos · ${rest.length}</h2><div class="list">${rest.map(snippetRow).join('')}</div></section>`;
  }
  host.querySelector('[data-create]')?.addEventListener('click', () => openOptions('modelos'));
  host.querySelectorAll('.snippet').forEach((el) => el.addEventListener('click', () => copyTrigger(el)));
}

async function copyTrigger(el) {
  const trigger = el.dataset.trigger;
  const chip = el.querySelector('.snippet-trigger');
  const ok = await UI.copyText(trigger);
  clearTimeout(el._t);
  el.classList.toggle('copied', ok);
  chip.innerHTML = ok ? `${sm(icons.check, 12)}Copiado` : 'Não copiou';
  el._t = setTimeout(() => { el.classList.remove('copied'); chip.textContent = trigger; }, 1600);
}

function renderSync() {
  if (view !== 'modelos') return;
  const { status, lastSync } = syncInfo;
  const line = $('syncLine');
  const text = $('syncText');
  line.className = 'sync-line';
  if (status && status.success === false) {
    line.classList.add('error');
    text.textContent = status.message || 'Não foi possível atualizar os padrões';
    line.title = 'Os modelos salvos continuam funcionando. A extensão tenta de novo sozinha.';
  } else if (!lastSync) {
    line.classList.add('busy');
    text.textContent = 'Baixando modelos…';
  } else if (status?.source === 'bundle') {
    text.textContent = 'Padrões incluídos na extensão';
    line.title = 'Sem o serviço da equipe, os padrões vêm do pacote da extensão e mudam a cada nova versão.';
  } else {
    text.textContent = `Padrões da equipe atualizados ${relativeTime(lastSync)}`;
    line.title = `Última atualização: ${new Date(lastSync).toLocaleString('pt-BR')}`;
  }
}

async function syncNow() {
  const btn = $('syncNow');
  btn.disabled = true;
  $('syncLine').className = 'sync-line busy';
  $('syncText').textContent = 'Atualizando padrões…';
  const res = await send({ action: Message.snippetsSync });
  btn.disabled = false;
  const d = await chrome.storage.local.get(['syncStatus', 'lastSync']);
  syncInfo = { status: d.syncStatus, lastSync: d.lastSync };
  renderSync();
  if (res?.success) $('syncText').textContent = 'Padrões da equipe atualizados agora';
}

// ── Solicitação ──────────────────────────────────────────────────────────

const CHECK_MINI = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
const contaItem = (ok, nome) => `<li class="${ok ? 'ok' : ''}"><span>${ok ? CHECK_MINI : ''}</span>${nome}<em>${ok ? 'conectada' : 'não conectada'}</em></li>`;

function renderRequest() {
  // sem as duas contas, o estado vazio no lugar dos backlogs
  const pronto = contas.kanboard && contas.intranet;
  const gate = $('requestGate');
  gate.hidden = pronto;
  $('requestBody').hidden = !pronto;
  if (!pronto) {
    gate.innerHTML = `<section class="gate">
        <h2>Contas a conectar</h2>
        <p>A Nova solicitação fica disponível com as contas do Kanboard e da Intranet conectadas nas configurações.</p>
        <ul class="contas">${contaItem(contas.kanboard, 'Kanboard')}${contaItem(contas.intranet, 'Intranet')}</ul>
        <button type="button" class="btn btn-primary btn-block" data-conectar="${contas.kanboard ? 'intranet' : 'kanboard'}">Conectar contas</button>
      </section>`;
    return;
  }
  const d = requestDefaults || {};
  const last = String(d.sistemaId || '');
  document.querySelectorAll('.backlog').forEach((btn) => {
    const isLast = btn.dataset.backlog === last;
    btn.classList.toggle('is-last', isLast);
    btn.querySelector('.backlog-sub').textContent = isLast ? 'Usado por último' : `Backlog do ${btn.querySelector('strong').textContent}`;
  });
  const host = $('requestDefaults');
  const filled = d.clienteId || d.nomeSolicitante || d.emailParaRetorno;
  host.innerHTML = filled
    ? `<div class="section-row"><h2 class="section-title">Preenchido sozinho</h2><button type="button" class="link-btn" data-edit>Alterar</button></div>
      <dl class="facts">
        <dt>Cliente</dt><dd>${esc(d.clienteId || '–')}</dd>
        <dt>Solicitante</dt><dd>${esc(d.nomeSolicitante || '–')}</dd>
        <dt>Retorno</dt><dd>${esc(d.emailParaRetorno || '–')}</dd>
      </dl>`
    : `<div class="hint"><p>Cliente, solicitante e e-mail ainda não estão salvos. Salvos, o formulário já abre preenchido.</p><button type="button" class="link-btn" data-edit>Salvar nas configurações</button></div>`;
  host.querySelector('[data-edit]').addEventListener('click', () => openOptions('solicitacao'));
}

async function openBacklog(id) {
  if (id !== '43' && id !== '216') return;
  const url = `${KANBOARD_URL}/listar/${id}#skt-nova-solicitacao:${id}`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url?.startsWith(KANBOARD_URL)) await chrome.tabs.update(tab.id, { url });
  else await chrome.tabs.create({ url });
  window.close();
}

// ── Atalhos ──────────────────────────────────────────────────────────────

function atalhoRow({ id, icon, title, sub, ok = false }) {
  return `<div class="atalho-linha">
      <button type="button" class="atalho" data-abrir="${id}">
        <span class="atalho-ico">${SITE_ICONS[icon]}</span>
        <span class="atalho-text"><strong>${esc(title)}</strong><span class="${ok ? 'ok' : ''}">${esc(sub)}</span></span>
        <span class="atalho-go">${CHEVRON}</span>
      </button></div>`;
}

function renderAtalhos() {
  const sites = [
    atalhoRow({ id: 'kanboard', icon: 'kanboard', title: 'Kanboard', sub: contas.kanboard ? 'Conta conectada' : 'Sprints, cards e apontamentos', ok: contas.kanboard }),
    atalhoRow({
      id: 'painel', icon: 'painel', title: 'Painel de erros SQL',
      sub: contas.painel ? 'Conta conectada' : 'Erros SQL de cada projeto', ok: contas.painel,
    }),
    atalhoRow({ id: 'intranet', icon: 'intranet', title: 'Intranet', sub: contas.intranet ? 'Conta conectada' : 'Solicitações SCI', ok: contas.intranet }),
  ].join('');
  const extensao = cloudAvailable
    ? `<section><h2 class="section-title">Na extensão</h2><div class="list">${atalhoRow({ id: 'backlog', icon: 'backlog', title: 'Backlog técnico', sub: 'Votação e relatório por período' })}</div></section>`
    : '';
  $('atalhos').innerHTML = `<section><h2 class="section-title">Sistemas</h2><div class="list">${sites}</div></section>${extensao}`;
}

function onAtalhosClick(e) {
  const alvo = e.target.closest('[data-abrir]')?.dataset.abrir;
  const url = { kanboard: KANBOARD_URL, painel: PAINEL_URL, intranet: INTRANET_URL, backlog: chrome.runtime.getURL('backlog/backlog.html') }[alvo];
  if (!url) return undefined;
  chrome.tabs.create({ url });
  window.close();
  return undefined;
}

// ── Erros SQL ────────────────────────────────────────────────────────────
// Só o que ajuda a decidir se vale abrir o painel agora; a triagem continua lá.

const foldTxt = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

async function atualizarErros() {
  if (atualizandoErros) return;
  atualizandoErros = true;
  renderHeader();
  await send({ action: Message.painelResumo });
  atualizandoErros = false;
  const d = await chrome.storage.local.get('painelResumo');
  painelResumo = d.painelResumo || null;
  if (view === 'erros') renderErros();
}

let projetoErros = null; // projeto escolhido na aba Erros

const numero = (n) => Number(n || 0).toLocaleString('pt-BR');
const diaCurto = (iso) => { const [, m, d] = String(iso).split('-'); return `${d}/${m}`; };
function diaDaSerie(inicio, i) {
  const d = new Date(`${inicio}T12:00:00`);
  d.setDate(d.getDate() + i);
  return d.toISOString().slice(0, 10);
}

/** Variação contra os 7 dias anteriores: subir é ruim (mais erro), descer é bom. */
function deltaHtml(atual, anterior) {
  if (!anterior) return atual ? '<span class="delta sobe" title="Sem ocorrências nos 7 dias anteriores">novo</span>' : '';
  const pct = Math.round(((atual - anterior) / anterior) * 100);
  const cls = pct > 0 ? 'sobe' : pct < 0 ? 'desce' : '';
  return `<span class="delta ${cls}" title="Contra ${numero(anterior)} nos 7 dias anteriores">${pct > 0 ? '▲' : pct < 0 ? '▼' : ''} ${Math.abs(pct)}%</span>`;
}

/** Barras dos 30 dias; os 7 últimos (a janela do painel) em destaque. */
function serieSvg(serie, inicio) {
  const n = serie.length;
  const max = Math.max(1, ...serie);
  const W = 352, H = 40, gap = 2;
  const w = (W - gap * (n - 1)) / n;
  const bars = serie.map((v, i) => {
    const h = v ? Math.max(2, (v / max) * (H - 2)) : 0;
    const x = i * (w + gap);
    return `<g data-tip="${diaCurto(diaDaSerie(inicio, i))} · ${numero(v)} ${v === 1 ? 'ocorrência' : 'ocorrências'}">
      <rect class="hit" x="${x.toFixed(1)}" y="0" width="${(w + gap).toFixed(1)}" height="${H}"></rect>
      <rect class="bar${i >= n - 7 ? ' janela' : ''}" x="${x.toFixed(1)}" y="${(H - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"></rect></g>`;
  }).join('');
  return `<div class="chart">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Ocorrências por dia nos últimos 30 dias, máximo de ${numero(max)} num dia">
        <line x1="0" y1="${H}" x2="${W}" y2="${H}" stroke="#e3e8f0" stroke-width="1"></line>${bars}</svg>
      <div class="chart-tip" hidden></div>
      <div class="chart-eixo"><span>${diaCurto(inicio)}</span><span>30 dias · em azul, os últimos 7</span><span>Hoje</span></div>
    </div>`;
}

function situacaoHtml(sit) {
  const itens = [['c-pend', 'pendentes', sit.pendentes], ['c-card', 'com card', sit.card], ['c-res', 'resolvidos', sit.resolvido], ['c-irr', 'não relevantes', sit.irrelevante]];
  if (!itens.some(([, , v]) => v)) return '';
  return `<div class="stackbar" role="img" aria-label="Erros com ocorrência em 30 dias: ${itens.map(([, n, v]) => `${v || 0} ${n}`).join(', ')}">
      ${itens.filter(([, , v]) => v).map(([c, n, v]) => `<i class="${c}" style="flex:${v}" title="${numero(v)} ${n}"></i>`).join('')}</div>
    <ul class="legenda" title="Erros com ocorrência nos últimos 30 dias">${itens.map(([c, n, v]) => `<li><i class="${c}"></i><b>${numero(v)}</b>${n}</li>`).join('')}</ul>`;
}

function visaoGeral(p) {
  const sinais = [
    p.voltaram ? `<b class="voltou">${p.voltaram}</b> ${p.voltaram === 1 ? 'voltou' : 'voltaram'}` : '',
    p.novos ? `<b>${p.novos}</b> ${p.novos === 1 ? 'novo' : 'novos'}` : '',
    p.crescendo ? `<b>${p.crescendo}</b> crescendo` : '',
  ].filter(Boolean).join(' · ');
  const temSerie = Array.isArray(p.serie) && p.serie.length;
  return `<section class="painel-card" aria-label="Visão geral de ${esc(p.nome)}">
      <div class="kpis">
        <div><p class="kpi-label">Ocorrências · 7 dias</p>
          <div class="kpi-row"><span class="kpi">${numero(p.ocorrencias)}</span>${deltaHtml(p.ocorrencias || 0, p.anterior || 0)}</div></div>
        <div><p class="kpi-label">Pendentes de decisão</p>
          <div class="kpi-row"><span class="kpi">${numero(p.pendentes)}</span></div>
          <p class="kpi-sub">${sinais || 'Sem sinais de alerta'}</p></div>
      </div>
      ${temSerie ? serieSvg(p.serie, p.serie_inicio) : ''}
      ${p.situacao ? situacaoHtml(p.situacao) : ''}
    </section>`;
}

/** O pendente que mais acontece: o que a pessoa olha e pensa "esse precisa de atenção". */
function destaqueHtml(p) {
  const e = (p.mais_ocorrem || [])[0];
  if (!e) return '';
  const quente = e.voltou || e.em_alta;
  const sinal = e.voltou ? ' · voltou' : e.em_alta ? ' · crescendo' : e.novo ? ' · novo' : '';
  return `<button type="button" class="destaque${quente ? ' quente' : ''}" data-painel="${esc(p.id)}" data-fp="${esc(e.fp)}" title="${esc([e.sqlstate, e.mensagem].filter(Boolean).join(' · ') || 'Abrir este erro no painel')}">
      <span class="destaque-head"><span class="kpi-label">Pendente com mais ocorrências${sinal}</span>${deltaHtml(e.ocorrencias, e.anterior)}</span>
      <span class="destaque-path">${esc(e.path || 'Erro SQL')}</span>
      <span class="destaque-nums"><strong>${numero(e.ocorrencias)}</strong>${e.ocorrencias === 1 ? 'ocorrência' : 'ocorrências'} em 7 dias · ${plural(e.empresas || 0, 'empresa', 'empresas')}</span>
    </button>`;
}

const ICON_VOLTOU = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';

/** Erro resolvido que voltou: aviso no topo, o mais recente do projeto; os demais, no painel. */
function voltouHtml(lista, projeto) {
  if (!lista.length) return '';
  const r = lista[0];
  const numeroCard = String(r.card || '').match(/solicitacao\/(\d+)/)?.[1];
  const mais = lista.length > 1 ? ` · e mais ${lista.length - 1}` : '';
  return `<section class="voltou-aviso" aria-label="Erro resolvido que voltou">
      <span class="voltou-ico">${ICON_VOLTOU}</span>
      <button type="button" class="voltou-text" data-painel="${esc(projeto)}" data-fp="${esc(r.fp)}" title="Abrir este erro no painel">
        <strong>${lista.length === 1 ? 'Erro resolvido voltou' : `${lista.length} erros resolvidos voltaram`}</strong>
        <span>${esc(r.path || r.mensagem || 'Erro SQL')}</span>
        <small>${[r.voltou_em ? `voltou ${relativeTime(r.voltou_em)}` : '', plural(r.ocorrencias || 0, 'ocorrência', 'ocorrências'), plural(r.empresas || 0, 'empresa', 'empresas')].filter(Boolean).join(' · ')}${mais}</small>
      </button>
      ${r.card ? `<button type="button" class="btn btn-secondary btn-sm" data-card="${esc(r.card)}" title="Abrir o card que tinha resolvido o erro">${numeroCard ? `#${esc(numeroCard)}` : 'Card'}</button>` : ''}
    </section>`;
}

/** Contador na aba Erros: erros resolvidos que voltaram, em todos os projetos. */
function atualizarBadgeErros() {
  const ico = document.querySelector('.tab[data-view="erros"] .tab-ico');
  if (!ico) return;
  ico.querySelector('.tab-badge')?.remove();
  const n = contas.painel ? (painelResumo?.retornos || []).length : 0;
  if (n) ico.insertAdjacentHTML('beforeend', `<span class="tab-badge" aria-label="${n} ${n === 1 ? 'erro resolvido voltou' : 'erros resolvidos voltaram'}">${n > 9 ? '9+' : n}</span>`);
}

function renderErros() {
  renderHeader();
  atualizarBadgeErros();
  const host = $('erros');
  if (!contas.painel) {
    host.innerHTML = `<section class="gate">
        <h2>Conta a conectar</h2>
        <p>Com a conta do painel de erros SQL conectada, esta aba resume os erros de cada projeto e a extensão avisa quando um erro já resolvido volta a acontecer.</p>
        <ul class="contas">${contaItem(false, 'Painel de erros SQL')}</ul>
        <button type="button" class="btn btn-primary btn-block" data-conectar="painel">Conectar conta</button>
      </section>`;
    return;
  }
  const r = painelResumo;
  if (!r?.projetos) {
    host.innerHTML = r?.erro
      ? `<section class="hero red"><div class="hero-head"><span class="dot red"></span><strong>Painel sem resposta</strong></div><p class="hero-text">${esc(r.erro)}</p>
          <button type="button" class="btn btn-primary btn-block" data-atualizar>Tentar de novo</button></section>`
      : '<section class="hero" aria-busy="true"><div class="hero-head"><span class="spinner" aria-hidden="true"></span><strong>Lendo o painel…</strong></div></section>';
    return;
  }
  // o projeto do setor da pessoa vem primeiro e abre selecionado
  const setor = foldTxt(profile?.sector);
  const projetos = [...r.projetos].sort((a, b) => (foldTxt(b.nome) === setor) - (foldTxt(a.nome) === setor));
  if (!projetos.some((p) => p.id === projetoErros)) projetoErros = projetos[0]?.id || null;
  const p = projetos.find((x) => x.id === projetoErros);
  const voltaram = (id) => (r.retornos || []).filter((x) => x.projeto?.id === id);
  host.innerHTML = `${projetos.length > 1 ? `<div class="seg-ctl" role="group" aria-label="Projeto">${projetos.map((x) => {
      const v = voltaram(x.id).length;
      return `<button type="button" data-projeto="${esc(x.id)}" aria-pressed="${x.id === projetoErros}">${esc(x.nome)}<span class="seg-n${v ? ' voltou' : ''}" title="${v ? `${v} ${v === 1 ? 'voltou' : 'voltaram'} depois de resolvidos · ` : ''}${x.pendentes} pendentes">${numero(x.pendentes)}</span></button>`;
    }).join('')}</div>` : ''}
    ${p ? voltouHtml(voltaram(p.id), p.id) : ''}
    ${p ? visaoGeral(p) : ''}
    ${p ? destaqueHtml(p) : ''}
    ${r.erro ? `<p class="kpi-sub" role="status">${esc(r.erro)}</p>` : ''}`;
  ligarTooltip(host);
}

/** Dica sobre a barra do dia, no lugar do title nativo (que demora a aparecer). */
function ligarTooltip(host) {
  const chart = host.querySelector('.chart');
  if (!chart) return;
  const tip = chart.querySelector('.chart-tip');
  chart.querySelectorAll('g[data-tip]').forEach((g) => {
    g.addEventListener('mouseenter', () => {
      const box = g.querySelector('.bar').getBoundingClientRect();
      const base = chart.getBoundingClientRect();
      tip.textContent = g.dataset.tip;
      tip.style.left = `${Math.min(Math.max(box.left - base.left + box.width / 2, 50), base.width - 50)}px`;
      tip.hidden = false;
    });
  });
  chart.addEventListener('mouseleave', () => { tip.hidden = true; });
}

function onErrosClick(e) {
  const el = e.target.closest('[data-conectar],[data-painel],[data-card],[data-atualizar],[data-projeto]');
  if (!el) return undefined;
  if (el.dataset.projeto) { projetoErros = el.dataset.projeto; renderErros(); return undefined; }
  if (el.dataset.conectar) return openOptions(el.dataset.conectar);
  if (el.hasAttribute('data-atualizar')) return atualizarErros();
  let url = el.dataset.card;
  if (!url) {
    const q = new URLSearchParams();
    if (el.dataset.painel) q.set('projeto', el.dataset.painel);
    if (el.dataset.fp) q.set('erro', el.dataset.fp);
    url = `${PAINEL_URL}${q.toString() ? `?${q}` : ''}`;
  }
  chrome.tabs.create({ url });
  window.close();
  return undefined;
}
