/**
 * Aba "Atividades Recentes" do card. O que o dev procura aqui é o resultado do teste, então ela
 * sempre abre no que importa (mesmo sem nada ainda): aprovações, reprovações e desenvolvimento finalizado
 * com as instruções de teste do dev, em cartões com status,
 * requisito, quem testou, quando, duração, motivo e o relatório em largura total (o resultado
 * mais recente de cada requisito aberto, os anteriores recolhidos). "Histórico completo", um link
 * discreto, mostra todas as atividades, organizadas:
 * - filtros por tipo (comentários, requisitos, solicitação), por requisito e busca;
 * - separadores por dia e marca do que é novo desde a última visita;
 * - visão "Principais" por padrão: o controle de horas (inícios, pausas, comentários "pausa" e edições
 *   sem detalhe) vai para um filtro próprio e vira um resumo por dia, que abre ali mesmo;
 * - início e pausa do mesmo requisito numa linha só ("21:22 → 21:29 · 17 min · pausa");
 * - status em linha compacta, sem o título do card repetido e sem "Designado para" quando nada mudou;
 * - comentários longos recolhidos, com "Mostrar tudo";
 * - todas as páginas carregadas, para o filtro valer para o histórico inteiro.
 * Os registros continuam sendo os do Kanboard, na mesma ordem: a extensão só marca, compacta e filtra.
 */
(() => {
  if (window.__sktAtividades) return;
  window.__sktAtividades = true;

  const VISTAS_KEY = 'atividadesVistas';
  const PREF_KEY = 'atividadesPrefs';
  const MAX_PAGINAS = 10;
  const ALTURA_LONGA = 320;
  /** Comentário de rotina: vazio, só pontuação, ou o "pausa" / "pausa: motivo" que a extensão e o Kanboard gravam. */
  const trivial = (t) => { const n = normal(t); return !n || /^[.\-–]+$/.test(n) || /^paus(a|e|ado)(\s*:.*)?$/.test(n); };

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const normal = (t) => limpo(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function ehPaginaAtividades() {
    if (!document.querySelector('#task-view .activity-event')) return false;
    return /\/solicitacao\/\d+\/atividade/.test(location.pathname) || /controller=ActivityController/.test(location.search)
      || !!document.querySelector('#task-view .sidebar-nav-scroll li.active a[href*="atividade"]');
  }

  function taskId() {
    return /solicitacao\/(\d+)/.exec(location.pathname)?.[1] || /task_id=(\d+)/.exec(location.search)?.[1]
      || /task_id=(\d+)/.exec(document.querySelector('#task-view')?.dataset.editUrl || '')?.[1] || '';
  }

  const meuNome = () => limpo(document.querySelector('header .dropdown li.no-hover strong')?.textContent);

  // ── Leitura de cada registro ───────────────────────────────────────────

  function dataDe(txt) {
    const m = /(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/.exec(txt || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null;
  }

  function ler(ev) {
    const tit = ev.querySelector('.activity-content > .activity-title');
    const dataTxt = limpo(tit?.querySelector('.activity-date')?.textContent);
    const copia = tit ? tit.cloneNode(true) : null;
    copia?.querySelectorAll('small, span, i').forEach((n) => n.remove());
    const frase = limpo(copia?.textContent);
    const av = ev.querySelector('.avatar');
    const autor = limpo(av?.querySelector('[title]')?.getAttribute('title') || av?.querySelector('img')?.getAttribute('alt'));
    const desc = ev.querySelector('.activity-content > .activity-description');
    const subtask = tit?.querySelector('[data-subtask-id]')?.dataset.subtaskId || '';
    const rf = (/requisito(?:\s+para a solicita[çc][ãa]o\s+#\d+)?\s+-\s+(.+)$/i.exec(frase)?.[1] || '').trim();

    let tipo = 'outro';
    if (/comentou a solicita/i.test(frase)) tipo = 'comentario';
    else if (/atualizou o status do requisito/i.test(frase)) tipo = 'status';
    else if (/criou um requisito/i.test(frase)) tipo = 'criado';
    else if (/atualizou o requisito/i.test(frase)) tipo = 'edicao';
    else if (/moveu a solicita/i.test(frase)) tipo = 'coluna';
    else if (/anexou/i.test(frase)) tipo = 'arquivo';
    else if (/v[íi]nculo/i.test(frase)) tipo = 'vinculo';

    const badge = desc?.querySelector('span[class^="subtask-status-"], span[class*=" subtask-status-"]');
    const lis = desc ? [...desc.querySelectorAll(':scope > ul > li')] : [];
    const liTempo = lis.find((li) => /Tempo gasto/i.test(li.textContent));
    const horas = parseFloat(/([\d.]+)\s*h/.exec(liTempo?.textContent || '')?.[1] || 'NaN');
    const liDesig = lis.find((li) => /^Designado para/i.test(limpo(li.textContent)));
    const liComent = lis.find((li) => /^Coment[áa]rios:/i.test(limpo(li.textContent)));
    const liMotivo = lis.find((li) => /^Motivo/i.test(limpo(li.textContent)));
    const comentStatus = limpo(liComent?.querySelector('article')?.textContent);
    const comentario = tipo === 'comentario' ? limpo(desc?.querySelector('.markdown')?.textContent) : '';

    return {
      ev, tit, desc, tipo, autor, subtask, rf, data: dataDe(dataTxt), dataTxt,
      badge, statusTxt: limpo(badge?.textContent), emAndamento: /inprogress/.test(badge?.className || ''),
      liTempo, horas, liDesig, desig: limpo(liDesig?.textContent).replace(/^Designado para\s*/i, ''),
      liComent, comentStatus, comentario,
      liMotivo, motivo: limpo(liMotivo?.textContent).replace(/^Motivo[^:]*:\s*/i, ''),
      // edição de requisito sem nada na lista: só o "detalhes" do Kanboard
      vazio: tipo === 'edicao' && !lis.length,
    };
  }

  const grupoDe = (tipo) => (tipo === 'comentario' ? 'comentarios' : ['status', 'edicao', 'criado'].includes(tipo) ? 'requisitos' : 'solicitacao');

  // ── Formatação ─────────────────────────────────────────────────────────

  function duracao(h) {
    if (!(h >= 0)) return '';
    const min = Math.round(h * 60);
    if (min < 1) return 'menos de 1 min';
    if (min < 60) return `${min} min`;
    const hh = Math.floor(min / 60), mm = min % 60;
    return mm ? `${hh} h ${mm} min` : `${hh} h`;
  }

  const ICO_V = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICO_DEV = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>';
  const ICO_X = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  /** Expressão que acha o texto com ou sem acento ("acao" acha "ação"). */
  function padraoSemAcento(txt) {
    const grupos = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };
    return [...txt.normalize('NFD').replace(/[\u0300-\u036f]/g, '')].map((ch) => {
      const g = grupos[ch.toLowerCase()];
      if (g) return `[${g}${g.toUpperCase()}]`;
      return /\s/.test(ch) ? '\\s+' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('');
  }

  const hora = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const mesmoDia = (a, b) => a && b && a.toDateString() === b.toDateString();

  function nomeDia(d) {
    const hoje = new Date();
    const ontem = new Date(); ontem.setDate(hoje.getDate() - 1);
    const dm = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (mesmoDia(d, hoje)) return `Hoje · ${dm}`;
    if (mesmoDia(d, ontem)) return `Ontem · ${dm}`;
    const sem = d.toLocaleDateString('pt-BR', { weekday: 'long' });
    return `${sem.charAt(0).toUpperCase()}${sem.slice(1)} · ${dm}${d.getFullYear() !== hoje.getFullYear() ? `/${d.getFullYear()}` : ''}`;
  }

  // ── Páginas seguintes ──────────────────────────────────────────────────

  async function carregarRestante(container, avisar) {
    let pag = container.querySelector(':scope > .pagination');
    let link = pag?.querySelector('.pagination-next a')?.getAttribute('href');
    let n = 0;
    while (link && n < MAX_PAGINAS) {
      n++;
      avisar(`Carregando atividades mais antigas (página ${n + 1})…`);
      let doc;
      try {
        const r = await fetch(link, { credentials: 'include' });
        if (!r.ok) break;
        doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      } catch (e) { break; }
      const eventos = [...doc.querySelectorAll('.activity-event')];
      if (!eventos.length) break;
      eventos.forEach((ev) => {
        const novo = document.importNode(ev, true);
        novo.dataset.sktExterno = '1';
        container.insertBefore(novo, pag || null);
      });
      link = doc.querySelector('.pagination .pagination-next a')?.getAttribute('href');
    }
    if (pag && !link) pag.hidden = true;
    return !link;
  }

  // ── Montagem ───────────────────────────────────────────────────────────

  async function montar() {
    const primeiro = document.querySelector('#task-view .activity-event');
    const container = primeiro?.parentElement;
    if (!container || container.dataset.sktAtiv) return;
    container.dataset.sktAtiv = '1';
    container.classList.add('skt-ativ');

    const cabecalho = [...container.querySelectorAll(':scope > .page-header')].find((h) => /Atividades/i.test(h.textContent)) || null;
    const barra = el('div', 'skt-ativ-barra');
    barra.setAttribute('role', 'region');
    barra.setAttribute('aria-label', 'Filtros das atividades');
    if (cabecalho) cabecalho.after(barra); else container.insertBefore(barra, primeiro);
    prenderAbaixoDoTopo(barra);
    // fundo de verdade: com "transparent", a barra fixa deixa o texto de baixo aparecer ao rolar
    for (let n = container; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)) { container.style.setProperty('--skt-barra-bg', c); break; }
    }
    // carregando: esqueleto no formato da tela final (só aparece se demorar; ver atividades.css)
    barra.innerHTML = '<span class="skt-ativ-carregando skt-oculto-li" role="status">Carregando as atividades…</span><div class="skt-esq-barra" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
    const esqueleto = el('div', 'skt-esq-lista', '<i></i><i></i><i></i>');
    esqueleto.setAttribute('aria-hidden', 'true');
    barra.after(esqueleto);

    const completo = await carregarRestante(container, (t) => { barra.querySelector('.skt-ativ-carregando').textContent = t; });

    const id = taskId();
    let vistas = {};
    let prefs = { filtro: 'principais' };
    try {
      const d = await chrome.storage.local.get([VISTAS_KEY, PREF_KEY]);
      vistas = d[VISTAS_KEY] || {};
      prefs = { ...prefs, ...(d[PREF_KEY] || {}) };
    } catch (e) { /* extensão recarregada */ }
    const ultimaVisita = vistas[id] || 0;

    const itens = [...container.querySelectorAll(':scope > .activity-event')].map(ler);
    const eu = meuNome();

    // início + pausa/fim do mesmo requisito e da mesma pessoa viram uma linha (lista vem do mais novo ao mais antigo)
    itens.forEach((it, i) => {
      if (it.tipo !== 'status' || it.emAndamento) return;
      const ini = itens.slice(i + 1).find((o) => o.tipo === 'status' && o.subtask === it.subtask);
      if (ini && ini.emAndamento && ini.autor === it.autor && ini.data && it.data) {
        ini.fundido = true;
        it.inicio = ini.data;
      }
    });

    // rotina do controle de horas: não some, vai para um filtro próprio e para o resumo do dia
    itens.forEach((it) => {
      const cicloStatus = it.tipo === 'status' && /inprogress|stopped/.test(it.badge?.className || '') && trivial(it.comentStatus);
      it.rotina = it.fundido || cicloStatus || (it.tipo === 'comentario' && trivial(it.comentario)) || it.vazio;
    });

    // mesma pessoa, mesmo minuto, mesmo status e nada a dizer: vira uma linha só ("Também em RF02, RF03")
    const semConteudo = (it) => !(it.horas > 0) && trivial(it.comentStatus);
    const sigla = (rf) => /^(R[FN]{1,2}\d+)/i.exec(rf)?.[1] || rf;
    itens.forEach((it, i) => {
      if (it.tipo !== 'status' || it.rotina || it.agrupado || !semConteudo(it)) return;
      const juntos = [];
      for (let j = i + 1; j < itens.length; j++) {
        const o = itens[j];
        if (o.fundido) continue;
        if (o.tipo !== 'status' || o.rotina || o.autor !== it.autor || o.statusTxt !== it.statusTxt
          || +o.data !== +it.data || !semConteudo(o)) break;
        o.agrupado = true;
        juntos.push(sigla(o.rf));
      }
      if (juntos.length) it.tambem = juntos.reverse();
    });

    // "Designado para" só aparece quando muda (do mais antigo para o mais novo)
    const ultimoDesig = {};
    [...itens].reverse().forEach((it) => {
      if (it.tipo !== 'status' || !it.liDesig) return;
      if (ultimoDesig[it.subtask] === it.desig) it.liDesig.classList.add('skt-oculto-li');
      ultimoDesig[it.subtask] = it.desig;
    });

    // ── decoração de cada registro ──
    itens.forEach((it) => {
      const { ev } = it;
      ev.classList.add('skt-ev', `skt-ev-${it.tipo}`);
      ev.dataset.sktGrupo = grupoDe(it.tipo);
      if (it.subtask) ev.dataset.sktRf = it.subtask;
      if (it.rotina) ev.classList.add('skt-rotina');
      it.busca = normal(ev.textContent);

      // o título do card se repete em todo comentário e movimentação: sai (no anexo é o nome do arquivo, fica)
      if (['comentario', 'coluna', 'criado'].includes(it.tipo)) ev.querySelector('.activity-task-title')?.classList.add('skt-oculto-li');

      if (it.tipo === 'status') {
        ev.classList.add('skt-compacto');
        // comentário vazio ou só "." / "pausa" não diz nada além do status
        if (it.liComent && trivial(it.comentStatus) && !it.rotina) it.liComent.classList.add('skt-oculto-li');
        if (it.liComent && !it.comentStatus) it.liComent.classList.add('skt-oculto-li');
        if (it.liTempo && !(it.horas > 0)) it.liTempo.classList.add('skt-oculto-li');
        if (it.tambem) it.desc?.querySelector(':scope > ul')?.insertAdjacentHTML('beforeend', `<li class="skt-li-tambem">Também em ${esc(it.tambem.join(', '))}</li>`);
        if (it.liTempo && it.horas > 0) {
          const dur = duracao(it.horas);
          const trecho = it.inicio && it.data
            ? `${mesmoDia(it.inicio, it.data) ? hora(it.inicio) : `${it.inicio.toLocaleDateString('pt-BR').slice(0, 5)} ${hora(it.inicio)}`} → ${hora(it.data)}`
            : '';
          it.liTempo.innerHTML = `${trecho ? `<span class="skt-trecho">${trecho} · </span>` : ''}<span title="${esc(limpo(it.liTempo.textContent))}">${dur}</span>`;
          it.liTempo.classList.add('skt-li-tempo');
        }
        if (it.liComent && it.comentStatus) {
          it.liComent.classList.add('skt-li-coment');
          const art = it.liComent.querySelector('article');
          if (art && (art.querySelector('h1,h2,h3,h4,ul,ol,img,hr,table,pre') || art.children.length > 1 || it.comentStatus.length > 160)) {
            it.liComent.classList.add('skt-li-coment-bloco');
          }
          // o rótulo "Comentários:" sai; o texto fica entre aspas, em itálico
          [...it.liComent.childNodes].forEach((n) => { if (n.nodeType === 3) n.textContent = ''; });
        }
      }
      if (it.tipo === 'coluna') {
        ev.classList.add('skt-compacto', 'skt-marco');
        const m = /para a coluna "(.+?)"/i.exec(limpo(it.tit?.textContent));
        if (m) it.tit.innerHTML = it.tit.innerHTML.replace(/para a coluna "(.+?)"/i, (_, c) => `para <span class="skt-coluna">${esc(c)}</span>`);
      }
      if (['vinculo', 'arquivo', 'criado', 'edicao'].includes(it.tipo)) ev.classList.add('skt-compacto');
      if (it.tipo === 'comentario') ev.classList.add('skt-comentario');
      // o dia já está no separador: no registro fica só a hora (a data completa vai para o title)
      const dataEl = it.tit?.querySelector('.activity-date');
      if (dataEl && it.data) { dataEl.title = it.dataTxt; dataEl.textContent = hora(it.data); dataEl.classList.add('skt-hora'); }
      if (it.data && it.data.getTime() > ultimaVisita && ultimaVisita && it.autor !== eu) {
        ev.classList.add('skt-novo');
        it.tit?.insertAdjacentHTML('afterbegin', '<span class="skt-novo-tag">Novo</span>');
      }
      // detalhes de registros vindos das outras páginas: o Kanboard não ligou o clique neles
      if (ev.dataset.sktExterno) ligarDetalhes(ev);
    });

    // ── separadores por dia ──
    const dias = [];
    let diaAtual = null;
    itens.forEach((it) => {
      if (!it.data || (diaAtual && mesmoDia(diaAtual.data, it.data))) { if (diaAtual) diaAtual.itens.push(it); return; }
      const sep = el('div', 'skt-dia', `<span class="skt-dia-nome" role="heading" aria-level="3">${esc(nomeDia(it.data))}</span><button type="button" class="skt-dia-rotina" aria-expanded="false" hidden></button>`);
      it.ev.before(sep);
      diaAtual = { data: it.data, sep, itens: [it], aberto: false, btn: sep.querySelector('.skt-dia-rotina') };
      const d = diaAtual;
      d.btn.addEventListener('click', () => { d.aberto = !d.aberto; aplicar(); });
      dias.push(diaAtual);
    });

    // ── resultados de teste: o que o dev procura nesta aba ──
    // Aprovação e reprovação de requisito, cada uma num cartão: status, requisito, quem testou,
    // quando, quanto durou e o motivo no topo; o relatório do teste em largura total embaixo.
    const ehReprovado = (it) => /reprova/i.test(it.statusTxt) || /fail|reprov|refus|reject/i.test(it.badge?.className || '');
    const ehAprovado = (it) => /^aprovad/i.test(it.statusTxt) || /(^|\s)subtask-status-done(\s|$)/.test(it.badge?.className || '');
    // desenvolvimento finalizado com comentário: é onde o dev deixa as instruções de teste
    const ehFinalizado = (it) => (/(^|\s)subtask-status-dev-done(\s|$)/.test(it.badge?.className || '') || /^desenvolvimento finalizado/i.test(it.statusTxt))
      && !trivial(it.comentStatus);
    const tipoDe = (it) => (ehReprovado(it) ? 'reprovado' : ehAprovado(it) ? 'aprovado' : 'finalizado');
    const resultados = itens.filter((it) => it.tipo === 'status' && (ehAprovado(it) || ehReprovado(it) || ehFinalizado(it)));
    const ROTULO = { aprovado: 'Aprovado', reprovado: 'Reprovado', finalizado: 'Desenvolvimento finalizado' };
    const lista = el('div', 'skt-res');
    lista.setAttribute('role', 'feed');
    lista.setAttribute('aria-label', 'Resultados de teste');
    const vistosRf = new Set();
    const cartoes = resultados.map((it) => {
      const tipo = tipoDe(it);
      const reprov = tipo === 'reprovado';
      // o mais recente de cada requisito fica aberto: um para o teste, outro para as instruções do dev
      const chave = `${it.subtask || it.rf}|${tipo === 'finalizado' ? 'dev' : 'teste'}`;
      const ultimo = !vistosRf.has(chave);
      vistosRf.add(chave);
      const quando = it.data ? `${mesmoDia(it.data, new Date()) ? 'Hoje' : it.data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · ${hora(it.data)}` : '';
      // início e fim no mesmo minuto não dizem nada: fica só a duração (se houver)
      const trecho = it.inicio && it.data && hora(it.inicio) !== hora(it.data) ? `${hora(it.inicio)} → ${hora(it.data)}` : '';
      const dur = it.horas > 0 ? duracao(it.horas) : '';
      const novo = it.ev.classList.contains('skt-novo');
      const c = el('article', `skt-res-card skt-res-${tipo}${ultimo ? '' : ' skt-res-antigo'}`);
      c.innerHTML = `
        <div class="skt-res-cab">
        <div class="skt-res-topo">
          <span class="skt-res-status">${{ aprovado: ICO_V, reprovado: ICO_X, finalizado: ICO_DEV }[tipo]}${ROTULO[tipo]}</span>
          <strong class="skt-res-rf">${esc(it.rf || 'Requisito')}</strong>
          ${novo ? '<span class="skt-novo-tag">Novo</span>' : ''}
          ${ultimo ? '' : `<span class="skt-res-anterior">${tipo === 'finalizado' ? 'entrega anterior' : 'resultado anterior'}</span>`}
          <time class="skt-res-quando" title="${esc(it.dataTxt)}">${esc(quando)}</time>
        </div>
        <div class="skt-res-meta">
          <span>${esc(it.autor || '')}</span>
          ${trecho || dur ? `<span>${tipo === 'finalizado' ? 'Desenvolvimento' : 'Teste'} ${esc([trecho, dur].filter(Boolean).join(' · '))}</span>` : ''}
          ${reprov && it.motivo ? `<span class="skt-res-motivo">Motivo: <b>${esc(it.motivo)}</b></span>` : ''}
        </div>
        </div>`;
      const art = it.liComent?.querySelector('article');
      const corpo = el('div', 'skt-res-corpo markdown');
      if (art && limpo(art.textContent)) corpo.appendChild(art.cloneNode(true));
      else corpo.innerHTML = '<p class="skt-res-sem">Sem relatório no registro.</p>';
      c.appendChild(corpo);
      // resultados anteriores do mesmo requisito: recolhidos, abrem no topo do cartão
      if (!ultimo) {
        const cab = c.querySelector('.skt-res-cab');
        cab.setAttribute('role', 'button');
        cab.tabIndex = 0;
        cab.setAttribute('aria-expanded', 'false');
      }
      lista.appendChild(c);
      return { it, c, reprov, tipo, busca: normal(`${it.rf} ${it.autor} ${it.motivo} ${art?.textContent || ''}`) };
    });
    lista.addEventListener('click', (e) => {
      const cab = e.target.closest('.skt-res-antigo > .skt-res-cab');
      if (cab && !e.target.closest('a')) alternarAntigo(cab);
    });
    lista.addEventListener('keydown', (e) => {
      const cab = e.target.closest?.('.skt-res-antigo > .skt-res-cab');
      if (cab && e.target === cab && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); alternarAntigo(cab); }
    });
    function alternarAntigo(cab) {
      const card = cab.parentElement;
      const aberto = card.classList.toggle('skt-res-aberto');
      cab.setAttribute('aria-expanded', String(aberto));
      requestAnimationFrame(recolherLongos);
    }
    const vazioRes = el('div', 'skt-ativ-vazio');
    vazioRes.hidden = true;

    // ── barra ──
    const FILTROS = [
      ['principais', 'Principais', 'Tudo, menos o controle de horas'],
      ['comentarios', 'Comentários', ''],
      ['requisitos', 'Requisitos', 'Criação, edição e mudanças de status que não são do controle de horas'],
      ['solicitacao', 'Solicitação', 'Colunas, vínculos e anexos'],
      ['rotina', 'Controle de horas', 'Inícios e pausas, comentários de pausa e edições de requisito sem detalhe'],
      ['todos', 'Tudo', ''],
    ];
    const passaTipo = (it, f) => (f === 'todos' ? true : f === 'rotina' ? it.rotina : !it.rotina && (f === 'principais' || grupoDe(it.tipo) === f));
    const novos = itens.filter((it) => it.ev.classList.contains('skt-novo') && !it.rotina);
    const rfs = new Map();
    // só requisitos: as atividades de análise, revisão e documentação ("1. Análise de NEGÓCIO",
    // status "special") ficam de fora da lista
    const especiais = new Set(itens.filter((it) => /subtask-status-special-/.test(it.badge?.className || '') || /^\d+\.\s/.test(it.rf)).map((it) => it.subtask));
    itens.forEach((it) => { if (it.subtask && it.rf && !especiais.has(it.subtask) && !rfs.has(it.subtask)) rfs.set(it.subtask, it.rf); });
    const opcoesRf = [...rfs.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR', { numeric: true }));
    if (!FILTROS.some(([k]) => k === prefs.filtro)) prefs.filtro = 'principais';
    // a aba é para ver resultado de teste: sempre abre neles, mesmo sem nenhum ainda.
    // O histórico completo é um desvio discreto, de ida e volta, e não fica lembrado.
    let modo = 'resultados';
    let resultado = '';
    const nTipo = (t) => cartoes.filter((c) => c.tipo === t).length;

    barra.innerHTML = `
      <div class="skt-ativ-linha">
        <button type="button" class="skt-ativ-voltar skt-so-todas" data-modo="resultados"><span aria-hidden="true">←</span> Voltar</button>
        <div class="skt-ativ-filtros" role="group" aria-label="Filtros">
          <div class="skt-ativ-seg skt-so-resultados" role="group" aria-label="Resultado">
            <button type="button" data-res="" aria-pressed="true">Todos <span class="skt-n">${resultados.length}</span></button>
            <button type="button" data-res="reprovado" aria-pressed="false">Reprovados <span class="skt-n">${nTipo('reprovado')}</span></button>
            <button type="button" data-res="aprovado" aria-pressed="false">Aprovados <span class="skt-n">${nTipo('aprovado')}</span></button>
            <button type="button" data-res="finalizado" aria-pressed="false" title="Desenvolvimento finalizado, com as instruções de teste do dev">Dev. finalizado <span class="skt-n">${nTipo('finalizado')}</span></button>
          </div>
          ${opcoesRf.length ? `<select class="skt-ativ-sel skt-ativ-rf" aria-label="Requisito"><option value="">Todos os requisitos</option>${opcoesRf.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select>` : ''}
          <div class="skt-ativ-busca">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input type="search" placeholder="Buscar" aria-label="Buscar" autocomplete="off" spellcheck="false">
            <kbd title="Atalho para buscar">/</kbd>
          </div>
          <button type="button" class="skt-ativ-historico skt-so-resultados" data-modo="todas" title="Comentários, colunas, anexos e controle de horas">Histórico completo</button>
        </div>
      </div>
      <div class="skt-ativ-chips skt-so-todas" role="group" aria-label="Tipo de atividade">
        ${FILTROS.map(([k, n, dica]) => `<button type="button" data-f="${k}" aria-pressed="${k === prefs.filtro}"${k === 'rotina' ? ' class="skt-chip-rotina"' : ''}${dica ? ` title="${esc(dica)}"` : ''}>${n} <span class="skt-n"></span></button>`).join('')}
      </div>
      <div class="skt-ativ-contexto" aria-live="polite" hidden>
        <span class="skt-ativ-info"></span>
        <button type="button" class="skt-ativ-link" data-acao="novas" hidden></button>
        <button type="button" class="skt-ativ-link" data-acao="limpar" hidden>Limpar filtros</button>
      </div>`;

    esqueleto.remove();
    barra.after(lista);
    lista.after(vazioRes);
    const vazio = el('div', 'skt-ativ-vazio', '<p>Nenhuma atividade com esses filtros.</p><button type="button" class="skt-ativ-link" data-acao="limpar">Limpar filtros</button>');
    vazio.hidden = true;
    vazioRes.after(vazio);

    const selRf = barra.querySelector('.skt-ativ-rf');
    if (selRf) seletor(selRf);
    const busca = barra.querySelector('.skt-ativ-busca input');
    const contexto = barra.querySelector('.skt-ativ-contexto');
    const info = barra.querySelector('.skt-ativ-info');
    const btnNovas = barra.querySelector('[data-acao="novas"]');
    const btnLimpar = barra.querySelector('.skt-ativ-contexto [data-acao="limpar"]');
    const chips = [...barra.querySelectorAll('[data-f]')];

    function aplicar() {
      const q = normal(busca.value);
      const rf = selRf?.value || '';
      container.classList.toggle('skt-modo-resultados', modo === 'resultados');
      // sem nenhum resultado ainda, filtros (todos em zero) não ajudam: some tudo menos o histórico
      container.classList.toggle('skt-sem-resultados', !resultados.length);
      container.classList.toggle('skt-modo-todas', modo === 'todas');
      barra.querySelectorAll('[data-res]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.res === resultado)));
      const partes = [];
      let filtrando = !!(q || rf);

      if (modo === 'resultados') {
        filtrando = filtrando || !!resultado;
        let n = 0;
        cartoes.forEach((x) => {
          const ok = (!rf || x.it.subtask === rf) && (!q || x.busca.includes(q))
            && (!resultado || resultado === x.tipo);
          x.c.hidden = !ok;
          if (ok) n++;
        });
        vazioRes.hidden = n > 0;
        vazioRes.innerHTML = filtrando
          ? '<p>Nada com esses filtros.</p><button type="button" class="skt-ativ-link" data-acao="limpar">Limpar filtros</button>'
          : '<p>Nenhum requisito foi finalizado, aprovado ou reprovado ainda.</p><button type="button" class="skt-ativ-link" data-acao="todas">Ver o histórico completo</button>';
        vazio.hidden = true;
        if (filtrando) partes.push(`${n} ${n === 1 ? 'resultado' : 'resultados'}`);
        btnNovas.hidden = true;
        info.textContent = partes.join(' · ');
        btnLimpar.hidden = !filtrando;
        contexto.hidden = !partes.length && btnLimpar.hidden;
        destacar(q, cartoes.filter((x) => !x.c.hidden).map((x) => x.c));
        requestAnimationFrame(() => { recolherLongos(); medirBarra(); });
        return;
      }

      const f = prefs.filtro;
      const passaBase = (it) => !it.fundido && !it.agrupado && (!rf || it.subtask === rf) && (!q || it.busca.includes(q));
      // as contagens acompanham os outros filtros: dizem quanto há em cada visão agora
      chips.forEach((b) => { b.querySelector('.skt-n').textContent = itens.filter((it) => passaBase(it) && passaTipo(it, b.dataset.f)).length; });
      let visiveis = 0, total = 0;
      dias.forEach((d) => {
        // na visão Principais, a rotina do dia vira uma linha de resumo que abre ali mesmo
        const rotina = f === 'principais' ? d.itens.filter((it) => it.rotina && passaBase(it)) : [];
        d.itens.forEach((it) => {
          const ok = passaBase(it) && (passaTipo(it, f) || (d.aberto && it.rotina && rotina.includes(it)));
          it.ev.hidden = !ok;
          it.ev.classList.toggle('skt-rotina-aberta', ok && it.rotina && f === 'principais');
          it.ev.classList.toggle('skt-rotina-tudo', ok && it.rotina && f === 'todos');
          if (ok) visiveis++;
          if (passaBase(it) && passaTipo(it, f)) total++;
        });
        if (rotina.length) {
          const h = rotina.reduce((s, it) => s + (it.horas >= 0 && !it.emAndamento ? it.horas : 0), 0);
          d.btn.innerHTML = `<span class="skt-chev" aria-hidden="true"></span>Controle de horas: ${rotina.length} ${rotina.length === 1 ? 'registro' : 'registros'}${h ? ` · ${duracao(h)}` : ''}`;
          d.btn.setAttribute('aria-expanded', String(d.aberto));
        }
        d.btn.hidden = !rotina.length;
        d.sep.hidden = !d.itens.some((it) => !it.ev.hidden) && !rotina.length;
      });
      vazio.hidden = visiveis > 0 || dias.some((d) => !d.btn.hidden);
      vazioRes.hidden = true;
      if (filtrando) partes.push(`${total} ${total === 1 ? 'resultado' : 'resultados'}`);
      if (!completo) partes.push('histórico parcial (mais de 10 páginas)');
      info.textContent = partes.join(' · ');
      const novasVisiveis = novos.filter((it) => !it.ev.hidden);
      btnNovas.hidden = !novasVisiveis.length;
      btnNovas.textContent = `${novasVisiveis.length} ${novasVisiveis.length === 1 ? 'nova' : 'novas'} desde a sua última visita · ver`;
      btnLimpar.hidden = !filtrando;
      contexto.hidden = !partes.length && btnNovas.hidden && btnLimpar.hidden;
      destacar(q, itens.filter((it) => !it.ev.hidden).map((it) => it.ev));
      requestAnimationFrame(() => { recolherLongos(); medirBarra(); });
    }

    function limpar() {
      busca.value = '';
      resultado = '';
      if (selRf) { selRf.value = ''; selRf.dispatchEvent(new Event('change')); }
      aplicar();
      busca.focus();
    }

    barra.addEventListener('click', (e) => {
      const m = e.target.closest('[data-modo]');
      if (m) { modo = m.dataset.modo; aplicar(); scrollTo({ top: Math.min(scrollY, barra.getBoundingClientRect().top + scrollY - alturaTopo() - 12) }); return; }
      const r = e.target.closest('[data-res]');
      if (r) { resultado = r.dataset.res; aplicar(); return; }
      const b = e.target.closest('[data-f]');
      if (b) {
        prefs.filtro = b.dataset.f;
        chips.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        salvarPrefs();
        aplicar();
        return;
      }
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'limpar') limpar();
      if (a === 'novas') irParaNova();
    });
    const acoesVazio = (e) => {
      const a = e.target.closest('[data-acao]')?.dataset.acao;
      if (a === 'limpar') limpar();
      if (a === 'todas') { modo = 'todas'; aplicar(); }
    };
    vazio.addEventListener('click', acoesVazio);
    vazioRes.addEventListener('click', acoesVazio);
    selRf?.addEventListener('change', aplicar);
    let t = null;
    busca.addEventListener('input', () => { clearTimeout(t); t = setTimeout(aplicar, 150); });
    busca.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && busca.value) { e.stopPropagation(); busca.value = ''; aplicar(); }
      else if (e.key === 'Escape') busca.blur();
    });
    // "/" leva à busca, de qualquer lugar da página (menos de dentro de um campo)
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || !container.isConnected || document.querySelector('#modal-overlay')) return;
      if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      busca.focus();
      busca.select();
    });
    function salvarPrefs() { chrome.storage.local.set({ [PREF_KEY]: { filtro: prefs.filtro } }).catch(() => {}); }

    /** Vai até a primeira novidade (a mais antiga das novas, de onde a leitura parou). */
    function irParaNova() {
      const alvo = novos.filter((it) => !it.ev.hidden).pop();
      if (!alvo) return;
      const topo = alvo.ev.getBoundingClientRect().top + scrollY - alturaTopo() - barra.offsetHeight - 48;
      scrollTo({ top: topo, behavior: 'smooth' });
      alvo.ev.classList.remove('skt-piscar-ev');
      void alvo.ev.offsetWidth;
      alvo.ev.classList.add('skt-piscar-ev');
    }

    // separador do dia preso logo abaixo da barra, para saber de que dia é o que se está lendo
    function medirBarra() {
      container.style.setProperty('--skt-dia-topo', `${alturaTopo() + barra.offsetHeight}px`);
    }
    addEventListener('resize', medirBarra, { passive: true });

    // termo buscado marcado no texto (Custom Highlight API: não mexe no HTML dos registros)
    function destacar(q, raizes) {
      if (!globalThis.CSS?.highlights || typeof Highlight !== 'function') return;
      CSS.highlights.delete('skt-busca');
      if (!q || q.length < 2) return;
      const re = new RegExp(padraoSemAcento(busca.value.trim()), 'gi');
      const faixas = [];
      raizes.forEach((raiz) => {
        const andar = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
        for (let n = andar.nextNode(); n && faixas.length < 400; n = andar.nextNode()) {
          if (!n.nodeValue.trim() || n.parentElement?.closest('.skt-oculto-li, .d-none')) continue;
          re.lastIndex = 0;
          for (let m = re.exec(n.nodeValue); m; m = re.exec(n.nodeValue)) {
            if (!m[0]) { re.lastIndex++; continue; }
            const r = new Range();
            r.setStart(n, m.index);
            r.setEnd(n, m.index + m[0].length);
            faixas.push(r);
          }
        }
      });
      if (faixas.length) CSS.highlights.set('skt-busca', new Highlight(...faixas));
    }

    // ── comentários longos: recolhidos com "Mostrar tudo" ──
    function recolherLongos() {
      // relatórios de teste muito longos: começam recolhidos, com "Mostrar tudo"
      cartoes.forEach((x) => {
        if (x.c.hidden || x.medido || (x.c.classList.contains('skt-res-antigo') && !x.c.classList.contains('skt-res-aberto'))) return;
        const md = x.c.querySelector('.skt-res-corpo');
        x.medido = true;
        if (md.scrollHeight <= ALTURA_LONGA * 2 + 80) return;
        md.classList.add('skt-longo', 'skt-longo-res');
        const btn = el('button', 'skt-mostrar', 'Mostrar tudo');
        btn.type = 'button';
        btn.setAttribute('aria-expanded', 'false');
        btn.addEventListener('click', () => {
          const aberto = md.classList.toggle('skt-aberto');
          btn.textContent = aberto ? 'Mostrar menos' : 'Mostrar tudo';
          btn.setAttribute('aria-expanded', String(aberto));
          if (!aberto) x.c.scrollIntoView({ block: 'nearest' });
        });
        md.after(btn);
      });
      itens.forEach((it) => {
        if (it.tipo !== 'comentario' || it.ev.hidden || it.medido) return;
        const md = it.ev.querySelector('.activity-description .markdown');
        if (!md) return;
        it.medido = true;
        if (md.scrollHeight <= ALTURA_LONGA + 80) return;
        md.classList.add('skt-longo');
        const btn = el('button', 'skt-mostrar', 'Mostrar tudo');
        btn.type = 'button';
        btn.setAttribute('aria-expanded', 'false');
        btn.addEventListener('click', () => {
          const aberto = md.classList.toggle('skt-aberto');
          btn.textContent = aberto ? 'Mostrar menos' : 'Mostrar tudo';
          btn.setAttribute('aria-expanded', String(aberto));
          if (!aberto) it.ev.scrollIntoView({ block: 'nearest' });
        });
        md.after(btn);
      });
    }

    aplicar();

    // a visita conta depois de a página ficar aberta um pouco
    setTimeout(() => {
      const maisNova = itens.reduce((m, it) => Math.max(m, it.data?.getTime() || 0), 0);
      if (!id || !maisNova) return;
      vistas[id] = Math.max(vistas[id] || 0, maisNova);
      // guarda só os 300 cards mais recentes
      const ordem = Object.entries(vistas).sort((a, b) => b[1] - a[1]).slice(0, 300);
      chrome.storage.local.set({ [VISTAS_KEY]: Object.fromEntries(ordem) }).catch(() => {});
    }, 3000);
  }


  // ── Seletor próprio (no lugar do <select> nativo) ─────────────────────
  // O <select> continua no DOM, escondido, como fonte do valor: os filtros leem dele.
  // Botão com o valor escolhido; lista flutuante com busca quando há muitos itens;
  // teclado: ↑ ↓ Home End navegam, Enter escolhe, Esc fecha, letras filtram.
  function seletor(sel) {
    const btn = el('button', 'skt-sel-btn');
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', sel.getAttribute('aria-label') || '');
    const rotulo = () => sel.selectedOptions[0]?.textContent || '';
    const pintar = () => {
      btn.innerHTML = `<span class="skt-sel-txt">${esc(rotulo())}</span><span class="skt-sel-chev" aria-hidden="true"></span>`;
      btn.title = rotulo();
      btn.classList.toggle('skt-sel-ativo', sel.value !== '');
    };
    pintar();
    sel.classList.add('skt-oculto-li');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.after(btn);
    sel.addEventListener('change', pintar);

    let pop = null;
    function fechar(foco) {
      if (!pop) return;
      pop.remove();
      pop = null;
      btn.setAttribute('aria-expanded', 'false');
      removeEventListener('scroll', aoRolar, true);
      if (foco) btn.focus();
    }
    const aoRolar = (e) => { if (pop && !pop.contains(e.target)) fechar(false); };
    function escolher(valor) {
      if (sel.value !== valor) { sel.value = valor; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      fechar(true);
    }
    function abrir() {
      if (pop) return;
      const opcoes = [...sel.options];
      pop = el('div', 'skt-sel-pop');
      // cores da página (o tema do Kanboard pode ser claro ou escuro): a lista fica no <body>
      const base = sel.closest('.skt-ativ') || document.body;
      pop.style.setProperty('--skt-sel-bg', getComputedStyle(base).getPropertyValue('--skt-barra-bg').trim() || getComputedStyle(document.body).backgroundColor);
      pop.style.color = getComputedStyle(base).color;
      const comBusca = opcoes.length > 8;
      pop.innerHTML = `${comBusca ? '<input type="text" class="skt-sel-filtro" placeholder="Filtrar" aria-label="Filtrar a lista" autocomplete="off" spellcheck="false">' : ''}
        <div class="skt-sel-lista" role="listbox" aria-label="${esc(sel.getAttribute('aria-label') || '')}">${opcoes.map((o, i) => `
          <div class="skt-sel-op${o.value === '' ? ' skt-sel-op-todos' : ''}" role="option" id="skt-sel-op-${i}" data-v="${esc(o.value)}" aria-selected="${o.value === sel.value}">${esc(o.textContent)}</div>`).join('')}
        </div>`;
      document.body.appendChild(pop);
      const r = btn.getBoundingClientRect();
      const larg = Math.max(r.width, Math.min(420, innerWidth - 16));
      pop.style.minWidth = `${r.width}px`;
      pop.style.maxWidth = `${larg}px`;
      const espacoAbaixo = innerHeight - r.bottom - 12;
      const acima = espacoAbaixo < 220 && r.top > espacoAbaixo;
      pop.style.left = `${Math.round(Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`;
      if (acima) { pop.style.bottom = `${Math.round(innerHeight - r.top + 6)}px`; pop.style.maxHeight = `${Math.round(r.top - 16)}px`; }
      else { pop.style.top = `${Math.round(r.bottom + 6)}px`; pop.style.maxHeight = `${Math.round(espacoAbaixo)}px`; }
      btn.setAttribute('aria-expanded', 'true');
      addEventListener('scroll', aoRolar, true);

      const lista = pop.querySelector('[role="listbox"]');
      const filtro = pop.querySelector('.skt-sel-filtro');
      const visiveis = () => [...lista.querySelectorAll('[role="option"]:not([hidden])')];
      let ativo = Math.max(0, visiveis().findIndex((o) => o.dataset.v === sel.value));
      const marcar = (i) => {
        const vs = visiveis();
        if (!vs.length) return;
        ativo = (i + vs.length) % vs.length;
        vs.forEach((o, j) => o.classList.toggle('skt-sel-foco', j === ativo));
        lista.setAttribute('aria-activedescendant', vs[ativo].id);
        vs[ativo].scrollIntoView({ block: 'nearest' });
      };
      marcar(ativo);
      lista.tabIndex = -1;
      (filtro || lista).focus();
      filtro?.addEventListener('input', () => {
        const q = normal(filtro.value);
        lista.querySelectorAll('[role="option"]').forEach((o) => { o.hidden = !!q && o.dataset.v !== '' && !normal(o.textContent).includes(q); });
        marcar(0);
      });
      pop.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); marcar(ativo + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(ativo - 1); }
        else if (e.key === 'Home' && !filtro) { e.preventDefault(); marcar(0); }
        else if (e.key === 'End' && !filtro) { e.preventDefault(); marcar(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); const o = visiveis()[ativo]; if (o) escolher(o.dataset.v); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar(true); }
        else if (e.key === 'Tab') fechar(false);
      });
      lista.addEventListener('mousemove', (e) => { const o = e.target.closest('[role="option"]'); if (o) marcar(visiveis().indexOf(o)); });
      lista.addEventListener('click', (e) => { const o = e.target.closest('[role="option"]'); if (o) escolher(o.dataset.v); });
    }
    btn.addEventListener('click', () => (pop ? fechar(true) : abrir()));
    btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); abrir(); } });
    document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) fechar(false); });
    addEventListener('resize', () => fechar(false), { passive: true });
  }

  /** Altura das barras do Kanboard que ficam presas no topo (cabeçalho e barra da sprint). */
  function alturaTopo() {
    let h = 0;
    document.querySelectorAll('body > header, #main > .project-header, .page > header').forEach((n) => {
      const pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'sticky') h += n.getBoundingClientRect().height;
    });
    return Math.round(h);
  }
  /** Prende o elemento logo abaixo dessas barras, e não por cima delas. */
  /**
   * Prende o elemento rente às barras do Kanboard (sem vão por onde o conteúdo aparecia) e marca
   * quando está preso, para ganhar o acabamento de barra anexada (content/atividades.css).
   */
  function prenderAbaixoDoTopo(alvo) {
    let topo = 0;
    let pedido = 0;
    const marcar = () => {
      if (pedido) return;
      pedido = requestAnimationFrame(() => {
        pedido = 0;
        alvo.classList.toggle('skt-preso', scrollY > 0 && alvo.getBoundingClientRect().top <= topo + 0.5);
      });
    };
    const ajustar = () => { topo = alturaTopo(); alvo.style.top = `${topo}px`; marcar(); };
    ajustar();
    addEventListener('resize', ajustar, { passive: true });
    addEventListener('scroll', marcar, { passive: true });
    setTimeout(ajustar, 800); // o tema termina de montar o cabeçalho depois
  }

  /** Abre/fecha os detalhes de um registro trazido de outra página, como o Kanboard faz nos da primeira. */
  function ligarDetalhes(ev) {
    const btn = ev.querySelector('.subtask-details-btn-log');
    if (!btn) return;
    const idLog = btn.dataset.logEventId;
    const sub = btn.dataset.subtaskId;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const caixa = ev.querySelector(`#accordion-subtask-container-${idLog}`);
      if (!caixa) return;
      const copiar = (origem, destino) => {
        const o = document.getElementById(`${origem}-rf-${sub}`);
        const d = ev.querySelector(`#${destino}-log-${idLog}`);
        if (o && d && !d.innerHTML.trim()) d.innerHTML = o.innerHTML;
      };
      copiar('business-analysis', 'business-analysis');
      copiar('system-analysis', 'system-analysis');
      caixa.classList.toggle('d-none');
      btn.querySelector('i')?.classList.toggle('fa-caret-down', !caixa.classList.contains('d-none'));
      btn.querySelector('i')?.classList.toggle('fa-caret-right', caixa.classList.contains('d-none'));
    }, true);
  }


  function iniciar() {
    if (!ehPaginaAtividades()) return;
    const pronto = () => { const c = document.querySelector('#task-view .activity-event')?.parentElement; if (c) c.dataset.sktAtivPronto = '1'; };
    montar().catch((e) => console.warn('[SCI Kanboard Tools] atividades', e)).finally(pronto);
  }
  iniciar();
  // a navegação do Kanboard às vezes troca só o conteúdo
  new MutationObserver(() => {
    const c = document.querySelector('#task-view .activity-event')?.parentElement;
    // visual original escolhido com a aba aberta: só libera a lista, como o Kanboard desenha
    if (c && globalThis.__sktVisual?.atividades === false) { c.dataset.sktAtivPronto = '1'; return; }
    if (c && !c.dataset.sktAtiv) iniciar();
  }).observe(document.body, { childList: true, subtree: true });
})();
