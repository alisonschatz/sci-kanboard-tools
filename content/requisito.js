/**
 * Modal "Adicionar um requisito" do Kanboard, mais limpo e direto:
 * - tipo RF (funcional) ou RNF (não funcional) com o próximo número da sequência do card no título;
 * - Análise de negócios no editor do próprio Kanboard (markdown e prints colados),
 *   com atalhos de seção e a assinatura do perfil acrescentada ao salvar;
 * - o que é pouco usado na criação (análise de sistema, tempo gasto) fica recolhido.
 * Os campos, o Salvar e o upload continuam os do Kanboard: a extensão só
 * reorganiza a tela e completa título e texto no envio.
 */
(() => {
  if (window.__sktRequisito) return;
  window.__sktRequisito = true;

  const PREF_KEY = 'requisitoGuiado';
  const FORM_SEL = '#modal-content form[action*="controller=SubtaskController"][action*="action=save"]';
  const PREFIXO_RE = /^\s*(RNF|RFN|RF)\s*\d*\s*[-–]\s*/i;
  /** Números já usados nesta página, por card e tipo: o "Criar outro requisito" reabre o modal antes da lista atualizar. */
  const usados = {};

  // o tipo não é lembrado: o modal sempre abre em RF
  let prefs = { assinatura: true };
  let perfil = { name: '', role: '', sector: '' };

  chrome.storage.local.get([PREF_KEY, 'userInfo']).then((d) => {
    prefs = { ...prefs, ...(d[PREF_KEY] || {}) };
    perfil = d.userInfo || perfil;
  }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.userInfo) perfil = ch.userInfo.newValue || perfil;
  });
  // ── Rascunho por card ──────────────────────────────────────────────────
  // Guardado enquanto se escreve; sai ao salvar. Some sozinho depois de 7 dias.
  const RASC_KEY = 'requisitoRascunhos';
  const RASC_PRAZO_MS = 7 * 24 * 60 * 60 * 1000;
  async function lerRascunhos() {
    const d = (await chrome.storage.local.get(RASC_KEY))[RASC_KEY] || {};
    Object.keys(d).forEach((k) => { if (!(Date.now() - (d[k]?.em || 0) < RASC_PRAZO_MS)) delete d[k]; });
    return d;
  }
  async function gravarRascunho(taskId, r) {
    if (!taskId) return;
    try {
      const d = await lerRascunhos();
      if (r) d[taskId] = r; else delete d[taskId];
      await chrome.storage.local.set({ [RASC_KEY]: d });
    } catch (e) { /* extensão recarregada: segue sem rascunho */ }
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

  const salvarPrefs = (p) => { prefs = { ...prefs, ...p }; chrome.storage.local.set({ [PREF_KEY]: prefs }).catch(() => {}); };


  function procurar() {
    const form = document.querySelector(FORM_SEL);
    // com o modal aberto, o botão flutuante da Nova solicitação sai da frente
    document.documentElement.classList.toggle('skt-req-aberto', !!form?.dataset.sktReq);
    if (!form || form.dataset.sktReq) return;
    if (globalThis.__sktVisual?.requisito === false) return; // visual original escolhido com a aba aberta
    const titulo = form.querySelector('input[name="title"]');
    const analise = form.querySelector('textarea[name="business_analysis"]');
    if (!titulo || !analise) return; // o editor do Kanboard ainda está montando
    form.dataset.sktReq = '1';
    document.documentElement.classList.add('skt-req-aberto');
    try { montar(form, titulo, analise); } catch (e) { console.warn('[SCI Kanboard Tools] requisito', e); }
  }

  // ── Numeração ──────────────────────────────────────────────────────────

  function idsDoForm(form) {
    const a = form.getAttribute('action') || '';
    return { taskId: /task_id=(\d+)/.exec(a)?.[1] || '', projectId: /project_id=(\d+)/.exec(a)?.[1] || '' };
  }

  /** Requisitos que o card já tem, por tipo: número → título (sem o prefixo). */
  function existentes(doc) {
    const r = { RF: new Map(), RNF: new Map() };
    doc.querySelectorAll('.subtasks-table .subtask-title').forEach((node) => {
      const texto = node.textContent.replace(/\s+/g, ' ').trim();
      // RFN era a sigla usada antes para não funcional: conta junto com RNF
      const m = /^(RNF|RFN|RF)\s*0*(\d+)/i.exec(texto);
      if (m) r[m[1].toUpperCase() === 'RF' ? 'RF' : 'RNF'].set(Number(m[2]), texto.replace(PREFIXO_RE, '').trim());
    });
    return r;
  }

  /** Lê os requisitos na página do card (a lista na tela pode estar desatualizada ou ser de outro card). */
  async function numeros({ taskId, projectId }) {
    let doc = document;
    try {
      const r = await fetch(`/?controller=TaskViewController&action=show&task_id=${taskId}&project_id=${projectId}`, { credentials: 'include' });
      if (r.ok) doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    } catch (e) { /* sem rede: usa o que está na tela */ }
    const ex = existentes(doc);
    const u = usados[taskId] || {};
    const info = (t) => {
      const mapa = new Map([...(u[t] || []), ...ex[t]]);
      return { existentes: mapa, prox: Math.max(0, ...mapa.keys()) + 1 };
    };
    return { RF: info('RF'), RNF: info('RNF') };
  }

  const prefixo = (tipo, n) => (n ? `${tipo}${String(n).padStart(2, '0')}` : tipo);

  // ── Montagem ───────────────────────────────────────────────────────────

  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function escuro(node) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(node).backgroundColor || '');
    if (!m) return true;
    const [r, g, b] = m.slice(1).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
  }

  const ICO_USER = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';
  const ICO_X = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const ICO_CHEV = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  const ICO_RASC = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v4l2.5 2.5"/><path d="M3.05 11a9 9 0 1 1 .5 4"/><path d="M3 4v5h5"/></svg>';
  const ICO_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  function assinaturaTexto() {
    return globalThis.SCIUtils ? SCIUtils.parseTemplate('Atenciosamente,\n{{assinatura}}', perfil) : '';
  }

  /**
   * Seções que os atalhos inserem, na ordem de leitura de um requisito:
   * contexto, onde e com que acesso, o problema, o que fazer, as regras,
   * como validar e o que comprova. "§" marca onde o cursor fica.
   * Seção que já existe no texto não se repete: o atalho leva até ela.
   */
  const SECOES = [
    ['Contexto', 'Contexto', '§'],
    ['Onde', 'Onde', '**URL:** §\n**Caminho:** '],
    ['Acessos', 'Acessos para teste', '| Perfil | Usuário |\n|---|---|\n| § |  |'],
    ['Atual × esperado', 'Comportamento', '**Atual:** §\n\n**Esperado:** '],
    ['O que fazer', 'O que fazer', '- §'],
    ['Regras de negócio', 'Regras de negócio', '- §'],
    ['Passo a passo', 'Passo a passo', '1. §'],
    ['Critérios de aceite', 'Critérios de aceite', '- [ ] §'],
    ['Evidências', 'Evidências', '§'],
    ['Observações', 'Observações', '- §']
  ];

  function montar(form, titulo, analise) {
    injetarCss();
    const ids = idsDoForm(form);
    const box = document.getElementById('modal-box');
    const tema = escuro(box || document.body) ? 'skt-dark' : 'skt-light';
    box?.classList.add('skt-req-box', tema);
    form.classList.add('skt-req', tema);

    let tipo = 'RF';
    let nums = null;
    /** Número escolhido à mão, por tipo; sem escolha vale o próximo da sequência. */
    const escolha = { RF: null, RNF: null };
    const numeroAtual = () => escolha[tipo] ?? nums?.[tipo]?.prox;
    let rascTimer = null;
    /** Rascunho guardado esperando decisão (retomar ou descartar): até lá, nada o sobrescreve. */
    let rascPendente = false;
    let comAssinatura = prefs.assinatura !== false;

    // ── cabeçalho: nome da tela, tipo e fechar ──
    const cabecalho = document.querySelector('#modal-content .page-header');
    cabecalho?.querySelector('h2')?.classList.add('skt-oculto');
    const topo = el('div', 'skt-topo', `
      <span class="skt-h">Novo requisito</span>
      <div class="skt-seg" role="group" aria-label="Tipo de requisito">
        <button type="button" data-tipo="RF">RF · Funcional</button>
        <button type="button" data-tipo="RNF">RNF · Não funcional</button>
      </div>
      <button type="button" class="skt-fechar" aria-label="Fechar" title="Fechar (Esc)">${ICO_X}</button>`);
    if (cabecalho) cabecalho.appendChild(topo); else form.insertBefore(topo, form.firstChild);
    // o X do Kanboard fica escondido; o nosso aciona ele (mesmo fechamento, com o aviso de alterações)
    topo.querySelector('.skt-fechar').addEventListener('click', () => {
      if (rascTimer) salvarRascunho();
      const x = document.querySelector('#modal-header a, #modal-close-button');
      if (x) x.click(); else form.querySelector('.skt-kb-acoes a')?.click();
    });

    // ── título: "RF06 – título", com o número trocável ali mesmo ──
    const labelTitulo = form.querySelector('label[for="form-title"]');
    labelTitulo?.classList.add('skt-oculto');
    const linhaTitulo = titulo.parentElement;
    linhaTitulo.classList.add('skt-titulo');
    // fora o campo, o que vier junto (asterisco de obrigatório, ajuda) sai de cena
    [...linhaTitulo.childNodes].forEach((n) => {
      if (n === titulo) return;
      if (n.nodeType === 3) n.remove();
      else if (n.nodeType === 1 && n !== labelTitulo) n.classList.add('skt-oculto');
    });
    const btnNum = el('button', 'skt-num');
    btnNum.type = 'button';
    btnNum.setAttribute('aria-haspopup', 'listbox');
    btnNum.setAttribute('aria-expanded', 'false');
    linhaTitulo.insertBefore(btnNum, titulo);
    linhaTitulo.insertBefore(el('span', 'skt-traco', '–'), titulo);
    titulo.value = titulo.value.replace(PREFIXO_RE, '');
    titulo.placeholder = 'Título do requisito';
    titulo.removeAttribute('autofocus');
    const seq = el('p', 'skt-seq', 'Conferindo a sequência do card…');
    seq.setAttribute('aria-live', 'polite');
    seq.id = 'skt-seq';
    titulo.setAttribute('aria-describedby', 'skt-seq');
    linhaTitulo.after(seq);

    const seg = topo.querySelectorAll('[data-tipo]');
    function pintarTipo() {
      seg.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tipo === tipo)));
      const info = nums?.[tipo];
      if (info && escolha[tipo] === info.prox) escolha[tipo] = null; // o escolhido é o próprio próximo: volta ao automático
      const n = numeroAtual();
      btnNum.innerHTML = `<span>${prefixo(tipo, info ? n : 0)}</span>${ICO_CHEV}`;
      btnNum.disabled = !info;
      btnNum.title = info ? 'Trocar o número' : '';
      btnNum.setAttribute('aria-label', info ? `Número: ${prefixo(tipo, n)}. Trocar o número` : 'Conferindo o número');
      seq.classList.remove('skt-alerta');
      if (!info) { seq.textContent = 'Conferindo a sequência do card…'; return; }
      const ultimo = info.prox > 1 ? prefixo(tipo, info.prox - 1) : '';
      if (escolha[tipo] == null) seq.textContent = ultimo ? `Próximo da sequência · último no card: ${ultimo}` : `Primeiro ${tipo} do card`;
      else if (info.existentes.has(n)) {
        const t = info.existentes.get(n);
        seq.textContent = `${prefixo(tipo, n)} já existe no card${t ? `: ${t}` : ''}`;
        seq.classList.add('skt-alerta');
      }
      else seq.textContent = `Fora da sequência · o próximo seria ${prefixo(tipo, info.prox)}`;
    }
    seg.forEach((b) => b.addEventListener('click', () => {
      tipo = b.dataset.tipo; fecharPop(); pintarTipo(); titulo.focus();
    }));

    // ── escolha do número: grade com a sequência do card à vista ──
    let pop = null;
    function fecharPop(devolverFoco) {
      if (!pop) return;
      pop.remove();
      pop = null;
      btnNum.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', foraDoPop, true);
      if (devolverFoco) btnNum.focus();
    }
    function foraDoPop(e) { if (pop && !pop.contains(e.target) && !btnNum.contains(e.target)) fecharPop(); }
    function abrirPop() {
      const info = nums?.[tipo];
      if (!info) return;
      const n = numeroAtual();
      const ate = Math.ceil(Math.max(info.prox + 4, n) / 5) * 5;
      const itens = [];
      for (let i = 1; i <= ate; i++) {
        const cls = [info.existentes.has(i) && 'skt-usado', i === info.prox && 'skt-prox'].filter(Boolean).join(' ');
        itens.push(`<button type="button" role="option" class="${cls}" data-n="${i}" aria-selected="${i === n}" aria-label="${esc(descreverNum(info, i))}">${prefixo(tipo, i)}</button>`);
      }
      pop = el('div', `skt-pop ${tema}`, `
        <div class="skt-pop-grade" role="listbox" aria-label="Número do ${tipo}">${itens.join('')}</div>
        <div class="skt-pop-info"></div>
        <div class="skt-pop-leg"><span><i class="skt-dot skt-dot-uso"></i>Já no card</span><span><i class="skt-dot skt-dot-prox"></i>Próximo da sequência</span></div>`);
      (box || document.body).appendChild(pop);
      const r = btnNum.getBoundingClientRect();
      pop.style.left = `${r.left}px`;
      pop.style.top = `${r.bottom + 6}px`;
      btnNum.setAttribute('aria-expanded', 'true');
      const botoes = [...pop.querySelectorAll('[data-n]')];
      // o que é cada número aparece embaixo, ao passar o mouse ou navegar pelo teclado
      const infoPop = pop.querySelector('.skt-pop-info');
      const mostrar = (b) => {
        const i = Number(b?.dataset.n || n);
        infoPop.innerHTML = `<strong>${prefixo(tipo, i)}</strong><span>${esc(info.existentes.has(i) ? info.existentes.get(i) || 'Já no card' : i === info.prox ? 'Próximo da sequência' : 'Livre')}</span>`;
        infoPop.classList.toggle('skt-pop-info-uso', info.existentes.has(i));
      };
      pop.addEventListener('mouseover', (e) => { const b = e.target.closest('[data-n]'); if (b) mostrar(b); });
      pop.addEventListener('focusin', (e) => { const b = e.target.closest('[data-n]'); if (b) mostrar(b); });
      pop.querySelector('.skt-pop-grade').addEventListener('mouseleave', () => mostrar(pop.contains(document.activeElement) ? document.activeElement : null));
      mostrar(null);
      pop.addEventListener('click', (e) => {
        const b = e.target.closest('[data-n]');
        if (!b) return;
        const v = Number(b.dataset.n);
        escolha[tipo] = v === info.prox ? null : v;
        fecharPop();
        pintarTipo();
        titulo.focus();
      });
      pop.addEventListener('keydown', (e) => {
        const i = botoes.indexOf(document.activeElement);
        const passo = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 5, ArrowUp: -5 }[e.key];
        if (passo && i >= 0) { e.preventDefault(); botoes[Math.min(botoes.length - 1, Math.max(0, i + passo))].focus(); }
        else if (e.key === 'Home') { e.preventDefault(); botoes[0].focus(); }
        else if (e.key === 'End') { e.preventDefault(); botoes[botoes.length - 1].focus(); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecharPop(true); }
        else if (e.key === 'Tab') fecharPop();
      });
      document.addEventListener('mousedown', foraDoPop, true);
      (botoes.find((b) => b.getAttribute('aria-selected') === 'true') || botoes[0]).focus();
    }
    function descreverNum(info, i) {
      if (info.existentes.has(i)) return `${prefixo(tipo, i)}, já no card${info.existentes.get(i) ? `: ${info.existentes.get(i)}` : ''}`;
      return `${prefixo(tipo, i)}${i === info.prox ? ', próximo da sequência' : ', livre'}`;
    }
    btnNum.addEventListener('click', () => (pop ? fecharPop(true) : abrirPop()));
    btnNum.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && !pop) { e.preventDefault(); abrirPop(); } });
    pintarTipo();
    numeros(ids).then((n) => { nums = n; pintarTipo(); });

    // ── análise de negócios: o foco da tela ──
    const editorNegocio = analise.closest('.js-text-editor-rendered') || analise.parentElement;
    editorNegocio.classList.add('skt-editor');
    analise.placeholder = 'Descreva o requisito';
    const labelAnalise = form.querySelector('label[for="form-business_analysis"]');
    const atalhos = el('div', 'skt-secoes', `${SECOES.map(([n, t], i) => `<button type="button" data-sec="${i}" title="Insere a seção ${esc(t)}">${esc(n)}</button>`).join('')}`);
    if (labelAnalise) { labelAnalise.classList.add('skt-rotulo'); atalhos.prepend(labelAnalise); }
    const botoesSecao = [...atalhos.querySelectorAll('[data-sec]')];
    const marcarUsadas = () => botoesSecao.forEach((b) => {
      const t = SECOES[b.dataset.sec][1];
      const usada = acharSecao(analise.value, t) >= 0;
      b.classList.toggle('skt-usada', usada);
      b.title = usada ? `Vai até a seção ${t}` : `Insere a seção ${t}`;
    });
    botoesSecao.forEach((b) => b.addEventListener('click', () => { secao(analise, SECOES[b.dataset.sec]); marcarUsadas(); }));
    analise.addEventListener('input', marcarUsadas);
    marcarUsadas();

    // ── mais opções: designação e horas, discreto e alinhado ──
    const mais = el('div', 'skt-mais');
    mais.id = 'skt-mais';
    mais.hidden = true;
    const grade = el('div', 'skt-grade');
    mais.appendChild(grade);

    const designacao = form.querySelector('select[name="user_id"], select[name="owner_id"]');
    if (designacao) {
      const bloco = el('div', 'skt-bloco skt-bloco-desig', '<span class="skt-bloco-tit" id="skt-desig-tit">Designação</span>');
      if (designacao.id) form.querySelector(`label[for="${designacao.id}"]`)?.classList.add('skt-oculto');
      designacao.setAttribute('aria-labelledby', 'skt-desig-tit');
      const linha = el('div', 'skt-desig');
      linha.appendChild(designacao);
      // o "Eu" do Kanboard vira um botão de verdade, que mostra quando já é você
      const euLink = form.querySelector('.assign-me');
      const meuId = euLink?.dataset.currentId || '';
      (euLink?.closest('small') || euLink)?.remove();
      if (meuId) {
        const btnEu = el('button', 'skt-eu');
        btnEu.type = 'button';
        const syncEu = () => {
          const sou = designacao.value === meuId;
          btnEu.disabled = sou;
          btnEu.innerHTML = sou ? `${ICO_CHECK}<span>Designado a você</span>` : `${ICO_USER}<span>Atribuir a mim</span>`;
        };
        btnEu.addEventListener('click', () => {
          designacao.value = meuId;
          designacao.dispatchEvent(new Event('change', { bubbles: true }));
          designacao.focus();
        });
        designacao.addEventListener('change', syncEu);
        syncEu();
        linha.appendChild(btnEu);
      }
      bloco.appendChild(linha);
      grade.appendChild(bloco);
    }

    // horas numa grade: linhas Estimativa/Gasto, colunas Dev/Teste
    const HORAS = [['Estimativa', 'time_estimated_dev', 'time_estimated_test'], ['Gasto', 'time_spent_dev', 'time_spent_test']];
    const temHoras = HORAS.some(([, a, b]) => form.querySelector(`input[name="${a}"], input[name="${b}"]`));
    if (temHoras) {
      const bloco = el('div', 'skt-bloco', `<table class="skt-horas"><thead><tr><th scope="col"><span class="skt-bloco-tit">Horas</span></th><th scope="col">Dev</th><th scope="col">Teste</th></tr></thead><tbody></tbody></table>`);
      const tbody = bloco.querySelector('tbody');
      HORAS.forEach(([rotulo, ...nomes]) => {
        const tr = el('tr', '', `<th scope="row">${rotulo}</th>`);
        nomes.forEach((n, i) => {
          const td = el('td');
          const inp = form.querySelector(`input[name="${n}"]`);
          if (inp) {
            const caixa = el('span', 'skt-hora');
            inp.placeholder = '0';
            inp.setAttribute('aria-label', `${rotulo} ${i ? 'teste' : 'dev'}, em horas`);
            caixa.append(inp, el('span', 'skt-un', 'h'));
            td.appendChild(caixa);
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      grade.appendChild(bloco);
    }
    form.querySelector('.form-disclaimer')?.closest('div')?.remove();

    const sistema = form.querySelector('textarea[name="system_analysis"]');
    if (sistema) {
      const lbl = form.querySelector('label[for="form-system_analysis"]');
      const ed = sistema.closest('.js-text-editor-rendered') || sistema.parentElement;
      const det = el('details', 'skt-det', '<summary>Análise de sistema</summary>');
      if (lbl) lbl.remove();
      det.appendChild(ed);
      mais.appendChild(det);
      autoAltura(sistema, 120);
      if (sistema.value.trim()) det.open = true;
    }

    // ── corpo e rodapé ──
    const corpo = el('div', 'skt-corpo');
    [labelTitulo, linhaTitulo, seq, atalhos, editorNegocio].forEach((n) => { if (n) corpo.appendChild(n); });
    form.insertBefore(corpo, form.firstChild);
    form.insertBefore(mais, corpo.nextSibling);

    const rodape = el('div', 'skt-rodape');
    const btnMais = el('button', 'skt-mais-btn', '<span class="skt-chev" aria-hidden="true"></span><span>Mais opções</span><small></small>');
    btnMais.type = 'button';
    btnMais.setAttribute('aria-expanded', 'false');
    btnMais.setAttribute('aria-controls', 'skt-mais');
    const resumo = () => {
      const partes = [];
      const nome = designacao?.selectedOptions?.[0]?.textContent?.trim();
      if (nome && designacao.value && designacao.value !== '0') partes.push(nome);
      const est = ['time_estimated_dev', 'time_estimated_test'].map((n) => Number(String(form.querySelector(`input[name="${n}"]`)?.value || '').replace(',', '.')) || 0);
      if (est[0] || est[1]) partes.push(`${String(est[0] + est[1]).replace('.', ',')} h estimadas`);
      if (sistema?.value.trim()) partes.push('com análise de sistema');
      btnMais.querySelector('small').textContent = partes.join(' · ');
    };
    btnMais.addEventListener('click', () => {
      mais.hidden = !mais.hidden;
      btnMais.setAttribute('aria-expanded', String(!mais.hidden));
      if (!mais.hidden) mais.querySelector('select, input, summary')?.focus();
    });
    mais.addEventListener('input', resumo);
    mais.addEventListener('change', resumo);
    resumo();

    const interruptor = (texto) => {
      const l = el('label', 'skt-sw-lbl', `<input type="checkbox"><span class="skt-sw" aria-hidden="true"></span><span>${texto}</span>`);
      return l;
    };
    const assin = interruptor('Assinatura');
    const chk = assin.querySelector('input');
    chk.checked = comAssinatura;
    const assinInfo = () => { assin.title = [perfil.name, perfil.sector, perfil.role].filter(Boolean).join(' · ') || 'Perfil sem nome nas configurações'; };
    assinInfo(); setTimeout(assinInfo, 400);
    chk.addEventListener('change', () => { comAssinatura = chk.checked; salvarPrefs({ assinatura: comAssinatura }); });

    // "Criar outro requisito" sai do painel e fica junto do Salvar, onde a decisão acontece
    const outroInput = form.querySelector('input[name="another_subtask"]');
    let outro = null;
    if (outroInput) {
      const antigo = outroInput.closest('label');
      outro = interruptor('Criar outro');
      outro.title = 'Depois de salvar, a modal abre de novo para o próximo requisito';
      outro.querySelector('input').replaceWith(outroInput);
      antigo?.remove();
    }

    // Salvar e Cancelar próprios, alinhados; acionam os do Kanboard, que ficam escondidos
    const acoesKb = form.querySelector('.js-submit-buttons-rendered, .js-submit-buttons');
    acoesKb?.classList.add('skt-kb-acoes');
    const btnCancelar = el('button', 'skt-btn skt-btn-sec', 'Cancelar');
    const btnSalvar = el('button', 'skt-btn skt-btn-pri', '<span class="skt-spin" aria-hidden="true"></span><span>Salvar</span>');
    btnCancelar.type = btnSalvar.type = 'button';
    btnSalvar.title = 'Salvar (Ctrl+Enter)';
    const submitKb = () => acoesKb?.querySelector('button[type="submit"], button.btn');
    btnSalvar.addEventListener('click', () => {
      const b = submitKb();
      if (b) { if (!b.disabled) b.click(); } else form.requestSubmit?.();
    });
    btnCancelar.addEventListener('click', () => {
      if (rascTimer) salvarRascunho();
      const a = acoesKb?.querySelector('a');
      if (a) a.click(); else document.querySelector('#modal-header a')?.click();
    });
    let salvandoAntes = false;
    const espelhar = () => {
      const b = submitKb();
      const salvando = !!b?.querySelector('.fa-spinner');
      // terminou de enviar e o formulário continua na tela: o Kanboard recusou, o rascunho volta
      if (salvandoAntes && !salvando) setTimeout(() => { if (form.isConnected) salvarRascunho(); }, 80);
      salvandoAntes = salvando;
      btnSalvar.disabled = !!b?.disabled;
      btnSalvar.classList.toggle('skt-salvando', salvando);
      btnSalvar.setAttribute('aria-busy', String(salvando));
      btnSalvar.lastElementChild.textContent = salvando ? 'Salvando…' : 'Salvar';
    };
    if (acoesKb) new MutationObserver(espelhar).observe(acoesKb, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    espelhar();
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !btnSalvar.disabled) { e.preventDefault(); btnSalvar.click(); }
    });

    const dir = el('div', 'skt-rodape-dir');
    dir.append(assin);
    if (outro) dir.append(outro);
    dir.append(el('span', 'skt-sep'), btnCancelar, btnSalvar);
    rodape.append(btnMais, dir);
    if (acoesKb) rodape.appendChild(acoesKb);
    form.appendChild(rodape);

    // sobras do layout original (textos soltos, grade das estimativas) saem de cena
    [...form.childNodes].forEach((n) => {
      if (n.nodeType === 3) { if (!n.textContent.replace(/ /g, '').trim()) n.remove(); return; }
      if (n.nodeType === 1 && n !== corpo && n !== mais && n !== rodape && n.tagName !== 'INPUT') n.style.display = 'none';
    });

    // ── rascunho: guarda enquanto escreve, oferece retomar ao abrir ──
    const vazio = () => !titulo.value.trim() && !analise.value.trim() && !sistema?.value.trim();
    function salvarRascunho() {
      clearTimeout(rascTimer);
      if (rascPendente) return;
      gravarRascunho(ids.taskId, vazio() ? null : {
        em: Date.now(), tipo, numero: escolha[tipo],
        titulo: titulo.value.replace(PREFIXO_RE, ''), analise: analise.value, sistema: sistema?.value || ''
      });
    }
    const agendarRascunho = () => { clearTimeout(rascTimer); rascTimer = setTimeout(salvarRascunho, 400); };
    form.addEventListener('input', agendarRascunho);
    // a barra do editor e os atalhos de seção mexem no texto sem digitar: confere ao sair do campo também
    form.addEventListener('focusout', agendarRascunho);
    topo.addEventListener('click', (e) => { if (e.target.closest('[data-tipo]')) agendarRascunho(); });

    function oferecerRascunho(r) {
      rascPendente = true;
      const titRasc = r.titulo?.trim() ? `${r.tipo || 'RF'} · ${r.titulo.trim()}` : 'Sem título';
      const aviso = el('div', 'skt-rasc', `
        <span class="skt-rasc-ico" aria-hidden="true">${ICO_RASC}</span>
        <span class="skt-rasc-txt"><strong>Rascunho guardado ${guardadoHa(r.em)}</strong><span>${esc(titRasc)}</span></span>
        <button type="button" class="skt-rasc-btn skt-rasc-usar">Retomar</button>
        <button type="button" class="skt-rasc-btn skt-rasc-desc">Descartar</button>`);
      aviso.setAttribute('role', 'status');
      corpo.prepend(aviso);
      const fechar = () => { aviso.remove(); rascPendente = false; };
      aviso.querySelector('.skt-rasc-usar').addEventListener('click', () => {
        fechar();
        tipo = r.tipo === 'RNF' ? 'RNF' : 'RF';
        escolha[tipo] = Number(r.numero) || null;
        titulo.value = r.titulo || '';
        analise.value = r.analise || '';
        analise.dispatchEvent(new Event('input', { bubbles: true }));
        if (sistema && r.sistema) {
          sistema.value = r.sistema;
          sistema.dispatchEvent(new Event('input', { bubbles: true }));
          const det = sistema.closest('details');
          if (det) det.open = true;
          resumo();
        }
        pintarTipo();
        titulo.focus();
        titulo.setSelectionRange(titulo.value.length, titulo.value.length);
      });
      aviso.querySelector('.skt-rasc-desc').addEventListener('click', () => {
        fechar();
        gravarRascunho(ids.taskId, null);
        titulo.focus();
      });
    }
    if (vazio()) {
      lerRascunhos().then((d) => { const r = d[ids.taskId]; if (r && form.isConnected && vazio()) oferecerRascunho(r); }).catch(() => {});
    } else {
      // o Kanboard devolveu o formulário preenchido (envio recusado): já fica guardado
      salvarRascunho();
    }

    // ── envio: completa título e texto ──
    // O Salvar do Kanboard não dispara "submit": o clique chama KB.trigger('modal.submit'),
    // que lê o form com FormData na mesma hora. Por isso o texto é completado no clique
    // (captura no form, antes do handler do botão) e também no submit (Enter num campo).
    // Rodar duas vezes no mesmo envio não duplica nada.
    function completarEnvio() {
      const n = numeroAtual();
      const resto = titulo.value.replace(PREFIXO_RE, '').trim();
      if (resto) {
        titulo.value = `${prefixo(tipo, n)} - ${resto}`;
        // o Kanboard lê o valor neste mesmo envio; na tela o prefixo continua só no selo
        setTimeout(() => { if (titulo.isConnected) titulo.value = resto; }, 0);
      }
      if (comAssinatura && !/Atenciosamente,/i.test(analise.value)) {
        const ass = assinaturaTexto();
        if (ass) {
          const texto = analise.value;
          analise.value = `${texto.trimEnd()}\n\n---\n${ass}`;
          setTimeout(() => { if (analise.isConnected) analise.value = texto; }, 0);
        }
      }
      if (n) {
        const u = (usados[ids.taskId] ||= {});
        u[tipo] = [...(u[tipo] || []), [n, resto]];
      }
      // enviado: o rascunho sai; se o Kanboard recusar, volta (ver espelhar)
      clearTimeout(rascTimer);
      gravarRascunho(ids.taskId, null);
    }
    form.addEventListener('submit', completarEnvio, true);
    form.addEventListener('click', (e) => {
      if (e.target.closest?.('button[type="submit"], input[type="submit"]')) completarEnvio();
    }, true);

    setTimeout(() => titulo.focus(), 50);
  }

  /** Início da linha "## Título" no texto, ou -1. */
  function acharSecao(texto, titulo) {
    const m = new RegExp(`^##\\s+${titulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'mi').exec(texto);
    return m ? m.index : -1;
  }

  function cursor(area, pos) {
    area.focus();
    area.setSelectionRange(pos, pos);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /** Insere a seção no lugar dela na ordem; se ela já existe, leva o cursor ao fim dela. */
  function secao(area, [, titulo, corpo]) {
    const texto = area.value;
    const ini = acharSecao(texto, titulo);
    if (ini >= 0) {
      const prox = texto.slice(ini + 3).search(/^##\s/m);
      let fim = prox >= 0 ? ini + 3 + prox : texto.length;
      while (fim > ini && /\s/.test(texto[fim - 1])) fim--;
      cursor(area, fim);
      return;
    }
    // entra na ordem do requisito: antes da primeira seção que vem depois dela
    const ordem = SECOES.findIndex(([, t]) => t === titulo);
    const seguintes = SECOES.slice(ordem + 1).map(([, t]) => acharSecao(texto, t)).filter((i) => i >= 0);
    const pos = seguintes.length ? Math.min(...seguintes) : texto.length;
    const antes = texto.slice(0, pos).replace(/\s+$/, '');
    const depois = texto.slice(pos).replace(/^\s+/, '');
    const bloco = `## ${titulo}\n${corpo}`;
    const marca = bloco.indexOf('§');
    const limpo = bloco.replace('§', '');
    const prefixoTxt = antes ? `${antes}\n\n` : '';
    area.value = prefixoTxt + limpo + (depois ? `\n\n${depois}` : '');
    cursor(area, prefixoTxt.length + (marca >= 0 ? marca : limpo.length));
  }

  function autoAltura(area, min) {
    const ajustar = () => { area.style.height = 'auto'; area.style.height = `${Math.max(min, Math.min(area.scrollHeight + 2, 560))}px`; };
    area.addEventListener('input', ajustar);
    ajustar();
  }

  function injetarCss() {
    if (document.getElementById('skt-req-css')) return;
    const s = document.createElement('style');
    s.id = 'skt-req-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  const CSS = `
  #modal-box.skt-req-box{position:fixed!important;inset:16px!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;margin:0!important;transform:none!important;display:flex!important;flex-direction:column;border-radius:12px!important;overflow:hidden!important;box-shadow:0 24px 64px rgba(0,0,0,.45)!important}
  #modal-box.skt-req-box #modal-header{display:none!important}
  #modal-box.skt-req-box #modal-content{flex:1;min-height:0;max-height:none!important;display:flex;flex-direction:column;overflow:hidden!important;padding:0!important}
  #modal-box.skt-req-box .page-header{flex-shrink:0;display:flex;align-items:center;margin:0!important;padding:12px 12px 10px 20px!important;border:0!important}
  .skt-oculto{position:absolute!important;width:1px!important;height:1px!important;margin:-1px!important;padding:0!important;overflow:hidden!important;clip:rect(0 0 0 0)!important;white-space:nowrap!important;border:0!important}
  .skt-dark{--skt-campo:#1b1e24;--skt-card:#262a32;--skt-borda:#3a3f4a;--skt-borda2:#4a505c;--skt-txt:#e6e8eb;--skt-txt2:#c3c9d4;--skt-mut:#8d95a4;--skt-acc:#5b7bb5;--skt-acc2:#38486c;--skt-link:#8fb4e8;--skt-sb:#4a505c;--skt-bg:#23262d}
  .skt-light{--skt-campo:#fff;--skt-card:#f6f8fb;--skt-borda:#e1e5ec;--skt-borda2:#cdd3de;--skt-txt:#1f2a44;--skt-txt2:#3d4863;--skt-mut:#667089;--skt-acc:#38486c;--skt-acc2:#38486c;--skt-link:#38486c;--skt-sb:#c5ccd8;--skt-bg:#fff}
  .skt-req-box *{scrollbar-width:thin;scrollbar-color:var(--skt-sb) transparent}
  .skt-req-box ::-webkit-scrollbar{width:8px;height:8px}
  .skt-req-box ::-webkit-scrollbar-thumb{background:var(--skt-sb);border-radius:8px;border:2px solid transparent;background-clip:padding-box}
  .skt-req-box ::-webkit-scrollbar-track{background:transparent}
  form.skt-req,form.skt-req *{box-sizing:border-box}
  form.skt-req{flex:1;min-height:0;display:flex;flex-direction:column;margin:0!important;padding:0!important;font-size:13px;color:var(--skt-txt)}
  form.skt-req label{margin:0!important;font-size:12px!important;font-weight:600!important;color:var(--skt-txt2)!important}
  form.skt-req .form-required{display:none}
  .skt-topo{flex:1;display:flex;align-items:center;gap:16px;min-width:0}
  .skt-h{font-size:15px;font-weight:600;color:var(--skt-txt);white-space:nowrap}
  .skt-seg{display:inline-flex;gap:2px;padding:2px;border-radius:8px;background:var(--skt-campo);border:1px solid var(--skt-borda)}
  .skt-seg button{height:28px;margin:0;padding:0 12px;border:0;border-radius:6px;background:none;color:var(--skt-mut);font:600 12.5px/1 inherit;font-family:inherit;cursor:pointer;transition:background .12s,color .12s}
  .skt-seg button:hover{color:var(--skt-txt)}
  .skt-seg button[aria-pressed="true"]{background:var(--skt-acc2);color:#fff}
  .skt-seg button:focus-visible{outline:2px solid var(--skt-acc);outline-offset:1px}
  .skt-fechar{margin:0 0 0 auto;display:inline-grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:none;color:var(--skt-mut);cursor:pointer;transition:background .12s,color .12s}
  .skt-fechar:hover{background:var(--skt-borda);color:var(--skt-txt)}
  .skt-fechar:focus-visible{outline:2px solid var(--skt-acc);outline-offset:1px}
  .skt-seq{margin:-4px 2px 0!important;font-size:12px;color:var(--skt-mut)}
  .skt-seq.skt-alerta{color:#e0a13a}
  .skt-light .skt-seq.skt-alerta{color:#a15c00}
  .skt-corpo{flex:1;min-height:0;display:flex;flex-direction:column;gap:10px;padding:4px 20px 12px;overflow:auto}
  form.skt-req .skt-titulo{position:relative;flex-shrink:0;display:flex!important;align-items:center!important;justify-content:flex-start!important;gap:0;margin:0!important;padding:0 0 0 6px!important;border:1px solid var(--skt-borda2);border-radius:8px;background:var(--skt-campo)}
  form.skt-req .skt-titulo::before,form.skt-req .skt-titulo::after{content:none!important;display:none!important}
  form.skt-req .skt-titulo [class*="required"]{display:none!important}
  form.skt-req .skt-titulo:focus-within{border-color:var(--skt-acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--skt-acc) 25%,transparent)}
  .skt-num{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;height:32px;margin:0;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--skt-link);font:600 15px/1 Consolas,'Cascadia Mono',monospace;cursor:pointer;transition:background .12s}
  .skt-num svg{opacity:.7;transition:transform .15s}
  .skt-num:hover:not(:disabled),.skt-num[aria-expanded="true"]{background:color-mix(in srgb,var(--skt-acc) 18%,transparent)}
  .skt-num[aria-expanded="true"] svg{transform:rotate(180deg)}
  .skt-num:disabled{cursor:default;color:var(--skt-mut)}
  .skt-num:disabled svg{display:none}
  .skt-num:focus-visible{outline:2px solid var(--skt-acc);outline-offset:-2px}
  .skt-traco{flex-shrink:0;padding:0 2px;color:var(--skt-mut);font-size:15px}
  form.skt-req .skt-titulo input{flex:1;max-width:none!important;width:auto!important;min-height:44px;margin:0!important;padding:8px 14px 8px 8px!important;border:0!important;box-shadow:none!important;background:none!important;color:var(--skt-txt)!important;font-size:15px!important;font-weight:500;outline:none}
  .skt-pop{position:fixed;z-index:2147483000;display:flex;flex-direction:column;gap:10px;padding:10px;border:1px solid var(--skt-borda2);border-radius:10px;background:var(--skt-campo);box-shadow:0 12px 32px rgba(0,0,0,.35);font-family:inherit}
  .skt-pop-grade{display:grid;grid-template-columns:repeat(5,auto);gap:4px}
  .skt-pop-grade button{position:relative;min-width:62px;height:32px;margin:0;padding:0 8px;border:1px solid transparent;border-radius:6px;background:none;color:var(--skt-txt);font:600 13px/1 Consolas,'Cascadia Mono',monospace;cursor:pointer}
  .skt-pop-grade button:hover{background:var(--skt-borda)}
  .skt-pop-grade button:focus-visible{outline:2px solid var(--skt-acc);outline-offset:1px}
  .skt-pop-grade button.skt-usado{color:var(--skt-mut)}
  .skt-pop-grade button.skt-usado::after,.skt-dot-uso{content:'';position:absolute;top:5px;right:5px;width:5px;height:5px;border-radius:50%;background:var(--skt-mut)}
  .skt-pop-grade button.skt-prox{border-style:dashed;border-color:var(--skt-acc)}
  .skt-pop-grade button[aria-selected="true"]{background:var(--skt-acc);border-color:var(--skt-acc);color:#fff}
  .skt-pop-grade button[aria-selected="true"]::after{background:#fff}
  .skt-pop-leg{display:flex;gap:14px;padding:8px 2px 0;border-top:1px solid var(--skt-borda);font-size:11.5px;color:var(--skt-mut)}
  .skt-pop-leg span{display:inline-flex;align-items:center;gap:6px}
  .skt-pop-info{display:flex;gap:8px;align-items:baseline;width:0;min-width:100%;padding:0 2px;font-size:12px;color:var(--skt-txt2)}
  .skt-pop-info strong{flex-shrink:0;font:600 12px Consolas,'Cascadia Mono',monospace;color:var(--skt-link)}
  .skt-pop-info span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .skt-pop-info.skt-pop-info-uso span{color:var(--skt-txt)}
  .skt-rasc{flex-shrink:0;display:flex;align-items:center;gap:12px;padding:8px 8px 8px 12px;border:1px solid color-mix(in srgb,var(--skt-acc) 45%,var(--skt-borda));border-radius:8px;background:color-mix(in srgb,var(--skt-acc) 12%,var(--skt-campo))}
  .skt-rasc-ico{display:grid;place-items:center;color:var(--skt-link)}
  .skt-rasc-txt{flex:1;min-width:0;display:flex;gap:10px;align-items:baseline;font-size:12.5px}
  .skt-rasc-txt strong{flex-shrink:0;color:var(--skt-txt);font-weight:600}
  .skt-rasc-txt span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--skt-mut)}
  .skt-rasc-btn{flex-shrink:0;height:28px;margin:0;padding:0 12px;border-radius:6px;font:600 12.5px/1 inherit;font-family:inherit;cursor:pointer}
  .skt-rasc-usar{border:1px solid var(--skt-acc);background:var(--skt-acc);color:#fff}
  .skt-rasc-usar:hover{filter:brightness(1.12)}
  .skt-rasc-desc{border:1px solid transparent;background:none;color:var(--skt-txt2)}
  .skt-rasc-desc:hover{background:var(--skt-borda)}
  .skt-rasc-btn:focus-visible{outline:2px solid var(--skt-acc);outline-offset:1px}
  .skt-dot{position:relative;display:inline-block;width:12px;height:12px}
  .skt-dot-uso{position:static;display:inline-block;width:5px;height:5px;margin:0 3px}
  .skt-dot-prox{border:1px dashed var(--skt-acc);border-radius:3px}
  .skt-secoes{flex-shrink:0;display:flex;flex-wrap:wrap;align-items:center;gap:6px}
  .skt-secoes .skt-rotulo{margin-right:6px!important;font-size:12px!important;font-weight:600!important;color:var(--skt-txt2)!important}
  .skt-secoes button{min-height:26px;padding:0 10px;border:1px solid var(--skt-borda2);border-radius:999px;background:none;color:var(--skt-txt2);font-size:12px;font-family:inherit;cursor:pointer;transition:border-color .12s,color .12s,background .12s}
  .skt-secoes button:hover{border-color:var(--skt-acc);color:var(--skt-txt);background:color-mix(in srgb,var(--skt-acc) 12%,transparent)}
  .skt-secoes button::before{content:'+ '}
  .skt-secoes button.skt-usada{border-style:solid;border-color:color-mix(in srgb,var(--skt-acc) 55%,var(--skt-borda2));color:var(--skt-link);background:color-mix(in srgb,var(--skt-acc) 10%,transparent)}
  .skt-secoes button.skt-usada::before{content:'✓ '}
  html.skt-req-aberto #skt-request-fab,html.skt-req-aberto #skt-request-menu{display:none!important}
  form.skt-req .skt-editor{flex:1;min-height:240px;display:flex;flex-direction:column}
  form.skt-req .text-editor{border:1px solid var(--skt-borda2);border-radius:8px;background:var(--skt-campo);overflow:hidden}
  form.skt-req .skt-editor .text-editor{flex:1;min-height:0;display:flex;flex-direction:column}
  form.skt-req .skt-editor .text-editor-write-mode,form.skt-req .skt-editor .text-editor-view-mode{flex:1;min-height:0;flex-direction:column}
  form.skt-req .skt-editor .text-editor-write-mode:not([style*="none"]),form.skt-req .skt-editor .text-editor-view-mode:not([style*="none"]){display:flex!important}
  form.skt-req .skt-editor textarea{flex:1;min-height:0;height:auto!important}
  form.skt-req .skt-editor .text-editor-preview-area{flex:1;overflow:auto}
  form.skt-req .text-editor:focus-within{border-color:var(--skt-acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--skt-acc) 25%,transparent)}
  form.skt-req .text-editor-toolbar{flex-shrink:0;display:flex!important;align-items:center;gap:2px;padding:3px 6px!important;border-bottom:1px solid var(--skt-borda)!important;background:var(--skt-card)!important}
  form.skt-req .text-editor-toolbar a{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:28px;height:26px;padding:0 6px;border-radius:6px;color:var(--skt-mut)!important;text-decoration:none!important;font-size:12px}
  form.skt-req .text-editor-toolbar a:hover{background:var(--skt-borda);color:var(--skt-txt)!important}
  form.skt-req .text-editor-toolbar a:first-child{margin-left:auto;order:99}
  form.skt-req .text-editor textarea{display:block;width:100%!important;max-width:none!important;margin:0!important;padding:14px 16px!important;border:0!important;box-shadow:none!important;background:none!important;color:var(--skt-txt)!important;font:13.5px/1.6 Consolas,'Cascadia Mono',monospace!important;resize:none!important;outline:none}
  form.skt-req .text-editor-preview-area{padding:14px 16px;min-height:120px}
  .skt-mais{flex-shrink:0;display:flex;flex-direction:column;gap:12px;max-height:45vh;overflow:auto;padding:14px 20px;border-top:1px solid var(--skt-borda);background:var(--skt-card)}
  .skt-mais[hidden]{display:none!important}
  .skt-grade{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px 40px}
  .skt-bloco{display:flex;flex-direction:column;gap:6px;min-width:0}
  .skt-bloco-desig{flex:0 1 460px}
  .skt-bloco-tit{font-size:11.5px;font-weight:600;color:var(--skt-mut);letter-spacing:.01em}
  .skt-desig{display:flex;align-items:center;gap:8px;min-width:0}
  form.skt-req .skt-desig select{flex:1;min-width:0;width:auto!important;max-width:none!important;height:34px!important;min-height:34px;margin:0!important;padding:0 10px!important;border:1px solid var(--skt-borda2)!important;border-radius:7px!important;background-color:var(--skt-campo)!important;color:var(--skt-txt)!important;font-size:13px!important;box-shadow:none!important}
  form.skt-req .skt-desig select:focus{border-color:var(--skt-acc)!important;outline:none}
  .skt-eu{flex-shrink:0;display:inline-flex;align-items:center;gap:6px;height:34px;margin:0;padding:0 12px;border:1px solid var(--skt-borda2);border-radius:7px;background:none;color:var(--skt-link);font:600 12.5px/1 inherit;font-family:inherit;white-space:nowrap;cursor:pointer;transition:background .12s,border-color .12s}
  .skt-eu:hover:not(:disabled){border-color:var(--skt-acc);background:color-mix(in srgb,var(--skt-acc) 12%,transparent)}
  .skt-eu:disabled{border-color:transparent;color:var(--skt-mut);cursor:default}
  .skt-eu:focus-visible{outline:2px solid var(--skt-acc);outline-offset:2px}
  form.skt-req table.skt-horas{width:auto;margin:-2px 0 0!important;border-collapse:separate!important;border-spacing:8px 6px;margin-left:-8px!important;background:none!important;border:0!important}
  form.skt-req table.skt-horas th,form.skt-req table.skt-horas td{padding:0!important;border:0!important;background:none!important;text-align:left;vertical-align:middle;white-space:nowrap}
  form.skt-req table.skt-horas thead th{font-size:11.5px;font-weight:600;color:var(--skt-mut)}
  form.skt-req table.skt-horas tbody th{padding-right:6px!important;font-size:12.5px;font-weight:500;color:var(--skt-txt2)}
  .skt-hora{position:relative;display:block;width:96px}
  form.skt-req .skt-hora input{display:block;width:100%!important;max-width:none!important;height:32px!important;min-height:32px;margin:0!important;padding:0 24px 0 10px!important;border:1px solid var(--skt-borda2)!important;border-radius:7px!important;background:var(--skt-campo)!important;color:var(--skt-txt)!important;font-size:13px!important;text-align:right;box-shadow:none!important;font-variant-numeric:tabular-nums}
  form.skt-req .skt-hora input:focus{border-color:var(--skt-acc)!important;outline:none}
  .skt-un{position:absolute;right:10px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--skt-mut);pointer-events:none}
  .skt-det{border:1px solid var(--skt-borda);border-radius:8px;background:var(--skt-bg)}
  .skt-det>summary{display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;list-style:none;font-size:12px;font-weight:600;color:var(--skt-txt2)}
  .skt-det>summary::-webkit-details-marker{display:none}
  .skt-det>summary::before,.skt-chev{content:'';display:inline-block;width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform .15s;margin-right:2px}
  .skt-det[open]>summary::before{transform:rotate(45deg)}
  .skt-det>:not(summary){margin:0 12px 12px}
  .skt-rodape{flex-shrink:0;display:flex;align-items:center;gap:16px;min-height:56px;padding:10px 16px 10px 12px;border-top:1px solid var(--skt-borda)}
  .skt-mais-btn{display:inline-flex;align-items:center;gap:8px;min-width:0;height:32px;margin:0;padding:0 10px;border:0;border-radius:7px;background:none;color:var(--skt-txt2);font:600 12.5px/1 inherit;font-family:inherit;cursor:pointer}
  .skt-mais-btn:hover{background:var(--skt-borda)}
  .skt-mais-btn:focus-visible{outline:2px solid var(--skt-acc);outline-offset:1px}
  .skt-mais-btn[aria-expanded="true"] .skt-chev{transform:rotate(45deg)}
  .skt-mais-btn small{font-weight:400;font-size:12px;color:var(--skt-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:36vw}
  .skt-mais-btn small:not(:empty)::before{content:'· ';}
  .skt-rodape-dir{margin-left:auto;display:flex;align-items:center;gap:16px;flex-shrink:0}
  form.skt-req .skt-sw-lbl{position:relative;display:inline-flex!important;align-items:center;gap:8px;margin:0!important;cursor:pointer;font-size:12.5px!important;font-weight:500!important;color:var(--skt-txt2)!important;user-select:none}
  .skt-sw-lbl input{position:absolute!important;opacity:0;width:1px!important;height:1px!important;margin:0!important}
  .skt-sw{position:relative;flex-shrink:0;width:30px;height:18px;border-radius:999px;background:var(--skt-borda2);transition:background .15s}
  .skt-sw::after{content:'';position:absolute;top:3px;left:3px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .15s}
  .skt-sw-lbl input:checked+.skt-sw{background:var(--skt-acc)}
  .skt-sw-lbl input:checked+.skt-sw::after{transform:translateX(12px)}
  .skt-sw-lbl input:focus-visible+.skt-sw{outline:2px solid var(--skt-acc);outline-offset:2px}
  .skt-sep{width:1px;height:22px;background:var(--skt-borda)}
  .skt-kb-acoes{display:none!important}
  form.skt-req .skt-btn{display:inline-flex!important;align-items:center;justify-content:center;gap:8px;height:34px!important;min-height:34px;margin:0!important;padding:0 16px!important;border-radius:7px!important;font:600 13px/1 inherit!important;font-family:inherit!important;text-decoration:none!important;box-shadow:none!important;cursor:pointer;transition:background .12s,border-color .12s,filter .12s}
  form.skt-req .skt-btn-sec{border:1px solid var(--skt-borda2)!important;background:transparent!important;color:var(--skt-txt2)!important}
  form.skt-req .skt-btn-sec:hover{background:var(--skt-borda)!important;color:var(--skt-txt)!important}
  form.skt-req .skt-btn-pri{min-width:104px;border:1px solid var(--skt-acc)!important;background:var(--skt-acc)!important;color:#fff!important}
  form.skt-req .skt-btn-pri:hover:not(:disabled){filter:brightness(1.12)}
  form.skt-req .skt-btn:focus-visible{outline:2px solid var(--skt-acc);outline-offset:2px}
  form.skt-req .skt-btn:disabled{opacity:.6;cursor:default}
  .skt-spin{display:none;width:12px;height:12px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:skt-gira .7s linear infinite}
  .skt-salvando .skt-spin{display:inline-block}
  @keyframes skt-gira{to{transform:rotate(360deg)}}
  @media (max-width:900px){.skt-rodape{flex-wrap:wrap}.skt-rodape-dir{width:100%;justify-content:flex-end}}
  `;
  // por último: o CSS acima precisa existir quando o modal já está na página
  new MutationObserver(procurar).observe(document.body, { childList: true, subtree: true });
  procurar();
})();
