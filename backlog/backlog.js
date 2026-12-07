// Backlog técnico: sugestões do time, voto MoSCoW com custo e benefício,
// decisão do tech lead por trimestre e criação do card no Kanboard.

import { MOSCOW, ORDEM_MOSCOW, pontuar, decimal, trimestres, nomeTrimestre, trimestreAtual } from './score.js';

const { Dialog, Toast, icons, escapeHtml: esc } = UI;
const Message = globalThis.SKTMessage;
const $ = (id) => document.getElementById(id);

const STATUS = {
  votacao: { titulo: 'Em votação', lead: 'Sugestões de melhoria técnica. Cada membro classifica pelo MoSCoW e dá notas de custo e benefício.' },
  andamento: { titulo: 'Em andamento', lead: 'Tópicos escolhidos para o trimestre.' },
  implementado: { titulo: 'Implementado', lead: 'Melhorias entregues.' },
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
  status: 'votacao',
  team: '',
  quarter: '',
  search: '',
  sort: 'prioridade',
  category: '',
  moscow: '',
  open: new Set(),
};

// ── Comunicação ──────────────────────────────────────────────────────────

async function api(method, path, body) {
  const r = await chrome.runtime.sendMessage({ action: Message.backlogApi, method, path, body }).catch(() => null);
  if (!r) throw new Error('A extensão não respondeu.');
  if (!r.ok) throw Object.assign(new Error(r.error), { code: r.code });
  return r.data;
}

async function kb(op, extra = {}) {
  const r = await chrome.runtime.sendMessage({ action: Message.backlogKanboard, op, ...extra }).catch(() => null);
  if (!r) throw new Error('A extensão não respondeu.');
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

async function load({ quiet = false } = {}) {
  try {
    state.data = await api('GET', '/v1/backlog');
    state.error = null;
  } catch (e) {
    state.error = e;
    if (quiet && state.data) return;
  }
  render();
}

// ── Dados derivados ──────────────────────────────────────────────────────

const eu = () => state.data?.eu ?? { id: 0, admin: false, times: [] };
const timeById = (id) => state.data?.times.find((t) => t.id === id);
const catById = (id) => state.data?.categorias.find((c) => c.id === id);
const podeVotar = (t) => t.status === 'votacao' && eu().times.includes(t.timeId);
const podeEditar = (t) => eu().admin || (t.autor.id === eu().id && t.status === 'votacao');
const timesParaCriar = () => (state.data?.times ?? []).filter((t) => t.ativo && (eu().admin || eu().times.includes(t.id)));
const dia = (ts) => new Date(ts).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '');

function doTime(list) {
  return state.team ? list.filter((t) => t.timeId === Number(state.team)) : list;
}

function visiveis() {
  const q = state.search.trim().toLowerCase();
  let list = doTime(state.data?.topicos ?? []).filter((t) => t.status === state.status);
  if (state.quarter && state.status !== 'votacao' && state.status !== 'descartado') list = list.filter((t) => t.trimestre === state.quarter);
  if (state.category) list = list.filter((t) => t.categoriaId === Number(state.category));
  if (q) list = list.filter((t) => `${t.titulo} ${t.contexto}`.toLowerCase().includes(q));
  const comNota = list.map((t) => ({ t, sc: pontuar(t.votos) }));
  const filtrados = state.moscow === '-'
    ? comNota.filter(({ sc }) => !sc.votos)
    : state.moscow ? comNota.filter(({ sc }) => sc.moscow === state.moscow) : comNota;
  if (state.sort === 'recentes') return filtrados.sort((a, b) => b.t.criadoEm - a.t.criadoEm);
  return filtrados.sort((a, b) => b.sc.prioridade - a.sc.prioridade || b.sc.votos - a.sc.votos || b.t.criadoEm - a.t.criadoEm);
}

// ── Tela ─────────────────────────────────────────────────────────────────

function render() {
  renderNotice();
  if (!state.data) {
    $('toolbar').hidden = true;
    $('list').innerHTML = '';
    $('newTopic').disabled = true;
    return;
  }
  const d = state.data;
  $('toolbar').hidden = false;
  $('me').innerHTML = `${icons.user}${esc(d.eu.nome)}${d.eu.admin ? ' <span class="tag info">admin</span>' : ''}`;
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
  document.querySelectorAll('#statusNav button').forEach((b) => b.classList.toggle('active', b.dataset.status === state.status));
  $('pageTitle').textContent = STATUS[state.status].titulo;
  $('pageLead').textContent = STATUS[state.status].lead;

  // Trimestre
  const comTrimestre = state.status === 'andamento' || state.status === 'implementado';
  $('quarterBox').hidden = !comTrimestre;
  if (comTrimestre) {
    const usados = new Set(base.filter((t) => t.status === state.status && t.trimestre).map((t) => t.trimestre));
    const lista = [...new Set([...trimestres(), ...usados])].sort();
    $('quarterFilter').innerHTML = '<option value="">Todos</option>'
      + lista.map((q) => `<option value="${q}">${nomeTrimestre(q)}</option>`).join('');
    $('quarterFilter').value = state.quarter;
  }

  // Filtros
  const cats = d.categorias.filter((c) => c.ativo);
  if (state.category && !cats.some((c) => String(c.id) === state.category)) state.category = '';
  $('categoryChips').innerHTML = '<span class="chips-label">Categoria</span>'
    + chip('category', '', 'Todas') + cats.map((c) => chip('category', String(c.id), c.nome)).join('');
  $('moscowChips').innerHTML = '<span class="chips-label">MoSCoW</span>'
    + chip('moscow', '', 'Todos') + ORDEM_MOSCOW.map((k) => chip('moscow', k, MOSCOW[k].nome)).join('') + chip('moscow', '-', 'Sem votos');
  document.querySelectorAll('#sortBy button').forEach((b) => b.classList.toggle('active', b.dataset.sort === state.sort));

  renderList();
}

const chip = (kind, value, label) =>
  `<button type="button" class="chip${state[kind] === value ? ' active' : ''}" data-kind="${kind}" data-value="${esc(value)}">${esc(label)}</button>`;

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
  if (!d.admins.length) {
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

function renderList() {
  const itens = visiveis();
  if (!itens.length) {
    const vazio = state.search || state.category || state.moscow || state.quarter;
    $('list').innerHTML = `<div class="empty"><strong>${vazio ? 'Nenhum tópico com esses filtros' : 'Nenhum tópico aqui'}</strong>${
      !vazio && state.status === 'votacao' && timesParaCriar().length
        ? '<button type="button" class="btn btn-primary btn-sm" data-new>Novo tópico</button>' : ''}</div>`;
    return;
  }
  $('list').innerHTML = itens.map(({ t, sc }) => topicHtml(t, sc)).join('');
}

function topicHtml(t, sc) {
  const me = eu();
  const cat = catById(t.categoriaId);
  const time = timeById(t.timeId);
  const meu = t.votos.find((v) => v.id === me.id);

  const score = sc.votos
    ? `<div class="score ${sc.moscow}" title="Média dos votos"><b>${sc.moscow}</b><span>${MOSCOW[sc.moscow].nome}</span><small>${sc.votos} ${sc.votos === 1 ? 'voto' : 'votos'}</small></div>`
    : '<div class="score"><b>–</b><span>Sem votos</span></div>';

  const tags = [
    cat ? `<span class="tag tag-color" style="${corVars(cat.cor)}">${esc(cat.nome)}</span>` : '',
    time && !state.team ? `<span class="tag tag-color" style="${corVars(time.cor)}">${esc(time.nome)}</span>` : '',
    t.trimestre ? `<span class="tag tag-quarter">${nomeTrimestre(t.trimestre)}</span>` : '',
    t.card ? `<button type="button" class="tag tag-card" data-act="card-open" data-id="${t.id}" title="Abrir no Kanboard">Card #${t.card.tarefa} ${icons.external}</button>` : '',
  ].join('');

  const metrics = sc.votos ? `<div class="metrics">
      <span class="dist">${ORDEM_MOSCOW.filter((k) => sc.contagem[k]).map((k) => `<span class="${k}" title="${MOSCOW[k].nome}">${k} ${sc.contagem[k]}</span>`).join('')}</span>
      <span>Benefício <strong>${decimal(sc.beneficio)}</strong></span>
      <span>Custo <strong>${decimal(sc.custo)}</strong></span>
      <span title="Benefício dividido pelo custo. Acima de 1, compensa.">Custo-benefício <strong>${decimal(sc.razao)}</strong></span>
      <span class="voters" title="${esc(t.votos.map((v) => v.nome).join(', '))}">${t.votos.length === 1 ? '1 pessoa votou' : `${t.votos.length} pessoas votaram`}</span>
    </div>` : '';

  const acoes = [];
  if (podeVotar(t)) {
    if (meu) acoes.push(`<span class="my-vote">Seu voto: ${MOSCOW[meu.moscow].nome}</span>`);
    acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="vote" data-id="${t.id}">${meu ? 'Alterar voto' : 'Votar'}</button>`);
  }
  if (me.admin) {
    if (t.status === 'votacao') {
      acoes.push(`<button type="button" class="btn btn-primary btn-sm" data-act="start" data-id="${t.id}">Iniciar</button>`);
      acoes.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="discard" data-id="${t.id}">Descartar</button>`);
    } else if (t.status === 'andamento') {
      if (!t.card) acoes.push(`<button type="button" class="btn btn-secondary btn-sm" data-act="card" data-id="${t.id}">Criar card</button>`);
      acoes.push(`<button type="button" class="btn btn-primary btn-sm" data-act="done" data-id="${t.id}">Implementado</button>`);
      acoes.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="reopen" data-id="${t.id}">Voltar para votação</button>`);
    } else {
      acoes.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="reopen" data-id="${t.id}">Voltar para votação</button>`);
    }
  }
  if (podeEditar(t)) acoes.push(`<button type="button" class="btn btn-ghost btn-sm" data-act="edit" data-id="${t.id}">Editar</button>`);

  return `<article class="topic${state.open.has(t.id) ? ' open' : ''}" data-topic="${t.id}">
    ${score}
    <div class="topic-body">
      ${tags ? `<div class="tags">${tags}</div>` : ''}
      <h3>${esc(t.titulo)}</h3>
      ${t.contexto ? `<p class="context" data-act="toggle" data-id="${t.id}" title="Mostrar tudo">${esc(t.contexto)}</p>` : ''}
      ${metrics}
      <div class="topic-foot">
        <span class="byline">por ${esc(t.autor.nome || 'alguém')} · ${dia(t.criadoEm)}${t.editadoPor ? ` · editado por ${esc(t.editadoPor)}` : ''}</span>
        <span class="actions">${acoes.join('')}</span>
      </div>
    </div>
  </article>`;
}

// ── Painel lateral ───────────────────────────────────────────────────────

let drawerCleanup = null;

function openDrawer({ title, lead = '', body, foot, mount }) {
  $('drawerTitle').textContent = title;
  $('drawerLead').textContent = lead;
  $('drawerBody').innerHTML = body;
  $('drawerFoot').innerHTML = foot;
  $('drawer').hidden = false;
  $('drawerBackdrop').hidden = false;
  drawerCleanup = mount?.() ?? null;
  const first = $('drawerBody').querySelector('input:not([type=checkbox]), textarea, button');
  first?.focus();
}

function closeDrawer() {
  $('drawer').hidden = true;
  $('drawerBackdrop').hidden = true;
  drawerCleanup?.();
  drawerCleanup = null;
}

const drawerOpen = () => !$('drawer').hidden;

async function busy(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = label;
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
        try {
          if (t) await api('PUT', `/v1/backlog/topicos/${t.id}`, body);
          else await api('POST', '/v1/backlog/topicos', body);
        } catch (e) {
          Toast.fire({ icon: 'error', title: e.message });
          return;
        }
        closeDrawer();
        if (!t) state.status = 'votacao';
        await load();
        Toast.fire({ icon: 'success', title: t ? 'Tópico salvo' : 'Tópico criado' });
      }));
      $('fDelete')?.addEventListener('click', async () => {
        const ok = await Dialog.fire({
          title: 'Excluir este tópico?', text: 'Os votos saem junto.', icon: 'warning',
          showCancelButton: true, confirmButtonText: 'Excluir', cancelButtonText: 'Cancelar',
        });
        if (!ok.isConfirmed) return;
        await action(() => api('DELETE', `/v1/backlog/topicos/${t.id}`), 'Tópico excluído');
        closeDrawer();
      });
    },
  });
}

// ── Voto ─────────────────────────────────────────────────────────────────

function voteForm(t) {
  const meu = t.votos.find((v) => v.id === eu().id);
  const voto = { moscow: meu?.moscow ?? '', beneficio: meu?.beneficio ?? 0, custo: meu?.custo ?? 0 };
  const scale = (name, n) => `<div class="scale" data-scale="${name}">${[1, 2, 3, 4, 5].map((v) =>
    `<button type="button" data-v="${v}" class="${voto[name] === v ? 'on' : ''}" aria-pressed="${voto[name] === v}">${v}</button>`).join('')}</div>${n}`;
  openDrawer({
    title: meu ? 'Seu voto' : 'Votar',
    lead: t.titulo,
    body: `
      <div class="field"><span class="label">MoSCoW</span>
        <div class="choice" id="vMoscow">${ORDEM_MOSCOW.map((k) => `<button type="button" data-k="${k}" class="${k}${voto.moscow === k ? ' on' : ''}" aria-pressed="${voto.moscow === k}">
          <b>${MOSCOW[k].nome}</b><span>${MOSCOW[k].desc}</span></button>`).join('')}</div></div>
      <div class="field"><span class="label">Benefício</span>
        ${scale('beneficio', '<div class="scale-ends"><span>Pouco ganho</span><span>Muito ganho</span></div>')}</div>
      <div class="field"><span class="label">Custo</span>
        ${scale('custo', '<div class="scale-ends"><span>Pouco esforço e risco</span><span>Muito esforço e risco</span></div>')}</div>`,
    foot: `${meu ? '<button type="button" class="btn btn-danger" id="vRemove">Remover voto</button>' : ''}
      <button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="vSave">Salvar voto</button>`,
    mount() {
      const save = $('vSave');
      const sync = () => { save.disabled = !(voto.moscow && voto.beneficio && voto.custo); };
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
        box.querySelectorAll('button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        sync();
      }));
      save.addEventListener('click', () => busy(save, async () => {
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}/voto`, voto), 'Voto salvo');
        if (ok) closeDrawer();
      }));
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
    linhas.push(`MoSCoW: ${MOSCOW[sc.moscow].nome} (${sc.votos} ${sc.votos === 1 ? 'voto' : 'votos'}) · Benefício ${decimal(sc.beneficio)} · Custo ${decimal(sc.custo)} · Custo-benefício ${decimal(sc.razao)}`);
  }
  if (t.contexto) linhas.push('', t.contexto);
  return linhas.join('\n');
}

const cardFields = (checked) => `
  <label class="check"><input type="checkbox" id="dCard"${checked ? ' checked' : ''}> Criar card no Kanboard</label>
  <div class="sub" id="dCardBox">
    <div class="field"><label for="dProjeto">Projeto</label>
      <select class="input" id="dProjeto" disabled><option value="">Carregando projetos…</option></select></div>
    <div class="row2">
      <div class="field"><label for="dColuna">Coluna</label>
        <select class="input" id="dColuna" disabled><option value="">Primeira coluna</option></select></div>
      <div class="field"><label for="dResp">Responsável</label>
        <select class="input" id="dResp" disabled><option value="">Sem responsável</option></select></div>
    </div>
  </div>`;

function mountCardFields() {
  const box = $('dCardBox');
  const toggle = () => { box.hidden = !$('dCard').checked; };
  $('dCard').addEventListener('change', toggle);
  toggle();

  kb('projetos').then((list) => {
    $('dProjeto').innerHTML = list.length
      ? '<option value="">Escolha o projeto</option>' + list.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join('')
      : '<option value="">Nenhum projeto seu no Kanboard</option>';
    $('dProjeto').disabled = !list.length;
  }).catch((e) => {
    $('dProjeto').innerHTML = `<option value="">${esc(e.message)}</option>`;
  });

  $('dProjeto').addEventListener('change', async () => {
    const projeto = $('dProjeto').value;
    $('dColuna').innerHTML = '<option value="">Primeira coluna</option>';
    $('dResp').innerHTML = '<option value="">Sem responsável</option>';
    $('dColuna').disabled = $('dResp').disabled = true;
    if (!projeto) return;
    const [colunas, pessoas] = await Promise.all([
      kb('colunas', { projeto }).catch(() => []),
      kb('responsaveis', { projeto }).catch(() => []),
    ]);
    $('dColuna').innerHTML = colunas.map((c) => `<option value="${c.id}">${esc(c.nome)}</option>`).join('') || '<option value="">Primeira coluna</option>';
    $('dResp').innerHTML = '<option value="">Sem responsável</option>' + pessoas.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');
    $('dColuna').disabled = !colunas.length;
    $('dResp').disabled = false;
  });
}

/** Cria o card se marcado. Devolve { projeto, tarefa } ou null; lança se faltar projeto. */
async function createCardFromFields(t, trimestre) {
  if (!$('dCard').checked) return null;
  const projeto = $('dProjeto').value;
  if (!projeto) throw new Error('Escolha o projeto do card.');
  const card = await kb('criarCard', {
    projeto,
    coluna: $('dColuna').value || null,
    responsavel: $('dResp').value || null,
    titulo: t.titulo,
    descricao: cardDescription(t, trimestre),
  });
  return { projeto: card.projeto, tarefa: card.tarefa };
}

function startForm(t) {
  const sc = pontuar(t.votos);
  const opcoes = trimestres();
  const padrao = trimestreAtual();
  openDrawer({
    title: 'Mover para em andamento',
    lead: t.titulo,
    body: `
      ${sc.votos ? `<p class="help">${MOSCOW[sc.moscow].nome} · ${sc.votos} ${sc.votos === 1 ? 'voto' : 'votos'} · custo-benefício ${decimal(sc.razao)}</p>` : '<p class="help">Sem votos ainda.</p>'}
      <div class="field"><label for="dTri">Trimestre</label>
        <select class="input" id="dTri">${opcoes.map((q) => `<option value="${q}"${q === padrao ? ' selected' : ''}>${nomeTrimestre(q)}</option>`).join('')}</select></div>
      ${cardFields(true)}`,
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="dSave">Mover</button>`,
    mount() {
      mountCardFields();
      const save = $('dSave');
      save.addEventListener('click', () => busy(save, async () => {
        const trimestre = $('dTri').value;
        let card = null;
        try {
          save.textContent = 'Criando card…';
          card = await createCardFromFields(t, trimestre);
        } catch (e) {
          Toast.fire({ icon: 'error', title: e.message });
          return;
        }
        const body = { status: 'andamento', trimestre, ...(card ? { card } : {}) };
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, body),
          card ? `Em andamento · card #${card.tarefa} criado` : 'Em andamento',
          card ? `Card #${card.tarefa} criado, mas o tópico não mudou de situação` : null);
        if (ok) {
          closeDrawer();
          state.status = 'andamento';
          render();
        }
      }));
    },
  });
}

function cardForm(t) {
  openDrawer({
    title: 'Criar card no Kanboard',
    lead: t.titulo,
    body: cardFields(true),
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="dSave">Criar card</button>`,
    mount() {
      mountCardFields();
      $('dCard').closest('label').hidden = true;
      const save = $('dSave');
      save.addEventListener('click', () => busy(save, async () => {
        let card;
        try {
          card = await createCardFromFields(t, t.trimestre);
        } catch (e) {
          Toast.fire({ icon: 'error', title: e.message });
          return;
        }
        const ok = await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { card }),
          `Card #${card.tarefa} criado`, `Card #${card.tarefa} criado, mas não ficou ligado ao tópico`);
        if (ok) closeDrawer();
      }));
    },
  });
}

/** Executa, recarrega e avisa. Devolve true se deu certo. */
async function action(fn, okMsg, failPrefix = null) {
  try {
    await fn();
  } catch (e) {
    Toast.fire({ icon: 'error', title: failPrefix ? `${failPrefix}: ${e.message}` : e.message });
    return false;
  }
  await load();
  if (okMsg) Toast.fire({ icon: 'success', title: okMsg });
  return true;
}

// ── Configurações (admin) ────────────────────────────────────────────────

function settingsForm() {
  const d = state.data;
  const cfg = {
    admins: d.admins.map((a) => ({ ...a })),
    times: d.times.map((t) => ({ ...t, membros: t.membros.map((m) => ({ ...m })) })),
    categorias: d.categorias.map((c) => ({ ...c })),
  };
  const pessoas = d.pessoas ?? [];
  const corOpts = (sel) => CORES.map(([v, n]) => `<option value="${v}" data-dot="var(--c-${v})"${v === sel ? ' selected' : ''}>${n}</option>`).join('');
  const pessoaOpts = (excluir) => {
    const ids = new Set(excluir.map((p) => p.id));
    const livres = pessoas.filter((p) => !ids.has(p.id));
    return `<option value="">${livres.length ? 'Adicionar pessoa' : 'Ninguém para adicionar'}</option>`
      + livres.map((p) => `<option value="${p.id}">${esc(p.nome)}</option>`).join('');
  };

  const draw = () => {
    $('drawerBody').innerHTML = `
      <section class="cfg-section">
        <h3>Admins</h3>
        <p class="help">Movem tópicos, definem o trimestre, criam cards e cuidam destas configurações.</p>
        <select class="input" data-add="admin">${pessoaOpts(cfg.admins)}</select>
        <div class="items">${cfg.admins.map((a, i) => `<div class="item"><span class="grow">${esc(a.nome)}</span>
          ${cfg.admins.length > 1 ? `<button type="button" class="icon-btn" data-del="admin" data-i="${i}" aria-label="Remover ${esc(a.nome)}">${icons.close}</button>` : ''}</div>`).join('')}</div>
      </section>

      <section class="cfg-section">
        <h3>Times</h3>
        <p class="help">Cada pessoa vota nos tópicos dos times em que está.</p>
        <div class="add-row"><input class="input" id="newTeam" placeholder="Novo time" maxlength="60">
          <select class="input" id="newTeamColor">${corOpts('roxo')}</select>
          <button type="button" class="btn btn-secondary" data-add="team" aria-label="Adicionar time">${icons.plus}</button></div>
        <div class="items">${cfg.times.map((t, i) => `<div class="item team" style="${corVars(t.cor)}">
          <div class="team-top"><span class="dot"></span><span class="grow"><input value="${esc(t.nome)}" data-edit="team" data-i="${i}" aria-label="Nome do time"></span>
            <small>${t.membros.length} ${t.membros.length === 1 ? 'pessoa' : 'pessoas'}</small>
            <label class="switch" title="${t.ativo ? 'Ativo' : 'Inativo'}"><input type="checkbox" data-toggle="team" data-i="${i}"${t.ativo ? ' checked' : ''}><span class="track"></span></label></div>
          <div class="members">${t.membros.map((m, j) => `<span class="tag">${esc(m.nome)}<button type="button" data-del="member" data-i="${i}" data-j="${j}" aria-label="Tirar ${esc(m.nome)}">${icons.close}</button></span>`).join('')}</div>
          <select class="input" data-add="member" data-i="${i}">${pessoaOpts(t.membros)}</select>
        </div>`).join('')}</div>
      </section>

      <section class="cfg-section">
        <h3>Categorias</h3>
        <p class="help">Categorias desligadas não aparecem no novo tópico.</p>
        <div class="add-row"><input class="input" id="newCat" placeholder="Nova categoria" maxlength="40">
          <select class="input" id="newCatColor">${corOpts('cinza')}</select>
          <button type="button" class="btn btn-secondary" data-add="cat" aria-label="Adicionar categoria">${icons.plus}</button></div>
        <div class="items">${cfg.categorias.map((c, i) => `<div class="item" style="${corVars(c.cor)}"><span class="dot"></span>
          <span class="grow"><input value="${esc(c.nome)}" data-edit="cat" data-i="${i}" aria-label="Nome da categoria"></span>
          <label class="switch" title="${c.ativo ? 'Ativa' : 'Desligada'}"><input type="checkbox" data-toggle="cat" data-i="${i}"${c.ativo ? ' checked' : ''}><span class="track"></span></label></div>`).join('')}</div>
      </section>`;
  };

  openDrawer({
    title: 'Configurações',
    lead: 'Admins, times e categorias. Na lista de pessoas aparece quem já entrou na extensão.',
    body: '',
    foot: `<button type="button" class="btn btn-secondary" data-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="cSave">Salvar</button>`,
    mount() {
      draw();
      const body = $('drawerBody');
      const pessoa = (id) => pessoas.find((p) => p.id === Number(id));
      const onChange = (e) => {
        const el = e.target;
        const i = Number(el.dataset.i);
        if (el.dataset.add === 'admin' && el.value) { cfg.admins.push({ id: pessoa(el.value).id, nome: pessoa(el.value).nome }); draw(); }
        if (el.dataset.add === 'member' && el.value) { cfg.times[i].membros.push({ id: pessoa(el.value).id, nome: pessoa(el.value).nome }); draw(); }
        if (el.dataset.toggle === 'team') cfg.times[i].ativo = el.checked;
        if (el.dataset.toggle === 'cat') cfg.categorias[i].ativo = el.checked;
      };
      const onInput = (e) => {
        const el = e.target;
        if (el.dataset.edit === 'team') cfg.times[Number(el.dataset.i)].nome = el.value;
        if (el.dataset.edit === 'cat') cfg.categorias[Number(el.dataset.i)].nome = el.value;
      };
      const onClick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const i = Number(b.dataset.i);
        if (b.dataset.del === 'admin') { cfg.admins.splice(i, 1); draw(); }
        if (b.dataset.del === 'member') { cfg.times[i].membros.splice(Number(b.dataset.j), 1); draw(); }
        if (b.dataset.add === 'team') {
          const nome = $('newTeam').value.trim();
          if (!nome) return $('newTeam').focus();
          cfg.times.push({ nome, cor: $('newTeamColor').value, ativo: true, membros: [] });
          draw();
        }
        if (b.dataset.add === 'cat') {
          const nome = $('newCat').value.trim();
          if (!nome) return $('newCat').focus();
          cfg.categorias.push({ nome, cor: $('newCatColor').value, ativo: true });
          draw();
        }
      };
      body.addEventListener('change', onChange);
      body.addEventListener('input', onInput);
      body.addEventListener('click', onClick);
      const save = $('cSave');
      save.addEventListener('click', () => busy(save, async () => {
        const ok = await action(() => api('PUT', '/v1/backlog/config', cfg), 'Configurações salvas');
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
  await action(() => api('PUT', `/v1/backlog/topicos/${t.id}`, { status }), okMsg);
}

function bind() {
  $('searchIcon').innerHTML = icons.search;
  $('drawerClose').innerHTML = icons.close;

  $('newTopic').addEventListener('click', () => topicForm());
  $('openSettings').addEventListener('click', settingsForm);
  $('teamFilter').addEventListener('change', (e) => { state.team = e.target.value; render(); });
  $('quarterFilter').addEventListener('change', (e) => { state.quarter = e.target.value; renderList(); });
  $('search').addEventListener('input', (e) => { state.search = e.target.value; renderList(); });

  $('statusNav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-status]');
    if (!b) return;
    state.status = b.dataset.status;
    state.quarter = '';
    render();
  });
  $('sortBy').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b) return;
    state.sort = b.dataset.sort;
    render();
  });
  $('toolbar').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state[b.dataset.kind] = b.dataset.value;
    render();
  });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act], [data-close], [data-new], [data-open], [data-retry], [data-settings]');
    if (!el) return;
    if (el.matches('[data-close]')) return closeDrawer();
    if (el.matches('[data-new]')) return topicForm();
    if (el.matches('[data-settings]')) return settingsForm();
    if (el.matches('[data-retry]')) return load();
    if (el.matches('[data-open]')) {
      chrome.tabs.create({ url: chrome.runtime.getURL(`options/options.html#${el.dataset.open}`) });
      return;
    }
    const t = topicById(el.dataset.id);
    if (!t) return;
    switch (el.dataset.act) {
      case 'toggle':
        state.open.has(t.id) ? state.open.delete(t.id) : state.open.add(t.id);
        el.closest('.topic').classList.toggle('open');
        break;
      case 'vote': voteForm(t); break;
      case 'edit': topicForm(t); break;
      case 'start': startForm(t); break;
      case 'card': cardForm(t); break;
      case 'card-open': kb('abrirCard', t.card).catch((err) => Toast.fire({ icon: 'error', title: err.message })); break;
      case 'discard': setStatus(t, 'descartado', 'Tópico descartado', 'Descartar este tópico?'); break;
      case 'done': setStatus(t, 'implementado', 'Marcado como implementado'); break;
      case 'reopen': setStatus(t, 'votacao', 'De volta para votação'); break;
      default: break;
    }
  });

  $('drawerClose').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawerOpen() && !document.querySelector('.swal2-container')) closeDrawer();
  });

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
