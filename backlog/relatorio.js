// Relatório do backlog técnico: sugestões, notas de cada pessoa, seleção do tech
// lead com complexidade e a relação com a capacidade de cada trimestre.

import {
  MOSCOW, ORDEM_MOSCOW, pontuar, decimal, trimestres, nomeTrimestre, trimestreAtual,
  estimativaDe, faixaDe, corDe, faixaTexto, pct, capacidade, noPeriodo, CONFIG_PADRAO,
} from './score.js';

const Message = globalThis.SKTMessage;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const data = (ts) => new Date(ts).toLocaleDateString('pt-BR');
const SITUACAO = { votacao: 'Em votação', andamento: 'Selecionado', implementado: 'Implementado', descartado: 'Descartado' };

const params = new URLSearchParams(location.search);
const state = {
  d: null,
  time: params.get('time') || '',
  ano: '',
  tri: '',
};

const cfg = () => ({ ...CONFIG_PADRAO, ...(state.d?.config ?? {}) });

async function load() {
  try {
    const r = await chrome.runtime.sendMessage({ action: Message.backlogApi, method: 'GET', path: '/v1/backlog' });
    if (!r?.ok) throw new Error(r?.error || 'A extensão não respondeu.');
    state.d = r.data;
  } catch (e) {
    $('sheet').innerHTML = `<p class="error">${esc(e.message)}</p>`;
    return;
  }
  const periodo = params.get('periodo') || trimestreAtual();
  state.ano = periodo.slice(0, 4);
  state.tri = periodo.includes('-T') && params.get('periodo') ? periodo : '';
  fillFilters();
  render();
}

function fillFilters() {
  const d = state.d;
  $('fTime').innerHTML = '<option value="">Todos os times</option>'
    + d.times.filter((t) => t.ativo).map((t) => `<option value="${t.id}">${esc(t.nome)}</option>`).join('');
  $('fTime').value = state.time;
  const anos = [...new Set(trimestres().map((q) => q.slice(0, 4)))];
  $('fAno').innerHTML = anos.map((a) => `<option value="${a}">${a}</option>`).join('');
  if (!anos.includes(state.ano)) state.ano = anos[0];
  $('fAno').value = state.ano;
  fillQuarters();
}

function fillQuarters() {
  $('fTri').innerHTML = '<option value="">Ano inteiro</option>'
    + [1, 2, 3, 4].map((n) => `<option value="${state.ano}-T${n}">${n}º trimestre</option>`).join('');
  if (state.tri && !state.tri.startsWith(state.ano)) state.tri = '';
  $('fTri').value = state.tri;
}

// ── Dados filtrados ──────────────────────────────────────────────────────

const periodo = () => state.tri || state.ano;
const periodoNome = () => (state.tri ? nomeTrimestre(state.tri) : `Ano de ${state.ano}`);
const times = () => state.d.times.filter((t) => t.ativo && (!state.time || t.id === Number(state.time)));
const topicos = () => state.d.topicos.filter((t) => !state.time || t.timeId === Number(state.time));
const timeDe = (id) => state.d.times.find((t) => t.id === id);
const catDe = (id) => state.d.categorias.find((c) => c.id === id);
const membros = (t) => timeDe(t.timeId)?.membros.length ?? 0;

function ranking(lista) {
  return lista.map((t) => ({ t, sc: pontuar(t.votos), e: estimativaDe(t, cfg()) }))
    .sort((a, b) => b.sc.prioridade - a.sc.prioridade || b.sc.votos - a.sc.votos || b.t.criadoEm - a.t.criadoEm);
}

function usoTrimestre(time, q) {
  const cap = capacidade(time, cfg());
  const itens = state.d.topicos
    .filter((t) => t.timeId === time.id && ['andamento', 'implementado'].includes(t.status) && t.trimestre === q)
    .map((t) => estimativaDe(t, cfg())).filter(Boolean);
  const soma = (k) => itens.reduce((s, e) => s + e[k], 0);
  return { cap: cap.trimestre, semMin: soma('semMin'), semMax: soma('semMax'), media: soma('media'), orc: faixaDe(time.orcamento, cfg()) };
}

// ── Peças visuais ────────────────────────────────────────────────────────

const moscowBadge = (k) => (k ? `<span class="badge ${k}" title="${esc(MOSCOW[k].pt)}">${MOSCOW[k].nome}</span>` : '<span class="muted">–</span>');
const cxBadge = (e) => (e ? `<span class="cx" style="background:${corDe(e.final, cfg())}">${esc(e.final)}${e.marcada && !e.manual ? '*' : ''}</span>` : '<span class="muted">–</span>');
const semanas = (e) => (e ? (e.porFaixa ? `${n1(e.semMin)} a ${n1(e.semMax)}` : `${decimal(e.semMin)} a ${decimal(e.semMax)} <span class="muted">(${decimal(e.media)})</span>`) : '<span class="muted">–</span>');
const CORES = { roxo: '#7c4dcc', azul: '#0284c7', laranja: '#d97706', anil: '#4f62d8', vermelho: '#dc2648', verde: '#059669', cinza: '#64748b', rosa: '#db2777', amarelo: '#a16207' };
const teamTitle = (t) => `<h3 class="team"><span class="dot" style="background:${CORES[t.cor] || CORES.roxo}"></span>${esc(t.nome)}${t.devs ? ` <span class="muted">· ${t.devs} ${t.devs === 1 ? 'dev' : 'devs'}</span>` : ''}</h3>`;

// ── Seções ───────────────────────────────────────────────────────────────

function header() {
  const time = state.time ? timeDe(Number(state.time))?.nome : 'Todos os times';
  const agora = new Date();
  return `<header class="report-head">
    <img src="../assets/icons/sci-logo.png" alt="">
    <div><h1>Backlog técnico · Relatório</h1><p>${esc(time)} · ${periodoNome()}</p></div>
    <div class="stamp">Gerado em ${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}<br>por ${esc(state.d.eu.nome)}</div>
  </header>`;
}

function resumo() {
  const lista = topicos();
  const cont = (s) => lista.filter((t) => t.status === s).length;
  const emVotacao = lista.filter((t) => t.status === 'votacao');
  const part = emVotacao.filter((t) => membros(t));
  const media = part.length ? part.reduce((s, t) => s + t.votos.length / membros(t), 0) / part.length * 100 : null;
  const planejado = times().reduce((s, time) => {
    const qs = state.tri ? [state.tri] : [1, 2, 3, 4].map((n) => `${state.ano}-T${n}`);
    return s + qs.reduce((x, q) => x + usoTrimestre(time, q).media, 0);
  }, 0);
  const kpi = (rotulo, valor, sub = '') => `<div class="kpi"><span>${rotulo}</span><strong>${valor}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;
  return `<section><h2>Resumo</h2>
    <div class="kpis">
      ${kpi('Sugeridos', lista.length, 'todas as situações')}
      ${kpi('Em votação', cont('votacao'))}
      ${kpi('Selecionados', cont('andamento'), 'pelo tech lead')}
      ${kpi('Implementados', cont('implementado'))}
      ${kpi('Participação', media === null ? '–' : pct(media), 'média nos tópicos em votação')}
      ${kpi('Planejado', `${decimal(planejado)} sem`, periodoNome().toLowerCase())}
    </div></section>`;
}

function capacidadeSec() {
  const qs = state.tri ? [state.tri] : [1, 2, 3, 4].map((n) => `${state.ano}-T${n}`);
  const blocos = times().map((time) => {
    const linhas = qs.map((q) => ({ q, u: usoTrimestre(time, q) }));
    const tot = linhas.reduce((a, { u }) => ({ cap: a.cap + u.cap, semMin: a.semMin + u.semMin, semMax: a.semMax + u.semMax, media: a.media + u.media, orc: a.orc + (u.orc?.max ?? 0) }), { cap: 0, semMin: 0, semMax: 0, media: 0, orc: 0 });
    const row = (rotulo, u, orcMax, orcTexto) => {
      const pc = u.cap ? (u.media / u.cap) * 100 : null;
      const po = orcMax ? (u.media / orcMax) * 100 : null;
      const sit = !orcMax ? '<span class="badge neutral">Sem orçamento</span>' : u.media > orcMax ? '<span class="badge warn">Acima do orçamento</span>' : '<span class="badge ok">Dentro do orçamento</span>';
      return `<tr><td>${rotulo}</td><td class="num">${u.cap ? `${n1(u.cap)} sem` : '–'}</td><td>${orcTexto}</td>
        <td class="num">${decimal(u.semMin)} a ${decimal(u.semMax)} <span class="muted">(${decimal(u.media)})</span></td>
        <td class="num">${pc === null ? '–' : pct(pc)}<div class="bar${po > 100 ? ' over' : ''}"><i style="width:${Math.min(100, po ?? pc ?? 0)}%"></i></div></td>
        <td class="num">${po === null ? '–' : pct(po)}</td><td>${sit}</td></tr>`;
    };
    return `${teamTitle(time)}
      <table><thead><tr><th>Trimestre</th><th class="num">Capacidade</th><th>Orçamento de manutenção</th><th class="num">Planejado, semanas (média)</th><th class="num">% da capacidade</th><th class="num">% do orçamento</th><th>Situação</th></tr></thead>
      <tbody>${linhas.map(({ q, u }) => row(nomeTrimestre(q), u, u.orc?.max ?? 0, u.orc ? `<span class="cx" style="background:${corDe(u.orc.sigla, cfg())}">${esc(u.orc.sigla)}</span> ${faixaTexto(u.orc).toLowerCase()} sem` : '<span class="muted">Não definido</span>')).join('')}</tbody>
      ${qs.length > 1 ? `<tfoot>${row(`Total de ${state.ano}`, tot, tot.orc, tot.orc ? `até ${n1(tot.orc)} sem (4 trimestres)` : '–')}</tfoot>` : ''}
      </table>`;
  }).join('');
  return `<section><h2>Capacidade e orçamento <small>capacidade = devs × ${n1(cfg().semanasPorDev)} semanas por ano ÷ 4</small></h2>
    ${blocos || '<p class="muted">Nenhum time ativo.</p>'}</section>`;
}

function selecionadosSec() {
  const lista = topicos().filter((t) => ['andamento', 'implementado'].includes(t.status) && (!t.trimestre || noPeriodo(t.trimestre, periodo())));
  if (!lista.length) return `<section><h2>Selecionados pelo tech lead</h2><p class="muted">Nenhum tópico selecionado em ${periodoNome().toLowerCase()}.</p></section>`;
  const grupos = new Map();
  for (const t of [...lista].sort((a, b) => (a.trimestre || '').localeCompare(b.trimestre || ''))) {
    const k = t.trimestre || '';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(t);
  }
  const html = [...grupos].map(([q, ts]) => {
    const linhas = ranking(ts).map(({ t, sc, e }) => {
      const time = timeDe(t.timeId);
      const cap = q && time ? capacidade(time, cfg()).trimestre : 0;
      return `<tr>
        <td class="title-cell"><strong>${esc(t.titulo)}</strong>${t.contexto ? `<small>${esc(t.contexto.slice(0, 140))}${t.contexto.length > 140 ? '…' : ''}</small>` : ''}</td>
        <td>${esc(time?.nome ?? '–')}</td><td>${esc(catDe(t.categoriaId)?.nome ?? '–')}</td>
        <td>${moscowBadge(sc.moscow)}</td><td class="c">${cxBadge(e)}</td><td class="num">${semanas(e)}</td>
        <td class="num">${e && cap ? pct((e.media / cap) * 100) : '–'}</td>
        <td>${t.card ? `#${t.card.tarefa}` : '<span class="muted">–</span>'}</td>
        <td><span class="badge ${t.status === 'implementado' ? 'ok' : 'neutral'}">${SITUACAO[t.status]}</span></td></tr>`;
    }).join('');
    return `<h4 class="group">${q ? nomeTrimestre(q) : 'Sem trimestre definido'} · ${ts.length} ${ts.length === 1 ? 'tópico' : 'tópicos'}</h4>
      <table><thead><tr><th>Tópico</th><th>Time</th><th>Categoria</th><th>MoSCoW</th><th class="c">Complexidade</th><th class="num">Semanas (média)</th><th class="num">% do trimestre</th><th>Card</th><th>Situação</th></tr></thead>
      <tbody>${linhas}</tbody></table>`;
  }).join('');
  return `<section><h2>Selecionados pelo tech lead <small>${periodoNome().toLowerCase()}</small></h2>${html}</section>`;
}

function rankingSec() {
  const lista = ranking(topicos().filter((t) => t.status === 'votacao'));
  if (!lista.length) return '<section><h2>Sugestões em votação</h2><p class="muted">Nenhum tópico em votação.</p></section>';
  let pos = 0;
  const linhas = lista.map(({ t, sc, e }) => {
    const total = membros(t);
    return `<tr><td class="c">${sc.votos ? `${++pos}º` : '–'}</td>
      <td class="title-cell"><strong>${esc(t.titulo)}</strong><small>por ${esc(t.autor.nome || '–')} em ${data(t.criadoEm)}</small></td>
      <td>${esc(timeDe(t.timeId)?.nome ?? '–')}</td><td>${esc(catDe(t.categoriaId)?.nome ?? '–')}</td>
      <td>${moscowBadge(sc.moscow)} ${sc.votos ? `<span class="muted">${ORDEM_MOSCOW.filter((k) => sc.contagem[k]).map((k) => `${k}${sc.contagem[k]}`).join(' ')}</span>` : ''}</td>
      <td class="num">${sc.votos ? decimal(sc.beneficio) : '–'}</td><td class="num">${sc.votos ? decimal(sc.custo) : '–'}</td>
      <td class="num">${sc.votos ? decimal(sc.razao) : '–'}</td>
      <td class="num">${total ? `${sc.votos} de ${total}` : sc.votos}</td>
      <td class="c">${cxBadge(e)}</td></tr>`;
  }).join('');
  return `<section><h2>Sugestões em votação <small>na ordem de prioridade</small></h2>
    <table><thead><tr><th class="c">Posição</th><th>Tópico</th><th>Time</th><th>Categoria</th><th>MoSCoW (votos)</th><th class="num">Benefício</th><th class="num">Custo</th><th class="num">Custo-benefício</th><th class="num">Votaram</th><th class="c">Estimativa</th></tr></thead>
    <tbody>${linhas}</tbody></table></section>`;
}

function notasSec() {
  const blocos = times().map((time) => {
    const lista = ranking(topicos().filter((t) => t.timeId === time.id && t.status !== 'descartado' && t.votos.length));
    if (!lista.length) return '';
    const pessoas = new Map(time.membros.map((m) => [m.id, m.nome]));
    lista.forEach(({ t }) => t.votos.forEach((v) => { if (!pessoas.has(v.id)) pessoas.set(v.id, v.nome); }));
    const cols = [...pessoas].sort((a, b) => a[1].localeCompare(b[1]));
    const linhas = lista.map(({ t, sc }) => `<tr><td class="title-cell"><strong>${esc(t.titulo)}</strong><small>${SITUACAO[t.status]}</small></td>
      ${cols.map(([id]) => {
        const v = t.votos.find((x) => x.id === id);
        return `<td class="vote">${v ? `${moscowBadge(v.moscow)}<small>B ${v.beneficio} · C ${v.custo}</small>` : '<span class="muted">–</span>'}</td>`;
      }).join('')}
      <td class="vote">${moscowBadge(sc.moscow)}<small>B ${decimal(sc.beneficio)} · C ${decimal(sc.custo)}</small></td></tr>`).join('');
    return `${teamTitle(time)}
      <table class="matrix"><thead><tr><th>Tópico</th>${cols.map(([, nome]) => `<th class="person">${esc(nome)}</th>`).join('')}<th class="person">Média</th></tr></thead>
      <tbody>${linhas}</tbody></table>`;
  }).join('');
  return `<section><h2>Notas de cada pessoa</h2>
    <div class="legend"><span>B = benefício, C = custo (1 a 5)</span><span>– = não votou</span>${ORDEM_MOSCOW.map((k) => `<span>${moscowBadge(k)} ${MOSCOW[k].pt}</span>`).join('')}</div>
    ${blocos || '<p class="muted">Nenhum voto registrado.</p>'}</section>`;
}

function descartadosSec() {
  const lista = topicos().filter((t) => t.status === 'descartado');
  if (!lista.length) return '';
  return `<section><h2>Descartados</h2>
    <table><thead><tr><th>Tópico</th><th>Time</th><th>Categoria</th><th>Autor</th><th>Criado em</th></tr></thead>
    <tbody>${lista.map((t) => `<tr><td>${esc(t.titulo)}</td><td>${esc(timeDe(t.timeId)?.nome ?? '–')}</td><td>${esc(catDe(t.categoriaId)?.nome ?? '–')}</td><td>${esc(t.autor.nome || '–')}</td><td>${data(t.criadoEm)}</td></tr>`).join('')}</tbody></table></section>`;
}

function metodologiaSec() {
  const escala = [...cfg().complexidades].sort((a, b) => a.max - b.max);
  return `<section class="break"><h2>Metodologia</h2>
    <div class="method">
      <div>
        <p><strong>MoSCoW.</strong> Cada membro do time classifica o tópico. A classe do tópico é a média dos pesos.</p>
        <table><thead><tr><th>Classe</th><th>Significa</th><th class="c">Peso</th></tr></thead>
        <tbody>${ORDEM_MOSCOW.map((k) => `<tr><td>${moscowBadge(k)}</td><td><strong>${MOSCOW[k].pt}</strong> · ${MOSCOW[k].desc.toLowerCase()}</td><td class="c">${MOSCOW[k].peso}</td></tr>`).join('')}</tbody></table>
        <p style="margin-top:10px"><strong>Prioridade</strong> = média do MoSCoW × 10 + custo-benefício. <strong>Custo-benefício</strong> = benefício médio ÷ custo médio (notas de 1 a 5); acima de 1, o ganho supera o esforço.</p>
      </div>
      <div>
        <p><strong>Complexidade.</strong> Com semanas estimadas, a classe sai pela média; quando a média cai entre duas faixas, fica na maior (marcada com *). Só com a complexidade, vale a faixa inteira.</p>
        <table><thead><tr><th>Complexidade</th><th>Semanas</th><th class="c">Erro aceito</th></tr></thead>
        <tbody>${escala.map((c) => `<tr><td><span class="cx" style="background:${corDe(c.sigla, cfg())}">${esc(c.sigla)}</span></td><td>${faixaTexto(c)}</td><td class="c">±${c.erro}%</td></tr>`).join('')}</tbody></table>
        <p style="margin-top:10px"><strong>Capacidade</strong> do time = devs × ${n1(cfg().semanasPorDev)} semanas úteis por ano; o trimestre usa um quarto. <strong>Orçamento</strong> de manutenção = teto da faixa definida por trimestre.</p>
      </div>
    </div></section>`;
}

function render() {
  $('sheet').innerHTML = header() + resumo() + capacidadeSec() + selecionadosSec() + rankingSec() + notasSec() + descartadosSec() + metodologiaSec()
    + `<footer class="report-foot"><span>SCI Kanboard Tools · Backlog técnico</span><span>${periodoNome()}</span></footer>`;
  document.title = `Backlog técnico · ${periodoNome()}`;
}

// ── Planilha ─────────────────────────────────────────────────────────────

function csv() {
  const lista = ranking(topicos());
  const pessoas = new Map();
  lista.forEach(({ t }) => t.votos.forEach((v) => pessoas.set(v.id, v.nome)));
  const cols = [...pessoas].sort((a, b) => a[1].localeCompare(b[1]));
  const cab = ['Tópico', 'Time', 'Categoria', 'Situação', 'Trimestre', 'MoSCoW', 'Benefício', 'Custo', 'Custo-benefício', 'Votos', 'Membros',
    'Complexidade', 'Semanas mín.', 'Semanas máx.', 'Card', 'Autor', 'Criado em', ...cols.map(([, nome]) => `Voto: ${nome}`)];
  const num = (v) => (v || v === 0 ? String(Math.round(v * 100) / 100).replace('.', ',') : '');
  const linhas = lista.map(({ t, sc, e }) => [
    t.titulo, timeDe(t.timeId)?.nome ?? '', catDe(t.categoriaId)?.nome ?? '', SITUACAO[t.status], t.trimestre ? nomeTrimestre(t.trimestre) : '',
    sc.moscow ? MOSCOW[sc.moscow].nome : '', sc.votos ? num(sc.beneficio) : '', sc.votos ? num(sc.custo) : '', sc.votos ? num(sc.razao) : '',
    sc.votos, membros(t), e?.final ?? '', e ? num(e.semMin) : '', e ? num(e.semMax) : '', t.card ? `#${t.card.tarefa}` : '',
    t.autor.nome || '', data(t.criadoEm),
    ...cols.map(([id]) => { const v = t.votos.find((x) => x.id === id); return v ? `${MOSCOW[v.moscow].nome} · B${v.beneficio} · C${v.custo}` : ''; }),
  ]);
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const texto = '﻿' + [cab, ...linhas].map((l) => l.map(cel).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
  a.download = `backlog-tecnico-${periodo()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ── Eventos ──────────────────────────────────────────────────────────────

$('fTime').addEventListener('change', (e) => { state.time = e.target.value; render(); });
$('fAno').addEventListener('change', (e) => { state.ano = e.target.value; fillQuarters(); render(); });
$('fTri').addEventListener('change', (e) => { state.tri = e.target.value; render(); });
$('print').addEventListener('click', () => window.print());
$('csv').addEventListener('click', csv);

load();
