import "../shared/messages.js";
import { DEFAULTS, SETTINGS_KEY, normalizeSettings } from '../shared/settings.js';

const Message = globalThis.SKTMessage;

const { Dialog, Toast, escapeHtml, relativeTime, send } = UI;
const $ = (id) => document.getElementById(id);
const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const REQUEST_KEY = 'kanboardRequestDefaults';

let saved = null;   // estado salvo, para detectar alterações
let settings = null;
let savedToken = '';

const FIELDS = ['userName', 'userRole', 'userSector', 'kbUser', 'kbToken', 'monitorEnabled',
  's1', 'e1', 's2', 'e2', 'autoPause', 'renotify', 'sprintIds', 'myName', 'reqCliente', 'reqNome', 'reqEmail'];

init();

async function init() {
  $('version').textContent = `Versão ${chrome.runtime.getManifest().version}`;
  buildDays();
  await load();
  bindEvents();
  setupNav();
  renderSync();
  renderReport();
}

function buildDays() {
  $('days').innerHTML = DAY_ORDER.map(d => `
    <label class="day"><input type="checkbox" data-day="${d}"><span>${DAY_NAMES[d]}</span></label>`).join('');
}

async function load() {
  const local = await chrome.storage.local.get(['userInfo', 'kbCreds', REQUEST_KEY]);
  const sync = await chrome.storage.sync.get(SETTINGS_KEY);
  settings = normalizeSettings(sync[SETTINGS_KEY]);

  const user = local.userInfo || {};
  const creds = local.kbCreds || {};
  const req = local[REQUEST_KEY] || {};
  savedToken = creds.token || '';

  $('userName').value = user.name || '';
  $('userRole').value = user.role || '';
  $('userSector').value = user.sector || '';
  $('kbUser').value = creds.user || '';
  $('kbToken').value = '';
  $('kbToken').placeholder = savedToken ? 'Token salvo (deixe em branco para manter)' : 'Cole o token aqui';

  $('monitorEnabled').checked = settings.enabled;
  [$('s1').value, $('e1').value] = [settings.workIntervals[0].start, settings.workIntervals[0].end];
  [$('s2').value, $('e2').value] = [settings.workIntervals[1].start, settings.workIntervals[1].end];
  document.querySelectorAll('[data-day]').forEach(el => { el.checked = settings.days.includes(Number(el.dataset.day)); });
  $('autoPause').checked = settings.autoPause;
  setRenotify(settings.renotifyEveryMinutes);
  $('sprintIds').value = settings.sprintIds;
  $('myName').value = settings.myName;

  $('reqCliente').value = req.clienteId || '';
  $('reqNome').value = req.nomeSolicitante || '';
  $('reqEmail').value = req.emailParaRetorno || '';

  saved = snapshot();
  updateDependentState();
  updateSignature();
  updateSavebar();
  if (savedToken) setConnection('ok', 'Token salvo');
  else setConnection('', 'Nenhuma conta conectada');
}

function setRenotify(minutes) {
  const select = $('renotify');
  if (![...select.options].some(o => Number(o.value) === minutes)) {
    select.add(new Option(`${minutes} minutos`, String(minutes)));
  }
  select.value = String(minutes);
}

function snapshot() {
  const values = {};
  FIELDS.forEach(id => {
    const el = $(id);
    values[id] = el.type === 'checkbox' ? el.checked : el.value;
  });
  values.days = [...document.querySelectorAll('[data-day]:checked')].map(el => el.dataset.day).join(',');
  return JSON.stringify(values);
}

const isDirty = () => saved !== snapshot();

function updateSavebar() {
  $('savebar').hidden = !isDirty();
}

function updateDependentState() {
  $('monitorOptions').classList.toggle('disabled-block', !$('monitorEnabled').checked);
}

function updateSignature() {
  const text = SCIUtils.parseTemplate('Atenciosamente,\n{{assinatura}}', {
    name: $('userName').value, role: $('userRole').value, sector: $('userSector').value
  });
  $('signaturePreview').textContent = text;
}

function bindEvents() {
  document.querySelector('.content').addEventListener('input', onChange);
  document.querySelector('.content').addEventListener('change', onChange);
  $('save').addEventListener('click', save);
  $('discard').addEventListener('click', async () => {
    await load();
    Toast.fire({ icon: 'info', title: 'Alterações descartadas' });
  });
  $('testKb').addEventListener('click', testConnection);
  $('syncNow').addEventListener('click', syncNow);
  $('resetUsage').addEventListener('click', resetUsage);
  $('checkNow').addEventListener('click', checkNow);
  $('testNotify').addEventListener('click', testNotify);
  $('clearCache').addEventListener('click', clearCache);

  window.addEventListener('beforeunload', (e) => {
    if (isDirty()) e.preventDefault();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (isDirty()) save();
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.syncStatus || changes.lastSync)) renderSync();
    if (area === 'local' && changes.monitorReport) renderReport();
  });
}

function onChange(e) {
  if (['userName', 'userRole', 'userSector'].includes(e.target.id)) updateSignature();
  if (e.target.id === 'monitorEnabled') updateDependentState();
  if (['kbUser', 'kbToken'].includes(e.target.id)) setConnection('', 'Teste a conexão após alterar os dados');
  updateSavebar();
}

function setupNav() {
  const links = [...document.querySelectorAll('.nav a')];
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${entry.target.id}`));
    });
  }, { rootMargin: '-20% 0px -70% 0px' });
  document.querySelectorAll('.card').forEach(s => observer.observe(s));
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

// ── Validação e gravação ─────────────────────────────────────────────────
function validate() {
  const problems = [];
  const times = ['s1', 'e1', 's2', 'e2'].map(id => $(id).value);
  if (times.some(t => !/^\d{2}:\d{2}$/.test(t))) problems.push('Preencha todos os horários do expediente.');
  else if (!(times[0] < times[1] && times[1] <= times[2] && times[2] < times[3]))
    problems.push('Os horários do expediente devem estar em ordem: início e fim da manhã, depois início e fim da tarde.');
  if (!document.querySelector('[data-day]:checked')) problems.push('Selecione pelo menos um dia de trabalho.');
  const cliente = $('reqCliente').value.trim();
  if (cliente && !/^\d{1,6}$/.test(cliente)) problems.push('O Cliente ID deve ter apenas números (até 6 dígitos).');
  const email = $('reqEmail').value.trim();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) problems.push('Informe um e-mail para retorno válido.');
  if ($('kbToken').value.trim() && !$('kbUser').value.trim()) problems.push('Informe o usuário do Kanboard junto com o token.');
  return problems;
}

async function save() {
  const problems = validate();
  if (problems.length) {
    await Dialog.fire({
      icon: 'warning',
      title: 'Revise as configurações',
      html: `<ul style="text-align:left;margin:0;padding-left:18px">${problems.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`,
      confirmButtonText: 'Entendi'
    });
    return;
  }

  const days = [...document.querySelectorAll('[data-day]:checked')].map(el => Number(el.dataset.day));
  const nextSettings = {
    ...settings,
    enabled: $('monitorEnabled').checked,
    workIntervals: [
      { start: $('s1').value, end: $('e1').value },
      { start: $('s2').value, end: $('e2').value }
    ],
    days,
    autoPause: $('autoPause').checked,
    renotifyEveryMinutes: Number($('renotify').value) || DEFAULTS.renotifyEveryMinutes,
    sprintIds: $('sprintIds').value.trim(),
    myName: $('myName').value.trim()
  };

  const user = $('kbUser').value.trim();
  const token = $('kbToken').value.trim() || savedToken;
  const req = {};
  if ($('reqCliente').value.trim()) req.clienteId = $('reqCliente').value.trim();
  if ($('reqNome').value.trim()) req.nomeSolicitante = $('reqNome').value.trim();
  if ($('reqEmail').value.trim()) req.emailParaRetorno = $('reqEmail').value.trim();

  const local = {
    userInfo: { name: $('userName').value.trim(), role: $('userRole').value.trim(), sector: $('userSector').value },
    [REQUEST_KEY]: req
  };
  const credsChanged = user !== (await chrome.storage.local.get('kbCreds')).kbCreds?.user || $('kbToken').value.trim();
  if (user && token) local.kbCreds = { user, token };

  await chrome.storage.local.set(local);
  if (!user) await chrome.storage.local.remove('kbCreds');
  if (JSON.stringify(nextSettings) !== JSON.stringify(settings)) {
    await chrome.storage.sync.set({ [SETTINGS_KEY]: nextSettings });
  }

  await load();
  Toast.fire({ icon: 'success', title: 'Configurações salvas' });
  if (credsChanged && user && token) testConnection();
}

// ── Conta do Kanboard ────────────────────────────────────────────────────
function setConnection(kind, text) {
  const el = $('kbStatus');
  el.className = `connection ${kind}`;
  el.textContent = text;
}

async function testConnection() {
  const user = $('kbUser').value.trim();
  const token = $('kbToken').value.trim() || savedToken;
  if (!user || !token) {
    setConnection('error', 'Informe o usuário e o token da API.');
    return;
  }
  const btn = $('testKb');
  btn.disabled = true;
  setConnection('', 'Testando conexão…');
  const r = await send({ action: Message.monitorTest, creds: { user, token } });
  btn.disabled = false;
  if (r?.ok) {
    setConnection('ok', `Conectado como ${r.name} (${r.username})`);
    Toast.fire({ icon: 'success', title: `Conectado como ${r.name}` });
  } else {
    setConnection('error', r?.error || 'Não foi possível testar a conexão.');
  }
}

// ── Modelos ──────────────────────────────────────────────────────────────
async function renderSync() {
  const { syncStatus, lastSync, teamSnippets = [] } =
    await chrome.storage.local.get(['syncStatus', 'lastSync', 'teamSnippets']);
  const el = $('syncInfo');
  if (syncStatus && syncStatus.success === false) {
    el.className = 'connection error';
    el.textContent = `Última tentativa falhou: ${syncStatus.message}`;
  } else if (lastSync) {
    el.className = 'connection ok';
    el.textContent = `${teamSnippets.length} modelos disponíveis · atualizados ${relativeTime(lastSync)}`;
  } else {
    el.className = 'connection';
    el.textContent = 'Os modelos ainda não foram baixados.';
  }
}

async function syncNow() {
  const btn = $('syncNow');
  btn.disabled = true;
  btn.textContent = 'Atualizando…';
  const r = await send({ action: Message.snippetsSync });
  btn.disabled = false;
  btn.textContent = 'Atualizar agora';
  renderSync();
  Toast.fire(r?.success
    ? { icon: 'success', title: `${r.count} modelos atualizados` }
    : { icon: 'error', title: r?.error || 'Não foi possível atualizar os modelos' });
}

async function resetUsage() {
  const r = await Dialog.fire({
    icon: 'question',
    title: 'Zerar estatísticas de uso?',
    text: 'A lista de atalhos mais usados será reiniciada.',
    showCancelButton: true,
    confirmButtonText: 'Zerar',
    cancelButtonText: 'Cancelar'
  });
  if (!r.isConfirmed) return;
  await chrome.storage.local.remove('usageStats');
  Toast.fire({ icon: 'success', title: 'Estatísticas zeradas' });
}

// ── Diagnóstico ──────────────────────────────────────────────────────────
async function renderReport() {
  const report = await send({ action: Message.monitorReport });
  $('report').textContent = report ? JSON.stringify(report, null, 2) : 'Nenhuma verificação registrada.';
}

async function checkNow() {
  const btn = $('checkNow');
  btn.disabled = true;
  btn.textContent = 'Verificando…';
  const status = await send({ action: Message.monitorCheck });
  btn.disabled = false;
  btn.textContent = 'Verificar cronômetro agora';
  renderReport();
  if (!status) return;
  const messages = {
    working: ['success', 'Verificação concluída', status.alerts?.length
      ? `${status.alerts.length} ${status.alerts.length === 1 ? 'aviso' : 'avisos'} encontrado(s). Veja os detalhes no menu da extensão.`
      : 'Está tudo certo com os seus cards.'],
    off: ['success', 'Verificação concluída', 'Você está fora do expediente.'],
    disabled: ['info', 'Acompanhamento desativado', 'Ative a opção Cronômetro e salve para começar.'],
    'not-configured': ['info', 'Conta do Kanboard não conectada', 'Informe seu usuário e token da API e salve.'],
    error: ['error', 'Não foi possível verificar', status.error || 'Erro inesperado.']
  };
  const [icon, title, text] = messages[status.state] || messages.error;
  Dialog.fire({ icon, title, text, confirmButtonText: 'OK' });
}

function testNotify() {
  send({ action: Message.monitorTestNotify });
  Toast.fire({
    icon: 'info',
    title: 'Notificação enviada',
    text: 'Se ela não apareceu, verifique se as notificações do navegador estão permitidas no sistema.',
    timer: 5000
  });
}

async function clearCache() {
  const r = await Dialog.fire({
    icon: 'question',
    title: 'Limpar dados temporários?',
    text: 'Os dados em cache do Kanboard serão apagados e consultados novamente. Suas configurações não são afetadas.',
    showCancelButton: true,
    confirmButtonText: 'Limpar',
    cancelButtonText: 'Cancelar'
  });
  if (!r.isConfirmed) return;
  await send({ action: Message.monitorReset });
  Toast.fire({ icon: 'success', title: 'Dados temporários apagados' });
}
