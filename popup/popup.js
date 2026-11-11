import "../shared/messages.js";

const { icons, escapeHtml, relativeTime, clockTime, send } = UI;
const Message = globalThis.SKTMessage;
const KANBOARD_URL = 'https://kanboard.sci.com.br';
const $ = (id) => document.getElementById(id);

let snippets = [];
let usage = {};
let monitorStatus = null;
let syncInfo = { status: null, lastSync: null };
let footerMessageTimer = null;

document.addEventListener('DOMContentLoaded', init);

async function init() {
  $('openOptions').innerHTML = icons.settings;
  $('newRequest').innerHTML = `${icons.plus}<span>Nova Solicitação SCI</span>`;
  $('searchIcon').innerHTML = icons.search;
  $('syncNow').innerHTML = `${icons.refresh}<span>Atualizar</span>`;
  $('checkNow').innerHTML = `${icons.refresh}<span>Verificar</span>`;

  const data = await chrome.storage.local.get([
    'userInfo', 'teamSnippets', 'usageStats', 'syncStatus', 'lastSync', 'monitorStatus', 'popupTab'
  ]);
  renderProfile(data.userInfo);
  snippets = data.teamSnippets || [];
  usage = data.usageStats || {};
  syncInfo = { status: data.syncStatus, lastSync: data.lastSync };
  monitorStatus = data.monitorStatus || null;

  bindEvents();
  selectTab(data.popupTab === 'monitor' ? 'monitor' : 'snippets');
  if (data.popupTab !== 'monitor') $('search').focus();
  setInterval(() => { renderSync(); renderCheckedAt(); }, 30000);
}

function bindEvents() {
  $('openOptions').addEventListener('click', () => openOptions());
  $('newRequest').addEventListener('click', openNewRequest);
  $('search').addEventListener('input', renderSnippets);
  $('search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('snippetList').querySelector('.snippet')?.click();
  });
  $('syncNow').addEventListener('click', syncNow);
  $('checkNow').addEventListener('click', checkNow);
  $('snoozeBtn').addEventListener('click', toggleSnooze);
  $('tab-snippets').addEventListener('click', () => selectTab('snippets'));
  $('tab-monitor').addEventListener('click', () => selectTab('monitor'));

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

function selectTab(name) {
  ['snippets', 'monitor'].forEach(t => {
    $(`tab-${t}`).setAttribute('aria-selected', String(t === name));
    $(`panel-${t}`).hidden = t !== name;
  });
  chrome.storage.local.set({ popupTab: name });
  if (name === 'snippets') { renderSnippets(); renderSync(); }
  else renderMonitor();
  renderMonitorDot();
}

/**
 * Mostra só os itens que cabem no painel, sem barra de rolagem.
 * Os excedentes ficam ocultos e são resumidos na linha "more".
 */
function fitList(body, list, more, describe) {
  const items = [...list.children];
  items.forEach(li => { li.hidden = false; });
  more.hidden = true;
  if (body.scrollHeight <= body.clientHeight) return;

  more.hidden = false;
  let visible = items.length;
  while (visible > 1 && body.scrollHeight > body.clientHeight) {
    items[--visible].hidden = true;
    more.textContent = describe(items.length - visible);
  }
}

// ── Perfil ───────────────────────────────────────────────────────────────
function renderProfile(info) {
  const line = $('profileLine');
  const name = info?.name?.trim();
  if (name) {
    line.textContent = [name, info.role, info.sector].filter(Boolean).join(' · ');
    return;
  }
  line.innerHTML = '<button type="button" title="Nome, cargo e setor usados na assinatura dos modelos">Configurar meu perfil</button>';
  line.querySelector('button').addEventListener('click', () => openOptions('perfil'));
}

// ── Nova Solicitação ─────────────────────────────────────────────────────
async function openNewRequest() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith(KANBOARD_URL)) {
    try {
      await chrome.tabs.sendMessage(tab.id, { action: Message.requestOpen });
      window.close();
      return;
    } catch (e) { /* página ainda sem o script: abre uma nova */ }
  }
  chrome.tabs.create({ url: `${KANBOARD_URL}/dashboard#skt-nova-solicitacao` });
  window.close();
}

// ── Modelos ──────────────────────────────────────────────────────────────
function renderSnippets() {
  const list = $('snippetList');
  const empty = $('snippetEmpty');
  const more = $('snippetMore');
  const query = $('search').value.trim().toLowerCase();

  const filtered = snippets
    .filter(s => !query || (s.name || '').toLowerCase().includes(query) || (s.trigger || '').toLowerCase().includes(query))
    .sort((a, b) => (usage[b.trigger] || 0) - (usage[a.trigger] || 0));

  list.innerHTML = '';
  more.hidden = true;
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

  fitList($('snippetsBody'), list, more,
    (n) => `Mais ${n} ${n === 1 ? 'modelo' : 'modelos'}. Use a busca para encontrar.`);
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

// ── Cronômetro ───────────────────────────────────────────────────────────
const STATES = {
  working: { cls: 'working', icon: 'clock', title: 'Em expediente', dot: '' },
  off: { cls: 'off', icon: 'moon', title: 'Fora do expediente', dot: 'muted' },
  disabled: { cls: '', icon: 'off', title: 'Acompanhamento desativado', dot: 'muted' },
  'not-configured': { cls: 'setup', icon: 'key', title: 'Conecte sua conta do Kanboard', dot: 'warning' },
  error: { cls: 'error', icon: 'alert', title: 'Não foi possível verificar', dot: 'danger' },
  idle: { cls: '', icon: 'clock', title: 'Aguardando a primeira verificação', dot: 'muted' }
};

function renderMonitorDot() {
  const s = monitorStatus || { state: 'idle' };
  const meta = STATES[s.state] || STATES.idle;
  const dot = $('monitorDot');
  dot.hidden = s.state === 'idle';
  dot.className = `tab-dot ${s.alerts?.length ? 'warning' : meta.dot}`;
}

function renderMonitor() {
  renderMonitorDot();
  if ($('panel-monitor').hidden) return;

  const s = monitorStatus || { state: 'idle', alerts: [], cards: [] };
  const meta = STATES[s.state] || STATES.idle;

  $('statusCard').className = `status-card ${meta.cls}`;
  $('statusIcon').innerHTML = icons[meta.icon].replace(/width="\d+" height="\d+"/, 'width="20" height="20"');
  $('statusTitle').textContent = meta.title;

  const details = {
    disabled: 'Ative nas Configurações para receber avisos.',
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
  const shown = alerts.slice(0, 1);
  $('alertsList').innerHTML = shown.map(a => `
    <li class="alert ${a.ref ? 'link' : ''}" data-ref="${escapeHtml(a.ref || '')}">
      ${icons.alert}
      <div><strong>${escapeHtml(a.title || 'Atenção')}${alerts.length > 1 ? ` (+${alerts.length - 1})` : ''}</strong><p>${escapeHtml(a.message)}</p></div>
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
          <span class="card-meta">${escapeHtml(c.column)} · ${c.running ? `rodando${c.subtask ? ' em ' + escapeHtml(c.subtask) : ''}` : 'parado'}</span>
        </span>
        ${icons.external}
      </li>`).join('')
    : '<li class="card-empty">Nenhum card seu em andamento ou pausado.</li>';
  list.querySelectorAll('.card').forEach(el => el.addEventListener('click', () => openCard(el.dataset.ref)));
  if (active && cards.length) {
    fitList($('monitorBody'), list, $('cardsMore'),
      (n) => `Mais ${n} ${n === 1 ? 'card' : 'cards'} no Kanboard.`);
  } else {
    $('cardsMore').hidden = true;
  }

  renderSnooze(s);
  renderCheckedAt();
}

function renderSnooze(s) {
  const btn = $('snoozeBtn');
  const active = (s?.snoozedUntil || 0) > Date.now();
  btn.hidden = !['working', 'off'].includes(s?.state);
  btn.innerHTML = active ? `${icons.bell}<span>Reativar</span>` : `${icons.bellOff}<span>Silenciar 1 h</span>`;
  btn.title = active
    ? `Avisos silenciados até ${clockTime(s.snoozedUntil)}. Clique para reativar.`
    : 'Silencia os avisos por 1 hora. A pausa automática fora do expediente continua ativa.';
}

function renderCheckedAt() {
  const el = $('checkedAt');
  const s = monitorStatus;
  if ((s?.snoozedUntil || 0) > Date.now()) {
    el.className = 'status';
    el.innerHTML = `<span>Avisos silenciados até ${clockTime(s.snoozedUntil)}</span>`;
  } else {
    el.className = 'status';
    el.innerHTML = s?.at ? `<span>Verificado ${relativeTime(s.at)}</span>` : '';
  }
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
  $('checkedAt').innerHTML = '<span>Verificando…</span>';
  const status = await send({ action: Message.monitorCheck });
  btn.disabled = false;
  btn.classList.remove('spinning');
  if (status) monitorStatus = status;
  renderMonitor();
}

function openCard(ref) {
  const [sprint, task] = String(ref).split('/');
  chrome.tabs.create({ url: task ? `${KANBOARD_URL}/sprint/${sprint}/solicitacao/${task}` : `${KANBOARD_URL}/dashboard` });
  window.close();
}
