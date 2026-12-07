import "../shared/messages.js";
import { SETTINGS_KEY, normalizeSettings } from "../shared/settings.js";

// Popup: três abas fixas (Agora, Modelos, Solicitação) e o backlog numa aba nova.
// "Agora" mostra o expediente e o apontamento de horas nos cards.

const { icons, escapeHtml, relativeTime, clockTime, send } = UI;
const Message = globalThis.SKTMessage;
const KANBOARD_URL = 'https://kanboard.sci.com.br';
const DEFAULT_BACKLOG = '43';
const REQUEST_DEFAULTS_KEY = 'kanboardRequestDefaults';
const $ = (id) => document.getElementById(id);
const esc = escapeHtml;
const sm = (svg, size = 14) => svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);

// Motivos da pausa: escolher é obrigatório; "Sem motivo" grava o comentário padrão.
const PAUSE_REASONS = ['Almoço', 'Reunião', 'Intervalo', 'Fim do expediente'];

const TAB_ICONS = {
  agora: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>',
  modelos: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7V5h16v2M9 19h6M12 5v14"/></svg>',
  solicitacao: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 8v8M8 12h8"/></svg>',
  backlog: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 5h4M3 12h4M3 19h4M10 5h11M10 12h11M10 19h11"/></svg>',
};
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
  document.querySelectorAll('.backlog-go').forEach((el) => { el.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>'; });
  send({ action: Message.cloudStatus }).then((s) => { $('openBacklog').hidden = !s?.available; });

  const [data, sync] = await Promise.all([
    chrome.storage.local.get(['userInfo', 'teamSnippets', 'snippetLibrary', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus', REQUEST_DEFAULTS_KEY]),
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

  bindEvents();
  renderRequest();
  showView('agora');
  checkAccess();
  setInterval(() => { if (view === 'agora') renderAgora(); else if (view === 'modelos') renderSync(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('openBacklog').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('backlog/backlog.html') });
    window.close();
  });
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
  });
}

function publishSnippets() {
  snippets = globalThis.SCILibrary ? SCILibrary.resolve(catalog, library) : catalog;
}

function openOptions(section) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html${section ? '#' + section : ''}`) });
  window.close();
}

function showView(name) {
  view = ['agora', 'modelos', 'solicitacao'].includes(name) ? name : 'agora';
  $('viewAgora').hidden = view !== 'agora';
  $('viewModelos').hidden = view !== 'modelos';
  $('viewSolicitacao').hidden = view !== 'solicitacao';
  document.querySelectorAll('.tab[data-view]').forEach((t) => {
    if (t.dataset.view === view) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  renderHeader();
  if (view === 'agora') renderAgora();
  if (view === 'modelos') { renderSnippets(); renderSync(); $('search').focus(); }
  if (view === 'solicitacao') (document.querySelector('.backlog.is-last') || document.querySelector('.backlog'))?.focus();
}

// ── Cabeçalho ────────────────────────────────────────────────────────────

function renderHeader() {
  const title = { agora: 'Agora', modelos: 'Modelos', solicitacao: 'Nova solicitação' }[view];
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
  const now = new Date();
  if (!settings.days.includes(now.getDay())) return [];
  const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
  return settings.workIntervals.map((i) => ({ start: toMin(i.start), end: toMin(i.end), label: `${i.start}–${i.end}` }))
    .filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
}

/** Barra do dia: os períodos de trabalho, o que já passou e onde está agora. */
function dayBar() {
  const ivs = todayIntervals();
  if (!ivs.length) return '';
  const from = ivs[0].start;
  const to = ivs.at(-1).end;
  const span = to - from;
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const pos = (m) => `${(((Math.min(Math.max(m, from), to) - from) / span) * 100).toFixed(2)}%`;
  const segs = ivs.map((i) => {
    const done = Math.min(Math.max(nowMin, i.start), i.end);
    return `<i class="seg" style="left:${pos(i.start)};width:calc(${pos(i.end)} - ${pos(i.start)})"><i class="seg-done" style="width:${(((done - i.start) / (i.end - i.start)) * 100).toFixed(1)}%"></i></i>`;
  }).join('');
  const marker = nowMin >= from && nowMin <= to ? `<i class="now" style="left:${pos(nowMin)}"></i>` : '';
  return `<div class="daybar" role="img" aria-label="Horário de hoje: ${ivs.map((i) => i.label).join(' e ')}">
      <div class="daybar-track">${segs}${marker}</div>
      <div class="daybar-labels">${ivs.map((i) => `<span>${i.label}</span>`).join('')}</div>
    </div>`;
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
const BUSY_LABEL = { start: 'Iniciando…', resume: 'Retomando…', end: 'Encerrando…', pauseDay: 'Pausando…', retry: 'Verificando…' };

function heroCard(s) {
  const meta = STATE_META[s.state];
  const snoozed = (s.snoozedUntil || 0) > Date.now() && ['working', 'off'].includes(s.state);
  const sch = s.schedule || {};
  const err = flashError ? `<p class="hero-error" role="alert">${esc(flashError)}</p>` : '';
  const bell = `<button type="button" class="btn btn-secondary btn-icon" data-act="snooze" aria-label="${snoozed ? 'Reativar avisos' : 'Silenciar avisos por 1 hora'}" title="${snoozed ? 'Reativar avisos agora' : 'Silenciar avisos por 1 hora. A pausa automática continua valendo.'}">${sm(snoozed ? icons.bell : icons.bellOff, 15)}</button>`;

  if (s.state === 'working') {
    const ov = s.override;
    const side = sch.until ? `até ${clockTime(sch.until)}` : '';
    const notes = [];
    if (ov?.mode === 'on' && ov.auto) notes.push('Iniciado com o primeiro card fora do horário.');
    else if (ov?.mode === 'on') notes.push(`Iniciado às ${clockTime(ov.since)}, fora do horário.`);
    if (snoozed) notes.push(`Avisos em silêncio até ${clockTime(s.snoozedUntil)}.`);
    return `<section class="hero" aria-label="Expediente">
        <div class="hero-head"><span class="dot ${meta.dot}"></span><strong>${meta.title}</strong><span class="hero-side">${side}</span></div>
        ${dayBar()}
        ${notes.length ? `<p class="hero-note">${notes.join(' ')}</p>` : ''}${err}
        <div class="hero-actions">
          ${button('pauseDay', 'Pausar', { icon: sm(icons.pause), title: 'Pausa os apontamentos em andamento, com o motivo, e silencia os avisos até a retomada.' })}
          ${button('end', 'Encerrar o dia', { icon: sm(icons.moon), title: 'Pausa os cards em andamento e desliga os avisos até o próximo expediente.' })}
          ${bell}
        </div>
      </section>`;
  }

  if (s.state === 'day-paused') {
    const p = s.dayPause || {};
    return `<section class="hero amber" aria-label="Expediente">
        <div class="hero-head"><span class="dot amber"></span><strong>${meta.title}</strong></div>
        ${p.since ? `<div class="hero-big"><span class="big">${duration(Date.now() - p.since)}</span><span class="big-sub">${p.reason ? `de ${esc(p.reason.toLowerCase())}, ` : ''}desde ${clockTime(p.since)}</span></div>` : ''}
        <p class="hero-text">Avisos em silêncio. Ao retomar, os apontamentos pausados voltam a contar no Kanboard.</p>${err}
        ${button('resume', 'Retomar expediente', { kind: 'primary', icon: PLAY, block: true })}
        ${button('end', 'Encerrar o dia', { kind: 'ghost', block: true })}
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
  const since = c.paused && c.pausedAt ? relativeTime(c.pausedAt) : '';
  return [since, column, c.subtask].filter(Boolean).join(' · ');
}

const cardTitle = (c) => `<span class="card-id">#${esc(c.taskId)}</span> ${esc(c.title)}`;

function cardLists(s) {
  const cards = s.cards || [];
  const running = cards.filter((c) => c.running);
  const paused = cards.filter((c) => !c.running && c.paused);
  const others = cards.filter((c) => !c.running && !c.paused);
  let html = '';
  if (running.length) {
    html += `<section aria-label="Apontando agora"><h2 class="section-title">Apontando agora</h2>
      ${running.map((c) => `<div class="card running" data-ref="${esc(c.ref)}">
          <button type="button" class="card-open" data-act="open" data-ref="${esc(c.ref)}" title="Abrir no Kanboard">
            <span class="card-title">${cardTitle(c)}</span>
            <span class="card-meta"><span class="pill green"><i></i>Apontando</span>${esc(cardWhere(c))}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-act="pauseCard" data-ref="${esc(c.ref)}" title="Pausar o apontamento deste card">Pausar</button>
        </div>`).join('')}</section>`;
  }
  if (paused.length) {
    html += `<section aria-label="Pausados"><h2 class="section-title">Pausados · ${paused.length}</h2><div class="list">
      ${paused.map((c) => `<div class="row" data-ref="${esc(c.ref)}">
          <button type="button" class="row-open" data-act="open" data-ref="${esc(c.ref)}" title="Abrir no Kanboard para retomar o apontamento">
            <span class="row-title">${cardTitle(c)}</span><span class="row-meta">${esc(cardWhere(c)) || 'Pausado'}</span>
          </button>
          <button type="button" class="icon-btn" data-act="dismiss" data-ref="${esc(c.ref)}" title="Tirar da lista. O card não muda no Kanboard." aria-label="Tirar #${esc(c.taskId)} da lista">${sm(icons.close)}</button>
        </div>`).join('')}</div></section>`;
  }
  if (others.length) {
    html += `<section aria-label="Em andamento"><h2 class="section-title">Em andamento · ${others.length}</h2><div class="list">
      ${others.map((c) => `<div class="row"><button type="button" class="row-open" data-act="open" data-ref="${esc(c.ref)}" title="Abrir no Kanboard">
          <span class="row-title">${cardTitle(c)}</span><span class="row-meta">${esc(cardWhere(c))}</span></button></div>`).join('')}</div></section>`;
  }
  if (!cards.length && ['working', 'off', 'day-paused', 'ended'].includes(s.state)) {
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
  return `<div class="intro"><h2>Controle de horas</h2>
      <p>Avisos de apontamento parado e pausa automática no intervalo e no fim do dia. Três passos, uma vez só.</p></div>
    <ol class="steps">
      ${step(1, connected, !connected, 'Conta do Kanboard', 'Usuário e token da API. Configurações salvas antes voltam sozinhas.', '<button type="button" class="btn btn-primary" data-act="connect">Conectar</button>')}
      ${step(2, sprintsOk, connected && !sprintsOk, 'Sprints acompanhadas', connected ? 'Onde estão os seus cards.' : 'Onde estão os seus cards. Disponível depois de conectar.', '<button type="button" class="btn btn-primary" data-act="sprints">Escolher sprints</button>')}
      ${step(3, false, false, 'Horário de trabalho', `Já vem com ${p}. Dá para mudar nas configurações.`, '')}
    </ol>
    <section aria-label="Funcionam sem conectar"><h2 class="section-title">Funcionam sem conectar</h2>
      <div class="shortcuts">
        <button type="button" class="shortcut" data-act="goModelos"><strong>Modelos de texto</strong><span>Atalhos no Kanboard</span></button>
        <button type="button" class="shortcut" data-act="goSolicitacao"><strong>Nova solicitação</strong><span>Kanboard e Intranet</span></button>
      </div></section>`;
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
    case 'dismiss': return dismissCard(el);
    case 'pauseCard': return openPauseSheet({ ref });
    case 'pauseDay': return openPauseSheet({});
    case 'end': return askEndDay();
    case 'start': return runAction('start', Message.monitorWorkStart, 'Não foi possível iniciar o expediente.');
    case 'resume': return runAction('resume', Message.monitorDayResume, 'Não foi possível retomar.');
    case 'retry': return checkNow();
    case 'snooze': return toggleSnooze();
    case 'account': case 'connect': return openOptions('kanboard');
    case 'sprints': case 'enable': return openOptions('cronometro');
    case 'grant': return grantAccess();
    case 'goModelos': return showView('modelos');
    case 'goSolicitacao': return showView('solicitacao');
    default: return undefined;
  }
}

/** Ação do expediente com o botão em andamento e o estado novo em seguida. */
async function runAction(id, action, failText, extra = {}) {
  busy = id;
  renderAgora();
  const res = await send({ action, ...extra });
  busy = '';
  if (res?.ok && res.status) monitorStatus = res.status;
  if (!res?.ok) showError(res?.error || failText);
  else if (res.failed > 0) showError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'} no Kanboard.`);
  renderAgora();
  return res;
}

function showError(text) {
  flashError = text;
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
  const running = (monitorStatus?.cards || []).filter((c) => c.running);
  const reasons = PAUSE_REASONS.filter((r) => ref || r !== 'Fim do expediente');
  const nextBack = monitorStatus?.schedule?.until;
  const who = card ? `o apontamento do #${esc(card.taskId)}` : running.length === 1 ? `o apontamento do #${esc(running[0].taskId)}` : running.length ? `os ${running.length} apontamentos em andamento` : 'os apontamentos em andamento';
  let chosen = null;
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">${card ? `Pausar o #${esc(card.taskId)}` : 'Pausar o expediente'}</h2>
      <p>${cap(who)} para no Kanboard, com o motivo como comentário.${card ? '' : ' Os avisos ficam em silêncio até a volta.'}</p></div>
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
      <button type="button" class="btn btn-primary" id="sheetOk" disabled>Escolha o motivo</button>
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
  const running = (monitorStatus?.cards || []).filter((c) => c.running).length;
  if (!running) { runAction('end', Message.monitorWorkEnd, 'Não foi possível encerrar o dia.'); return; }
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">Encerrar o dia</h2>
      <p>${running === 1 ? '1 card em andamento tem o apontamento pausado' : `${running} cards em andamento têm o apontamento pausado`} no Kanboard. Os avisos ficam desligados até o próximo expediente.</p></div>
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
    if (res?.ok && res.status) monitorStatus = res.status;
    if (!res?.ok) showError(res?.error || 'Não foi possível encerrar o dia.');
    else if (res.failed > 0) showError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'} no Kanboard.`);
    closeSheet();
  });
}

// ── Ações dos cards ──────────────────────────────────────────────────────

async function dismissCard(btn) {
  const row = btn.closest('.row');
  const ref = btn.dataset.ref;
  row?.classList.add('is-leaving');
  const res = await send({ action: Message.monitorDismissPaused, ref });
  if (res?.ok) {
    if (monitorStatus?.cards) monitorStatus.cards = monitorStatus.cards.filter((c) => !(c.ref === ref && c.paused && !c.running));
    renderAgora();
  } else {
    row?.classList.remove('is-leaving');
  }
}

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

function renderRequest() {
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
