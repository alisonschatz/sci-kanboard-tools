// Relatório dos tópicos selecionados pelo tech lead, montado em páginas A4:
// detalhes de cada tópico, votos, complexidade e o uso da capacidade do trimestre.
// O PDF é gerado a partir das mesmas páginas que aparecem na tela.

import {
  MOSCOW, ORDEM_MOSCOW, pontuar, decimal, trimestres, nomeTrimestre, trimestreAtual,
  estimativaDe, faixaDe, corDe, faixaTexto, pct, capacidade, noPeriodo, CONFIG_PADRAO,
} from './score.js';

const Message = globalThis.SKTMessage;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const data = (ts) => new Date(ts).toLocaleDateString('pt-BR');
const CORES = { roxo: '#7c4dcc', azul: '#0284c7', laranja: '#d97706', anil: '#4f62d8', vermelho: '#dc2648', verde: '#059669', cinza: '#64748b', rosa: '#db2777', amarelo: '#a16207' };

const params = new URLSearchParams(location.search);
// Aberto dentro do backlog: sem o título da barra e com fundo transparente.
if (params.get('embed') === '1') document.documentElement.classList.add('embed');
const state = { d: null, time: params.get('time') || '', ano: '', tri: '', semTri: false };
const cfg = () => ({ ...CONFIG_PADRAO, ...(state.d?.config ?? {}) });

async function load() {
  try {
    const r = await chrome.runtime.sendMessage({ action: Message.backlogApi, method: 'GET', path: '/v1/backlog' });
    if (!r?.ok) throw new Error(r?.error || 'A extensão não respondeu.');
    state.d = r.data;
  } catch (e) {
    $('pages').innerHTML = `<p class="error">${esc(e.message)}</p>`;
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
    + d.times.filter((t) => t.ativo).map((t) => `<option value="${t.id}" data-dot="${CORES[t.cor] || CORES.roxo}">${esc(t.nome)}</option>`).join('');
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

// ── Dados ────────────────────────────────────────────────────────────────

const periodo = () => state.tri || state.ano;
const periodoNome = () => (state.tri ? nomeTrimestre(state.tri) : `Ano de ${state.ano}`);
const timeDe = (id) => state.d.times.find((t) => t.id === id);
const catDe = (id) => state.d.categorias.find((c) => c.id === id);
const times = () => state.d.times.filter((t) => t.ativo && (!state.time || t.id === Number(state.time)));
const SELECIONADO = ['andamento', 'implementado'];

/** Selecionados do filtro: os do período e os que ainda estão sem trimestre. */
function selecionados() {
  return state.d.topicos
    .filter((t) => SELECIONADO.includes(t.status) && (!state.time || t.timeId === Number(state.time)))
    .filter((t) => (t.trimestre ? noPeriodo(t.trimestre, periodo()) : state.semTri))
    .map((t) => ({ t, sc: pontuar(t.votos), e: estimativaDe(t, cfg()) }))
    .sort((a, b) => (timeDe(a.t.timeId)?.nome ?? '').localeCompare(timeDe(b.t.timeId)?.nome ?? '')
      || b.sc.prioridade - a.sc.prioridade || a.t.criadoEm - b.t.criadoEm);
}

function uso(time, q) {
  const itens = state.d.topicos
    .filter((t) => t.timeId === time.id && SELECIONADO.includes(t.status) && t.trimestre === q)
    .map((t) => estimativaDe(t, cfg())).filter(Boolean);
  const soma = (k) => itens.reduce((s, e) => s + e[k], 0);
  return { n: itens.length, cap: capacidade(time, cfg()).trimestre, semMin: soma('semMin'), semMax: soma('semMax'), media: soma('media'), orc: faixaDe(time.orcamento, cfg()) };
}

// ── Peças ────────────────────────────────────────────────────────────────

const moscowBadge = (k) => (k ? `<span class="badge ${k}">${MOSCOW[k].nome}</span>` : '<span class="muted">–</span>');
const cxBadge = (sigla, extra = '') => `<span class="cx" style="background:${corDe(sigla, cfg())}">${esc(sigla)}${extra}</span>`;
const semanasTexto = (e) => (e.porFaixa ? `${n1(e.semMin)} a ${n1(e.semMax)} sem` : `${decimal(e.semMin)} a ${decimal(e.semMax)} sem`);
const dot = (time) => `<i class="dot" style="background:${CORES[time?.cor] || CORES.roxo}"></i>`;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const quartersDoFiltro = () => (state.tri ? [state.tri] : [1, 2, 3, 4].map((n) => `${state.ano}-T${n}`));
const nomeTime = () => (state.time ? timeDe(Number(state.time))?.nome ?? 'Time' : 'Todos os times');

// Cada bloco é uma unidade que nunca se divide entre páginas. "glue" mantém o
// bloco na mesma página do seguinte (título do trimestre → tópico → votos).
const bloco = (kind, html, extra = {}) => ({ kind, html: `<div class="blk blk-${kind}">${html}</div>`, ...extra });

function blocoCabecalho(lista) {
  const agora = new Date();
  const semanas = lista.reduce((s, { e }) => s + (e?.media ?? 0), 0);
  const semEstimativa = lista.filter(({ e }) => !e).length;
  const implementados = lista.filter(({ t }) => t.status === 'implementado').length;
  return bloco('head', `<header class="head">
      <img src="../assets/icons/sci-logo.png" alt="">
      <div class="head-title"><h1>Plano de melhorias técnicas</h1><p>Backlog técnico · ${esc(nomeTime())} · ${periodoNome()}</p></div>
      <div class="head-stamp">${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}<br>${esc(state.d.eu.nome)}</div>
    </header>
    <div class="facts">
      <div><strong>${lista.length}</strong><span>${lista.length === 1 ? 'tópico selecionado' : 'tópicos selecionados'}</span></div>
      <div><strong>${decimal(semanas)}</strong><span>semanas estimadas</span></div>
      <div><strong>${lista.filter(({ t }) => t.card).length}</strong><span>com card no Kanboard</span></div>
      <div><strong>${implementados}</strong><span>${implementados === 1 ? 'implementado' : 'implementados'}</span></div>
      ${semEstimativa ? `<div class="warn"><strong>${semEstimativa}</strong><span>sem estimativa</span></div>` : ''}
    </div>`);
}

/** Visão geral da capacidade: uma linha por trimestre (e por time). */
function blocoCapacidade() {
  const ts = times();
  if (!ts.length) return null;
  const varios = ts.length > 1;
  const linhas = quartersDoFiltro().flatMap((q) => ts.map((time, i) => {
    const u = uso(time, q);
    const orcMax = u.orc?.max ?? 0;
    const pOrc = orcMax ? (u.media / orcMax) * 100 : null;
    const over = orcMax && u.media > orcMax;
    return `<tr class="${i === 0 ? 'q-first' : ''}">
        <td>${i === 0 ? `<strong>${nomeTrimestre(q)}</strong>` : ''}</td>
        ${varios ? `<td>${dot(time)} ${esc(time.nome)}</td>` : ''}
        <td class="num">${u.n || '<span class="muted">–</span>'}</td>
        <td class="num">${u.n ? `${decimal(u.media)} sem` : '<span class="muted">–</span>'}</td>
        <td>${u.orc ? `${cxBadge(u.orc.sigla)} <span class="muted">até ${n1(orcMax)} sem</span>` : '<span class="muted">Não definido</span>'}</td>
        <td class="use"><div class="bar${over ? ' over' : ''}"><i style="width:${Math.min(100, pOrc ?? 0)}%"></i></div><span class="${over ? 'warn-text' : ''}">${pOrc === null ? '–' : pct(pOrc)}</span></td>
        <td class="num">${u.cap ? pct((u.media / u.cap) * 100) : '–'}</td>
      </tr>`;
  })).join('');
  return bloco('overview', `<h2 class="sec">Capacidade por trimestre</h2>
    <table class="overview">
      <thead><tr><th>Trimestre</th>${varios ? '<th>Time</th>' : ''}<th class="num">Tópicos</th><th class="num">Planejado</th><th>Orçamento</th><th>Uso do orçamento</th><th class="num">Da capacidade</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table>
    <p class="overview-note">Capacidade do trimestre = devs × ${n1(cfg().semanasPorDev)} semanas ÷ 4${varios ? '' : ` · ${esc(ts[0].nome)}: ${plural(ts[0].devs || 0, 'dev', 'devs')}, ${n1(capacidade(ts[0], cfg()).trimestre)} semanas por trimestre`}.</p>`);
}

function blocosTopico({ t, sc, e }, q, n, primeiro) {
  const time = timeDe(t.timeId);
  const cat = catDe(t.categoriaId);
  const cap = q && time ? capacidade(time, cfg()).trimestre : 0;
  const membros = time?.membros.length ?? 0;
  const votos = [...t.votos].sort((a, b) => a.nome.localeCompare(b.nome));
  const faltam = time ? time.membros.filter((m) => !t.votos.some((v) => v.id === m.id)) : [];
  const metric = (rotulo, valor) => `<div><span>${rotulo}</span><strong>${valor}</strong></div>`;
  const main = bloco('main', `<article class="topic${primeiro ? ' first' : ''}">
      <span class="topic-n">${n}</span>
      <div class="topic-head">
        <div class="topic-main">
          <h3>${esc(t.titulo)}</h3>
          <p class="meta">${dot(time)}${esc(time?.nome ?? '–')} · ${esc(cat?.nome ?? 'Sem categoria')} · sugerido por ${esc(t.autor.nome || '–')} em ${data(t.criadoEm)}</p>
        </div>
        <div class="topic-tags">
          ${t.card ? `<span class="badge neutral">Card #${t.card.tarefa}</span>` : '<span class="badge ghost">Sem card</span>'}
          ${t.status === 'implementado' ? '<span class="badge ok">Implementado</span>' : ''}
        </div>
      </div>
      ${t.contexto ? `<p class="context">${esc(t.contexto).replace(/\n/g, '<br>')}</p>` : ''}
      <div class="metrics">
        ${metric('Complexidade', e ? cxBadge(e.final, e.marcada && !e.manual ? '*' : '') : '<span class="muted">Sem estimativa</span>')}
        ${metric('Semanas', e ? semanasTexto(e) : '–')}
        ${metric('Do trimestre', e && cap ? pct((e.media / cap) * 100) : '–')}
        ${metric('MoSCoW', moscowBadge(sc.moscow))}
        ${metric('Benefício', sc.votos ? decimal(sc.beneficio) : '–')}
        ${metric('Custo', sc.votos ? decimal(sc.custo) : '–')}
        ${metric('Custo-benefício', sc.votos ? decimal(sc.razao) : '–')}
      </div>
    </article>`, { glue: true });
  const votes = bloco('votes', `<div class="topic-sub">
      <p class="cont">${n}. ${esc(t.titulo)} · continuação</p>
      <table class="votes">
        <thead><tr><th>Votos ${membros ? `${sc.votos} de ${membros}` : sc.votos}</th><th>MoSCoW</th><th class="num">Benefício</th><th class="num">Custo</th></tr></thead>
        <tbody>
          ${votos.map((v) => `<tr><td>${esc(v.nome)}</td><td>${moscowBadge(v.moscow)} <span class="muted">${MOSCOW[v.moscow].pt.toLowerCase()}</span></td><td class="num">${v.beneficio}</td><td class="num">${v.custo}</td></tr>`).join('')}
          ${faltam.map((m) => `<tr class="missing"><td>${esc(m.nome)}</td><td colspan="3">Não votou</td></tr>`).join('')}
          ${!votos.length && !faltam.length ? '<tr class="missing"><td colspan="4">Nenhum voto registrado.</td></tr>' : ''}
        </tbody>
      </table>
    </div>`, { splittable: true });
  return [main, votes];
}

function blocosSecao(titulo, resumo, itens, q, classe = '') {
  if (!itens.length) return [];
  const out = [bloco('qhead', `<h2 class="sec ${classe}">${titulo} <small>${resumo}</small></h2>`, { glue: true })];
  itens.forEach((x, i) => out.push(...blocosTopico(x, q, i + 1, i === 0)));
  return out;
}

function blocoLegenda() {
  const escala = [...cfg().complexidades].sort((a, b) => a.max - b.max);
  const linha = (a, b) => `<li><span>${a}</span><span>${b}</span></li>`;
  return bloco('legend', `<footer class="legend">
      <h2 class="sec">Como ler</h2>
      <div class="legend-grid">
        <div>
          <h4>MoSCoW</h4>
          <ul>${ORDEM_MOSCOW.map((k) => linha(moscowBadge(k), `${MOSCOW[k].pt} <span class="muted">· peso ${MOSCOW[k].peso}</span>`)).join('')}</ul>
        </div>
        <div>
          <h4>Complexidade</h4>
          <ul>${escala.map((c) => linha(cxBadge(c.sigla), `${faixaTexto(c)} sem <span class="muted">· ±${c.erro}%</span>`)).join('')}</ul>
          <p class="note">* A média ficou entre duas faixas e foi para a maior.</p>
        </div>
        <div>
          <h4>Notas e capacidade</h4>
          <dl>
            <dt>Benefício e custo</dt><dd>Notas de 1 a 5, média de quem votou.</dd>
            <dt>Custo-benefício</dt><dd>Benefício ÷ custo. Acima de 1, o ganho supera o esforço.</dd>
            <dt>Orçamento</dt><dd>Teto da complexidade reservada para o trimestre.</dd>
          </dl>
        </div>
      </div>
    </footer>`);
}

function montarBlocos() {
  const lista = selecionados();
  const blocos = [blocoCabecalho(lista), blocoCapacidade()].filter(Boolean);
  for (const q of quartersDoFiltro()) {
    const itens = lista.filter(({ t }) => t.trimestre === q);
    const u = times().reduce((a, time) => a + uso(time, q).media, 0);
    blocos.push(...blocosSecao(nomeTrimestre(q), `${plural(itens.length, 'tópico', 'tópicos')} · ${decimal(u)} semanas planejadas`, itens, q));
  }
  const semTri = lista.filter(({ t }) => !t.trimestre);
  blocos.push(...blocosSecao('Sem trimestre definido', `${plural(semTri.length, 'tópico', 'tópicos')} · fora da capacidade`, semTri, null, 'pending'));
  if (!lista.length) blocos.push(bloco('empty', `<p class="empty">Nenhum tópico selecionado em ${periodoNome().toLowerCase()}.</p>`));
  blocos.push(blocoLegenda());
  return blocos;
}

// ── Paginação ────────────────────────────────────────────────────────────

const MM = 96 / 25.4;
const ALTURA_UTIL = (297 - 12 - 18) * MM; // folha A4 menos margens e rodapé
const SOBRA_MAXIMA = 0.15; // acima disso, os votos podem continuar na página seguinte

function medir(blocos) {
  const m = $('measure');
  m.innerHTML = blocos.map((b) => b.html).join('');
  [...m.children].forEach((el, i) => { blocos[i].h = el.getBoundingClientRect().height; });
  // Altura da versão "continuação" dos votos (com o título repetido).
  m.innerHTML = blocos.map((b) => (b.splittable ? b.html.replace('class="blk ', 'class="blk split ') : '<div></div>')).join('');
  [...m.children].forEach((el, i) => { if (blocos[i].splittable) blocos[i].hSplit = el.getBoundingClientRect().height; });
  m.innerHTML = '';
}

function paginar(blocos) {
  const paginas = [[]];
  let livre = ALTURA_UTIL;
  const novaPagina = () => { paginas.push([]); livre = ALTURA_UTIL; };
  const por = (b, html = b.html, h = b.h) => { paginas.at(-1).push(html); livre -= h; };

  let i = 0;
  while (i < blocos.length) {
    // Cadeia: blocos colados que precisam ficar juntos.
    let j = i;
    while (blocos[j].glue && j < blocos.length - 1) j += 1;
    const cadeia = blocos.slice(i, j + 1);
    const altura = cadeia.reduce((s, b) => s + b.h, 0);
    const vazia = !paginas.at(-1).length;

    if (altura <= livre || vazia) {
      cadeia.forEach((b) => por(b));
    } else {
      // Não cabe inteira. Se mover tudo deixaria muito espaço em branco,
      // a tabela de votos continua na próxima página com o título repetido.
      const semVotos = cadeia.slice(0, -1);
      const hSem = semVotos.reduce((s, b) => s + b.h, 0);
      const ultimo = cadeia.at(-1);
      if (ultimo.splittable && semVotos.some((b) => b.kind === 'main') && hSem <= livre && livre / ALTURA_UTIL > SOBRA_MAXIMA) {
        semVotos.forEach((b) => por(b));
        novaPagina();
        por(ultimo, ultimo.html.replace('class="blk ', 'class="blk split '), ultimo.hSplit);
      } else {
        novaPagina();
        cadeia.forEach((b) => por(b));
      }
    }
    i = j + 1;
  }
  return paginas;
}

function render() {
  const blocos = montarBlocos();
  medir(blocos);
  const paginas = paginar(blocos);
  const total = paginas.length;
  $('pages').innerHTML = paginas.map((p, k) => `<section class="page">
      <div class="page-body">${p.join('')}</div>
      <footer class="page-foot"><span>SCI Kanboard Tools · Backlog técnico · ${esc(nomeTime())} · ${periodoNome()}</span><span>Página ${k + 1} de ${total}</span></footer>
    </section>`).join('');
  document.title = `Plano de melhorias técnicas · ${periodoNome()}`;
}

// ── PDF ──────────────────────────────────────────────────────────────────

const nomeArquivo = () => `Backlog técnico - ${nomeTime()} - ${periodoNome()}.pdf`.replace(/[\\/:*?"<>|]/g, '-');

async function baixarPdf() {
  const btn = $('pdf');
  const rotulo = btn.querySelector('span');
  btn.disabled = true;
  rotulo.textContent = 'Gerando PDF…';
  try {
    await document.fonts.ready;
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pdf.setProperties({ title: `Plano de melhorias técnicas · ${nomeTime()} · ${periodoNome()}`, subject: 'Backlog técnico', creator: 'SCI Kanboard Tools' });
    const paginas = [...document.querySelectorAll('.page')];
    for (const [k, pagina] of paginas.entries()) {
      const canvas = await window.html2canvas(pagina, { scale: 2.5, backgroundColor: '#ffffff', logging: false });
      if (k) pdf.addPage();
      pdf.addImage(canvas, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    }
    pdf.save(nomeArquivo());
    UI.Toast.fire({ icon: 'success', title: 'PDF baixado', text: nomeArquivo() });
  } catch (e) {
    UI.Toast.fire({ icon: 'error', title: 'Não foi possível gerar o PDF', text: e.message });
  } finally {
    btn.disabled = false;
    rotulo.textContent = 'Baixar PDF';
  }
}

// ── Eventos ──────────────────────────────────────────────────────────────

$('fTime').addEventListener('change', (e) => { state.time = e.target.value; render(); });
$('fAno').addEventListener('change', (e) => { state.ano = e.target.value; fillQuarters(); render(); });
$('fTri').addEventListener('change', (e) => { state.tri = e.target.value; render(); });
$('fSemTri').addEventListener('change', (e) => { state.semTri = e.target.checked; render(); });
$('pdf').addEventListener('click', baixarPdf);

load();
