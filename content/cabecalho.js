/**
 * Cabeçalho do Kanboard (todas as páginas) e seletor de sprint.
 *
 * - O título vira o próprio seletor: "RH NET SOCIAL  [Inovação] ▾". Um clique troca de sprint.
 * - A caixa "Buscar sprint" some quando o título já é o seletor (um controle só); nas telas sem sprint
 *   no título ela vira o botão que abre o painel. Tecla B ou Ctrl+K abrem em qualquer tela.
 * - O painel agrupa as sprints por time (o texto antes do último " - " no nome), com recentes,
 *   times fixados no topo, os produtos que só têm backlog numa lista compacta e busca sem acento.
 * - Indicador "SKT" à direita: mostra que o visual otimizado está ligado; abre um painel com a saída rápida
 *   para o original (recarrega a aba) e o atalho para escolher as telas. Religar fica no popup.
 *
 * Os itens, as rotas e a sprint atual vêm do próprio componente do Kanboard (data-params),
 * então a lista é sempre a mesma que ele mostraria. O componente original fica escondido.
 */
(() => {
  if (window.__sktCabecalho) return;
  window.__sktCabecalho = true;

  const RECENTES = 'sktSprintRecentes';
  const FIXADOS = 'sktTimesFixados';
  const Msg = globalThis.SKTMessage || {};

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // um caractere vira um caractere: as posições batem com o texto original (para o destaque da busca)
  const semAcento = (t) => [...String(t || '')].map((c) => { const n = c.normalize('NFD').replace(/[̀-ͯ]/g, ''); return n.length === 1 ? n : c; }).join('').toLowerCase();
  const frase = (t) => { const s = limpo(t).toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); };

  const TIPOS = [
    { id: 'inovacao', re: /inova/, ico: 'fa-lightbulb-o', ordem: 1 },
    { id: 'manutencao', re: /manuten/, ico: 'fa-wrench', ordem: 2 },
    { id: 'sustentacao', re: /sustenta/, ico: 'fa-shield', ordem: 3 },
    { id: 'refinamento', re: /refina/, ico: 'fa-sliders', ordem: 4 },
    { id: 'ideias', re: /ideia/, ico: 'fa-comments-o', ordem: 5 },
    { id: 'backlog', re: /backlog/, ico: 'fa-inbox', ordem: 6 },
  ];
  const OUTRO = { id: 'outro', ico: 'fa-columns', ordem: 9 };

  const storage = (area) => { try { return chrome.storage?.[area]; } catch { return null; } };
  const ler = async (area, chave, padrao) => {
    try { const r = await storage(area)?.get(chave); return r?.[chave] ?? padrao; } catch { return padrao; }
  };
  const gravar = (area, chave, valor) => { try { storage(area)?.set({ [chave]: valor }); } catch { /* extensão recarregada */ } };

  let dados = null;      // { itens, porId, atual, rota }
  let fixados = [];
  let recentes = [];

  // ---------- dados do componente do Kanboard ----------

  function lerDados(header) {
    const fonte = header.querySelector('[data-params*="boardId"]');
    if (!fonte) return null;
    let p;
    try { p = JSON.parse(fonte.dataset.params); } catch { return null; }
    if (!p?.items) return null;
    const backlog = new Set(String(Array.isArray(p.arr_backlog) ? p.arr_backlog.join(',') : p.arr_backlog || '').split(',').map((s) => s.trim()).filter(Boolean));
    const r = p.redirect || {};
    const rota = (id) => {
      const base = backlog.has(id) ? (r.url_backlog || r.url) : r.url;
      return base ? base.split(r.regex || 'PROJECT_ID').join(id) : `/quadro/${id}`;
    };
    const itens = Object.entries(p.items).map(([id, nome]) => item(id, nome));
    return { itens, porId: new Map(itens.map((i) => [i.id, i])), atual: String(p.active_project || ''), rota, fonte };
  }

  function item(id, nome) {
    const bruto = limpo(nome);
    const s = bruto.replace(/^[★☆➙→⇒➜➔\s]+/u, '');
    const corte = s.lastIndexOf(' - ');
    const time = corte > 0 ? limpo(s.slice(0, corte)) : s;
    const tipoTxt = corte > 0 ? frase(s.slice(corte + 3)) : 'Quadro';
    const tipo = TIPOS.find((t) => t.re.test(semAcento(tipoTxt))) || OUTRO;
    // ★ e ➙ do nome ficam de fora: o tipo já diz o que a sprint é
    return { id: String(id), nome: bruto, time, tipoTxt, tipo, busca: semAcento(`${time} ${tipoTxt}`) };
  }

  function times() {
    const mapa = new Map();
    for (const i of dados.itens) {
      if (!mapa.has(i.time)) mapa.set(i.time, []);
      mapa.get(i.time).push(i);
    }
    return [...mapa].map(([nome, itens]) => ({
      nome,
      itens: itens.sort((a, b) => a.tipo.ordem - b.tipo.ordem || a.tipoTxt.localeCompare(b.tipoTxt, 'pt-BR')),
      fixado: fixados.includes(nome),
      atual: itens.some((i) => i.id === dados.atual),
      ativo: itens.some((i) => i.tipo.id !== 'backlog'),
    }));
  }

  // ---------- cabeçalho ----------

  function montar(header) {
    if (header.classList.contains('skt-cab')) return;
    dados = lerDados(header);
    header.classList.add('skt-cab');
    if (!dados) return; // página sem o seletor: só o indicador

    // título = sprint atual, quando o título é mesmo o nome dela
    const atual = dados.porId.get(dados.atual);
    const titulo = header.querySelector('.title-container .title');
    if (atual && titulo && semAcento(limpo(titulo.textContent)).includes(semAcento(atual.time))) {
      titulo.textContent = '';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'skt-cab-sprint';
      b.title = 'Trocar de sprint (B ou Ctrl+K)';
      b.setAttribute('aria-haspopup', 'dialog');
      b.innerHTML = `<span class="skt-cab-time">${esc(atual.time)}</span>`
        + `<span class="skt-cab-tipo"><i class="fa ${atual.tipo.ico}" aria-hidden="true"></i>${esc(atual.tipoTxt)}</span>`
        + '<span class="skt-cab-troca"><span class="skt-cab-troca-txt">Trocar</span><i class="fa fa-chevron-down skt-cab-seta" aria-hidden="true"></i></span>';
      b.addEventListener('click', () => alternar(b));
      titulo.append(b);
    }

    // caixa de busca do Kanboard → botão que abre o painel, só quando o título não é a sprint
    // (Painel de Controle etc.): um único controle para trocar de sprint em cada tela
    const caixa = dados.fonte.closest('.board-selector-container') || dados.fonte.parentElement;
    if (titulo?.querySelector('.skt-cab-sprint')) {
      caixa.classList.add('skt-cab-sem-busca');
      carregarListas();
      descoberta(titulo.querySelector('.skt-cab-sprint'));
      return;
    }
    const busca = document.createElement('button');
    busca.type = 'button';
    busca.className = 'skt-cab-busca';
    busca.setAttribute('aria-haspopup', 'dialog');
    busca.innerHTML = '<i class="fa fa-search" aria-hidden="true"></i><span>Buscar sprint</span><kbd>B</kbd>';
    busca.addEventListener('click', () => alternar(busca));
    caixa.append(busca);
    carregarListas();
  }

  function carregarListas() {
    Promise.all([ler('sync', FIXADOS, []), ler('local', RECENTES, [])]).then(([f, r]) => {
      fixados = Array.isArray(f) ? f : [];
      recentes = (Array.isArray(r) ? r : []).filter((id) => dados.porId.has(id));
      if (dados.porId.has(dados.atual)) {
        recentes = [dados.atual, ...recentes.filter((id) => id !== dados.atual)].slice(0, 8);
        gravar('local', RECENTES, recentes);
      }
    });
  }

  /**
   * O título nunca foi clicável no Kanboard: nas primeiras visitas (até a pessoa usar o seletor
   * ou fechar o aviso, no máximo 3 páginas) o título pulsa de leve e um balão explica onde trocar.
   */
  const DICA = 'sktSeletorDica';
  let balao = null;

  async function descoberta(botao) {
    const d = await ler('local', DICA, {});
    if (d?.usado || (d?.vistas || 0) >= 3) return;
    gravar('local', DICA, { vistas: (d?.vistas || 0) + 1 });
    botao.classList.add('skt-cab-novo');
    balao = document.createElement('div');
    balao.className = 'skt-cab-balao';
    balao.setAttribute('role', 'status');
    balao.innerHTML = '<span><strong>Novo:</strong> clique no nome da sprint para trocar de sprint</span><kbd>B</kbd>'
      + '<button type="button" class="skt-cab-balao-x" aria-label="Entendi, fechar aviso"><i class="fa fa-times" aria-hidden="true"></i></button>';
    balao.querySelector('button').addEventListener('click', () => dispensar(true));
    document.body.append(balao);
    const pos = () => {
      if (!balao) return;
      const r = botao.getBoundingClientRect();
      balao.style.left = `${Math.max(12, r.left)}px`;
      balao.style.top = `${r.bottom + 10}px`;
      balao.style.setProperty('--skt-seta-x', `${Math.min(r.width - 24, 40)}px`);
    };
    pos();
    addEventListener('resize', pos, { passive: true });
    requestAnimationFrame(() => balao?.classList.add('skt-cab-balao-on'));
    setTimeout(() => dispensar(false), 9000);
  }

  function dispensar(usado) {
    document.querySelector('.skt-cab-novo')?.classList.remove('skt-cab-novo');
    if (usado) gravar('local', DICA, { usado: true });
    if (!balao) return;
    const b = balao; balao = null;
    b.classList.remove('skt-cab-balao-on');
    setTimeout(() => b.remove(), 200);
  }

  /**
   * Líder da sprint: o Kanboard esconde num ⓘ com dica. Vira uma etiqueta à vista ao lado do seletor
   * (iniciais + nome curto; o nome completo na dica). Se a dica tiver outra coisa, o ⓘ fica.
   */
  function lider(header) {
    const dica = header.querySelector('.title-container .tooltip');
    if (!dica || dica.dataset.sktLider) return;
    dica.dataset.sktLider = '1';
    const tpl = dica.querySelector('script[type="text/template"]')?.textContent || '';
    const m = /L[ií]der da sprint:\s*<strong>([^<]+)<\/strong>/i.exec(tpl);
    const resto = m ? limpo(tpl.replace(m[0], '').replace(/<[^>]+>/g, ' ')) : 'x';
    // a dica tem outra coisa: o ⓘ (escondido desde a 1ª pintura pelo CSS) volta
    if (!m || resto) { dica.classList.add('skt-mostrar'); return; }
    const nome = limpo(m[1]);
    const partes = nome.split(' ').filter((w) => w.length > 2 && !/^(de|da|do|dos|das|e)$/i.test(w) && !/\.$/.test(w));
    const curto = partes.slice(0, 2).join(' ') || nome;
    const ini = (partes[0]?.[0] || '') + (partes[partes.length > 1 ? partes.length - 1 : 0]?.[0] || '');
    const chip = document.createElement('span');
    chip.className = 'skt-cab-lider';
    chip.title = `Líder da sprint: ${nome}`;
    chip.innerHTML = `<span class="skt-cab-lider-ini" aria-hidden="true">${esc(ini.toUpperCase())}</span><span class="skt-cab-lider-txt"><small>Líder</small>${esc(curto)}</span>`;
    dica.before(chip);
  }

  // Lista e Visão global aparecem só com o ícone (cabecalho.css): o nome vai para a dica e o leitor de tela
  function visoes() {
    document.querySelectorAll('.project-header .views a.view-listing, .project-header .views a.view-overview').forEach((a) => {
      const nome = limpo(a.textContent);
      if (!nome || a.dataset.sktVisao) return;
      a.dataset.sktVisao = '1';
      a.title = a.classList.contains('view-listing') ? `${nome}: as solicitações em tabela` : `${nome}: resumo da sprint`;
      a.setAttribute('aria-label', nome);
    });
  }

  function indicador(header) {
    const menus = header.querySelector('.menus-container');
    if (!menus || menus.querySelector('.skt-cab-ind')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'skt-cab-ind';
    b.title = 'SCI Kanboard Tools: visual otimizado ligado';
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.innerHTML = '<span class="skt-cab-ponto" aria-hidden="true"></span><strong>SKT</strong><span class="skt-cab-ind-txt">otimizado</span>';
    b.addEventListener('click', () => (selo && !selo.hidden ? fecharSelo() : abrirSelo(b)));
    menus.prepend(b);
  }

  // Filtros padrão › Idade do card: faixa sem nenhum card fica com o contador apagado (o CSS não lê números)
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('.dropdown-menu')) return;
    requestAnimationFrame(() => document.querySelectorAll('#dropdown .card-age-filter-option').forEach((a) => {
      a.classList.toggle('skt-idade-zero', limpo(a.querySelector('.card-age-filter-count')?.textContent) === '0');
    }));
  }, true);

  // ---------- painel do selo: saída rápida para o original ----------
  // Só desliga: no modo original a extensão não injeta nada (nem este selo), então religar fica no popup.

  let selo = null, seloBotao = null;
  const enviar = (msg) => new Promise((ok) => {
    try { chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; ok(r); }); } catch { ok(null); }
  });

  function criarSelo() {
    selo = document.createElement('div');
    selo.className = 'skt-selo';
    selo.setAttribute('role', 'menu');
    selo.setAttribute('aria-label', 'SCI Kanboard Tools');
    selo.hidden = true;
    selo.innerHTML = `
      <div class="skt-selo-topo">
        <span class="skt-cab-ponto" aria-hidden="true"></span>
        <span class="skt-selo-txt"><strong>SCI Kanboard Tools</strong><span data-selo-sub>Visual otimizado</span></span>
      </div>
      <div class="skt-selo-itens">
        <button type="button" role="menuitem" class="skt-selo-item" data-selo="original">
          <i class="fa fa-undo fa-fw" aria-hidden="true"></i>
          <span><strong>Ver o Kanboard original</strong><span>Desliga o visual da extensão e recarrega esta aba</span></span>
        </button>
        <button type="button" role="menuitem" class="skt-selo-item" data-selo="telas">
          <i class="fa fa-sliders fa-fw" aria-hidden="true"></i>
          <span><strong>Escolher telas…</strong><span>Ligar ou desligar cada tela nas configurações</span></span>
        </button>
      </div>
      <p class="skt-selo-rodape" data-selo-rodape><i class="fa fa-info-circle" aria-hidden="true"></i>Para religar: ícone da extensão › Atalhos</p>`;
    selo.addEventListener('click', (e) => {
      const it = e.target.closest('[data-selo]');
      if (!it || it.disabled) return;
      if (it.dataset.selo === 'telas') {
        enviar({ action: Msg.optionsOpen || 'options:open', secao: 'visual' });
        fecharSelo();
      } else voltarOriginal(it);
    });
    selo.addEventListener('keydown', (e) => {
      const itens = [...selo.querySelectorAll('[data-selo]:not(:disabled)')];
      const i = itens.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); fecharSelo(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = itens.length; if (!n) return;
        itens[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n].focus();
      } else if (e.key === 'Tab') fecharSelo();
    });
    document.body.append(selo);
  }

  function posicionarSelo() {
    const r = seloBotao.getBoundingClientRect();
    selo.style.top = `${Math.round(r.bottom + 8)}px`;
    selo.style.right = `${Math.max(8, Math.round(innerWidth - r.right))}px`;
  }

  async function abrirSelo(botao) {
    if (!selo) criarSelo();
    if (typeof fechar === 'function' && painel && !painel.hidden) fechar();
    seloBotao = botao;
    posicionarSelo();
    selo.hidden = false;
    botao.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => selo.classList.add('skt-selo-aberto'));
    selo.querySelector('[data-selo]')?.focus();
    document.addEventListener('pointerdown', foraSelo, true);
    addEventListener('resize', fecharSeloSemFoco);
    // quantas telas estão ligadas (o resto do painel não depende disso)
    const r = await enviar({ action: Msg.visualEstado || 'visual:estado' });
    const areas = r?.cfg?.areas;
    if (areas && selo) {
      const ids = Object.keys(areas), n = ids.filter((k) => areas[k]).length;
      selo.querySelector('[data-selo-sub]').textContent = n === ids.length
        ? `Visual otimizado · todas as ${ids.length} telas`
        : `Visual otimizado · ${n} de ${ids.length} telas`;
    }
  }

  function fecharSelo(focarBotao = false) {
    if (!selo || selo.hidden) return;
    selo.classList.remove('skt-selo-aberto');
    selo.hidden = true;
    seloBotao?.setAttribute('aria-expanded', 'false');
    if (focarBotao) seloBotao?.focus();
    document.removeEventListener('pointerdown', foraSelo, true);
    removeEventListener('resize', fecharSeloSemFoco);
  }
  const fecharSeloSemFoco = () => fecharSelo();
  const foraSelo = (e) => { if (!selo.contains(e.target) && !seloBotao?.contains(e.target)) fecharSelo(); };

  async function voltarOriginal(item) {
    selo.querySelectorAll('[data-selo]').forEach((x) => { x.disabled = true; });
    const titulo = item.querySelector('strong');
    titulo.textContent = 'Voltando ao original…';
    const estado = await enviar({ action: Msg.visualEstado || 'visual:estado' });
    const r = await enviar({ action: Msg.visualSalvar || 'visual:salvar', cfg: { ...(estado?.cfg || {}), otimizado: false } });
    if (!r || r.erro) {
      titulo.textContent = 'Não deu para desligar agora';
      item.querySelector('strong + span').textContent = 'Recarregue a extensão ou use o ícone dela';
      selo.querySelectorAll('[data-selo]').forEach((x) => { x.disabled = false; });
      return;
    }
    location.reload(); // as outras abas abertas ficam como estão (o popup avisa e oferece recarregar)
  }

  // ---------- painel ----------

  let painel = null, campo = null, corpo = null, ancora = null, ativo = -1;

  function criarPainel() {
    painel = document.createElement('div');
    painel.className = 'skt-sp';
    painel.setAttribute('role', 'dialog');
    painel.setAttribute('aria-label', 'Trocar de sprint');
    painel.hidden = true;
    painel.innerHTML = `
      <div class="skt-sp-busca">
        <i class="fa fa-search" aria-hidden="true"></i>
        <input type="text" autocomplete="off" spellcheck="false" placeholder="Buscar time ou sprint" aria-label="Buscar time ou sprint" role="combobox" aria-expanded="true" aria-controls="skt-sp-lista">
        <kbd>Esc</kbd>
      </div>
      <div class="skt-sp-corpo" id="skt-sp-lista" role="listbox"></div>
      <div class="skt-sp-rodape">
        <span><kbd>↑</kbd><kbd>↓</kbd> navegar</span>
        <span><kbd>Enter</kbd> abrir</span>
        <span><kbd>Ctrl</kbd>+<kbd>Enter</kbd> nova aba</span>
        <span><kbd>B</kbd> abre de qualquer tela</span>
        <span class="skt-sp-dica"><i class="fa fa-thumb-tack" aria-hidden="true"></i> fixa o time no topo</span>
      </div>`;
    campo = painel.querySelector('input');
    corpo = painel.querySelector('.skt-sp-corpo');
    document.body.append(painel);

    campo.addEventListener('input', () => desenhar());
    campo.addEventListener('keydown', teclas);
    corpo.addEventListener('mousemove', (e) => {
      const a = e.target.closest('.skt-sp-item');
      if (a) marcar(itensVisiveis().indexOf(a), false);
    });
    corpo.addEventListener('click', (e) => {
      const pino = e.target.closest('.skt-sp-pino');
      if (pino) { e.preventDefault(); fixar(pino.dataset.time); return; }
      const a = e.target.closest('.skt-sp-item');
      if (a && !(e.ctrlKey || e.metaKey || e.shiftKey)) fechar();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!painel.hidden && !painel.contains(e.target) && !ancora?.contains(e.target)) fechar();
    }, true);
    addEventListener('resize', () => { if (!painel.hidden) posicionar(); }, { passive: true });
  }

  function alternar(botao) {
    if (painel && !painel.hidden) { fechar(); return; }
    abrir(botao);
  }

  function abrir(botao) {
    if (!dados) return;
    fecharSelo();
    dispensar(true);
    if (!painel) criarPainel();
    ancora = botao || document.querySelector('header .skt-cab-sprint, header .skt-cab-busca');
    document.querySelectorAll('header .skt-cab-sprint, header .skt-cab-busca').forEach((b) => b.setAttribute('aria-expanded', String(b === ancora)));
    campo.value = '';
    painel.hidden = false;
    desenhar();
    posicionar();
    requestAnimationFrame(() => painel.classList.add('skt-sp-aberto'));
    campo.focus({ preventScroll: true });
  }

  function fechar() {
    if (!painel || painel.hidden) return;
    painel.hidden = true;
    painel.classList.remove('skt-sp-aberto');
    document.querySelectorAll('header [aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    ancora?.focus({ preventScroll: true });
  }

  function posicionar() {
    const r = (ancora || document.querySelector('header')).getBoundingClientRect();
    const larg = Math.min(720, innerWidth - 24);
    painel.style.width = `${larg}px`;
    const esquerda = Math.max(12, Math.min(r.left, innerWidth - larg - 12));
    painel.style.left = `${esquerda}px`;
    const topo = (document.querySelector('header')?.getBoundingClientRect().bottom || r.bottom) + 8;
    painel.style.top = `${topo}px`;
    painel.style.maxHeight = `${innerHeight - topo - 16}px`;
  }

  function fixar(nome) {
    fixados = fixados.includes(nome) ? fixados.filter((n) => n !== nome) : [...fixados, nome];
    gravar('sync', FIXADOS, fixados);
    const antes = itensVisiveis()[ativo]?.dataset.id;
    desenhar(antes);
    campo.focus({ preventScroll: true });
  }

  // ---------- desenho ----------

  function realce(texto, termos) {
    if (!termos.length) return esc(texto);
    const base = semAcento(texto);
    const marcas = new Array(texto.length).fill(false);
    for (const t of termos) {
      let i = base.indexOf(t);
      while (i >= 0) { for (let k = i; k < i + t.length; k++) marcas[k] = true; i = base.indexOf(t, i + t.length); }
    }
    let html = '', dentro = false;
    [...texto].forEach((c, i) => {
      if (marcas[i] !== dentro) { html += marcas[i] ? '<mark>' : '</mark>'; dentro = marcas[i]; }
      html += esc(c);
    });
    return dentro ? `${html}</mark>` : html;
  }

  function linha(i, termos, { mostrarTime = false, compacto = false } = {}) {
    const atual = i.id === dados.atual;
    const rotulo = compacto ? i.time : i.tipoTxt;
    return `<a class="skt-sp-item${compacto ? ' skt-sp-item-mini' : ''}${atual ? ' skt-sp-atual' : ''}" href="${esc(dados.rota(i.id))}" data-id="${esc(i.id)}" role="option" tabindex="-1" title="${esc(`${i.time} · ${i.tipoTxt}`)}"${atual ? ' aria-current="page"' : ''}>`
      + `<i class="fa fa-fw ${i.tipo.ico}" aria-hidden="true"></i>`
      + `<span class="skt-sp-rot">${mostrarTime ? `<span class="skt-sp-rot-time">${realce(i.time, termos)}</span> ` : ''}${realce(rotulo, termos)}</span>`
      + (atual ? '<span class="skt-sp-tag">atual</span>' : '')
      + '</a>';
  }

  function cartao(t, termos) {
    return `<section class="skt-sp-time${t.fixado ? ' skt-sp-fixado' : ''}">`
      + `<div class="skt-sp-time-cab"><span class="skt-sp-time-nome">${realce(t.nome, termos)}</span>`
      + `<button type="button" class="skt-sp-pino" data-time="${esc(t.nome)}" title="${t.fixado ? 'Desafixar do topo' : 'Fixar no topo'}" aria-pressed="${t.fixado}"><i class="fa fa-thumb-tack" aria-hidden="true"></i></button></div>`
      + t.itens.map((i) => linha(i, termos)).join('')
      + '</section>';
  }

  const titulo = (txt, n) => `<div class="skt-sp-sec">${esc(txt)}${n != null ? `<span>${n}</span>` : ''}</div>`;

  function desenhar(manterId) {
    const termos = semAcento(limpo(campo.value)).split(' ').filter(Boolean);
    const lista = times();
    let html = '';

    if (termos.length) {
      const achados = lista
        .map((t) => ({ ...t, itens: t.itens.filter((i) => termos.every((x) => i.busca.includes(x))) }))
        .filter((t) => t.itens.length)
        .sort((a, b) => (b.fixado - a.fixado) || (b.atual - a.atual) || a.nome.localeCompare(b.nome, 'pt-BR'));
      html = achados.length
        ? `<div class="skt-sp-grade">${achados.map((t) => cartao(t, termos)).join('')}</div>`
        : `<div class="skt-sp-vazio">Nenhuma sprint para “${esc(limpo(campo.value))}”.</div>`;
    } else {
      const rec = recentes.filter((id) => id !== dados.atual).map((id) => dados.porId.get(id)).filter(Boolean).slice(0, 4);
      if (rec.length) html += titulo('Recentes') + `<div class="skt-sp-recentes">${rec.map((i) => linha(i, [], { mostrarTime: true })).join('')}</div>`;

      const cartoes = lista.filter((t) => t.fixado || t.ativo || t.atual)
        .sort((a, b) => (b.fixado - a.fixado) || (b.atual - a.atual) || (b.itens.length - a.itens.length) || a.nome.localeCompare(b.nome, 'pt-BR'));
      const soBacklog = lista.filter((t) => !cartoes.includes(t)).flatMap((t) => t.itens)
        .sort((a, b) => a.time.localeCompare(b.time, 'pt-BR'));
      if (cartoes.length) html += titulo('Times', cartoes.length) + `<div class="skt-sp-grade">${cartoes.map((t) => cartao(t, [])).join('')}</div>`;
      if (soBacklog.length) html += titulo('Só backlog', soBacklog.length) + `<div class="skt-sp-mini">${soBacklog.map((i) => linha(i, [], { compacto: true })).join('')}</div>`;
    }

    corpo.innerHTML = html;
    const itens = itensVisiveis();
    let alvo = manterId ? itens.findIndex((a) => a.dataset.id === manterId) : -1;
    if (alvo < 0) alvo = termos.length ? 0 : Math.max(0, itens.findIndex((a) => a.dataset.id !== dados.atual));
    marcar(itens.length ? alvo : -1, false);
  }

  const itensVisiveis = () => [...corpo.querySelectorAll('.skt-sp-item')];

  function marcar(i, rolar = true) {
    const itens = itensVisiveis();
    corpo.querySelector('#skt-sp-foco')?.removeAttribute('id');
    corpo.querySelector('.skt-sp-foco')?.classList.remove('skt-sp-foco');
    ativo = i;
    const a = itens[i];
    if (!a) { campo.removeAttribute('aria-activedescendant'); return; }
    a.classList.add('skt-sp-foco');
    a.id = 'skt-sp-foco';
    campo.setAttribute('aria-activedescendant', a.id);
    if (rolar) a.scrollIntoView({ block: 'nearest' });
  }

  function teclas(e) {
    const itens = itensVisiveis();
    if (e.key === 'Escape') { e.preventDefault(); if (campo.value) { campo.value = ''; desenhar(); } else fechar(); return; }
    if (!itens.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      marcar((ativo + d + itens.length) % itens.length);
    } else if (e.key === 'Home' && !campo.value) { e.preventDefault(); marcar(0); }
    else if (e.key === 'End' && !campo.value) { e.preventDefault(); marcar(itens.length - 1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const a = itens[ativo] || itens[0];
      if (!a) return;
      if (e.ctrlKey || e.metaKey) { window.open(a.href, '_blank'); return; }
      fechar();
      location.assign(a.href);
    }
  }

  // atalhos: B (o mesmo do Kanboard) e Ctrl/⌘+K, fora de campos de texto e sem modal aberto
  addEventListener('keydown', (e) => {
    if (!dados) return;
    const alvo = e.target;
    const digitando = alvo?.isContentEditable || /^(input|textarea|select)$/i.test(alvo?.tagName || '');
    const k = e.key?.toLowerCase();
    const ctrlK = k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    const soB = k === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey && !digitando;
    if (!ctrlK && !soB) return;
    if (painel && !painel.hidden && painel.contains(alvo)) return;
    if (document.querySelector('#modal-overlay')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    abrir();
  }, true);

  // ---------- início: monta assim que o cabeçalho termina de chegar (antes da 1ª pintura) ----------

  function tentar() {
    const header = document.querySelector('body > header, header');
    if (!header || !header.querySelector('.menus-container')) return false;
    indicador(header);
    lider(header);
    montar(header);
    return true;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', visoes, { once: true });
  else visoes();

  /**
   * "Nova solicitação" (criado por request.js, solto no body) passa a morar dentro da barra de cima das
   * telas da sprint: fica exatamente onde o botão desenhado pelo CSS estava, sem medir nada (medir cedo
   * demais, com a barra ainda montando, fazia o botão subir alguns pixels e depois voltar).
   */
  function fabNaBarra() {
    const fab = document.getElementById('skt-request-fab');
    const barra = document.querySelector('.page .project-header');
    if (!fab || !barra) return !!fab && document.readyState !== 'loading';
    if (fab.parentElement !== barra) barra.append(fab);
    return true;
  }
  if (!fabNaBarra()) {
    const obsFab = new MutationObserver(() => { if (fabNaBarra()) obsFab.disconnect(); });
    obsFab.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obsFab.disconnect(), 15000);
  }

  if (!tentar()) {
    const obs = new MutationObserver(() => { if (tentar()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => { obs.disconnect(); tentar(); }, { once: true });
  }
})();
