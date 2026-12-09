/**
 * Menu lateral do card (Resumo, Atividades, Gerenciar…), em todas as abas do card:
 * - ícones que dizem o que a ação faz (o Kanboard usa o mesmo ✕ para liberar, voltar ao
 *   desenvolvimento e cancelar, e uma lixeira para "liberar em versão especial");
 * - "Gerenciar" separado em ações do card, mudança de situação e, por último, cancelar (em vermelho);
 * - rótulos mais curtos (o texto original fica no "title");
 * - item atual e passagem do mouse mais visíveis.
 * Os links continuam os do Kanboard: só mudam ícone, texto, ordem e estilo.
 */
(() => {
  if (window.__sktMenuCard) return;
  window.__sktMenuCard = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  /** [texto original, rótulo novo, ícone (Font Awesome 4), grupo] */
  const ACOES = [
    [/^adicionar um requisito$/i, 'Adicionar requisito', 'fa-plus', 'card'],
    [/^editar a solicita[çc][ãa]o$/i, 'Editar solicitação', 'fa-pencil', 'card'],
    [/^mover para outra sprint$/i, 'Mover para outra sprint', 'fa-exchange', 'card'],
    [/^em desenvolvimento$/i, 'Mover para Em desenvolvimento', 'fa-code', 'situacao'],
    [/^liberar esta solicita[çc][ãa]o$/i, 'Liberar', 'fa-check-circle', 'situacao'],
    [/^liberar esta solicita[çc][ãa]o em vers[ãa]o especial$/i, 'Liberar em versão especial', 'fa-star', 'situacao'],
    [/^cancelar esta solicita[çc][ãa]o$/i, 'Cancelar solicitação', 'fa-ban', 'perigo'],
  ];
  const NAVEGACAO = [
    [/^atividades recentes$/i, 'Atividades'],
    [/^rastreamento de tempo$/i, 'Tempo gasto'],
  ];
  const GRUPOS = [['card', ''], ['situacao', 'Situação'], ['perigo', '']];

  /** Troca o ícone e o texto do link, sem mexer nas classes que o Kanboard usa no clique. */
  function ajustar(a, rotulo, icone) {
    const original = limpo(a.textContent);
    if (rotulo && rotulo !== original) {
      a.title = original;
      [...a.childNodes].forEach((n) => { if (n.nodeType === 3 && n.textContent.trim()) n.remove(); });
      a.appendChild(document.createTextNode(rotulo));
    }
    const i = a.querySelector('i.fa');
    if (i && icone) {
      [...i.classList].filter((c) => /^fa-/.test(c) && c !== 'fa-fw').forEach((c) => i.classList.remove(c));
      i.classList.add(icone, 'fa-fw');
      i.style.marginRight = '';
    }
  }

  function montar() {
    const nav = document.querySelector('#task-view .sidebar .sidebar-nav-container');
    if (!nav || nav.dataset.sktMenu) return;
    nav.dataset.sktMenu = '1';
    nav.closest('.sidebar')?.classList.add('skt-menu');
    const listas = [...nav.querySelectorAll(':scope > ul.sidebar-nav-scroll')];

    // navegação entre as abas do card
    listas[0]?.querySelectorAll('li > a').forEach((a) => {
      const t = limpo(a.textContent);
      const m = NAVEGACAO.find(([re]) => re.test(t));
      if (m) ajustar(a, m[1], null);
    });

    // gerenciar: agrupado por tipo de ação
    const ger = listas[1];
    if (!ger) return;
    const porGrupo = { card: [], situacao: [], perigo: [] };
    [...ger.querySelectorAll(':scope > li')].forEach((li) => {
      const a = li.querySelector('a');
      if (!a) return;
      const t = limpo(a.textContent);
      const m = ACOES.find(([re]) => re.test(t));
      if (m) ajustar(a, m[1], m[2]);
      const grupo = m ? m[3] : 'card';
      if (grupo === 'perigo') li.classList.add('skt-perigo');
      li.dataset.sktOrdem = m ? ACOES.indexOf(m) : 99;
      porGrupo[grupo].push(li);
    });
    GRUPOS.forEach(([g, titulo], i) => {
      if (!porGrupo[g].length) return;
      if (i > 0) {
        const sep = document.createElement('li');
        sep.className = 'skt-menu-sep';
        sep.setAttribute('role', 'presentation');
        if (titulo) sep.textContent = titulo;
        ger.appendChild(sep);
      }
      porGrupo[g].sort((x, y) => x.dataset.sktOrdem - y.dataset.sktOrdem).forEach((li) => ger.appendChild(li));
    });
  }

  // Roda no começo do carregamento: ajusta o menu assim que ele termina de ser lido
  // (o que vem depois dele já existe), antes de a página aparecer.
  function tentar() {
    const nav = document.querySelector('#task-view .sidebar .sidebar-nav-container');
    if (!nav || nav.dataset.sktMenu) return !!nav;
    const completo = nav.nextElementSibling || document.querySelector('#task-view .sidebar-content') || document.readyState !== 'loading';
    if (!completo) return false;
    try { montar(); } catch (e) { nav.dataset.sktMenu = 'erro'; console.warn('[SCI Kanboard Tools] menu do card', e); }
    return true;
  }
  if (!tentar()) {
    const obs = new MutationObserver(() => { if (tentar()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => { tentar(); obs.disconnect(); }, { once: true });
  }
})();
