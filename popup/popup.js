import "../shared/messages.js";

const { icons, escapeHtml, relativeTime, clockTime, send } = UI;
const Message = globalThis.SKTMessage;
const KANBOARD_URL = 'https://kanboard.sci.com.br';
const DEFAULT_BACKLOG = '43';
const $ = (id) => document.getElementById(id);

let catalog = [];
let library = null;
let snippets = [];
let usage = {};
let monitorStatus = null;
let syncInfo = { status: null, lastSync: null };
let footerMessageTimer = null;
let view = 'home';
let profileButton = false;
let profileLabel = '';

// Motivos da pausa, os mesmos para um requisito e para o expediente. Escolher é
// obrigatório; "Sem motivo" grava o comentário padrão.
const PAUSE_REASONS = ['Almoço', 'Reunião', 'Intervalo', 'Fim do expediente'];
const REQUEST_DEFAULTS_KEY = 'kanboardRequestDefaults';

/** HTML dos chips de motivo, compartilhado pela pausa do card e pela do expediente. */
function pauseReasonChips({ withEnd = true } = {}) {
  return PAUSE_REASONS.filter((r) => withEnd || r !== 'Fim do expediente')
    .map((r) => `<button type="button" class="chip" data-reason="${r}">${r}</button>`).join('')
    + '<button type="button" class="chip chip-quiet" data-reason="">Sem motivo</button>';
}

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "às 13:30", "amanhã às 08:00", "segunda às 08:00". */
function whenText(t) {
  if (!t) return '';
  const d = new Date(t);
  const today = new Date();
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86400000);
  const time = clockTime(t);
  if (days <= 0) return `às ${time}`;
  if (days === 1) return `amanhã às ${time}`;
  if (days < 7) return `${WEEKDAYS[d.getDay()]} às ${time}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} às ${time}`;
}

/** Linha de detalhe do cartão de status, conforme o estado e o horário. */
function scheduleDetail(s) {
  const sch = s.schedule || {};
  const ov = s.override;
  const back = sch.nextStart ? `Volta ${whenText(sch.nextStart)}` : '';
  switch (s.state) {
    case 'working':
      if (ov?.mode === 'on') {
        const since = `Desde ${clockTime(ov.since)}`;
        return sch.until ? `${since} · até ${clockTime(sch.until)}` : since;
      }
      return sch.until ? `Até ${clockTime(sch.until)}` : (sch.reason || '');
    case 'off':
      return back || sch.reason || '';
    case 'ended':
      return [ov?.since ? `Encerrado às ${clockTime(ov.since)}` : '', back.toLowerCase()].filter(Boolean).join(' · ');
    default:
      return '';
  }
}

/** "EM DESENVOLVIMENTO" → "Em desenvolvimento". Nomes já em caixa mista ficam como estão. */
function tidyColumn(name) {
  const text = String(name || '').trim();
  if (!text || text !== text.toUpperCase()) return text;
  const lower = text.toLocaleLowerCase('pt-BR');
  return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
}

document.addEventListener('DOMContentLoaded', init);

async function init() {
  $('openOptions').innerHTML = icons.settings;
  $('openBacklog').innerHTML = icons.backlog;
  $('openBacklog').hidden = true;
  send({ action: Message.cloudStatus }).then((s) => { $('openBacklog').hidden = !s?.available; });
  $('newRequest').innerHTML = `${icons.plus}<span>Nova solicitação</span>`;
  $('openModels').innerHTML = `${icons.text}<span>Modelos</span>`;
  $('searchIcon').innerHTML = icons.search;
  $('syncNow').innerHTML = icons.refresh;
  $('syncNow').title = 'Buscar a versão mais recente dos padrões da equipe';
  $('syncNow').setAttribute('aria-label', 'Atualizar padrões da equipe');
  $('checkIcon').innerHTML = icons.refresh;
  document.querySelectorAll('.project-go').forEach(el => { el.innerHTML = icons.external; });

  const chips = $('dayPauseChips');
  chips.innerHTML = pauseReasonChips({ withEnd: false });
  chips.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => pauseDay(chip.dataset.reason)));

  const data = await chrome.storage.local.get([
    'userInfo', 'teamSnippets', 'snippetLibrary', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus', REQUEST_DEFAULTS_KEY
  ]);
  renderRequestView(data[REQUEST_DEFAULTS_KEY]);
  catalog = data.teamSnippets || [];
  library = data.snippetLibrary || null;
  publishSnippets();
  usage = data.usageStats || {};
  syncInfo = { status: data.syncStatus, lastSync: data.lastSync };
  monitorStatus = data.monitorStatus || null;

  bindEvents();
  renderProfile(data.userInfo);
  showView('home');
  checkAccess();
  setInterval(() => { renderSync(); renderCheckedAt(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('openBacklog').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('backlog/backlog.html') });
    window.close();
  });
  $('newRequest').addEventListener('click', () => showView('request'));
  $('openModels').addEventListener('click', () => showView('models'));
  $('back').addEventListener('click', () => showView('home'));
  document.querySelectorAll('.project').forEach(btn => {
    btn.addEventListener('click', () => openBacklog(btn.dataset.backlog));
  });
  $('manageModels').addEventListener('click', () => openOptions('modelos'));
  $('search').addEventListener('input', renderSnippets);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('snippetList').querySelector('.snippet')?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); $('snippetList').querySelector('.snippet')?.focus(); }
  });
  $('snippetList').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const item = e.target.closest('.snippet');
    if (!item) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? item.nextElementSibling : item.previousElementSibling;
    if (next) next.focus();
    else if (e.key === 'ArrowUp') $('search').focus();
  });
  $('syncNow').addEventListener('click', syncNow);
  $('checkNow').addEventListener('click', checkNow);
  $('endConfirmYes').addEventListener('click', endDay);
  $('endConfirmNo').addEventListener('click', () => { $('endConfirm').hidden = true; $('endDayBtn')?.focus(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (view !== 'home') { e.preventDefault(); showView('home'); return; }
    if (closeReasonPickers()) e.preventDefault();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.teamSnippets) catalog = changes.teamSnippets.newValue || [];
    if (changes.snippetLibrary) library = changes.snippetLibrary.newValue || null;
    if (changes.teamSnippets || changes.snippetLibrary) {
      publishSnippets();
      if (view === 'models') renderSnippets();
    }
    if (changes.usageStats) usage = changes.usageStats.newValue || {};
    if (changes.syncStatus || changes.lastSync) {
      chrome.storage.local.get(['syncStatus', 'lastSync']).then(d => {
        syncInfo = { status: d.syncStatus, lastSync: d.lastSync };
        renderSync();
      });
    }
    if (changes.monitorStatus) { monitorStatus = changes.monitorStatus.newValue; renderMonitor(); }
    if (changes.userInfo) renderProfile(changes.userInfo.newValue);
    if (changes[REQUEST_DEFAULTS_KEY]) renderRequestView(changes[REQUEST_DEFAULTS_KEY].newValue);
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
  view = name;
  $('home').hidden = name !== 'home';
  $('models').hidden = name !== 'models';
  $('request').hidden = name !== 'request';
  $('dock').hidden = name !== 'home';
  const nested = name !== 'home';
  $('back').hidden = !nested;
  $('logo').hidden = nested;
  $('screenTitle').textContent = name === 'models' ? 'Modelos' : name === 'request' ? 'Nova solicitação' : 'Trabalho';
  paintSubtitle();
  if (name === 'models') {
    renderSnippets();
    renderSync();
    $('search').focus();
  } else if (name === 'request') {
    (document.querySelector('.project.is-last') || document.querySelector('.project'))?.focus();
  } else if (name === 'home') {
    renderMonitor();
  }
}

function renderProfile(info) {
  const name = info?.name?.trim();
  profileButton = !name;
  profileLabel = name ? [name, info.role, info.sector].filter(Boolean).join(' · ') : '';
  paintSubtitle();
}

function paintSubtitle() {
  const line = $('profileLine');
  if (view === 'models') {
    const count = snippets.length;
    line.textContent = count ? `${count} ${count === 1 ? 'modelo' : 'modelos'}` : 'Nenhum modelo';
    return;
  }
  if (view === 'request') {
    line.textContent = 'Escolha o backlog';
    return;
  }
  if (!profileButton) {
    line.textContent = profileLabel;
    return;
  }
  line.innerHTML = '<button type="button" title="Nome, cargo e setor entram na assinatura dos modelos">Preencher meu perfil</button>';
  line.querySelector('button').addEventListener('click', () => openOptions('perfil'));
}

/** Destaca o último backlog usado e lembra de salvar os dados fixos do solicitante. */
function renderRequestView(defaults) {
  const d = defaults || {};
  const last = String(d.sistemaId || '');
  document.querySelectorAll('.project').forEach(btn => {
    const isLast = btn.dataset.backlog === last;
    btn.classList.toggle('is-last', isLast);
    btn.querySelector('.project-last').hidden = !isLast;
  });
  const missing = !d.clienteId || !d.nomeSolicitante || !d.emailParaRetorno;
  const hint = $('requestHint');
  hint.hidden = !missing;
  if (missing) {
    hint.innerHTML = 'Para não digitar cliente, solicitante e e-mail toda vez, <button type="button">salve esses dados nas configurações</button>.';
    hint.querySelector('button').addEventListener('click', () => openOptions('solicitacao'));
  }
}

async function openBacklog(id) {
  if (id !== '43' && id !== '216') return;
  const url = `${KANBOARD_URL}/listar/${id}#skt-nova-solicitacao:${id}`;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && tab.url?.startsWith(KANBOARD_URL)) await chrome.tabs.update(tab.id, { url });
  else await chrome.tabs.create({ url });
  window.close();
}

function renderSnippets() {
  const list = $('snippetList');
  const empty = $('snippetEmpty');
  const fold = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const query = fold($('search').value.trim());

  const filtered = snippets
    .filter(s => !query || fold(s.name).includes(query) || fold(s.trigger).includes(query))
    .sort((a, b) => (usage[b.trigger] || 0) - (usage[a.trigger] || 0));

  list.innerHTML = '';
  if (!filtered.length) {
    list.hidden = true;
    empty.hidden = false;
    empty.innerHTML = snippets.length
      ? `<strong>Nenhum modelo encontrado</strong>Nada corresponde a “${escapeHtml($('search').value.trim())}”. Busque pelo nome ou pelo atalho, como :erro.<div class="empty-action"><button type="button" class="btn btn-secondary btn-sm" id="emptyCreate">Criar modelo</button></div>`
      : '<strong>Nenhum modelo ainda</strong>Os padrões da equipe ainda não chegaram.<div class="empty-action"><button type="button" class="btn btn-secondary btn-sm" id="emptyCreate">Criar modelo</button></div>';
    empty.querySelector('#emptyCreate')?.addEventListener('click', () => openOptions('modelos'));
    return;
  }

  empty.hidden = true;
  list.hidden = false;
  filtered.forEach(item => {
    const guided = item.interactive === true
      && globalThis.SCIUtils
      && SCIUtils.extractEditableFields(item.replace || '').length > 0;
    const li = document.createElement('li');
    li.className = 'snippet';
    li.tabIndex = 0;
    li.title = guided
      ? 'Clique para copiar o atalho. No Kanboard, abre um formulário para preencher.'
      : 'Clique para copiar o atalho. No Kanboard, insere o texto direto.';
    if (query && !list.children.length) li.classList.add('is-first');
    const badge = item.source && item.source !== 'team'
      ? '<span class="mini-tag">meu</span>'
      : item.customized ? '<span class="mini-tag edited">editado</span>' : '';
    li.innerHTML = `
      <span class="snippet-icon ${guided ? '' : 'plain'}">${guided ? icons.form : icons.text}</span>
      <span class="snippet-name"><span class="snippet-label">${escapeHtml(item.name || item.trigger)}</span>${badge}</span>
      <span class="snippet-trigger">${escapeHtml(item.trigger)}</span>`;
    const copy = () => copyTrigger(li, item.trigger);
    li.addEventListener('click', copy);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(); }
    });
    list.appendChild(li);
  });
}

async function copyTrigger(li, trigger) {
  const chip = li.querySelector('.snippet-trigger');
  const ok = await UI.copyText(trigger);
  clearTimeout(li._copyTimer);
  li.classList.toggle('copied', ok);
  chip.innerHTML = ok ? `${icons.check.replace(/width="\d+" height="\d+"/, 'width="12" height="12"')}Copiado` : 'Não copiou';
  li._copyTimer = setTimeout(() => {
    li.classList.remove('copied');
    chip.textContent = trigger;
  }, 1500);
}

function setFooterStatus(el, textEl, cls, text, holdMs) {
  clearTimeout(footerMessageTimer);
  el.className = `status ${cls}`;
  textEl.textContent = text;
  if (holdMs) footerMessageTimer = setTimeout(renderSync, holdMs);
}

function renderSync() {
  if (view !== 'models') return;
  const { status, lastSync } = syncInfo;
  const el = $('syncStatus');
  if (status && status.success === false) {
    setFooterStatus(el, $('syncText'), 'error', status.message || 'Não foi possível atualizar os padrões');
    el.title = 'Os modelos salvos continuam funcionando. A extensão tenta de novo sozinha.';
  } else if (!lastSync) {
    setFooterStatus(el, $('syncText'), 'busy', 'Baixando modelos…');
  } else if (status?.source === 'bundle') {
    setFooterStatus(el, $('syncText'), 'ok', 'Padrões incluídos na extensão');
    el.title = 'Sem o serviço da equipe, os padrões vêm do pacote da extensão e mudam a cada nova versão.';
  } else {
    setFooterStatus(el, $('syncText'), 'ok', `Padrões atualizados ${relativeTime(lastSync)}`);
    el.title = `Última atualização: ${new Date(lastSync).toLocaleString('pt-BR')}`;
  }
}

async function syncNow() {
  const btn = $('syncNow');
  btn.disabled = true;
  btn.classList.add('spinning');
  setFooterStatus($('syncStatus'), $('syncText'), 'busy', 'Atualizando padrões…');
  const res = await send({ action: Message.snippetsSync });
  btn.disabled = false;
  btn.classList.remove('spinning');
  const d = await chrome.storage.local.get(['syncStatus', 'lastSync']);
  syncInfo = { status: d.syncStatus, lastSync: d.lastSync };
  if (res?.success) setFooterStatus($('syncStatus'), $('syncText'), 'ok', 'Padrões atualizados agora', 2500);
  else renderSync();
}

const STATES = {
  working: { cls: 'working', title: 'Em expediente' },
  off: { cls: 'off', title: 'Fora do expediente' },
  'day-paused': { cls: 'off', title: 'Expediente pausado' },
  ended: { cls: 'off', title: 'Expediente encerrado' },
  disabled: { cls: '', title: 'Acompanhamento desligado' },
  'not-configured': { cls: 'setup', title: 'Conecte sua conta do Kanboard' },
  error: { cls: 'error', title: 'Não foi possível verificar seus cards' },
  'choose-sprint': { cls: 'setup', title: 'Escolha as sprints que você acompanha' },
  idle: { cls: '', title: 'Verificando seus cards…' },
  'no-access': { cls: 'error', title: 'Acesso aos sites desativado' }
};

const DETAILS = {
  disabled: 'Ligue para receber avisos e pausar cronômetros fora do expediente.',
  'not-configured': 'Com usuário e token da API, a extensão acompanha seus cronômetros.',
  'choose-sprint': 'Só os cards das sprints marcadas são acompanhados.',
  idle: 'A primeira verificação leva até 1 minuto.',
  'no-access': 'Sem esse acesso, a extensão não lê seus cards nem cria solicitações.'
};

let checking = false;
let accessMissing = false;

/** Botões do cartão de status. Cada estado tem uma ação principal clara. */
function statusActionsFor(s) {
  const snoozed = (s.snoozedUntil || 0) > Date.now();
  const snooze = {
    id: 'snoozeBtn',
    kind: 'ghost',
    iconOnly: true,
    icon: snoozed ? icons.bell : icons.bellOff,
    label: snoozed ? 'Reativar avisos' : 'Silenciar avisos por 1 hora',
    title: snoozed ? 'Reativar avisos agora' : 'Silenciar avisos por 1 hora. A pausa automática continua valendo.',
    onClick: toggleSnooze
  };
  const endDay = {
    id: 'endDayBtn', kind: 'secondary', icon: icons.moon, label: 'Encerrar o dia',
    title: 'Pausa os cards em andamento e desliga os avisos até o próximo expediente.',
    onClick: askEndDay
  };
  switch (s.state) {
    case 'working':
      return [{ id: 'statusAction', kind: 'secondary', icon: icons.pause, label: 'Pausar',
        title: 'Pausa os cronômetros em andamento, com o motivo, e silencia os avisos até a retomada.',
        onClick: toggleDayPicker }, endDay, snooze];
    case 'off':
      return [{ id: 'statusAction', kind: 'primary', icon: icons.play, label: 'Iniciar expediente',
        title: s.schedule?.nextStart
          ? `Começa agora, antes de ${clockTime(s.schedule.nextStart)}. Os cronômetros não são pausados até o fim do próximo período.`
          : 'Começa agora. Os cronômetros não são pausados até o fim do dia.',
        onClick: startWork }, snooze];
    case 'day-paused':
      return [{ id: 'statusAction', kind: 'primary', icon: icons.play, label: 'Retomar expediente',
        title: 'Volta a acompanhar. Os cronômetros dos cards são retomados no Kanboard.', onClick: resumeDay },
        { ...endDay, kind: 'ghost' }];
    case 'ended':
      return [{ id: 'statusAction', kind: 'primary', icon: icons.play, label: 'Retomar expediente',
        title: 'Desfaz o encerramento e volta a acompanhar agora.', onClick: startWork }];
    case 'no-access':
      return [{ id: 'statusAction', kind: 'primary', label: 'Permitir acesso', onClick: grantAccess }];
    case 'not-configured':
      return [{ id: 'statusAction', kind: 'primary', label: 'Conectar ao Kanboard', onClick: () => openOptions('kanboard') }];
    case 'choose-sprint':
      return [{ id: 'statusAction', kind: 'primary', label: 'Escolher sprints', onClick: () => openOptions('cronometro') }];
    case 'disabled':
      return [{ id: 'statusAction', kind: 'primary', label: 'Ligar acompanhamento', onClick: () => openOptions('cronometro') }];
    case 'error':
      return [
        { id: 'statusAction', kind: 'primary', icon: icons.refresh, label: 'Tentar de novo', onClick: checkNow },
        { id: 'statusAction2', kind: 'ghost', label: 'Revisar conta', title: 'Abre a conta do Kanboard nas configurações', onClick: () => openOptions('kanboard') }
      ];
    default:
      return [];
  }
}

function renderStatusActions(s) {
  const host = $('statusActions');
  const actions = statusActionsFor(s);
  host.hidden = actions.length === 0;
  host.classList.toggle('single', actions.filter((a) => !a.iconOnly).length === 1 && actions[0].kind === 'primary');
  host.innerHTML = '';
  actions.forEach(a => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = a.id;
    btn.className = `btn btn-${a.kind} btn-sm${a.iconOnly ? ' btn-icon' : ''}`;
    btn.innerHTML = `${a.icon ? a.icon.replace(/width="\d+" height="\d+"/, 'width="14" height="14"') : ''}<span${a.iconOnly ? ' class="sr-only"' : ''}>${escapeHtml(a.label)}</span>`;
    if (a.iconOnly) btn.setAttribute('aria-label', a.label);
    if (a.title) btn.title = a.title;
    btn.addEventListener('click', a.onClick);
    host.appendChild(btn);
  });
}

function toggleDayPicker() {
  const why = $('dayPauseWhy');
  const btn = $('statusAction');
  $('endConfirm').hidden = true;
  why.hidden = !why.hidden;
  btn.classList.toggle('is-open', !why.hidden);
  btn.innerHTML = `${ICON_SM(why.hidden ? icons.pause : icons.close)}<span>${why.hidden ? 'Pausar' : 'Cancelar'}</span>`;
  btn.setAttribute('aria-expanded', String(!why.hidden));
  document.querySelectorAll('.ui-tip').forEach(t => t.classList.remove('show'));
  if (!why.hidden) why.querySelector('.chip')?.focus();
}

/** Fecha qualquer escolha de motivo aberta. Devolve true se havia alguma. */
function closeReasonPickers() {
  let closed = false;
  if (!$('dayPauseWhy').hidden) { toggleDayPicker(); closed = true; }
  if (!$('endConfirm').hidden) { $('endConfirm').hidden = true; closed = true; }
  document.querySelectorAll('.card .pause-why').forEach(row => {
    const btn = row.closest('.card').querySelector('.card-pause');
    row.remove();
    if (btn) setCardPauseLabel(btn, false);
    closed = true;
  });
  return closed;
}

/** Pede o acesso aos sites (Firefox). Sem await antes: precisa ser dentro do clique. */
function grantAccess() {
  SKTPlatform.requestOrigins().then(checkAccess).catch(() => {});
}

async function checkAccess() {
  accessMissing = (await SKTPlatform.missingOrigins()).length > 0;
  if (view === 'home') renderMonitor();
}

function renderMonitor() {
  const s = accessMissing
    ? { state: 'no-access', alerts: [], cards: [] }
    : (monitorStatus || { state: 'idle', alerts: [], cards: [] });
  const meta = STATES[s.state] || STATES.idle;

  $('statusCard').className = `status-card ${meta.cls}`;
  $('statusTitle').textContent = meta.title;

  if (['working', 'off', 'ended'].includes(s.state)) {
    $('statusDetail').textContent = scheduleDetail(s);
  } else if (s.state === 'day-paused') {
    const pause = s.dayPause;
    const since = pause?.since ? `desde ${clockTime(pause.since)}` : '';
    $('statusDetail').textContent = pause?.reason ? `${pause.reason} · ${since}` : `Pausado ${since}`.trim();
  } else if (s.state === 'error') {
    $('statusDetail').textContent = s.error || 'O Kanboard não respondeu.';
  } else {
    $('statusDetail').textContent = DETAILS[s.state] || '';
  }

  const snoozed = (s.snoozedUntil || 0) > Date.now() && ['working', 'off'].includes(s.state);
  const autoStarted = s.state === 'working' && s.override?.mode === 'on' && s.override.auto;
  const notes = [];
  if (autoStarted) notes.push('Iniciado com o primeiro card fora do horário.');
  if (snoozed) notes.push(`Notificações silenciadas até ${clockTime(s.snoozedUntil)}.`);
  $('statusNote').hidden = notes.length === 0;
  $('statusNote').textContent = notes.join(' ');

  $('dayPauseWhy').hidden = true;
  $('endConfirm').hidden = true;
  renderStatusActions(s);
  $('welcome').hidden = s.state !== 'not-configured';
  $('checkNow').hidden = ['not-configured', 'disabled', 'choose-sprint', 'no-access'].includes(s.state);

  const live = ['working', 'off', 'day-paused', 'ended'].includes(s.state);
  const alerts = live ? (s.alerts || []) : [];
  $('alertsBlock').hidden = alerts.length === 0;
  $('alertsList').innerHTML = alerts.map(a => `
    <li class="alert ${a.ref ? 'link' : ''}" data-ref="${escapeHtml(a.ref || '')}" ${a.ref ? 'tabindex="0" role="link" title="Abrir o card no Kanboard"' : ''}>
      ${icons.alert}
      <div class="alert-body"><strong>${escapeHtml(a.title || 'Atenção')}</strong><p>${escapeHtml(a.message)}</p></div>
      ${a.ref ? `<span class="alert-go" aria-hidden="true">${icons.external}</span>` : ''}
    </li>`).join('');
  $('alertsList').querySelectorAll('.alert.link').forEach(el => {
    el.addEventListener('click', () => openCard(el.dataset.ref));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openCard(el.dataset.ref); });
  });

  const cards = s.cards || [];
  $('cardsBlock').hidden = !(live || (s.state === 'error' && cards.length));
  $('cardsCount').textContent = cards.length ? String(cards.length) : '';
  const list = $('cardsList');
  list.innerHTML = cards.length
    ? cards.map(c => `
      <li class="card" data-ref="${escapeHtml(c.ref)}" tabindex="0" role="link" title="${c.paused ? 'Abrir no Kanboard para retomar o cronômetro' : 'Abrir no Kanboard'}">
        <span class="card-body">
          <span class="card-head">
            <span class="card-title"><span class="card-id">#${escapeHtml(c.taskId)}</span> ${escapeHtml(c.title)}</span>
          </span>
          <span class="card-meta">
            ${c.running || c.paused ? `<span class="tag ${c.running ? 'success' : 'warning'}">${c.running ? '<span class="tick" aria-hidden="true"></span>Contando' : 'Pausado'}</span>` : ''}
            <span class="card-where">${escapeHtml(cardWhere(c))}</span>
          </span>
        </span>
        ${c.running
          ? `<button type="button" class="btn btn-ghost btn-sm card-pause" title="Pausar o cronômetro deste card" aria-expanded="false">${icons.pause.replace(/width="\d+" height="\d+"/, 'width="14" height="14"')}<span>Pausar</span></button>`
          : c.paused
            ? `<button type="button" class="icon-btn card-dismiss" title="Tirar da lista. O card não muda no Kanboard." aria-label="Tirar #${escapeHtml(c.taskId)} da lista">${ICON_SM(icons.close)}</button>`
            : `<span class="card-go" aria-hidden="true">${icons.external}</span>`}
      </li>`).join('')
    : '<li class="card-empty"><strong>Nenhum card em andamento ou pausado</strong>Quando você começar um card nas sprints acompanhadas, ele aparece aqui.</li>';
  list.querySelectorAll('.card').forEach(el => {
    el.addEventListener('click', () => openCard(el.dataset.ref));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) openCard(el.dataset.ref); });
  });
  list.querySelectorAll('.card-pause').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    pauseFromList(btn);
  }));
  list.querySelectorAll('.card-dismiss').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    dismissCard(btn.closest('.card'));
  }));

  renderCheckedAt();
}

/** Coluna e subtarefa, sem repetir o que a etiqueta já diz ("Pausado · Pausado"). */
function cardWhere(c) {
  const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let column = tidyColumn(c.column);
  if (c.paused && /^(pausad|parad)/.test(fold(column))) column = '';
  const since = c.paused && c.pausedAt ? relativeTime(c.pausedAt) : '';
  return [since, column, c.subtask].filter(Boolean).join(' · ');
}

/** Tira o card pausado da lista. Some na hora; se falhar, volta. */
async function dismissCard(card) {
  const ref = card.dataset.ref;
  card.classList.add('is-leaving');
  const res = await send({ action: Message.monitorDismissPaused, ref });
  if (res?.ok) {
    if (monitorStatus?.cards) monitorStatus.cards = monitorStatus.cards.filter((c) => !(c.ref === ref && c.paused && !c.running));
    renderMonitor();
  } else {
    card.classList.remove('is-leaving');
  }
}

/** "Encerrar o dia": com card em andamento, confirma antes (pausa os cronômetros no Kanboard). */
function askEndDay() {
  const running = (monitorStatus?.cards || []).filter((c) => c.running).length;
  $('dayPauseWhy').hidden = true;
  if (!running) { endDay(); return; }
  const box = $('endConfirm');
  if (!box.hidden) { box.hidden = true; return; }
  box.querySelector('p').textContent = running === 1
    ? '1 card em andamento será pausado. Os avisos ficam desligados até o próximo expediente.'
    : `${running} cards em andamento serão pausados. Os avisos ficam desligados até o próximo expediente.`;
  box.hidden = false;
  box.querySelector('.btn-primary').focus();
}

async function endDay() {
  $('endConfirm').hidden = true;
  const btn = $('endDayBtn');
  if (btn) { btn.disabled = true; btn.querySelector('span').textContent = 'Encerrando…'; }
  const res = await send({ action: Message.monitorWorkEnd });
  if (res?.ok && res.status) monitorStatus = res.status;
  renderMonitor();
  if (!res?.ok) flashStatusError(res?.error || 'Não foi possível encerrar o dia.');
  else if (res.failed > 0) flashStatusError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'}.`);
}

async function startWork() {
  const btn = $('statusAction');
  if (btn) { btn.disabled = true; btn.querySelector('span').textContent = 'Iniciando…'; }
  const res = await send({ action: Message.monitorWorkStart });
  if (res?.ok && res.status) monitorStatus = res.status;
  renderMonitor();
  if (!res?.ok) flashStatusError(res?.error || 'Não foi possível iniciar o expediente.');
}

const ICON_SM = (svg) => svg.replace(/width="\d+" height="\d+"/, 'width="14" height="14"');

function setCardPauseLabel(btn, open) {
  btn.innerHTML = `${ICON_SM(open ? icons.close : icons.pause)}<span>${open ? 'Cancelar' : 'Pausar'}</span>`;
  btn.classList.toggle('is-open', open);
  btn.setAttribute('aria-expanded', String(open));
}

/** Primeiro clique no pause: abre a escolha de motivo, que é obrigatória. */
function pauseFromList(btn) {
  const card = btn.closest('.card');
  const open = card.querySelector('.pause-why');
  if (open) { open.remove(); setCardPauseLabel(btn, false); return; }
  const row = document.createElement('div');
  row.className = 'pause-why reason-picker';
  row.innerHTML = `<span class="reason-label">Motivo da pausa</span><div class="chips">${pauseReasonChips()}</div>`;
  row.addEventListener('click', (e) => e.stopPropagation());
  row.addEventListener('keydown', (e) => e.stopPropagation());
  row.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
    const reason = chip.dataset.reason;
    doPause(card, btn, reason ? `pausa: ${reason.toLowerCase()}` : '');
  }));
  card.appendChild(row);
  setCardPauseLabel(btn, true);
  document.querySelectorAll('.ui-tip').forEach(t => t.classList.remove('show'));
  row.querySelector('.chip')?.focus();
}

async function doPause(card, btn, comment) {
  const meta = card.querySelector('.card-where');
  const previous = meta.textContent;
  card.querySelector('.pause-why')?.remove();
  setCardPauseLabel(btn, false);
  btn.disabled = true;
  btn.querySelector('span').textContent = 'Pausando…';
  const res = await send({ action: Message.monitorPause, ref: card.dataset.ref, comment });
  if (res?.ok) return;
  btn.disabled = false;
  btn.querySelector('span').textContent = 'Pausar';
  meta.classList.add('is-error');
  meta.textContent = res?.error || 'Não foi possível pausar.';
  setTimeout(() => { if (card.isConnected) { meta.classList.remove('is-error'); meta.textContent = previous; } }, 5000);
}

/** Mostra um erro no detalhe do status por alguns segundos, sem perder o estado. */
function flashStatusError(text) {
  $('statusDetail').textContent = text;
  $('statusCard').classList.add('flash-error');
  setTimeout(renderMonitor, 5000);
}

/** Pausa o expediente inteiro: para os cards em andamento e silencia os avisos. */
async function pauseDay(reason) {
  const action = $('statusAction');
  $('dayPauseWhy').hidden = true;
  action.disabled = true;
  action.querySelector('span').textContent = 'Pausando…';
  const res = await send({ action: Message.monitorDayPause, reason });
  action.disabled = false;
  if (res?.ok) {
    // O service worker publica o estado em seguida; adianta a resposta na tela.
    if (monitorStatus) {
      monitorStatus.state = 'day-paused';
      monitorStatus.dayPause = { reason, since: Date.now() };
      monitorStatus.alerts = [];
    }
    renderMonitor();
    if (res.failed > 0) flashStatusError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'}.`);
  } else {
    renderMonitor();
    flashStatusError(res?.error || 'Não foi possível pausar o expediente.');
  }
}

/** Retoma o expediente: os cronômetros em si são retomados no Kanboard. */
async function resumeDay() {
  const action = $('statusAction');
  action.disabled = true;
  action.querySelector('span').textContent = 'Retomando…';
  const res = await send({ action: Message.monitorDayResume });
  action.disabled = false;
  if (res?.ok && res.status) monitorStatus = res.status;
  renderMonitor();
  if (!res?.ok) flashStatusError(res?.error || 'Não foi possível retomar.');
}

function renderCheckedAt() {
  if (checking) return;
  const s = monitorStatus;
  const when = s?.at ? relativeTime(s.at) : '';
  $('checkedAt').textContent = when;
  $('checkNow').title = s?.at
    ? `Última verificação: ${clockTime(s.at)}. Clique para verificar agora.`
    : 'Verificar agora';
}

async function toggleSnooze() {
  const active = (monitorStatus?.snoozedUntil || 0) > Date.now();
  const until = await send({ action: Message.monitorSnooze, minutes: active ? 0 : 60 });
  if (monitorStatus) monitorStatus.snoozedUntil = until || 0;
  renderMonitor();
}

async function checkNow() {
  if (checking) return;
  const btn = $('checkNow');
  checking = true;
  btn.disabled = true;
  btn.classList.add('spinning');
  $('checkedAt').textContent = 'Verificando…';
  const retry = $('statusAction');
  if (monitorStatus?.state === 'error' && retry) { retry.disabled = true; retry.classList.add('spinning'); }
  let status = null;
  try {
    status = await Promise.race([
      send({ action: Message.monitorCheck }),
      new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 60000)),
    ]);
  } finally {
    checking = false;
    btn.disabled = false;
    btn.classList.remove('spinning');
  }
  if (status?.timedOut) {
    monitorStatus = {
      ...(monitorStatus || { alerts: [], cards: [] }),
      state: 'error',
      error: 'O Kanboard demorou demais para responder. Os cards atualizam sozinhos quando ele voltar.',
    };
  } else if (status) {
    monitorStatus = status;
  }
  renderMonitor();
}

function openCard(ref) {
  const [sprint, task] = String(ref).split('/');
  chrome.tabs.create({ url: task ? `${KANBOARD_URL}/sprint/${sprint}/solicitacao/${task}` : `${KANBOARD_URL}/listar/${DEFAULT_BACKLOG}` });
  window.close();
}
