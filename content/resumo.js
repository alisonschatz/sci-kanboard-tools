/**
 * Página "Resumo" do card, mais fácil de ler sem mudar o visual do Kanboard:
 * - índice fixo das seções, com a quantidade de cada uma (requisitos aprovados, comentários, links…),
 *   que leva direto à seção e abre ela; "Abrir tudo" e "Recolher tudo";
 * - no resumo, campos zerados ou repetidos (estimativa 0, criticidade 0, importado = criado, posição)
 *   ficam recolhidos em "Mostrar todos os campos", e as horas aparecem em h/min;
 * - seções vazias ficam apagadas com "nenhum", e Comentários abre sozinho quando há comentário;
 * - o aberto/fechado de cada seção fica guardado para os próximos cards;
 * - atividades especiais não iniciadas ficam esmaecidas, para o que está andando aparecer.
 * Nas outras abas do card (Transições, Estatísticas, Rastreamento de tempo): o mesmo cabeçalho, etapas
 * coloridas, tempos curtos com barra e os números-chave em blocos.
 */
(() => {
  if (window.__sktResumo) return;
  window.__sktResumo = true;

  const SECOES_KEY = 'resumoSecoes';
  const CAMPOS_KEY = 'resumoTodosCampos';
  // as preferências são lidas uma vez, já no início: o conteúdo fica pronto (e aparece) mais cedo
  const prefsP = (async () => { try { return await chrome.storage.local.get([SECOES_KEY, CAMPOS_KEY]); } catch (e) { return {}; } })();
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const normal = (t) => limpo(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function duracao(h) {
    const min = Math.round(h * 60);
    if (min < 60) return `${min} min`;
    const hh = Math.floor(min / 60), mm = min % 60;
    return mm ? `${hh} h ${mm} min` : `${hh} h`;
  }

  /** Cor de fundo de verdade atrás do elemento (o tema do Kanboard pode ser escuro). */
  function fundoDe(node) {
    for (let n = node; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor;
      if (c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c)) return c;
    }
    return getComputedStyle(document.documentElement).backgroundColor || '#fff';
  }

  const dataDe = (t) => { const m = /(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/.exec(t || ''); return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null; };

  // ── Resumo do card: menos campos, horas legíveis ───────────────────────

  async function campos(summary) {
    const cont = summary.querySelector('.task-summary-container');
    if (!cont) return;
    const lis = [...cont.querySelectorAll('.task-summary-column li')];
    const val = (li) => limpo(li.querySelector('span')?.textContent);
    const rot = (li) => normal(li.querySelector('strong')?.textContent).replace(/:$/, '');
    const criado = dataDe(val(lis.find((li) => rot(li) === 'criado') || {}));
    let ocultos = 0;
    lis.forEach((li) => {
      const r = rot(li), v = val(li);
      const horas = /^([\d.]+)\s*horas?$/.exec(v);
      // horas com vírgula e em h/min; o valor do Kanboard fica no "title"
      if (horas) {
        const span = li.querySelector('span');
        const h = parseFloat(horas[1]);
        span.title = v;
        span.textContent = h ? duracao(h) : '—';
      }
      const inutil = (horas && !parseFloat(horas[1]) && /estimado/.test(r))
        || (r === 'criticidade' && v === '0')
        || r === 'posicao'
        || (r === 'importado' && criado && Math.abs(dataDe(v) - criado) <= 60000);
      if (inutil) { li.classList.add('skt-campo-extra'); ocultos++; }
      if (/^tempo total/.test(r)) li.classList.add('skt-campo-total');
    });
    if (!ocultos) return;
    let todos = false;
    todos = !!(await prefsP)[CAMPOS_KEY];
    const btn = el('button', 'skt-campos-btn');
    btn.type = 'button';
    const pintar = () => {
      cont.classList.toggle('skt-campos-todos', todos);
      btn.textContent = todos ? 'Ocultar campos zerados' : `+${ocultos} campos zerados ou repetidos`;
      btn.title = todos ? '' : 'Criticidade 0, posição, estimativas 0 e data de importação igual à de criação';
      btn.setAttribute('aria-expanded', String(todos));
    };
    btn.addEventListener('click', () => { todos = !todos; pintar(); chrome.storage.local.set({ [CAMPOS_KEY]: todos }).catch(() => {}); });
    const tags = cont.querySelector('.task-tags');
    if (tags) { tags.classList.add('skt-tags-linha'); tags.appendChild(btn); } else cont.appendChild(btn);
    pintar();
  }

  // ── Seções: contagem, vazias, estado guardado e índice ─────────────────

  function contar(sec, titulo) {
    const t = normal(titulo);
    const conteudo = sec.querySelector(':scope > .accordion-content');
    const tabela = sec.querySelector('.subtasks-table');
    if (tabela) {
      const linhas = [...tabela.querySelectorAll('tbody > tr[data-subtask-id]')];
      if (t === 'requisitos') {
        const barra = document.getElementById('subtask-sidebar-progress');
        const total = Number(barra?.dataset.subtaskTotal) || linhas.length;
        const feitos = Number(barra?.dataset.subtaskDone) || 0;
        return { n: total, texto: total ? `${feitos}/${total} aprovados` : '', titulo: `${feitos} de ${total} requisitos aprovados` };
      }
      const iniciadas = linhas.filter((tr) => !tr.querySelector('.subtask-status-todo'));
      linhas.forEach((tr) => tr.classList.toggle('skt-nao-iniciada', !iniciadas.includes(tr)));
      return { n: linhas.length, texto: linhas.length ? `${iniciadas.length}/${linhas.length} iniciadas` : '', titulo: `${iniciadas.length} de ${linhas.length} atividades iniciadas` };
    }
    if (t === 'comentarios') return comentarios(sec);
    const linhas = conteudo ? [...conteudo.querySelectorAll('tr')].filter((tr) => tr.querySelector('td')).length : 0;
    const miniaturas = conteudo ? conteudo.querySelectorAll('.file-thumbnail').length : 0;
    if (linhas || miniaturas || conteudo?.querySelector('table')) { const n = linhas + miniaturas; return { n, texto: String(n) }; }
    if (conteudo?.querySelector('.markdown')) { const n = limpo(conteudo.textContent) ? 1 : 0; return { n, texto: '' }; }
    const n = conteudo ? conteudo.querySelectorAll(':scope > *:not(script)').length : 0;
    return { n, texto: String(n) };
  }

  /** "pausa" e "pausa: motivo" (gravados pelo controle de horas), vazio ou só ".". */
  const rotina = (t) => { const n = normal(t); return !n || /^[.\-–]+$/.test(n) || /^paus(a|e|ado)(\s*:.*)?$/.test(n); };

  function comentarios(sec) {
    const todos = [...sec.querySelectorAll('.comment')];
    const pausas = todos.filter((c) => rotina(c.querySelector('.comment-content')?.textContent));
    const n = todos.length - pausas.length;
    if (pausas.length) {
      pausas.forEach((c) => c.classList.add('skt-com-pausa'));
      const btn = el('button', 'skt-com-btn');
      btn.type = 'button';
      const pintar = () => {
        const aberto = sec.classList.contains('skt-com-tudo');
        btn.textContent = aberto ? 'Ocultar comentários de pausa' : `${pausas.length} ${pausas.length === 1 ? 'comentário de pausa oculto' : 'comentários de pausa ocultos'} · Mostrar`;
        btn.setAttribute('aria-expanded', String(aberto));
      };
      btn.addEventListener('click', () => { sec.classList.toggle('skt-com-tudo'); pintar(); });
      (sec.querySelector('.comment-sorting') || sec.querySelector('.comment'))?.after(btn);
      pintar();
    }
    return {
      n, texto: n ? String(n) : '',
      titulo: pausas.length ? `${n} ${n === 1 ? 'comentário' : 'comentários'} e ${pausas.length} de pausa (controle de horas)` : '',
      extra: pausas.length,
    };
  }

  async function secoes(summary) {
    const lista = [...document.querySelectorAll('#task-view .sidebar-content > details.accordion-section')];
    if (!lista.length) return;
    let guardado = {};
    guardado = { ...((await prefsP)[SECOES_KEY] || {}) };

    const itens = lista.map((sec, i) => {
      const sum = sec.querySelector(':scope > summary');
      const titulo = limpo(sum?.textContent);
      const chave = normal(titulo);
      const c = contar(sec, titulo);
      if (!sec.id) sec.id = `skt-sec-${i}`;
      if (c.titulo && !c.texto) sum.title = c.titulo;
      if (c.texto && c.n) sum.insertAdjacentHTML('beforeend', ` <span class="skt-cont"${c.titulo ? ` title="${esc(c.titulo)}"` : ''}>${esc(c.texto)}</span>`);
      const vazia = !c.n && !c.extra;
      if (vazia) { sec.classList.add('skt-sec-vazia'); sum.insertAdjacentHTML('beforeend', ' <span class="skt-cont skt-cont-vazio">nenhum</span>'); }
      else if (c.extra && !c.n) sum.insertAdjacentHTML('beforeend', ' <span class="skt-cont skt-cont-vazio">só pausas</span>');
      // vazia sempre fecha; senão vale o que a pessoa escolheu; sem escolha, comentários abrem quando há algum que não é pausa
      if (vazia) sec.open = false;
      else if (chave in guardado) sec.open = !!guardado[chave];
      else if (chave === 'comentarios') sec.open = c.n > 0;
      // só o clique da pessoa conta como escolha (o abrir/fechar automático não é guardado)
      sum.addEventListener('click', () => setTimeout(() => guardar(chave, sec.open), 0));
      sec.addEventListener('toggle', () => pintar());
      return { sec, titulo, chave, c, vazia };
    });

    function guardar(chave, aberto) {
      guardado[chave] = aberto;
      chrome.storage.local.set({ [SECOES_KEY]: guardado }).catch(() => {});
    }

    // índice fixo: leva à seção e abre ela (div, não nav: o tema do Kanboard estiliza nav)
    const indice = el('div', 'skt-indice');
    indice.setAttribute('role', 'navigation');
    indice.setAttribute('aria-label', 'Seções do card');
    indice.innerHTML = `<div class="skt-indice-itens">${itens.map((it, i) => `
      <a href="#${esc(it.sec.id)}" data-i="${i}" class="${it.vazia ? 'skt-indice-vazio' : ''}">${esc(curto(it.titulo))}${it.c.texto && !it.vazia ? ` <span class="skt-cont">${esc(it.c.texto)}</span>` : ''}</a>`).join('')}</div>
      <span class="skt-indice-acoes">
        <button type="button" data-todas="1" title="Abrir todas as seções">${ICO_ABRIR}<span>Abrir tudo</span></button>
        <button type="button" data-todas="0" title="Recolher todas as seções">${ICO_RECOLHER}<span>Recolher tudo</span></button>
      </span>`;
    summary.after(indice);
    indice.style.setProperty('--skt-indice-bg', fundoDe(indice.parentElement));
    const faixa = indice.querySelector('.skt-indice-itens');
    const links = [...faixa.querySelectorAll('a[data-i]')];

    indice.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-i]');
      if (a) {
        e.preventDefault();
        const { sec } = itens[a.dataset.i];
        sec.open = true;
        const topo = sec.getBoundingClientRect().top + scrollY - indice.offsetHeight - alturaTopo() - 12;
        scrollTo({ top: topo, behavior: 'smooth' });
        return;
      }
      const b = e.target.closest('[data-todas]');
      if (b) itens.forEach((it) => { if (!it.vazia) { it.sec.open = b.dataset.todas === '1'; guardar(it.chave, it.sec.open); } });
    });
    function pintar() {
      links.forEach((a) => a.classList.toggle('skt-indice-aberto', itens[a.dataset.i].sec.open));
      quadro();
    }

    // ── preso no topo, seção atual e bordas da lista ──
    // Tudo num único quadro por rolagem: lê as posições, depois escreve as classes.
    let topoFixo = alturaTopo();
    let atual = -1;
    let pedido = 0;
    function quadro() {
      if (pedido) return;
      pedido = requestAnimationFrame(() => {
        pedido = 0;
        const rIndice = indice.getBoundingClientRect();
        const preso = scrollY > 0 && rIndice.top <= topoFixo + 0.5;
        // seção atual: a última aberta ou fechada cujo topo já passou da linha do índice
        const linha = topoFixo + rIndice.height + 24;
        let novo = -1;
        itens.forEach((it, i) => { if (it.sec.getBoundingClientRect().top <= linha) novo = i; });
        if (!preso) novo = -1;
        const { scrollLeft, scrollWidth, clientWidth } = faixa;
        indice.classList.toggle('skt-preso', preso);
        faixa.classList.toggle('skt-fade-ini', scrollLeft > 2);
        faixa.classList.toggle('skt-fade-fim', scrollLeft + clientWidth < scrollWidth - 2);
        if (novo !== atual) {
          atual = novo;
          links.forEach((a, i) => { if (i === atual) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); });
          const a = links[atual];
          // a seção atual sempre visível na lista, sem mexer na rolagem da página
          if (a && (a.offsetLeft < faixa.scrollLeft || a.offsetLeft + a.offsetWidth > faixa.scrollLeft + clientWidth)) {
            faixa.scrollTo({ left: a.offsetLeft - 24, behavior: 'smooth' });
          }
        }
      });
    }
    const ajustarTopo = () => { topoFixo = alturaTopo(); indice.style.top = `${topoFixo}px`; quadro(); };
    ajustarTopo();
    setTimeout(ajustarTopo, 800); // o tema termina de montar o cabeçalho depois
    addEventListener('scroll', quadro, { passive: true });
    addEventListener('resize', ajustarTopo, { passive: true });
    faixa.addEventListener('scroll', quadro, { passive: true });
    pintar();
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

  const ICO_ABRIR = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 15 5 5 5-5M7 9l5-5 5 5"/></svg>';
  const ICO_RECOLHER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 20 5-5 5 5M7 4l5 5 5-5"/></svg>';

  /** Nome curto no índice: "Atividades de ANÁLISE, REVISÃO e DOCUMENTAÇÃO" vira "Atividades". */
  function curto(t) {
    if (/^atividades de/i.test(t)) return 'Atividades';
    if (/^observa[çc][õo]es internas/i.test(t)) return 'Observações internas';
    return t;
  }

  // ── Refinamento visual (mesma estrutura do Kanboard) ──────────────────

  const ICO_LINK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
  const ICO_OK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const ICO_GH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.6 22.4c.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.2 1.2a11 11 0 0 1 5.8 0c2.2-1.5 3.2-1.2 3.2-1.2.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.2c0 .3.2.7.8.6A11.5 11.5 0 0 0 12 .5Z"/></svg>';

  function refinar(summary) {
    document.querySelector('#task-view .sidebar-content')?.classList.add('skt-resumo');

    // título: "Solicitação #254180 | Título: X" vira "#254180  X" + copiar link
    const h2 = summary.querySelector('.task-summary-title h2');
    const m = /Solicita[çc][ãa]o\s+#(\d+)\s*\|\s*T[íi]tulo:\s*(.*)$/i.exec(limpo(h2?.textContent));
    if (h2 && m) {
      h2.classList.add('skt-titulo-card');
      h2.innerHTML = `<span class="skt-num-card">#${esc(m[1])}</span><span class="skt-titulo-txt">${esc(m[2])}</span>`;
      const btn = el('button', 'skt-copiar', `${ICO_LINK}<span>Copiar link</span>`);
      btn.type = 'button';
      btn.title = `${location.origin}/t/${m[1]}`;
      btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(`${location.origin}/t/${m[1]}`); } catch (e) { return; }
        btn.innerHTML = `${ICO_OK}<span>Link copiado</span>`;
        btn.classList.add('skt-copiado');
        setTimeout(() => { btn.innerHTML = `${ICO_LINK}<span>Copiar link</span>`; btn.classList.remove('skt-copiado'); }, 1600);
      });
      h2.appendChild(btn);
    }
    const h3 = summary.querySelector('.task-summary-title h3');
    if (h3) { h3.classList.add('skt-cliente'); h3.textContent = limpo(h3.textContent).replace(/^(Cliente\s+#\d+)\s*-\s*/i, '$1 · '); }

    // a coluna atual em etiqueta: é a informação que mais se procura no resumo
    summary.querySelectorAll('.task-summary-column li').forEach((li) => {
      const r = normal(li.querySelector('strong')?.textContent).replace(/:$/, '');
      if (r === 'coluna' || r === 'status') li.querySelector('span')?.classList.add('skt-pilula', r === 'coluna' ? 'skt-pilula-forte' : 'skt-pilula-x');
    });

    // comentários: "Atualizado em" igual ao "Criado em" não acrescenta nada
    document.querySelectorAll('#comments .comment').forEach((c) => {
      const [criado, atualizado] = c.querySelectorAll('.comment-date');
      if (criado && atualizado && limpo(criado.textContent).replace(/^\D+/, '') === limpo(atualizado.textContent).replace(/^\D+/, '')) atualizado.hidden = true;
      if (criado) criado.textContent = limpo(criado.textContent).replace(/^Criado em:\s*/i, '');
    });

    // links do GitHub: ícone e "repositório #PR"
    document.querySelectorAll('#task-view .sidebar-content a[href*="github.com/"][href*="/pull/"]').forEach((a) => {
      const g = /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/.exec(a.href);
      if (!g || a.dataset.sktGh) return;
      a.dataset.sktGh = '1';
      a.classList.add('skt-gh');
      a.insertAdjacentHTML('afterbegin', ICO_GH);
      a.insertAdjacentHTML('beforeend', ` <span class="skt-pr">${esc(g[1])} #${g[2]}</span>`);
    });

    // vínculos: "(EM TESTE)" vira etiqueta colorida pelo status, à direita do título, sem quebrar
    document.querySelectorAll('#task-view .task-links-table td').forEach((td) => {
      if (td.dataset.sktVinc) return;
      [...td.childNodes].forEach((n) => {
        const t = n.nodeType === 3 && /\(([^)]+)\)/.exec(n.textContent);
        if (!t) return;
        const pil = el('span', 'skt-pilula skt-vinc-st', esc(t[1]));
        pil.dataset.tom = tomVinculo(t[1]);
        n.textContent = n.textContent.replace(t[0], '');
        n.after(pil);
      });
      const pil = td.querySelector(':scope > .skt-vinc-st');
      const link = [...td.children].find((c) => c.tagName === 'A' && !c.closest('.dropdown'));
      if (!pil || !link) return;
      td.dataset.sktVinc = '1';
      // "#251919 (Projeto) Título": número apagado, título com até 2 linhas e dica com o texto todo
      const m = /^\s*(#\d+)\s*(.*)$/s.exec(link.textContent);
      link.title = limpo(link.textContent);
      if (m) link.innerHTML = `<span class="skt-vinc-num">${esc(m[1])}</span> ${esc(m[2])}`;
      link.classList.add('skt-vinc-tit');
      const linha = el('div', 'skt-vinc', '');
      td.prepend(linha);
      linha.append(...[...td.childNodes].filter((c) => c !== linha && !(c.nodeType === 3 && !c.textContent.trim())));
    });
  }


  function tomVinculo(t) {
    const x = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/cancel/.test(x)) return 'perigo';
    if (/liberad|producao|conclu|fechad|finaliz/.test(x)) return 'ok';
    if (/teste|homolog|valida/.test(x)) return 'teste';
    if (/desenv|andamento|fazendo/.test(x)) return 'dev';
    return '';
  }


  // ── Outras abas do card: Transições, Estatísticas e Rastreamento de tempo ──
  // Mesmo cabeçalho do Resumo; tabelas com etapa colorida, tempos curtos (11d 0h, 4h 41min) e barra
  // proporcional; números-chave em blocos. O valor original fica na dica de cada célula.

  /** Etapa do fluxo pelo nome da coluna (a mesma cor em todas as abas). */
  function etapa(nome) {
    const x = normal(nome);
    const espera = /^aguardando\b/.test(x);
    const k = /reprovad/.test(x) ? 'reprov' : /code review|revisao|analise/.test(x) ? 'review' : /teste/.test(x) ? 'teste'
      : /aprova/.test(x) ? 'aprov' : /finaliz|cancel/.test(x) ? 'fim' : /liberad|liberar|produc/.test(x) ? 'lib' : /desenvolv/.test(x) ? 'dev' : '';
    return { k, espera };
  }
  const capital = (t) => { const x = limpo(t).toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };
  function pilulaEtapa(nome) {
    const { k, espera } = etapa(nome);
    const p = el('span', `skt-etapa${espera ? ' skt-etapa-espera' : ''}`);
    if (k) p.dataset.etapa = k;
    p.textContent = capital(nome);
    return p;
  }
  /** "0 dias, 4 horas, 41 minutos, 14 segundos" → segundos. */
  function segundos(t) {
    const g = (re) => +((re.exec(t) || [])[1] || 0);
    const total = g(/(\d+)\s*dias?/) * 86400 + g(/(\d+)\s*horas?/) * 3600 + g(/(\d+)\s*minutos?/) * 60 + g(/(\d+)\s*segundos?/);
    return /\d/.test(t) ? total : null;
  }
  function curto(seg) {
    const d = Math.floor(seg / 86400), h = Math.floor(seg % 86400 / 3600), m = Math.floor(seg % 3600 / 60);
    if (d) return `${d}d ${h}h`;
    if (h) return m ? `${h}h ${m}min` : `${h}h`;
    if (m) return `${m}min`;
    return seg ? `${seg}s` : '—';
  }
  const horasCurto = (h) => curto(Math.round(Math.abs(h) * 3600));
  function tempoComBarra(td, seg, max) {
    td.title = limpo(td.textContent);
    td.classList.add('skt-tempo');
    td.innerHTML = `<span class="skt-tempo-val">${esc(curto(seg))}</span><span class="skt-tempo-barra" aria-hidden="true"><i style="width:${max ? Math.max(2, Math.round(seg / max * 100)) : 0}%"></i></span>`;
  }
  function blocos(itens) {
    const box = el('div', 'skt-numeros');
    for (const { rot, val, extra, tom, dica } of itens) {
      const b = el('div', `skt-numero${tom ? ` skt-numero-${tom}` : ''}`);
      if (dica) b.title = dica;
      b.innerHTML = `<span class="skt-numero-rot">${esc(rot)}</span><strong>${esc(val)}</strong>${extra ? `<span class="skt-numero-extra">${esc(extra)}</span>` : ''}`;
      box.append(b);
    }
    return box;
  }

  function transicoes(sc) {
    const tabela = sc.querySelector(':scope > table');
    if (!tabela) return;
    tabela.classList.add('skt-tabela');
    const linhas = [...tabela.querySelectorAll('tr')].filter((r) => r.querySelector('td'));
    const cab = tabela.querySelector('tr:has(> th)');
    if (cab) ['Quando', 'De', 'Para', 'Quem moveu', 'Tempo na coluna anterior'].forEach((t, i) => { if (cab.children[i]) cab.children[i].textContent = t; });
    const segs = linhas.map((r) => segundos(r.children[4]?.textContent || '') ?? 0);
    const max = Math.max(...segs, 0);
    linhas.forEach((r, i) => {
      const [data, de, para, , tempo] = r.children;
      const d = /(\d{2}\/\d{2})\/(\d{4})\s+(\d{2}:\d{2})/.exec(limpo(data?.textContent));
      if (d) { data.title = limpo(data.textContent); data.innerHTML = `<b>${d[1]}</b> <span class="skt-hora">${d[3]}</span>`; }
      [de, para].forEach((c) => { if (c) { const nome = limpo(c.textContent); c.textContent = ''; c.append(pilulaEtapa(nome)); } });
      para?.classList.add('skt-para');
      if (tempo) tempoComBarra(tempo, segs[i], max);
    });
  }

  function estatisticas(sc) {
    const aberto = /situa[çc][ãa]o:\s*aberto/i.test(limpo(sc.querySelector(':scope > #task-summary')?.textContent));
    const painel = sc.querySelector(':scope > .panel');
    const itens = [...(painel?.querySelectorAll('li') || [])].map((li) => {
      const rot = limpo(li.firstChild?.textContent).replace(/:$/, '');
      const seg = segundos(li.querySelector('strong')?.textContent || '');
      const fim = aberto ? 'agora' : 'conclusão';
      const extra = /condu/i.test(rot) ? `Criação → ${fim}` : /ciclo/i.test(rot) ? `Início → ${fim}` : '';
      return seg == null ? null : { rot, val: curto(seg), extra };
    }).filter(Boolean);
    if (painel && itens.length) {
      const box = blocos(itens);
      painel.replaceWith(box);
      // A legenda do Kanboard vira o texto curto dos blocos; em aberto, uma nota discreta.
      const legenda = sc.querySelector(':scope > .alert.alert-info');
      if (legenda && /condu|ciclo/i.test(legenda.textContent)) {
        legenda.remove();
        if (aberto) box.after(el('p', 'skt-nota', 'Em andamento: os tempos contam até agora e continuam crescendo até a conclusão.'));
      }
    }
    const tabela = sc.querySelector(':scope > table');
    if (tabela) {
      tabela.classList.add('skt-tabela');
      const linhas = [...tabela.querySelectorAll('tr')].filter((r) => r.querySelector('td'));
      const segs = linhas.map((r) => segundos(r.children[1]?.textContent || '') ?? 0);
      const max = Math.max(...segs, 0);
      linhas.forEach((r, i) => {
        const [col, tempo] = r.children;
        if (col) { const nome = limpo(col.textContent); col.textContent = ''; col.append(pilulaEtapa(nome)); }
        if (tempo) tempoComBarra(tempo, segs[i], max);
        if (!segs[i]) r.classList.add('skt-linha-zero');
      });
    }
    sc.querySelector(':scope > [class*="js-chart"]')?.classList.add('skt-grafico');
  }

  function tempo(sc) {
    const painel = sc.querySelector(':scope > .panel');
    if (painel) {
      const n = (re) => { const li = [...painel.querySelectorAll('li')].find((x) => re.test(x.textContent)); const v = parseFloat(limpo(li?.querySelector('strong')?.textContent).replace(',', '.')); return Number.isFinite(v) ? v : null; };
      const est = n(/estimado/i), gasto = n(/gasto/i), rest = n(/restante/i);
      const itens = [];
      itens.push({ rot: 'Estimado', val: est ? horasCurto(est) : 'Sem estimativa', tom: est ? '' : 'apagado' });
      if (gasto != null) itens.push({ rot: 'Gasto', val: horasCurto(gasto) });
      if (est && rest != null) {
        itens.push(rest < 0
          ? { rot: 'Acima do estimado', val: horasCurto(rest), tom: 'alerta', extra: `${Math.round(gasto / est * 100)}% do estimado` }
          : { rot: 'Restante', val: horasCurto(rest), extra: `${Math.round(gasto / est * 100)}% usado` });
      }
      painel.replaceWith(blocos(itens));
    }
    const tabela = sc.querySelector(':scope > table');
    if (!tabela) return;
    tabela.classList.add('skt-tabela');
    [...tabela.querySelectorAll('tr')].filter((r) => r.querySelector('td')).forEach((r) => {
      const [, req, ini, fim, t] = r.children;
      const link = req?.querySelector('a');
      if (link) { link.title = limpo(link.textContent); link.classList.add('skt-uma-linha'); }
      [ini, fim].forEach((c) => {
        const d = /(\d{2}\/\d{2})\/(\d{4})\s+(\d{2}:\d{2})/.exec(limpo(c?.textContent));
        if (d) { c.title = limpo(c.textContent); c.innerHTML = `<b>${d[1]}</b> <span class="skt-hora">${d[3]}</span>`; }
      });
      if (!t) return;
      const txt = [...t.childNodes].filter((x) => x.nodeType === 3).map((x) => x.textContent).join(' ');
      const m = /([\d.,]+)\s*horas?\s*-\s*(.+)$/i.exec(limpo(txt));
      if (!m) return;
      [...t.childNodes].filter((x) => x.nodeType === 3).forEach((x) => x.remove());
      t.title = limpo(txt);
      t.classList.add('skt-tempo-req');
      const tipo = el('span', 'skt-etapa', esc(capital(m[2])));
      const k = etapa(m[2]).k || (/analis/i.test(m[2]) ? 'review' : '');
      if (k) tipo.dataset.etapa = k;
      t.append(el('span', 'skt-tempo-val', esc(horasCurto(parseFloat(m[1].replace(',', '.'))))), tipo);
    });
  }

  /** Abas do card sem o acordeão do Resumo: só o cabeçalho e, nas três abas acima, o conteúdo. */
  async function montarAba() {
    const sc = document.querySelector('#task-view .sidebar-content');
    const summary = sc?.querySelector(':scope > #task-summary');
    if (!sc || !summary || summary.dataset.sktResumo || sc.querySelector(':scope > details.accordion-section')) return;
    summary.dataset.sktResumo = '1';
    const tit = normal(sc.querySelector(':scope > .page-header h2')?.textContent);
    const tipo = /transic/.test(tit) ? 'transicoes' : /estatist/.test(tit) ? 'estatisticas' : /rastreamento/.test(tit) ? 'tempo' : '';
    try {
      refinar(summary);
      await campos(summary);
      if (tipo) { sc.classList.add('skt-aba', `skt-aba-${tipo}`); ({ transicoes, estatisticas, tempo })[tipo](sc); }
    } catch (e) { console.warn('[SKT] aba do card', e); }
    finally { sc.dataset.sktAbaPronta = '1'; }
  }

  async function montar() {
    const summary = document.querySelector('#task-view #task-summary');
    // só no Resumo: a página com as seções em acordeão (as outras abas do card não têm)
    if (!summary || summary.dataset.sktResumo || !document.querySelector('#task-view .sidebar-content > details.accordion-section')) return;
    summary.dataset.sktResumo = '1';
    refinar(summary);
    await campos(summary);
    await secoes(summary);
  }

  const pronto = () => { const c = document.querySelector('#task-view .sidebar-content'); if (c) c.dataset.sktPronto = '1'; };
  montar().catch((e) => console.warn('[SCI Kanboard Tools] resumo', e)).finally(pronto);
  montarAba();
})();
