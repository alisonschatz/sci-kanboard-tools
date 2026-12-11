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
  const MENU_ID = 'skt-request-menu';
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
  /** Rascunho guardado neste navegador (chrome.storage), só do formulário aberto no Kanboard. */
  const DRAFT_KEY = 'kanboardRequestDraft';
  const DRAFT_FIELDS = ['sistemaId', 'tipoSolicitacao', 'titulo', 'descricao', 'classificacao', 'criticidade', 'statusForm'];
  /** Aberto por outra página (painel de erros SQL): valores iniciais e avisos de volta. */
  let ctx = null;
  const NO_KANBOARD = /^kanboard(-hml)?\.sci\.com\.br$/.test(location.hostname); // produção ou homologação

  const ICON_PLUS = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  // ── Botão flutuante ────────────────────────────────────────────────────
  function injectFloatingButton() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    const btn = document.createElement('button');
    btn.id = FAB_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Nova solicitação');
    btn.title = 'Nova Solicitação SCI, registrada na Intranet ao criar';
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', MENU_ID);
    btn.innerHTML = `${ICON_PLUS}<span>Nova solicitação</span>`;
    btn.addEventListener('click', () => toggleMenu());
    document.body.appendChild(btn);

    // A página aberta pode ser de qualquer sprint: o backlog é escolhido ao clicar.
    const menu = document.createElement('div');
    menu.id = MENU_ID;
    menu.hidden = true;
    menu.addEventListener('click', (e) => {
      const config = e.target.closest('[data-config]');
      if (config) {
        toggleMenu(false);
        abrirConfiguracoes(config.dataset.config);
        return;
      }
      const item = e.target.closest('[data-backlog]');
      if (!item) return;
      toggleMenu(false);
      openFromKanboard(item.dataset.backlog);
    });
    menu.addEventListener('keydown', (e) => {
      const itens = [...menu.querySelectorAll('button')];
      const i = itens.indexOf(document.activeElement);
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && itens.length) {
        e.preventDefault();
        itens[(i + (e.key === 'ArrowDown' ? 1 : itens.length - 1)) % itens.length].focus();
      } else if (e.key === 'Escape') {
        toggleMenu(false);
        btn.focus();
      }
    });
    document.body.appendChild(menu);
    document.addEventListener('mousedown', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) toggleMenu(false);
    });
    // Ao rolar, recolhe para o ícone e volta quando a página para.
    let t = null;
    window.addEventListener('scroll', () => {
      btn.classList.add('compact');
      clearTimeout(t);
      t = setTimeout(() => btn.classList.remove('compact'), 700);
    }, { passive: true });
  }

  /** Contas que a Nova solicitação usa: só a presença dos dados salvos (o token é conferido ao abrir). */
  async function contas() {
    let d = {};
    try { d = await chrome.storage.local.get(['kbCreds', 'intranet', 'painelErros']); } catch (e) { /* extensão recarregada */ }
    return {
      kanboard: !!(d.kbCreds?.user && d.kbCreds?.token),
      intranet: !!(d.intranet?.user && d.intranet?.pass),
      painel: !!(d.painelErros?.user && d.painelErros?.pass)
    };
  }

  async function abrirConfiguracoes(secao) {
    try { await chrome.runtime.sendMessage({ action: Message.optionsOpen, secao: secao || 'kanboard' }); } catch (e) { /* extensão recarregada */ }
  }

  const ICON_OK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

  /** Com as contas salvas, os backlogs; sem elas, o estado vazio com o que falta. */
  function montarMenu(menu, c) {
    const pronto = c.kanboard && c.intranet;
    if (pronto) {
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', 'Backlog da nova solicitação');
      menu.classList.remove('vazio');
      menu.innerHTML = `<p class="skt-menu-title">Backlog da solicitação</p>` +
        BACKLOGS.map(b => `<button type="button" role="menuitem" data-backlog="${b.id}">${escapeHtml(b.name)}</button>`).join('');
      return;
    }
    const item = (ok, nome) => `<li class="${ok ? 'ok' : ''}"><span aria-hidden="true">${ok ? ICON_OK : ''}</span>${nome}<em>${ok ? 'conectada' : 'não conectada'}</em></li>`;
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'Nova solicitação indisponível');
    menu.classList.add('vazio');
    menu.innerHTML = `
      <p class="skt-vazio-titulo">Nova solicitação</p>
      <p class="skt-vazio-texto">Disponível com as contas do Kanboard e da Intranet conectadas nas Configurações da extensão.</p>
      <ul class="skt-vazio-contas">${item(c.kanboard, 'Kanboard')}${item(c.intranet, 'Intranet')}</ul>
      <button type="button" class="skt-vazio-botao" data-config="${c.kanboard ? 'intranet' : 'kanboard'}">Conectar contas</button>`;
  }

  async function toggleMenu(aberto) {
    const menu = document.getElementById(MENU_ID);
    const btn = document.getElementById(FAB_ID);
    if (!menu || !btn) return;
    const abrir = aberto ?? menu.hidden;
    if (abrir && host) return;
    if (abrir) montarMenu(menu, await contas());
    menu.hidden = !abrir;
    btn.setAttribute('aria-expanded', abrir ? 'true' : 'false');
    btn.classList.toggle('open', abrir);
    if (abrir) {
      menu.querySelector('button')?.focus();
      // adianta a conferência da conta enquanto a pessoa escolhe o backlog
      if (!menu.classList.contains('vazio')) chrome.runtime.sendMessage({ action: Message.kanboardValidarConta }).catch(() => {});
    }
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (NO_KANBOARD && request?.action === Message.requestOpen) {
      toggleMenu(true);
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
  // ── Rascunho ───────────────────────────────────────────────────────────
  async function loadDraft() {
    try {
      const d = (await chrome.storage.local.get(DRAFT_KEY))[DRAFT_KEY];
      return d && (d.titulo || d.descricao) ? d : null;
    } catch (e) {
      return null;
    }
  }

  async function storeDraft(d) {
    try {
      if (d) await chrome.storage.local.set({ [DRAFT_KEY]: d });
      else await chrome.storage.local.remove(DRAFT_KEY);
    } catch (e) { /* extensão recarregada */ }
  }

  function guardadoHa(ms) {
    const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (min < 1) return 'agora há pouco';
    if (min < 60) return `há ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'ontem' : `há ${d} dias`;
  }

  /**
   * A Nova solicitação depende da conta do Kanboard (é ela que grava a descrição formatada
   * no card). Sem conta, explica e leva às Configurações em vez de abrir o formulário.
   */
  async function garantirConta() {
    let creds = null;
    let intranet = null;
    try { ({ kbCreds: creds, intranet } = await chrome.storage.local.get(['kbCreds', 'intranet'])); } catch (e) { /* extensão recarregada */ }
    if (!creds?.user || !creds?.token) return avisoConta('sem-conta');
    if (!intranet?.user || !intranet?.pass) return avisoConta('sem-intranet');
    let forcar = false;
    for (;;) {
      const r = await conferirConta(forcar);
      if (r?.ok) return true;
      const motivo = r?.motivo || 'sem-conexao';
      if (await avisoConta(motivo) !== 'tentar') return false;
      forcar = true;
    }
  }

  /** Confere no Kanboard; só mostra "Conferindo…" se passar de meio segundo (com o guardado, é na hora). */
  async function conferirConta(forcar) {
    let carregando = false;
    const timer = setTimeout(() => {
      if (!Dialog) return;
      carregando = true;
      Dialog.fire({
        title: 'Conferindo a conta do Kanboard…',
        allowOutsideClick: false, allowEscapeKey: false, showConfirmButton: false,
        didOpen: () => window.Swal.showLoading()
      });
    }, 500);
    let r = null;
    try { r = await chrome.runtime.sendMessage({ action: Message.kanboardValidarConta, forcar }); } catch (e) { /* extensão recarregada */ }
    clearTimeout(timer);
    if (carregando) window.Swal?.close();
    return r;
  }

  const AVISOS_CONTA = {
    'sem-conta': {
      title: 'Conta do Kanboard não conectada',
      texto: 'A Nova solicitação usa a sua conta do Kanboard para deixar a descrição formatada no card. Com o usuário e o token salvos nas Configurações da extensão, ela fica disponível aqui.',
      botao: 'Abrir as Configurações', acao: 'config'
    },
    'sem-intranet': {
      title: 'Acesso à Intranet não configurado',
      texto: 'A Nova solicitação entra na Intranet com o seu usuário e senha. Com eles salvos nas Configurações da extensão, ela fica disponível aqui.',
      botao: 'Abrir as Configurações', acao: 'config', secao: 'intranet'
    },
    'token-invalido': {
      title: 'Token do Kanboard recusado',
      texto: 'O Kanboard não aceitou o usuário e o token salvos nas Configurações. Com um token válido, a Nova solicitação fica disponível aqui.',
      botao: 'Abrir as Configurações', acao: 'config'
    },
    'sem-conexao': {
      title: 'Kanboard sem resposta',
      texto: 'A conta não pôde ser conferida porque o Kanboard não respondeu. Costuma ser a rede ou a VPN.',
      botao: 'Tentar de novo', acao: 'tentar'
    }
  };

  /** Mostra por que o formulário não abriu; devolve 'tentar' quando a pessoa pede para conferir de novo. */
  async function avisoConta(motivo) {
    const a = AVISOS_CONTA[motivo] || AVISOS_CONTA['sem-conexao'];
    if (!Dialog) return false;
    const r = await Dialog.fire({
      icon: motivo === 'sem-conexao' ? 'warning' : 'info',
      title: a.title,
      html: `<p class="skt-note" style="margin:0">${a.texto}</p>`,
      showCancelButton: true,
      confirmButtonText: a.botao,
      cancelButtonText: 'Agora não'
    });
    if (!r.isConfirmed) return false;
    if (a.acao === 'tentar') return 'tentar';
    await abrirConfiguracoes(a.secao);
    return false;
  }

  /** Abre pelo Kanboard: com rascunho guardado, pergunta se reaproveita ou começa do zero. */
  async function openFromKanboard(forcedId) {
    if (host) return;
    if (!(await garantirConta())) return;
    const saved = await loadDraft();
    let rascunho = null;
    if (saved && Dialog) {
      const r = await Dialog.fire({
        icon: 'question',
        title: 'Rascunho guardado',
        html: `<div class="skt-summary"><div><span>Título</span><strong>${escapeHtml(saved.titulo || 'Sem título')}</strong></div>
          ${backlogName(saved.sistemaId) ? `<div><span>Backlog</span><strong>${escapeHtml(backlogName(saved.sistemaId))}</strong></div>` : ''}</div>
          <p class="skt-note">Guardado ${guardadoHa(saved.em || Date.now())} neste navegador.</p>`,
        showDenyButton: true,
        confirmButtonText: 'Usar o rascunho',
        denyButtonText: 'Começar do zero',
        denyButtonColor: '#64708a'
      });
      // o backlog escolhido agora vale mais que o do rascunho
      if (r.isConfirmed) rascunho = forcedId ? { ...saved, sistemaId: forcedId } : saved;
      else if (r.isDenied) await storeDraft(null);
      else return;
    }
    openModal(forcedId, null, rascunho);
  }

  function openModal(forcedId, opts = null, rascunho = null) {
    if (host) return;
    ctx = opts;
    const chosen = BACKLOGS.some(b => b.id === forcedId) ? forcedId : '';
    host = document.createElement('div');
    host.id = HOST_ID;
    // visual otimizado do Kanboard ligado (cabeçalho escuro): o modal acompanha o tema
    if (document.querySelector('header.skt-cab')) host.dataset.tema = 'escuro';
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

    if (ctx) aplicarContexto(shadow);
    else if (rascunho) {
      DRAFT_FIELDS.forEach(id => { if (rascunho[id]) $(id).value = rascunho[id]; });
    }

    getDefaults().then(defaults => {
      LOCKABLE.forEach(key => { if (defaults[key]) locks[key].lock(defaults[key]); });
      if (chosen) $('sistemaId').value = chosen;
      else if (!ctx && !rascunho?.sistemaId && BACKLOGS.some(b => b.id === String(defaults.sistemaId))) {
        $('sistemaId').value = String(defaults.sistemaId);
      }
      // padrões preenchem o que ainda está vazio (um rascunho guardado mantém as escolhas dele)
      Object.entries(PADROES).forEach(([id, valor]) => { if (!$(id).value) $(id).value = valor; });
      // título já com o começo padrão do projeto: "(RH NET Social - " tópico ") " descrição
      if (!$('titulo').value) {
        $('titulo').value = prefixoTitulo($('sistemaId').value);
        $('titulo').dispatchEvent(new Event('input'));
        caretTopico = true;
      }
      updateResumo(shadow);
      mostrarAssinatura(shadow);
      // tudo definido: os detalhes ficam resumidos numa linha; faltando algo, abertos
      setDetalhes(shadow, faltando(shadow).length > 0);
      focusFirst(shadow);
      if (caretTopico) {
        // cursor depois de "(Projeto - ", onde entra o tópico
        const t = $('titulo');
        const pos = t.value.indexOf(' - ') + 3;
        t.focus();
        t.setSelectionRange(pos, pos);
      }
    });

    let caretTopico = false;
    shadow.getElementById('form').addEventListener('change', (e) => {
      // trocar o backlog troca o projeto no começo do título
      if (e.target.id === 'sistemaId') {
        const t = $('titulo');
        const novo = trocarProjetoNoTitulo(t.value, $('sistemaId').value);
        if (novo !== t.value) { t.value = novo; t.dispatchEvent(new Event('input')); }
      }
      updateResumo(shadow);
    });
    $('resumoToggle').addEventListener('click', () => setDetalhes(shadow, $('detalhes').hidden));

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

  /** Preenche com o que veio de quem abriu (painel de erros, backlog técnico): título e descrição. */
  function aplicarContexto(shadow) {
    const $ = (id) => shadow.getElementById(id);
    const v = ctx.valores || {};
    ['titulo', 'descricao'].forEach(id => { if (v[id]) $(id).value = v[id]; });
    if (ctx.origem) {
      $('origin').textContent = ctx.origem;
      $('origin').hidden = false;
      $('subtitle').textContent = ctx.subtitulo || 'Preenchida com o erro. Ao criar, o link do card volta para o painel.';
    }
    $('descricao').rows = 12;
    ctx.inicial = { titulo: $('titulo').value, descricao: $('descricao').value };
  }

  /** Padrões de toda solicitação, no Kanboard e no painel; a pessoa troca em "Alterar". */
  const PADROES = { tipoSolicitacao: 'Ajuste', classificacao: 'Recurso', criticidade: 'Normal', statusForm: 'Pertinente' };
  const NOMES_DETALHE = {
    sistemaId: 'backlog', clienteId: 'cliente', nomeSolicitante: 'solicitante', emailParaRetorno: 'e-mail',
    tipoSolicitacao: 'tipo', classificacao: 'classificação', criticidade: 'criticidade', statusForm: 'status'
  };

  function faltando(shadow) {
    return Object.keys(NOMES_DETALHE).filter(id => validators[id](shadow.getElementById(id).value.trim()));
  }

  function setDetalhes(shadow, aberto) {
    shadow.getElementById('detalhes').hidden = !aberto;
    const t = shadow.getElementById('resumoToggle');
    t.setAttribute('aria-expanded', aberto ? 'true' : 'false');
    t.textContent = aberto ? 'Recolher' : 'Alterar';
  }

  /** Uma linha com o destino, o solicitante e a classificação; o que falta aparece em destaque. */
  function updateResumo(shadow) {
    const v = (id) => shadow.getElementById(id).value.trim();
    const partes = [
      backlogName(v('sistemaId')),
      v('clienteId') && `Cliente ${v('clienteId')}${v('nomeSolicitante') ? ` · ${v('nomeSolicitante')}` : ''}`,
      v('tipoSolicitacao'),
      [v('classificacao'), v('criticidade')].filter(Boolean).join(' · '),
      v('statusForm')
    ].filter(Boolean);
    const falta = faltando(shadow).map(id => NOMES_DETALHE[id]);
    shadow.getElementById('resumoItens').innerHTML =
      (partes.length ? `<span class="resumo-texto">${escapeHtml(partes.join(' · '))}</span>` : '') +
      (falta.length ? `<span class="resumo-falta">Falta definir: ${escapeHtml(falta.join(', '))}</span>` : '');
  }

  /** "(RH NET Social - ) " — o tópico entra entre o traço e o parêntese. */
  function prefixoTitulo(sistemaId) {
    const nome = backlogName(sistemaId);
    return nome ? `(${nome} - ) ` : '';
  }

  function trocarProjetoNoTitulo(titulo, sistemaId) {
    const nome = backlogName(sistemaId);
    if (!nome) return titulo;
    const re = new RegExp(`^\\((${BACKLOGS.map(b => b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(\\s-\\s)`);
    return re.test(titulo) ? titulo.replace(re, `(${nome}$2`) : titulo;
  }

  /** Só o começo padrão, sem tópico nem descrição: conta como título vazio. */
  const tituloVazio = (v) => !v.trim() || /^\([^)]*-\s*\)\s*$/.test(v.trim());

  // ── Assinatura (Configurações › Perfil) ao final da descrição ──────────
  let perfil = { name: '', role: '', sector: '' };
  chrome.storage.local.get('userInfo').then(r => { perfil = r.userInfo || perfil; }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.userInfo) perfil = ch.userInfo.newValue || perfil; });

  function assinatura() {
    const nome = (perfil.name || '').trim();
    if (!nome) return '';
    const d = new Date();
    const data = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const resto = [perfil.sector, perfil.role, data].map(x => (x || '').trim()).filter(Boolean);
    // dois espaços no fim da linha: quebra de linha no markdown
    return `Atenciosamente,  \n**${nome}**  \nFábrica WEB SCI - ${resto.join(' | ')}`;
  }

  /** Assinatura ao final, uma vez só (reenvio depois de erro não duplica). */
  function comAssinatura(texto) {
    const a = assinatura();
    return a && !texto.endsWith(a) ? `${texto}\n\n---\n\n${a}` : texto;
  }

  /**
   * Markdown → texto corrido, legível numa linha só (é assim que a Intranet mostra):
   * sem #, **, crases, cercas de código e linhas de tabela; cada linha vira uma frase.
   * Texto comum, sem markdown, passa quase igual.
   */
  function textoCorrido(md) {
    const frases = [];
    let codigo = null; // linhas do bloco de código aberto
    const frase = (t, titulo = false) => {
      t = t.replace(/\s+/g, ' ').trim();
      if (t) frases.push({ t: /[.:;!?,]$/.test(t) ? t : `${t}.`, titulo });
    };
    for (let linha of String(md).split(/\r?\n/)) {
      linha = linha.trim();
      if (/^(`{3,}|~{3,})/.test(linha)) {
        // bloco de código vira uma frase só (o SQL não ganha pontos no meio)
        if (codigo) { frase(codigo.join(' ')); codigo = null; } else codigo = [];
        continue;
      }
      if (codigo) { codigo.push(linha); continue; }
      // linhas de tabela e separadores ficam só no card
      if (!linha || /^-{3,}$/.test(linha) || /^\|.*\|$/.test(linha)) continue;
      const titulo = /^#{1,6}\s/.test(linha);
      frase(linha
        .replace(/^#{1,6}\s+(.*)$/, '$1:')
        .replace(/^>\s*/, '')
        .replace(/^[*-]\s+/, '')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1: $2')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/`([^`]*)`/g, '$1'), titulo);
    }
    if (codigo) frase(codigo.join(' '));
    // título sem conteúdo depois (seção que era só tabela) sai
    return frases.filter((f, i) => !f.titulo || (frases[i + 1] && !frases[i + 1].titulo)).map(f => f.t).join(' ');
  }

  function mostrarAssinatura(shadow) {
    const nome = (perfil.name || '').trim();
    const el = shadow.getElementById('assinaturaHint');
    el.hidden = !nome;
    if (nome) el.textContent = `A assinatura de ${[nome, perfil.role].filter(Boolean).join(', ')} e a data entram ao final da descrição.`;
  }

  function focusFirst(shadow) {
    const titulo = shadow.getElementById('titulo');
    const el = titulo.value ? null : titulo;
    const alvo = el || (shadow.getElementById('descricao').value ? titulo : shadow.getElementById('descricao'));
    alvo.focus();
    // título longo já preenchido: mostra o começo, não o fim
    if (alvo === titulo && titulo.value) { titulo.setSelectionRange(0, 0); titulo.scrollLeft = 0; }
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
        group.dispatchEvent(new Event('change', { bubbles: true }));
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
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const unlock = () => {
      chip.hidden = true;
      input.hidden = false;
      input.value = '';
      input.focus();
      input.dispatchEvent(new Event('change', { bubbles: true }));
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
    titulo: (v) => tituloVazio(v) ? 'Informe o título.' : v.length > MAX_TITULO ? `Use no máximo ${MAX_TITULO} caracteres.` : '',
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
      // a Intranet junta tudo numa linha: lá vai texto corrido; o markdown vai para o card depois
      descricaoSolicitacao: textoCorrido(comAssinatura(shadow.getElementById('descricao').value.trim())),
      descricaoMarkdown: comAssinatura(shadow.getElementById('descricao').value.trim()),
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
      if (first.closest('#detalhes')) setDetalhes(shadow, true);
      if (first.hidden) {
        first.hidden = false;
        first.closest('.field').querySelector('.chip').hidden = true;
      }
      first.focus();
    }
    return !first;
  }

  function isDirty(shadow) {
    // vindo do painel, só conta o que a pessoa mudou no que veio preenchido
    if (ctx) return ['titulo', 'descricao'].some(id => shadow.getElementById(id).value !== (ctx.inicial?.[id] ?? ''));
    return !tituloVazio(shadow.getElementById('titulo').value) || !!shadow.getElementById('descricao').value.trim();
  }

  function saveDraft(shadow) {
    const v = (id) => shadow.getElementById(id).value;
    const d = { em: Date.now() };
    DRAFT_FIELDS.forEach(id => { d[id] = v(id); });
    return storeDraft(d);
  }

  function closeModal() {
    host?.remove();
    host = null;
    const c = ctx;
    ctx = null;
    if (c && !c.concluido) c.onCancel?.();
  }

  function redirectToBacklog(sistemaId, notice, detalhe = '') {
    const id = String(sistemaId || '');
    if (!BACKLOGS.some(b => b.id === id)) return;
    if (notice) {
      try { sessionStorage.setItem('skt-backlog-notice', JSON.stringify({ title: notice, detalhe })); } catch (e) { /* navegação segue sem o aviso */ }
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
      <span class="skt-notice-text"><strong></strong><span class="skt-notice-detalhe"></span></span>
      <button type="button" class="skt-notice-close" aria-label="Fechar aviso">${ICON_CLOSE}</button>`;
    el.querySelector('strong').textContent = notice.title;
    el.querySelector('.skt-notice-detalhe').textContent = notice.detalhe || 'Registrada na Intranet com o mesmo título.';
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
    if (ctx) {
      // quem abriu (painel, backlog técnico) monta o texto de novo ao reabrir: não há rascunho a guardar
      const r = await Dialog.fire({
        icon: 'question',
        title: 'Descartar as alterações?',
        text: 'Ao abrir de novo, o título e a descrição voltam preenchidos como vieram.',
        showCancelButton: true,
        confirmButtonText: 'Descartar',
        cancelButtonText: 'Continuar editando',
        confirmButtonColor: '#c62828'
      });
      if (r.isConfirmed) closeModal();
      return;
    }
    const r = await Dialog.fire({
      icon: 'question',
      title: 'Fechar o formulário?',
      text: 'O que foi preenchido pode ficar guardado neste navegador e voltar na próxima Nova solicitação.',
      showCancelButton: true,
      showDenyButton: true,
      confirmButtonText: 'Guardar rascunho',
      denyButtonText: 'Descartar',
      cancelButtonText: 'Continuar editando',
      denyButtonColor: '#c62828'
    });
    if (r.isConfirmed) {
      await saveDraft(shadow);
      closeModal();
    } else if (r.isDenied) {
      await storeDraft(null);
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
    if (!ctx) setDefault('sistemaId', payload.sistemaId);
    ctx?.onSubmit?.();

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

    // A Intranet junta a descrição numa linha: a versão formatada vai direto para o card
    // quando ele chegar ao Kanboard.
    let formatada = null;
    if ((response?.success || response?.partial) && response.solicitacaoId) {
      try {
        formatada = await chrome.runtime.sendMessage({
          action: Message.requestDescricaoCard, solicitacaoId: response.solicitacaoId,
          titulo: payload.titulo, descricao: payload.descricaoMarkdown, sistemaId: payload.sistemaId
        });
      } catch (e) { /* extensão recarregada: fica a descrição da Intranet */ }
    }
    const notaFormatada = formatada?.ok && !formatada.semConta
      ? 'A descrição formatada vai para o card assim que ele chegar ao Kanboard.' : '';

    if (response?.success && ctx) {
      const c = ctx;
      c.concluido = true;
      closeModal();
      window.Swal?.close();
      c.onDone?.({ ...response, payload });
      return;
    }

    if (response?.success) {
      storeDraft(null);
      closeModal();
      const title = numero
        ? `Solicitação ${numero} criada${response.manualStep2 ? '' : ' e classificada'}`.replace('  ', ' ')
        : 'Solicitação criada';
      if (response.manualStep2) {
        await Dialog.fire({
          icon: 'info',
          title,
          text: 'A classificação, a criticidade e o status ficaram para concluir na aba da Intranet.',
          confirmButtonText: 'Entendi'
        });
        redirectToBacklog(payload.sistemaId);
      } else {
        redirectToBacklog(payload.sistemaId, title, notaFormatada);
      }
      return;
    }

    if (response?.partial) {
      const c = ctx;
      if (c) c.concluido = true;
      else storeDraft(null);
      closeModal();
      if (c) c.onDone?.({ ...response, payload, manualStep2: true });
      await Dialog.fire({
        icon: 'warning',
        title: numero ? `Solicitação ${numero} criada, mas não classificada` : 'Solicitação criada, mas não classificada',
        html: `${escapeHtml(response.error)}<br><br>Conclua a classificação na aba da Intranet aberta. <strong>Não envie novamente</strong>, para não duplicar a solicitação.`,
        confirmButtonText: 'Entendi'
      });
      if (!c) redirectToBacklog(payload.sistemaId);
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
            <span class="origin" id="origin" hidden></span>
            <h2 id="title">Nova solicitação</h2>
            <p id="subtitle">Registrada na Intranet da SCI ao criar.</p>
          </div>
          <button type="button" class="icon-btn" id="close" aria-label="Fechar">${ICON_CLOSE}</button>
        </div>
        <form id="form" class="body" novalidate>
          <div class="field">
            <label for="titulo">Título <span class="req">*</span><span class="count" id="tituloCount"></span></label>
            <input id="titulo" class="titulo" type="text" maxlength="${MAX_TITULO}" placeholder="Resumo objetivo da solicitação" autocomplete="off">
            <div class="error"></div>
          </div>
          <div class="field">
            <label for="descricao">Descrição <span class="req">*</span></label>
            <textarea id="descricao" rows="8" placeholder="O que precisa ser feito, onde ocorre e o resultado esperado."></textarea>
            <div class="error"></div>
            <p class="hint-line" id="assinaturaHint" hidden></p>
          </div>

          <div class="resumo">
            <div class="resumo-itens" id="resumoItens"></div>
            <button type="button" class="link-btn" id="resumoToggle" aria-expanded="false" aria-controls="detalhes">Alterar</button>
          </div>

          <div id="detalhes" class="detalhes" hidden>
            <div class="choices">
              ${choice('sistemaId', 'Backlog')}
            </div>
            <div class="grid">
              ${lockable('clienteId', 'Cliente ID', 'text', 'Ex.: 12345', 'inputmode="numeric" maxlength="6"')}
              ${lockable('nomeSolicitante', 'Nome do solicitante', 'text', 'Nome completo')}
              ${lockable('emailParaRetorno', 'E-mail para retorno', 'email', 'nome@empresa.com.br')}
            </div>
            <div class="choices">
              ${choice('tipoSolicitacao', 'Tipo')}
              ${choice('classificacao', 'Classificação')}
              ${choice('criticidade', 'Criticidade')}
              ${choice('statusForm', 'Status')}
            </div>
            <p class="hint-line">Cliente, solicitante e e-mail ficam guardados para as próximas solicitações.</p>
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
    .modal { width: 640px; max-width: 100%; max-height: 92vh; display: flex; flex-direction: column; background: #fff;
      border-radius: 14px; overflow: hidden; color: #1f2a44; box-shadow: 0 24px 64px rgba(15, 23, 42, .35); animation: rise .2s ease; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid #e8ecf3; }
    .header h2 { margin: 0; font-size: 16px; font-weight: 700; }
    .origin { display: inline-block; margin-bottom: 6px; padding: 2px 10px; border-radius: 999px; background: #e8ecf4; color: #38486c; font-size: 11.5px; font-weight: 600; }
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
    .body { display: flex; flex-direction: column; gap: 14px; }
    .titulo { font-size: 15px; font-weight: 600; padding: 10px 12px; }
    textarea { min-height: 180px; }
    .resumo { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 10px 9px 12px;
      border: 1px solid #e3e8f0; border-radius: 10px; background: #f8fafc; }
    .resumo-itens { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; font-size: 12.5px; line-height: 1.45; color: #4a5672; }
    .resumo-falta { padding: 2px 8px; border-radius: 999px; background: #fdecec; color: #b42318; font-size: 12px; font-weight: 600; }
    .link-btn { flex-shrink: 0; border: 0; background: transparent; color: #38486c; font-size: 12.5px; font-weight: 700; padding: 6px 8px; border-radius: 6px; cursor: pointer; }
    .link-btn:hover { background: #e9eef6; }
    .link-btn:focus-visible { outline: 2px solid #38486c; outline-offset: 1px; }
    .detalhes { display: flex; flex-direction: column; gap: 14px; padding: 14px; border: 1px solid #e3e8f0; border-radius: 10px; }
    .detalhes .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .detalhes .hint-line { margin: 0; }
    .pill { padding: 6px 12px; }
    @media (max-width: 620px) { .grid, .detalhes .grid { grid-template-columns: 1fr; } }

    /* Tema escuro: com o visual otimizado do Kanboard ligado (cabeçalho escuro na página), o modal usa
       as mesmas cores das barras e do quadro: fundo #161b22, campos #0d1117, bordas #30363d, item
       escolhido #1b2433 e botão principal igual ao "Nova solicitação". */
    :host([data-tema="escuro"]) * { font-family: "Exo 2", 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif; }
    :host([data-tema="escuro"]) ::-webkit-scrollbar-thumb { background-color: rgba(255, 255, 255, .14); }
    :host([data-tema="escuro"]) ::-webkit-scrollbar-thumb:hover { background-color: rgba(255, 255, 255, .28); }
    :host([data-tema="escuro"]) .overlay { background: rgba(1, 4, 9, .72); }
    :host([data-tema="escuro"]) .modal { background: #161b22; color: #e6edf3; border: 1px solid #30363d; border-radius: 12px; box-shadow: 0 24px 64px rgba(0, 0, 0, .6); }
    :host([data-tema="escuro"]) .header { border-bottom-color: #21262d; }
    :host([data-tema="escuro"]) .header h2 { color: #e6edf3; }
    :host([data-tema="escuro"]) .header p, :host([data-tema="escuro"]) .hint-line, :host([data-tema="escuro"]) .count { color: #8b949e; }
    :host([data-tema="escuro"]) .origin { background: #1b2433; color: #cfe3ff; }
    :host([data-tema="escuro"]) .icon-btn { color: #8b949e; }
    :host([data-tema="escuro"]) .icon-btn:hover { background: #21262d; color: #e6edf3; }
    :host([data-tema="escuro"]) .section-title { color: #8b949e; }
    :host([data-tema="escuro"]) label { color: #c9d1d9; }
    :host([data-tema="escuro"]) .req, :host([data-tema="escuro"]) .error { color: #f85149; }
    :host([data-tema="escuro"]) .count.near { color: #d29922; }
    :host([data-tema="escuro"]) input, :host([data-tema="escuro"]) textarea { background: #0d1117; border-color: #30363d; color: #e6edf3; }
    :host([data-tema="escuro"]) input::placeholder, :host([data-tema="escuro"]) textarea::placeholder { color: #6e7681; }
    :host([data-tema="escuro"]) input:focus, :host([data-tema="escuro"]) textarea:focus { border-color: #58a6ff; box-shadow: 0 0 0 3px rgba(88, 166, 255, .18); }
    :host([data-tema="escuro"]) .field.invalid input, :host([data-tema="escuro"]) .field.invalid textarea { border-color: #f85149; box-shadow: 0 0 0 3px rgba(248, 81, 73, .15); }
    :host([data-tema="escuro"]) .pill { background: #0d1117; border-color: #30363d; color: #c9d1d9; }
    :host([data-tema="escuro"]) .pill:hover { border-color: #484f58; color: #fff; }
    :host([data-tema="escuro"]) .pill.selected { background: #1b2433; border-color: rgba(88, 166, 255, .55); color: #cfe3ff; }
    :host([data-tema="escuro"]) .pill:focus-visible { outline-color: #58a6ff; }
    :host([data-tema="escuro"]) .field.invalid .pill { border-color: rgba(248, 81, 73, .6); }
    :host([data-tema="escuro"]) .chip { background: #0d1117; border-color: #30363d; }
    :host([data-tema="escuro"]) .chip-text { color: #e6edf3; }
    :host([data-tema="escuro"]) .chip-remove, :host([data-tema="escuro"]) .link-btn { color: #58a6ff; }
    :host([data-tema="escuro"]) .chip-remove:hover, :host([data-tema="escuro"]) .link-btn:hover { background: #21262d; }
    :host([data-tema="escuro"]) [data-tip]:hover::after, :host([data-tema="escuro"]) [data-tip]:focus-visible::after { background: #0d1117; border: 1px solid #30363d; color: #e6edf3; }
    :host([data-tema="escuro"]) .resumo, :host([data-tema="escuro"]) .detalhes { background: #0d1117; border-color: #21262d; }
    :host([data-tema="escuro"]) .resumo-itens { color: #8b949e; }
    :host([data-tema="escuro"]) .resumo-falta { background: rgba(248, 81, 73, .15); color: #ff7b72; }
    :host([data-tema="escuro"]) .footer { background: #0d1117; border-top-color: #21262d; }
    :host([data-tema="escuro"]) .btn { border-radius: 8px; }
    :host([data-tema="escuro"]) .btn-secondary { background: transparent; border-color: #30363d; color: #c9d1d9; }
    :host([data-tema="escuro"]) .btn-secondary:hover { background: #21262d; color: #fff; }
    :host([data-tema="escuro"]) .btn-primary { background: #2f3d5c; border-color: #3a4b70; color: #fff; }
    :host([data-tema="escuro"]) .btn-primary:hover { background: #3a4b70; }
  `;

  // ── Inicialização ───────────────────────────────────────────────────────
  // Fora do Kanboard (painel de erros SQL), o formulário só abre a pedido da página.
  globalThis.SKTRequest = {
    garantirConta,
    contas,
    abrirConfiguracoes,
    open(opts) {
      if (host) return false;
      openModal(opts?.sistemaId || '', opts);
      return true;
    },
    isOpen: () => !!host
  };

  if (NO_KANBOARD) {
    injectFloatingButton();
    new MutationObserver(injectFloatingButton).observe(document.body, { childList: true });

    const preset = backlogPresetFromHash();
    if (preset !== null) {
      history.replaceState(null, '', location.pathname + location.search);
      openFromKanboard(preset);
    }
    showBacklogNotice();
  }

  function backlogPresetFromHash() {
    const hash = location.hash;
    if (hash !== OPEN_HASH && !hash.startsWith(`${OPEN_HASH}:`)) return null;
    const id = hash.slice(OPEN_HASH.length + 1);
    return BACKLOGS.some(b => b.id === id) ? id : '';
  }
})();
