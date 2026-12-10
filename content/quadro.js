/**
 * Quadro (board) do Kanboard: só o lado de fora dos cards. O visual está em content/quadro.css.
 *
 * Aqui:
 * - mede onde o quadro começa (abaixo das barras fixas) e a altura do cabeçalho das colunas,
 *   para o quadro caber exatamente na tela;
 * - marca as colunas sem nenhum card (.skt-col-vazia: no rodapé elas viram um tracinho);
 * - barra de navegação no rodapé: ‹ › por coluna, uma pílula por coluna (acesa quando está na tela,
 *   clique leva até ela), centralizada;
 * - na barra de cima: o botão "Exibição" (roda do mouse para os lados;
 *   preferências guardadas) e o botão Nova solicitação;
 * - setas ← → do teclado, arrastar o fundo e a roda do mouse sobre os títulos também andam para os lados;
 * - sombras nas bordas quando há mais colunas fora da tela;
 * - quando o Kanboard redesenha o quadro (mudança de outra pessoa), a posição de rolagem volta para onde estava.
 */
(() => {
  if (window.__sktQuadro) return;
  window.__sktQuadro = true;

  const PREF_RODA = 'sktQuadroRoda';  // true = roda do mouse anda para os lados no quadro
  let rodaLivre = false;
  // <html> pode ainda não existir no início (document_start): sempre pego na hora
  const R = () => document.documentElement;
  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const frase = (t) => { const x = limpo(t).toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };

  try {
    chrome.storage?.sync?.get(PREF_RODA).then((r) => { rodaLivre = !!r?.[PREF_RODA]; if (typeof desenharPainel === 'function') desenharPainel(); }).catch(() => {});
    // trocado nas configurações (ou em outra aba): vale na hora
    chrome.storage?.onChanged?.addListener((ch, area) => {
      if (area !== 'sync' || !ch[PREF_RODA]) return;
      rodaLivre = !!ch[PREF_RODA].newValue;
      if (typeof desenharPainel === 'function') desenharPainel();
    });
  } catch { /* extensão recarregada */ }

  let bordaE = null, bordaD = null;
  let memoria = { x: 0, colunas: {} };
  let ligadoEm = null;

  const container = () => document.querySelector('#board-container');
  const quadro = () => document.querySelector('#board-container #board');

  // ---------- medidas ----------

  function medir() {
    const c = container();
    if (!c) return;
    const barra = document.querySelector('.page > #main > .project-header, .page > .project-header, .project-header');
    // o CSS já parte de 127px (barra de cima com altura fixa); só corrige se a página for diferente
    const topo = barra ? Math.round(barra.getBoundingClientRect().bottom) : 127;
    if (topo !== 127) R().style.setProperty('--skt-quadro-topo', `${Math.max(0, topo)}px`);
    else R().style.removeProperty('--skt-quadro-topo');
    const cab = c.querySelector('#board tr[class*="board-swimlane-columns"]');
    const h = cab ? Math.round(cab.getBoundingClientRect().height) : 54;
    if (h !== 54) R().style.setProperty('--skt-col-cab', `${h}px`); else R().style.removeProperty('--skt-col-cab');
    bordas();
  }

  // ---------- colunas vazias ----------

  function marcar() {
    const b = quadro();
    if (!b) return;
    const cabecalhos = [...b.querySelectorAll('tr[class*="board-swimlane-columns"]')];
    const raias = [...b.querySelectorAll('tr.board-swimlane')];
    const primeira = cabecalhos[0];
    if (!primeira) return;
    const n = primeira.children.length;
    let vazias = 0;
    for (let i = 0; i < n; i++) {
      const ths = cabecalhos.map((tr) => tr.children[i]).filter(Boolean);
      const tds = raias.map((tr) => tr.children[i]).filter(Boolean);
      const recolhidaNoKanboard = ths.some((th) => th.classList.contains('board-column-header-collapsed'));
      // .task-board e não .draggable-item: card finalizado não arrasta, mas a coluna não está vazia
      const vazia = !recolhidaNoKanboard && !tds.some((td) => td.querySelector('.task-board'));
      const titulo = limpo(ths[0]?.querySelector('.board-column-title')?.textContent);
      ths.forEach((th) => {
        th.classList.toggle('skt-col-vazia', vazia);
      });
      tds.forEach((td) => {
        td.classList.toggle('skt-col-vazia', vazia);
      });
      if (vazia) vazias++;
    }
    contar();
  }

  // ---------- barra de navegação ----------

  let doca = null, trilho = null, setaE = null, setaD = null, botaoExib = null;
  let colunas = []; // [{ th, titulo, n, vazia }]

  function colunasDoQuadro() {
    const cab = quadro()?.querySelector('tr[class*="board-swimlane-columns"]');
    if (!cab) return [];
    return [...cab.children].map((th, i) => {
      const titulo = limpo(th.querySelector('.board-column-title')?.textContent) || `Coluna ${i + 1}`;
      const txt = limpo(th.querySelector('.task-count')?.textContent);
      const tds = [...quadro().querySelectorAll('tr.board-swimlane')].map((tr) => tr.children[i]).filter(Boolean);
      const n = /^\d+$/.test(txt) ? +txt : tds.reduce((t, td) => t + td.querySelectorAll('.task-board').length, 0);
      return { th, titulo, n, vazia: th.classList.contains('skt-col-vazia'), recolhida: th.classList.contains('board-column-header-collapsed') };
    });
  }

  function criarDoca() {
    doca = document.createElement('nav');
    doca.className = 'skt-doca';
    doca.setAttribute('aria-label', 'Navegar entre as colunas');
    doca.innerHTML = '<div class="skt-doca-nav">'
      + '<button type="button" class="skt-doca-seta" data-ir="-1" title="Colunas anteriores (←)" aria-label="Colunas anteriores"><i class="fa fa-chevron-left" aria-hidden="true"></i></button>'
      + '<div class="skt-doca-trilho"></div>'
      + '<button type="button" class="skt-doca-seta" data-ir="1" title="Próximas colunas (→)" aria-label="Próximas colunas"><i class="fa fa-chevron-right" aria-hidden="true"></i></button>'
      + '</div>';
    trilho = doca.querySelector('.skt-doca-trilho');
    [setaE, setaD] = doca.querySelectorAll('.skt-doca-seta');
    doca.addEventListener('click', (e) => {
      const seta = e.target.closest('[data-ir]');
      if (seta) { andar(+seta.dataset.ir); return; }
      const col = e.target.closest('[data-col]');
      if (col) irPara(colunas[+col.dataset.col]?.th);
    });
    document.body.append(doca);
  }

  /**
   * Barra de cima do quadro (a do Kanboard, com Visão global / Quadro / Lista e o filtro):
   * ganha o interruptor "Rolar para os lados" ao lado das visões, e recebe à direita o botão
   * Nova solicitação (content/request.css o deixa fixo; aqui só a posição e o espaço).
   */
  function barraDeCima() {
    const barra = document.querySelector('.project-header');
    if (!barra) return null;
    barra.classList.add('skt-quadro-barra');
    if (!botaoExib || !barra.contains(botaoExib)) {
      // um interruptor direto na barra (sem painel): o que faz está escrito nele, um clique liga ou desliga
      botaoExib = document.createElement('button');
      botaoExib.type = 'button';
      botaoExib.className = 'skt-barra-roda';
      botaoExib.setAttribute('role', 'switch');
      botaoExib.innerHTML = '<i class="fa fa-arrows-h" aria-hidden="true"></i><span class="skt-barra-roda-txt">Rolar para os lados</span><span class="skt-barra-roda-chave" aria-hidden="true"></span>';
      botaoExib.addEventListener('click', () => definirRoda(!rodaLivre));
      const visoes = barra.querySelector('.views-switcher-component');
      if (visoes) visoes.after(botaoExib); else barra.append(botaoExib);
    }
    desenharPainel();
    return barra;
  }

  /** Estado do interruptor "Rolar para os lados" (nome mantido: é chamado quando a preferência muda). */
  function desenharPainel() {
    if (!botaoExib) return;
    botaoExib.setAttribute('aria-checked', String(rodaLivre));
    botaoExib.title = rodaLivre
      ? 'Ligado: girar a roda do mouse anda pelo quadro na horizontal (dentro de uma coluna com mais cards, rola a coluna primeiro). Clique para desligar.'
      : 'Desligado: a roda do mouse só rola as colunas. Clique para a roda andar pelo quadro na horizontal.';
  }

  function definirRoda(livre) {
    rodaLivre = livre;
    try { chrome.storage?.sync?.set({ [PREF_RODA]: livre }); } catch { /* extensão recarregada */ }
    desenharPainel();
  }

  function contar() {
    if (!quadro()) return;
    if (!doca) criarDoca();
    colunas = colunasDoQuadro();
    // só redesenha quando algo mudou: recriar as pílulas a cada atualização do Kanboard fazia piscar
    const assinatura = colunas.map((c) => `${c.titulo}|${c.n}|${c.vazia}`).join(';');
    if (trilho.dataset.assinatura !== assinatura) {
      trilho.dataset.assinatura = assinatura;
      trilho.innerHTML = colunas.map((c, i) => (c.vazia
      ? `<button type="button" class="skt-doca-col skt-doca-vazia" data-col="${i}" title="${esc(c.titulo)} (vazia)" aria-label="${esc(c.titulo)}, vazia"></button>`
      : `<button type="button" class="skt-doca-col" data-col="${i}" title="${esc(c.titulo)}" aria-label="${esc(c.titulo)}, ${c.n}"><span class="skt-doca-nome">${esc(frase(c.titulo))}</span><span class="skt-doca-n">${c.n}</span></button>`)).join('');
      desenharPainel();
    }
    barraDeCima();
    compactar();
    visiveis();
  }

  function compactar() {
    if (!doca) return;
    // em degraus: nomes inteiros → nomes curtos → só a contagem
    const transborda = () => trilho.scrollWidth > trilho.clientWidth + 1;
    doca.classList.remove('skt-doca-media', 'skt-doca-compacta');
    if (transborda()) doca.classList.add('skt-doca-media');
    if (transborda()) doca.classList.add('skt-doca-compacta');
  }

  // pílulas acesas = colunas na tela; setas apagadas nas pontas
  function visiveis() {
    const c = container();
    if (!c || !doca) return;
    const r = c.getBoundingClientRect();
    let primeira = null;
    trilho.querySelectorAll('[data-col]').forEach((b) => {
      const th = colunas[+b.dataset.col]?.th;
      if (!th) return;
      const t = th.getBoundingClientRect();
      const dentro = Math.min(t.right, r.right) - Math.max(t.left, r.left);
      const on = dentro > Math.min(t.width, 80) * 0.6;
      b.classList.toggle('skt-visivel', on);
      if (on && !primeira) primeira = b;
    });
    const max = c.scrollWidth - c.clientWidth;
    setaE.disabled = c.scrollLeft <= 2;
    setaD.disabled = max - c.scrollLeft <= 2;
    // a pílula da 1ª coluna na tela fica à vista no trilho, se ele rolar
    if (primeira && trilho.scrollWidth > trilho.clientWidth) {
      const pr = primeira.getBoundingClientRect(), tr = trilho.getBoundingClientRect();
      if (pr.left < tr.left || pr.right > tr.right) trilho.scrollLeft += pr.left - tr.left - 12;
    }
  }

  // ---------- andar entre colunas ----------

  const inicios = () => {
    const c = container();
    const base = c.getBoundingClientRect().left - c.scrollLeft;
    return colunas.map((col, i) => (i === 0 ? 0 : Math.max(0, Math.round(col.th.getBoundingClientRect().left - base - 10))));
  };

  function irPara(th) {
    const c = container();
    if (!c || !th) return;
    const alvo = c.scrollLeft + th.getBoundingClientRect().left - c.getBoundingClientRect().left - 10;
    c.scrollTo({ left: Math.max(0, alvo), behavior: suave() });
  }

  // uma "página" de colunas para o lado, parando sempre no começo de uma coluna
  function andar(dir) {
    const c = container();
    if (!c) return;
    const xs = [...new Set(inicios())].sort((a, b) => a - b);
    const atual = c.scrollLeft, pagina = c.clientWidth * 0.85;
    let alvo;
    if (dir > 0) {
      const cabem = xs.filter((x) => x > atual + 4 && x <= atual + pagina);
      alvo = cabem.length ? cabem[cabem.length - 1] : xs.find((x) => x > atual + 4);
    } else {
      const cabem = xs.filter((x) => x < atual - 4 && x >= atual - pagina);
      alvo = cabem.length ? cabem[0] : [...xs].reverse().find((x) => x < atual - 4);
    }
    if (alvo == null) alvo = dir > 0 ? c.scrollWidth : 0;
    c.scrollTo({ left: alvo, behavior: suave() });
  }

  const suave = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

  // ---------- rolagem ----------

  function bordas() {
    const c = container();
    if (!c || !quadro()) return;
    const max = c.scrollWidth - c.clientWidth;
    if (!bordaE) {
      // já nascem no estado certo (sem transição de "acender" na primeira vez)
      bordaE = document.createElement('div'); bordaE.className = `skt-quadro-borda esq${c.scrollLeft > 4 ? ' on' : ''}`;
      bordaD = document.createElement('div'); bordaD.className = `skt-quadro-borda dir${max - c.scrollLeft > 4 ? ' on' : ''}`;
      document.body.append(bordaE, bordaD);
    }
    bordaE.classList.toggle('on', c.scrollLeft > 4);
    bordaD.classList.toggle('on', max - c.scrollLeft > 4);
  }

  const chaveColuna = (lista) => [...(lista.closest('td')?.classList || [])].find((k) => /^board-column-\d+$/.test(k));

  function lembrar() {
    const c = container();
    if (!c) return;
    memoria.x = c.scrollLeft;
    c.querySelectorAll('.board-task-list.board-column-expanded').forEach((l) => {
      const k = chaveColuna(l);
      if (k) memoria.colunas[k] = l.scrollTop;
    });
  }

  /**
   * Coluna com rolagem: o fim esmaece enquanto houver cards abaixo e, nas pontas da coluna, aparecem
   * sozinhos (sem precisar de hover) dois avisos clicáveis: "↑ 8 acima" no alto, depois de descer,
   * e "↓ 12 abaixo" no pé, enquanto houver o que descer. O clique leva ao primeiro / último card.
   * Ficam no td, fora da lista, para não entrarem no arrastar dos cards.
   */
  function esmaecer(lista) {
    const listas = lista ? [lista] : container()?.querySelectorAll('.board-task-list.board-column-expanded') || [];
    listas.forEach((l) => {
      const abaixo = l.scrollHeight - l.clientHeight - l.scrollTop;
      l.classList.toggle('skt-mais-abaixo', abaixo > 2);
      l.classList.toggle('skt-mais-acima', l.scrollTop > 2);
      const td = l.closest('td');
      if (!td) return;
      const rola = l.scrollHeight - l.clientHeight > 40;
      let topo = td.querySelector(':scope > .skt-col-ir.topo');
      let fim = td.querySelector(':scope > .skt-col-ir.fim');
      if (!rola) { topo?.remove(); fim?.remove(); return; }
      if (!topo) {
        topo = aviso(td, 'topo', 'fa-arrow-up', 'Voltar ao primeiro card');
        fim = aviso(td, 'fim', 'fa-arrow-down', 'Ir ao último card');
      }
      // quantos cards estão inteiros fora da área visível, em cima e embaixo
      const r = l.getBoundingClientRect();
      let acima = 0, baixo = 0;
      l.querySelectorAll(':scope > .task-board').forEach((c) => {
        const cr = c.getBoundingClientRect();
        if (cr.bottom <= r.top + 4) acima++;
        else if (cr.top >= r.bottom - 4) baixo++;
      });
      mostrar(topo, l.scrollTop > 60 && acima > 0, `${acima} acima`);
      mostrar(fim, abaixo > 60 && baixo > 0, `${baixo} abaixo`);
    });
  }

  function aviso(td, lado, ico, titulo) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `skt-col-ir ${lado}`;
    b.title = titulo;
    b.hidden = true;
    b.innerHTML = `<i class="fa ${ico}" aria-hidden="true"></i><span></span>`;
    b.addEventListener('click', () => {
      const l = td.querySelector('.board-task-list.board-column-expanded');
      l?.scrollTo({ top: lado === 'topo' ? 0 : l.scrollHeight, behavior: suave() });
    });
    td.append(b);
    return b;
  }

  function mostrar(b, sim, texto) {
    if (b.hidden === !sim && b.lastChild.textContent === texto) return;
    b.hidden = !sim;
    b.lastChild.textContent = texto;
    b.setAttribute('aria-label', `${texto}. ${b.title}`);
  }

  function restaurar() {
    const c = container();
    if (!c) return;
    c.scrollLeft = memoria.x;
    c.querySelectorAll('.board-task-list.board-column-expanded').forEach((l) => {
      const k = chaveColuna(l);
      if (k && memoria.colunas[k]) l.scrollTop = memoria.colunas[k];
    });
  }

  // arrastar o fundo (fora dos cards e dos controles) rola o quadro para os lados
  let engolirClique = false;
  function pan(c) {
    let ini = null;
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.pointerType === 'touch') return;
      if (e.target.closest('.skt-col-ir, .task-board, a, button, input, select, textarea, label, .dropdown, [contenteditable], .ui-sortable-helper')) return;
      // clique na própria barra de rolagem
      const r = c.getBoundingClientRect();
      if (e.clientY > r.top + c.clientHeight || e.clientX > r.left + c.clientWidth) return;
      ini = { x: e.clientX, sl: c.scrollLeft, id: e.pointerId, ativo: false };
    });
    c.addEventListener('pointermove', (e) => {
      if (!ini || e.pointerId !== ini.id) return;
      const dx = e.clientX - ini.x;
      if (!ini.ativo) {
        if (Math.abs(dx) < 4) return;
        ini.ativo = true;
        c.classList.add('skt-quadro-pan');
        try { c.setPointerCapture(e.pointerId); } catch { /* sem captura */ }
        getSelection()?.removeAllRanges();
      }
      c.scrollLeft = ini.sl - dx;
      e.preventDefault();
    });
    const fim = (e) => {
      if (!ini || (e && e.pointerId !== ini.id)) return;
      if (ini.ativo) {
        c.classList.remove('skt-quadro-pan');
        // o clique que encerra o arrasto não deve abrir nada (ele vem logo em seguida, na mesma tarefa)
        engolirClique = true;
        setTimeout(() => { engolirClique = false; }, 0);
      }
      ini = null;
    };
    addEventListener('click', (ev) => { if (engolirClique) { ev.stopPropagation(); ev.preventDefault(); } }, true);
    c.addEventListener('pointerup', fim);
    c.addEventListener('pointercancel', fim);
  }

  // roda do mouse: sobre os títulos das colunas anda para os lados sempre; no resto do quadro só com a
  // opção "Roda do mouse anda para os lados" ligada, e nunca enquanto a coluna embaixo ainda pode rolar
  function rodaLateral(c) {
    c.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const noTitulo = e.target.closest('tr[class*="board-swimlane-columns"]');
      if (!noTitulo) {
        if (!rodaLivre) return;
        const lista = e.target.closest('.board-task-list');
        if (lista) {
          const podeDescer = lista.scrollHeight - lista.clientHeight - lista.scrollTop > 1;
          const podeSubir = lista.scrollTop > 0;
          if ((e.deltaY > 0 && podeDescer) || (e.deltaY < 0 && podeSubir)) return;
        }
      }
      const max = c.scrollWidth - c.clientWidth;
      if (max <= 0) return;
      c.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
  }

  // ---------- ligar no quadro (e religar quando o Kanboard troca o container) ----------

  /**
   * A camada de esqueleto (quadro.css) sai quando tudo já está montado por baixo: depois deste ciclo do
   * script, dois quadros de animação (o navegador desenhou o quadro pronto) e então um fade único.
   * Só a primeira abertura tem fade; um redesenho do Kanboard depois já nasce sem a camada.
   */
  let revelado = false;
  function revelar(c) {
    if (revelado) { c.classList.add('skt-quadro-pronto', 'skt-quadro-limpo'); return; }
    revelado = true;
    esmaecer();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const atual = container() || c;
      atual.classList.add('skt-quadro-pronto');
      R().classList.add('skt-quadro-ok');
      setTimeout(() => (container() || atual).classList.add('skt-quadro-limpo'), 850);
    }));
  }

  function ligar() {
    const c = container();
    if (!c || !c.querySelector('#board')) return;
    if (ligadoEm !== c) {
      ligadoEm = c;
      let quadroPedido = false;
      c.addEventListener('scroll', () => {
        lembrar();
        if (quadroPedido) return;
        quadroPedido = true;
        requestAnimationFrame(() => { quadroPedido = false; bordas(); visiveis(); });
      }, { passive: true });
      c.addEventListener('scroll', (e) => {
        lembrar();
        if (e.target?.classList?.contains('board-task-list')) esmaecer(e.target);
      }, { passive: true, capture: true });
      pan(c);
      rodaLateral(c);
      marcar();
      medir(); // depois de marcar: a altura da linha dos títulos já é a final
      restaurar();
      revelar(c);
    } else {
      marcar();
      medir();
    }
    esmaecer();
    bordas();
  }

  let agendado = false;
  const observador = new MutationObserver((lista) => {
    // arrastando um card (o Kanboard insere a ajuda do arrasto): marca no <html> para o destaque das
    // colunas recolhidas; e nada muda de largura até soltar (senão o destino do card se perde)
    const arrastando = !!document.querySelector('.ui-sortable-helper');
    R().classList.toggle('skt-arrastando', arrastando);
    if (arrastando) return;
    if (!lista.some((m) => m.target.nodeType === 1 && (m.target.closest?.('#board-container, #main, .page') || m.target === document.body))) return;
    if (agendado) return;
    agendado = true;
    queueMicrotask(() => { agendado = false; ligar(); });
  });

  let iniciado = false;
  function iniciar() {
    if (iniciado || !container()?.querySelector('#board')) return;
    iniciado = true;
    ligar();
    observador.observe(document.body, { childList: true, subtree: true });
    // fim do arrasto: remarca (o card pode ter deixado uma coluna vazia ou ocupado uma recolhida)
    document.addEventListener('mouseup', () => setTimeout(() => { R().classList.toggle('skt-arrastando', !!document.querySelector('.ui-sortable-helper')); ligar(); }, 0), true);
    addEventListener('resize', () => { medir(); barraDeCima(); compactar(); visiveis(); esmaecer(); }, { passive: true });
    // ← → andam entre as colunas (fora de campos de texto, sem modal nem menu aberto)
    addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const alvo = e.target;
      if (alvo?.isContentEditable || /^(input|textarea|select)$/i.test(alvo?.tagName || '')) return;
      if (document.querySelector('#modal-overlay, #dropdown, .skt-sp:not([hidden])')) return;
      if (!quadro()) return;
      e.preventDefault();
      andar(e.key === 'ArrowRight' ? 1 : -1);
    });
  }

  // o botão "Exibição" entra assim que a barra de cima chega (antes do quadro inteiro carregar), sem pulo
  const cedo = () => !!(document.querySelector('.project-header .views-switcher-component') && document.querySelector('#board-container') && barraDeCima());
  if (!cedo() && document.readyState === 'loading') {
    const obsCedo = new MutationObserver(() => { if (cedo()) obsCedo.disconnect(); });
    obsCedo.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => obsCedo.disconnect(), { once: true });
  }

  // começa assim que o navegador terminou de ler o quadro (o primeiro elemento depois dele chegou), sem
  // esperar o DOMContentLoaded — que no quadro real vem ~0,5 s depois, quando o quadro já estava na tela
  const quadroLido = () => {
    const c = container();
    if (!c?.querySelector('#board')) return false;
    let n = c;
    while (n && n !== document.body) { if (n.nextSibling) return true; n = n.parentElement; }
    return false;
  };
  if (document.readyState === 'loading') {
    const obsLido = new MutationObserver(() => { if (quadroLido()) { obsLido.disconnect(); iniciar(); } });
    obsLido.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => { obsLido.disconnect(); iniciar(); }, { once: true });
  } else iniciar();
})();
