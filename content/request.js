/**
 * Nova Solicitação SCI pelo Kanboard: botão flutuante + formulário.
 * Ao confirmar, o service worker preenche o formulário real da Intranet.
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;

  const TIPOS_SOLICITACAO = [
    'Adaptativa', 'Ajuste', 'Inovação', 'Erro de versão',
    'Erro de versão especial', 'Incremental', 'TA - Erro Fábrica', 'TA - Manutenção'
  ];
  const CLASSIFICACOES = ['Tecnologia', 'Recurso', 'Legislação'];
  const CRITICIDADES = ['Crítica', 'Urgente', 'Alta', 'Normal'];
  // Status disponíveis a partir de "Solicitação registrada".
  const STATUS_OPCOES = [
    'Pertinente',
    'Pertinente COM priorização',
    'Aguardando aprovação do orçamento',
    'Orçamento aprovado',
    'Próximas versões',
    'Aguardando retorno do solicitante',
    'Importa para o Visual Suporte'
  ];

  const MAX_TITULO = 150;
  const DEFAULTS_KEY = 'kanboardRequestDefaults';
  const BACKLOGS = [
    { id: '43', name: 'RH NET Social' },
    { id: '216', name: 'SCI WEB' }
  ];
  const DEFAULT_SISTEMA_ID = '43';
  const FAB_ID = 'skt-request-fab';
  const HOST_ID = 'skt-request-host';
  const OPEN_HASH = '#skt-nova-solicitacao';
  const LOCKABLE = ['clienteId', 'nomeSolicitante', 'emailParaRetorno'];

  const Dialog = window.Swal ? window.Swal.mixin({
    customClass: { container: 'skt-swal', popup: 'skt-swal-popup' },
    confirmButtonColor: '#38486c',
    cancelButtonColor: '#64708a',
    reverseButtons: true,
    focusCancel: false
  }) : null;

  let host = null;
  let draft = null;

  const ICON_PLUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  // ── Botão flutuante ────────────────────────────────────────────────────
  function injectFloatingButton() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Nova solicitação');
    btn.title = 'Abre o formulário da Solicitação SCI. Ao enviar, fica registrada na Intranet.';
    btn.innerHTML = `${ICON_PLUS}<span>Nova solicitação</span>`;
    btn.addEventListener('click', () => openModal());
    document.body.appendChild(btn);
    // Ao rolar, recolhe para o ícone e volta quando a página para.
    let t = null;
    window.addEventListener('scroll', () => {
      btn.classList.add('compact');
      clearTimeout(t);
      t = setTimeout(() => btn.classList.remove('compact'), 700);
    }, { passive: true });
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.action === Message.requestOpen) {
      openModal();
      sendResponse({ opened: true });
    }
  });

  // ── Valores fixados (Cliente ID, Solicitante, E-mail) ──────────────────────
  async function getDefaults() {
    try {
      return (await chrome.storage.local.get(DEFAULTS_KEY))[DEFAULTS_KEY] || {};
    } catch (e) {
      return {};
    }
  }

  async function setDefault(key, value) {
    const defaults = await getDefaults();
    if (value) defaults[key] = value;
    else delete defaults[key];
    try { await chrome.storage.local.set({ [DEFAULTS_KEY]: defaults }); } catch (e) { /* extensão recarregada */ }
  }

  // ── Formulário ─────────────────────────────────────────────────────────
  function openModal(forcedId) {
    if (host) return;
    const chosen = BACKLOGS.some(b => b.id === forcedId) ? forcedId : '';
    host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${STYLES}</style>${MARKUP}`;
    document.body.appendChild(host);

    const stop = (e) => e.stopPropagation();
    ['keydown', 'keyup', 'keypress', 'input', 'beforeinput'].forEach(t => host.addEventListener(t, stop));

    const $ = (id) => shadow.getElementById(id);
    mountChoice(shadow, 'sistemaId', BACKLOGS.map(b => ({ value: b.id, label: b.name })));
    mountChoice(shadow, 'tipoSolicitacao', TIPOS_SOLICITACAO);
    mountChoice(shadow, 'classificacao', CLASSIFICACOES);
    mountChoice(shadow, 'criticidade', CRITICIDADES);
    mountChoice(shadow, 'statusForm', STATUS_OPCOES);
    $('sistemaId').value = chosen || DEFAULT_SISTEMA_ID;

    const locks = {};
    LOCKABLE.forEach(key => { locks[key] = createLockable(shadow, key); });

    if (draft) {
      ['sistemaId', 'tipoSolicitacao', 'titulo', 'descricao', 'classificacao', 'criticidade', 'statusForm']
        .forEach(id => { if (draft[id]) $(id).value = draft[id]; });
    }

    getDefaults().then(defaults => {
      LOCKABLE.forEach(key => { if (defaults[key]) locks[key].lock(defaults[key]); });
      if (chosen) $('sistemaId').value = chosen;
      else if (!draft?.sistemaId && BACKLOGS.some(b => b.id === String(defaults.sistemaId))) {
        $('sistemaId').value = String(defaults.sistemaId);
      }
      focusFirst(shadow);
    });

    const counter = $('tituloCount');
    const updateCounter = () => {
      const n = $('titulo').value.length;
      counter.textContent = `${n}/${MAX_TITULO}`;
      counter.classList.toggle('near', n > MAX_TITULO * 0.9);
    };
    $('titulo').addEventListener('input', updateCounter);
    updateCounter();

    shadow.querySelectorAll('input, textarea').forEach(el => {
      const clear = () => el.closest('.field')?.classList.remove('invalid');
      el.addEventListener('input', clear);
      el.addEventListener('change', clear);
    });

    const overlay = shadow.querySelector('.overlay');
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) requestClose(shadow); });
    $('close').addEventListener('click', () => requestClose(shadow));
    $('cancel').addEventListener('click', () => requestClose(shadow));
    host.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !(window.Swal && window.Swal.isVisible())) requestClose(shadow);
    });
    $('form').addEventListener('submit', (e) => {
      e.preventDefault();
      submit(shadow);
    });
  }

  function focusFirst(shadow) {
    const el = ['clienteId', 'nomeSolicitante', 'emailParaRetorno', 'tipoSolicitacao', 'titulo']
      .map(id => shadow.getElementById(id))
      .find(e => e && !e.hidden && !e.value);
    (el || shadow.getElementById('titulo')).focus();
  }

  function mountChoice(shadow, id, options) {
    const group = shadow.getElementById(id);
    const buttons = [];
    let current = '';

    const paint = () => {
      buttons.forEach(({ btn, value }) => {
        const on = value === current;
        btn.classList.toggle('selected', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
      });
    };

    options.forEach(opt => {
      const value = typeof opt === 'string' ? opt : opt.value;
      const label = typeof opt === 'string' ? opt : opt.label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill';
      btn.textContent = label;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.addEventListener('click', () => {
        current = value;
        paint();
        group.closest('.field')?.classList.remove('invalid');
      });
      group.appendChild(btn);
      buttons.push({ btn, value });
    });

    Object.defineProperty(group, 'value', {
      configurable: true,
      get: () => current,
      set(v) {
        const next = v == null ? '' : String(v);
        current = buttons.some(b => b.value === next) ? next : '';
        paint();
      }
    });

    group.focus = () => {
      (buttons.find(b => b.value === current) || buttons[0])?.btn.focus();
    };
  }

  const backlogName = (id) => BACKLOGS.find(b => b.id === String(id))?.name || '';

  function createLockable(shadow, key) {
    const input = shadow.getElementById(key);
    const chip = shadow.getElementById(`${key}Chip`);
    const text = chip.querySelector('.chip-text');
    const remove = chip.querySelector('.chip-remove');

    const lock = (value) => {
      input.value = value;
      input.hidden = true;
      text.textContent = value;
      chip.hidden = false;
    };
    const unlock = () => {
      chip.hidden = true;
      input.hidden = false;
      input.value = '';
      input.focus();
    };

    input.addEventListener('blur', () => {
      const value = input.value.trim();
      if (value && !validators[key](value)) {
        lock(value);
        setDefault(key, value);
      }
    });
    remove.addEventListener('click', () => {
      unlock();
      setDefault(key, '');
    });
    return { lock };
  }

  const validators = {
    clienteId: (v) => !v ? 'Informe o Cliente ID.' : !/^\d{1,6}$/.test(v) ? 'Use apenas números (até 6 dígitos).' : '',
    nomeSolicitante: (v) => !v ? 'Informe o nome do solicitante.' : '',
    emailParaRetorno: (v) => !v ? 'Informe o e-mail para retorno.' : !/^\S+@\S+\.\S+$/.test(v) ? 'Informe um e-mail válido.' : '',
    tipoSolicitacao: (v) => !v ? 'Selecione o tipo.' : '',
    titulo: (v) => !v ? 'Informe o título.' : v.length > MAX_TITULO ? `Use no máximo ${MAX_TITULO} caracteres.` : '',
    descricao: (v) => !v ? 'Descreva a solicitação.' : '',
    classificacao: (v) => !v ? 'Selecione a classificação.' : '',
    criticidade: (v) => !v ? 'Selecione a criticidade.' : '',
    statusForm: (v) => !v ? 'Selecione o status.' : '',
    sistemaId: (v) => backlogName(v) ? '' : 'Selecione o backlog.'
  };

  function readForm(shadow) {
    const v = (id) => shadow.getElementById(id).value.trim();
    return {
      sistemaId: v('sistemaId'),
      clienteId: v('clienteId'),
      nomeSolicitante: v('nomeSolicitante'),
      tipoSolicitacao: v('tipoSolicitacao'),
      versaoSolicitacao: '',
      emailParaRetorno: v('emailParaRetorno'),
      emailParaRetornoPrestador: '',
      titulo: v('titulo'),
      descricaoSolicitacao: shadow.getElementById('descricao').value.trim(),
      comentarioSCI: '',
      empresa: '',
      referencia: '',
      classificacao: v('classificacao'),
      criticidade: v('criticidade'),
      statusForm: v('statusForm')
    };
  }

  function validate(shadow) {
    let first = null;
    Object.keys(validators).forEach(id => {
      const el = shadow.getElementById(id);
      const message = validators[id](el.value.trim());
      const field = el.closest('.field');
      field.classList.toggle('invalid', !!message);
      field.querySelector('.error').textContent = message;
      if (message && !first) first = el;
    });
    if (first) {
      if (first.hidden) {
        first.hidden = false;
        first.closest('.field').querySelector('.chip').hidden = true;
      }
      first.focus();
    }
    return !first;
  }

  function isDirty(shadow) {
    return ['titulo', 'descricao'].some(id => shadow.getElementById(id).value.trim());
  }

  function saveDraft(shadow) {
    const v = (id) => shadow.getElementById(id).value;
    draft = {
      sistemaId: v('sistemaId'),
      tipoSolicitacao: v('tipoSolicitacao'), titulo: v('titulo'), descricao: v('descricao'),
      classificacao: v('classificacao'), criticidade: v('criticidade'), statusForm: v('statusForm')
    };
  }

  function closeModal() {
    host?.remove();
    host = null;
  }

  function redirectToBacklog(sistemaId, notice) {
    const id = String(sistemaId || '');
    if (!BACKLOGS.some(b => b.id === id)) return;
    if (notice) {
      try { sessionStorage.setItem('skt-backlog-notice', JSON.stringify({ title: notice })); } catch (e) { /* navegação segue sem o aviso */ }
    }
    location.assign(`${location.origin}/listar/${id}`);
  }

  function showBacklogNotice() {
    let notice = null;
    try {
      const raw = sessionStorage.getItem('skt-backlog-notice');
      if (!raw) return;
      sessionStorage.removeItem('skt-backlog-notice');
      notice = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!notice?.title || !document.body) return;
    // Aviso no canto: o que aconteceu, em uma linha. Some em 8 s (pausa com o mouse em cima).
    const el = document.createElement('div');
    el.id = 'skt-notice';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="skt-notice-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>
      <span class="skt-notice-text"><strong></strong><span>Registrada na Intranet com o mesmo título.</span></span>
      <button type="button" class="skt-notice-close" aria-label="Fechar aviso">${ICON_CLOSE}</button>`;
    el.querySelector('strong').textContent = notice.title;
    const close = () => el.remove();
    el.querySelector('button').addEventListener('click', close);
    let timer = setTimeout(close, 8000);
    el.addEventListener('mouseenter', () => clearTimeout(timer));
    el.addEventListener('mouseleave', () => { timer = setTimeout(close, 3000); });
    document.body.appendChild(el);
  }

  async function requestClose(shadow) {
    if (!isDirty(shadow) || !Dialog) {
      closeModal();
      return;
    }
    const r = await Dialog.fire({
      icon: 'question',
      title: 'Fechar o formulário?',
      text: 'Você pode guardar o que já preencheu para continuar depois nesta página.',
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: 'Guardar e fechar',
      denyButtonText: 'Descartar',
      cancelButtonText: 'Continuar editando',
      denyButtonColor: '#c62828'
    });
    if (r.isConfirmed) {
      saveDraft(shadow);
      closeModal();
    } else if (r.isDenied) {
      draft = null;
      closeModal();
    }
  }

  // ── Envio ───────────────────────────────────────────────────────────────
  async function submit(shadow) {
    if (!validate(shadow)) return;
    const payload = readForm(shadow);

    const confirm = await Dialog.fire({
      icon: 'question',
      title: 'Criar esta solicitação?',
      html: `
        <div class="skt-summary">
          <div><span>Backlog</span><strong>${escapeHtml(backlogName(payload.sistemaId))}</strong></div>
          <div><span>Título</span><strong>${escapeHtml(payload.titulo)}</strong></div>
          <div><span>Cliente</span><strong>${escapeHtml(payload.clienteId)} · ${escapeHtml(payload.nomeSolicitante)}</strong></div>
          <div><span>Tipo</span><strong>${escapeHtml(payload.tipoSolicitacao)}</strong></div>
          <div><span>Classificação</span><strong>${escapeHtml(payload.classificacao)} · ${escapeHtml(payload.criticidade)}</strong></div>
          <div><span>Status</span><strong>${escapeHtml(payload.statusForm)}</strong></div>
        </div>
        <p class="skt-note">A solicitação será registrada na Intranet.</p>`,
      showCancelButton: true,
      confirmButtonText: 'Criar solicitação',
      cancelButtonText: 'Revisar'
    });
    if (!confirm.isConfirmed) return;
    setDefault('sistemaId', payload.sistemaId);

    Dialog.fire({
      title: 'Criando solicitação…',
      html: 'Preenchendo o formulário da Intranet, leva alguns segundos.<br>Se a sessão tiver expirado, uma aba abre para você entrar.',
      allowOutsideClick: false,
      allowEscapeKey: false,
      showConfirmButton: false,
      didOpen: () => window.Swal.showLoading()
    });

    let response;
    try {
      response = await chrome.runtime.sendMessage({ action: Message.requestSubmit, payload });
    } catch (e) {
      await Dialog.fire({
        icon: 'error',
        title: 'Não foi possível enviar',
        text: 'A extensão foi atualizada ou reiniciada. Recarregue esta página e tente novamente.',
        confirmButtonText: 'Entendi'
      });
      return;
    }

    const numero = response?.solicitacaoId ? `nº ${response.solicitacaoId}` : '';

    if (response?.success) {
      draft = null;
      closeModal();
      const title = numero
        ? `Solicitação ${numero} criada${response.manualStep2 ? '' : ' e classificada'}`.replace('  ', ' ')
        : 'Solicitação criada';
      if (response.manualStep2) {
        await Dialog.fire({
          icon: 'info',
          title,
          text: 'Conclua a classificação, a criticidade e o status na aba da Intranet.',
          confirmButtonText: 'Entendi'
        });
        redirectToBacklog(payload.sistemaId);
      } else {
        redirectToBacklog(payload.sistemaId, title);
      }
      return;
    }

    if (response?.partial) {
      draft = null;
      closeModal();
      await Dialog.fire({
        icon: 'warning',
        title: numero ? `Solicitação ${numero} criada, mas não classificada` : 'Solicitação criada, mas não classificada',
        html: `${escapeHtml(response.error)}<br><br>Conclua a classificação na aba da Intranet aberta. <strong>Não envie novamente</strong>, para não duplicar a solicitação.`,
        confirmButtonText: 'Entendi'
      });
      redirectToBacklog(payload.sistemaId);
      return;
    }

    await Dialog.fire({
      icon: 'error',
      title: 'A solicitação não foi concluída',
      html: `${escapeHtml(response?.error || 'Erro inesperado.')}<br><br>Confira a aba da Intranet que ficou aberta antes de tentar novamente, para não duplicar a solicitação.`,
      confirmButtonText: 'Voltar ao formulário'
    });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  // ── Marcação e estilos ──────────────────────────────────────────────────
  const lockable = (id, label, type, placeholder, extra = '') => `
    <div class="field">
      <label for="${id}">${label} <span class="req">*</span></label>
      <input id="${id}" type="${type}" placeholder="${placeholder}" autocomplete="off" ${extra}>
      <div class="chip" id="${id}Chip" hidden data-tip="Valor salvo para as próximas solicitações">
        <span class="chip-text"></span>
        <button type="button" class="chip-remove" aria-label="Alterar ${label}">Alterar</button>
      </div>
      <div class="error"></div>
    </div>`;

  const choice = (id, label) => `
    <div class="field">
      <label id="${id}Label">${label} <span class="req">*</span></label>
      <div class="pills" id="${id}" role="radiogroup" aria-labelledby="${id}Label"></div>
      <div class="error"></div>
    </div>`;

  const MARKUP = `
    <div class="overlay">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="title">
        <div class="header">
          <div>
            <h2 id="title">Nova Solicitação SCI</h2>
            <p>Ao criar, a solicitação é registrada na Intranet da SCI.</p>
          </div>
          <button type="button" class="icon-btn" id="close" aria-label="Fechar">${ICON_CLOSE}</button>
        </div>
        <form id="form" class="body" novalidate>
          <p class="section-title">Destino</p>
          <div class="choices">
            ${choice('sistemaId', 'Backlog')}
          </div>

          <p class="section-title">Solicitante</p>
          <div class="grid">
            ${lockable('clienteId', 'Cliente ID', 'text', 'Ex.: 12345', 'inputmode="numeric" maxlength="6"')}
            ${lockable('nomeSolicitante', 'Nome do solicitante', 'text', 'Nome completo')}
            ${lockable('emailParaRetorno', 'E-mail para retorno', 'email', 'nome@empresa.com.br')}
          </div>
          <p class="hint-line">Cliente, solicitante e e-mail ficam salvos para as próximas solicitações.</p>

          <p class="section-title">Solicitação</p>
          <div class="choices">
            ${choice('tipoSolicitacao', 'Tipo')}
          </div>
          <div class="grid grid-gap">
            <div class="field full">
              <label for="titulo">Título <span class="req">*</span><span class="count" id="tituloCount"></span></label>
              <input id="titulo" type="text" maxlength="${MAX_TITULO}" placeholder="Resumo objetivo da solicitação" autocomplete="off">
              <div class="error"></div>
            </div>
            <div class="field full">
              <label for="descricao">Descrição <span class="req">*</span></label>
              <textarea id="descricao" rows="5" placeholder="Descreva o que precisa ser feito, onde ocorre e o resultado esperado."></textarea>
              <div class="error"></div>
            </div>
          </div>

          <p class="section-title">Classificação</p>
          <div class="choices">
            ${choice('classificacao', 'Classificação')}
            ${choice('criticidade', 'Criticidade')}
            ${choice('statusForm', 'Status')}
          </div>
        </form>
        <div class="footer">
          <button type="button" class="btn btn-secondary" id="cancel">Cancelar</button>
          <button type="submit" form="form" class="btn btn-primary" id="submit">Criar solicitação</button>
        </div>
      </div>
    </div>`;

  const STYLES = `
    :host { all: initial; }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background-color: #cdd5e1; border: 3px solid transparent; border-radius: 999px; background-clip: padding-box; }
    ::-webkit-scrollbar-thumb:hover { background-color: #a9b4c7; }
    @supports not selector(::-webkit-scrollbar) { * { scrollbar-width: thin; scrollbar-color: #cdd5e1 transparent; } }
    * { box-sizing: border-box; font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif; }
    [hidden] { display: none !important; }
    .overlay { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center;
      padding: 16px; background: rgba(15, 23, 42, .5); backdrop-filter: blur(2px); animation: fade .15s ease; }
    @keyframes fade { from { opacity: 0; } }
    @keyframes rise { from { opacity: 0; transform: translateY(10px) scale(.98); } }
    .modal { width: 680px; max-width: 100%; max-height: 92vh; display: flex; flex-direction: column; background: #fff;
      border-radius: 14px; overflow: hidden; color: #1f2a44; box-shadow: 0 24px 64px rgba(15, 23, 42, .35); animation: rise .2s ease; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid #e8ecf3; }
    .header h2 { margin: 0; font-size: 16px; font-weight: 700; }
    .header p { margin: 3px 0 0; font-size: 12.5px; color: #64708a; }
    .icon-btn { border: 0; background: transparent; color: #64708a; cursor: pointer; padding: 4px; border-radius: 6px; display: inline-flex; }
    .icon-btn:hover { background: #f1f4f9; color: #1f2a44; }
    .body { padding: 18px 22px; overflow-y: auto; flex: 1; margin: 0; }
    .section-title { margin: 18px 0 10px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #7b88a3; }
    .section-title:first-child { margin-top: 0; }
    .hint-line { margin: 8px 0 0; font-size: 11.5px; color: #8a96ad; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
    .grid-gap { margin-top: 14px; }
    .choices { display: flex; flex-direction: column; gap: 14px; }
    .grid + .choices { margin-top: 12px; }
    .field { min-width: 0; }
    .field.full { grid-column: 1 / -1; }
    label { display: flex; align-items: baseline; gap: 4px; font-size: 12.5px; font-weight: 600; color: #2b3a5c; margin-bottom: 5px; }
    .req { color: #c62828; }
    .count { margin-left: auto; font-weight: 400; font-size: 11.5px; color: #8a96ad; }
    .count.near { color: #b45309; }
    input, textarea { width: 100%; padding: 9px 11px; font-size: 13px; color: #1f2a44; background: #fff;
      border: 1px solid #d5dbe6; border-radius: 8px; outline: none; transition: border-color .15s, box-shadow .15s; }
    textarea { resize: vertical; line-height: 1.5; min-height: 110px; }
    input:focus, textarea:focus { border-color: #38486c; box-shadow: 0 0 0 3px rgba(56, 72, 108, .12); }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill { padding: 7px 14px; border-radius: 999px; border: 1px solid #d5dbe6; background: #fff; color: #2b3a5c;
      font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
    .pill:hover { border-color: #38486c; }
    .pill.selected { background: #38486c; border-color: #38486c; color: #fff; }
    .pill:focus-visible { outline: 2px solid #38486c; outline-offset: 2px; }
    .field.invalid input, .field.invalid textarea { border-color: #c62828; box-shadow: 0 0 0 3px rgba(198, 40, 40, .1); }
    .field.invalid .pill { border-color: #e7a5a5; }
    .error { display: none; margin-top: 5px; font-size: 11.5px; color: #c62828; }
    .field.invalid .error { display: block; }
    .chip { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 38px; padding: 6px 6px 6px 11px;
      background: #f3f7fd; border: 1px solid #c9d7ee; border-radius: 8px; }
    [data-tip]:hover::after, [data-tip]:focus-visible::after {
      content: attr(data-tip); position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
      max-width: 230px; width: max-content; padding: 6px 10px; background: #1f2a44; color: #fff;
      border-radius: 7px; box-shadow: 0 8px 20px rgba(15, 23, 42, .25); font-size: 12px; font-weight: 400;
      line-height: 1.4; white-space: normal; text-align: center; pointer-events: none; z-index: 10;
    }
    .chip-text { font-size: 13px; font-weight: 600; color: #1f2a44; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .chip-remove { flex-shrink: 0; border: 0; background: transparent; color: #38486c; font-size: 12px; font-weight: 600; padding: 4px 8px; border-radius: 6px; cursor: pointer; }
    .chip-remove:hover { background: #e2eaf7; }
    .footer { display: flex; justify-content: flex-end; gap: 8px; padding: 14px 22px; border-top: 1px solid #e8ecf3; background: #fafbfd; }
    .btn { padding: 9px 18px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid transparent; }
    .btn-secondary { background: #fff; border-color: #d5dbe6; color: #2b3a5c; }
    .btn-secondary:hover { background: #f1f4f9; }
    .btn-primary { background: #38486c; color: #fff; }
    .btn-primary:hover { background: #2a3652; }
    @media (max-width: 620px) { .grid { grid-template-columns: 1fr; } }
  `;

  // ── Inicialização ───────────────────────────────────────────────────────
  injectFloatingButton();
  new MutationObserver(injectFloatingButton).observe(document.body, { childList: true });

  const preset = backlogPresetFromHash();
  if (preset !== null) {
    history.replaceState(null, '', location.pathname + location.search);
    openModal(preset);
  }
  showBacklogNotice();

  function backlogPresetFromHash() {
    const hash = location.hash;
    if (hash !== OPEN_HASH && !hash.startsWith(`${OPEN_HASH}:`)) return null;
    const id = hash.slice(OPEN_HASH.length + 1);
    return BACKLOGS.some(b => b.id === id) ? id : '';
  }
})();
