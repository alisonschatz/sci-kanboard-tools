/**
 * Cronograma das épicas (Módulo Board).
 *
 * No quadro de épicas (cards com a etiqueta "ÉPICA"), entra um botão "Cronograma" ao lado de
 * Quadro e Lista. Ele troca o quadro por uma linha do tempo do trimestre, semana a semana:
 * - uma linha por épica (na ordem do quadro, na cor da épica), com número, nome, pessoas das
 *   funções e filhas liberadas;
 * - cada filha é uma barra na cor da épica, de quando começou até quando terminou;
 *   filha em andamento vai até hoje, com a ponta em listras;
 * - filhas que se sobrepõem no tempo ficam em faixas, uma embaixo da outra;
 * - filhas que ainda não começaram não viram barra: aparecem contadas na coluna das filhas.
 *
 * Os dados vêm das páginas que o Kanboard já tem: a página da épica lista as filhas
 * (tabela .task-epic-children-table) e a página de cada filha tem Começado e Finalizado.
 * As datas das filhas ficam guardadas por 10 minutos na sessão da aba.
 * "#cronograma" no endereço mantém a visão ao recarregar.
 */
(() => {
  if (window.__sktCronograma) return;
  window.__sktCronograma = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const ativo = () => globalThis.__sktVisual?.cronograma !== false;

  const DIA = 86400000;
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const MES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  // uma cor por épica, na ordem do quadro (a cor do card no Kanboard costuma ser a mesma para todas)
  const CORES = ['#3b82f6', '#8b5cf6', '#f97316', '#14b8a6', '#ec4899', '#22c55e', '#eab308', '#06b6d4', '#ef4444', '#a3e635'];
  const CACHE = 'sktCronoFilhas';
  const VALIDADE = 10 * 60 * 1000;

  const d2 = (n) => String(n).padStart(2, '0');
  const ddmm = (d) => `${d2(d.getDate())}/${d2(d.getMonth() + 1)}`;
  const porExtenso = (d) => `${d.getDate()} ${MES_CURTO[d.getMonth()]} ${d.getFullYear()}`;
  const meiaNoite = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

  function data(txt) {
    const m = /(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(txt || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)) : null;
  }

  // ── Botão na barra de visões ───────────────────────────────────────────

  function ehQuadroDeEpicas() {
    return !!document.querySelector('#board .task-board .task-epic-badge');
  }

  function botao() {
    const views = document.querySelector('ul.views');
    if (!views || views.querySelector('.skt-crono-botao')) return;
    const lista = views.querySelector('a.view-listing')?.closest('li');
    const li = el('li', 'skt-crono-li');
    li.innerHTML = '<a href="#cronograma" class="skt-crono-botao" title="As filhas de cada épica numa linha do tempo"><i class="fa fa-fw fa-align-left" aria-hidden="true"></i><span>Cronograma</span></a>';
    (lista || views.lastElementChild)?.after(li);
    li.querySelector('a').addEventListener('click', (e) => {
      e.preventDefault();
      if (location.hash === '#cronograma') return;
      history.pushState(null, '', '#cronograma');
      aplicarHash();
    });
    // Quadro: sai do cronograma sem recarregar a página
    views.querySelector('a.view-board')?.addEventListener('click', (e) => {
      if (location.hash !== '#cronograma') return;
      e.preventDefault();
      history.pushState(null, '', location.pathname + location.search);
      aplicarHash();
    });
  }

  let painel = null;

  function aplicarHash() {
    const ligar = location.hash === '#cronograma' && ativo();
    document.documentElement.classList.toggle('skt-crono-on', ligar);
    const views = document.querySelector('ul.views');
    views?.querySelectorAll(':scope > li').forEach((li) => {
      if (!li.dataset.sktCronoAtivo) li.dataset.sktCronoAtivo = li.classList.contains('active') ? '1' : '0';
      li.classList.toggle('active', ligar ? li.classList.contains('skt-crono-li') : li.dataset.sktCronoAtivo === '1');
    });
    if (ligar) abrir(); else painel?.remove(), painel = null;
  }
  addEventListener('popstate', aplicarHash);
  addEventListener('hashchange', aplicarHash);

  // ── Dados ─────────────────────────────────────────────────────────────

  /** Épicas na ordem em que aparecem no quadro (coluna por coluna, de cima para baixo). */
  function epicasDoQuadro() {
    const sprint = (/\/quadro\/(\d+)/.exec(location.pathname) || [])[1];
    return [...document.querySelectorAll('#board .task-board[data-task-id]')]
      .filter((t) => t.querySelector('.task-epic-badge'))
      .map((t, i) => ({
        id: t.dataset.taskId,
        url: t.dataset.taskUrl || `/sprint/${sprint}/solicitacao/${t.dataset.taskId}`,
        titulo: limpo(t.querySelector('.task-board-title')?.textContent),
        cor: corDaEpica(t) || CORES[i % CORES.length],
      }));
  }

  /** "Cor da épica" escolhida no Kanboard (o quadradinho do card); sem ela, a da paleta. */
  function corDaEpica(card) {
    const q = card.querySelector('.task-epic-flag');
    const c = q && getComputedStyle(q).backgroundColor;
    return c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c) ? c : '';
  }

  async function pagina(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return new DOMParser().parseFromString(await r.text(), 'text/html');
  }

  function camposDoResumo(doc) {
    const out = {};
    doc.querySelectorAll('#task-summary li').forEach((li) => {
      const m = /^([^:]+):\s*(.*)$/.exec(limpo(li.textContent));
      if (m) out[m[1].toLowerCase()] = m[2];
    });
    return out;
  }

  /** Página da épica: responsável e a tabela de filhas. */
  async function lerEpica(epica) {
    const doc = await pagina(epica.url);
    // a épica não tem um responsável só: são as pessoas das funções (Responsáveis e tempos)
    const pessoas = [...new Set([...doc.querySelectorAll('table.task-times-table .task-times-name:not(.task-times-name-empty)')].map((n) => limpo(n.textContent)).filter(Boolean))];
    const filhas = [...doc.querySelectorAll('table.task-epic-children-table tr.task-epic-child')].map((tr) => {
      const a = tr.querySelector('a.task-epic-child-id') || tr.querySelector('a[href*="/solicitacao/"]');
      const status = ([...tr.classList].find((c) => c.startsWith('task-epic-child-') && c !== 'task-epic-child') || '').replace('task-epic-child-', '');
      return {
        id: limpo(a?.textContent).replace('#', ''),
        url: a?.getAttribute('href') || '',
        nome: limpo(tr.querySelector('.task-epic-child-name')?.textContent),
        sprint: limpo(tr.querySelector('.task-epic-child-sprint')?.textContent).replace(/^[★☆\s]+/, ''),
        coluna: limpo(tr.querySelector('.task-epic-child-column')?.textContent),
        status,
        horas: limpo(tr.lastElementChild?.textContent),
      };
    }).filter((f) => f.id && f.url);
    return { pessoas, filhas };
  }

  function lerCache() { try { return JSON.parse(sessionStorage.getItem(CACHE) || '{}'); } catch { return {}; } }
  function gravarCache(c) { try { sessionStorage.setItem(CACHE, JSON.stringify(c)); } catch { /* cheio ou bloqueado */ } }

  /** Datas da filha (Criado, Começado, Finalizado), com cache curto. */
  async function datasDaFilha(f, cache) {
    const c = cache[f.id];
    if (c && Date.now() - c.em < VALIDADE) return c;
    const campos = camposDoResumo(await pagina(f.url));
    const v = { em: Date.now(), criado: campos['criado'] || '', comecou: campos['começado'] || campos['comecado'] || '', terminou: campos['finalizado'] || '', vence: campos['data fim estimada'] || campos['data de vencimento'] || '' };
    cache[f.id] = v;
    return v;
  }

  /** Roda as tarefas com no máximo `n` ao mesmo tempo (para não encher o Kanboard de pedidos). */
  async function emLotes(itens, n, fn) {
    const res = new Array(itens.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
      while (i < itens.length) { const k = i++; try { res[k] = await fn(itens[k], k); } catch (e) { res[k] = null; } }
    }));
    return res;
  }

  // ── Período ────────────────────────────────────────────────────────────

  let trimestre = null; // { ano, t } t = 0..3

  function trimestreDe(d) { return { ano: d.getFullYear(), t: Math.floor(d.getMonth() / 3) }; }

  /** Semanas que começam (segunda-feira) dentro dos três meses do trimestre. */
  function semanas({ ano, t }) {
    const inicio = new Date(ano, t * 3, 1);
    const fim = new Date(ano, t * 3 + 3, 1);
    const d = new Date(inicio);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    const lista = [];
    for (; d < fim; d.setDate(d.getDate() + 7)) lista.push(new Date(d));
    return lista;
  }

  // ── Painel ─────────────────────────────────────────────────────────────

  let dados = null; // [{ epica, resp, filhas:[{...f, comecou:Date, terminou:Date|null}], erro }]
  let carregando = null;

  function abrir() {
    if (!painel) {
      painel = el('section', `skt-crono ${escuro() ? 'skt-crono-escuro' : 'skt-crono-claro'}`);
      painel.setAttribute('aria-label', 'Cronograma das épicas');
      const board = document.getElementById('board-container') || document.getElementById('board')?.parentElement;
      (board || document.querySelector('#main') || document.body).before(painel);
      // o quadro reserva o espaço do cabeçalho fixo com um recuo no topo: o painel usa o mesmo
      const recuo = board ? parseFloat(getComputedStyle(board).paddingTop) || 0 : 0;
      const barra = document.querySelector('ul.views')?.closest('header, .project-header, div')?.getBoundingClientRect().bottom || 0;
      painel.style.marginTop = `${Math.max(recuo, barra + 12, 12)}px`;
      painel.addEventListener('click', aoClicar);
    }
    trimestre ??= trimestreDe(new Date());
    desenhar();
    if (!dados && !carregando) carregar();
  }

  function escuro() {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(document.body).backgroundColor || '');
    if (!m) return true;
    const [r, g, b] = m.slice(1).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
  }

  async function carregar(forcar = false) {
    const epicas = epicasDoQuadro();
    const cache = forcar ? {} : lerCache();
    dados = epicas.map((epica) => ({ epica, pessoas: [], filhas: null }));
    progresso = { feitas: 0, total: 0 };
    desenhar();
    carregando = (async () => {
      const lidas = await emLotes(epicas, 3, (e) => lerEpica(e));
      lidas.forEach((l, i) => { dados[i].pessoas = l?.pessoas || []; dados[i].lista = l?.filhas || []; dados[i].erro = !l; });
      const todas = dados.flatMap((d) => (d.lista || []).map((f) => ({ d, f })));
      progresso = { feitas: 0, total: todas.length };
      desenhar();
      await emLotes(todas, 4, async ({ f }) => {
        const v = await datasDaFilha(f, cache).catch(() => null);
        Object.assign(f, { comecou: data(v?.comecou), terminou: data(v?.terminou), criado: data(v?.criado) });
        progresso.feitas++;
        if (progresso.feitas % 4 === 0) pintarProgresso();
      });
      gravarCache(cache);
      dados.forEach((d) => { d.filhas = d.lista || []; });
      progresso = null;
      carregando = null;
      if (painel) desenhar();
    })();
  }

  let progresso = null;
  function pintarProgresso() {
    const p = painel?.querySelector('.skt-crono-carregando');
    if (p && progresso?.total) p.textContent = `Lendo as datas das filhas… ${progresso.feitas} de ${progresso.total}`;
  }

  function aoClicar(e) {
    const b = e.target.closest('[data-crono]');
    if (!b) return;
    const acao = b.dataset.crono;
    if (acao === 'anterior' || acao === 'proximo') {
      const n = trimestre.ano * 4 + trimestre.t + (acao === 'anterior' ? -1 : 1);
      trimestre = { ano: Math.floor(n / 4), t: n % 4 };
      desenhar();
    } else if (acao === 'hoje') { trimestre = trimestreDe(new Date()); desenhar(); }
    else if (acao === 'atualizar') { if (!carregando) carregar(true); }
  }

  /** Até duas pessoas pelo primeiro nome e sobrenome; o resto vira "+N". */
  function pessoasHtml(lista = []) {
    if (!lista.length) return '<span class="skt-crono-mut">—</span>';
    const curto = (n) => n.split(' ').filter((p) => p.length > 2 || p === p.toUpperCase()).slice(0, 2).join(' ') || n;
    return `${lista.slice(0, 2).map((n) => `<span>${esc(curto(n))}</span>`).join('')}${lista.length > 2 ? `<span class="skt-crono-mut">+${lista.length - 2}</span>` : ''}`;
  }

  /** Distribui as barras em faixas para nenhuma ficar por cima de outra. */
  function faixas(barras) {
    const fins = [];
    for (const b of barras.sort((x, y) => x.ini - y.ini)) {
      let i = fins.findIndex((f) => f <= b.ini);
      if (i < 0) { i = fins.length; fins.push(0); }
      fins[i] = b.fim + DIA / 2; // meio dia de folga entre barras na mesma faixa
      b.faixa = i;
    }
    return Math.max(1, fins.length);
  }

  function desenhar() {
    if (!painel) return;
    const sems = semanas(trimestre);
    const ini = sems[0].getTime();
    const fim = sems[sems.length - 1].getTime() + 7 * DIA;
    const span = fim - ini;
    const pct = (t) => ((Math.min(Math.max(t, ini), fim) - ini) / span) * 100;
    const hoje = Date.now();
    const hojeDentro = hoje >= ini && hoje <= fim;

    // meses: quantas semanas de cada mês
    const meses = [];
    sems.forEach((s) => { const m = s.getMonth(); const u = meses[meses.length - 1]; if (u?.m === m) u.n++; else meses.push({ m, n: 1 }); });

    const cabMeses = meses.map((x) => `<div class="skt-crono-mes" style="grid-column:span ${x.n}">${MESES[x.m]}</div>`).join('');
    const cabSems = sems.map((s, i) => `<div class="skt-crono-sem${hojeDentro && hoje >= s.getTime() && hoje < s.getTime() + 7 * DIA ? ' skt-crono-sem-hoje' : ''}"><b>S${sems.slice(0, i).filter((x) => x.getMonth() === s.getMonth()).length + 1}</b><span>${ddmm(s)}</span></div>`).join('');
    const grade = sems.map((s, i) => `<i style="left:${(i / sems.length) * 100}%"${i && s.getDate() <= 7 ? ' class="skt-crono-virada"' : ''}></i>`).join('');
    const linhaHoje = hojeDentro ? `<span class="skt-crono-hoje" style="left:${pct(hoje)}%" title="Hoje"></span>` : '';

    const linhas = (dados || epicasDoQuadro().map((epica) => ({ epica, filhas: null }))).map((d) => {
      const { epica } = d;
      const lista = d.filhas || d.lista || [];
      const total = lista.length;
      const liberadas = lista.filter((f) => /done|closed|released|liberad|conclu/i.test(f.status)).length;
      let corpo;
      let altura = 1;
      let foraDoPeriodo = 0;
      let semInicio = 0;
      if (!d.filhas) corpo = '<div class="skt-crono-esqueleto"></div>';
      else if (d.erro) corpo = '<div class="skt-crono-aviso">Não deu para ler as filhas desta épica.</div>';
      else {
        const barras = [];
        for (const f of d.filhas) {
          if (!f.comecou) { semInicio++; continue; }
          const b0 = f.comecou.getTime();
          const b1 = f.terminou ? f.terminou.getTime() : hoje;
          if (b1 < ini || b0 > fim) { foraDoPeriodo++; continue; }
          barras.push({ f, ini: b0, fim: Math.max(b1, b0 + DIA / 2) });
        }
        altura = faixas(barras);
        corpo = barras.map(({ f, ini: b0, fim: b1, faixa }) => {
          const esq = pct(b0);
          const larg = Math.max(pct(b1) - esq, 0.6);
          const corteIni = b0 < ini;
          const corteFim = b1 > fim;
          const aberta = !f.terminou;
          const dica = [`#${f.id} ${f.nome}`, `${f.sprint}${f.coluna ? ` · ${f.coluna}` : ''}`,
            `Começou ${porExtenso(f.comecou)}${f.terminou ? ` · terminou ${porExtenso(f.terminou)}` : ' · em andamento'}`,
            f.horas ? `Horas: ${f.horas}` : ''].filter(Boolean).join('\n');
          return `<a class="skt-crono-barra${aberta ? ' skt-crono-aberta' : ''}${corteIni ? ' skt-crono-corte-ini' : ''}${corteFim ? ' skt-crono-corte-fim' : ''}" href="${esc(f.url)}" style="left:${esq}%;width:${larg}%;top:calc(${faixa} * var(--skt-crono-faixa) + 8px)" data-skt-dica="${esc(dica)}" title="${esc(dica)}"><b>#${esc(f.id)}</b><span>${esc(f.nome)}</span></a>`;
        }).join('') || '<div class="skt-crono-vazio">Nenhuma filha neste trimestre</div>';
      }
      const notas = [semInicio ? `${semInicio} a iniciar` : '', foraDoPeriodo ? `${foraDoPeriodo} fora do trimestre` : ''].filter(Boolean).join(' · ');
      return `<div class="skt-crono-linha" style="--skt-crono-cor:${epica.cor};--skt-crono-faixas:${altura}">
        <div class="skt-crono-c skt-crono-num"><a href="${esc(epica.url)}">#${esc(epica.id)}</a></div>
        <div class="skt-crono-c skt-crono-epica"><span class="skt-crono-quad"></span><a href="${esc(epica.url)}" title="${esc(epica.titulo)}">${esc(epica.titulo)}</a></div>
        <div class="skt-crono-c skt-crono-resp" title="${esc((d.pessoas || []).join(', '))}">${d.filhas ? pessoasHtml(d.pessoas) : ''}</div>
        <div class="skt-crono-c skt-crono-filhas">${d.filhas ? `<b>${liberadas}/${total}</b> <span>(${total ? Math.round((liberadas / total) * 100) : 0}%)</span>${notas ? `<small>${esc(notas)}</small>` : ''}` : ''}</div>
        <div class="skt-crono-tempo">${grade}${linhaHoje}${corpo}</div>
      </div>`;
    }).join('');

    const titulo = `${trimestre.t + 1}º trimestre ${trimestre.ano}`;
    painel.innerHTML = `
      <div class="skt-crono-topo">
        <div class="skt-crono-tit"><h2>Cronograma das épicas</h2><span>${titulo}</span></div>
        <div class="skt-crono-nav">
          <button type="button" data-crono="anterior" title="Trimestre anterior" aria-label="Trimestre anterior"><i class="fa fa-chevron-left" aria-hidden="true"></i></button>
          <button type="button" data-crono="hoje">Hoje</button>
          <button type="button" data-crono="proximo" title="Próximo trimestre" aria-label="Próximo trimestre"><i class="fa fa-chevron-right" aria-hidden="true"></i></button>
          <button type="button" data-crono="atualizar" title="Ler as datas de novo" aria-label="Atualizar"${carregando ? ' disabled' : ''}><i class="fa fa-refresh${carregando ? ' fa-spin' : ''}" aria-hidden="true"></i></button>
        </div>
      </div>
      <div class="skt-crono-grade" style="--skt-crono-sems:${sems.length}">
        <div class="skt-crono-cab skt-crono-c skt-crono-num">Nº</div>
        <div class="skt-crono-cab skt-crono-c skt-crono-epica">Épica</div>
        <div class="skt-crono-cab skt-crono-c skt-crono-resp">Responsável</div>
        <div class="skt-crono-cab skt-crono-c skt-crono-filhas">Filhas liberadas</div>
        <div class="skt-crono-cab skt-crono-tempo-cab"><div class="skt-crono-meses">${cabMeses}</div><div class="skt-crono-sems">${cabSems}</div></div>
        ${linhas || '<div class="skt-crono-nada">Nenhuma épica neste quadro.</div>'}
      </div>
      <div class="skt-crono-rodape">
        ${progresso ? `<span class="skt-crono-carregando">${progresso.total ? `Lendo as datas das filhas… ${progresso.feitas} de ${progresso.total}` : 'Lendo as épicas…'}</span>` : ''}
        <span><i class="skt-crono-leg-barra"></i> filha: do início ao fim</span>
        <span><i class="skt-crono-leg-barra skt-crono-aberta"></i> em andamento (até hoje)</span>
        <span><i class="skt-crono-leg-hoje"></i> hoje</span>
        <span class="skt-crono-mut">Cada coluna é uma semana, começando na segunda-feira.</span>
      </div>`;
  }

  // ── Início ─────────────────────────────────────────────────────────────

  function montar() {
    if (!ativo() || !document.getElementById('board') || !ehQuadroDeEpicas()) return false;
    botao();
    if (location.hash === '#cronograma') aplicarHash();
    return true;
  }

  if (!montar()) {
    const obs = new MutationObserver(() => { if (montar()) obs.disconnect(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => obs.disconnect(), 15000);
  }
})();
