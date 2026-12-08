import "../shared/messages.js";
import { DEFAULTS, SETTINGS_KEY, normalizeSettings } from '../shared/settings.js';
import { initLibrary } from './library.js';

const Message = globalThis.SKTMessage;

const { Dialog, Toast, escapeHtml, send } = UI;
const $ = (id) => document.getElementById(id);
const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const REQUEST_KEY = 'kanboardRequestDefaults';

let saved = null;   // estado salvo, para detectar alterações
let settings = null;
let libraryApi = { isDirty: () => false, isEditing: () => false, save() {}, refreshPreview() {} };

const INTRANET_KEY = 'intranet';
const PAINEL_KEY = 'painelErros';
const VALIDADAS_KEY = 'contasValidadas';
let validadas = {};
let contaSalva = { kanboard: '', intranet: '', painel: '' };
const CONTAS = {
  kanboard: { user: 'kbUser', secret: () => secrets.kbToken, avancado: 'kbAvancado', nome: 'do Kanboard', itens: 'Usuário e token' },
  intranet: { user: 'intranetUser', secret: () => secrets.intranetPass, avancado: 'intranetAvancado', nome: 'da Intranet', itens: 'Usuário e senha' },
  painel: { user: 'painelUser', secret: () => secrets.painelPass, avancado: 'painelAvancado', nome: 'do painel', itens: 'Usuário e senha' }
};
let nuvemConectada = false;

const FIELDS = ['userName', 'userRole', 'userSector', 'kbUser', 'monitorEnabled',
  's1', 'e1', 's2', 'e2', 'alertsEnabled', 'autoPause', 'autoStartOnTimer', 'renotify', 'sprintIds', 'myName', 'reqCliente', 'reqNome', 'reqEmail',
  'intranetKeepAlive', 'intranetUser', 'painelAuto', 'painelAvisos', 'painelUser'];

const secrets = {};

/**
 * Campo de segredo com valor salvo: mostra um chip "••••••" com Alterar/Remover
 * em vez de um input vazio — deixa claro que já existe algo salvo.
 */
function makeSecretField(inputId, defaultPlaceholder) {
  const input = $(inputId);
  const chip = document.createElement('div');
  chip.className = 'secret-chip';
  chip.hidden = true;
  chip.innerHTML = `
    <span class="secret-dots" aria-hidden="true">••••••••••</span>
    <button type="button" class="secret-action" data-act="edit">Alterar</button>
    <button type="button" class="secret-action danger" data-act="remove">Remover</button>`;
  const note = document.createElement('div');
  note.className = 'secret-note';
  note.hidden = true;
  note.innerHTML = `
    <span>Removendo o valor salvo…</span>
    <button type="button" class="secret-action" data-act="undo">Desfazer</button>`;
  const keep = document.createElement('button');
  keep.type = 'button';
  keep.className = 'secret-keep';
  keep.textContent = 'Manter o valor atual';
  keep.hidden = true;
  input.after(chip);
  chip.after(note);
  note.after(keep);

  let saved = '';
  let editing = false;
  let removal = false;
  let locked = false;

  function render() {
    const hasSaved = !!saved && !removal;
    chip.hidden = !hasSaved || editing;
    note.hidden = !removal;
    keep.hidden = !(hasSaved && editing);
    input.hidden = hasSaved && !editing;
    input.placeholder = hasSaved ? 'Digite o novo valor' : defaultPlaceholder;
    chip.classList.toggle('travado', locked);
    chip.querySelectorAll('.secret-action').forEach(b => { b.style.display = locked ? 'none' : ''; });
  }

  function changed() { render(); updateSavebar(); }

  chip.querySelector('[data-act="edit"]').addEventListener('click', () => {
    editing = true;
    input.value = '';
    changed();
    input.focus();
  });
  chip.querySelector('[data-act="remove"]').addEventListener('click', async () => {
    const ok = await Dialog.fire({
      title: 'Remover o valor salvo?', text: 'Ele sai desta extensão. Para voltar a usar, é preciso informar de novo.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Remover', cancelButtonText: 'Cancelar',
    });
    if (!ok.isConfirmed) return;
    removal = true;
    editing = false;
    input.value = '';
    changed();
  });
  note.querySelector('[data-act="undo"]').addEventListener('click', () => {
    removal = false;
    changed();
  });
  keep.addEventListener('click', () => {
    editing = false;
    input.value = '';
    changed();
  });

  return {
    setSaved(value) {
      saved = value || '';
      editing = false;
      removal = false;
      input.value = '';
      render();
    },
    hasSaved: () => !!saved && !removal,
    /** Conta conectada: o valor salvo aparece, sem Alterar nem Remover. */
    setLocked(value) {
      locked = !!value;
      if (locked) { editing = false; removal = false; input.value = ''; }
      render();
    },
    clear() { saved = ''; editing = false; removal = false; locked = false; input.value = ''; render(); },
    resolve() {
      if (removal) return { value: '', removed: true };
      return { value: input.value.trim() || saved, removed: false };
    },
    snapshot: () => JSON.stringify({ e: editing, r: removal, v: input.value.trim() })
  };
}

init();

async function init() {
  $('version').textContent = `Configurações · versão ${chrome.runtime.getManifest().version}`;
  setSaveState('ok', 'Tudo salvo');
  buildDays();
  secrets.kbToken = makeSecretField('kbToken', 'Cole o token aqui');
  secrets.intranetPass = makeSecretField('intranetPass', 'Digite a senha da Intranet');
  secrets.painelPass = makeSecretField('painelPass', 'Digite a senha do painel');
  await load();
  try {
    const cached = (await chrome.storage.local.get(SPRINT_CACHE_KEY))[SPRINT_CACHE_KEY];
    if (Array.isArray(cached)) sprintCatalog = cached;
  } catch (e) { /* sem cache: chips mostram só o id até a próxima busca */ }
  libraryApi = await initLibrary({ $, Dialog, Toast, relativeTime: UI.relativeTime, send, Message });
  bindEvents();
  setupNav();
  renderPermissions();
  renderCloud();
  renderSprintChips();
  renderChecklist();
}

// ── Serviço da equipe (pausa com o navegador fechado) ────────────────────

// ── Serviço da equipe ────────────────────────────────────────────────────
// A conta do Kanboard é o login: com ela salva, as configurações ficam na conta e
// voltam em qualquer navegador.

let appliedAt = null;

function cloudText(s) {
  if (s.lastError) return { kind: 'error', text: s.lastError };
  if (s.connected) return { kind: 'ok', text: 'Configurações salvas na sua conta' };
  return { kind: '', text: '' };
}

async function renderCloud() {
  const s = await send({ action: Message.cloudStatus });
  const available = !!s?.available;
  $('kbLead').textContent = available
    ? 'Entre com sua conta. Suas configurações ficam salvas nela e voltam em qualquer navegador.'
    : 'Acompanha seus cards, busca suas sprints e deixa a descrição das solicitações formatada no card.';
  nuvemConectada = available && !!s.connected;
  $('cloudAdvanced').hidden = !nuvemConectada;
  renderContas();
  const el = $('cloudStatus');
  const { kind, text } = available ? cloudText(s) : { kind: '', text: '' };
  el.className = `cloud-status ${kind}`;
  el.textContent = text;
  el.hidden = !text;

  // Configurações recuperadas da conta (outro navegador ou primeiro acesso aqui).
  if (appliedAt !== null && s?.prefsAppliedAt > appliedAt && !isDirty()) {
    await load();
    Toast.fire({ icon: 'success', title: 'Configurações recuperadas da sua conta' });
  }
  appliedAt = s?.prefsAppliedAt ?? 0;
}

async function cloudDelete() {
  const answer = await Dialog.fire({
    title: 'Apagar seus dados do serviço?',
    text: 'Configurações e modelos pessoais saem da sua conta, e este navegador é desconectado.',
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Apagar',
    cancelButtonText: 'Cancelar',
  });
  if (!answer.isConfirmed) return;
  const r = await send({ action: Message.cloudDelete });
  if (!r?.ok) {
    Toast.fire({ icon: 'error', title: r?.error || 'Não foi possível apagar.' });
    return;
  }
  await load();
  Toast.fire({ icon: 'success', title: 'Dados apagados do serviço' });
}

// ── Acesso aos sites ─────────────────────────────────────────────────────
// No Chrome é concedido na instalação. No Firefox a pessoa pode negar ou
// revogar em about:addons, então a página mostra o pedido quando falta.
async function renderPermissions() {
  const missing = await SKTPlatform.missingOrigins();
  $('permCard').hidden = missing.length === 0;
}

function grantAccess() {
  // Sem await antes do pedido: o navegador só aceita dentro do clique.
  SKTPlatform.requestOrigins().then((granted) => {
    renderPermissions();
    if (granted) Toast.fire({ icon: 'success', title: 'Acesso aos sites permitido' });
  }).catch(() => Toast.fire({ icon: 'error', title: 'O navegador não liberou o acesso aos sites.' }));
}

// ── Primeiros passos (onboarding) ────────────────────────────────────────
// Some quando tudo está pronto; reaparece se algo essencial for removido.
/** Seções opcionais: verde quando configuradas, cinza quando não. */
const OPCIONAIS = [
  // sem perfil, a solicitação sai sem assinatura; sem os dados, o formulário abre para preencher
  { anchor: 'perfil', done: () => $('userName').value.trim().length > 0 },
  { anchor: 'solicitacao', done: () => !!($('reqCliente').value.trim() && $('reqNome').value.trim() && $('reqEmail').value.trim()) },
  { anchor: 'modelos', done: () => true } // os modelos da equipe já funcionam sem configurar nada
];

const SETUP_STEPS = [
  { anchor: 'kanboard', title: 'Conta do Kanboard',
    desc: 'Usuário e token da API. Se você já usou a extensão, suas configurações voltam.',
    done: () => !!$('kbUser').value.trim() && !!secrets.kbToken.resolve().value },
  { anchor: 'intranet', title: 'Acesso à Intranet',
    desc: 'Usuário e senha da Intranet registram a Nova solicitação.',
    done: () => !!$('intranetUser').value.trim() && !!secrets.intranetPass.resolve().value },
  { anchor: 'painel', title: 'Conta do painel de erros SQL',
    desc: 'Usuário e senha do painel liberam a aba Erros e os avisos de erro que voltou.',
    done: () => !!$('painelUser').value.trim() && !!secrets.painelPass?.resolve().value },
  { anchor: 'cronometro', title: 'Sprints acompanhadas',
    desc: 'As sprints onde estão os seus cards.',
    // só conta com o controle de horas ligado
    done: () => !$('monitorEnabled').checked || sprintIdsList().length > 0 },
];

function renderChecklist() {
  const pending = SETUP_STEPS.filter((s) => !s.done());
  document.querySelectorAll('.nav a').forEach((a) => {
    const href = a.getAttribute('href');
    const passos = SETUP_STEPS.filter((s) => `#${s.anchor}` === href);
    const opcional = OPCIONAIS.find((s) => `#${s.anchor}` === href);
    const ok = passos.length ? passos.every((s) => s.done()) : !!opcional?.done();
    a.classList.toggle('pending', passos.length > 0 && !ok);
    a.classList.toggle('done', ok);
    a.classList.toggle('optional', !passos.length && !!opcional && !ok);
    a.title = ok ? 'Pronto' : passos.length ? 'Falta para funcionar' : opcional ? 'Opcional' : '';
  });
  const hasAccount = !!$('kbUser').value.trim() && !!secrets.kbToken.resolve().value;
  $('loadSprints').disabled = !hasAccount;
  $('loadSprintsHint').hidden = hasAccount;
  $('setup').hidden = pending.length === 0;
  if (!pending.length) return;
  const done = SETUP_STEPS.length - pending.length;
  $('setupLead').textContent = `${done} de ${SETUP_STEPS.length} concluídos.`;
  $('setupList').innerHTML = SETUP_STEPS.map((s, i) => `
    <li class="setup-step ${s.done() ? 'done' : ''}">
      <span class="setup-mark">${s.done() ? '✓' : i + 1}</span>
      <div class="setup-text">
        <strong>${s.title}</strong>
        <span>${s.desc}</span>
      </div>
      ${s.done() ? '<span class="tag success">Pronto</span>' : `<button type="button" class="btn btn-secondary btn-sm setup-go" data-anchor="${s.anchor}">Preencher</button>`}
    </li>`).join('');
  $('setupList').querySelectorAll('.setup-go').forEach((btn) => btn.addEventListener('click', () => {
    const section = document.getElementById(btn.dataset.anchor);
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => section?.querySelector('input:not([type=hidden]):not([type=checkbox]), select, button')?.focus({ preventScroll: true }), 400);
  }));
}

// ── Sprints: busca na conta e seleção por lista, sem digitar IDs ─────────
let sprintCatalog = []; // { id, name } da última busca (ou do cache local)
const SPRINT_CACHE_KEY = 'sprintCatalogCache';

const sprintIdsList = () => $('sprintIds').value.split(/[\s,;]+/).filter(Boolean);

function setSprintIds(ids) {
  $('sprintIds').value = [...new Set(ids.filter(Boolean))].join(', ');
  renderSprintChips();
  syncSprintListChecks();
  renderChecklist();
  updateSavebar();
}

function renderSprintChips() {
  const ids = sprintIdsList();
  const box = $('sprintChips');
  box.innerHTML = ids.length
    ? ids.map((id) => {
        const p = sprintCatalog.find((x) => x.id === id);
        return `<span class="chip-token" title="${escapeHtml(p ? p.name : `Sprint ${id}`)}">${escapeHtml(p ? `${p.name} (${p.id})` : id)}<button type="button" class="chip-x" data-id="${escapeHtml(id)}" aria-label="Remover sprint">×</button></span>`;
      }).join('')
    : '<span class="help">Nenhuma sprint escolhida ainda.</span>';
  box.querySelectorAll('.chip-x').forEach((btn) => btn.addEventListener('click', () => {
    setSprintIds(sprintIdsList().filter((id) => id !== btn.dataset.id));
  }));
}

function syncSprintListChecks() {
  const ids = sprintIdsList();
  document.querySelectorAll('[data-sprint]').forEach((cb) => { cb.checked = ids.includes(cb.dataset.sprint); });
}

function renderSprintList() {
  const list = $('sprintList');
  list.innerHTML = sprintCatalog.map((p) => `
    <label class="sprint-item">
      <input type="checkbox" data-sprint="${escapeHtml(p.id)}">
      <span class="sprint-name">${escapeHtml(p.name)}</span>
      <span class="sprint-id">${escapeHtml(p.id)}</span>
    </label>`).join('');
  list.hidden = sprintCatalog.length === 0;
  syncSprintListChecks();
  list.querySelectorAll('[data-sprint]').forEach((cb) => cb.addEventListener('change', () => {
    const id = cb.dataset.sprint;
    const cur = sprintIdsList();
    setSprintIds(cb.checked ? [...cur, id] : cur.filter((x) => x !== id));
  }));
}

function buildDays() {
  $('days').innerHTML = DAY_ORDER.map(d => `
    <label class="day"><input type="checkbox" data-day="${d}"><span>${DAY_NAMES[d]}</span></label>`).join('');
}

async function load() {
  const local = await chrome.storage.local.get(['userInfo', 'kbCreds', REQUEST_KEY, INTRANET_KEY, PAINEL_KEY, VALIDADAS_KEY]);
  validadas = local[VALIDADAS_KEY] || {};
  const sync = await chrome.storage.sync.get(SETTINGS_KEY);
  settings = normalizeSettings(sync[SETTINGS_KEY]);

  const user = local.userInfo || {};
  const creds = local.kbCreds || {};
  const req = local[REQUEST_KEY] || {};
  const intranet = local[INTRANET_KEY] || {};

  $('userName').value = user.name || '';
  $('userRole').value = user.role || '';
  $('userSector').value = user.sector || '';
  $('kbUser').value = creds.user || '';
  secrets.kbToken.setSaved(await SKTCrypto.decryptText(creds.token || ''));

  $('monitorEnabled').checked = settings.enabled;
  [$('s1').value, $('e1').value] = [settings.workIntervals[0].start, settings.workIntervals[0].end];
  [$('s2').value, $('e2').value] = [settings.workIntervals[1].start, settings.workIntervals[1].end];
  document.querySelectorAll('[data-day]').forEach(el => { el.checked = settings.days.includes(Number(el.dataset.day)); });
  $('alertsEnabled').checked = settings.alertsEnabled;
  $('autoPause').checked = settings.autoPause;
  $('autoStartOnTimer').checked = settings.autoStartOnTimer;
  setRenotify(settings.renotifyEveryMinutes);
  $('sprintIds').value = settings.sprintIds;
  $('myName').value = settings.myName;

  $('reqCliente').value = req.clienteId || '';
  $('reqNome').value = req.nomeSolicitante || '';
  $('reqEmail').value = req.emailParaRetorno || '';

  $('intranetKeepAlive').checked = intranet.keepAlive !== false;
  $('intranetUser').value = intranet.user || '';
  secrets.intranetPass.setSaved(await SKTCrypto.decryptText(intranet.pass || ''));

  const painel = local[PAINEL_KEY] || {};
  $('painelAuto').checked = painel.auto !== false;
  $('painelAvisos').checked = painel.avisos !== false;
  $('painelUser').value = painel.user || '';
  secrets.painelPass.setSaved(await SKTCrypto.decryptText(painel.pass || ''));
  setPainelStatus('', painel.user && painel.pass ? 'Acesso salvo' : 'Nenhum acesso salvo');

  saved = snapshot();
  savedData = dataSnapshot();
  updateDependentState();
  updateAlertsState();
  updateSignature();
  updateSavebar();
  contaSalva = {
    kanboard: secrets.kbToken.hasSaved() ? creds.user || '' : '',
    intranet: secrets.intranetPass.hasSaved() ? intranet.user || '' : '',
    painel: secrets.painelPass.hasSaved() ? painel.user || '' : ''
  };
  if (validadas.kanboard?.user && validadas.kanboard.user === contaSalva.kanboard) setConnection('ok', `Conectado como ${validadas.kanboard.nome || contaSalva.kanboard}`);
  else if (secrets.kbToken.hasSaved()) setConnection('', 'Conferindo a conta…');
  else setConnection('', 'Nenhuma conta conectada');
  if (validadas.painel?.user && validadas.painel.user === contaSalva.painel) setPainelStatus('ok', `Conectado como ${contaSalva.painel}`);
  renderContas();
  renderChecklist();
  // conta salva antes desta versão, ainda sem conferência: confere sem avisos
  if (contaSalva.kanboard && !travada('kanboard')) testConnection({ silencioso: true });
  if (contaSalva.painel && !travada('painel')) testPainel({ silencioso: true });
}

// ── Contas conectadas ────────────────────────────────────────────────────
// Depois de conferida, a conta fica preenchida e travada; trocar passa por
// Opções avançadas › Remover conta. A Intranet não tem como ser conferida
// sem o reCAPTCHA, então trava assim que usuário e senha estão salvos.

function travada(c) {
  const u = contaSalva[c];
  if (!u) return false;
  return c === 'intranet' ? true : validadas[c]?.user === u;
}

function renderContas() {
  for (const [c, cfg] of Object.entries(CONTAS)) {
    const t = travada(c);
    const input = $(cfg.user);
    input.readOnly = t;
    input.classList.toggle('travado', t);
    if (t) input.value = contaSalva[c];
    cfg.secret().setLocked(t);
    $(cfg.avancado).hidden = !t && !(c === 'kanboard' && nuvemConectada);
    $(cfg.avancado).querySelector('[data-remover]').closest('.avancado-item').hidden = !t;
  }
}

async function marcarValidada(c, nome) {
  validadas = { ...validadas, [c]: { user: contaSalva[c], nome: nome || contaSalva[c] } };
  try { await chrome.storage.local.set({ [VALIDADAS_KEY]: validadas }); } catch (e) { /* tenta de novo na próxima conferência */ }
  renderContas();
}

async function removerConta(c) {
  const cfg = CONTAS[c];
  const r = await Dialog.fire({
    title: `Remover a conta ${cfg.nome}?`,
    text: `${cfg.itens} saem desta extensão. Para voltar a usar, é preciso conectar de novo.`,
    icon: 'warning', showCancelButton: true, confirmButtonText: 'Remover conta', cancelButtonText: 'Cancelar'
  });
  if (!r.isConfirmed) return;
  const { [c]: _, ...resto } = validadas;
  validadas = resto;
  contaSalva[c] = '';
  await chrome.storage.local.set({ [VALIDADAS_KEY]: validadas });
  const input = $(cfg.user);
  input.readOnly = false;
  input.classList.remove('travado');
  input.value = '';
  cfg.secret().clear();
  await save({ auto: true });
  await load();
  if (c === 'kanboard') setConnection('', 'Nenhuma conta conectada');
  if (c === 'painel') setPainelStatus('', 'Nenhum acesso salvo');
  Toast.fire({ icon: 'success', title: `Conta ${cfg.nome} removida` });
}

function setRenotify(minutes) {
  // normalizeSettings já garante um valor presente na lista.
  $('renotify').value = String(minutes);
}

function snapshot() {
  const values = {};
  FIELDS.forEach(id => {
    const el = $(id);
    values[id] = el.type === 'checkbox' ? el.checked : el.value;
  });
  values.days = [...document.querySelectorAll('[data-day]:checked')].map(el => el.dataset.day).join(',');
  values.secrets = [secrets.kbToken, secrets.intranetPass, secrets.painelPass].map(s => s.snapshot()).join('|');
  return JSON.stringify(values);
}

const isDirty = () => saved !== snapshot();

// ── Salvamento automático ────────────────────────────────────────────────
// Cada alteração válida é salva sozinha em instantes. Campos de conta e senha
// são salvos ao sair do campo, para não recarregar a tela no meio da digitação.

let autosaveTimer = null;
let saving = false;
let savedData = null; // dados efetivos já salvos (sem o estado visual dos campos de segredo)

function dataSnapshot() {
  const values = JSON.parse(snapshot());
  delete values.secrets;
  values.kbToken = secrets.kbToken?.resolve();
  values.intranetPass = secrets.intranetPass?.resolve();
  values.painelPass = secrets.painelPass?.resolve();
  return JSON.stringify(values);
}

function setSaveState(kind, text) {
  const el = $('saveState');
  if (!el) return;
  el.className = `save-state ${kind}`;
  el.innerHTML = `${kind === 'saving' ? '<span class="spinner" aria-hidden="true"></span>' : kind === 'ok' ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' : kind === 'warn' ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>' : ''}<span>${escapeHtml(text)}</span>`;
}

function scheduleAutosave(delay = 700) {
  clearTimeout(autosaveTimer);
  if (dataSnapshot() === savedData) {
    if (!saving) setSaveState('ok', 'Tudo salvo');
    return;
  }
  setSaveState('pending', 'Alterações a salvar…');
  autosaveTimer = setTimeout(() => save({ auto: true }), delay);
}

function updateSavebar() {
  scheduleAutosave();
}

function updateDependentState() {
  $('monitorOptions').classList.toggle('disabled-block', !$('monitorEnabled').checked);
}

/** O intervalo entre avisos só faz sentido com as notificações ligadas. */
function updateAlertsState() {
  $('renotifyWrap').classList.toggle('disabled-block', !$('alertsEnabled').checked);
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
  $('testKb').addEventListener('click', testConnection);
  $('cloudDelete').addEventListener('click', cloudDelete);
  document.querySelectorAll('[data-remover]').forEach(b => b.addEventListener('click', () => removerConta(b.dataset.remover)));
  $('testIntranet').addEventListener('click', testIntranet);
  $('testPainel').addEventListener('click', testPainel);
  $('loadSprints').addEventListener('click', loadSprints);
  $('grantAccess').addEventListener('click', grantAccess);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.cloudState) renderCloud();
  });
  chrome.permissions?.onRemoved?.addListener(renderPermissions);
  chrome.permissions?.onAdded?.addListener(renderPermissions);
  window.addEventListener('beforeunload', (e) => {
    if (dataSnapshot() !== savedData || libraryApi.isDirty()) { save({ auto: true }); e.preventDefault(); }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (e.target.closest?.('#library') && libraryApi.isEditing()) libraryApi.save();
      else if (isDirty()) save();
    }
  });
}

function onChange(e) {
  if (e.target.closest?.('#library')) return;
  // Conta, token e senha: salva ao sair do campo.
  const onBlurOnly = ['kbUser', 'kbToken', 'intranetUser', 'intranetPass', 'painelUser', 'painelPass'].includes(e.target.id);
  if (onBlurOnly && e.type === 'input') {
    if (['kbUser', 'kbToken'].includes(e.target.id)) setConnection('', 'Salva ao sair do campo.');
    setSaveState('pending', 'Salva ao sair do campo');
    renderChecklist();
    return;
  }
  if (['userName', 'userRole', 'userSector'].includes(e.target.id)) {
    updateSignature();
    libraryApi.refreshPreview();
  }
  if (e.target.id === 'monitorEnabled') updateDependentState();
  if (e.target.id === 'alertsEnabled') updateAlertsState();
  renderChecklist();
  scheduleAutosave(onBlurOnly ? 0 : 700);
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
  if (secrets.kbToken.resolve().value && !$('kbUser').value.trim()) problems.push('Informe o usuário do Kanboard junto com o token.');
  return problems;
}

async function save({ auto = false } = {}) {
  clearTimeout(autosaveTimer);
  if (saving) { autosaveTimer = setTimeout(() => save({ auto }), 300); return; }
  const problems = validate();
  if (problems.length) {
    setSaveState('warn', problems[0]);
    if (auto) return;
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
    alertsEnabled: $('alertsEnabled').checked,
    autoPause: $('autoPause').checked,
    autoStartOnTimer: $('autoStartOnTimer').checked,
    renotifyEveryMinutes: Number($('renotify').value) || DEFAULTS.renotifyEveryMinutes,
    sprintIds: $('sprintIds').value.trim(),
    myName: $('myName').value.trim()
  };

  const user = $('kbUser').value.trim();
  const token = secrets.kbToken.resolve().value;
  const intranetPass = secrets.intranetPass.resolve().value;
  const req = {};
  if ($('reqCliente').value.trim()) req.clienteId = $('reqCliente').value.trim();
  if ($('reqNome').value.trim()) req.nomeSolicitante = $('reqNome').value.trim();
  if ($('reqEmail').value.trim()) req.emailParaRetorno = $('reqEmail').value.trim();

  const local = {
    userInfo: { name: $('userName').value.trim(), role: $('userRole').value.trim(), sector: $('userSector').value },
    [REQUEST_KEY]: req,
    [INTRANET_KEY]: {
      keepAlive: $('intranetKeepAlive').checked,
      user: $('intranetUser').value.trim(),
      pass: await SKTCrypto.encryptText(intranetPass)
    },
    [PAINEL_KEY]: {
      auto: $('painelAuto').checked,
      avisos: $('painelAvisos').checked,
      user: $('painelUser').value.trim(),
      pass: await SKTCrypto.encryptText(secrets.painelPass.resolve().value)
    }
  };
  const prevPainel = (await chrome.storage.local.get(PAINEL_KEY))[PAINEL_KEY] || {};
  const painelMudou = local[PAINEL_KEY].user !== (prevPainel.user || '') ||
    secrets.painelPass.resolve().value !== await SKTCrypto.decryptText(prevPainel.pass || '');
  const prevCreds = (await chrome.storage.local.get('kbCreds')).kbCreds;
  const prevToken = await SKTCrypto.decryptText(prevCreds?.token || '');
  const credsChanged = user !== (prevCreds?.user || '') || token !== prevToken;
  if (user && token) local.kbCreds = { user, token: await SKTCrypto.encryptText(token) };

  saving = true;
  setSaveState('saving', 'Salvando…');
  const secretsChanged = [secrets.kbToken, secrets.intranetPass, secrets.painelPass]
    .some(s => s.resolve().removed || JSON.parse(s.snapshot()).v);
  try {
    await chrome.storage.local.set(local);
    if (!user || !token) await chrome.storage.local.remove('kbCreds');
    if (JSON.stringify(nextSettings) !== JSON.stringify(settings)) {
      await chrome.storage.sync.set({ [SETTINGS_KEY]: nextSettings });
    }
    settings = nextSettings;
  } catch (e) {
    saving = false;
    setSaveState('warn', 'Não foi possível salvar. Tente de novo.');
    return;
  }
  saving = false;
  // Só recarrega os campos quando um segredo mudou (o campo volta a mostrar "••••").
  if (secretsChanged || (credsChanged && user && token)) await load();
  else {
    saved = snapshot(); savedData = dataSnapshot();
    contaSalva = {
      kanboard: secrets.kbToken.hasSaved() ? $('kbUser').value.trim() : '',
      intranet: secrets.intranetPass.hasSaved() ? $('intranetUser').value.trim() : '',
      painel: secrets.painelPass.hasSaved() ? $('painelUser').value.trim() : ''
    };
    renderContas();
  }
  setSaveState('ok', 'Tudo salvo');
  if (!auto) Toast.fire({ icon: 'success', title: 'Configurações salvas' });
  if (credsChanged && user && token) testConnection();
  if (painelMudou && contaSalva.painel) testPainel({ silencioso: true });
}

// ── Conta do Kanboard ────────────────────────────────────────────────────
function setConnection(kind, text) {
  const el = $('kbStatus');
  el.className = `connection ${kind}`;
  el.textContent = text;
}

async function loadSprints() {
  const btn = $('loadSprints');
  btn.disabled = true;
  btn.textContent = 'Buscando…';
  const r = await send({ action: Message.monitorProjects });
  btn.disabled = false;
  btn.textContent = 'Buscar minhas sprints';
  if (!r?.ok) {
    Toast.fire({ icon: 'error', title: r?.error || 'Não foi possível listar as sprints.' });
    return;
  }
  sprintCatalog = r.projects;
  chrome.storage.local.set({ [SPRINT_CACHE_KEY]: r.projects }).catch(() => {});
  renderSprintList();
  renderSprintChips();
  if (!r.projects.length) Toast.fire({ icon: 'info', title: 'Nenhuma sprint ativa encontrada na sua conta.' });
  else Toast.fire({ icon: 'success', title: `${r.projects.length} ${r.projects.length === 1 ? 'sprint encontrada' : 'sprints encontradas'}. Marque as que você acompanha.` });
}

async function testConnection({ silencioso = false } = {}) {
  const user = $('kbUser').value.trim();
  const token = secrets.kbToken.resolve().value;
  if (!user || !token) {
    setConnection('error', 'Usuário e token da API são necessários para conferir a conta.');
    return;
  }
  const btn = $('testKb');
  btn.disabled = true;
  setConnection('', 'Testando conexão…');
  const r = await send({ action: Message.monitorTest, creds: { user, token } });
  btn.disabled = false;
  if (r?.ok) {
    setConnection('ok', `Conectado como ${r.name} (${r.username})`);
    if (!silencioso) Toast.fire({ icon: 'success', title: `Conectado como ${r.name}` });
    if (user === contaSalva.kanboard && secrets.kbToken.hasSaved() && !travada('kanboard')) marcarValidada('kanboard', `${r.name} (${r.username})`);
  } else {
    setConnection('error', r?.error || 'Não foi possível testar a conexão.');
  }
}

// ── Intranet ─────────────────────────────────────────────────────────────
function setIntranetStatus(kind, text) {
  const el = $('intranetStatus');
  el.className = `connection ${kind}`;
  el.textContent = text;
}

async function testIntranet() {
  const btn = $('testIntranet');
  btn.disabled = true;
  setIntranetStatus('', 'Testando a sessão na Intranet…');
  const r = await send({ action: Message.intranetTest });
  btn.disabled = false;
  if (!r?.ok) {
    setIntranetStatus('error', r?.error || 'Sem conexão com a Intranet.');
    return;
  }
  if (r.active) {
    setIntranetStatus('ok', 'Sessão ativa: a Intranet reconhece este navegador.');
    return;
  }
  const hasCreds = $('intranetUser').value.trim() && secrets.intranetPass.resolve().value;
  if (!SKTPlatform.features.offscreen) {
    setIntranetStatus('error', 'Sessão expirada. Na próxima solicitação, a aba da Intranet abre para você entrar.');
    return;
  }
  setIntranetStatus('error', hasCreds
    ? 'Sessão expirada. Na próxima solicitação, a extensão resolve o reCAPTCHA e entra sozinha.'
    : 'Sessão expirada. Na próxima solicitação, a extensão resolve o reCAPTCHA; sem usuário e senha salvos, você confirma o acesso.');
}

// ── Painel de erros SQL ──────────────────────────────────────────────────
function setPainelStatus(kind, text) {
  const el = $('painelStatus');
  el.className = `connection ${kind}`;
  el.textContent = text;
}

async function testPainel({ silencioso = false } = {}) {
  if (!silencioso && dataSnapshot() !== savedData) await save({ auto: true });
  const btn = $('testPainel');
  btn.disabled = true;
  setPainelStatus('', 'Conferindo o acesso no painel…');
  const r = await send({ action: Message.painelTestar });
  btn.disabled = false;
  if (r?.ok) {
    setPainelStatus('ok', `Conectado como ${r.usuario}`);
    if (contaSalva.painel && !travada('painel')) marcarValidada('painel', r.usuario);
  } else setPainelStatus('error', r?.erro || 'Sem conexão com o painel de erros SQL.');
}
