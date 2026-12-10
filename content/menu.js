/**
 * Menu lateral do card (Resumo, Atividades Recentes…, Gerenciar), em todas as abas do card.
 * Nomes, ordem e links continuam os do Kanboard; o visual está em content/menu.css. Aqui só:
 * - "Cancelar esta solicitação" ganha a marca de perigo (o Kanboard usa o mesmo ✕ em outras ações,
 *   então só o texto distingue);
 * - a altura máxima do menu acompanha onde ele fica preso, para rolar sozinho quando não cabe;
 * - "Requisitos aprovados" ganha a contagem ao lado do título (a barra fica fina, ver menu.css).
 */
(() => {
  if (window.__sktMenu) return;
  window.__sktMenu = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  function montar() {
    const sidebar = document.querySelector('#task-view .sidebar');
    if (!sidebar || sidebar.dataset.sktMenu) return !!sidebar;
    sidebar.dataset.sktMenu = '1';
    sidebar.querySelectorAll('ul.sidebar-nav-scroll > li > a').forEach((a) => {
      if (/^cancelar esta solicita/i.test(limpo(a.textContent))) a.parentElement.classList.add('skt-perigo');
    });
    progresso(sidebar);
    const topo = () => {
      const t = parseFloat(getComputedStyle(sidebar).top);
      sidebar.style.setProperty('--skt-menu-topo', `${Number.isFinite(t) ? t : 145}px`);
    };
    topo();
    addEventListener('resize', topo, { passive: true });
    return true;
  }

  /**
   * "Requisitos aprovados": o título vira rótulo de grupo com a contagem à direita ("2 de 5 · 40%")
   * e a barra fica fina. O Kanboard atualiza o texto sozinho quando um status muda: a contagem acompanha.
   */
  function progresso(sidebar) {
    const caixa = sidebar.querySelector('#subtask-sidebar-progress, .test-checklist-progress');
    const titulo = caixa?.querySelector('.test-checklist-progress__title');
    if (!caixa || !titulo || caixa.dataset.sktProg) return;
    caixa.dataset.sktProg = '1';
    // rótulo apagado e contagem em destaque: o texto do título vai para um span próprio
    const rot = document.createElement('span');
    rot.className = 'skt-prog-rot';
    rot.append(...titulo.childNodes);
    const cont = document.createElement('span');
    cont.className = 'skt-prog-cont';
    titulo.append(rot, cont);
    const fonte = () => caixa.querySelector('.js-subtask-sidebar-progress-text, .js-subtask-sidebar-progress-bar-text');
    const pintar = () => {
      const m = /(\d+)\s*%\s*\((\d+)\s+de\s+(\d+)/i.exec(limpo(fonte()?.textContent));
      // só escreve quando muda: escrever sempre redisparava o observer (laço infinito)
      const texto = m ? `${m[2]} de ${m[3]} · ${m[1]}%` : '';
      if (cont.textContent !== texto) cont.textContent = texto;
      if (!m) return;
      const [, , feitos, total] = m;
      const tudo = +total > 0 && +feitos === +total;
      caixa.classList.toggle('skt-prog-completo', tudo);
      caixa.classList.toggle('skt-prog-vazio', +total === 0);
    };
    pintar();
    // ignora mutações vindas da própria contagem
    new MutationObserver((lista) => {
      if (lista.every((r) => cont.contains(r.target))) return;
      pintar();
    }).observe(caixa, { subtree: true, childList: true, characterData: true });
  }

  if (!montar()) {
    const obs = new MutationObserver(() => { if (montar()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    addEventListener('DOMContentLoaded', () => { montar(); obs.disconnect(); }, { once: true });
  }
})();
