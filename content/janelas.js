/**
 * Janelas do menu do card (Editar, Mover para outra sprint, Liberar, Liberar em versão especial,
 * Em desenvolvimento, Cancelar). O formulário continua o do Kanboard (mesmos campos, mesmo envio):
 * só a apresentação muda.
 * - Cabeçalho com ícone, o que a janela faz e o card (#id · título).
 * - Liberar/Cancelar/Em desenvolvimento: lista "O que acontece" com os números do card (requisitos
 *   aprovados, vinculadas), versão e data lado a lado, data por extenso ("hoje · qui, 10 dez").
 * - Cancelar: motivo obrigatório e botão vermelho "Cancelar solicitação"; "Voltar" para sair.
 * - Editar: campos da direita em grupos (Responsável e status, Prazos, Prioridade e aparência).
 * - Mover para outra sprint: "atual: X" ao lado do rótulo, no lugar do aviso laranja; as listas de sprint
 *   e coluna no mesmo seletor das outras, com as sprints do grupo separadas por time.
 * Só dentro do card (#task-view): no quadro as mesmas ações têm outros formulários.
 */
(() => {
  if (window.__sktJanelas) return;
  window.__sktJanelas = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICO = {
    liberar: svg('<path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><path d="M22 4 12 14l-3-3"/>'),
    especial: svg('<path d="m12 3 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z"/>'),
    dev: svg('<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>'),
    cancelar: svg('<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>'),
    sprint: svg('<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>'),
    editar: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>'),
    ok: svg('<path d="M20 6 9 17l-5-5"/>'),
    aviso: svg('<path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
    info: svg('<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>'),
    cadeado: svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
  };

  const NOMES = {
    liberar: { titulo: 'Liberar solicitação', botao: 'Liberar' },
    especial: { titulo: 'Liberar em versão especial', botao: 'Liberar em versão especial' },
    dev: { titulo: 'Mudar para Em desenvolvimento', botao: 'Mudar status' },
    cancelar: { titulo: 'Cancelar solicitação', botao: 'Cancelar solicitação' },
    sprint: { titulo: 'Mover para outra sprint', botao: 'Mover' },
    editar: { titulo: 'Editar solicitação', botao: 'Salvar alterações' },
  };

  function tipoDe(form) {
    const a = (form.getAttribute('action') || '').replace(/&amp;/g, '&');
    if (/TaskModificationController/.test(a)) return 'editar';
    if (/TaskDuplicationController/.test(a) && /action=move\b/.test(a)) return 'sprint';
    if (/TaskStatusController/.test(a) && /action=cancel\b/.test(a)) return 'cancelar';
    if (/TaskStatusController/.test(a) && /action=close\b/.test(a)) return /statusSpecial=1/.test(a) ? 'especial' : 'liberar';
    if (/changeOneStatusTask/.test(a) || form.querySelector('input[name="new_status"]')) return 'dev';
    return '';
  }

  function escuro(node) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(node).backgroundColor || '');
    if (!m) return true;
    const [r, g, b] = m.slice(1).map(Number);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 140;
  }

  // ── O que a página já sabe do card ──

  const idCard = () => (/\/solicitacao\/(\d+)/.exec(location.pathname) || /task_id=(\d+)/.exec(location.search) || [])[1] || '';
  function tituloCard(content) {
    const aviso = limpo(content.querySelector('.alert')?.textContent);
    const q = /"(.+)"/.exec(aviso);
    if (q) return q[1];
    const campo = content.querySelector('input[name="title"]')?.value;
    if (campo) return limpo(campo);
    const h = document.querySelector('#task-summary h2');
    if (!h) return '';
    const copia = h.cloneNode(true);
    copia.querySelectorAll('.skt-num-card, button, a').forEach((n) => n.remove());
    return limpo(copia.textContent).replace(/^solicita[çc][ãa]o\s*#?\d+\s*\|?\s*(t[ií]tulo:)?\s*/i, '');
  }
  function requisitos() {
    const t = limpo(document.querySelector('.js-subtask-sidebar-progress-text, .js-subtask-sidebar-progress-bar-text')?.textContent);
    const m = /\((\d+)\s+de\s+(\d+)/i.exec(t);
    return m ? { feitos: +m[1], total: +m[2] } : null;
  }
  function vinculadas() {
    const s = [...document.querySelectorAll('details.accordion-section > summary')].find((x) => /^v[ií]nculos/i.test(limpo(x.textContent)));
    if (!s) return null;
    const t = limpo(s.textContent);
    if (/nenhum/i.test(t)) return 0;
    const n = /(\d+)/.exec(t);
    return n ? +n[1] : null;
  }

  // ── Datas por extenso ──

  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function porExtenso(valor) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(limpo(valor));
    if (!m) return limpo(valor) ? '' : 'Sem data';
    const d = new Date(+m[3], +m[2] - 1, +m[1]);
    if (d.getMonth() !== +m[2] - 1) return '';
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const dif = Math.round((d - hoje) / 86400000);
    const rel = dif === 0 ? 'hoje' : dif === -1 ? 'ontem' : dif === 1 ? 'amanhã'
      : dif < 0 ? `há ${-dif} dias` : `em ${dif} dias`;
    const hora = m[4] ? ` às ${m[4]}:${m[5]}` : '';
    const ano = d.getFullYear() !== hoje.getFullYear() ? ` de ${d.getFullYear()}` : '';
    return `${rel[0].toUpperCase()}${rel.slice(1)} · ${DIAS[d.getDay()]}, ${d.getDate()} ${MESES[d.getMonth()]}${ano}${hora}`;
  }
  function dicaData(input) {
    if (!input || input.dataset.sktDica) return;
    input.dataset.sktDica = '1';
    const dica = el('span', 'skt-j-dica');
    const pintar = () => { dica.textContent = porExtenso(input.value); };
    pintar();
    ['input', 'change', 'blur'].forEach((ev) => input.addEventListener(ev, pintar));
    // o seletor de data do Kanboard muda o valor sem disparar "input"
    new MutationObserver(pintar).observe(input, { attributes: true, attributeFilter: ['value'] });
    const campo = input.closest('.skt-j-campo') || input.parentElement;
    campo.appendChild(dica);
  }

  // ── Peças comuns ──

  function topo(content, tipo) {
    const id = idCard();
    const tit = tituloCard(content);
    const t = el('div', 'skt-j-topo', `
      <span class="skt-j-ico">${ICO[tipo]}</span>
      <span class="skt-j-tit"><strong>${esc(NOMES[tipo].titulo)}</strong>
        ${tit || id ? `<span title="${esc(tit)}">${id ? `<b>#${esc(id)}</b> ` : ''}${esc(tit)}</span>` : ''}</span>`);
    t.dataset.sktJ = '1';
    content.prepend(t);
  }

  /** Rodapé: "Voltar" à esquerda do botão principal, rótulo do botão diz a ação. */
  function rodape(form, tipo) {
    const botao = form.querySelector('button[type="submit"]');
    if (!botao) return;
    const acoes = botao.parentElement;
    acoes.classList.add('skt-j-acoes');
    botao.textContent = NOMES[tipo].botao;
    botao.classList.add('skt-j-principal');
    let voltar = [...acoes.querySelectorAll('a')].find((a) => /cancelar|fechar/i.test(a.textContent));
    if (voltar) voltar.textContent = 'Voltar';
    else {
      voltar = el('button', '', 'Voltar');
      voltar.type = 'button';
      voltar.addEventListener('click', () => document.querySelector('#modal-close-button')?.click());
      acoes.prepend(voltar);
    }
    voltar.classList.add('skt-j-voltar');
    // tira o " ou " solto entre os botões
    [...acoes.childNodes].forEach((n) => { if (n.nodeType === 3 && /^\s*ou\s*$/i.test(n.textContent)) n.remove(); });
  }

  function efeitos(itens) {
    const box = el('div', 'skt-j-efeitos');
    box.dataset.sktJ = '1';
    box.append(el('span', 'skt-j-rot', 'O que acontece'));
    const ul = el('ul');
    for (const { tom, txt } of itens) ul.append(el('li', `skt-j-${tom}`, `${ICO[tom === 'perigo' ? 'aviso' : tom] || ICO.info}<span>${txt}</span>`));
    box.append(ul);
    return box;
  }

  // ── Confirmações: Liberar, Liberar em versão especial, Em desenvolvimento, Cancelar ──

  function confirmar(content, form, tipo) {
    const req = requisitos();
    const vinc = vinculadas();
    const versao = form.querySelector('input[name="version"]')?.value || '';
    const data = form.querySelector('input[type="text"][name="date_completed"], input[type="text"][name="date_modification"]');
    const n = (x, um, varios) => `${x} ${x === 1 ? um : varios}`;
    const itens = [];
    const finaliza = tipo === 'cancelar' ? 'canceladas' : 'finalizadas';

    if (tipo === 'liberar' || tipo === 'especial') {
      const extra = tipo === 'especial' ? ', <b>em versão especial</b>' : '';
      if (req && req.total) {
        itens.push({ tom: 'ok', txt: `A solicitação e ${req.total === 1 ? 'o requisito' : `os <b>${req.total} requisitos</b>`} são finalizados${extra}` });
        if (req.feitos < req.total) {
          const faltam = req.total - req.feitos;
          itens.push({ tom: 'aviso', txt: `<b>${n(faltam, 'requisito ainda não foi aprovado', 'requisitos ainda não foram aprovados')}</b> e ${faltam === 1 ? 'será finalizado' : 'serão finalizados'} assim mesmo` });
        }
      } else itens.push({ tom: 'ok', txt: `A solicitação e todos os requisitos são finalizados${extra}` });
    } else if (tipo === 'dev') {
      itens.push({ tom: 'info', txt: 'O status da solicitação passa a ser <b>Em desenvolvimento</b>' });
    } else if (tipo === 'cancelar') {
      itens.push({ tom: 'perigo', txt: 'A solicitação é marcada como <b>cancelada</b> na intranet' });
    }

    if (tipo !== 'dev') {
      if (vinc === 0) itens.push({ tom: 'link', txt: 'Nenhuma solicitação vinculada' });
      else if (vinc) itens.push({ tom: 'aviso', txt: `<b>${n(vinc, 'solicitação vinculada', 'solicitações vinculadas')}</b> também ${vinc === 1 ? `será ${finaliza.slice(0, -1)}` : `serão ${finaliza}`}` });
      else itens.push({ tom: 'aviso', txt: `As solicitações vinculadas também serão ${finaliza}` });
    }
    if (tipo === 'cancelar') itens.push({ tom: 'info', txt: 'O motivo fica registrado na solicitação' });

    // esconde o texto do Kanboard (o que ele dizia está na lista) e monta os campos
    const box = efeitos(itens);
    const campos = el('div', 'skt-j-campos');
    campos.dataset.sktJ = '1';
    if (versao && tipo !== 'cancelar') {
      campos.append(el('div', 'skt-j-campo', `<span class="skt-j-rot">Versão</span><span class="skt-j-versao">${esc(versao)}</span>`));
    }
    if (data) {
      const c = el('div', 'skt-j-campo');
      const rot = el('label', 'skt-j-rot', tipo === 'dev' ? 'Data da alteração' : 'Data da liberação');
      rot.htmlFor = data.id || '';
      c.append(rot, data.parentElement.tagName === 'DIV' && data.parentElement !== form ? data.parentElement : data);
      campos.append(c);
    }

    const motivo = form.querySelector('textarea[name="reason"]');
    let campoMotivo = null;
    if (motivo) {
      campoMotivo = el('div', 'skt-j-campo skt-j-motivo');
      campoMotivo.dataset.sktJ = '1';
      const rot = el('label', 'skt-j-rot', 'Motivo do cancelamento <i>obrigatório</i>');
      rot.htmlFor = motivo.id || '';
      motivo.required = true;
      motivo.placeholder = 'Por que esta solicitação está sendo cancelada?';
      campoMotivo.append(rot, motivo);
    }

    const acoes = form.querySelector('button[type="submit"]')?.closest('.js-submit-buttons-rendered, .form-actions');
    const raizes = new Set([content, form.closest('.confirm'), form].filter(Boolean));
    [...raizes].flatMap((r) => [...r.children]).forEach((x) => {
      if (x.contains(form) || x.dataset?.sktJ || x.matches('input[type="hidden"]') || x === acoes || x.contains(acoes)) return;
      x.classList.add('skt-j-oculto');
    });
    form.prepend(box);
    if (campos.children.length) box.after(campos);
    if (campoMotivo) (campos.children.length ? campos : box).after(campoMotivo);
    dicaData(data);

    // a data vem com foco automático: o calendário abria no lugar antigo do campo e ficava solto
    if (data) {
      const fechar = () => {
        if (document.activeElement === data) data.blur();
        const dp = document.getElementById('ui-datepicker-div');
        if (dp) dp.style.display = 'none';
      };
      fechar();
      setTimeout(fechar, 80);
    }

    if (motivo) {
      const botao = form.querySelector('button[type="submit"]');
      const checar = () => { if (botao) botao.disabled = !limpo(motivo.value); };
      motivo.addEventListener('input', checar);
      checar();
      setTimeout(() => motivo.focus(), 50);
    }
  }

  /**
   * "Habilitar edição do campo descrição": a confirmação que o Kanboard abre entre o "Desbloquear" e a
   * janela de editar de novo. Não tem formulário (só dois links): ganha o mesmo cabeçalho e rodapé.
   */
  function desbloquear(content, box) {
    const ok = content.querySelector('.confirm a[href*="editable_description=1"]');
    if (!ok || content.dataset.sktJanela) return;
    content.dataset.sktJanela = 'desbloquear';
    box.classList.remove('skt-j-dark', 'skt-j-light', 'skt-j-compacta');
    [...box.classList].filter((c) => c.startsWith('skt-janela')).forEach((c) => box.classList.remove(c));
    box.classList.add('skt-janela', 'skt-janela-desbloquear', 'skt-j-compacta', escuro(box) ? 'skt-j-dark' : 'skt-j-light');
    content.querySelector('.page-header')?.classList.add('skt-j-oculto');
    const id = idCard();
    const t = el('div', 'skt-j-topo', `<span class="skt-j-ico">${ICO.cadeado}</span>
      <span class="skt-j-tit"><strong>Desbloquear a descrição</strong>${id ? `<span><b>#${esc(id)}</b> ${esc(tituloCard(content))}</span>` : ''}</span>`);
    content.prepend(t);
    const confirm = content.querySelector('.confirm');
    confirm.classList.add('skt-j-form');
    confirm.querySelector('.alert')?.classList.add('skt-j-oculto');
    confirm.prepend(efeitos([
      { tom: 'aviso', txt: 'O que você mudar na descrição também é atualizado na <b>Intranet/ACS</b>' },
      { tom: 'aviso', txt: 'O <b>cliente vê</b> o texto novo' },
      { tom: 'info', txt: 'Nada muda até você salvar a solicitação' },
    ]));
    const acoes = ok.parentElement;
    acoes.removeAttribute('style');
    acoes.classList.add('skt-j-acoes');
    ok.classList.add('skt-j-principal');
    ok.textContent = 'Desbloquear e editar';
    const voltar = acoes.querySelector('.js-modal-close');
    if (voltar) { voltar.classList.add('skt-j-voltar'); voltar.textContent = 'Cancelar'; }
  }

  // ── Mover para outra sprint ──

  function sprint(content, form) {
    form.querySelectorAll('label').forEach((l) => {
      const t = limpo(l.textContent);
      if (/sistemas do grupo/i.test(t)) l.textContent = 'Sprint do mesmo grupo';
      else if (/outros sistemas/i.test(t)) { l.textContent = 'Ou sprint de outro sistema'; l.classList.add('skt-j-ou'); }
    });
    // "Coluna atual: X" (laranja, embaixo) vira "atual: X" ao lado do rótulo
    form.querySelectorAll('.form-help').forEach((p) => {
      const m = /^(.+?)\s+atual:\s*(.+)$/i.exec(limpo(p.textContent));
      if (!m) return;
      let l = p.previousElementSibling;
      while (l && l.tagName !== 'LABEL') l = l.previousElementSibling;
      if (!l) return;
      l.classList.add('skt-j-com-atual');
      l.append(el('span', 'skt-j-atual', `atual: <b>${esc(m[2].charAt(0) + m[2].slice(1).toLowerCase())}</b>`));
      p.classList.add('skt-j-oculto');
    });
  }

  // ── Editar: campos da direita em grupos ──

  const GRUPOS = [
    ['Responsável e status', ['owner_id', 'status_id', 'category_id', 'classification_id']],
    ['Prazos', ['date_started', 'date_due']],
    ['Prioridade e aparência', ['priority', 'score', 'position', 'color_id']],
  ];

  function editar(content, form) {
    const colunas = [...form.querySelectorAll('.task-form-secondary-column')];
    if (!colunas.length) return;
    const unidades = new Map();
    const outros = [];
    for (const col of colunas) {
      // Categoria e Status vêm juntos num <p>: desembrulha para cada campo virar o seu
      [...col.children].forEach((x) => {
        if (x.tagName !== 'LABEL' && x.querySelectorAll(':scope > label').length > 1) x.replaceWith(...x.childNodes);
      });
      let atual = null;
      for (const filho of [...col.children]) {
        const label = filho.tagName === 'LABEL' ? filho : filho.querySelector?.(':scope > label');
        if (label) {
          const nome = (label.getAttribute('for') || '').replace(/^form-/, '');
          atual = [];
          if (nome) unidades.set(nome, atual); else outros.push(atual);
        }
        if (atual) atual.push(filho);
      }
    }
    const grupos = el('div', 'skt-j-grupos');
    grupos.dataset.sktJ = '1';
    const usados = new Set();
    for (const [titulo, nomes] of GRUPOS) {
      const tem = nomes.filter((x) => unidades.has(x));
      if (!tem.length) continue;
      const sec = el('section', 'skt-j-grupo', `<h4>${esc(titulo)}</h4>`);
      const grade = el('div', 'skt-j-grade');
      for (const nome of tem) {
        const c = el('div', `skt-j-campo skt-j-campo-${nome}`);
        unidades.get(nome).forEach((x) => c.append(x));
        grade.append(c);
        usados.add(nome);
      }
      sec.append(grade);
      grupos.append(sec);
    }
    const resto = [...[...unidades].filter(([k]) => !usados.has(k)).map(([, v]) => v), ...outros];
    if (resto.length) {
      const sec = el('section', 'skt-j-grupo', '<h4>Outros</h4>');
      const grade = el('div', 'skt-j-grade');
      resto.forEach((u) => { const c = el('div', 'skt-j-campo'); u.forEach((x) => c.append(x)); grade.append(c); });
      sec.append(grade);
      grupos.append(sec);
    }
    colunas[0].before(grupos);
    colunas.forEach((c) => { if (!c.children.length) c.remove(); else c.classList.add('skt-j-oculto'); });

    // Funcionalidade e Etiquetas: um cartão como os outros grupos, um campo embaixo do outro
    const feat = form.querySelector('label[for="form-feature_id"]');
    if (feat) {
      const pai = feat.parentElement;
      const sec = el('section', 'skt-j-grupo', '<h4>Funcionalidade e etiquetas</h4>');
      const grade = el('div', 'skt-j-grade skt-j-grade-1');
      let campo = null;
      for (let x = feat; x;) {
        const prox = x.nextElementSibling;
        if (x.tagName === 'LABEL') { campo = el('div', 'skt-j-campo'); grade.append(campo); }
        campo?.append(x);
        x = prox;
      }
      sec.append(grade);
      (form.querySelector('.skt-j-grupos') || pai).append(sec);
    }

    // "Eu" vira "Atribuir a mim", na linha do rótulo da designação (antes ficava solto embaixo)
    const eu = form.querySelector('.assign-me');
    if (eu) {
      eu.innerHTML = '<i class="fa fa-user-plus" aria-hidden="true"></i> Atribuir a mim';
      eu.classList.add('skt-j-eu');
      const campo = eu.closest('.skt-j-campo');
      const rot = campo?.querySelector(':scope > label');
      if (rot) {
        const linha = el('div', 'skt-j-rot-linha');
        rot.before(linha);
        linha.append(rot, eu);
        campo.querySelectorAll(':scope > small, :scope > p').forEach((x) => { if (!limpo(x.textContent)) x.classList.add('skt-j-oculto'); });
      }
    }

    // título: ganha rótulo; o "*" solto ao lado sai (o campo já é obrigatório)
    const titulo = form.querySelector('input[name="title"]');
    if (titulo) {
      const caixa = titulo.parentElement;
      caixa.classList.add('skt-j-titulo');
      caixa.querySelector('.form-required')?.classList.add('skt-j-oculto');
      const rot = el('label', 'skt-j-rot-texto', 'Título');
      rot.htmlFor = titulo.id || '';
      caixa.prepend(rot);
    }

    // descrição travada: o "Editar" do Kanboard flutuava em cima do texto; vira um aviso na barra
    const trava = form.querySelector('.markdown-wrapper.is-locked > a');
    if (trava) {
      trava.classList.add('skt-j-trava');
      trava.innerHTML = '<i class="fa fa-lock" aria-hidden="true"></i><span>Bloqueada</span><b>Desbloquear</b>';
      trava.title = 'A descrição está bloqueada para edição. Clique para desbloquear.';
    }
    form.querySelectorAll('.task-form-main-column > b').forEach((b) => b.classList.add('skt-j-rot-texto'));

    // número (Complexidade): as setinhas do navegador saem; entram ▲ ▼ no padrão da janela
    form.querySelectorAll('input[type="number"]').forEach((inp) => {
      const caixa = el('div', 'skt-j-num');
      inp.before(caixa);
      caixa.append(inp);
      const bts = el('span', 'skt-j-num-bts', '<button type="button" tabindex="-1" data-d="1" aria-label="Aumentar"></button><button type="button" tabindex="-1" data-d="-1" aria-label="Diminuir"></button>');
      caixa.append(bts);
      bts.addEventListener('click', (e) => {
        const d = e.target.closest('button')?.dataset.d;
        if (!d) return;
        try { if (d === '1') inp.stepUp(); else inp.stepDown(); } catch { return; }
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inp.focus();
      });
    });

    ['date_started', 'date_due'].forEach((n) => dicaData(form.querySelector(`input[name="${n}"]`)));
  }

  // ── Seletor próprio no lugar do <select> nativo (mesmo padrão da tela de Atividades) ──
  // O <select> continua no formulário, escondido, e é ele que vai no envio. O botão mostra o valor;
  // a lista flutua sobre a janela, com filtro quando há muitos itens. Teclado: ↑ ↓ Home End, Enter, Esc.
  const normal = (t) => limpo(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function seletores(form, box) {
    form.querySelectorAll('select:not([multiple]):not(.color-picker):not(.select2-hidden-accessible):not([data-skt-sel])')
      .forEach((sel) => { if (getComputedStyle(sel).display !== 'none') seletor(sel, box); });
    // "Atribuir a mim" troca o valor da designação por script, sem avisar: repinta depois do clique
    form.addEventListener('click', (e) => {
      if (e.target.closest('.assign-me')) setTimeout(() => form.querySelectorAll('select[data-skt-sel]').forEach((s) => s.dispatchEvent(new CustomEvent('skt-repintar'))), 0);
    });
  }

  /** Botão com o visual de campo; `pintar(texto, vazio)` troca o que ele mostra. */
  function botaoSeletor() {
    const btn = el('button', 'skt-jsel-btn');
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.pintar = (texto, vazio) => {
      btn.innerHTML = `<span class="skt-jsel-txt">${esc(texto) || '&nbsp;'}</span><span class="skt-jsel-chev" aria-hidden="true"></span>`;
      btn.title = vazio ? '' : texto;
      btn.classList.toggle('skt-jsel-vazio', !!vazio);
    };
    return btn;
  }

  /**
   * Lista flutuante presa ao botão. opcoes: [{ v, t, grupo, dica }]; com `grupo`, os itens saem
   * debaixo de um título (o filtro esconde o título quando nenhum item do grupo sobra).
   */
  function listaFlutuante(btn, box, opcoes, valor, escolher) {
    let pop = null;
    const aoRolar = (e) => { if (pop && !pop.contains(e.target)) fechar(false); };
    function fechar(foco) {
      if (!pop) return;
      pop.remove();
      pop = null;
      btn.setAttribute('aria-expanded', 'false');
      removeEventListener('scroll', aoRolar, true);
      if (foco && btn.isConnected) btn.focus();
    }
    function abrir() {
      if (pop || btn.disabled) return;
      const lista0 = opcoes();
      const atual = valor();
      pop = el('div', 'skt-jsel-pop');
      // a lista fica no <body> (a janela corta o que passa da borda): leva as cores dela
      const cs = getComputedStyle(box);
      ['--skt-campo', '--skt-card', '--skt-borda', '--skt-borda2', '--skt-txt', '--skt-mut', '--c'].forEach((v) => pop.style.setProperty(v, cs.getPropertyValue(v)));
      const comFiltro = lista0.length > 8;
      let grupo = null;
      const linhas = lista0.map((o, i) => {
        let cab = '';
        if (o.grupo && o.grupo !== grupo) { grupo = o.grupo; cab = `<div class="skt-jsel-grupo" data-grupo="${esc(grupo)}">${esc(grupo)}</div>`; }
        return `${cab}<div class="skt-jsel-op${o.grupo ? ' skt-jsel-op-g' : ''}" role="option" id="skt-jsel-op-${i}" data-v="${esc(o.v)}"${o.grupo ? ` data-grupo="${esc(o.grupo)}"` : ''} data-busca="${esc(normal(`${o.grupo || ''} ${o.t}`))}" aria-selected="${String(o.v) === String(atual)}"${o.dica ? ` title="${esc(o.dica)}"` : ''}>${esc(o.t) || '&nbsp;'}</div>`;
      });
      pop.innerHTML = `${comFiltro ? '<input type="text" class="skt-jsel-filtro" placeholder="Filtrar" aria-label="Filtrar a lista" autocomplete="off" spellcheck="false">' : ''}
        <div class="skt-jsel-lista" role="listbox">${linhas.join('') || '<div class="skt-jsel-nada">Nada para escolher</div>'}</div>`;
      document.body.appendChild(pop);
      const r = btn.getBoundingClientRect();
      pop.style.minWidth = `${r.width}px`;
      pop.style.maxWidth = `${Math.max(r.width, Math.min(420, innerWidth - 16))}px`;
      const abaixo = innerHeight - r.bottom - 12;
      const acima = abaixo < 220 && r.top > abaixo;
      pop.style.left = `${Math.round(Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`;
      if (acima) { pop.style.bottom = `${Math.round(innerHeight - r.top + 6)}px`; pop.style.maxHeight = `${Math.round(Math.min(r.top - 16, 420))}px`; }
      else { pop.style.top = `${Math.round(r.bottom + 6)}px`; pop.style.maxHeight = `${Math.round(Math.min(abaixo, 420))}px`; }
      btn.setAttribute('aria-expanded', 'true');
      addEventListener('scroll', aoRolar, true);

      const lista = pop.querySelector('[role="listbox"]');
      const filtro = pop.querySelector('.skt-jsel-filtro');
      const visiveis = () => [...lista.querySelectorAll('[role="option"]:not([hidden])')];
      let ativo = Math.max(0, visiveis().findIndex((o) => o.dataset.v === String(atual)));
      const marcar = (i) => {
        const vs = visiveis();
        if (!vs.length) return;
        ativo = (i + vs.length) % vs.length;
        vs.forEach((o, j) => o.classList.toggle('skt-jsel-foco', j === ativo));
        lista.setAttribute('aria-activedescendant', vs[ativo].id);
        vs[ativo].scrollIntoView({ block: 'nearest' });
      };
      marcar(ativo);
      lista.tabIndex = -1;
      (filtro || lista).focus();
      filtro?.addEventListener('input', () => {
        const q = normal(filtro.value);
        lista.querySelectorAll('[role="option"]').forEach((o) => { o.hidden = !!q && !q.split(' ').every((x) => o.dataset.busca.includes(x)); });
        lista.querySelectorAll('.skt-jsel-grupo').forEach((g) => { g.hidden = !lista.querySelector(`[role="option"][data-grupo="${CSS.escape(g.dataset.grupo)}"]:not([hidden])`); });
        marcar(0);
      });
      pop.addEventListener('keydown', (e) => {
        // nada daqui chega ao Kanboard (o Esc fecharia a janela inteira)
        e.stopPropagation();
        if (e.key === 'ArrowDown') { e.preventDefault(); marcar(ativo + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(ativo - 1); }
        else if (e.key === 'Home' && !filtro) { e.preventDefault(); marcar(0); }
        else if (e.key === 'End' && !filtro) { e.preventDefault(); marcar(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); const o = visiveis()[ativo]; if (o) { fechar(true); escolher(o.dataset.v); } }
        else if (e.key === 'Escape') { e.preventDefault(); fechar(true); }
        else if (e.key === 'Tab') fechar(false);
      });
      lista.addEventListener('mousemove', (e) => { const o = e.target.closest('[role="option"]'); if (o) marcar(visiveis().indexOf(o)); });
      lista.addEventListener('click', (e) => { const o = e.target.closest('[role="option"]'); if (o) { fechar(true); escolher(o.dataset.v); } });
    }
    btn.addEventListener('click', () => (pop ? fechar(true) : abrir()));
    btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); abrir(); } });
    document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) fechar(false); });
    addEventListener('resize', () => fechar(false), { passive: true });
    // a janela fechou (ou recarregou) com a lista aberta: a lista some junto
    new MutationObserver(() => { if (pop && !btn.isConnected) fechar(false); }).observe(document.body, { childList: true, subtree: true });
  }

  function seletor(sel, box) {
    sel.dataset.sktSel = '1';
    const btn = botaoSeletor();
    const rot = sel.id && sel.form?.querySelector(`label[for="${CSS.escape(sel.id)}"]`);
    if (rot) { if (!rot.id) rot.id = `${sel.id}-rot`; btn.setAttribute('aria-labelledby', rot.id); rot.htmlFor = ''; rot.addEventListener('click', () => btn.focus()); }
    const pintar = () => btn.pintar(limpo(sel.selectedOptions[0]?.textContent));
    pintar();
    sel.classList.add('skt-jsel-nativo');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');
    sel.after(btn);
    sel.addEventListener('change', pintar);
    sel.addEventListener('skt-repintar', pintar);
    listaFlutuante(btn, box,
      () => [...sel.options].map((o) => ({ v: o.value, t: limpo(o.textContent) })),
      () => sel.value,
      (v) => { if (sel.value !== v) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); } });
  }

  // ── Campos de lista com busca do Kanboard (sprint e coluna, no Mover para outra sprint) ──
  // O componente dele fica escondido e continua sendo quem escolhe: a lista própria só pede a ele
  // o item (ele recarrega a janela com as colunas da sprint escolhida, como antes).

  const TIPOS_SPRINT = [[/inova/, 1], [/manuten/, 2], [/sustenta/, 3], [/refina/, 4], [/ideia/, 5], [/backlog/, 6]];
  const frase = (t) => { const x = limpo(t).toLowerCase(); return x.charAt(0).toUpperCase() + x.slice(1); };

  /** "RH NET SOCIAL - MANUTENÇÃO" → time "RH NET SOCIAL", tipo "Manutenção"; só backlog vai para um grupo à parte. */
  function sprintsPorTime(itens) {
    const lista = itens.map(([v, nome]) => {
      const s = limpo(nome).replace(/^[★☆➙→⇒➜➔\s]+/u, '');
      const corte = s.lastIndexOf(' - ');
      const time = corte > 0 ? limpo(s.slice(0, corte)) : s;
      const tipo = corte > 0 ? frase(s.slice(corte + 3)) : 'Quadro';
      const ordem = (TIPOS_SPRINT.find(([re]) => re.test(normal(tipo))) || [0, 9])[1];
      return { v, time, tipo, ordem, nome: limpo(nome) };
    });
    const porTime = new Map();
    lista.forEach((i) => { if (!porTime.has(i.time)) porTime.set(i.time, []); porTime.get(i.time).push(i); });
    const times = [...porTime].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
    const ativos = times.filter(([, is]) => is.some((i) => i.ordem !== 6));
    const soBacklog = times.filter(([, is]) => !is.some((i) => i.ordem !== 6)).flatMap(([, is]) => is);
    return [
      ...ativos.flatMap(([time, is]) => is.sort((a, b) => a.ordem - b.ordem || a.tipo.localeCompare(b.tipo, 'pt-BR'))
        .map((i) => ({ v: i.v, t: i.tipo, grupo: time, dica: i.nome, rotulo: `${time} · ${i.tipo}` }))),
      ...soBacklog.map((i) => ({ v: i.v, t: i.time, grupo: 'Só backlog', dica: i.nome, rotulo: `${i.time} · ${i.tipo}` })),
    ];
  }

  function autocompletes(form, box) {
    const comps = [...form.querySelectorAll('.js-select-dropdown-autocomplete-rendered')].filter((c) => !c.dataset.sktSel);
    let grupoIds = new Set();
    try { grupoIds = new Set(Object.keys(JSON.parse(comps[0]?.dataset.params || '{}').items || {})); } catch { /* sem dados */ }
    comps.forEach((comp, i) => {
      let p = {};
      try { p = JSON.parse(comp.dataset.params || '{}'); } catch { return; }
      const oculto = comp.querySelector('input[type="hidden"]');
      const entrada = comp.querySelector('.select-dropdown-input');
      if (!oculto || !entrada) return;
      comp.dataset.sktSel = '1';
      const itens = Object.entries(p.items || {}).map(([v, t]) => [String(v), limpo(t)]);
      const ehSprint = oculto.name === 'project_id';
      const doGrupo = ehSprint && i === 0;
      const opcoes = doGrupo ? sprintsPorTime(itens)
        : itens.sort((a, b) => (ehSprint ? a[1].localeCompare(b[1], 'pt-BR') : 0)).map(([v, t]) => ({ v, t: ehSprint ? t : frase(t) }));
      const btn = botaoSeletor();
      // as duas listas de sprint gravam o mesmo valor: a "de outro sistema" só mostra o que é dela
      const doOutroCampo = (v) => ehSprint && i > 0 && grupoIds.has(String(v));
      const pintar = () => {
        const v = oculto.value;
        const o = doOutroCampo(v) ? null : itens.find(([x]) => x === String(v));
        if (o) btn.pintar(doGrupo ? (opcoes.find((x) => x.v === o[0])?.rotulo || o[1]) : (ehSprint ? o[1] : frase(o[1])));
        else btn.pintar(!itens.length ? 'Escolha a sprint primeiro' : (entrada.placeholder || 'Escolher'), true);
        btn.disabled = !itens.length;
      };
      pintar();
      const rot = comp.previousElementSibling?.tagName === 'LABEL' ? comp.previousElementSibling : null;
      if (rot) rot.addEventListener('click', () => btn.focus());
      comp.classList.add('skt-j-oculto');
      comp.after(btn);
      listaFlutuante(btn, box, () => opcoes, () => (doOutroCampo(oculto.value) ? '' : oculto.value), (v) => escolherNoKanboard(entrada, v, btn, pintar));
    });
  }

  /** Abre a lista do Kanboard (escondida), marca o item e clica: ele faz o resto, como num clique dele. */
  function escolherNoKanboard(entrada, v, btn, pintar) {
    document.documentElement.classList.add('skt-j-kb-escolhendo');
    btn.classList.add('skt-jsel-carregando');
    const fim = () => { document.documentElement.classList.remove('skt-j-kb-escolhendo'); btn.classList.remove('skt-jsel-carregando'); if (btn.isConnected) pintar(); };
    entrada.value = '';
    entrada.dispatchEvent(new Event('input', { bubbles: true }));
    let n = 0;
    (function clicar() {
      const li = document.querySelector(`#select-dropdown-menu li[data-value="${CSS.escape(v)}"]`);
      // o Kanboard escolhe o item "ativo" (o que está sob o mouse), não o clicado: marca antes de clicar
      if (li) { li.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); li.click(); setTimeout(fim, 400); return; }
      if (++n < 20) { setTimeout(clicar, 25); return; }
      fim();
    })();
  }

  // ── Montagem ──

  function ajustar() {
    if (!document.getElementById('task-view')) return;
    const content = document.getElementById('modal-content');
    const box = document.getElementById('modal-box');
    if (content && box) desbloquear(content, box);
    const form = content?.querySelector('form');
    if (!form || form.dataset.sktJanela) return;
    const tipo = tipoDe(form);
    if (!tipo) return;
    form.dataset.sktJanela = tipo;
    try {
      const tema = escuro(box) ? 'skt-j-dark' : 'skt-j-light';
      // a caixa é reaproveitada entre janelas (ex.: Editar → Desbloquear → Editar): limpa a anterior
      [...box.classList].filter((c) => c.startsWith('skt-janela') || c === 'skt-j-dark' || c === 'skt-j-light').forEach((c) => box.classList.remove(c));
      box.classList.add('skt-janela', `skt-janela-${tipo}`, tema);
      box.classList.toggle('skt-j-compacta', tipo !== 'editar');
      content.querySelector('.page-header')?.classList.add('skt-j-oculto');
      topo(content, tipo);
      form.classList.add('skt-j-form');
      if (tipo === 'editar') editar(content, form);
      else if (tipo === 'sprint') sprint(content, form);
      else confirmar(content, form, tipo);
      rodape(form, tipo);
      if (tipo === 'editar' || tipo === 'sprint') seletores(form, box);
      if (tipo === 'sprint') autocompletes(form, box);
    } catch (e) {
      console.warn('[SKT] janela', tipo, e);
    }
  }

  let agendado = false;
  new MutationObserver(() => {
    if (agendado || !document.getElementById('modal-content')) return;
    agendado = true;
    requestAnimationFrame(() => { agendado = false; ajustar(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
