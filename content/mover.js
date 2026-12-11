/**
 * "Mover para coluna" no menu lateral do card: move o card de coluna sem voltar ao quadro.
 * Faz exatamente o que o arrastar no quadro faz: o mesmo pedido ao Kanboard (BoardAjaxController::save,
 * com coluna de origem e destino), então valem as mesmas regras — quem pode mover para onde, ações
 * automáticas e registro nas atividades. Se o quadro não deixaria, o Kanboard recusa aqui também.
 * As colunas (da raia do card) e a posição atual vêm da tela nativa "mover para outra posição".
 */
(() => {
  if (window.__sktMover) return;
  window.__sktMover = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let pop = null, gatilho = null, ids = null;

  function idsDoCard(sidebar) {
    for (const a of sidebar.querySelectorAll('a[href*="task_id="][href*="project_id="]')) {
      const u = new URL(a.getAttribute('href'), location.origin);
      const task = u.searchParams.get('task_id'), project = u.searchParams.get('project_id');
      if (task && project) return { task, project };
    }
    return null;
  }

  async function carregar() {
    const r = await fetch(`/?controller=TaskMovePositionController&action=show&task_id=${ids.task}&project_id=${ids.project}`,
      { headers: { 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'same-origin' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const p = JSON.parse(doc.querySelector('.js-task-move-position')?.dataset.params || 'null');
    if (!p?.task || !p.board) throw new Error('sem dados');
    const raia = p.board.find((s) => String(s.id) === String(p.task.swimlane_id)) || p.board[0];
    if (String(p.task.is_active) === '0') throw new Error('finalizado');
    return {
      coluna: String(p.task.column_id),
      raia: String(raia.id),
      colunas: raia.columns.map((c) => ({ id: String(c.id), titulo: limpo(c.title), n: c.tasks?.length ?? 0 })),
    };
  }

  function fechar(focar = false) {
    if (!pop) return;
    pop.remove();
    pop = null;
    gatilho?.setAttribute('aria-expanded', 'false');
    if (focar) gatilho?.focus();
    document.removeEventListener('pointerdown', fora, true);
  }
  const fora = (e) => { if (pop && !pop.contains(e.target) && !gatilho.contains(e.target)) fechar(); };

  function posicionar() {
    const r = gatilho.getBoundingClientRect();
    const alto = pop.offsetHeight;
    const top = Math.min(r.top, innerHeight - alto - 12);
    pop.style.top = `${Math.max(12, top)}px`;
    pop.style.left = `${Math.round(r.right + 8)}px`;
  }

  async function abrir() {
    if (pop) return fechar();
    gatilho.setAttribute('aria-expanded', 'true');
    pop = document.createElement('div');
    pop.className = 'skt-mover-pop';
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', 'Mover para coluna');
    pop.style.setProperty('--skt-mv-fundo', getComputedStyle(document.body).backgroundColor || '#fff');
    pop.innerHTML = '<div class="skt-mover-tit">Mover para coluna</div><div class="skt-mover-lista"><span class="skt-mover-msg">Carregando colunas…</span></div>';
    document.body.append(pop);
    posicionar();
    document.addEventListener('pointerdown', fora, true);
    let dados;
    try { dados = await carregar(); }
    catch (e) {
      if (pop) pop.querySelector('.skt-mover-lista').innerHTML = e.message === 'finalizado'
        ? '<span class="skt-mover-msg">Card finalizado não muda de coluna (como no quadro).</span>'
        : '<span class="skt-mover-msg skt-mover-erro">Não foi possível carregar as colunas.</span>';
      return;
    }
    if (!pop) return;
    pop.querySelector('.skt-mover-lista').innerHTML = dados.colunas.map((c) => {
      const atual = c.id === dados.coluna;
      return `<button type="button" role="menuitem" class="skt-mover-op${atual ? ' skt-mover-atual' : ''}" data-coluna="${c.id}"${atual ? ' aria-current="true" disabled' : ''}>
        <span class="skt-mover-marca" aria-hidden="true"></span><span class="skt-mover-nome">${esc(c.titulo)}</span>${atual ? '<span class="skt-mover-aqui">atual</span>' : `<span class="skt-mover-n">${c.n}</span>`}</button>`;
    }).join('');
    posicionar();
    pop.querySelector('.skt-mover-op:not([disabled])')?.focus();
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('.skt-mover-op');
      if (b && !b.disabled) mover(dados, b);
    });
    pop.addEventListener('keydown', (e) => {
      const ops = [...pop.querySelectorAll('.skt-mover-op:not([disabled])')];
      const i = ops.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); fechar(true); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        ops[(i + (e.key === 'ArrowDown' ? 1 : -1) + ops.length) % ops.length]?.focus();
      }
    });
  }

  /** O mesmo pedido do arrastar no quadro: origem, destino, raia e posição (no topo da coluna). */
  async function mover(dados, botao) {
    pop.querySelectorAll('.skt-mover-op').forEach((b) => { b.disabled = true; });
    botao.classList.add('skt-mover-indo');
    botao.querySelector('.skt-mover-n').textContent = 'movendo…';
    let r;
    try {
      r = await fetch(`/?controller=BoardAjaxController&action=save&project_id=${ids.project}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        body: JSON.stringify({ task_id: ids.task, src_column_id: dados.coluna, dst_column_id: botao.dataset.coluna, swimlane_id: dados.raia, position: 1 }),
      });
    } catch { r = null; }
    if (r?.ok) { location.reload(); return; }
    const msg = r?.status === 403 ? 'O Kanboard não permite mover este card para essa coluna.' : 'Não foi possível mover agora. Tente de novo.';
    const lista = pop.querySelector('.skt-mover-lista');
    lista.querySelector('.skt-mover-erro')?.remove();
    lista.insertAdjacentHTML('beforeend', `<span class="skt-mover-msg skt-mover-erro" role="alert">${msg}</span>`);
    botao.classList.remove('skt-mover-indo');
    botao.querySelector('.skt-mover-n').textContent = '';
    pop.querySelectorAll('.skt-mover-op:not(.skt-mover-atual)').forEach((b) => { b.disabled = false; });
  }

  function montar() {
    const sidebar = document.querySelector('#task-view .sidebar');
    if (!sidebar || sidebar.querySelector('.skt-mover-li')) return;
    ids = idsDoCard(sidebar);
    if (!ids) return; // sem ações de gestão (card finalizado ou sem permissão): nada a mover
    const li = document.createElement('li');
    li.className = 'skt-mover-li';
    li.innerHTML = '<a href="#" role="button" aria-haspopup="menu" aria-expanded="false"><i class="fa fa-fw fa-columns" aria-hidden="true"></i>Mover para coluna</a>';
    gatilho = li.firstElementChild;
    gatilho.addEventListener('click', (e) => { e.preventDefault(); abrir(); });
    // em "Gerenciar", logo depois de "Mover para outra sprint" (as duas mudanças de lugar juntas)
    const sprint = [...sidebar.querySelectorAll('ul.sidebar-nav-scroll > li')].find((x) => x.querySelector('a[href*="TaskDuplicationController"][href*="action=move"]'));
    const perigo = sidebar.querySelector('ul.sidebar-nav-scroll > li.skt-perigo');
    if (sprint) sprint.after(li);
    else if (perigo) perigo.before(li);
    else [...sidebar.querySelectorAll('ul.sidebar-nav-scroll')].pop()?.append(li);
    addEventListener('resize', () => pop && posicionar(), { passive: true });
    addEventListener('scroll', () => pop && posicionar(), { passive: true, capture: true });
  }

  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', montar, { once: true });
  else montar();
})();
