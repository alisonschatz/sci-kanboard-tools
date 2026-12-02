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

// Motivos oferecidos ao pausar pelo popup. Escolher é opcional ("Só pausar" usa o comentário padrão).
const PAUSE_REASONS = ['Almoço', 'Reunião', 'Fim do expediente'];
// Pausa do expediente inteiro: o fim do expediente já pausa sozinho, não é motivo aqui.
const DAY_PAUSE_REASONS = ['Almoço', 'Reunião'];

document.addEventListener('DOMContentLoaded', init);

async function init() {
  $('openOptions').innerHTML = icons.settings;
  $('newRequest').innerHTML = `${icons.plus}<span>Solicitação</span>`;
  $('searchIcon').innerHTML = icons.search;
  $('syncNow').innerHTML = icons.refresh;
  $('syncNow').title = 'Atualizar padrões da equipe';
  $('syncNow').setAttribute('aria-label', 'Atualizar padrões da equipe');
  $('checkNow').innerHTML = icons.refresh;

  const why = $('dayPauseWhy');
  why.insertAdjacentHTML('beforeend',
    DAY_PAUSE_REASONS.map(r => `<button type="button" class="chip" data-reason="${r}">${r}</button>`).join('')
    + '<button type="button" class="chip chip-strong" data-reason="">Só pausar</button>');
  why.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => pauseDay(chip.dataset.reason)));

  const data = await chrome.storage.local.get([
    'userInfo', 'teamSnippets', 'snippetLibrary', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus'
  ]);
  catalog = data.teamSnippets || [];
  library = data.snippetLibrary || null;
  publishSnippets();
  usage = data.usageStats || {};
  syncInfo = { status: data.syncStatus, lastSync: data.lastSync };
  monitorStatus = data.monitorStatus || null;

  bindEvents();
  renderProfile(data.userInfo);
  showView('home');
  setInterval(() => { renderSync(); renderCheckedAt(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('newRequest').addEventListener('click', () => showView('request'));
  $('openModels').addEventListener('click', () => showView('models'));
  $('back').addEventListener('click', () => showView('home'));
  document.querySelectorAll('.project').forEach(btn => {
    btn.addEventListener('click', () => openBacklog(btn.dataset.backlog));
  });
  $('manageModels').addEventListener('click', () => openOptions('modelos'));
  $('search').addEventListener('input', renderSnippets);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('snippetList').querySelector('.snippet')?.click();
  });
  $('syncNow').addEventListener('click', syncNow);
  $('checkNow').addEventListener('click', checkNow);
  $('snoozeBtn').addEventListener('click', toggleSnooze);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && view !== 'home') showView('home');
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
  $('screenTitle').textContent = name === 'models' ? 'Modelos' : name === 'request' ? 'Solicitação' : 'Trabalho';
  paintSubtitle();
  if (name === 'models') {
    renderSnippets();
    renderSync();
    $('search').focus();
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
    line.textContent = 'Escolha o projeto';
    return;
  }
  if (!profileButton) {
    line.textContent = profileLabel;
    return;
  }
  line.innerHTML = '<button type="button" title="Nome, cargo e setor usados na assinatura dos modelos">Configurar meu perfil</button>';
  line.querySelector('button').addEventListener('click', () => openOptions('perfil'));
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
      ? `<strong>Nenhum resultado</strong>Nenhum modelo corresponde a “${escapeHtml(query)}”.`
      : '<strong>Nenhum modelo ainda</strong>Atualize os padrões da equipe ou crie o seu.<div class="empty-action"><button type="button" class="btn btn-secondary btn-sm" id="emptyCreate">Criar modelo</button></div>';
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
      ? 'Abre um formulário para preencher'
      : 'Insere o texto direto';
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
  chip.innerHTML = ok ? `${icons.check.replace(/width="\d+" height="\d+"/, 'width="12" height="12"')}Copiado` : 'Erro ao copiar';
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
    setFooterStatus(el, $('syncText'), 'error', status.message || 'Não foi possível atualizar os modelos');
    el.title = 'Uma nova tentativa será feita automaticamente.';
  } else if (!lastSync) {
    setFooterStatus(el, $('syncText'), 'busy', 'Baixando modelos…');
  } else {
    setFooterStatus(el, $('syncText'), 'ok', `Padrões atualizados ${relativeTime(lastSync)}`);
    el.title = `Última atualização: ${new Date(lastSync).toLocaleString('pt-BR')}`;
  }
}

async function syncNow() {
  const btn = $('syncNow');
  btn.disabled = true;
  btn.classList.add('spinning');
  setFooterStatus($('syncStatus'), $('syncText'), 'busy', 'Atualizando modelos…');
  const res = await send({ action: Message.snippetsSync });
  btn.disabled = false;
  btn.classList.remove('spinning');
  const d = await chrome.storage.local.get(['syncStatus', 'lastSync']);
  syncInfo = { status: d.syncStatus, lastSync: d.lastSync };
  if (res?.success) setFooterStatus($('syncStatus'), $('syncText'), 'ok', 'Modelos atualizados agora', 2500);
  else renderSync();
}

const STATES = {
  working: { cls: 'working', title: 'Em expediente' },
  off: { cls: 'off', title: 'Fora do expediente' },
  'day-paused': { cls: 'off', title: 'Expediente pausado' },
  disabled: { cls: '', title: 'Acompanhamento desativado' },
  'not-configured': { cls: 'setup', title: 'Conecte o Kanboard' },
  error: { cls: 'error', title: 'Não foi possível verificar' },
  'choose-sprint': { cls: 'setup', title: 'Escolha as sprints' },
  idle: { cls: '', title: 'Aguardando a primeira verificação' }
};

function renderMonitor() {
  const s = monitorStatus || { state: 'idle', alerts: [], cards: [] };
  const meta = STATES[s.state] || STATES.idle;

  $('statusCard').className = `status-line ${meta.cls}`;
  $('statusTitle').textContent = meta.title;

  const details = {
    disabled: 'Ative nas configurações para receber avisos.',
    'not-configured': 'Informe usuário e token da API para acompanhar seus cards.',
    error: s.error || 'Erro inesperado.',
    'choose-sprint': 'Marque as sprints que você acompanha nas configurações.',
    idle: 'A verificação acontece a cada minuto.'
  };
  if (['working', 'off'].includes(s.state)) {
    $('statusDetail').textContent = s.schedule?.reason || '';
  } else if (s.state === 'day-paused') {
    const pause = s.dayPause;
    const since = pause?.since ? `desde ${clockTime(pause.since)}` : '';
    $('statusDetail').textContent = pause?.reason ? `${pause.reason} · ${since}` : `Pausado ${since}`;
  } else {
    $('statusDetail').textContent = details[s.state] || '';
  }

  const why = $('dayPauseWhy');
  why.hidden = true;
  const action = $('statusAction');
  if (s.state === 'working') {
    action.hidden = false;
    action.textContent = 'Pausar expediente';
    action.onclick = () => { why.hidden = !why.hidden; };
  } else if (s.state === 'day-paused') {
    action.hidden = false;
    action.textContent = 'Retomar expediente';
    action.onclick = resumeDay;
  } else {
    action.hidden = !['disabled', 'not-configured', 'choose-sprint', 'error'].includes(s.state);
    action.textContent = s.state === 'not-configured' ? 'Conectar ao Kanboard' : s.state === 'choose-sprint' ? 'Escolher sprints' : 'Abrir configurações';
    action.onclick = () => openOptions(s.state === 'not-configured' || s.state === 'error' ? 'kanboard' : 'cronometro');
  }

  const live = ['working', 'off', 'day-paused'].includes(s.state);
  const alerts = live ? (s.alerts || []) : [];
  $('alertsBlock').hidden = alerts.length === 0;
  $('alertsList').innerHTML = alerts.map(a => `
    <li class="alert ${a.ref ? 'link' : ''}" data-ref="${escapeHtml(a.ref || '')}">
      ${icons.alert}
      <div><strong>${escapeHtml(a.title || 'Atenção')}</strong><p>${escapeHtml(a.message)}</p></div>
    </li>`).join('');
  $('alertsList').querySelectorAll('.alert.link').forEach(el => el.addEventListener('click', () => openCard(el.dataset.ref)));

  const cards = s.cards || [];
  $('cardsBlock').hidden = !(live || (s.state === 'error' && cards.length));
  const list = $('cardsList');
  list.innerHTML = cards.length
    ? cards.map(c => `
      <li class="card" data-ref="${escapeHtml(c.ref)}" title="${c.paused ? 'Abrir no Kanboard para retomar' : 'Abrir no Kanboard'}">
        <span class="card-body">
          <span class="card-head">
            <span class="card-title">#${escapeHtml(c.taskId)} ${escapeHtml(c.title)}</span>
            ${c.running || c.paused ? `<span class="tag ${c.running ? 'success' : 'warning'}">${c.running ? 'contando' : 'pausado'}</span>` : ''}
          </span>
          <span class="card-meta">${escapeHtml(c.column)}${c.subtask ? ' · ' + escapeHtml(c.subtask) : ''}</span>
        </span>
        ${c.running ? `<button type="button" class="icon-btn card-pause" title="Pausar este requisito" aria-label="Pausar requisito">${icons.pause}</button>` : ''}
        ${icons.external}
      </li>`).join('')
    : '<li class="card-empty">Nenhum card seu em andamento ou pausado.</li>';
  list.querySelectorAll('.card').forEach(el => el.addEventListener('click', () => openCard(el.dataset.ref)));
  list.querySelectorAll('.card-pause').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    pauseFromList(btn);
  }));

  renderSnooze(s);
  renderCheckedAt();
}

/** Primeiro clique no pause: abre a escolha de motivo. O motivo é opcional. */
function pauseFromList(btn) {
  const card = btn.closest('.card');
  const open = card.querySelector('.pause-why');
  if (open) { open.remove(); return; }
  const row = document.createElement('div');
  row.className = 'pause-why';
  row.innerHTML = `<span>Motivo (opcional):</span>${
    PAUSE_REASONS.map(r => `<button type="button" class="chip" data-reason="${r}">${r}</button>`).join('')
  }<button type="button" class="chip chip-strong" data-reason="">Só pausar</button>`;
  row.addEventListener('click', (e) => e.stopPropagation());
  row.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
    const reason = chip.dataset.reason;
    doPause(card, btn, reason ? `pausa: ${reason.toLowerCase()}` : '');
  }));
  card.appendChild(row);
}

async function doPause(card, btn, comment) {
  const meta = card.querySelector('.card-meta');
  const previous = meta.textContent;
  card.querySelector('.pause-why')?.remove();
  btn.disabled = true;
  meta.textContent = 'Pausando…';
  const res = await send({ action: Message.monitorPause, ref: card.dataset.ref, comment });
  if (res?.ok) return;
  btn.disabled = false;
  meta.textContent = res?.error || 'Não foi possível pausar.';
  setTimeout(() => { if (card.isConnected) meta.textContent = previous; }, 4000);
}

/** Mostra um erro no detalhe do status por alguns segundos, sem perder o estado. */
function flashStatusError(text) {
  $('statusDetail').textContent = text;
  setTimeout(renderMonitor, 4000);
}

/** Pausa o expediente inteiro: para os cards em andamento e silencia os avisos. */
async function pauseDay(reason) {
  const action = $('statusAction');
  $('dayPauseWhy').hidden = true;
  action.disabled = true;
  action.textContent = 'Pausando…';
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
    if (res.failed > 0) flashStatusError(`${res.failed} ${res.failed === 1 ? 'card não pausou' : 'cards não pausaram'}. Pause no Kanboard.`);
  } else {
    renderMonitor();
    flashStatusError(res?.error || 'Não foi possível pausar o expediente.');
  }
}

/** Retoma o expediente: os cronômetros em si são retomados no Kanboard. */
async function resumeDay() {
  const action = $('statusAction');
  action.disabled = true;
  action.textContent = 'Retomando…';
  const res = await send({ action: Message.monitorDayResume });
  action.disabled = false;
  if (res?.ok && res.status) monitorStatus = res.status;
  renderMonitor();
  if (!res?.ok) flashStatusError(res?.error || 'Não foi possível retomar.');
}

function renderSnooze(s) {
  const btn = $('snoozeBtn');
  const active = (s?.snoozedUntil || 0) > Date.now();
  btn.hidden = !['working', 'off'].includes(s?.state);
  btn.innerHTML = active ? `${icons.bell}<span>Reativar</span>` : `${icons.bellOff}<span>Silenciar</span>`;
  const label = active ? 'Reativar avisos' : 'Silenciar avisos por 1 hora';
  btn.title = active
    ? `Avisos silenciados até ${clockTime(s.snoozedUntil)}. Clique para reativar.`
    : 'Silencia os avisos por 1 hora. A pausa automática continua ativa.';
  btn.setAttribute('aria-label', label);
}

function renderCheckedAt() {
  const el = $('checkedAt');
  const s = monitorStatus;
  if ((s?.snoozedUntil || 0) > Date.now()) el.textContent = `até ${clockTime(s.snoozedUntil)}`;
  else el.textContent = s?.at ? relativeTime(s.at) : '';
}

async function toggleSnooze() {
  const active = (monitorStatus?.snoozedUntil || 0) > Date.now();
  const until = await send({ action: Message.monitorSnooze, minutes: active ? 0 : 60 });
  if (monitorStatus) monitorStatus.snoozedUntil = until || 0;
  renderSnooze(monitorStatus);
  renderCheckedAt();
}

async function checkNow() {
  const btn = $('checkNow');
  btn.disabled = true;
  btn.classList.add('spinning');
  $('checkedAt').textContent = 'Verificando…';
  let status = null;
  try {
    status = await Promise.race([
      send({ action: Message.monitorCheck }),
      new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 60000)),
    ]);
  } finally {
    btn.disabled = false;
    btn.classList.remove('spinning');
  }
  if (status?.timedOut) {
    monitorStatus = {
      ...(monitorStatus || { alerts: [], cards: [] }),
      state: 'error',
      error: 'A verificação demorou demais. Os cards atualizam sozinhos quando o Kanboard responder.',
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
