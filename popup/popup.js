import "../shared/messages.js";

const { icons, escapeHtml, relativeTime, clockTime, send } = UI;
const Message = globalThis.SKTMessage;
const KANBOARD_URL = 'https://kanboard.sci.com.br';
const DEFAULT_BACKLOG = '43';
const $ = (id) => document.getElementById(id);

let snippets = [];
let usage = {};
let monitorStatus = null;
let syncInfo = { status: null, lastSync: null };
let footerMessageTimer = null;
let view = 'home';
let profileButton = false;
let profileLabel = '';

document.addEventListener('DOMContentLoaded', init);

async function init() {
  $('openOptions').innerHTML = icons.settings;
  $('newRequest').innerHTML = `${icons.plus}<span>Solicitação</span>`;
  $('searchIcon').innerHTML = icons.search;
  $('syncNow').innerHTML = `${icons.refresh}<span>Atualizar</span>`;
  $('checkNow').innerHTML = icons.refresh;

  const data = await chrome.storage.local.get([
    'userInfo', 'teamSnippets', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus'
  ]);
  snippets = data.teamSnippets || [];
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
    if (changes.teamSnippets) { snippets = changes.teamSnippets.newValue || []; renderSnippets(); }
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
    line.textContent = 'Clique para copiar o atalho';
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
  const query = $('search').value.trim().toLowerCase();

  const filtered = snippets
    .filter(s => !query || (s.name || '').toLowerCase().includes(query) || (s.trigger || '').toLowerCase().includes(query))
    .sort((a, b) => (usage[b.trigger] || 0) - (usage[a.trigger] || 0));

  list.innerHTML = '';
  if (!filtered.length) {
    list.hidden = true;
    empty.hidden = false;
    empty.innerHTML = snippets.length
      ? `<strong>Nenhum resultado</strong>Nenhum modelo corresponde a “${escapeHtml(query)}”.`
      : '<strong>Nenhum modelo carregado</strong>Clique em Atualizar para baixar os modelos.';
    return;
  }

  empty.hidden = true;
  list.hidden = false;
  filtered.forEach(item => {
    const guided = item.interactive === true;
    const li = document.createElement('li');
    li.className = 'snippet';
    li.tabIndex = 0;
    li.title = guided
      ? `${item.name} · abre um formulário para preencher. Clique para copiar o atalho.`
      : `${item.name} · insere o texto direto. Clique para copiar o atalho.`;
    li.innerHTML = `
      <span class="snippet-icon ${guided ? '' : 'plain'}">${guided ? icons.form : icons.text}</span>
      <span class="snippet-name">${escapeHtml(item.name || item.trigger)}</span>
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
    setFooterStatus(el, $('syncText'), 'ok', `${snippets.length} modelos · atualizados ${relativeTime(lastSync)}`);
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
  disabled: { cls: '', title: 'Acompanhamento desativado' },
  'not-configured': { cls: 'setup', title: 'Conecte o Kanboard' },
  error: { cls: 'error', title: 'Não foi possível verificar' },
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
    idle: 'A verificação acontece a cada minuto.'
  };
  $('statusDetail').textContent = ['working', 'off'].includes(s.state)
    ? (s.schedule?.reason || '')
    : details[s.state] || '';

  const action = $('statusAction');
  action.hidden = !['disabled', 'not-configured', 'error'].includes(s.state);
  action.textContent = s.state === 'not-configured' ? 'Conectar ao Kanboard' : 'Abrir configurações';
  action.onclick = () => openOptions(s.state === 'disabled' ? 'cronometro' : 'kanboard');

  const active = ['working', 'off'].includes(s.state);
  const alerts = active ? (s.alerts || []) : [];
  $('alertsBlock').hidden = alerts.length === 0;
  $('alertsList').innerHTML = alerts.map(a => `
    <li class="alert ${a.ref ? 'link' : ''}" data-ref="${escapeHtml(a.ref || '')}">
      ${icons.alert}
      <div><strong>${escapeHtml(a.title || 'Atenção')}</strong><p>${escapeHtml(a.message)}</p></div>
    </li>`).join('');
  $('alertsList').querySelectorAll('.alert.link').forEach(el => el.addEventListener('click', () => openCard(el.dataset.ref)));

  const cards = s.cards || [];
  $('cardsBlock').hidden = !active;
  const list = $('cardsList');
  list.innerHTML = cards.length
    ? cards.map(c => `
      <li class="card ${c.running ? 'running' : ''}" data-ref="${escapeHtml(c.ref)}" title="Abrir no Kanboard">
        <span class="card-state">${c.running ? icons.play : icons.pause}</span>
        <span class="card-body">
          <span class="card-title">#${escapeHtml(c.taskId)} ${escapeHtml(c.title)}</span>
          <span class="card-meta">${escapeHtml(c.column)} · ${c.running ? `contando tempo${c.subtask ? ' em ' + escapeHtml(c.subtask) : ''}` : 'parado'}</span>
        </span>
        ${icons.external}
      </li>`).join('')
    : '<li class="card-empty">Nenhum card seu em andamento.</li>';
  list.querySelectorAll('.card').forEach(el => el.addEventListener('click', () => openCard(el.dataset.ref)));

  renderSnooze(s);
  renderCheckedAt();
}

function renderSnooze(s) {
  const btn = $('snoozeBtn');
  const active = (s?.snoozedUntil || 0) > Date.now();
  btn.hidden = !['working', 'off'].includes(s?.state);
  btn.innerHTML = active ? `${icons.bell}<span>Reativar</span>` : `${icons.bellOff}<span>Silenciar</span>`;
  const label = active ? 'Reativar avisos' : 'Silenciar avisos por 1 hora';
  btn.title = active
    ? `Avisos silenciados até ${clockTime(s.snoozedUntil)}. Clique para reativar.`
    : 'Silencia os avisos por 1 hora. A pausa automática fora do expediente continua ativa.';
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
      error: 'A verificação demorou demais. Se o Kanboard responder, os cards atualizam sozinhos.',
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
