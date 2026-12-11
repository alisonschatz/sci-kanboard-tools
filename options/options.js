import "../shared/messages.js";
import { DEFAULTS, SETTINGS_KEY, normalizeSettings } from '../shared/settings.js';
import { initLibrary } from './library.js';
import { VISUAL_KEY, VISUAL_AREAS, normalizarVisual } from '../shared/visual.js';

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
  kanboard: {
    user: 'kbUser', secret: () => secrets.kbToken, avancado: 'kbAvancado', nome: 'do Kanboard', itens: 'Usuário e token',
    botao: 'testKb', testar: 'Testar conexão', status: (k, t) => setConnection(k, t),
    async validar(user, token) {
      const r = await send({ action: Message.monitorTest, creds: { user, token } });
      return r?.ok ? { ok: true, nome: `${r.name} (${r.username})` } : { ok: false, erro: r?.error || 'Não foi possível conferir a conta no Kanboard.' };
    },
    async gravar(user, token) {
      await chrome.storage.local.set({ kbCreds: { user, token: await SKTCrypto.encryptText(token) } });
    },
    async apagar() { await chrome.storage.local.remove('kbCreds'); }
  },
  intranet: {
    user: 'intranetUser', secret: () => secrets.intranetPass, avancado: 'intranetAvancado', nome: 'da Intranet', itens: 'Usuário e senha',
    botao: 'testIntranet', testar: 'Testar sessão', status: (k, t) => setIntranetStatus(k, t),
    conferindo: 'Entrando na Intranet. O reCAPTCHA pode levar até um minuto…',
    async validar(user, pass) {
      const r = await send({ action: Message.intranetValidar, creds: { user, pass } });
      return r?.ok ? { ok: true, nome: user } : { ok: false, erro: r?.erro || 'Não foi possível entrar na Intranet.' };
    },
    async gravar(user, pass) {
      const prev = (await chrome.storage.local.get(INTRANET_KEY))[INTRANET_KEY] || {};
      await chrome.storage.local.set({ [INTRANET_KEY]: { ...prev, keepAlive: $('intranetKeepAlive').checked, user, pass: await SKTCrypto.encryptText(pass) } });
    },
    async apagar() {
      const prev = (await chrome.storage.local.get(INTRANET_KEY))[INTRANET_KEY] || {};
      await chrome.storage.local.set({ [INTRANET_KEY]: { ...prev, user: '', pass: '' } });
    }
  },
  painel: {
    user: 'painelUser', secret: () => secrets.painelPass, avancado: 'painelAvancado', nome: 'do painel', itens: 'Usuário e senha',
    botao: 'testPainel', testar: 'Testar acesso', status: (k, t) => setPainelStatus(k, t),
    async validar(user, pass) {
      const r = await send({ action: Message.painelTestar, creds: { user, pass } });
      return r?.ok ? { ok: true, nome: r.usuario || user } : { ok: false, erro: r?.erro || 'Sem conexão com o painel de erros SQL.' };
    },
    async gravar(user, pass) {
      const prev = (await chrome.storage.local.get(PAINEL_KEY))[PAINEL_KEY] || {};
      await chrome.storage.local.set({ [PAINEL_KEY]: { ...prev, auto: $('painelAuto').checked, avisos: $('painelAvisos').checked, user, pass: await SKTCrypto.encryptText(pass) } });
    },
    async apagar() {
      const prev = (await chrome.storage.local.get(PAINEL_KEY))[PAINEL_KEY] || {};
      await chrome.storage.local.set({ [PAINEL_KEY]: { ...prev, user: '', pass: '' } });
    }
  }
};
/** Contas que só são gravadas depois de uma entrada bem-sucedida (botão Conectar). */
const CAMPOS_CONEXAO = { kbUser: 'kanboard', kbToken: 'kanboard', intranetUser: 'intranet', intranetPass: 'intranet', painelUser: 'painel', painelPass: 'painel' };

const FIELDS = ['userName', 'userRole', 'userSector', 'monitorEnabled',
  's1', 'e1', 's2', 'e2', 'alertsEnabled', 'autoPause', 'autoStartOnTimer', 'renotify', 'sprintIds', 'reqCliente', 'reqNome', 'reqEmail',
  'intranetKeepAlive', 'painelAuto', 'painelAvisos'];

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
      title: 'Remover o valor salvo?', text: 'Ele sai desta extensão.',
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
  secrets.kbToken = makeSecretField('kbToken', 'Token');
  secrets.intranetPass = makeSecretField('intranetPass', 'Senha');
  secrets.painelPass = makeSecretField('painelPass', 'Senha');
  await load();
  try {
    const cached = (await chrome.storage.local.get(SPRINT_CACHE_KEY))[SPRINT_CACHE_KEY];
    if (Array.isArray(cached)) sprintCatalog = cached;
  } catch (e) { /* sem cache: chips mostram só o id até a próxima busca */ }
  libraryApi = await initLibrary({ $, Dialog, Toast, relativeTime: UI.relativeTime, onChange: () => renderChecklist() });
  bindEvents();
  initVisual();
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
    ? 'Necessária para o controle de horas e a Nova solicitação. Suas configurações ficam na conta, em qualquer navegador.'
    : 'Necessária para o controle de horas e a Nova solicitação.';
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
  { anchor: 'modelos', done: () => (libraryApi.count?.() ?? 0) > 0 } // verde com o primeiro modelo criado
];

const SETUP_STEPS = [
  { anchor: 'kanboard', title: 'Kanboard',
    desc: 'Para o controle de horas e a Nova solicitação.',
    done: () => travada('kanboard') },
  { anchor: 'intranet', title: 'Intranet',
    desc: 'Para registrar a Nova solicitação.',
    done: () => travada('intranet') },
  { anchor: 'painel', title: 'Painel de erros SQL',
    desc: 'Para a aba Erros e os avisos de erro que voltou.',
    done: () => travada('painel') },
  { anchor: 'cronometro', title: 'Sprints acompanhadas',
    desc: 'Quais sprints o controle de horas acompanha.',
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
  renderLinhasContas();
  const hasAccount = travada('kanboard');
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
      ${s.done() ? '<span class="tag success">Pronto</span>' : `<button type="button" class="btn btn-secondary btn-sm setup-go" data-anchor="${s.anchor}">Configurar</button>`}
    </li>`).join('');
  $('setupList').querySelectorAll('.setup-go').forEach((btn) => btn.addEventListener('click', () => {
    const section = document.getElementById(btn.dataset.anchor);
    irPara(btn.dataset.anchor);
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
    : '<span class="help">Nenhuma sprint escolhida.</span>';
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

/** Cargo salvo como texto livre (versões antigas) vira a opção equivalente da lista. */
function cargoDaLista(cargo) {
  const t = (cargo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!t) return '';
  const opcoes = [...$('userRole').options].map(o => o.value).filter(Boolean);
  if (opcoes.includes(cargo)) return cargo;
  if (/\bqa\b|qualidade|teste|tester/.test(t)) return 'Analista de Qualidade (QA)';
  if (/negocio|\bba\b|requisito/.test(t)) return 'Analista de Negócios';
  if (/tech ?lead|lider|\btl\b/.test(t)) return 'Tech Lead';
  if (/desenvolv|\bdev\b|programador/.test(t)) return 'Desenvolvedor de Software';
  return '';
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
  $('userRole').value = cargoDaLista(user.role);
  // grava já convertido para a assinatura e o popup usarem o nome da lista
  if (user.role && $('userRole').value && $('userRole').value !== user.role) {
    await chrome.storage.local.set({ userInfo: { ...user, role: $('userRole').value } });
  }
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
  setPainelStatus('', 'Nenhuma conta conectada');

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
  setIntranetStatus(contaSalva.intranet ? 'ok' : '', contaSalva.intranet ? `Conectado como ${contaSalva.intranet}` : 'Nenhuma conta conectada');
  renderContas();
  renderChecklist();
  // conta salva antes desta versão, ainda sem conferência: confere sem avisos
  if (contaSalva.kanboard && !travada('kanboard')) testConnection({ silencioso: true });
  if (contaSalva.painel && !travada('painel')) testPainel({ silencioso: true });
}

// ── Contas conectadas ────────────────────────────────────────────────────
// A conta só é gravada pelo Conectar, depois de uma entrada bem-sucedida, e fica
// travada; trocar passa por Opções avançadas › Limpar credenciais. Kanboard e painel
// salvos antes desta regra são conferidos ao abrir. A Intranet salva antes dela
// continua travada: conferir de novo exigiria o reCAPTCHA a cada abertura.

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
    $(cfg.avancado).hidden = !t;
    if (cfg.botao) {
      // sem conta, Conectar é a ação principal do card
      $(cfg.botao).textContent = t ? cfg.testar : 'Conectar';
      $(cfg.botao).classList.toggle('btn-primary', !t);
      $(cfg.botao).classList.toggle('btn-secondary', t);
    }
  }
  renderLinhasContas();
}

/**
 * Conectar: confere usuário e segredo digitados com uma entrada de verdade.
 * Só com sucesso grava a conta, que fica travada; com erro, nada é salvo.
 */
async function conectar(c) {
  const cfg = CONTAS[c];
  const user = $(cfg.user).value.trim();
  const segredo = cfg.secret().resolve().value;
  if (!user || !segredo) {
    cfg.status('error', `${cfg.itens} são necessários para conectar.`);
    return;
  }
  const btn = $(cfg.botao);
  btn.disabled = true;
  btn.textContent = 'Conectando…';
  cfg.status('', cfg.conferindo || 'Conferindo o acesso…');
  let r;
  try {
    r = await cfg.validar(user, segredo);
    if (r.ok) {
      await cfg.gravar(user, segredo);
      validadas = { ...validadas, [c]: { user, nome: r.nome } };
      await chrome.storage.local.set({ [VALIDADAS_KEY]: validadas });
    }
  } catch (e) {
    r = { ok: false, erro: 'A conta não foi salva. Nova tentativa disponível.' };
  }
  btn.disabled = false;
  if (!r.ok) {
    btn.textContent = 'Conectar';
    cfg.status('error', r.erro);
    return;
  }
  contaSalva[c] = user;
  cfg.secret().setSaved(segredo);
  renderContas();
  renderChecklist();
  cfg.status('ok', `Conectado como ${r.nome}`);
  Toast.fire({ icon: 'success', title: `Conta ${cfg.nome} conectada` });
}

/** Conta travada: testa o acesso salvo. Sem conta: conecta com o que foi digitado. */
function botaoConta(c) {
  if (travada(c)) return { kanboard: testConnection, intranet: testIntranet, painel: testPainel }[c]();
  return conectar(c);
}

async function marcarValidada(c, nome) {
  validadas = { ...validadas, [c]: { user: contaSalva[c], nome: nome || contaSalva[c] } };
  try { await chrome.storage.local.set({ [VALIDADAS_KEY]: validadas }); } catch (e) { /* tenta de novo na próxima conferência */ }
  renderContas();
}

/**
 * Limpar credenciais: usuário e senha/token saem da extensão (no Kanboard, também
 * do servidor da equipe). Não exclui conta: modelos, preferências e backlog ficam.
 */
async function limparCredenciais(c) {
  const cfg = CONTAS[c];
  const r = await Dialog.fire({
    title: `Limpar as credenciais ${cfg.nome}?`,
    text: $(cfg.avancado).querySelector('.help').textContent,
    icon: 'warning', showCancelButton: true, confirmButtonText: 'Limpar credenciais', cancelButtonText: 'Cancelar'
  });
  if (!r.isConfirmed) return;
  if (c === 'kanboard') {
    // primeiro o servidor: se falhar, nada muda aqui e o token não fica esquecido lá
    const nuvem = await send({ action: Message.cloudLimpar });
    if (!nuvem?.ok) {
      Toast.fire({ icon: 'error', title: nuvem?.error || 'Não foi possível limpar as credenciais no servidor.' });
      return;
    }
  }
  const { [c]: _, ...resto } = validadas;
  validadas = resto;
  contaSalva[c] = '';
  await chrome.storage.local.set({ [VALIDADAS_KEY]: validadas });
  const input = $(cfg.user);
  input.readOnly = false;
  input.classList.remove('travado');
  input.value = '';
  cfg.secret().clear();
  if (cfg.apagar) await cfg.apagar();
  await save({ auto: true });
  await load();
  if (c === 'kanboard') setConnection('', 'Nenhuma conta conectada');
  if (c === 'painel') setPainelStatus('', 'Nenhuma conta conectada');
  Toast.fire({ icon: 'success', title: `Credenciais ${cfg.nome} limpas` });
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
  $('testKb').addEventListener('click', () => botaoConta('kanboard'));
  document.querySelectorAll('[data-limpar]').forEach(b => b.addEventListener('click', () => limparCredenciais(b.dataset.limpar)));
  $('testIntranet').addEventListener('click', () => botaoConta('intranet'));
  $('testPainel').addEventListener('click', () => botaoConta('painel'));
  // Enter num campo de conta ainda não conectada: conecta
  Object.entries(CAMPOS_CONEXAO).forEach(([id, c]) => $(id).addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !travada(c)) { e.preventDefault(); conectar(c); }
  }));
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
  if (e.target.closest?.('#library, #visual')) return;
  // Contas: só gravam pelo Conectar, depois da entrada conferida.
  const conta = CAMPOS_CONEXAO[e.target.id];
  if (conta) {
    if (e.type === 'input' && !travada(conta)) CONTAS[conta].status('', 'Ainda não conectado');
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
  scheduleAutosave(700);
}

// ── Navegação: uma página só, Contas em cima e Recursos embaixo ──
function irPara(id, { suave = true } = {}) {
  const sec = document.getElementById(id);
  if (!sec) return false;
  if (sec.classList.contains('conta')) abrirConta(id, true);
  history.replaceState(null, '', `#${id}`);
  requestAnimationFrame(() => sec.scrollIntoView({ behavior: suave ? 'smooth' : 'auto', block: 'start' }));
  return true;
}

// ── Contas: uma linha com o estado; o formulário só abre para conectar ou editar ──
// aberta pela pessoa (as não conectadas ficam sempre abertas); fora do TDZ: init roda antes desta linha
function abertas() { return (globalThis.__sktContaAberta ||= {}); }
function abrirConta(c, aberta) {
  abertas()[c] = aberta;
  renderLinhasContas();
}
function renderLinhasContas() {
  for (const c of ['kanboard', 'intranet', 'painel']) {
    const ok = travada(c);
    const aberta = !ok || !!abertas()[c];
    const st = document.querySelector(`[data-conta-status="${c}"]`);
    const btn = document.querySelector(`[data-conta-abrir="${c}"]`);
    const corpo = $(`corpo-${c}`);
    if (!st || !btn || !corpo) continue;
    st.className = `conta-status ${ok ? 'ok' : 'falta'}`;
    st.textContent = ok ? `Conectado como ${validadas[c]?.nome || contaSalva[c]}` : 'Não conectado';
    corpo.hidden = !aberta;
    btn.hidden = !ok; // sem conexão o formulário já está aberto
    btn.textContent = aberta ? 'Fechar' : 'Editar';
    btn.setAttribute('aria-expanded', String(aberta));
    $(c).classList.toggle('conta-fechada', !aberta);
  }
}

function setupNav() {
  const links = [...document.querySelectorAll('.nav a')];
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${entry.target.id}`));
    });
  }, { rootMargin: '-20% 0px -70% 0px' });
  document.querySelectorAll('.bloco .card').forEach(s => observer.observe(s));
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-conta-abrir]');
    if (b) { const c = b.dataset.contaAbrir; abrirConta(c, b.getAttribute('aria-expanded') !== 'true'); return; }
    const a = e.target.closest('a[href^="#"]');
    if (!a || a.getAttribute('href').length < 2) return;
    if (irPara(a.getAttribute('href').slice(1))) e.preventDefault();
  });
  renderLinhasContas();
  const alvo = location.hash.slice(1);
  if (alvo && alvo !== 'visual') irPara(alvo, { suave: false });
}

// ── Validação e gravação ─────────────────────────────────────────────────
function validate() {
  const problems = [];
  const times = ['s1', 'e1', 's2', 'e2'].map(id => $(id).value);
  if (times.some(t => !/^\d{2}:\d{2}$/.test(t))) problems.push('Faltam horários no expediente.');
  else if (!(times[0] < times[1] && times[1] <= times[2] && times[2] < times[3]))
    problems.push('Os horários do expediente estão fora de ordem.');
  if (!document.querySelector('[data-day]:checked')) problems.push('Nenhum dia de trabalho marcado.');
  const cliente = $('reqCliente').value.trim();
  if (cliente && !/^\d{1,6}$/.test(cliente)) problems.push('O Cliente ID aceita só números, até 6 dígitos.');
  const email = $('reqEmail').value.trim();
  if (email && !/^\S+@\S+\.\S+$/.test(email)) problems.push('E-mail para retorno inválido.');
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
      title: 'Configurações não salvas',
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
    sprintIds: $('sprintIds').value.trim()
  };

  const req = {};
  if ($('reqCliente').value.trim()) req.clienteId = $('reqCliente').value.trim();
  if ($('reqNome').value.trim()) req.nomeSolicitante = $('reqNome').value.trim();
  if ($('reqEmail').value.trim()) req.emailParaRetorno = $('reqEmail').value.trim();

  const local = {
    userInfo: { name: $('userName').value.trim(), role: $('userRole').value, sector: $('userSector').value },
    [REQUEST_KEY]: req,
  };
  // Usuário e senha das contas só mudam pelo Conectar: aqui ficam os já salvos.
  const prevIntranet = (await chrome.storage.local.get(INTRANET_KEY))[INTRANET_KEY] || {};
  local[INTRANET_KEY] = { ...prevIntranet, keepAlive: $('intranetKeepAlive').checked };
  const prevPainel = (await chrome.storage.local.get(PAINEL_KEY))[PAINEL_KEY] || {};
  local[PAINEL_KEY] = { ...prevPainel, auto: $('painelAuto').checked, avisos: $('painelAvisos').checked };

  saving = true;
  setSaveState('saving', 'Salvando…');
  try {
    await chrome.storage.local.set(local);
    if (JSON.stringify(nextSettings) !== JSON.stringify(settings)) {
      await chrome.storage.sync.set({ [SETTINGS_KEY]: nextSettings });
    }
    settings = nextSettings;
  } catch (e) {
    saving = false;
    setSaveState('warn', 'Não foi possível salvar');
    return;
  }
  saving = false;
  saved = snapshot(); savedData = dataSnapshot();
  setSaveState('ok', 'Tudo salvo');
  if (!auto) Toast.fire({ icon: 'success', title: 'Configurações salvas' });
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
  else Toast.fire({ icon: 'success', title: `${r.projects.length} ${r.projects.length === 1 ? 'sprint encontrada' : 'sprints encontradas'}` });
}

async function testConnection({ silencioso = false } = {}) {
  const user = $('kbUser').value.trim();
  const token = secrets.kbToken.resolve().value;
  if (!user || !token) {
    setConnection('error', 'Usuário e token são necessários.');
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
    setIntranetStatus('ok', 'Sessão ativa');
    return;
  }
  const hasCreds = $('intranetUser').value.trim() && secrets.intranetPass.resolve().value;
  if (!SKTPlatform.features.offscreen) {
    setIntranetStatus('error', 'Sessão expirada. A próxima solicitação abre a Intranet para entrar.');
    return;
  }
  setIntranetStatus('error', hasCreds
    ? 'Sessão expirada. A próxima solicitação entra sozinha.'
    : 'Sessão expirada. A próxima solicitação pede a entrada na Intranet.');
}

// ── Painel de erros SQL ──────────────────────────────────────────────────
function setPainelStatus(kind, text) {
  const el = $('painelStatus');
  el.className = `connection ${kind}`;
  el.textContent = text;
}

async function testPainel({ silencioso = false } = {}) {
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

// ── Visual do Kanboard (em Avançado: um interruptor por módulo + o dos cards do quadro, discreto) ──

let visual = normalizarVisual();
const doModulo = (m) => VISUAL_AREAS.filter((a) => a.modulo === m).map((a) => a.id);
const moduloLigado = (m) => visual.otimizado && doModulo(m).some((id) => visual.areas[id]);

function renderVisual() {
  document.querySelectorAll('[data-visual-modulo]').forEach((cb) => { cb.checked = moduloLigado(cb.dataset.visualModulo); });
  const cards = document.querySelector('[data-visual-area="cards"]');
  if (cards) cards.checked = visual.otimizado && !!visual.areas.cards;
}

function renderVisualAviso(n) {
  $('visualAviso').hidden = !n;
  if (!n) return;
  $('visualAvisoTxt').textContent = n === 1
    ? 'Uma aba aberta do Kanboard está com o visual anterior.'
    : `${plural(n, 'aba aberta', 'abas abertas')} do Kanboard estão com o visual anterior.`;
}

let visualSalvando = 0;
let visualEmVoo = 0; // gravações nossas ainda chegando pelo storage.onChanged
async function salvarVisual() {
  const pedido = ++visualSalvando;
  setSaveState('saving', 'Salvando…');
  visualEmVoo++;
  let r = await send({ action: Message.visualSalvar, cfg: visual });
  setTimeout(() => { visualEmVoo--; }, 300);
  if (!r || r.erro) {
    // service worker indisponível: grava direto; o registro é refeito quando ele acordar
    try { await chrome.storage.sync.set({ [VISUAL_KEY]: visual }); r = { recarregar: 0 }; }
    catch (e) { setSaveState('warn', 'Não foi possível salvar'); return; }
  }
  if (pedido !== visualSalvando) return; // chegou outra troca depois desta
  setSaveState('ok', 'Tudo salvo');
  renderVisualAviso(r.recarregar || 0);
}

/** Visual do Kanboard: um diálogo aberto só pelo menu "⋯" do topo (ou #visual, vindo do popup/selo). */
function abrirVisual() {
  const d = $('visual');
  if (!d.open) { d.showModal(); d.focus(); } // foco na janela, sem anel no botão de fechar
}
function initMenuMais() {
  const btn = $('maisMenu'), lista = $('maisMenuLista');
  const fechar = () => { lista.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const abrir = lista.hidden;
    lista.hidden = !abrir;
    btn.setAttribute('aria-expanded', String(abrir));
    if (abrir) lista.querySelector('button')?.focus();
  });
  document.addEventListener('click', (e) => { if (!lista.hidden && !lista.contains(e.target)) fechar(); });
  lista.addEventListener('keydown', (e) => { if (e.key === 'Escape') { fechar(); btn.focus(); } });
  $('abrirVisual').addEventListener('click', () => { fechar(); abrirVisual(); });
  $('visualFechar').addEventListener('click', () => $('visual').close());
  $('visual').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }); // fundo
}

async function initVisual() {
  const r = await send({ action: Message.visualEstado });
  if (r?.cfg) visual = normalizarVisual(r.cfg);
  else visual = normalizarVisual((await chrome.storage.sync.get(VISUAL_KEY))[VISUAL_KEY]);
  renderVisual();
  renderVisualAviso(r?.recarregar || 0);
  initMenuMais();
  if (location.hash === '#visual') abrirVisual();
  addEventListener('hashchange', () => { if (location.hash === '#visual') abrirVisual(); });

  $('visual').addEventListener('change', (e) => {
    const t = e.target;
    const areas = { ...visual.areas };
    if (t.dataset.visualModulo) doModulo(t.dataset.visualModulo).forEach((id) => { areas[id] = t.checked; });
    else if (t.dataset.visualArea) areas[t.dataset.visualArea] = t.checked;
    else return;
    // ligar qualquer coisa aqui liga o visual; desligar tudo volta ao original
    const algum = VISUAL_AREAS.some((a) => areas[a.id]);
    visual = { otimizado: algum ? true : visual.otimizado && algum, areas };
    renderVisual();
    salvarVisual();
  });

  $('visualRecarregar').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const res = await send({ action: Message.visualRecarregar });
    btn.disabled = false;
    renderVisualAviso(0);
    if (res?.recarregadas) Toast.fire({ icon: 'success', title: res.recarregadas === 1 ? 'Aba do Kanboard recarregada' : `${res.recarregadas} abas do Kanboard recarregadas` });
  });

  // trocado pelo popup (ou por outro navegador) com esta página aberta
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes[VISUAL_KEY] || visualEmVoo) return;
    const novo = normalizarVisual(changes[VISUAL_KEY].newValue);
    if (JSON.stringify(novo) === JSON.stringify(visual)) return;
    visual = novo;
    renderVisual();
    send({ action: Message.visualEstado }).then((x) => renderVisualAviso(x?.recarregar || 0));
  });
}
