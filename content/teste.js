/**
 * Teste do requisito (Resumo do card), para quem testa:
 * - o badge de status vira o gatilho das ações, no lugar da setinha: ao passar o mouse (ou clicar,
 *   ou Enter no teclado) abre um menu com Aprovar, Reprovar e Pausar no requisito em teste;
 *   Iniciar teste e voltar para desenvolvimento no finalizado;
 *   Iniciar desenvolvimento e Iniciar teste no requisito não iniciado; Retomar nos parados;
 *   Iniciar nas atividades de análise, revisão e documentação; em qualquer outro status, as
 *   opções do próprio menu, com o texto do Kanboard;
 * - os modais de Aprovar e Reprovar abrem ao lado da análise de negócios do requisito,
 *   para escrever o comentário consultando o que foi pedido;
 * - comentário no mesmo padrão do Novo requisito: editor ocupando a altura livre e atalhos
 *   de seção em markdown (passos, obtido × esperado, ambiente, evidências…);
 * - Reprovar: motivo em botões, sem nenhum marcado, e comentário obrigatórios; o comentário
 *   fica guardado como rascunho até ser enviado;
 * - Pausar: caixa compacta com os motivos do popup (Almoço, Reunião, Intervalo, Fim do expediente,
 *   Sem motivo); o comentário sai no mesmo formato ("pausa: almoço").
 * Os links, o Salvar e o envio continuam os do Kanboard: a extensão só aciona e organiza.
 */
(() => {
  if (window.__sktTeste) return;
  window.__sktTeste = true;

  const desligado = () => globalThis.__sktVisual?.teste === false;
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const param = (href, nome) => { try { return new URL(href, location.href).searchParams.get(nome) || ''; } catch (e) { return ''; } };

  const ICO = {
    aprovar: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    reprovar: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    testar: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>',
    desenvolver: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5"/></svg>',
    iniciar: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>',
    reiniciar: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
    finalizar: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
    pausar: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
    fechar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    rascunho: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  };

  // ── 1. Ações na linha do requisito, conforme o status ─────────────────

  /**
   * Itens do menu do status que viram botões, pelo código do Kanboard (status=) e, na falta,
   * pelo texto. A ação principal leva rótulo; as secundárias ficam só com ícone e dica.
   * A setinha do menu some quando todos os itens dela viraram botão.
   */
  const ACOES_POR_STATUS = [
    ['.subtask-status-test-inprogress', [
      { id: 'aprovar', rotulo: 'Aprovar', status: '10', re: /^aprovar/i, dica: 'Aprovar requisito' },
      { id: 'reprovar', rotulo: 'Reprovar', status: '6', re: /^reprovar/i, dica: 'Reprovar requisito' },
      { id: 'pausar', rotulo: '', status: '5', re: /^pausar/i, dica: 'Pausar teste' },
    ]],
    ['.subtask-status-dev-done', [
      { id: 'testar', rotulo: 'Iniciar teste', status: '4', re: /^iniciar teste/i, dica: 'Iniciar teste' },
      { id: 'desenvolver', rotulo: '', status: '1', re: /^iniciar desenvolvimento/i, dica: 'Voltar para desenvolvimento' },
    ]],
    // atividades de análise, revisão e documentação
    // não iniciado: atividade (Iniciar) ou requisito (desenvolvimento como ação principal, teste ao lado)
    ['.subtask-status-todo', [
      { id: 'iniciar', rotulo: 'Iniciar', status: '14', re: /^iniciar$/i, dica: 'Iniciar atividade' },
      { id: 'iniciar', icone: 'desenvolver', rotulo: 'Iniciar desenvolvimento', status: '1', re: /^iniciar desenvolvimento/i, dica: 'Iniciar desenvolvimento' },
      { id: 'testar', rotulo: '', status: '4', re: /^iniciar teste/i, dica: 'Iniciar teste' },
    ]],
    // parados: o "Iniciar" do Kanboard retoma de onde parou
    ['.subtask-status-test-stopped', [
      { id: 'testar', rotulo: 'Retomar teste', status: '4', re: /^iniciar teste/i, dica: 'Retomar teste' },
    ]],
    ['.subtask-status-dev-stopped', [
      { id: 'iniciar', icone: 'desenvolver', rotulo: 'Retomar desenvolvimento', status: '1', re: /^iniciar desenvolvimento/i, dica: 'Retomar desenvolvimento' },
    ]],
    ['.subtask-status-special-stopped', [
      { id: 'iniciar', rotulo: 'Retomar', status: '14', re: /^iniciar$/i, dica: 'Retomar atividade' },
    ]],
    ['.subtask-status-special-done', [
      { id: 'reiniciar', rotulo: '', status: '14', re: /^iniciar$/i, dica: 'Iniciar de novo' },
    ]],
    // qualquer outro status (em andamento…): os itens do próprio menu, com o texto do Kanboard
    ['[class*="subtask-status-"]', 'menu'],
  ];

  /** Botão para um item de menu sem mapeamento fixo: tipo pelo texto, rótulo do Kanboard. */
  function acaoDoTexto(a) {
    const t = limpo(a.textContent);
    if (/^pausar/i.test(t)) return { id: 'pausar', rotulo: '', dica: t };
    if (/^(finalizar|concluir)/i.test(t)) return { id: 'finalizar', rotulo: t, dica: t };
    if (/^aprovar/i.test(t)) return { id: 'aprovar', rotulo: t, dica: t };
    if (/^reprovar/i.test(t)) return { id: 'reprovar', rotulo: t, dica: t };
    if (/^(iniciar|retomar) teste/i.test(t)) return { id: 'testar', rotulo: t, dica: t };
    if (/^(iniciar|retomar) desenvolvimento/i.test(t)) return { id: 'iniciar', icone: 'desenvolver', rotulo: t, dica: t };
    if (/^(iniciar|retomar|continuar)/i.test(t)) return { id: 'iniciar', rotulo: t, dica: t };
    return { id: 'outro', rotulo: t, dica: t };
  }

  const linksDoMenu = (alvo) => [...alvo.querySelectorAll('.dropdown ul li a')];
  function linkDoMenu(links, acao) {
    return links.find((a) => param(a.getAttribute('href'), 'status') === acao.status && acao.re.test(limpo(a.textContent)))
      || links.find((a) => acao.re.test(limpo(a.textContent)));
  }

  // O badge de status vira o gatilho das ações: setinha discreta no próprio badge e, ao passar
  // o mouse (ou clicar, ou Enter/↓ no teclado), um menu flutuante com as ações. Nada ocupa a
  // linha, então nada quebra. Os itens acionam os links do menu do Kanboard, que fica escondido.

  /** Itens do menu na ordem certa: os mapeados do status primeiro, o resto na ordem do Kanboard. */
  function itensDoStatus(acoes, links) {
    const mapeados = acoes === 'menu' ? [] : acoes.map((a) => [a, linkDoMenu(links, a)]).filter(([, l]) => l);
    const usados = new Set(mapeados.map(([, l]) => l));
    // sem mapeamento: o que avança o trabalho primeiro, pausar por último
    const peso = { aprovar: 0, finalizar: 0, testar: 1, iniciar: 1, reprovar: 2, outro: 3, pausar: 4 };
    const resto = links.filter((l) => !usados.has(l)).map((l) => [acaoDoTexto(l), l])
      .sort(([a], [b]) => (peso[a.id] ?? 3) - (peso[b.id] ?? 3));
    return [...mapeados, ...resto];
  }

  function acoesNaLinha(tr) {
    if (tr.dataset.sktTeste) return;
    const [sel, acoes] = ACOES_POR_STATUS.find(([s]) => tr.querySelector(s)) || [];
    if (!sel) return;
    const status = tr.querySelector(sel);
    const alvo = status.closest('.subtask-table-td') || status.closest('td');
    if (!alvo) return;
    const links = linksDoMenu(alvo).filter((a) => limpo(a.textContent));
    const itens = itensDoStatus(acoes, links);
    if (!itens.length) return;
    tr.dataset.sktTeste = '1';
    const titulo = limpo(tr.querySelector('.subtask-title')?.textContent);
    status.classList.add('skt-st');
    status.tabIndex = 0;
    status.setAttribute('role', 'button');
    status.setAttribute('aria-haspopup', 'menu');
    status.setAttribute('aria-expanded', 'false');
    status.setAttribute('aria-label', `${limpo(status.textContent)}: ações de ${titulo || 'requisito'}`);
    status.title = '';
    gatilhos.set(status, { itens, titulo });
    // todas as opções estão no menu novo: a setinha do Kanboard sai (o menu dele continua no DOM)
    alvo.classList.add('skt-teste-sem-seta');
  }

  // ── menu flutuante (um só na página) ──
  const gatilhos = new WeakMap();
  let pop = null;
  let dono = null;
  let tAbrir = 0;
  let tFechar = 0;

  function fechar({ foco = false } = {}) {
    clearTimeout(tAbrir); clearTimeout(tFechar);
    if (!pop) return;
    pop.remove();
    pop = null;
    if (dono) { dono.setAttribute('aria-expanded', 'false'); dono.classList.remove('skt-st-aberto'); if (foco) dono.focus(); }
    dono = null;
  }

  function abrir(badge, { teclado = false } = {}) {
    clearTimeout(tAbrir); clearTimeout(tFechar);
    if (dono === badge && pop) return;
    fechar();
    const dados = gatilhos.get(badge);
    if (!dados) return;
    dono = badge;
    pop = el('div', `skt-st-menu ${escuro(document.body) ? 'skt-dark' : 'skt-light'}`);
    pop.setAttribute('role', 'menu');
    pop.setAttribute('aria-label', badge.getAttribute('aria-label'));
    pop.innerHTML = dados.itens.map(([a], i) => `
      <button type="button" role="menuitem" tabindex="-1" data-i="${i}" class="skt-st-item skt-st-${a.id}${i === 0 ? ' skt-st-pri' : ''}">
        <span class="skt-st-ico">${ICO[a.icone || a.id] || ''}</span><span>${esc(a.rotulo || a.dica)}</span>
      </button>`).join('');
    document.body.appendChild(pop);
    posicionar(badge);
    badge.setAttribute('aria-expanded', 'true');
    badge.classList.add('skt-st-aberto');
    pop.addEventListener('mouseenter', () => clearTimeout(tFechar));
    pop.addEventListener('mouseleave', () => agendarFechar());
    pop.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const [, link] = dados.itens[b.dataset.i];
      fechar();
      link.click();
    });
    pop.addEventListener('keydown', teclasMenu);
    if (teclado) pop.querySelector('[role="menuitem"]')?.focus();
  }

  /** Abaixo do badge, alinhado à esquerda dele; vira para cima ou para dentro quando não cabe. */
  function posicionar(badge) {
    const r = badge.getBoundingClientRect();
    const m = pop.getBoundingClientRect();
    const margem = 8;
    let top = r.bottom + 6;
    if (top + m.height > innerHeight - margem && r.top - 6 - m.height > margem) top = r.top - 6 - m.height;
    const left = Math.max(margem, Math.min(r.left, innerWidth - m.width - margem));
    pop.style.top = `${Math.round(top)}px`;
    pop.style.left = `${Math.round(left)}px`;
    pop.classList.toggle('skt-st-acima', top < r.top);
  }

  function agendarFechar() { clearTimeout(tAbrir); clearTimeout(tFechar); tFechar = setTimeout(() => fechar(), 220); }

  function teclasMenu(e) {
    const itens = [...pop.querySelectorAll('[role="menuitem"]')];
    const i = itens.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const passo = e.key === 'ArrowDown' ? 1 : -1;
      itens[(i + passo + itens.length) % itens.length].focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      itens[e.key === 'Home' ? 0 : itens.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      fechar({ foco: true });
    } else if (e.key === 'Tab') {
      fechar({ foco: true });
    }
  }

  // eventos delegados: valem para badges que o Kanboard redesenhar depois
  const badgeDe = (t) => { const b = t?.closest?.('.skt-st'); return b && gatilhos.has(b) ? b : null; };
  document.addEventListener('mouseover', (e) => {
    const b = badgeDe(e.target);
    if (!b) return;
    clearTimeout(tFechar);
    if (dono === b) return;
    clearTimeout(tAbrir);
    tAbrir = setTimeout(() => abrir(b), pop ? 0 : 140); // intenção: não abre de passagem
  });
  document.addEventListener('mouseout', (e) => {
    const b = badgeDe(e.target);
    if (!b || b.contains(e.relatedTarget) || pop?.contains(e.relatedTarget)) return;
    if (dono === b) agendarFechar(); else clearTimeout(tAbrir);
  });
  document.addEventListener('click', (e) => {
    const b = badgeDe(e.target);
    if (b) { e.preventDefault(); if (dono === b && pop) fechar(); else abrir(b, { teclado: e.detail === 0 }); return; }
    if (pop && !pop.contains(e.target)) fechar();
  });
  document.addEventListener('keydown', (e) => {
    const b = badgeDe(e.target);
    if (!b) return;
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); abrir(b, { teclado: true }); }
    else if (e.key === 'Escape') fechar();
  });
  addEventListener('scroll', () => { if (pop) fechar(); }, { passive: true, capture: true });
  addEventListener('resize', () => { if (pop) fechar(); }, { passive: true });

  // ── 2. Modal: análise ao lado, editor no padrão do Novo requisito ─────

  function escuro(node) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(node).backgroundColor || '');
    if (!m) return true;
    const [r, g, b] = m.slice(1).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
  }

  function analiseDe(sub) {
    const art = sub && document.querySelector(`#accordion-subtask-container-${CSS.escape(sub)} article`);
    if (!art || !limpo(art.textContent)) return null;
    const copia = art.cloneNode(true);
    copia.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    copia.querySelectorAll('script').forEach((n) => n.remove());
    return copia;
  }

  const tituloDe = (sub) => limpo(document.querySelector(`tr[data-subtask-id="${CSS.escape(sub)}"] .subtask-title`)?.textContent);

  // <div> e não <header>: o tema do Kanboard pinta todo <header> como a barra do topo
  function lado(box, sub, tipo) {
    if (box.querySelector(':scope > .skt-teste-lado')) return true;
    if (window.innerWidth < 1100) return false;
    const analise = analiseDe(sub);
    if (!analise) return false;
    const titulo = tituloDe(sub) || 'Requisito';
    const aside = el('aside', 'skt-teste-lado', `
      <div class="skt-teste-lado-topo">
        <span class="skt-teste-kicker">${tipo === 'aprovar' ? 'Aprovando' : 'Reprovando'} · análise do requisito</span>
        <strong>${esc(titulo)}</strong>
      </div>`);
    aside.setAttribute('aria-label', `Análise de ${titulo}`);
    const corpo = el('div', 'skt-teste-lado-corpo markdown');
    corpo.tabIndex = 0;
    corpo.appendChild(analise);
    aside.appendChild(corpo);
    box.prepend(aside);
    return true;
  }

  /**
   * Atalhos do comentário, no mesmo formato dos do Novo requisito: "## Seção" na ordem
   * de leitura; seção que já existe não se repete, o atalho leva até ela. "§" marca o cursor.
   */
  const SECOES = {
    reprovar: [
      ['Passos', 'Passos para reproduzir', '1. §'],
      ['Obtido × esperado', 'Obtido × esperado', '**Obtido:** §\n\n**Esperado:** '],
      ['Ambiente', 'Ambiente', '**URL:** §\n**Usuário/perfil:** \n**Dados usados:** '],
      ['Evidências', 'Evidências', '§'],
      ['Observações', 'Observações', '- §'],
    ],
    aprovar: [
      ['O que foi testado', 'O que foi testado', '- [x] §'],
      ['Ambiente', 'Ambiente', '**URL:** §\n**Usuário/perfil:** \n**Dados usados:** '],
      ['Evidências', 'Evidências', '§'],
      ['Observações', 'Observações', '- §'],
    ],
  };

  function acharSecao(texto, titulo) {
    const m = new RegExp(`^##\\s+${titulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'mi').exec(texto);
    return m ? m.index : -1;
  }
  function cursor(area, pos) {
    area.focus();
    area.setSelectionRange(pos, pos);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function secao(area, lista, [, titulo, corpo]) {
    const texto = area.value;
    const ini = acharSecao(texto, titulo);
    if (ini >= 0) {
      const prox = texto.slice(ini + 3).search(/^##\s/m);
      let fim = prox >= 0 ? ini + 3 + prox : texto.length;
      while (fim > ini && /\s/.test(texto[fim - 1])) fim--;
      cursor(area, fim);
      return;
    }
    const ordem = lista.findIndex(([, t]) => t === titulo);
    const seguintes = lista.slice(ordem + 1).map(([, t]) => acharSecao(texto, t)).filter((i) => i >= 0);
    const pos = seguintes.length ? Math.min(...seguintes) : texto.length;
    const antes = texto.slice(0, pos).replace(/\s+$/, '');
    const depois = texto.slice(pos).replace(/^\s+/, '');
    const bloco = `## ${titulo}\n${corpo}`;
    const marca = bloco.indexOf('§');
    const semMarca = bloco.replace('§', '');
    const prefixoTxt = antes ? `${antes}\n\n` : '';
    area.value = prefixoTxt + semMarca + (depois ? `\n\n${depois}` : '');
    cursor(area, prefixoTxt.length + (marca >= 0 ? marca : semMarca.length));
  }

  /** Reorganiza o formulário do Kanboard: tempo numa linha, editor ocupando a tela, rodapé fixo. */
  function organizar(form, box, tipo, sub, comLado) {
    const tema = escuro(box) ? 'skt-dark' : 'skt-light';
    box.classList.add('skt-teste-box', tema);
    box.classList.toggle('skt-teste-com-lado', comLado);
    form.classList.add('skt-teste-form', tema);

    // cabeçalho: o que está sendo feito e fechar
    const cabecalho = box.querySelector('#modal-content .page-header');
    cabecalho?.querySelector('h2')?.classList.add('skt-teste-oculto');
    const titulo = tituloDe(sub);
    const nome = { aprovar: 'Aprovar requisito', reprovar: 'Reprovar requisito' }[tipo]
      || limpo(cabecalho?.querySelector('h2')?.textContent) || 'Pausar';
    const topo = el('div', 'skt-t-topo', `
      <span class="skt-t-h skt-t-h-${tipo}">${ICO[tipo] || ''}<span>${esc(nome)}</span></span>
      ${!comLado && titulo ? `<span class="skt-t-sub">${esc(titulo)}</span>` : ''}
      <button type="button" class="skt-t-fechar" aria-label="Fechar" title="Fechar (Esc)">${ICO.fechar}</button>`);
    if (cabecalho) cabecalho.appendChild(topo); else form.prepend(topo);
    topo.querySelector('.skt-t-fechar').addEventListener('click', () => {
      form.dispatchEvent(new CustomEvent('skt-teste-fechar'));
      const x = document.querySelector('#modal-close-button, #modal-header a');
      if (x) x.click(); else form.querySelector('.skt-t-kb-acoes a')?.click();
    });

    // tempo gasto: rótulo, campo e "horas" numa linha discreta
    const tempo = form.querySelector('[name="time_spent_dev"]');
    const linhaTempo = el('div', 'skt-t-tempo');
    if (tempo) {
      const rot = form.querySelector('label[for="form-time_spent_dev"]') || (tempo.previousElementSibling?.tagName === 'LABEL' ? tempo.previousElementSibling : null);
      const resto = [];
      for (let n = tempo.nextSibling; n && !(n.nodeType === 1 && /^(LABEL|SELECT|DIV)$/.test(n.tagName)); n = n.nextSibling) resto.push(n);
      if (rot) linhaTempo.appendChild(rot);
      linhaTempo.appendChild(tempo);
      const sufixo = el('span', 'skt-t-sufixo', esc(limpo(resto.map((n) => n.textContent).join(' ')) || 'horas'));
      resto.forEach((n) => n.remove());
      linhaTempo.appendChild(sufixo);
    }

    // comentário: rótulo e atalhos de seção numa linha, editor ocupando o resto
    const comentario = form.querySelector('textarea[name="comment"]');
    const editor = comentario?.closest('.js-text-editor-rendered') || comentario?.parentElement;
    const rotCom = [...form.querySelectorAll('label')].find((l) => /coment/i.test(l.textContent));
    const blocoCom = el('div', 'skt-t-com');
    let atalhos = null;
    if (comentario && editor && tipo === 'pausar') {
      // pausa: o comentário sai do motivo escolhido; o editor do Kanboard fica escondido
      blocoCom.classList.add('skt-teste-oculto');
      blocoCom.append(...[rotCom, editor].filter(Boolean));
    } else if (comentario && editor) {
      const lista = SECOES[tipo];
      comentario.placeholder = tipo === 'reprovar' ? 'Descreva a reprovação' : 'Descreva a aprovação';
      atalhos = el('div', 'skt-t-secoes', lista.map(([n, t], i) => `<button type="button" data-sec="${i}" title="Insere a seção ${esc(t)}">${esc(n)}</button>`).join(''));
      if (rotCom) { rotCom.classList.add('skt-t-rotulo'); atalhos.prepend(rotCom); }
      const botoes = [...atalhos.querySelectorAll('[data-sec]')];
      const marcarUsadas = () => botoes.forEach((b) => {
        const t = lista[b.dataset.sec][1];
        const usada = acharSecao(comentario.value, t) >= 0;
        b.classList.toggle('skt-usada', usada);
        b.title = usada ? `Vai até a seção ${t}` : `Insere a seção ${t}`;
      });
      botoes.forEach((b) => b.addEventListener('click', () => { secao(comentario, lista, lista[b.dataset.sec]); marcarUsadas(); }));
      comentario.addEventListener('input', marcarUsadas);
      marcarUsadas();
      editor.classList.add('skt-t-editor');
      blocoCom.append(atalhos, editor);
    }

    const corpo = el('div', 'skt-t-corpo');
    corpo.append(linhaTempo);
    // motivo (reprovar) entra entre o tempo e o comentário, montado em reprovar()
    const ancoraMotivo = el('div', 'skt-t-motivo');
    if (tipo !== 'aprovar') corpo.append(ancoraMotivo);
    corpo.append(blocoCom);
    form.prepend(corpo);

    // rodapé: estado do rascunho à esquerda; Cancelar e a ação, que acionam os do Kanboard
    const acoesKb = form.querySelector('.js-submit-buttons-rendered, .js-submit-buttons');
    acoesKb?.classList.add('skt-t-kb-acoes');
    const rodape = el('div', 'skt-t-rodape');
    const estado = el('span', 'skt-t-estado');
    estado.setAttribute('aria-live', 'polite');
    const btnCancelar = el('button', 'skt-t-btn skt-t-btn-sec', 'Cancelar');
    let rotulo = { aprovar: 'Aprovar', reprovar: 'Reprovar', pausar: 'Pausar' }[tipo];
    let bloqueado = false;
    const btnAcao = el('button', `skt-t-btn skt-t-btn-${tipo}`, `<span class="skt-t-spin" aria-hidden="true"></span><span>${esc(rotulo)}</span>`);
    btnCancelar.type = btnAcao.type = 'button';
    const submitKb = () => acoesKb?.querySelector('button[type="submit"], button.btn');
    btnAcao.addEventListener('click', () => { const b = submitKb(); if (b) { if (!b.disabled) b.click(); } else form.requestSubmit?.(); });
    btnCancelar.addEventListener('click', () => {
      form.dispatchEvent(new CustomEvent('skt-teste-fechar'));
      const a = acoesKb?.querySelector('a');
      if (a) a.click(); else document.querySelector('#modal-close-button, #modal-header a')?.click();
    });
    const espelhar = () => {
      const b = submitKb();
      const enviando = !!b?.querySelector('.fa-spinner');
      btnAcao.disabled = !!b?.disabled || bloqueado;
      btnAcao.classList.toggle('skt-t-enviando', enviando);
      btnAcao.setAttribute('aria-busy', String(enviando));
      btnAcao.lastElementChild.textContent = enviando ? 'Salvando…' : rotulo;
    };
    if (acoesKb) new MutationObserver(espelhar).observe(acoesKb, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    espelhar();
    const dir = el('div', 'skt-t-rodape-dir');
    dir.append(btnCancelar, btnAcao);
    rodape.append(estado, dir);
    if (acoesKb) rodape.appendChild(acoesKb);
    form.appendChild(rodape);

    const acao = (texto, travado) => { rotulo = texto; bloqueado = travado; espelhar(); };
    return { comentario, editor, ancoraMotivo, estado, rotCom, acao };
  }

  // ── 4 e 5. Reprovar: motivo e comentário obrigatórios, rascunho ───────

  const RASC_KEY = 'testeRascunhos';
  const RASC_PRAZO_MS = 7 * 24 * 60 * 60 * 1000;
  async function lerRascunhos() {
    const d = (await chrome.storage.local.get(RASC_KEY))[RASC_KEY] || {};
    Object.keys(d).forEach((k) => { if (!(Date.now() - (d[k]?.em || 0) < RASC_PRAZO_MS)) delete d[k]; });
    return d;
  }
  async function gravarRascunho(sub, r) {
    if (!sub) return false;
    try {
      const d = await lerRascunhos();
      if (r) d[sub] = r; else delete d[sub];
      await chrome.storage.local.set({ [RASC_KEY]: d });
      return true;
    } catch (e) { return false; /* extensão recarregada: segue sem rascunho */ }
  }
  function guardadoHa(ms) {
    const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
    if (min < 1) return 'agora há pouco';
    if (min < 60) return `há ${min} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'ontem' : `há ${d} dias`;
  }

  function reprovar(form, sub, { comentario, editor, ancoraMotivo, estado, rotCom }) {
    const select = form.querySelector('select[name="fail_motive"]');
    if (!select || !comentario) return;

    // motivo: botões no lugar do select, nenhum marcado
    const vazio = el('option');
    vazio.value = '';
    vazio.disabled = true;
    vazio.hidden = true;
    select.prepend(vazio);
    select.value = '';
    select.classList.add('skt-teste-oculto');
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;
    const rotulo = form.querySelector('label[for="form-fail_motive"]') || (select.previousElementSibling?.tagName === 'LABEL' ? select.previousElementSibling : null);
    if (rotulo) { rotulo.id ||= 'skt-teste-motivo-rot'; rotulo.classList.add('skt-t-rotulo'); rotulo.insertAdjacentHTML('beforeend', ' <span class="skt-teste-obrig" aria-hidden="true">*</span>'); }
    const motivos = el('div', 'skt-teste-motivos');
    motivos.setAttribute('role', 'radiogroup');
    if (rotulo?.id) motivos.setAttribute('aria-labelledby', rotulo.id);
    const opcoes = [...select.options].filter((o) => o.value !== '');
    opcoes.forEach((o, i) => {
      const b = el('button', 'skt-teste-motivo', esc(limpo(o.textContent)));
      b.type = 'button';
      b.dataset.valor = o.value;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.tabIndex = i === 0 ? 0 : -1;
      motivos.appendChild(b);
    });
    const erroMotivo = el('p', 'skt-teste-erro');
    erroMotivo.hidden = true;
    ancoraMotivo.append(...[rotulo, motivos, erroMotivo, select].filter(Boolean));

    const botoes = () => [...motivos.querySelectorAll('.skt-teste-motivo')];
    function marcar(valor, { foco = false } = {}) {
      select.value = valor;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      botoes().forEach((b) => {
        const on = b.dataset.valor === valor;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
        if (on && foco) b.focus();
      });
      if (valor !== '') erroMotivo.hidden = true;
    }
    motivos.addEventListener('click', (e) => {
      const b = e.target.closest('.skt-teste-motivo');
      if (!b) return;
      marcar(b.dataset.valor);
      agendarRascunho();
      // escolheu o motivo: o próximo passo é escrever
      if (!comentario.value.trim()) comentario.focus();
    });
    motivos.addEventListener('keydown', (e) => {
      const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!passo) return;
      e.preventDefault();
      const lista = botoes();
      const i = Math.max(0, lista.indexOf(document.activeElement));
      marcar(lista[(i + passo + lista.length) % lista.length].dataset.valor, { foco: true });
      agendarRascunho();
    });

    // comentário obrigatório
    rotCom?.insertAdjacentHTML('beforeend', ' <span class="skt-teste-obrig" aria-hidden="true">*</span>');
    comentario.setAttribute('aria-required', 'true');
    const erroCom = el('p', 'skt-teste-erro');
    erroCom.hidden = true;
    editor.after(erroCom);
    comentario.addEventListener('input', () => { if (comentario.value.trim()) erroCom.hidden = true; });

    // validação: o Salvar do Kanboard dispara no clique (KB.trigger), sem "submit"
    function valido() {
      const semMotivo = select.value === '';
      const semComentario = !comentario.value.trim();
      erroMotivo.hidden = !semMotivo;
      erroMotivo.textContent = semMotivo ? 'Escolha o motivo da reprovação.' : '';
      erroCom.hidden = !semComentario;
      erroCom.textContent = semComentario ? 'Descreva o que falhou, para o desenvolvimento corrigir.' : '';
      if (semMotivo) (botoes()[0])?.focus();
      else if (semComentario) comentario.focus();
      return !semMotivo && !semComentario;
    }
    function aoEnviar(e) {
      if (!valido()) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      clearTimeout(rascTimer);
      gravarRascunho(sub, null); // enviado; se o Kanboard recusar, volta (ver abaixo)
    }
    form.addEventListener('click', (e) => {
      if (e.target.closest?.('.skt-t-kb-acoes button, button[type="submit"], input[type="submit"]')) aoEnviar(e);
    }, true);
    form.addEventListener('submit', aoEnviar, true);
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !valido()) { e.preventDefault(); e.stopImmediatePropagation(); }
    }, true);

    // rascunho: guarda enquanto escreve, oferece retomar ao abrir
    let rascTimer = null;
    let rascPendente = false;
    async function salvarRascunho() {
      clearTimeout(rascTimer);
      if (rascPendente) return;
      const texto = comentario.value;
      const tem = !!texto.trim() || select.value !== '';
      const ok = await gravarRascunho(sub, tem ? { em: Date.now(), texto, motivo: select.value } : null);
      if (ok && form.isConnected) {
        const agora = new Date();
        estado.textContent = tem ? `Rascunho guardado às ${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}` : '';
      }
    }
    function agendarRascunho() { clearTimeout(rascTimer); rascTimer = setTimeout(salvarRascunho, 400); }
    comentario.addEventListener('input', agendarRascunho);
    form.addEventListener('focusout', agendarRascunho);
    form.addEventListener('skt-teste-fechar', () => { if (rascTimer) salvarRascunho(); });

    // o Kanboard terminou de enviar e o formulário continua na tela: recusou, o rascunho volta
    const acoesKb = form.querySelector('.skt-t-kb-acoes');
    let enviandoAntes = false;
    if (acoesKb) new MutationObserver(() => {
      const enviando = !!acoesKb.querySelector('.fa-spinner');
      if (enviandoAntes && !enviando) setTimeout(() => { if (form.isConnected) salvarRascunho(); }, 80);
      enviandoAntes = enviando;
    }).observe(acoesKb, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });

    function oferecer(r) {
      rascPendente = true;
      const motivo = opcoes.find((o) => o.value === r.motivo);
      const resumo = limpo(r.texto).slice(0, 90) || (motivo ? limpo(motivo.textContent) : '');
      const aviso = el('div', 'skt-teste-rasc', `
        <span class="skt-teste-rasc-ico" aria-hidden="true">${ICO.rascunho}</span>
        <span class="skt-teste-rasc-txt"><strong>Rascunho guardado ${guardadoHa(r.em)}</strong><span>${esc(resumo)}</span></span>
        <button type="button" class="skt-teste-rasc-btn" data-r="usar">Retomar</button>
        <button type="button" class="skt-teste-rasc-btn" data-r="desc">Descartar</button>`);
      aviso.setAttribute('role', 'status');
      form.querySelector('.skt-t-corpo')?.prepend(aviso);
      aviso.addEventListener('click', (e) => {
        const acao = e.target.closest('[data-r]')?.dataset.r;
        if (!acao) return;
        aviso.remove();
        rascPendente = false;
        if (acao === 'usar') {
          if (r.motivo != null && r.motivo !== '' && opcoes.some((o) => o.value === r.motivo)) marcar(r.motivo);
          comentario.value = r.texto || '';
          comentario.dispatchEvent(new Event('input', { bubbles: true }));
          comentario.focus();
          comentario.setSelectionRange(comentario.value.length, comentario.value.length);
        } else {
          gravarRascunho(sub, null);
          estado.textContent = '';
          (botoes()[0])?.focus();
        }
      });
    }
    if (!comentario.value.trim()) {
      lerRascunhos().then((d) => { const r = d[sub]; if (r && form.isConnected && !comentario.value.trim()) oferecer(r); }).catch(() => {});
    } else {
      salvarRascunho(); // o Kanboard devolveu o formulário preenchido
    }

    setTimeout(() => { if (!rascPendente) (botoes()[0])?.focus(); }, 60);
  }

  // ── Pausar: motivo em botões, como no popup da extensão ─────────────

  /** Os mesmos motivos do popup; o comentário sai no mesmo formato ("pausa: almoço"). */
  const MOTIVOS_PAUSA = ['Almoço', 'Reunião', 'Intervalo', 'Fim do expediente'];

  function pausar(form, { comentario, ancoraMotivo, acao }) {
    if (!comentario) return;
    const rot = el('span', 'skt-t-rotulo skt-t-rotulo-solto', 'Motivo <span class="skt-teste-obrig" aria-hidden="true">*</span>');
    rot.id = 'skt-pausa-motivo-rot';
    const chips = el('div', 'skt-t-chips', `${MOTIVOS_PAUSA.map((m, i) => `<button type="button" role="radio" aria-checked="false" tabindex="${i === 0 ? 0 : -1}" data-motivo="${esc(m)}">${esc(m)}</button>`).join('')}<button type="button" role="radio" aria-checked="false" tabindex="-1" data-motivo="" class="skt-t-chip-quieto">Sem motivo</button>`);
    chips.setAttribute('role', 'radiogroup');
    chips.setAttribute('aria-labelledby', rot.id);
    const obs = el('input', 'skt-t-obs');
    obs.type = 'text';
    obs.placeholder = 'Observação (opcional)';
    obs.setAttribute('aria-label', 'Observação da pausa (opcional)');
    obs.maxLength = 200;
    const previa = el('p', 'skt-t-previa');
    previa.setAttribute('aria-live', 'polite');
    ancoraMotivo.append(rot, chips, obs, previa);

    let escolhido = null; // null: nada escolhido; '': sem motivo
    const botoes = () => [...chips.querySelectorAll('[data-motivo]')];
    const texto = () => {
      const base = escolhido ? `pausa: ${escolhido.toLowerCase()}` : 'pausa';
      const nota = limpo(obs.value);
      if (!nota) return base;
      return escolhido ? `${base} — ${nota}` : `pausa: ${nota}`;
    };
    function pintar() {
      botoes().forEach((b) => {
        const on = escolhido !== null && b.dataset.motivo === escolhido;
        b.setAttribute('aria-checked', String(on));
      });
      previa.textContent = escolhido === null ? '' : `Comentário no Kanboard: “${texto()}”`;
      acao(escolhido === null ? 'Escolha o motivo' : escolhido ? `Pausar · ${escolhido}` : 'Pausar sem motivo', escolhido === null);
    }
    function marcar(b, foco) {
      escolhido = b.dataset.motivo;
      botoes().forEach((x) => { x.tabIndex = x === b ? 0 : -1; });
      if (foco) b.focus();
      pintar();
    }
    chips.addEventListener('click', (e) => { const b = e.target.closest('[data-motivo]'); if (b) marcar(b, false); });
    chips.addEventListener('keydown', (e) => {
      const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!passo) return;
      e.preventDefault();
      const lista = botoes();
      const i = Math.max(0, lista.indexOf(document.activeElement));
      marcar(lista[(i + passo + lista.length) % lista.length], true);
    });
    obs.addEventListener('input', pintar);
    // Enter na observação não envia sem motivo
    obs.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (escolhido !== null) form.querySelector('.skt-t-btn-pausar')?.click(); } });

    // no envio, o comentário recebe o motivo; sem motivo escolhido, não envia
    function aoEnviar(e) {
      if (escolhido === null) { e.preventDefault(); e.stopImmediatePropagation(); botoes()[0]?.focus(); return; }
      comentario.value = texto();
    }
    form.addEventListener('click', (e) => {
      if (e.target.closest?.('.skt-t-kb-acoes button, button[type="submit"], input[type="submit"]')) aoEnviar(e);
    }, true);
    form.addEventListener('submit', aoEnviar, true);

    pintar();
    setTimeout(() => botoes()[0]?.focus(), 60);
  }

  // ── Montagem ───────────────────────────────────────────────────────────

  function modal() {
    const form = document.querySelector('#modal-content form');
    if (!form || form.dataset.sktTeste || !form.querySelector('[name="time_spent_dev"]')) return;
    const titulo = limpo(document.querySelector('#modal-content .page-header')?.textContent);
    const tipo = form.querySelector('select[name="fail_motive"]') ? 'reprovar'
      : /^aprovar/i.test(titulo) ? 'aprovar'
        : /^pausar/i.test(titulo) ? 'pausar' : '';
    if (!tipo) return;
    form.dataset.sktTeste = '1';
    document.documentElement.classList.add('skt-teste-aberto');
    const sub = param(form.getAttribute('action'), 'subtask_id');
    const box = form.closest('#modal-box');
    if (!box) return;
    try {
      // pausar é rápido: caixa compacta, sem a análise ao lado
      const comLado = tipo === 'pausar' ? false : lado(box, sub, tipo);
      if (tipo === 'pausar') box.classList.add('skt-teste-compacto');
      const partes = organizar(form, box, tipo, sub, comLado);
      if (tipo === 'reprovar') reprovar(form, sub, partes);
      else if (tipo === 'pausar') pausar(form, partes);
      else setTimeout(() => partes.comentario?.focus(), 60);
    } catch (e) { console.warn('[SCI Kanboard Tools] teste do requisito', e); }
  }


  function procurar() {
    // modal de Aprovar/Reprovar aberto: o botão flutuante da Nova solicitação sai da frente
    document.documentElement.classList.toggle('skt-teste-aberto', !!document.querySelector('#modal-content form[data-skt-teste]'));
    if (desligado()) return;
    document.querySelectorAll('#task-view tr[data-subtask-id]:not([data-skt-teste])').forEach((tr) => {
      try { acoesNaLinha(tr); } catch (e) { tr.dataset.sktTeste = 'erro'; console.warn('[SCI Kanboard Tools] teste do requisito', e); }
    });
    modal();
  }

  let agendado = false;
  new MutationObserver(() => {
    if (agendado) return;
    agendado = true;
    queueMicrotask(() => { agendado = false; procurar(); });
  }).observe(document.body, { childList: true, subtree: true });
  procurar();
})();
