// Backlog técnico: sugestões do time, voto MoSCoW com custo e benefício,
// decisão do tech lead por trimestre e criação do card no Kanboard.

import {
  MOSCOW, ORDEM_MOSCOW, moscowTexto, pontuar, decimal, trimestres, nomeTrimestre, trimestreAtual,
  classificar, estimativaDe, faixaDe, corDe, faixaTexto, pct, capacidade, noPeriodo, CONFIG_PADRAO,
} from './score.js';

const { Dialog, Toast, icons, escapeHtml: esc } = UI;
const Message = globalThis.SKTMessage;
const $ = (id) => document.getElementById(id);

const STATUS = {
  votacao: { titulo: 'Em votação', lead: 'Melhorias técnicas sugeridas pelo time, na ordem de prioridade.' },
  andamento: { titulo: 'Selecionados', lead: 'Escolhidos pelo tech lead e distribuídos por trimestre.' },
  implementado: { titulo: 'Implementado', lead: 'Melhorias entregues, por trimestre.' },
  descartado: { titulo: 'Descartado', lead: 'Tópicos que não vão entrar.' },
};

const CORES = [
  ['roxo', 'Roxo'], ['azul', 'Azul'], ['anil', 'Anil'], ['verde', 'Verde'], ['laranja', 'Laranja'],
  ['vermelho', 'Vermelho'], ['rosa', 'Rosa'], ['amarelo', 'Amarelo'], ['cinza', 'Cinza'],
];
const corVars = (cor) => `--tc: var(--c-${cor}); --tc-soft: var(--c-${cor}-soft)`;

const state = {
  data: null,
  error: null,
  view: 'lista', // lista | capacidade
  periodo: '',
  status: 'votacao',
  team: '',
  quarter: '',
  search: '',
  sort: 'prioridade',
  category: '',
  moscow: '',
  open: new Set(),
  pendentes: false,
  flash: null,
  loading: true,
  filtrosPorAba: {}, // cada coluna guarda os próprios filtros
};

const FILTROS = ['search', 'category', 'moscow', 'pendentes', 'quarter', 'sort'];
const FILTROS_PADRAO = { search: '', category: '', moscow: '', pendentes: false, quarter: '', sort: 'prioridade' };

/** Troca de coluna: guarda os filtros da atual e restaura os da próxima. */
function trocarAba(status) {
  state.filtrosPorAba[state.status] = Object.fromEntries(FILTROS.map((k) => [k, state[k]]));
  Object.assign(state, FILTROS_PADRAO, state.filtrosPorAba[status] || {});
  state.status = status;
  $('search').value = state.search;
}

// ── Comunicação ──────────────────────────────────────────────────────────

// Barra fina no topo enquanto algo é salvo ou carregado. Só aparece se a
// operação passar de 150 ms, para não piscar nas rápidas.
let pendentes = 0;
let barraTimer = null;
function progresso(delta) {
  pendentes = Math.max(0, pendentes + delta);
  const barra = $('topProgress');
  if (!barra) return;
  clearTimeout(barraTimer);
  if (pendentes) barraTimer = setTimeout(() => barra.classList.add('on'), 150);
  else barra.classList.remove('on');
}

async function api(method, path, body, { silent = false } = {}) {
  if (!silent) progresso(1);
  try {
    const r = await chrome.runtime.sendMessage({ action: Message.backlogApi, method, path, body }).catch(() => null);
    if (!r) throw new Error('A extensão não respondeu.');
    if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code });
    return r.data;
  } finally {
    if (!silent) progresso(-1);
  }
}

/** Usa o estado que o serviço devolve junto com a alteração; sem ele, recarrega. */
async function aplicar(resposta) {
  if (resposta?.estado) {
    state.data = resposta.estado;
    state.error = null;
    state.loading = false;
    render();
  } else {
    await load();
  }
}

async function kb(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({ action: Message.backlogKanboard, op, ...extra }).catch(() => null);
  if (!r) throw new Error('A extensão não respondeu.');
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

async function load({ quiet = false } = {}) {
  try {
    state.data = await api('GET', '/v1/backlog', undefined, { silent: quiet });
    state.error = null;
  } catch (e) {
    state.error = e;
    if (quiet && state.data) return;
  }
  state.loading = false;
  render();
}

// ── Dados derivados ──────────────────────────────────────────────────────

const eu = () => state.data?.eu ?? { id: 0, admin: false, times: [] };
const cfg = () => ({ ...CONFIG_PADRAO, ...(state.data?.config ?? {}) });
const timeById = (id) => state.data?.times.find((t) => t.id === id);
const catById = (id) => state.data?.categorias.find((c) => c.id === id);
const podeVotar = (t) => t.status === 'votacao' && eu().times.includes(t.timeId);
const aguardaMeuVoto = (t) => podeVotar(t) && !t.votos.some((v) => v.id === eu().id);
const podeEditar = (t) => eu().admin || (t.autor.id === eu().id && t.status === 'votacao');
const timesParaCriar = () => (state.data?.times ?? []).filter((t) => t.ativo && (eu().admin || eu().times.includes(t.id)));
const dia = (ts) => new Date(ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');

function doTime(list) {
  return state.team ? list.filter((t) => t.timeId === Number(state.team)) : list;
}

/** Tópicos da coluna com os filtros aplicados. `pular` ignora um filtro (para contar as opções dele). */
function filtrar(pular = '') {
  const q = state.search.trim().toLowerCase();
  let list = doTime(state.data?.topicos ?? []).filter((t) => t.status === state.status);
  if (pular !== 'quarter' && state.quarter && state.status !== 'votacao' && state.status !== 'descartado') list = list.filter((t) => t.trimestre === state.quarter);
  if (pular !== 'category' && state.category) list = list.filter((t) => t.categoriaId === Number(state.category));
  if (state.pendentes && state.status === 'votacao') list = list.filter(aguardaMeuVoto);
  if (q) list = list.filter((t) => `${t.titulo} ${t.contexto}`.toLowerCase().includes(q));
  const comNota = list.map((t) => ({ t, sc: pontuar(t.votos) }));
  if (pular === 'moscow' || !state.moscow) return comNota;
  return state.moscow === '-' ? comNota.filter(({ sc }) => !sc.votos) : comNota.filter(({ sc }) => sc.moscow === state.moscow);
}

function visiveis() {
  const filtrados = filtrar();
  if (state.sort === 'recentes') return filtrados.sort((a, b) => b.t.criadoEm - a.t.criadoEm);
  return filtrados.sort((a, b) => b.sc.prioridade - a.sc.prioridade || b.sc.votos - a.sc.votos || b.t.criadoEm - a.t.criadoEm);
}

// ── Tela ─────────────────────────────────────────────────────────────────

function render() {
  renderNotice();
  if (!state.data) {
    $('toolbar').hidden = true;
    $('list').innerHTML = state.loading ? '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>' : '';
    $('newTopic').disabled = true;
    return;
  }
  const d = state.data;
  $('toolbar').hidden = false;
  renderMe(d);
  $('openSettings').hidden = !d.eu.admin;
  $('newTopic').disabled = !timesParaCriar().length;

  // Times
  const sel = $('teamFilter');
  const atual = state.team;
  sel.innerHTML = '<option value="">Todos os times</option>' + d.times.filter((t) => t.ativo)
    .map((t) => `<option value="${t.id}" data-dot="var(--c-${t.cor})">${esc(t.nome)}</option>`).join('');
  sel.value = d.times.some((t) => String(t.id) === atual && t.ativo) ? atual : '';
  state.team = sel.value;

  // Contagens
  const base = doTime(d.topicos);
  for (const s of Object.keys(STATUS)) {
    document.querySelector(`[data-count="${s}"]`).textContent = base.filter((t) => t.status === s).length;
  }
  const lista = state.view === 'lista';
  document.querySelectorAll('#statusNav button').forEach((b) => b.classList.toggle('active', lista && b.dataset.status === state.status));
  $('capacityNav').classList.toggle('active', state.view === 'capacidade');
  $('reportNav').classList.toggle('active', state.view === 'relatorio');
  const filtrandoAgora = state.search || state.category || state.moscow || state.quarter || state.pendentes;
  const abaVazia = !base.some((t) => t.status === state.status);
  $('toolbar').hidden = !lista || (abaVazia && !filtrandoAgora);
  document.querySelector('.main').classList.toggle('report-mode', state.view === 'relatorio');
  if (!lista) {
    $('resultCount').textContent = '';
    $('clearFilters').hidden = true;
    if (state.view === 'relatorio') {
      $('pageTitle').textContent = 'Relatório';
      $('pageLead').textContent = 'Plano de melhorias técnicas em A4, com votos, complexidade e uso da capacidade.';
      renderReport();
    } else {
      $('pageTitle').textContent = 'Capacidade';
      $('pageLead').textContent = 'Tempo de manutenção técnica por time, comparado à capacidade e ao orçamento do trimestre.';
      renderCapacity();
    }
    return;
  }
  $('pageTitle').textContent = STATUS[state.status].titulo;
  $('pageLead').textContent = STATUS[state.status].lead;

  renderFacets();
  const filtrando = Boolean(state.search || state.category || state.moscow || state.pendentes || state.quarter);
  $('clearFilters').hidden = !filtrando;
  const pend = doTime(d.topicos).filter(aguardaMeuVoto).length;
  $('pendingToggle').hidden = state.status !== 'votacao' || (!pend && !state.pendentes);
  $('pendingToggle').classList.toggle('on', state.pendentes);
  $('pendingToggle').setAttribute('aria-pressed', state.pendentes);
  $('pendingToggle').textContent = pend ? `Aguardando seu voto (${pend})` : 'Aguardando seu voto';
  const badge = document.querySelector('[data-count="votacao"]');
  badge.title = pend ? `${pend} aguardando seu voto` : '';
  badge.classList.toggle('attention', pend > 0);

  renderList();
}

function renderMe(d) {
  const nomes = String(d.eu.nome || '').trim().split(/\s+/);
  const iniciais = ((nomes[0]?.[0] ?? '') + (nomes.length > 1 ? nomes.at(-1)[0] : '')).toUpperCase() || '?';
  const times = d.times.filter((t) => d.eu.times.includes(t.id)).map((t) => t.nome);
  const papel = d.eu.admin ? 'Admin' : times.length ? 'Membro' : 'Sem time';
  $('me').innerHTML = `<span class="avatar${d.eu.admin ? ' admin' : ''}" aria-hidden="true">${esc(iniciais)}</span>
    <span class="me-text"><strong class="me-name">${esc(nomes[0] || d.eu.nome)}</strong><span class="me-role">${d.eu.admin ? 'Admin do backlog' : papel}</span></span>`;
  // Nome completo e times ficam na dica.
  $('me').title = [d.eu.nome, d.eu.admin ? 'Admin do backlog' : papel, times.join(', ')].filter(Boolean).join(' · ');
}

function renderNotice() {
  const el = $('notice');
  el.className = 'notice';
  el.hidden = true;
  if (state.error) {
    el.hidden = false;
    el.classList.add('warning');
    if (state.error.code === 'sem-conta') {
      el.innerHTML = 'Conta do Kanboard não conectada. <button type="button" class="btn btn-secondary btn-sm" data-open="kanboard">Abrir configurações</button>';
    } else {
      el.innerHTML = `${esc(state.error.message)} <button type="button" class="btn btn-secondary btn-sm" data-retry>Tentar de novo</button>`;
    }
    return;
  }
  const d = state.data;
  if (!d) return;
  if (d.eu.admin && !d.config) {
    el.hidden = false;
    el.classList.add('warning');
    el.textContent = 'O serviço da equipe ainda está na versão anterior. Estimativas e capacidade passam a ser salvas depois da próxima publicação.';
  } else if (!d.admins.length) {
    el.hidden = false;
    el.textContent = 'O backlog ainda não tem admin.';
  } else if (!d.eu.admin && !d.eu.times.length) {
    el.hidden = false;
    el.textContent = 'Você ainda não faz parte de um time. Por enquanto, dá para acompanhar os tópicos.';
  } else if (d.eu.admin && !d.times.length) {
    el.hidden = false;
    el.innerHTML = 'Nenhum time criado. <button type="button" class="btn btn-secondary btn-sm" data-settings>Criar nas configurações</button>';
  }
}

let posicao = new Map();

/**
 * Filtros visíveis, com a quantidade de tópicos de cada opção: MoSCoW, categoria e,
 * nas colunas com trimestre, o trimestre. Um clique filtra; outro clique tira o filtro.
 */
function renderFacets() {
  const d = state.data;

  // MoSCoW: letra e quantidade, um clique filtra (o nome completo fica na dica)
  const porMoscow = filtrar('moscow');
  const conta = (k) => porMoscow.filter(({ sc }) => (k === '-' ? !sc.votos : sc.moscow === k)).length;
  const mostrarMoscow = state.status === 'votacao' || porMoscow.some(({ sc }) => sc.votos);
  $('moscowChips').hidden = !mostrarMoscow;
  $('moscowChips').innerHTML = mostrarMoscow ? [...ORDEM_MOSCOW, '-'].map((k) => {
    const n = conta(k);
    const on = state.moscow === k;
    const nome = k === '-' ? 'Sem votos' : `${MOSCOW[k].nome} · ${MOSCOW[k].pt.toLowerCase()}`;
    return `<button type="button" class="mchip${k === '-' ? ' none' : ` m-${k}`}${on ? ' on' : ''}" data-facet="moscow" data-v="${k}" aria-pressed="${on}"
      title="${esc(nome)}: ${n} ${n === 1 ? 'tópico' : 'tópicos'}" aria-label="${esc(nome)}, ${n}"${!n && !on ? ' disabled' : ''}>
      <b>${k === '-' ? 'Sem voto' : k}</b><span>${n}</span></button>`;
  }).join('') : '';

  // Categoria: menu com as categorias que têm tópicos aqui
  const cats = d.categorias.filter((c) => c.ativo);
  if (state.category && !cats.some((c) => String(c.id) === state.category)) state.category = '';
  const porCat = filtrar('category');
  const catOpts = cats.map((c) => ({ value: String(c.id), label: c.nome, dot: `var(--c-${c.cor})`, n: porCat.filter(({ t }) => t.categoriaId === c.id).length }))
    .filter((o) => o.n || o.value === state.category);
  menu('catMenu', { facet: 'category', all: 'Todas as categorias', placeholder: 'Categoria', options: catOpts });

  // Trimestre: só nas colunas que têm trimestre
  if (state.status === 'andamento' || state.status === 'implementado') {
    const porTri = filtrar('quarter');
    const usados = [...new Set(porTri.map(({ t }) => t.trimestre).filter(Boolean))].sort();
    if (state.quarter && !usados.includes(state.quarter)) usados.push(state.quarter);
    menu('quarterMenu', { facet: 'quarter', all: 'Todos os trimestres', placeholder: 'Trimestre',
      options: usados.map((q) => ({ value: q, label: nomeTrimestre(q), n: porTri.filter(({ t }) => t.trimestre === q).length })) });
  } else {
    state.quarter = '';
    $('quarterMenu').innerHTML = '';
  }

  menu('sortMenu', { facet: 'sort', placeholder: 'Ordenar', prefix: 'Ordem: ', keepValue: true,
    options: [{ value: 'prioridade', label: 'Prioridade' }, { value: 'recentes', label: 'Recentes' }] });
}

/** Botão com lista de opções (categoria, trimestre, ordem). Uma escolha por vez. */
function menu(id, { facet, all = '', placeholder, prefix = '', options, keepValue = false }) {
  const host = $(id);
  if (!options.length && !state[facet]) { host.innerHTML = ''; return; }
  const atual = options.find((o) => o.value === state[facet]);
  const on = Boolean(atual) && !keepValue;
  const dica = facet === 'sort' ? ' title="Prioridade: MoSCoW médio dos votos (Must 3, Should 2, Could 1, Won\'t 0) e, no empate, custo-benefício (benefício ÷ custo). Recentes: data de criação."' : '';
  host.innerHTML = `<button type="button" class="fmenu-btn${on ? ' on' : ''}" aria-haspopup="listbox" aria-expanded="false"${dica}>
      ${atual?.dot ? `<i class="fdot" style="background:${atual.dot}"></i>` : ''}<span>${esc(atual ? prefix + atual.label : placeholder)}</span>
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
    <div class="fmenu-list" role="listbox" hidden>
      ${all ? `<button type="button" role="option" class="fmenu-opt" data-facet="${facet}" data-v="" aria-selected="${!state[facet]}"><span>${esc(all)}</span></button>` : ''}
      ${options.map((o) => `<button type="button" role="option" class="fmenu-opt" data-facet="${facet}" data-v="${esc(o.value)}" aria-selected="${o.value === state[facet]}">
        ${o.dot ? `<i class="fdot" style="background:${o.dot}"></i>` : ''}<span>${esc(o.label)}</span>${o.n !== undefined ? `<span class="fn">${o.n}</span>` : ''}</button>`).join('')}
    </div>`;
}

/** "8 tópicos" ou, com filtro, "3 de 8 tópicos". */
function renderCount(itens) {
  const total = doTime(state.data?.topicos ?? []).filter((t) => t.status === state.status).length;
  const n = itens.length;
  const palavra = (x) => (x === 1 ? 'tópico' : 'tópicos');
  const filtrando = Boolean(state.search || state.category || state.moscow || state.pendentes || state.quarter);
  $('resultCount').innerHTML = filtrando ? `<strong>${n}</strong> de ${total} ${palavra(total)}` : total ? `<strong>${total}</strong> ${palavra(total)}` : '';
}

/** Com a barra presa no topo, uma troca de filtro volta ao começo da lista. */
function topoDaLista() {
  if ($('toolbar').classList.contains('stuck')) $('toolbarSentinel').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function renderList() {
  const itens = visiveis();
  renderCount(itens);
  // Posição na prioridade entre todos os tópicos em votação do time (não só os filtrados).
  if (state.status === 'votacao') {
    const todos = doTime(state.data.topicos).filter((t) => t.status === 'votacao')
      .map((t) => ({ t, sc: pontuar(t.votos) })).filter(({ sc }) => sc.votos)
      .sort((a, b) => b.sc.prioridade - a.sc.prioridade || b.sc.votos - a.sc.votos || b.t.criadoEm - a.t.criadoEm);
    posicao = new Map(todos.map(({ t }, i) => [t.id, i + 1]));
  }
  if (!itens.length) {
    const filtrando = state.search || state.category || state.moscow || state.quarter || state.pendentes;
    const podeCriar = timesParaCriar().length > 0;
    const vazio = (titulo, texto, acao = '') => { $('list').innerHTML = `<div class="empty"><strong>${titulo}</strong><p>${texto}</p>${acao}</div>`; };
    if (state.pendentes && !state.search && !state.category && !state.moscow) {
      vazio('Nenhum tópico aguardando seu voto', 'Todos os tópicos do seu time já têm o seu voto.');
      return;
    }
    if (filtrando) {
      vazio('Nenhum tópico com esses filtros', 'A busca e os filtros ativos não encontraram tópicos nesta aba.',
        '<button type="button" class="btn btn-secondary btn-sm" data-clear-filters>Limpar filtros</button>');
      return;
    }
    const VAZIO = {
      votacao: ['Nenhuma sugestão em votação', 'As melhorias técnicas sugeridas pelo time aparecem aqui para receber votos.'],
      andamento: ['Nenhum tópico selecionado', 'Os tópicos escolhidos na votação aparecem aqui, separados por trimestre.'],
      implementado: ['Nenhuma melhoria entregue ainda', 'Os tópicos selecionados aparecem aqui quando são marcados como implementados.'],
      descartado: ['Nenhum tópico descartado', 'Os tópicos descartados ficam aqui e podem ser reabertos a qualquer momento.'],
    };
    const [titulo, texto] = VAZIO[state.status] || ['Nenhum tópico aqui', ''];
    vazio(titulo, texto, state.status === 'votacao' && podeCriar
      ? '<button type="button" class="btn btn-primary btn-sm" data-new>Novo tópico</button>' : '');
    return;
  }
  const agrupar = (state.status === 'andamento' || state.status === 'implementado') && !state.quarter && state.sort === 'prioridade';
  if (!agrupar) {
    const semTrimestre = Boolean(state.quarter);
    $('list').innerHTML = itens.map(({ t, sc }) => topicHtml(t, sc, { semTrimestre })).join('');
    return;
  }
  const grupos = new Map();
  for (const it of [...itens].sort((a, b) => (a.t.trimestre || '').localeCompare(b.t.trimestre || ''))) {
    const k = it.t.trimestre || '';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(it);
  }
  $('list').innerHTML = [...grupos].map(([q, lista]) => {
    const semanas = lista.reduce((soma, { t }) => soma + (estimativaDe(t, cfg())?.media ?? 0), 0);
    return `<h2 class="group-title${q ? '' : ' pending'}">${q ? nomeTrimestre(q) : 'Sem trimestre'} <span>${lista.length}</span>${semanas ? `<em>${decimal(semanas)} semanas estimadas</em>` : ''}</h2>
    ${lista.map(({ t, sc }) => topicHtml(t, sc, { semTrimestre: true })).join('')}`;
  }).join('');
}

function topicHtml(t, sc, { semTrimestre = false } = {}) {
  const me = eu();
  const cat = catById(t.categoriaId);
  const time = timeById(t.timeId);
  const meu = t.votos.find((v) => v.id === me.id);

  const total = time?.membros.length ?? 0;
  const rank = state.sort === 'prioridade' && t.status === 'votacao' && sc.votos ? posicao.get(t.id) : null;
  const score = sc.votos
    ? `<div class="score ${sc.moscow}" title="${moscowTexto(sc.moscow)} pela média de ${sc.votos} ${sc.votos === 1 ? 'voto' : 'votos'}">
        ${rank ? `<span class="rank">${rank}º</span>` : ''}
        <b>${sc.moscow}</b><span>${MOSCOW[sc.moscow].nome}</span><em>${MOSCOW[sc.moscow].pt}</em>
        ${total && t.status === 'votacao' ? `<i class="turnout" title="${participacao(t)}"><i style="width:${Math.min(100, (sc.votos / total) * 100)}%"></i></i>` : ''}
      </div>`
    : `<div class="score empty-score"><b>–</b><span>Sem votos</span>${total && t.status === 'votacao' ? `<em>0 de ${total}</em>` : ''}</div>`;

  const tags = [
    cat ? `<span class="tag tag-color" style="${corVars(cat.cor)}">${esc(cat.nome)}</span>` : '',
    time && !state.team ? `<span class="tag tag-color" style="${corVars(time.cor)}">${esc(time.nome)}</span>` : '',
    t.trimestre && !semTrimestre
      ? (me.admin && t.status === 'andamento'
        ? `<button type="button" class="tag tag-quarter tag-btn" data-act="quarter" data-id="${t.id}" title="Mudar o trimestre">${nomeTrimestre(t.trimestre)}</button>`
        : `<span class="tag tag-quarter">${nomeTrimestre(t.trimestre)}</span>`)
      : '',
    cxTag(t, me.admin && t.status !== 'descartado'),
    t.card ? `<button type="button" class="tag tag-card" data-act="card-open" data-id="${t.id}" title="Abrir no Kanboard">Card #${t.card.tarefa} ${icons.external}</button>` : '',
  ].join('');

  const metrics = sc.votos ? `<div class="metrics">
      <span class="dist">${ORDEM_MOSCOW.filter((k) => sc.contagem[k]).map((k) => `<span class="${k}" title="${moscowTexto(k)}: ${sc.contagem[k]} ${sc.contagem[k] === 1 ? 'voto' : 'votos'}">${k} ${sc.contagem[k]}</span>`).join('')}</span>
      <span class="sep"></span>
      <span>Benefício <strong>${decimal(sc.beneficio)}</strong></span>
      <span>Custo <strong>${decimal(sc.custo)}</strong></span>
      <span title="Benefício dividido pelo custo. Acima de 1, o ganho supera o esforço.">Custo-benefício <strong class="ratio ${razaoClasse(sc.razao)}">${decimal(sc.razao)}</strong></span>
      <span class="sep"></span>
      <span class="voters" title="${esc(t.votos.map((v) => v.nome).join(', '))}">${participacao(t)}</span>
    </div>` : '';

  const acoes = [];
  if (podeVotar(t)) {
    acoes.push(meu
      ? `<button type="button" class="btn btn-secondary btn-sm vote-chip ${meu.moscow}" data-act="vote" data-id="${t.id}" title="${moscowTexto(meu.moscow)} · clique para alterar">Seu voto: ${MOSCOW[meu.moscow].nome}</button>`
      : `<button type="button" class="btn btn-primary btn-sm" data-act="vote" data-id="${t.id}">Votar</button>`);
  }
  if (me.admin) {
    if (t.status === 'votacao') {
      acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="start" data-id="${t.id}">Selecionar</button>`);
    } else if (t.status === 'andamento') {
      if (!t.trimestre) acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="quarter" data-id="${t.id}">Definir trimestre</button>`);
      if (!t.card) acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="card" data-id="${t.id}">Criar card</button>`);
      acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="done" data-id="${t.id}">Implementado</button>`);
    }
  }
  const ferramentas = [];
  const tool = (act, ico, label, kind = '') => `<button type="button" class="tool${kind ? ` ${kind}` : ''}" data-act="${act}" data-id="${t.id}" title="${label}" aria-label="${label}">${ico}</button>`;
  if (podeEditar(t)) ferramentas.push(tool('edit', ICO.edit, 'Editar'));
  if (me.admin && t.status === 'andamento' && t.trimestre) ferramentas.push(tool('quarter', ICO.calendar, 'Mudar trimestre'));
  if (me.admin) {
    if (t.status === 'votacao') ferramentas.push(tool('discard', ICO.discard, 'Descartar'));
    else ferramentas.push(tool('reopen', ICO.reopen, 'Voltar para votação'));
    ferramentas.push(tool('delete', ICO.trash, 'Excluir', 'danger'));
  }
  if (ferramentas.length) acoes.unshift(`<span class="tools">${ferramentas.join('')}</span>`);

  return `<article class="topic${state.open.has(t.id) ? ' open' : ''}${state.flash === t.id ? ' flash' : ''}" data-topic="${t.id}">
    ${score}
    <div class="topic-body">
      ${tags ? `<div class="tags">${tags}</div>` : ''}
      <h3><button type="button" class="topic-title" data-act="details" data-id="${t.id}">${esc(t.titulo)}</button></h3>
      ${t.contexto ? `<p class="context">${esc(t.contexto)}</p>` : ''}
      ${metrics}
      <div class="topic-foot">
        <span class="byline">por ${esc(t.autor.nome || 'alguém')} · ${dia(t.criadoEm)}${t.editadoPor ? ` · editado por ${esc(t.editadoPor)}` : ''}</span>
        <span class="actions">${acoes.join('')}</span>
      </div>
    </div>
  </article>`;
}

/** "2 de 4 votaram" quando o time tem membros; senão, só a contagem. */
function participacao(t) {
  const total = timeById(t.timeId)?.membros.length ?? 0;
  const n = t.votos.length;
  if (total && t.status === 'votacao') return `${n} de ${total} ${total === 1 ? 'votou' : 'votaram'}`;
  return n === 1 ? '1 pessoa votou' : `${n} pessoas votaram`;
}

/** Cor do custo-benefício: acima de 1,5 compensa bem; abaixo de 1 custa mais do que rende. */
const razaoClasse = (r) => (r >= 1.5 ? 'good' : r < 1 ? 'bad' : '');

/** "8,5 sem" com semanas estimadas; "7 a 10 sem" quando vale a faixa da complexidade. */
function semanasTexto(e) {
  const n = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return e.porFaixa ? `${n(e.semMin)} a ${n(e.semMax)} sem` : `${decimal(e.media)} sem`;
}

const svgIco = (d) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICO = {
  edit: svgIco('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  discard: svgIco('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>'),
  reopen: svgIco('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  calendar: svgIco('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  trash: svgIco('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>'),
};

function cxTag(t, editavel = false) {
  const e = estimativaDe(t, cfg());
  if (!e?.final) {
    return editavel ? `<button type="button" class="tag tag-add" data-act="estimate" data-id="${t.id}">${icons.plus} Estimar</button>` : '';
  }
  const title = e.porFaixa
    ? `Complexidade ${esc(e.final)}: faixa de ${faixaTexto(e.faixa).toLowerCase()} semanas`
    : `${decimal(e.semMin)} a ${decimal(e.semMax)} semanas${e.manual ? ' · complexidade ajustada pelo admin' : ''}`;
  const texto = `${esc(e.final)}${e.marcada && !e.manual ? '*' : ''} · ${semanasTexto(e)}`;
  return editavel
    ? `<button type="button" class="tag tag-cx tag-btn" style="background:${corDe(e.final, cfg())}" data-act="estimate" data-id="${t.id}" title="${title} · clique para mudar">${texto}</button>`
    : `<span class="tag tag-cx" style="background:${corDe(e.final, cfg())}" title="${title}">${texto}</span>`;
}

// ── Painel lateral ───────────────────────────────────────────────────────

let drawerCleanup = null;
let drawerKeys = null; // atalhos de teclado do painel aberto
let drawerGuard = null; // () => true quando há alteração não salva

function openDrawer({ title, lead = '', body, foot, mount, size = '' }) {
  drawerKeys = null;
  drawerGuard = null;
  $('drawerTitle').textContent = title;
  $('drawerLead').textContent = lead;
  $('drawerBody').innerHTML = body;
  $('drawerBody').scrollTop = 0;
  $('drawerFoot').innerHTML = foot;
  $('drawerFoot').querySelector('.btn-primary')?.setAttribute('title', 'Ctrl+Enter');
  $('drawer').className = `drawer${size ? ` ${size}` : ''}`;
  $('drawer').hidden = false;
  $('drawerBackdrop').hidden = false;
  const html = document.documentElement;
  if (!html.classList.contains('drawer-lock')) html.style.setProperty('--scrollbar-w', `${innerWidth - html.clientWidth}px`);
  html.classList.add('drawer-lock');
  drawerCleanup = mount?.() ?? null;
  drawerScrollCue();
  const first = $('drawerBody').querySelector('input:not([type=checkbox]), textarea, button');
  first?.focus();
}

async function requestClose() {
  if ($('drawer').classList.contains('saving')) return; // espera terminar de salvar
  if (drawerGuard?.()) {
    const ok = await Dialog.fire({
      title: 'Descartar as alterações?', text: 'O que foi mudado neste painel não foi salvo.', icon: 'warning',
      showCancelButton: true, confirmButtonText: 'Descartar', cancelButtonText: 'Continuar editando',
    });
    if (!ok.isConfirmed) return;
  }
  closeDrawer();
}

/** Linha sob o cabeçalho e sobre o rodapé só quando há conteúdo escondido. */
function drawerScrollCue() {
  const b = $('drawerBody');
  const d = $('drawer');
  d.classList.toggle('scrolled', b.scrollTop > 2);
  d.classList.toggle('can-scroll', b.scrollTop + b.clientHeight < b.scrollHeight - 2);
}

function closeDrawer() {
  $('drawer').hidden = true;
  $('drawerBackdrop').hidden = true;
  document.documentElement.classList.remove('drawer-lock');
  drawerCleanup?.();
  drawerCleanup = null;
}

const drawerOpen = () => !$('drawer').hidden;

let openMenu = null;
function closeMenu(focus = false) {
  if (!openMenu) return;
  openMenu.nextElementSibling.hidden = true;
  openMenu.setAttribute('aria-expanded', 'false');
  if (focus) openMenu.focus();
  openMenu = null;
}

/**
 * Botão em andamento: spinner, rótulo de progresso e largura fixa (o botão não
 * encolhe nem pula). O painel inteiro fica sem cliques até terminar.
 */
async function busy(btn, fn, rotulo = 'Salvando…') {
  const html = btn.innerHTML;
  btn.style.minWidth = `${btn.offsetWidth}px`;
  btn.disabled = true;
  btn.classList.add('loading');
  btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>${rotulo}`;
  btn.setAttribute('aria-busy', 'true');
  const painel = btn.closest('.drawer');
  painel?.classList.add('saving');
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.classList.remove('loading');
    btn.innerHTML = html;
    btn.style.minWidth = '';
    btn.removeAttribute('aria-busy');
    painel?.classList.remove('saving');
  }
}

/** Card em andamento: fica esmaecido, sem cliques e com um spinner no canto. */
async function noCard(id, fn) {
  const el = document.querySelector(`[data-topic="${id}"]`);
  el?.classList.add('pending');
  try {
    return await fn();
  } finally {
    document.querySelector(`[data-topic="${id}"]`)?.classList.remove('pending');
  }
}

// ── Novo tópico / editar ─────────────────────────────────────────────────

function topicForm(t = null) {
  const times = t && eu().admin ? state.data.times.filter((x) => x.ativo || x.id === t.timeId) : timesParaCriar();
  const cats = state.data.categorias.filter((c) => c.ativo || c.id === t?.categoriaId);
  const timePadrao = t?.timeId ?? (Number(state.team) || eu().times[0] || times[0]?.id);
  openDrawer({
    title: t ? 'Editar tópico' : 'Novo tópico',
    lead: t ? '' : 'Uma melhoria técnica para o time classificar.',
    body: `
      <div class="field"><label for="fTitulo">Tópico</label>
        <input class="input" id="fTitulo" maxlength="160" placeholder="Atualizar o PHP para a versão 8.3" value="${esc(t?.titulo ?? '')}"></div>
      <div class="row2">
        <div class="field"><label for="fTime">Time</label>
          <select class="input" id="fTime">${times.map((x) => `<option value="${x.id}" data-dot="var(--c-${x.cor})"${x.id === timePadrao ? ' selected' : ''}>${esc(x.nome)}</option>`).join('')}</select></div>
        <div class="field"><label for="fCat">Categoria</label>
          <select class="input" id="fCat"><option value="">Sem categoria</option>${cats.map((c) => `<option value="${c.id}" data-dot="var(--c-${c.cor})"${c.id === t?.categoriaId ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label for="fContexto">Contexto</label>
        <textarea class="input" id="fContexto" maxlength="4000" placeholder="Por que importa, riscos e o que muda para a equipe.">${esc(t?.contexto ?? '')}</textarea></div>`,
    foot: `${t && eu().admin ? '<button type="button" class="btn btn-danger" id="fDelete">Excluir</button>' : ''}
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="fSave">${t ? 'Salvar' : 'Criar tópico'}</button>`,
    mount() {
      const save = $('fSave');
      const sync = () => { save.disabled = !$('fTitulo').value.trim(); };
      $('fTitulo').addEventListener('input', sync);
      sync();
      save.addEventListener('click', () => busy(save, async () => {
        const body = {
          titulo: $('fTitulo').value.trim(),
          timeId: Number($('fTime').value),
          categoriaId: Number($('fCat').value) || null,
          contexto: $('fContexto').value.trim(),
        };
        let resposta;
        try {
          resposta = t ? await api('PUT', `/v1/backlog/topicos/${t.id}`, body) : await api('POST', '/v1/backlog/topicos', body);
        } catch (e) {
          Toast.fire({ icon: 'error', title: e.message });
          return;
        }
        closeDrawer();
        if (!t && state.status !== 'votacao') trocarAba('votacao');
        state.flash = t?.id ?? resposta?.id ?? null;
        await aplicar(resposta);
        state.flash = null;
        Toast.fire({ icon: 'success', title: t ? 'Tópico salvo' : 'Tópico criado' });
      }));
      $('fDelete')?.addEventListener('click', () => deleteTopic(t));
      const inicial = JSON.stringify([$('fTitulo').value, $('fTime').value, $('fCat').value, $('fContexto').value]);
      drawerGuard = () => JSON.stringify([$('fTitulo').value, $('fTime').value, $('fCat').value, $('fContexto').value]) !== inicial;
    },
  });
}

async function deleteTopic(t) {
  const ok = await Dialog.fire({
    title: 'Excluir este tópico?', text: 'Os votos e a estimativa saem junto.', icon: 'warning',
    showCancelButton: true, confirmButtonText: 'Excluir', cancelButtonText: 'Cancelar',
  });
  if (!ok.isConfirmed) return;
  $('drawer').classList.add('saving');
  const ok2 = await noCard(t.id, () => action(() => api('DELETE', `/v1/backlog/topicos/${t.id}`), 'Tópico excluído'));
  $('drawer').classList.remove('saving');
  if (ok2 && drawerOpen()) closeDrawer();
}

// ── Como funciona ────────────────────────────────────────────────────────

function howItWorks() {
  Dialog.fire({
    title: 'Como funciona',
    width: 620,
    confirmButtonText: 'Entendi',
    html: `<div class="howto">
      <ol class="howto-steps">
        <li><strong>Sugestão</strong><span>Alguém do time cria um tópico com a melhoria técnica.</span></li>
        <li><strong>Voto</strong><span>Cada membro classifica pelo MoSCoW e dá notas de benefício e custo, de 1 a 5.</span></li>
        <li><strong>Prioridade</strong><span>A lista ordena pelo MoSCoW médio e, no empate, pelo custo-benefício.</span></li>
        <li><strong>Seleção</strong><span>O tech lead estima, seleciona, distribui por trimestre e cria o card no Kanboard.</span></li>
      </ol>
      <table class="howto-table">
        <thead><tr><th>MoSCoW</th><th>Significa</th><th>Peso</th></tr></thead>
        <tbody>${ORDEM_MOSCOW.map((k) => `<tr><td><span class="dist"><span class="${k}">${MOSCOW[k].nome}</span></span></td>
          <td><strong>${MOSCOW[k].pt}</strong> · ${MOSCOW[k].desc.toLowerCase()}</td><td>${MOSCOW[k].peso}</td></tr>`).join('')}</tbody>
      </table>
      <p class="howto-note"><strong>Custo-benefício</strong> é o benefício médio dividido pelo custo médio. Acima de 1, o ganho supera o esforço.</p>
    </div>`,
  });
}

// ── Detalhes ─────────────────────────────────────────────────────────────

function detailsForm(t) {
  const sc = pontuar(t.votos);
  const e = estimativaDe(t, cfg());
  const cat = catById(t.categoriaId);
  const time = timeById(t.timeId);
  const votos = [...t.votos].sort((a, b) => (MOSCOW[b.moscow]?.peso ?? 0) - (MOSCOW[a.moscow]?.peso ?? 0) || a.nome.localeCompare(b.nome));
  const membros = time?.membros ?? [];
  const faltam = t.status === 'votacao' ? membros.filter((m) => !t.votos.some((v) => v.id === m.id)) : [];
  const primaria = podeVotar(t)
    ? `<button type="button" class="btn btn-primary" data-act="vote" data-id="${t.id}">${t.votos.some((v) => v.id === eu().id) ? 'Alterar voto' : 'Votar'}</button>`
    : eu().admin && t.status === 'votacao' ? `<button type="button" class="btn btn-primary" data-act="start" data-id="${t.id}">Selecionar</button>` : '';
  openDrawer({
    title: t.titulo,
    lead: [STATUS[t.status].titulo, time?.nome, cat?.nome, t.trimestre ? nomeTrimestre(t.trimestre) : ''].filter(Boolean).join(' · '),
    body: `
      ${t.contexto ? `<p class="detail-context">${esc(t.contexto)}</p>` : '<p class="muted">Sem contexto.</p>'}
      <section class="detail-block">
        <h3>Votação</h3>
        ${sc.votos ? `<div class="detail-score">
            <span class="score ${sc.moscow} mini"><b>${sc.moscow}</b><span>${moscowTexto(sc.moscow)}</span></span>
            <div class="metrics"><span>Benefício <strong>${decimal(sc.beneficio)}</strong></span><span>Custo <strong>${decimal(sc.custo)}</strong></span>
              <span>Custo-benefício <strong class="ratio ${razaoClasse(sc.razao)}">${decimal(sc.razao)}</strong></span></div></div>
          <table class="cap-table votes"><thead><tr><th>Pessoa</th><th>MoSCoW</th><th>Benefício</th><th>Custo</th></tr></thead>
            <tbody>${votos.map((v) => `<tr><td>${esc(v.nome)}${v.id === eu().id ? ' <span class="muted">(você)</span>' : ''}</td>
              <td><span class="dist"><span class="${v.moscow}" title="${moscowTexto(v.moscow)}">${MOSCOW[v.moscow].nome}</span></span></td><td>${v.beneficio}</td><td>${v.custo}</td></tr>`).join('')}</tbody></table>`
          : '<p class="muted">Ninguém votou ainda.</p>'}
        ${faltam.length ? `<p class="help">Ainda não votaram: ${faltam.map((m) => esc(m.nome)).join(', ')}.</p>` : ''}
      </section>
      <section class="detail-block">
        <h3>Estimativa</h3>
        ${e ? `<div class="estimate-main"><span class="cx-chip big" style="background:${corDe(e.final, cfg())}">${esc(e.final)}${e.marcada && !e.manual ? '*' : ''}</span>
          <div><strong>${decimal(e.semMin)} a ${decimal(e.semMax)} semanas</strong><span>${e.porFaixa ? 'Faixa da complexidade escolhida' : `média de ${decimal(e.media)} semanas${e.manual ? ' · complexidade ajustada pelo admin' : ''}`}</span></div></div>`
          : '<p class="muted">Sem estimativa.</p>'}
      </section>
      ${t.card ? `<section class="detail-block"><h3>Kanboard</h3><button type="button" class="tag tag-card" data-act="card-open" data-id="${t.id}">Card #${t.card.tarefa} ${icons.external}</button></section>` : ''}
      <p class="byline">Criado por ${esc(t.autor.nome || 'alguém')} em ${dia(t.criadoEm)}${t.editadoPor ? ` · editado por ${esc(t.editadoPor)}` : ''}</p>`,
    foot: `<button type="button" class="btn btn-secondary" data-close>Fechar</button>${primaria}`,
  });
}

// ── Voto ─────────────────────────────────────────────────────────────────

/** Próximo tópico visível que ainda espera o voto da pessoa. */
function proximoPendente(atual) {
  const lista = visiveis().map(({ t }) => t).filter((t) => t.id !== atual.id && aguardaMeuVoto(t));
  return lista[0] ?? null;
}

function voteForm(t) {
  const meu = t.votos.find((v) => v.id === eu().id);
  const voto = { moscow: meu?.moscow ?? '', beneficio: meu?.beneficio ?? 0, custo: meu?.custo ?? 0 };
  const NIVEL = ['', 'Muito baixo', 'Baixo', 'Médio', 'Alto', 'Muito alto'];
  const nivel = (name) => (voto[name] ? `${voto[name]} · ${NIVEL[voto[name]]}` : 'Sem nota');
  const scale = (name, n) => `<div class="scale" data-scale="${name}">${[1, 2, 3, 4, 5].map((v) =>
    `<button type="button" data-v="${v}" class="${voto[name] === v ? 'on' : ''}" aria-pressed="${voto[name] === v}">${v}</button>`).join('')}</div>${n}`;
  openDrawer({
    title: meu ? 'Seu voto' : 'Votar',
    lead: t.titulo,
    body: `
      <div class="field"><span class="label">MoSCoW</span>
        <div class="choice" id="vMoscow">${ORDEM_MOSCOW.map((k) => `<button type="button" data-k="${k}" class="${k}${voto.moscow === k ? ' on' : ''}" aria-pressed="${voto.moscow === k}">
          <span class="choice-key">${k}</span><span class="choice-text"><b>${MOSCOW[k].nome} <i>· ${MOSCOW[k].pt.toLowerCase()}</i></b><span>${MOSCOW[k].desc}</span></span></button>`).join('')}</div>
        <span class="help">Atalho: teclas M, S, C e W.</span></div>
      <div class="field"><span class="label">Benefício <span class="level" data-level="beneficio">${nivel('beneficio')}</span></span>
        ${scale('beneficio', '<div class="scale-ends"><span>Pouco ganho</span><span>Muito ganho</span></div>')}</div>
      <div class="field"><span class="label">Custo <span class="level" data-level="custo">${nivel('custo')}</span></span>
        ${scale('custo', '<div class="scale-ends"><span>Pouco esforço e risco</span><span>Muito esforço e risco</span></div>')}</div>`,
    foot: `${meu ? '<button type="button" class="btn btn-danger" id="vRemove">Remover voto</button>' : ''}
      ${proximoPendente(t) ? '<button type="button" class="btn btn-secondary" id="vNext">Salvar e próximo</button>' : '<button type="button" class="btn btn-secondary" data-close>Cancelar</button>'}
      <button type="button" class="btn btn-primary" id="vSave">Salvar voto</button>`,
    mount() {
      const save = $('vSave');
      const sync = () => {
        const ok = Boolean(voto.moscow && voto.beneficio && voto.custo);
        save.disabled = !ok;
        if ($('vNext')) $('vNext').disabled = !ok;
      };
      sync();
      $('vMoscow').addEventListener('click', (e) => {
        const b = e.target.closest('[data-k]');
        if (!b) return;
        voto.moscow = b.dataset.k;
        $('vMoscow').querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        sync();
      });
      document.querySelectorAll('[data-scale]').forEach((box) => box.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (!b) return;
        voto[box.dataset.scale] = Number(b.dataset.v);
        document.querySelector(`[data-level="${box.dataset.scale}"]`).textContent = nivel(box.dataset.scale);
        box.querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        sync();
      }));
      save.addEventListener('click', () => busy(save, async () => {
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}/voto`, voto), 'Voto salvo', null, t.id);
        if (ok) closeDrawer();
      }));
      $('vNext')?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}/voto`, voto), 'Voto salvo');
        if (!ok) return;
        const prox = proximoPendente(t);
        if (prox) voteForm(prox); else closeDrawer();
      }));
      drawerKeys = (e) => {
        if (e.target.matches('input, textarea')) return;
        const k = e.key.toUpperCase();
        if (ORDEM_MOSCOW.includes(k)) $('vMoscow').querySelector(`[data-k="${k}"]`)?.click();
      };
      $('vRemove')?.addEventListener('click', async () => {
        const ok = await action(() => api('DELETE', `/v1/backlog/topicos/${t.id}/voto`), 'Voto removido');
        if (ok) closeDrawer();
      });
    },
  });
}

// ── Decisão do tech lead ─────────────────────────────────────────────────

function cardDescription(t, trimestre) {
  const sc = pontuar(t.votos);
  const linhas = [`**Backlog técnico** · ${nomeTrimestre(trimestre || t.trimestre)}`];
  if (sc.votos) {
    linhas.push(`MoSCoW: ${moscowTexto(sc.moscow)}, ${sc.votos} ${sc.votos === 1 ? 'voto' : 'votos'} · Benefício ${decimal(sc.beneficio)} · Custo ${decimal(sc.custo)} · Custo-benefício ${decimal(sc.razao)}`);
  }
  if (t.contexto) linhas.push('', t.contexto);
  return linhas.join('\n');
}

/**
 * Seleção pelo tech lead (status "andamento") e distribuição por trimestre.
 * selecionar = true: tópico em votação vai para Selecionados; o trimestre pode ficar para depois.
 */
const nFmt = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

function quarterForm(t, { selecionar = false } = {}) {
  const sc = pontuar(t.votos);
  const e = estimativaDe(t, cfg());
  const time = timeById(t.timeId);
  const anos = [...new Set(trimestres().map((q) => q.slice(0, 4)))];
  let escolhido = t.trimestre || '';
  openDrawer({
    title: selecionar ? 'Selecionar tópico' : 'Trimestre',
    lead: t.titulo,
    body: `
      <div class="pick-summary">
        ${sc.votos ? `<span class="dist"><span class="${sc.moscow}">${MOSCOW[sc.moscow].nome}</span></span> ${MOSCOW[sc.moscow].pt} · ${participacao(t)} · custo-benefício ${decimal(sc.razao)}` : 'Sem votos ainda'}
        <br>${e ? `Estimativa <strong>${esc(e.final)}</strong> · ${semanasTexto(e)}` : 'Sem estimativa'}
      </div>
      <div class="field"><span class="label">Trimestre</span>
        <div class="quarter-pick" id="qPick">
          ${anos.map((a) => `<div class="quarter-year"><span class="quarter-year-label">${a}</span><div class="quarter-grid">${[1, 2, 3, 4].map((n) => {
            const q = `${a}-T${n}`;
            const u = time ? uso(time, q, { ...t, trimestre: '' }) : null;
            const orc = u?.orcamento?.max;
            const usado = u ? u.media : 0;
            return `<button type="button" class="qbtn" data-q="${q}"><b>${n}º tri</b><small>${orc ? `${nFmt(usado)} de ${nFmt(orc)} sem` : `${nFmt(usado)} sem planejadas`}</small><i class="qbar${orc && usado > orc ? ' over' : ''}"><i style="width:${orc ? Math.min(100, (usado / orc) * 100) : 0}%"></i></i></button>`;
          }).join('')}</div></div>`).join('')}
          <button type="button" class="qbtn later" data-q=""><b>Definir depois</b><small>Fica em Selecionados, no grupo “Sem trimestre”</small></button>
        </div>
      </div>
      <div class="budget" id="dBudget" aria-live="polite"></div>
      ${selecionar ? '<p class="help">O card no Kanboard é criado depois, na coluna Selecionados.</p>' : ''}
      <p class="help">Cada trimestre mostra as semanas já planejadas para ${esc(time?.nome ?? 'o time')}, sem contar este tópico.</p>`,
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="dSave">${selecionar ? 'Selecionar' : 'Salvar'}</button>`,
    mount() {
      const budget = () => {
        document.querySelectorAll('#qPick [data-q]').forEach((b) => { b.classList.toggle('active', b.dataset.q === escolhido); b.setAttribute('aria-pressed', b.dataset.q === escolhido); });
        const el = $('dBudget');
        el.className = 'budget';
        if (!escolhido || !time) {
          el.innerHTML = '';
          return;
        }
        const u = uso(time, escolhido, { ...t, trimestre: escolhido });
        const linhas = [];
        if (u.orcamento) {
          const passou = u.media > u.orcamento.max;
          linhas.push(`${esc(time.nome)} em ${nomeTrimestre(escolhido)}: ${decimal(u.media)} de até ${decimal(u.orcamento.max)} semanas do orçamento ${esc(u.orcamento.sigla)}${passou ? `, <strong>${decimal(u.media - u.orcamento.max)} acima</strong>` : ''}.`);
          if (passou) el.className = 'budget over';
        }
        if (u.base) linhas.push(`${pct((u.media / u.base) * 100)} da capacidade do trimestre (${decimal(u.base)} semanas).`);
        if (!e) linhas.push('Sem estimativa: o tópico não entra na soma.');
        el.innerHTML = linhas.map((l) => `<p>${l}</p>`).join('') || '';
      };
      $('qPick').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-q]');
        if (!b) return;
        escolhido = b.dataset.q;
        budget();
      });
      budget();
      const save = $('dSave');
      save.addEventListener('click', () => busy(save, async () => {
        const body = { trimestre: escolhido || null, ...(selecionar ? { status: 'andamento' } : {}) };
        const msg = selecionar
          ? (escolhido ? `Selecionado para o ${nomeTrimestre(escolhido)}` : 'Selecionado · trimestre a definir')
          : (escolhido ? `Movido para o ${nomeTrimestre(escolhido)}` : 'Trimestre removido');
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, body), msg, null, t.id);
        if (!ok) return;
        closeDrawer();
        if (selecionar) { state.view = 'lista'; trocarAba('andamento'); render(); }
      }));
    },
  });
}

// ── Card no Kanboard ─────────────────────────────────────────────────────
// O card nasce pela Nova solicitação da extensão (backlog do RH NET Social ou do SCI WEB),
// o mesmo caminho do Kanboard e do painel de erros. Se a solicitação já existe, basta o link.

const BACKLOGS = { 43: 'RH NET Social', 216: 'SCI WEB' };
const normalTxt = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Backlog sugerido: pelo nome do time; senão o último usado na Nova solicitação; senão RH NET Social. */
async function backlogPadrao(t) {
  const time = normalTxt(timeById(t.timeId)?.nome);
  if (time.includes('sciweb')) return '216';
  if (time.includes('rhnet')) return '43';
  try {
    const d = (await chrome.storage.local.get('kanboardRequestDefaults')).kanboardRequestDefaults;
    if (BACKLOGS[d?.sistemaId]) return String(d.sistemaId);
  } catch (e) { /* sem padrão salvo */ }
  return '43';
}

/** Título no padrão dos cards: "(Projeto - Tópico) descrição". Trocar o backlog no formulário troca o projeto. */
const tituloSolicitacao = (t, sistemaId) =>
  `(${BACKLOGS[sistemaId]} - ${catById(t.categoriaId)?.nome || 'Backlog técnico'}) ${t.titulo}`.slice(0, 150);

/** Link do card (/sprint/<projeto>/solicitacao/<nº> ou ?task_id=), ou só o número. */
function lerLinkCard(texto) {
  const s = String(texto || '').trim();
  let m = /\/sprint\/(\d+)\/solicitacao\/(\d+)/i.exec(s);
  if (m) return { projeto: Number(m[1]), tarefa: Number(m[2]) };
  m = /[?&]task_id=(\d+)/i.exec(s);
  if (m) return { projeto: Number(/[?&]project_id=(\d+)/i.exec(s)?.[1]) || null, tarefa: Number(m[1]) };
  m = /^#?\s*(\d{1,7})$/.exec(s);
  return m ? { projeto: null, tarefa: Number(m[1]) } : null;
}

async function ligarCard(t, card, okMsg) {
  return action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { card: { projeto: card.projeto, tarefa: card.tarefa } }),
    okMsg, `Card #${card.tarefa} sem ligação com o tópico`, t.id);
}

/** Abre a Nova solicitação preenchida com o tópico; criada, o card fica ligado a ele. */
async function abrirSolicitacao(t, sistemaId) {
  const Request = globalThis.SKTRequest;
  if (!Request) {
    Toast.fire({ icon: 'error', title: 'O formulário da Nova solicitação não carregou. Recarregue a página.' });
    return;
  }
  if (Request.isOpen()) return;
  closeDrawer();
  if (!(await Request.garantirConta())) return;
  Request.open({
    sistemaId,
    origem: 'Do backlog técnico',
    subtitulo: 'Preenchida com o tópico. Ao criar, o card fica ligado a ele.',
    // tipo, classificação, criticidade e status vêm dos padrões do formulário
    valores: { titulo: tituloSolicitacao(t, sistemaId), descricao: cardDescription(t, t.trimestre) },
    onDone: (res) => noCard(t.id, async () => {
      if (!res?.solicitacaoId) {
        Dialog.fire({
          icon: 'warning', title: 'Solicitação sem número',
          text: 'A Intranet não informou o número da solicitação. O card pode ser ligado depois pelo link, em “Já tem card”.',
          confirmButtonText: 'Entendi',
        });
        return;
      }
      let card;
      try {
        card = await kb('linkSolicitacao', {
          solicitacaoId: res.solicitacaoId, titulo: res.payload?.titulo || '', sistemaId: res.payload?.sistemaId || sistemaId,
        });
      } catch (e) {
        card = { projeto: Number(res.payload?.sistemaId || sistemaId), tarefa: Number(res.solicitacaoId) };
      }
      await ligarCard(t, card, res.manualStep2 ? `Card #${card.tarefa} criado · classificação pendente na Intranet` : `Card #${card.tarefa} criado`);
    }),
  });
}

async function cardForm(t) {
  const padrao = await backlogPadrao(t);
  let modo = 'nova';
  let achado = null; // { projeto, tarefa, titulo } do link colado
  openDrawer({
    title: 'Card no Kanboard',
    lead: t.titulo,
    body: `
      <div class="segmented wide" id="cModo" role="tablist" aria-label="Origem do card">
        <button type="button" role="tab" data-modo="nova">Nova solicitação</button>
        <button type="button" role="tab" data-modo="link">Já tem card</button>
      </div>
      <div id="cNova" class="mode-panel">
        <p class="help">O formulário da Nova solicitação abre preenchido com o tópico. O card nasce no backlog do RH NET Social ou do SCI WEB, que dá para trocar no formulário.</p>
        <div class="field"><span class="label">A solicitação leva</span>
          <div class="card-preview"><strong>${esc(tituloSolicitacao(t, padrao))}</strong><p>${esc(cardDescription(t, t.trimestre)).replace(/\*\*(.+?)\*\*/g, '$1').replace(/\n/g, '<br>')}</p></div></div>
      </div>
      <div id="cLink" class="mode-panel" hidden>
        <div class="field"><label for="cUrl">Link do card</label>
          <input class="input" id="cUrl" autocomplete="off" spellcheck="false" placeholder="kanboard.sci.com.br/sprint/43/solicitacao/12345"></div>
        <p class="help" id="cInfo" aria-live="polite">Aceita o link do card ou só o número.</p>
      </div>`,
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="cSave">Abrir Nova solicitação</button>`,
    mount() {
      const save = $('cSave');
      const info = $('cInfo');
      let timer = null;
      let consulta = 0;

      const update = () => {
        document.querySelectorAll('#cModo [data-modo]').forEach((b) => {
          const on = b.dataset.modo === modo;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on);
        });
        $('cNova').hidden = modo !== 'nova';
        $('cLink').hidden = modo !== 'link';
        save.textContent = modo === 'nova' ? 'Abrir Nova solicitação' : 'Vincular card';
        save.disabled = modo === 'link' && !achado;
      };

      const conferir = async () => {
        const lido = lerLinkCard($('cUrl').value);
        const n = ++consulta;
        achado = null;
        info.className = 'help';
        if (!$('cUrl').value.trim()) info.textContent = 'Aceita o link do card ou só o número.';
        else if (!lido) {
          info.textContent = 'Link sem número de card do Kanboard.';
          info.className = 'help warn';
        } else {
          info.textContent = `Conferindo o card #${lido.tarefa}…`;
          try {
            const c = await kb('lerCard', { tarefa: lido.tarefa });
            if (n !== consulta) return;
            achado = c;
            info.innerHTML = `<strong>Card #${c.tarefa}</strong> · ${esc(c.titulo)}`;
          } catch (e) {
            if (n !== consulta) return;
            // sem como conferir (conta, rede): com o projeto no link, dá para ligar mesmo assim
            if (lido.projeto) {
              achado = { ...lido, titulo: '' };
              info.textContent = `Card #${lido.tarefa} sem conferência no Kanboard: ${e.message}`;
            } else info.textContent = e.message;
            info.className = 'help warn';
          }
        }
        update();
      };

      $('cModo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-modo]');
        if (!b) return;
        modo = b.dataset.modo;
        update();
        if (modo === 'link') $('cUrl').focus();
      });
      $('cUrl').addEventListener('input', () => {
        clearTimeout(timer);
        achado = null;
        update();
        timer = setTimeout(conferir, 350);
      });
      $('cUrl').addEventListener('paste', () => { clearTimeout(timer); setTimeout(conferir, 0); });

      save.addEventListener('click', () => {
        if (modo === 'nova') { abrirSolicitacao(t, padrao); return; }
        if (!achado) return;
        busy(save, async () => {
          const ok = await ligarCard(t, achado, `Card #${achado.tarefa} vinculado`);
          if (ok) closeDrawer();
        }, 'Vinculando…');
      });
      update();
      return () => clearTimeout(timer);
    },
  });
}

/** Executa, recarrega e avisa. Devolve true se deu certo. */
async function action(fn, okMsg, failPrefix = null, flashId = null) {
  let resposta;
  try {
    resposta = await fn();
  } catch (e) {
    Toast.fire({ icon: 'error', title: failPrefix ? `${failPrefix}: ${e.message}` : e.message });
    return false;
  }
  state.flash = flashId;
  await aplicar(resposta);
  state.flash = null;
  if (flashId) document.querySelector(`[data-topic="${flashId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (okMsg) Toast.fire({ icon: 'success', title: okMsg });
  return true;
}

// ── Estimativa e complexidade ────────────────────────────────────────────

function legendTable(destaque = null) {
  const escala = [...cfg().complexidades].sort((a, b) => a.max - b.max);
  return `<table class="cx-table">
    <thead><tr><th>Complexidade</th><th>Semanas</th><th>Erro aceito</th></tr></thead>
    <tbody>${escala.map((c) => `<tr class="${c.sigla === destaque ? 'on' : ''}">
      <td><span class="cx-chip" style="background:${corDe(c.sigla, cfg())}">${esc(c.sigla)}</span></td>
      <td>${faixaTexto(c)}</td><td>±${c.erro}%</td></tr>`).join('')}</tbody>
  </table>`;
}

function estimateForm(t) {
  const e = t.estimativa;
  const escala = [...cfg().complexidades].sort((a, b) => a.max - b.max);
  const temSemanas = e?.semMin != null;
  const st = {
    modo: temSemanas ? 'semanas' : 'complexidade',
    ajuste: temSemanas ? (e.complexidade || '') : '',
    escolhida: !temSemanas ? (e?.complexidade || '') : '',
  };
  openDrawer({
    title: 'Estimativa',
    lead: t.titulo,
    body: `
      <div class="segmented wide" id="eModo" role="tablist" aria-label="Como estimar">
        <button type="button" role="tab" data-modo="complexidade">Por complexidade</button>
        <button type="button" role="tab" data-modo="semanas">Por semanas</button>
      </div>

      <div id="eSemanas" class="mode-panel">
        <p class="help">Informe quantas semanas a melhoria deve levar. A complexidade sai sozinha pela escala.</p>
        <div class="row2">
          <div class="field"><label for="eMin">Semanas, mínimo</label><input class="input" id="eMin" type="number" min="0.1" step="0.5" inputmode="decimal" value="${temSemanas ? e.semMin : ''}"></div>
          <div class="field"><label for="eMax">Semanas, máximo</label><input class="input" id="eMax" type="number" min="0.1" step="0.5" inputmode="decimal" value="${temSemanas ? e.semMax : ''}"></div>
        </div>
        <div class="estimate" id="eResult" aria-live="polite"></div>
      </div>

      <div id="eComplexidade" class="mode-panel" hidden>
        <p class="help">Escolha a complexidade direto. A capacidade usa a faixa inteira dela.</p>
        <div class="cx-pick" role="radiogroup" aria-label="Complexidade">${escala.map((c) => `
          <button type="button" role="radio" data-sigla="${esc(c.sigla)}" aria-checked="false">
            <span class="cx-chip big" style="background:${corDe(c.sigla, cfg())}">${esc(c.sigla)}</span>
            <span><strong>${faixaTexto(c)} semanas</strong><small>erro aceito ±${c.erro}%</small></span>
          </button>`).join('')}</div>
      </div>`,
    foot: `${e ? '<button type="button" class="btn btn-danger" id="eClear">Remover</button>' : ''}
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="eSave">Salvar</button>`,
    mount() {
      const save = $('eSave');
      const valores = () => ({ min: parseFloat($('eMin').value.replace(',', '.')), max: parseFloat($('eMax').value.replace(',', '.')) });

      const renderSemanas = () => {
        const { min, max } = valores();
        const ok = min > 0 && max >= min;
        if (!ok) {
          $('eResult').innerHTML = min > 0 && max > 0 && max < min
            ? '<p class="help warn">O máximo é menor que o mínimo.</p>'
            : `<div class="estimate-empty">${legendTable()}</div>`;
          return false;
        }
        const c = classificar(min, max, cfg());
        const final = st.ajuste || c.sigla;
        const notas = [];
        if (c.lacuna) notas.push(`A média (${decimal(c.media)} sem) cai entre duas faixas e ficou na maior.`);
        if (c.acima) notas.push('A média passa da maior faixa da escala.');
        if (c.variacaoAlta) notas.push(`A estimativa varia ±${decimal(c.variacao)}%, acima do erro aceito para ${esc(c.sigla)} (±${c.faixa.erro}%). Vale estreitar o intervalo.`);
        $('eResult').innerHTML = `
          <div class="estimate-main">
            <span class="cx-chip big" style="background:${corDe(final, cfg())}">${esc(final)}${c.marcada && !st.ajuste ? '*' : ''}</span>
            <div><strong>${st.ajuste && st.ajuste !== c.sigla ? `Ajustada para ${esc(final)}` : `Complexidade ${esc(c.sigla)}`}</strong>
              <span>média de ${decimal(c.media)} semanas${st.ajuste && st.ajuste !== c.sigla ? ` · a escala indica ${esc(c.sigla)}` : ` · faixa ${faixaTexto(c.faixa).toLowerCase()} semanas`}</span></div>
          </div>
          ${notas.map((x) => `<p class="help warn">${x}</p>`).join('')}
          <details class="adjust"${st.ajuste ? ' open' : ''}>
            <summary>Ajustar complexidade</summary>
            <div class="chips">${['', ...escala.map((x) => x.sigla)].map((sg) => `<button type="button" class="chip${st.ajuste === sg ? ' active' : ''}" data-ajuste="${esc(sg)}">${sg ? esc(sg) : 'Automática'}</button>`).join('')}</div>
          </details>
          ${legendTable(final)}`;
        return true;
      };

      const renderComplexidade = () => {
        document.querySelectorAll('.cx-pick [data-sigla]').forEach((b) => {
          const on = b.dataset.sigla === st.escolhida;
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', on);
        });
        return Boolean(st.escolhida);
      };

      const update = () => {
        document.querySelectorAll('#eModo [data-modo]').forEach((b) => {
          const on = b.dataset.modo === st.modo;
          b.classList.toggle('active', on);
          b.setAttribute('aria-selected', on);
        });
        $('eSemanas').hidden = st.modo !== 'semanas';
        $('eComplexidade').hidden = st.modo !== 'complexidade';
        save.disabled = !(st.modo === 'semanas' ? renderSemanas() : renderComplexidade());
      };

      $('eModo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-modo]');
        if (!b) return;
        st.modo = b.dataset.modo;
        update();
        (st.modo === 'semanas' ? $('eMin') : document.querySelector('.cx-pick button'))?.focus();
      });
      ['eMin', 'eMax'].forEach((id) => $(id).addEventListener('input', update));
      $('eSemanas').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-ajuste]');
        if (!b) return;
        st.ajuste = b.dataset.ajuste;
        update();
      });
      $('eComplexidade').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-sigla]');
        if (!b) return;
        st.escolhida = b.dataset.sigla;
        update();
      });
      update();

      save.addEventListener('click', () => busy(save, async () => {
        const { min, max } = valores();
        const estimativa = st.modo === 'semanas'
          ? { semMin: min, semMax: max, complexidade: st.ajuste || null }
          : { semMin: null, semMax: null, complexidade: st.escolhida };
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { estimativa }), 'Estimativa salva', null, t.id);
        if (ok) closeDrawer();
      }));
      $('eClear')?.addEventListener('click', async () => {
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { estimativa: null }), 'Estimativa removida');
        if (ok) closeDrawer();
      });
    },
  });
}

// ── Capacidade ───────────────────────────────────────────────────────────

/** Uso de um time num período (trimestre "2027-T1" ou ano "2027"). */
function uso(time, periodo, extra = null) {
  const c = cfg();
  const cap = capacidade(time, c);
  const trimestral = periodo.includes('-T');
  const base = trimestral ? cap.trimestre : cap.anual;
  const itens = state.data.topicos
    .filter((t) => t.timeId === time.id && ['andamento', 'implementado'].includes(t.status) && noPeriodo(t.trimestre, periodo) && t.id !== extra?.id)
    .concat(extra ? [extra] : [])
    .map((t) => ({ t, e: estimativaDe(t, c) }));
  const estimados = itens.filter((x) => x.e);
  const soma = (k) => estimados.reduce((s, x) => s + x.e[k], 0);
  const orc = faixaDe(time.orcamento, c);
  const mult = trimestral ? 1 : 4;
  return {
    cap, base, itens, estimados,
    semMin: soma('semMin'), semMax: soma('semMax'), media: soma('media'),
    semEstimativa: itens.length - estimados.length,
    orcamento: orc ? { sigla: orc.sigla, min: orc.min * mult, max: orc.max * mult } : null,
  };
}

const periodoNome = (p) => (p.includes('-T') ? nomeTrimestre(p) : p);

function periodos() {
  const qs = trimestres();
  const anos = [...new Set(qs.map((q) => q.slice(0, 4)))];
  return anos.flatMap((a) => [a, ...qs.filter((q) => q.startsWith(a))]);
}

function renderCapacity() {
  if (!state.periodo) state.periodo = trimestreAtual();
  const times = state.data.times.filter((t) => t.ativo && (!state.team || t.id === Number(state.team)));
  const opts = periodos().map((p) => `<option value="${p}"${p === state.periodo ? ' selected' : ''}>${p.includes('-T') ? nomeTrimestre(p) : `Ano de ${p}`}</option>`).join('');
  const trimestral = state.periodo.includes('-T');
  const blocos = times.map((time) => {
    const u = uso(time, state.periodo);
    const semDevs = !time.devs;
    const p = (v) => (u.base ? pct((v / u.base) * 100) : '–');
    const barra = u.orcamento ? Math.min(100, (u.media / u.orcamento.max) * 100) : (u.base ? Math.min(100, (u.media / u.base) * 100) : 0);
    const passou = u.orcamento && u.media > u.orcamento.max;
    const linhas = u.itens.map(({ t, e }) => `<tr>
        <td>${esc(t.titulo)}${t.status === 'implementado' ? ' <span class="tag success">implementado</span>' : ''}</td>
        <td>${e ? `<span class="cx-chip" style="background:${corDe(e.final, cfg())}">${esc(e.final)}${e.marcada && !e.manual ? '*' : ''}</span>` : (eu().admin ? `<button type="button" class="btn btn-ghost btn-sm" data-act="estimate" data-id="${t.id}">Estimar</button>` : '<span class="muted">sem estimativa</span>')}</td>
        <td>${e ? `${decimal(e.semMin)} a ${decimal(e.semMax)} (${decimal(e.media)})` : '–'}</td>
        <td>${e && u.base ? `${p(e.semMin)} a ${p(e.semMax)}` : '–'}</td>
        <td>${e && u.base ? p(e.media) : '–'}</td></tr>`).join('');
    const periodo = trimestral ? 'do trimestre' : 'do ano';
    const n1 = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    const nTopicos = u.estimados.length;
    const pctOrc = (v) => (u.orcamento?.max ? pct((v / u.orcamento.max) * 100) : '');
    const orcPctMin = u.orcamento && u.base ? (u.orcamento.min / u.base) * 100 : 0;
    const orcPctMax = u.orcamento && u.base ? (u.orcamento.max / u.base) * 100 : 0;
    const avisos = [];
    if (semDevs) avisos.push('Número de devs não configurado: a capacidade não pode ser calculada.');
    if (passou) avisos.push(`O planejado passa do orçamento em ${decimal(u.media - u.orcamento.max)} semanas.`);
    if (u.orcamento && u.base && u.orcamento.max > u.base) avisos.push(`O orçamento ${esc(u.orcamento.sigla)} é maior que a capacidade ${periodo}.`);
    else if (orcPctMax >= 50) avisos.push(`O orçamento ${esc(u.orcamento.sigla)} ocupa até ${pct(orcPctMax)} da capacidade ${periodo}.`);
    if (u.semEstimativa) avisos.push(`${u.semEstimativa} ${u.semEstimativa === 1 ? 'tópico sem estimativa fica' : 'tópicos sem estimativa ficam'} fora da soma.`);
    const fato = (rotulo, valor, sub) => `<div class="cap-fact"><span class="cap-label">${rotulo}</span><strong>${valor}</strong>${sub ? `<span class="cap-sub">${sub}</span>` : ''}</div>`;
    return `<section class="cap-card">
      <header class="cap-head">
        <h2><span class="dot" style="${corVars(time.cor)}"></span>${esc(time.nome)}</h2>
        ${u.orcamento ? `<div class="meter-row"><div class="meter${passou ? ' over' : ''}" role="img" aria-label="${decimal(u.media)} de ${decimal(u.orcamento.max)} semanas do orçamento"><span style="width:${barra}%"></span></div>
          <span class="meter-text${passou ? ' over' : ''}">${decimal(u.media)} de ${n1(u.orcamento.max)} sem${u.orcamento.max ? ` · ${pctOrc(u.media)}` : ''}</span></div>` : ''}
      </header>
      <div class="cap-facts">
        ${fato('Planejado', `${decimal(u.media)} sem`, `${nTopicos ? `${nTopicos} ${nTopicos === 1 ? 'tópico' : 'tópicos'}` : 'nenhum tópico'}${u.base ? ` · ${p(u.media)} da capacidade` : ''}`)}
        ${u.orcamento
          ? fato('Orçamento', `<span class="cx-chip" style="background:${corDe(u.orcamento.sigla, cfg())}">${esc(u.orcamento.sigla)}</span> ${n1(u.orcamento.min)} a ${n1(u.orcamento.max)} sem`, u.base ? `${pct(orcPctMin)} a ${pct(orcPctMax)} da capacidade${trimestral ? '' : ' · 4 trimestres'}` : 'capacidade não configurada')
          : fato('Orçamento', '<span class="muted">Não definido</span>', 'nas configurações do time')}
        ${fato(`Capacidade ${periodo}`, semDevs ? '–' : `${n1(u.base)} sem`, semDevs ? 'devs não configurados' : `${time.devs} ${time.devs === 1 ? 'dev' : 'devs'} × ${n1(cfg().semanasPorDev)} sem${trimestral ? ' ÷ 4' : ''}`)}
      </div>
      ${avisos.length ? `<ul class="cap-alerts">${avisos.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
      ${u.itens.length ? `<table class="cap-table">
        <thead><tr><th>Tópico</th><th>Complexidade</th><th>Semanas (média)</th><th>% da capacidade</th><th>% média</th></tr></thead>
        <tbody>${linhas}</tbody>
        <tfoot><tr><td>Total</td><td></td><td>${decimal(u.semMin)} a ${decimal(u.semMax)} (${decimal(u.media)})</td><td>${u.base ? `${p(u.semMin)} a ${p(u.semMax)}` : '–'}</td><td>${u.base ? p(u.media) : '–'}</td></tr></tfoot>
      </table>` : `<p class="muted">Nenhum tópico selecionado ou implementado em ${periodoNome(state.periodo)}.</p>`}
    </section>`;
  }).join('');

  $('list').innerHTML = `
    <div class="toolbar cap-toolbar">
      <label class="cap-period" for="periodFilter"><span>Período</span><select class="input" id="periodFilter">${opts}</select></label>
      <span class="grow"></span>
      ${eu().admin ? '<button type="button" class="btn btn-secondary btn-sm" data-settings>Configurar capacidade</button>' : ''}
    </div>
    ${blocos || '<div class="empty"><strong>Nenhum time ativo</strong></div>'}
    <section class="cap-card cap-scale"><h2 class="cap-legend-title">Escala de complexidade</h2>
      <div class="scale-chips">${[...cfg().complexidades].sort((x, y) => x.max - y.max).map((c) => `<span class="scale-chip"><span class="cx-chip" style="background:${corDe(c.sigla, cfg())}">${esc(c.sigla)}</span>${faixaTexto(c).toLowerCase()} sem <span class="muted">±${c.erro}%</span></span>`).join('')}</div>
      <p class="help">Com semanas estimadas, a classe sai pela média; entre duas faixas, fica na maior (marcada com *). Só com a complexidade, conta a faixa inteira.</p></section>`;
  $('periodFilter').addEventListener('change', (e) => { state.periodo = e.target.value; renderCapacity(); });
}

// ── Relatório (dentro da página) ─────────────────────────────────────────

function renderReport() {
  const q = new URLSearchParams({ embed: '1', time: state.team || '', periodo: state.periodo || '' }).toString();
  const atual = $('list').querySelector('iframe.report-frame');
  if (atual && atual.dataset.q === q) return; // não recarrega a cada atualização da lista
  $('list').innerHTML = `<iframe class="report-frame" aria-label="Plano de melhorias técnicas" data-q="${q}" src="relatorio.html?${q}"></iframe>`;
}

// ── Configurações (admin) ────────────────────────────────────────────────

function settingsForm() {
  const d = state.data;
  const conf = {
    admins: d.admins.map((a) => ({ ...a })),
    times: d.times.map((t) => ({ ...t, membros: t.membros.map((m) => ({ ...m })) })),
    categorias: d.categorias.map((c) => ({ ...c })),
    capacidade: {
      semanasPorDev: cfg().semanasPorDev,
      complexidades: cfg().complexidades.map((c) => ({ ...c })),
    },
  };
  const pessoas = d.pessoas ?? [];
  const corOpts = (sel) => CORES.map(([v, n]) => `<option value="${v}" data-dot="var(--c-${v})"${v === sel ? ' selected' : ''}>${n}</option>`).join('');
  const pessoaOpts = (excluir) => {
    const ids = new Set(excluir.map((p) => p.id));
    const livres = pessoas.filter((p) => !ids.has(p.id));
    return `<option value="">${livres.length ? 'Adicionar pessoa' : 'Ninguém para adicionar'}</option>`
      + livres.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');
  };

  let aba = 'admins';
  const ABAS = [['admins', 'Admins'], ['times', 'Times'], ['capacidade', 'Capacidade'], ['categorias', 'Categorias']];
  const draw = () => {
    const body = $('drawerBody');
    const topo = body.scrollTop;
    body.innerHTML = `
      <div class="segmented tabs" role="tablist" aria-label="Seções">${ABAS.map(([k, n]) => `<button type="button" role="tab" data-tab="${k}" class="${k === aba ? 'active' : ''}" aria-selected="${k === aba}">${n}</button>`).join('')}</div>
      <section class="cfg-section" data-panel="admins">
        <h3>Admins</h3>
        <p class="help">Movem tópicos, definem o trimestre, criam cards e cuidam destas configurações.</p>
        <select class="input" data-add="admin">${pessoaOpts(conf.admins)}</select>
        <div class="items">${conf.admins.map((a, i) => `<div class="item"><span class="grow">${esc(a.nome)}</span>
          ${conf.admins.length > 1 ? `<button type="button" class="icon-btn" data-del="admin" data-i="${i}" aria-label="Remover ${esc(a.nome)}">${icons.close}</button>` : ''}</div>`).join('')}</div>
      </section>

      <section class="cfg-section" data-panel="times">
        <h3>Times</h3>
        <p class="help">Cada pessoa vota nos tópicos dos times em que está.</p>
        <div class="add-row"><input class="input" id="newTeam" placeholder="Novo time" maxlength="60">
          <select class="input" id="newTeamColor">${corOpts('roxo')}</select>
          <button type="button" class="btn btn-secondary" data-add="team" aria-label="Adicionar time">${icons.plus}</button></div>
        <div class="items">${conf.times.map((t, i) => `<div class="item team" style="${corVars(t.cor)}">
          <div class="team-top"><span class="dot"></span><span class="grow"><input value="${esc(t.nome)}" data-edit="team" data-i="${i}" aria-label="Nome do time"></span>
            <small>${t.membros.length} ${t.membros.length === 1 ? 'pessoa' : 'pessoas'}</small>
            <label class="switch" title="${t.ativo ? 'Ativo' : 'Inativo'}"><input type="checkbox" data-toggle="team" data-i="${i}"${t.ativo ? ' checked' : ''}><span class="track"></span></label></div>
          <div class="members">${t.membros.map((m, j) => `<span class="tag">${esc(m.nome)}<button type="button" data-del="member" data-i="${i}" data-j="${j}" aria-label="Tirar ${esc(m.nome)}">${icons.close}</button></span>`).join('')}</div>
          <select class="input" data-add="member" data-i="${i}">${pessoaOpts(t.membros)}</select>
          <div class="team-cap">
            <label>Devs <input class="input" type="number" min="0" max="200" value="${t.devs ?? 0}" data-edit="devs" data-i="${i}"></label>
            <label>Orçamento por trimestre <select class="input" data-edit="orc" data-i="${i}"><option value="">Nenhum</option>${conf.capacidade.complexidades.map((c) => `<option value="${esc(c.sigla)}" data-dot="${corDe(c.sigla, { complexidades: conf.capacidade.complexidades })}"${c.sigla === t.orcamento ? ' selected' : ''}>${esc(c.sigla)} · até ${c.max} sem</option>`).join('')}</select></label>
          </div>
        </div>`).join('')}</div>
      </section>

      <section class="cfg-section" data-panel="capacidade">
        <h3>Capacidade</h3>
        <p class="help">Capacidade do time = devs × semanas úteis por dev no ano. O trimestre usa um quarto disso.</p>
        <div class="row2">
          <div class="field"><label for="cSemanas">Semanas úteis por dev no ano</label><input class="input" id="cSemanas" type="number" min="1" max="52" value="${conf.capacidade.semanasPorDev}" data-cap="semanasPorDev"></div>
        </div>
        <span class="label">Escala de complexidade</span>
        <table class="cx-edit">
          <thead><tr><th>Sigla</th><th>Semanas, de</th><th>até</th><th>Erro %</th><th></th></tr></thead>
          <tbody>${conf.capacidade.complexidades.map((c, i) => `<tr>
            <td><input class="input" value="${esc(c.sigla)}" maxlength="4" data-cx="sigla" data-i="${i}" aria-label="Sigla"></td>
            <td><input class="input" type="number" min="0" step="0.5" value="${c.min}" data-cx="min" data-i="${i}" aria-label="Semanas, de"></td>
            <td><input class="input" type="number" min="0" step="0.5" value="${c.max}" data-cx="max" data-i="${i}" aria-label="Semanas, até"></td>
            <td><input class="input" type="number" min="0" max="100" value="${c.erro}" data-cx="erro" data-i="${i}" aria-label="Erro aceito"></td>
            <td>${conf.capacidade.complexidades.length > 1 ? `<button type="button" class="icon-btn" data-del="cx" data-i="${i}" aria-label="Remover ${esc(c.sigla)}">${icons.close}</button>` : ''}</td></tr>`).join('')}</tbody>
        </table>
        <button type="button" class="btn btn-ghost btn-sm add-cx" data-add="cx">Adicionar faixa</button>
      </section>

      <section class="cfg-section" data-panel="categorias">
        <h3>Categorias</h3>
        <p class="help">Categorias desligadas não aparecem no novo tópico.</p>
        <div class="add-row"><input class="input" id="newCat" placeholder="Nova categoria" maxlength="40">
          <select class="input" id="newCatColor">${corOpts('cinza')}</select>
          <button type="button" class="btn btn-secondary" data-add="cat" aria-label="Adicionar categoria">${icons.plus}</button></div>
        <div class="items">${conf.categorias.map((c, i) => `<div class="item" style="${corVars(c.cor)}"><span class="dot"></span>
          <span class="grow"><input value="${esc(c.nome)}" data-edit="cat" data-i="${i}" aria-label="Nome da categoria"></span>
          <label class="switch" title="${c.ativo ? 'Ativa' : 'Desligada'}"><input type="checkbox" data-toggle="cat" data-i="${i}"${c.ativo ? ' checked' : ''}><span class="track"></span></label></div>`).join('')}</div>
      </section>`;
    body.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== aba; });
    body.scrollTop = topo;
    drawerScrollCue();
  };

  openDrawer({
    title: 'Configurações',
    lead: 'Na lista de pessoas aparece quem já entrou na extensão.',
    body: '',
    size: 'wide',
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="cSave">Salvar</button>`,
    mount() {
      draw();
      const inicial = JSON.stringify(conf);
      drawerGuard = () => JSON.stringify(conf) !== inicial;
      const body = $('drawerBody');
      const pessoa = (id) => pessoas.find((p) => p.id === Number(id));
      const onChange = (e) => {
        const el = e.target;
        const i = Number(el.dataset.i);
        if (el.dataset.add === 'admin' && el.value) { conf.admins.push({ id: pessoa(el.value).id, nome: pessoa(el.value).nome }); draw(); }
        if (el.dataset.add === 'member' && el.value) { conf.times[i].membros.push({ id: pessoa(el.value).id, nome: pessoa(el.value).nome }); draw(); }
        if (el.dataset.toggle === 'team') conf.times[i].ativo = el.checked;
        if (el.dataset.edit === 'orc') conf.times[i].orcamento = el.value || null;
        if (el.dataset.toggle === 'cat') conf.categorias[i].ativo = el.checked;
      };
      const onInput = (e) => {
        const el = e.target;
        if (el.dataset.edit === 'team') conf.times[Number(el.dataset.i)].nome = el.value;
        if (el.dataset.edit === 'cat') conf.categorias[Number(el.dataset.i)].nome = el.value;
        if (el.dataset.edit === 'devs') conf.times[Number(el.dataset.i)].devs = Number(el.value) || 0;
        if (el.dataset.cap) conf.capacidade[el.dataset.cap] = Number(el.value) || 0;
        if (el.dataset.cx) {
          const c = conf.capacidade.complexidades[Number(el.dataset.i)];
          c[el.dataset.cx] = el.dataset.cx === 'sigla' ? el.value.trim().toUpperCase() : Number(el.value);
        }
      };
      const onClick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.tab) { aba = b.dataset.tab; body.scrollTop = 0; draw(); return; }
        const i = Number(b.dataset.i);
        if (b.dataset.del === 'admin') { conf.admins.splice(i, 1); draw(); }
        if (b.dataset.del === 'member') { conf.times[i].membros.splice(Number(b.dataset.j), 1); draw(); }
        if (b.dataset.del === 'cx') { conf.capacidade.complexidades.splice(i, 1); draw(); }
        if (b.dataset.add === 'cx') {
          const ultima = conf.capacidade.complexidades.at(-1);
          const de = ultima ? ultima.max + 1 : 0;
          conf.capacidade.complexidades.push({ sigla: '', min: de, max: de + 5, erro: 20 });
          draw();
        }
        if (b.dataset.add === 'team') {
          const nome = $('newTeam').value.trim();
          if (!nome) return $('newTeam').focus();
          conf.times.push({ nome, cor: $('newTeamColor').value, ativo: true, membros: [] });
          draw();
        }
        if (b.dataset.add === 'cat') {
          const nome = $('newCat').value.trim();
          if (!nome) return $('newCat').focus();
          conf.categorias.push({ nome, cor: $('newCatColor').value, ativo: true });
          draw();
        }
      };
      body.addEventListener('change', onChange);
      body.addEventListener('input', onInput);
      body.addEventListener('click', onClick);
      const save = $('cSave');
      save.addEventListener('click', () => busy(save, async () => {
        const ok = await action(() => api('PUT', '/v1/backlog/config', conf), 'Configurações salvas');
        if (ok) closeDrawer();
      }));
      return () => {
        body.removeEventListener('change', onChange);
        body.removeEventListener('input', onInput);
        body.removeEventListener('click', onClick);
      };
    },
  });
}

// ── Eventos ──────────────────────────────────────────────────────────────

function topicById(id) {
  return state.data?.topicos.find((t) => t.id === Number(id));
}

async function setStatus(t, status, okMsg, confirmText) {
  if (confirmText) {
    const ok = await Dialog.fire({ title: confirmText, showCancelButton: true, confirmButtonText: 'Confirmar', cancelButtonText: 'Cancelar' });
    if (!ok.isConfirmed) return;
  }
  await noCard(t.id, () => action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { status }), okMsg));
}

function bind() {
  $('searchIcon').innerHTML = icons.search;
  const cue = () => requestAnimationFrame(drawerScrollCue);
  $('drawerBody').addEventListener('scroll', cue, { passive: true });
  ['click', 'input', 'change'].forEach((ev) => $('drawerBody').addEventListener(ev, cue));
  addEventListener('resize', () => { if (drawerOpen()) cue(); });
  const NAV = {
    votacao: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m9 12 2 2 4-4"/>',
    andamento: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    implementado: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    descartado: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
    capacidade: '<path d="M3 20h18M6 20v-6M11 20V8M16 20v-9M21 20V4"/>',
    relatorio: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  };
  document.querySelectorAll('[data-ico]').forEach((el) => {
    el.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV[el.dataset.ico]}</svg>`;
  });
  $('drawerClose').innerHTML = icons.close;

  $('newTopic').addEventListener('click', () => topicForm());
  $('openSettings').addEventListener('click', settingsForm);
  $('teamFilter').addEventListener('change', (e) => { state.team = e.target.value; render(); });
  // Filtros: chips do MoSCoW e listas (categoria, trimestre, ordem)
  $('toolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('.fmenu-btn');
    if (btn) {
      const list = btn.nextElementSibling;
      const abrir = list.hidden;
      document.querySelectorAll('.fmenu-list').forEach((l) => { l.hidden = true; l.previousElementSibling.setAttribute('aria-expanded', 'false'); });
      list.hidden = !abrir;
      btn.setAttribute('aria-expanded', String(abrir));
      if (abrir) list.querySelector('[aria-selected="true"]')?.focus();
      return;
    }
    const opt = e.target.closest('[data-facet]');
    if (!opt || opt.disabled) return;
    const { facet, v } = opt.dataset;
    state[facet] = facet === 'sort' ? v : (state[facet] === v && opt.classList.contains('mchip') ? '' : v);
    render();
    topoDaLista();
  });
  $('toolbar').addEventListener('keydown', (e) => {
    const list = e.target.closest('.fmenu')?.querySelector('.fmenu-list:not([hidden])');
    if (!list) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); list.hidden = true; list.previousElementSibling.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const opts = [...list.querySelectorAll('.fmenu-opt')];
      const i = opts.indexOf(document.activeElement);
      opts[(i + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length]?.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.fmenu')) document.querySelectorAll('.fmenu-list').forEach((l) => { l.hidden = true; l.previousElementSibling?.setAttribute('aria-expanded', 'false'); });
  });
  $('search').addEventListener('input', (e) => { state.search = e.target.value; render(); });
  $('pendingToggle').addEventListener('click', () => { state.pendentes = !state.pendentes; render(); topoDaLista(); });
  $('list').addEventListener('click', (e) => { if (e.target.closest('[data-clear-filters]')) $('clearFilters').click(); });
  $('clearFilters').addEventListener('click', () => {
    Object.assign(state, { search: '', category: '', moscow: '', pendentes: false, quarter: '' });
    $('search').value = '';
    render();
    topoDaLista();
  });
  // Sombra na barra de filtros quando ela gruda no topo.
  new IntersectionObserver(([entry]) => {
    $('toolbar').classList.toggle('stuck', !entry.isIntersecting && entry.boundingClientRect.top < 0);
  }).observe($('toolbarSentinel'));
  $('howtoOpen').addEventListener('click', howItWorks);
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !drawerOpen() && !e.target.matches('input, textarea, select') && !$('toolbar').hidden) {
      e.preventDefault();
      $('search').focus();
    }
  });

  $('capacityNav').addEventListener('click', () => { state.view = 'capacidade'; render(); });
  $('reportNav').addEventListener('click', () => { state.view = 'relatorio'; render(); scrollTo({ top: 0 }); });
  $('statusNav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-status]');
    if (!b) return;
    state.view = 'lista';
    if (b.dataset.status !== state.status) trocarAba(b.dataset.status);
    render();
    scrollTo({ top: 0 });
  });
  $('list').addEventListener('click', (e) => {
    if (e.target.closest('button, a, input, select, .menu, .more')) return;
    const card = e.target.closest('.topic');
    if (card && !getSelection().toString()) detailsForm(topicById(card.dataset.topic));
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act], [data-close], [data-new], [data-open], [data-retry], [data-settings]');
    if (!el) return;
    if (el.matches('[data-close]')) return requestClose();
    if (el.matches('[data-new]')) return topicForm();
    if (el.matches('[data-settings]')) return settingsForm();
    if (el.matches('[data-retry]')) return load();
    if (el.matches('[data-open]')) {
      chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html#${el.dataset.open}`) });
      return;
    }
    const t = topicById(el.dataset.id);
    if (!t) return;
    closeMenu();
    switch (el.dataset.act) {
      case 'details': detailsForm(t); break;
      case 'delete': deleteTopic(t); break;
      case 'toggle':
        state.open.has(t.id) ? state.open.delete(t.id) : state.open.add(t.id);
        el.closest('.topic').classList.toggle('open');
        break;
      case 'vote': voteForm(t); break;
      case 'edit': topicForm(t); break;
      case 'estimate': estimateForm(t); break;
      case 'start': quarterForm(t, { selecionar: true }); break;
      case 'quarter': quarterForm(t); break;
      case 'card': cardForm(t); break;
      case 'card-open': kb('abrirCard', t.card).catch((err) => Toast.fire({ icon: 'error', title: err.message })); break;
      case 'discard': setStatus(t, 'descartado', 'Tópico descartado', 'Descartar este tópico?'); break;
      case 'done': setStatus(t, 'implementado', 'Marcado como implementado'); break;
      case 'reopen': setStatus(t, 'votacao', 'De volta para votação'); break;
      default: break;
    }
  });

  $('drawerClose').addEventListener('click', requestClose);
  $('drawerBackdrop').addEventListener('click', requestClose);
  // Esc numa lista aberta fecha só a lista, não o painel.
  let listaAberta = false;
  document.addEventListener('keydown', () => { listaAberta = Boolean(document.querySelector('.csel.open')); }, true);
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('.swal2-container') || e.defaultPrevented || listaAberta) return;
    if (e.key === 'Escape' && openMenu) return closeMenu(true);
    if (e.key === 'Escape' && drawerOpen()) return requestClose();
    // Ctrl+Enter (ou Cmd+Enter) salva o painel aberto, mesmo de dentro de um campo de texto.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && drawerOpen()) {
      const principal = $('drawerFoot').querySelector('.btn-primary:not(:disabled)');
      if (principal) { e.preventDefault(); principal.click(); }
      return;
    }
  });
  $('drawer').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      const primary = [...$('drawerFoot').querySelectorAll('.btn-primary')].pop();
      if (primary && !primary.disabled) { e.preventDefault(); primary.click(); }
      return;
    }
    drawerKeys?.(e);
  });

  // Menu "Mais ações" do tópico
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-menu]');
    if (btn) {
      const menu = btn.nextElementSibling;
      const abrir = menu.hidden;
      closeMenu();
      if (abrir) {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        openMenu = btn;
        menu.querySelector('button')?.focus();
      }
      return;
    }
    if (openMenu && !e.target.closest('.menu')) closeMenu();
  }, true);

  // Mantém atualizado enquanto a página está aberta.
  setInterval(() => {
    if (document.visibilityState === 'visible' && !drawerOpen()) load({ quiet: true });
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !drawerOpen()) load({ quiet: true });
  });
}

bind();
load();
