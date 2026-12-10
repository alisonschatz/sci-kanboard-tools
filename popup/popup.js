import "../shared/messages.js";
import { SETTINGS_KEY, normalizeSettings } from "../shared/settings.js";
import { VISUAL_KEY, VISUAL_AREAS, normalizarVisual, areasAtivas } from "../shared/visual.js";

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
let library = null;
let snippets = [];
let usage = {};
let monitorStatus = null;
let settings = normalizeSettings({});
let sprintNomes = []; // { id, name } da última busca de sprints nas configurações
const SPRINT_CACHE_KEY = 'sprintCatalogCache';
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
  $('assinaturaAtalho').addEventListener('click', (e) => copyTrigger(e.currentTarget));
  document.querySelectorAll('[data-ico]').forEach((el) => { el.innerHTML = TAB_ICONS[el.dataset.ico]; });
  document.querySelectorAll('.backlog-go').forEach((el) => { el.innerHTML = CHEVRON; });
  send({ action: Message.cloudStatus }).then((s) => { cloudAvailable = !!s?.available; if (view === 'atalhos') renderAtalhos(); });

  const [data, sync] = await Promise.all([
    chrome.storage.local.get(['userInfo', 'snippetLibrary', 'usageStats', 'monitorStatus', REQUEST_DEFAULTS_KEY, 'painelResumo', SPRINT_CACHE_KEY, ...CONTA_KEYS]),
    chrome.storage.sync.get(SETTINGS_KEY),
  ]);
  settings = normalizeSettings(sync[SETTINGS_KEY] || {});
  sprintNomes = Array.isArray(data[SPRINT_CACHE_KEY]) ? data[SPRINT_CACHE_KEY] : [];
  library = data.snippetLibrary || null;
  publishSnippets();
  usage = data.usageStats || {};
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
  setInterval(() => { if (view === 'agora') renderAgora(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('atalhos').addEventListener('click', onAtalhosClick);
  $('atalhos').addEventListener('keydown', onVisualPopup);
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
    if (area === 'sync' && changes[VISUAL_KEY] && !visualPop.emVoo) {
      visualPop.cfg = normalizarVisual(changes[VISUAL_KEY].newValue);
      renderVisualPopup();
    }
    if (area !== 'local') return;
    if (changes[SPRINT_CACHE_KEY]) { sprintNomes = changes[SPRINT_CACHE_KEY].newValue || []; if (view === 'agora') renderHeader(); }
    if (changes.snippetLibrary) library = changes.snippetLibrary.newValue || null;
    if (changes.snippetLibrary) { publishSnippets(); if (view === 'modelos') renderSnippets(); }
    if (changes.usageStats) usage = changes.usageStats.newValue || {};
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
  snippets = globalThis.SCILibrary ? SCILibrary.resolve(library) : [];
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
  if (view === 'modelos') { renderSnippets(); if (!$('search').hidden) $('search').focus(); }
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
    // a assinatura dos modelos vem do perfil: sem ele, o subtítulo leva às configurações
    if (profile?.name?.trim()) sub.textContent = 'Seus textos prontos para o Kanboard';
    else {
      sub.innerHTML = '<button type="button" class="link-btn" title="Nome, cargo e setor entram na assinatura dos modelos">Perfil não preenchido</button>';
      sub.querySelector('button').addEventListener('click', () => openOptions('perfil'));
    }
    actions.innerHTML = '<button type="button" class="link-btn" id="manageModels" title="Criar e editar modelos">Gerenciar</button>';
    $('manageModels').addEventListener('click', () => openOptions('modelos'));
    return;
  }
  if (view === 'solicitacao') {
    sub.textContent = 'Abre solicitações direto no Kanboard';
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
  renderSprintsSub(sub);
  const live = ['working', 'off', 'day-paused', 'ended', 'error'].includes(monitorStatus?.state);
  if (live && !accessMissing) {
    const at = monitorStatus?.at;
    actions.innerHTML = `<button type="button" class="check-btn${checking ? ' spinning' : ''}" id="checkNow" title="${at ? `Última verificação às ${clockTime(at)}. Verificar agora.` : 'Verificar agora'}" aria-label="Verificar os cards agora">
      <span>${checking ? 'Verificando…' : at ? relativeTime(at) : ''}</span>${sm(icons.refresh, 14)}</button>`;
    $('checkNow').addEventListener('click', checkNow);
  }
}

/**
 * Subtítulo da aba de horas: as sprints acompanhadas, no espaço que já existe.
 * Uma sprint mostra o nome; várias mostram a quantidade e os nomes na dica.
 * O clique abre a escolha das sprints nas configurações.
 */
function renderSprintsSub(sub) {
  const ids = [...new Set(String(settings.sprintIds || '').split(/[\s,;]+/).filter((id) => /^\d+$/.test(id)))];
  const nome = (id) => sprintNomes.find((p) => String(p.id) === id)?.name || `Sprint ${id}`;
  const nomes = ids.map(nome);
  const texto = !ids.length ? 'Nenhuma sprint acompanhada'
    : ids.length === 1 ? nomes[0]
    : `${ids.length} sprints acompanhadas`;
  const dica = ids.length ? `Sprints acompanhadas: ${nomes.join(', ')}` : 'Nenhuma sprint escolhida nas configurações';
  sub.innerHTML = `<button type="button" class="sub-btn" title="${esc(dica)}">${esc(texto)}</button>`;
  sub.querySelector('button').addEventListener('click', () => openOptions('cronometro'));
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

/** Texto do cartão fora do expediente ou encerrado, explicando um encerramento fora do horário. */
function foraTexto(s, ended) {
  const f = s.foraEncerrado;
  const motivo = f?.auto ? ' (5 min sem card contando)' : '';
  if (f && f.volta) return `Fora do horário encerrado às ${clockTime(f.at)}${motivo}.`;
  if (f?.auto && ended) return `Encerrado sozinho${motivo}. Avisos desligados até o próximo expediente.`;
  return 'Avisos desligados até o próximo expediente.';
}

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
      notes.push(`Pausa automática volta às ${clockTime(ov.until)}.`);
    } else if (ov?.mode === 'on') {
      const onde = foraDoHorario(ov.since);
      if (ov.origem?.taskId) {
        origem = `<button type="button" class="origem" data-act="open" data-ref="${esc(ov.origem.ref)}" title="Abrir o card no Kanboard">
            ${CLOCK}<span>${ov.auto ? 'Começou com' : 'Iniciado ao retomar'} <b>#${esc(ov.origem.taskId)}</b> ${esc(ov.origem.title || '')}</span></button>`;
      } else {
        origem = `<p class="origem">${CLOCK}<span>Iniciado ${onde} pelo botão Iniciar expediente.</span></p>`;
      }
    }
    // Começou antes do horário, no intervalo ou depois: a linha do tempo do horário não se aplica.
    const foraHorario = ov?.mode === 'on' && !ov.horaExtra;
    const semCard = foraHorario && s.semCard?.ate > Date.now() ? s.semCard : null;
    if (foraHorario && !semCard) {
      // Antes do horário ou no intervalo vale até o próximo período; depois do horário, até o fim do dia.
      const voltaNormal = sch.nextStart && Math.abs(sch.nextStart - ov.until) < 60000;
      notes.push(voltaNormal ? `Horário normal a partir das ${clockTime(ov.until)}.` : 'Vale até o fim do dia.');
    }
    if (snoozed) notes.push(`Avisos em silêncio até ${clockTime(s.snoozedUntil)}.`);
    const fimPerto = !ov?.horaExtra && sch.until && sch.until - Date.now() <= 15 * 60000 && sch.until > Date.now();
    const title = ov?.horaExtra ? 'Hora extra' : foraHorario ? 'Fora do horário' : 'Expediente';
    const curto = (ms) => duration(ms).replace(/(\d+ h \d+) min$/, '$1');
    const sub = foraHorario ? `desde ${clockTime(ov.since)}` : sch.until ? `até ${clockTime(sch.until)}` : '';
    const lado = foraHorario
      ? `<span class="hero-side">há <b>${curto(Date.now() - ov.since)}</b></span>`
      : sch.until && sch.until > Date.now() ? `<span class="hero-side">faltam <b>${curto(sch.until - Date.now())}</b></span>` : '';
    const sino = `<button type="button" class="icon-btn chip-icon" data-act="snooze" aria-label="${snoozed ? 'Reativar avisos' : 'Silenciar avisos por 1 hora'}" title="${snoozed ? 'Reativar avisos agora' : 'Silenciar avisos por 1 hora. A pausa automática continua valendo.'}">${sm(snoozed ? icons.bell : icons.bellOff, 15)}</button>`;
    const contagem = semCard ? `<div class="semcard"><span class="semcard-min">${Math.max(1, Math.ceil((semCard.ate - Date.now()) / 60000))} min</span>
        <span>Sem card contando tempo. Encerra às <b>${clockTime(semCard.ate)}</b>.</span></div>` : '';
    const encerrar = chipButton('end', foraHorario ? 'Encerrar agora' : 'Encerrar o dia', {
      icon: sm(icons.moon, 13),
      title: foraHorario ? 'Encerra o expediente fora do horário. O horário normal continua valendo.' : 'Pausa os cards em andamento e desliga os avisos até o próximo expediente.',
    });
    return `<section class="hero hero-compacto${semCard ? ' amber' : ''}" aria-label="Expediente">
        <div class="hero-head"><span class="dot ${semCard ? 'amber' : 'green'}"></span><strong>${title}</strong>${sub ? `<span class="hero-sub">${sub}</span>` : ''}${lado}</div>
        ${ov?.mode === 'on' ? '' : dayBar()}
        ${contagem}
        ${origem}
        ${notes.length ? `<p class="hero-note">${notes.join(' ')}</p>` : ''}
        ${fimPerto ? '<p class="hero-hint"><button type="button" class="link-btn" data-act="overtime">Vou fazer hora extra</button></p>' : ''}${err}
        <div class="hero-chips">
          ${ov?.horaExtra
            ? chipButton('overtime', 'Estender', { icon: sm(icons.clock, 13), title: 'Mais tempo de hora extra' })
            : semCard ? '' : chipButton('pauseDay', 'Pausar', { icon: sm(icons.pause, 13), title: 'Pausa os apontamentos com um motivo e silencia os avisos até a volta.' })}
          ${encerrar}
          ${sino}
        </div>
      </section>`;
  }

  if (s.state === 'day-paused') {
    const p = s.dayPause || {};
    return `<section class="hero amber" aria-label="Expediente">
        <div class="hero-head"><span class="dot amber"></span><strong>${meta.title}</strong></div>
        ${p.since ? `<div class="hero-big"><span class="big">${duration(Date.now() - p.since)}</span><span class="big-sub">${p.reason ? `de ${esc(p.reason.toLowerCase())}, ` : ''}desde ${clockTime(p.since)}</span></div>` : ''}
        <p class="hero-text">Avisos em silêncio. Na volta, você escolhe o card.</p>${err}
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
        <p class="hero-text">${g.cards === 1 ? 'O card em andamento será pausado.' : `Os ${g.cards} cards em andamento serão pausados.`} Com hora extra, seguem contando.</p>${err}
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
        <p class="hero-text">${foraTexto(s, ended)}${snoozed ? ` Avisos em silêncio até ${clockTime(s.snoozedUntil)}.` : ''}</p>${err}
        ${ended
          ? button('start', 'Retomar expediente', { kind: 'primary', icon: PLAY, block: true, title: 'Desfaz o encerramento e volta a acompanhar agora.' })
          : button('start', 'Iniciar expediente agora', { icon: PLAY, block: true, title: 'Vale até o próximo período (depois do horário, até o fim do dia). Encerra sozinho após 5 min sem card contando.' })}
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

/** Quando pausou e por onde: "pausado há 3 h no Kanboard". */
const pausaTexto = (c) => (c.pausedAt ? `pausado ${relativeTime(c.pausedAt)}${ORIGEM_PAUSA[c.origem] ? ` ${ORIGEM_PAUSA[c.origem]}` : ''}` : '');

/**
 * Um card em qualquer lista: número e título completo, etiqueta do estado com o detalhe
 * e, à direita no topo, a ação (ou a seta de abrir no Kanboard).
 */
function cardItem(c, { pill, detalhe = [], acao = '' }) {
  const meta = [...detalhe, c.subtask || c.subtaskTitle].filter(Boolean).join(' · ');
  return `<div class="item">
      <button type="button" class="item-open" data-act="open" data-ref="${esc(c.ref)}" title="Abrir no Kanboard">
        <span class="item-title">${cardTitle(c)}</span>
        <span class="item-meta">${pill}${meta ? `<span>${esc(meta)}</span>` : ''}</span>
      </button>
      <span class="item-acao">${acao || `<span class="item-go" aria-hidden="true">${CHEVRON}</span>`}</span>
    </div>`;
}

function cardLists(s) {
  const cards = s.cards || [];
  const running = cards.filter(pausavel);
  const outros = cards.filter((c) => c.running && !c.acao);
  const paused = cards.filter(retomavel);
  const voltou = s.reprovados || [];
  const secao = (titulo, itens, { classe = '', nota = '' } = {}) => `<section aria-label="${esc(titulo)}">
      <h2 class="section-title">${titulo} · ${itens.length}</h2>${nota ? `<p class="section-note">${nota}</p>` : ''}
      <div class="list${classe ? ` ${classe}` : ''}">${itens.join('')}</div></section>`;
  let html = '';
  if (running.length) {
    html += secao('Apontando agora', running.map((c) => cardItem(c, {
      pill: `<span class="pill green"><i></i>${faseDe(c)?.andamento || 'Apontando'}</span>`,
      detalhe: c.since ? [`desde ${clockTime(c.since)}`, duration(Date.now() - c.since)] : [],
      acao: `<button type="button" class="btn btn-secondary btn-sm" data-act="pauseCard" data-ref="${esc(c.ref)}" title="Pausar ${esc(oQue(c))}" aria-label="Pausar ${esc(oQue(c))}">Pausar</button>`,
    })), { classe: 'running' });
  }
  if (voltou.length) {
    html += secao('Voltou do teste', voltou.map((r) => cardItem(r, { pill: '<span class="pill red">Reprovado no teste</span>' })));
  }
  if (paused.length) {
    html += secao('Pausados', paused.map((c) => cardItem(c, {
      pill: `<span class="pill amber">${faseDe(c)?.parado || 'Parado'}</span>`,
      detalhe: [pausaTexto(c)],
      acao: busy === `resume:${c.ref}`
        ? '<span class="spinner" aria-label="Retomando"></span>'
        : `<button type="button" class="btn btn-secondary btn-sm" data-act="resumeCard" data-ref="${esc(c.ref)}" title="Retomar ${esc(oQue(c))}" aria-label="Retomar ${esc(oQue(c))}">${PLAY}Retomar</button>`,
    })));
  }
  if (outros.length) {
    html += secao('Outros apontamentos', outros.map((c) => cardItem(c, {
      pill: `<span class="pill gray">${esc(c.statusName || 'Em andamento')}</span>`,
    })), { nota: 'Pausa e retomada só pelo Kanboard.' });
  }
  if (!cards.length && !voltou.length && ['working', 'off', 'day-paused', 'ended'].includes(s.state)) {
    html += '<p class="empty-note"><strong>Nenhum card em andamento ou pausado</strong>Nas sprints acompanhadas.</p>';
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
      <p>Avisos de apontamento parado e pausa automática no intervalo e no fim do dia.</p></div>
    <ol class="steps">
      ${step(1, connected, !connected, 'Conta do Kanboard', 'Usuário e token da API.', '<button type="button" class="btn btn-primary" data-act="connect">Conectar</button>')}
      ${step(2, sprintsOk, connected && !sprintsOk, 'Sprints acompanhadas', connected ? 'Onde estão os seus cards.' : 'Disponível depois de conectar.', '<button type="button" class="btn btn-primary" data-act="sprints">Escolher sprints</button>')}
      ${step(3, false, false, 'Horário de trabalho', `${p}. Ajustável nas configurações.`, '')}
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
      <p class="hero-text">Sem avisos e sem pausa automática.</p>
      <button type="button" class="btn btn-primary btn-block" data-act="enable">Ligar nas configurações</button></section>`;
    return;
  }
  if (s.state === 'no-access') {
    host.innerHTML = `<section class="hero red"><div class="hero-head"><span class="dot red"></span><strong>Acesso aos sites desativado</strong></div>
      <p class="hero-text">Sem ele, a extensão não lê cards nem cria solicitações.</p>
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
    ? `${cap(esc(who))} fica parado no Kanboard, com o motivo como comentário.`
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
  const ov = monitorStatus?.override;
  const fora = monitorStatus?.state === 'working' && ov?.mode === 'on' && !ov.horaExtra;
  if (!running) { runAction('end', Message.monitorWorkEnd, fora ? 'Não foi possível encerrar.' : 'Não foi possível encerrar o dia.'); return; }
  const sheet = openSheet(`
    <div class="sheet-head">
      <div><h2 id="sheetTitle">${fora ? 'Encerrar o expediente fora do horário' : 'Encerrar o dia'}</h2>
      <p>${running === 1 ? 'O apontamento de desenvolvimento ou teste em andamento fica parado' : `Os ${running} apontamentos de desenvolvimento e teste em andamento ficam parados`} no Kanboard. ${fora ? 'O horário normal continua valendo.' : 'Os avisos ficam desligados até o próximo expediente.'}</p></div>
      <button type="button" class="icon-btn" data-close aria-label="Fechar">${sm(icons.close, 16)}</button>
    </div>
    <div class="sheet-actions">
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="sheetOk">${fora ? 'Encerrar agora' : 'Encerrar o dia'}</button>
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
  return `<button type="button" class="snippet" data-trigger="${esc(item.trigger)}" title="${guided ? 'Clique para copiar o atalho. No Kanboard, abre um formulário para preencher.' : 'Clique para copiar o atalho. No Kanboard, insere o texto direto.'}">
      <span class="snippet-name">${esc(item.name || item.trigger)}</span>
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
  // a assinatura não é modelo: fica no atalho fixo, à parte
  const lista = snippets.filter((s) => !s.fixo);

  // sem modelos, a busca não tem o que achar
  $('search').closest('.search').hidden = !lista.length;
  if (!lista.length) {
    host.innerHTML = '<p class="empty-note"><strong>Nenhum modelo criado</strong>Os modelos que você cria aparecem aqui, cada um com seu atalho para usar no Kanboard.</p><button type="button" class="btn btn-primary btn-sm" data-create>Criar modelo</button>';
  } else if (q) {
    const found = lista.filter((s) => fold(s.name).includes(q) || fold(s.trigger).includes(q))
      .sort((a, b) => (usage[b.trigger] || 0) - (usage[a.trigger] || 0) || byName(a, b));
    host.innerHTML = found.length
      ? `<section><h2 class="section-title">${found.length} ${found.length === 1 ? 'resultado' : 'resultados'}</h2><div class="list">${found.map(snippetRow).join('')}</div></section>`
      : `<p class="empty-note"><strong>Nenhum modelo encontrado</strong>Nada corresponde a “${esc(raw)}”. Busque pelo nome ou pelo atalho, como :erro.</p><button type="button" class="btn btn-secondary btn-sm" data-create>Criar modelo</button>`;
  } else {
    const top = lista.filter((s) => usage[s.trigger] > 0).sort((a, b) => usage[b.trigger] - usage[a.trigger]).slice(0, 3);
    const rest = [...lista].sort(byName);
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
        <p>A Nova solicitação usa as contas do Kanboard e da Intranet.</p>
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
    : `<div class="hint"><p>Cliente, solicitante e e-mail não salvos: o formulário abre em branco.</p><button type="button" class="link-btn" data-edit>Salvar nas configurações</button></div>`;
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

function atalhoRow({ id, icon, title, sub, ok = false, fim = '' }) {
  return `<div class="atalho-linha">
      <button type="button" class="atalho" data-abrir="${id}">
        <span class="atalho-ico">${SITE_ICONS[icon]}</span>
        <span class="atalho-text"><strong>${esc(title)}</strong><span class="${ok ? 'ok' : ''}">${sub}</span></span>
        ${fim ? '' : `<span class="atalho-go">${CHEVRON}</span>`}
      </button>${fim}</div>`;
}

function renderAtalhos() {
  const { cfg, recarregar, carregado } = visualPop;
  const n = areasAtivas(cfg).size;
  const total = VISUAL_AREAS.length;
  const estadoVisual = !cfg.otimizado ? 'Visual original'
    : n === total ? 'Visual otimizado'
    : n === 0 ? 'Visual original (nenhuma tela)'
    : `Visual personalizado (${n}/${total})`;
  const contaKb = contas.kanboard ? '<span class="ok">Conta conectada</span>' : 'Sprints e cards';
  // o visual do Kanboard mora na própria linha do Kanboard: um interruptor ao lado (abrir continua no resto da linha)
  const chave = `<button type="button" class="pop-chave" role="switch" aria-checked="${cfg.otimizado}" data-visual-chave
      title="${cfg.otimizado ? 'Visual otimizado ligado. Clique para ver o Kanboard original.' : 'Visual original. Clique para ligar o visual otimizado.'}"
      aria-label="Visual otimizado do Kanboard"${carregado ? '' : ' disabled'}><span></span></button>`;
  const sites = [
    atalhoRow({ id: 'kanboard', icon: 'kanboard', title: 'Kanboard', sub: `${contaKb} · ${esc(estadoVisual)}`, fim: chave }),
    atalhoRow({
      id: 'painel', icon: 'painel', title: 'Painel de erros SQL',
      sub: esc(contas.painel ? 'Conta conectada' : 'Erros SQL de cada projeto'), ok: contas.painel,
    }),
    atalhoRow({ id: 'intranet', icon: 'intranet', title: 'Intranet', sub: esc(contas.intranet ? 'Conta conectada' : 'Solicitações SCI'), ok: contas.intranet }),
  ].join('');
  const aviso = recarregar
    ? `<div class="pop-visual-aviso" role="status"><span>${recarregar === 1 ? 'Uma aba do Kanboard está com o visual anterior.' : `${recarregar} abas do Kanboard estão com o visual anterior.`}</span><button type="button" class="link-btn" data-visual-recarregar>Recarregar</button></div>`
    : '';
  const extensao = cloudAvailable
    ? `<section><h2 class="section-title">Na extensão</h2><div class="list">${atalhoRow({ id: 'backlog', icon: 'backlog', title: 'Backlog técnico', sub: 'Votação e relatório por período' })}</div></section>`
    : '';
  $('atalhos').innerHTML = `<section><h2 class="section-title">Sistemas</h2><div class="list">${sites}</div>${aviso}</section>${extensao}`;
  if (!carregado) carregarVisualPopup();
}

// ── Visual do Kanboard (interruptor na linha do Kanboard; o ajuste por tela fica nas configurações) ──

const visualPop = { carregado: false, cfg: normalizarVisual(), recarregar: 0, emVoo: 0 };

async function carregarVisualPopup() {
  visualPop.carregado = true;
  const r = await send({ action: Message.visualEstado });
  visualPop.cfg = normalizarVisual(r?.cfg ?? (await chrome.storage.sync.get(VISUAL_KEY))[VISUAL_KEY]);
  visualPop.recarregar = r?.recarregar || 0;
  renderVisualPopup();
}

function renderVisualPopup() {
  if (view === 'atalhos' && $('atalhos')) renderAtalhos();
}

async function escolherVisualPopup(otimizado) {
  if (visualPop.cfg.otimizado === otimizado) return;
  visualPop.cfg = { ...visualPop.cfg, otimizado };
  // o interruptor desliza na hora (mesmo elemento); a linha é redesenhada quando o salvamento volta
  $('atalhos')?.querySelector('[data-visual-chave]')?.setAttribute('aria-checked', String(otimizado));
  visualPop.emVoo++;
  const r = await send({ action: Message.visualSalvar, cfg: visualPop.cfg });
  setTimeout(() => { visualPop.emVoo--; }, 300);
  if (!r || r.erro) await chrome.storage.sync.set({ [VISUAL_KEY]: visualPop.cfg }).catch(() => {});
  visualPop.recarregar = r?.recarregar || 0;
  await new Promise((ok) => setTimeout(ok, 180)); // deixa o deslize terminar antes de redesenhar
  renderVisualPopup();
  $('atalhos')?.querySelector('[data-visual-chave]')?.focus();
}

/** Interruptor do visual e "Recarregar". Devolve true se tratou o evento. */
function onVisualPopup(e) {
  if (e.type === 'keydown') return false; // o interruptor é um botão: Enter e Espaço já viram clique
  if (e.target.closest('[data-visual-chave]')) { escolherVisualPopup(!visualPop.cfg.otimizado); return true; }
  const rec = e.target.closest('[data-visual-recarregar]');
  if (rec) {
    rec.disabled = true;
    send({ action: Message.visualRecarregar }).then(() => { visualPop.recarregar = 0; renderVisualPopup(); });
    return true;
  }
  return false;
}

function onAtalhosClick(e) {
  if (onVisualPopup(e)) return undefined;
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

/** Hoje contra a média dos 7 dias anteriores: subir é ruim (mais erro), descer é bom. */
function comparaMedia(hoje, dias) {
  const ant = dias.slice(-8, -1);
  if (!ant.length) return '';
  const media = ant.reduce((a, b) => a + b, 0) / ant.length;
  if (!media) return hoje ? '<span class="delta sobe">novo</span>' : '';
  const pct = Math.round(((hoje - media) / media) * 100);
  if (Math.abs(pct) < 5) return `<span class="delta" title="Média de ${numero(Math.round(media))} por dia">na média</span>`;
  return `<span class="delta ${pct > 0 ? 'sobe' : 'desce'}" title="Média de ${numero(Math.round(media))} por dia nos 7 dias anteriores">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% da média</span>`;
}

/** Hoje: ocorrências do dia, sinais dos pendentes e os últimos 14 dias. */
function hojeHtml(p) {
  const dias = Array.isArray(p.dias) ? p.dias : [];
  const hoje = dias.at(-1) ?? 0;
  const ultimos = dias.slice(-14);
  const max = Math.max(1, ...ultimos);
  const sinais = [
    `<b>${numero(p.pendentes)}</b> ${p.pendentes === 1 ? 'pendente' : 'pendentes'}`,
    p.novos ? `<b>${p.novos}</b> ${p.novos === 1 ? 'novo' : 'novos'}` : '',
    p.voltaram ? `<b class="voltou">${p.voltaram}</b> ${p.voltaram === 1 ? 'voltou' : 'voltaram'}` : '',
  ].filter(Boolean).join(' · ');
  return `<section class="painel-card hoje" aria-label="Hoje em ${esc(p.nome)}">
      <div class="hoje-num">
        <p class="kpi-label">Ocorrências hoje</p>
        <p class="kpi-row"><span class="kpi">${numero(hoje)}</span>${comparaMedia(hoje, dias)}</p>
        <p class="kpi-sub">${sinais}</p>
      </div>
      ${ultimos.length ? `<div class="mini" role="img" aria-label="Ocorrências nos últimos ${ultimos.length} dias">
        <div class="mini-barras">${ultimos.map((v, i) => `<i${i === ultimos.length - 1 ? ' class="hoje"' : ''} style="height:${v ? Math.max(2, Math.round((v / max) * 34)) : 1}px" title="${numero(v)}"></i>`).join('')}</div>
        <span>${ultimos.length} dias · hoje</span></div>` : ''}
    </section>`;
}

/** Situação no painel: pendente (ou que voltou depois de resolvido) e com card. */
function situacaoErro(e) {
  if (e.voltou) return '<span class="pill red">Voltou</span>';
  if (e.status === 'card') {
    const nCard = String(e.card || '').match(/solicitacao\/(\d+)/)?.[1];
    return `<span class="pill blue">Com card${nCard ? ` #${esc(nCard)}` : ''}</span>`;
  }
  return '<span class="pill amber">Pendente</span>';
}

/** Os erros com mais ocorrências hoje: só pendentes e com card. */
function maisHojeHtml(p) {
  const lista = p.mais_hoje || [];
  if (!lista.length) return '<p class="empty-note"><strong>Nenhuma ocorrência hoje</strong></p>';
  const total = (p.dias || []).at(-1) || 0;
  return `<section aria-label="Mais ocorrências hoje"><h2 class="section-title">Mais ocorrências hoje</h2><div class="list">
      ${lista.map((e, i) => {
        const pct = total ? Math.round((e.hoje / total) * 100) : 0;
        const extra = [plural(e.empresas || 0, 'empresa', 'empresas') + ' na semana', e.em_alta ? 'crescendo' : '', e.novo ? 'novo' : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="erro${i === 0 ? ' top' : ''}" data-painel="${esc(p.id)}" data-fp="${esc(e.fp)}" title="${esc([e.sqlstate, e.mensagem].filter(Boolean).join(' · ') || 'Abrir este erro no painel')}">
          <span class="erro-info">
            <span class="erro-path">${esc(e.path || 'Erro SQL')}</span>
            <span class="item-meta">${situacaoErro(e)}<span>${esc(extra)}</span></span>
            <span class="erro-peso"><i style="width:${pct}%"></i></span>
          </span>
          <span class="erro-n"><b>${numero(e.hoje)}</b><small>${pct}% do dia</small></span>
        </button>`;
      }).join('')}</div></section>`;
}

const ICON_VOLTOU = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';

/** Erro resolvido que voltou: aviso no topo, o mais recente do projeto; os demais, no painel. */
function voltouHtml(lista, p) {
  if (!lista.length) return '';
  const r = lista[0];
  const numeroCard = String(r.card || '').match(/solicitacao\/(\d+)/)?.[1];
  const hoje = (p.mais_hoje || []).find((e) => e.fp === r.fp)?.hoje;
  const titulo = lista.length === 1 ? 'Erro resolvido voltou' : `${lista.length} erros resolvidos voltaram`;
  return `<section class="voltou-aviso" aria-label="Erro resolvido que voltou">
      <span class="voltou-ico">${ICON_VOLTOU}</span>
      <button type="button" class="voltou-text" data-painel="${esc(p.id)}" data-fp="${esc(r.fp)}" title="Abrir este erro no painel">
        <strong>${titulo}${hoje ? ` · ${numero(hoje)} hoje` : ''}</strong>
        <span>${esc(r.path || r.mensagem || 'Erro SQL')}</span>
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
        <p>Resumo dos erros por projeto e aviso quando um erro resolvido volta.</p>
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
    ${p ? hojeHtml(p) : ''}
    ${p ? voltouHtml(voltaram(p.id), p) : ''}
    ${p ? maisHojeHtml(p) : ''}
    <button type="button" class="btn btn-secondary btn-painel" data-painel="${esc(p?.id || '')}">Abrir o painel${CHEVRON}</button>
    ${r.erro ? `<p class="kpi-sub" role="status">${esc(r.erro)}</p>` : ''}`;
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
