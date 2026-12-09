/**
 * Aba "Atividades Recentes" do card, mais fácil de ler sem mudar o visual do Kanboard:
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
    const comentStatus = limpo(liComent?.querySelector('article')?.textContent);
    const comentario = tipo === 'comentario' ? limpo(desc?.querySelector('.markdown')?.textContent) : '';

    return {
      ev, tit, desc, tipo, autor, subtask, rf, data: dataDe(dataTxt), dataTxt,
      badge, statusTxt: limpo(badge?.textContent), emAndamento: /inprogress/.test(badge?.className || ''),
      liTempo, horas, liDesig, desig: limpo(liDesig?.textContent).replace(/^Designado para\s*/i, ''),
      liComent, comentStatus, comentario,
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
      if (c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)) { barra.style.background = c; break; }
    }
    barra.innerHTML = '<span class="skt-ativ-carregando" aria-live="polite">Organizando as atividades…</span>';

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

    // ── barra de filtros ──
    const FILTROS = [
      ['principais', 'Principais', 'Tudo, menos o controle de horas'],
      ['comentarios', 'Comentários', ''],
      ['requisitos', 'Requisitos', 'Criação, edição e mudanças de status que não são do controle de horas'],
      ['solicitacao', 'Solicitação', 'Colunas, vínculos e anexos'],
      ['rotina', 'Controle de horas', 'Inícios e pausas, comentários de pausa e edições de requisito sem detalhe'],
      ['todos', 'Tudo', ''],
    ];
    const passaTipo = (it, f) => (f === 'todos' ? true : f === 'rotina' ? it.rotina : !it.rotina && (f === 'principais' || grupoDe(it.tipo) === f));
    const conta = (f) => itens.filter((it) => !it.fundido && !it.agrupado && passaTipo(it, f)).length;
    const novos = itens.filter((it) => it.ev.classList.contains('skt-novo') && !it.rotina).length;
    const rfs = new Map();
    itens.forEach((it) => { if (it.subtask && it.rf && !rfs.has(it.subtask)) rfs.set(it.subtask, it.rf); });
    const opcoesRf = [...rfs.entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR', { numeric: true }));
    if (!FILTROS.some(([k]) => k === prefs.filtro)) prefs.filtro = 'principais';

    barra.innerHTML = `
      <div class="skt-ativ-chips" role="group" aria-label="Tipo de atividade">
        ${FILTROS.map(([k, n, dica]) => `<button type="button" data-f="${k}" aria-pressed="${k === prefs.filtro}"${k === 'rotina' ? ' class="skt-chip-rotina"' : ''}${dica ? ` title="${esc(dica)}"` : ''}>${n} <span class="skt-n">${conta(k)}</span></button>`).join('')}
      </div>
      ${opcoesRf.length ? `<select class="skt-ativ-rf" aria-label="Requisito"><option value="">Todos os requisitos</option>${opcoesRf.map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select>` : ''}
      <label class="skt-ativ-busca"><span class="skt-oculto-li">Buscar nas atividades</span><input type="search" placeholder="Buscar nas atividades" autocomplete="off"></label>
      <span class="skt-ativ-info" aria-live="polite"></span>`;

    const vazio = el('p', 'skt-ativ-vazio', 'Nenhuma atividade com esses filtros.');
    vazio.hidden = true;
    barra.after(vazio);

    const selRf = barra.querySelector('.skt-ativ-rf');
    const busca = barra.querySelector('.skt-ativ-busca input');
    const info = barra.querySelector('.skt-ativ-info');

    function aplicar() {
      const q = normal(busca.value);
      const rf = selRf?.value || '';
      const f = prefs.filtro;
      const passaBase = (it) => !it.fundido && !it.agrupado && (!rf || it.subtask === rf) && (!q || it.busca.includes(q));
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
      const filtrando = q || rf;
      const partes = [];
      if (filtrando) partes.push(`${total} ${total === 1 ? 'resultado' : 'resultados'}`);
      if (novos && !filtrando) partes.push(`${novos} ${novos === 1 ? 'nova' : 'novas'} desde a última visita`);
      if (!completo) partes.push('histórico parcial');
      info.textContent = partes.join(' · ');
      requestAnimationFrame(recolherLongos);
    }

    barra.querySelector('.skt-ativ-chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      prefs.filtro = b.dataset.f;
      barra.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      salvarPrefs();
      aplicar();
    });
    selRf?.addEventListener('change', aplicar);
    let t = null;
    busca.addEventListener('input', () => { clearTimeout(t); t = setTimeout(aplicar, 150); });
    busca.addEventListener('keydown', (e) => { if (e.key === 'Escape' && busca.value) { e.stopPropagation(); busca.value = ''; aplicar(); } });
    function salvarPrefs() { chrome.storage.local.set({ [PREF_KEY]: { filtro: prefs.filtro } }).catch(() => {}); }

    // ── comentários longos: recolhidos com "Mostrar tudo" ──
    function recolherLongos() {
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
  function prenderAbaixoDoTopo(alvo) {
    const ajustar = () => { alvo.style.top = `${alturaTopo() + 6}px`; };
    ajustar();
    addEventListener('resize', ajustar, { passive: true });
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
    const pronto = () => { const c = document.querySelector('#task-view .activity-event')?.parentElement; if (c) c.dataset.sktPronto = '1'; };
    montar().catch((e) => console.warn('[SCI Kanboard Tools] atividades', e)).finally(pronto);
  }
  iniciar();
  // a navegação do Kanboard às vezes troca só o conteúdo
  new MutationObserver(() => {
    const c = document.querySelector('#task-view .activity-event')?.parentElement;
    if (c && !c.dataset.sktAtiv) iniciar();
  }).observe(document.body, { childList: true, subtree: true });
})();
