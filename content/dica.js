/**
 * Dicas (tooltips) do Kanboard no visual da extensão, no lugar da caixinha amarela do navegador.
 * - Qualquer elemento com title passa a mostrar a dica própria: escura, com seta, quebra de linha e
 *   posicionada acima (ou abaixo, sem espaço), sem sair da tela.
 * - Elementos que não tinham dica ganham uma (número do card, categoria, etiquetas, contador e ⋮ das
 *   colunas, menu da conta...), gerada na hora a partir do próprio conteúdo.
 * - Aparece depois de um instante (400 ms); passando de um item para outro, na hora. Some ao sair, clicar,
 *   rolar ou apertar Esc. Também aparece no foco pelo teclado.
 * As dicas do próprio Kanboard que carregam conteúdo (o "50%" dos requisitos etc.) não são tocadas.
 */
(() => {
  if (window.__sktDica) return;
  window.__sktDica = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  /** Dicas para o que não tem title: seletor → texto (a partir do elemento). */
  const FALTANTES = [
    ['.task-board-header .dropdown-menu-link-id', (e) => `Ações do card ${limpo(e.textContent)}`],
    ['.task-board-category', (e) => `Categoria: ${limpo(e.textContent)}\nClique para filtrar o quadro`],
    ['.task-tag', (e) => {
      const t = limpo(e.textContent);
      if (t === 'BLOQUEADO') return 'Card bloqueado\nClique para ver todos os bloqueados';
      return `Etiqueta: ${t}\nClique para filtrar o quadro`;
    }],
    ['#board th .task-count', (e) => `${plural(parseInt(limpo(e.textContent), 10) || 0, 'solicitação', 'solicitações')} nesta coluna`],
    ['#board th .dots-menu', () => 'Opções da coluna'],
    ['header .menus-container .dropdown > a.dropdown-menu', () => 'Sua conta'],
    ['header .menus-container .notification a', () => 'Notificações'],
  ];

  let dica = null, alvo = null, pendente = null, timer = 0, ultimaSaida = 0;

  function criar() {
    dica = document.createElement('div');
    dica.className = 'skt-dica';
    dica.setAttribute('role', 'tooltip');
    dica.id = 'skt-dica';
    dica.innerHTML = '<span class="skt-dica-txt"></span><span class="skt-dica-seta"></span>';
    document.body.append(dica);
  }

  /** Texto da dica do elemento (tira o title, para o navegador não mostrar a dele). */
  function textoDe(el) {
    const t = el.getAttribute('title');
    if (t && t.trim()) {
      el.dataset.sktDica = t.trim();
      el.removeAttribute('title');
      if (!el.getAttribute('aria-label') && !limpo(el.textContent)) el.setAttribute('aria-label', t.trim());
    }
    if (el.dataset.sktDica) return el.dataset.sktDica;
    for (const [sel, fn] of FALTANTES) if (el.matches(sel)) return fn(el);
    return '';
  }

  const FALT_SEL = FALTANTES.map(([s]) => s).join(',');
  function achar(no) {
    if (!(no instanceof Element) || no.closest('.skt-dica, svg title')) return null;
    if (no.closest('.tooltip[data-href]')) return null; // dica com conteúdo do próprio Kanboard
    return no.closest('[title]:not(iframe):not(html):not(body), [data-skt-dica]') || no.closest(FALT_SEL);
  }

  function posicionar() {
    if (!alvo || !dica) return;
    const r = alvo.getBoundingClientRect();
    if (!r.width && !r.height) return esconder();
    const d = dica.getBoundingClientRect();
    const m = 8;
    let acima = r.top - d.height - 8 >= m;
    let top = acima ? r.top - d.height - 8 : r.bottom + 8;
    if (!acima && top + d.height > innerHeight - m) { acima = true; top = Math.max(m, r.top - d.height - 8); }
    const centro = r.left + r.width / 2;
    const left = Math.min(Math.max(m, centro - d.width / 2), innerWidth - d.width - m);
    dica.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    dica.classList.toggle('skt-dica-baixo', !acima);
    dica.style.setProperty('--skt-seta', `${Math.round(Math.min(Math.max(12, centro - left), d.width - 12))}px`);
  }

  function mostrar(el) {
    const txt = textoDe(el);
    if (!txt) return;
    if (!dica) criar();
    alvo = el;
    pendente = null;
    dica.querySelector('.skt-dica-txt').textContent = txt;
    dica.classList.toggle('skt-dica-multi', txt.includes('\n'));
    dica.classList.remove('skt-dica-on');
    dica.style.transform = 'translate(-9999px, 0)';
    dica.hidden = false;
    posicionar();
    el.setAttribute('aria-describedby', 'skt-dica');
    requestAnimationFrame(() => dica?.classList.add('skt-dica-on'));
  }

  function esconder() {
    clearTimeout(timer);
    timer = 0;
    pendente = null;
    if (alvo) { alvo.removeAttribute('aria-describedby'); ultimaSaida = performance.now(); }
    alvo = null;
    if (dica) { dica.classList.remove('skt-dica-on'); dica.hidden = true; }
  }

  function entrar(el) {
    if (el === alvo || el === pendente) return;
    esconder();
    pendente = el;
    // tira o title já na entrada: a dica do navegador nunca chega a aparecer
    if (el.hasAttribute('title')) textoDe(el);
    const quente = performance.now() - ultimaSaida < 600;
    timer = setTimeout(() => mostrar(el), quente ? 0 : 400);
  }

  document.addEventListener('mouseover', (e) => {
    const el = achar(e.target);
    if (!el) { if (alvo || timer) esconder(); return; }
    entrar(el);
  }, true);
  document.addEventListener('mouseout', (e) => {
    const el = achar(e.target);
    if (el && !el.contains(e.relatedTarget)) esconder();
  }, true);
  document.addEventListener('focusin', (e) => {
    const el = achar(e.target);
    if (el && e.target.matches?.(':focus-visible')) entrar(el);
  }, true);
  document.addEventListener('focusout', () => esconder(), true);
  document.addEventListener('pointerdown', () => esconder(), true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && alvo) esconder(); }, true);
  addEventListener('scroll', () => { if (alvo || timer) esconder(); }, { capture: true, passive: true });
  addEventListener('blur', () => esconder());
})();
