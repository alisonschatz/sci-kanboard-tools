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
  /** Números já usados nesta página, por card: o "Criar outro requisito" reabre o modal antes da lista atualizar. */
  const usados = {};

  let prefs = { tipo: 'RF', assinatura: true };
  let perfil = { name: '', role: '', sector: '' };

  chrome.storage.local.get([PREF_KEY, 'userInfo']).then((d) => {
    prefs = { ...prefs, ...(d[PREF_KEY] || {}) };
    perfil = d.userInfo || perfil;
  }).catch(() => {});
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.userInfo) perfil = ch.userInfo.newValue || perfil;
  });
  const salvarPrefs = (p) => { prefs = { ...prefs, ...p }; chrome.storage.local.set({ [PREF_KEY]: prefs }).catch(() => {}); };


  function procurar() {
    const form = document.querySelector(FORM_SEL);
    // com o modal aberto, o botão flutuante da Nova solicitação sai da frente
    document.documentElement.classList.toggle('skt-req-aberto', !!form?.dataset.sktReq);
    if (!form || form.dataset.sktReq) return;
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

  function maiorNumero(doc, tipo) {
    let max = 0;
    doc.querySelectorAll('.subtasks-table .subtask-title').forEach((node) => {
      // RFN era a sigla usada antes para não funcional: conta junto com RNF
      const m = /^\s*(RNF|RFN|RF)\s*0*(\d+)/i.exec(node.textContent);
      const sigla = m && (m[1].toUpperCase() === 'RF' ? 'RF' : 'RNF');
      if (sigla === tipo) max = Math.max(max, Number(m[2]));
    });
    return max;
  }

  /** Lê os requisitos na página do card (a lista na tela pode estar desatualizada ou ser de outro card). */
  async function numeros({ taskId, projectId }) {
    let doc = document;
    try {
      const r = await fetch(`/?controller=TaskViewController&action=show&task_id=${taskId}&project_id=${projectId}`, { credentials: 'include' });
      if (r.ok) doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    } catch (e) { /* sem rede: usa o que está na tela */ }
    const u = usados[taskId] || {};
    return { RF: Math.max(maiorNumero(doc, 'RF'), u.RF || 0) + 1, RNF: Math.max(maiorNumero(doc, 'RNF'), u.RNF || 0) + 1 };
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

    let tipo = prefs.tipo === 'RNF' || prefs.tipo === 'RFN' ? 'RNF' : 'RF';
    let nums = null;
    let comAssinatura = prefs.assinatura !== false;

    // ── cabeçalho: só o tipo e a sequência ──
    const cabecalho = document.querySelector('#modal-content .page-header');
    cabecalho?.querySelector('h2')?.classList.add('skt-oculto');
    const topo = el('div', 'skt-topo', `
      <div class="skt-seg" role="group" aria-label="Tipo de requisito">
        <button type="button" data-tipo="RF">RF · Funcional</button>
        <button type="button" data-tipo="RNF">RNF · Não funcional</button>
      </div>
      <span class="skt-seq" aria-live="polite">Conferindo a sequência do card…</span>`);
    if (cabecalho) cabecalho.appendChild(topo); else form.insertBefore(topo, form.firstChild);

    // ── título com o prefixo ──
    const labelTitulo = form.querySelector('label[for="form-title"]');
    labelTitulo?.classList.add('skt-oculto');
    const linhaTitulo = titulo.parentElement;
    linhaTitulo.classList.add('skt-titulo');
    const pre = el('span', 'skt-pre');
    linhaTitulo.insertBefore(pre, titulo);
    titulo.value = titulo.value.replace(PREFIXO_RE, '');
    titulo.placeholder = 'Título do requisito';
    titulo.removeAttribute('autofocus');

    const seg = topo.querySelectorAll('[data-tipo]');
    const seq = topo.querySelector('.skt-seq');
    function pintarTipo() {
      seg.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tipo === tipo)));
      const n = nums?.[tipo];
      pre.textContent = `${prefixo(tipo, n)} -`;
      if (nums) seq.textContent = n === 1 ? `Primeiro ${tipo} do card` : `Card com ${prefixo(tipo, n - 1)}`;
    }
    seg.forEach((b) => b.addEventListener('click', () => {
      tipo = b.dataset.tipo; salvarPrefs({ tipo }); pintarTipo(); titulo.focus();
    }));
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

    // ── mais opções: o que quase não muda na criação ──
    const mais = el('div', 'skt-mais');
    mais.id = 'skt-mais';
    mais.hidden = true;
    const designacao = form.querySelector('select[name="user_id"]');
    if (designacao) {
      const linha = el('div', 'skt-linha');
      const lbl = form.querySelector('label[for="form-user_id"]');
      const eu = form.querySelector('.assign-me')?.closest('small');
      const campo = el('div', 'skt-campo skt-designacao');
      if (lbl) campo.appendChild(lbl);
      const sel = el('div', 'skt-sel');
      sel.appendChild(designacao);
      if (eu) sel.appendChild(eu);
      campo.appendChild(sel);
      linha.appendChild(campo);
      ['time_estimated_dev', 'time_estimated_test', 'time_spent_dev', 'time_spent_test'].forEach((n) => {
        const c = form.querySelector(`input[name="${n}"]`)?.parentElement;
        if (!c) return;
        c.classList.add('skt-campo', 'skt-horas');
        const inp = c.querySelector('input');
        if (inp) inp.placeholder = '0';
        [...c.childNodes].forEach((t) => { if (t.nodeType === 3 && /horas/.test(t.textContent)) { t.remove(); c.appendChild(el('span', 'skt-un', 'h')); } });
        const l = c.querySelector('label');
        const curto = (t) => t.replace('desenvolvimento', 'dev').trim();
        if (l) l.textContent = l.textContent.replace(/Estimativa original \((.+)\)/, (_, x) => `Estimativa ${curto(x)}`).replace(/Tempo gasto \((.+)\)/, (_, x) => `Gasto ${curto(x)}`);
        linha.appendChild(c);
      });
      mais.appendChild(linha);
      form.querySelector('.form-disclaimer')?.closest('div')?.remove();
    }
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
    const outro = form.querySelector('input[name="another_subtask"]')?.closest('label');
    if (outro) { outro.classList.add('skt-outro'); mais.appendChild(outro); }

    // ── corpo e rodapé ──
    const corpo = el('div', 'skt-corpo');
    [labelTitulo, linhaTitulo, atalhos, editorNegocio].forEach((n) => { if (n) corpo.appendChild(n); });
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
      if (nome && designacao.value !== '0') partes.push(nome);
      const est = ['time_estimated_dev', 'time_estimated_test'].map((n) => form.querySelector(`input[name="${n}"]`)?.value).filter(Boolean);
      if (est.length) partes.push(`${est.join(' + ')} h`);
      if (sistema?.value.trim()) partes.push('análise de sistema');
      if (outro?.querySelector('input')?.checked) partes.push('criar outro');
      btnMais.querySelector('small').textContent = partes.join(' · ');
    };
    btnMais.addEventListener('click', () => {
      mais.hidden = !mais.hidden;
      btnMais.setAttribute('aria-expanded', String(!mais.hidden));
    });
    mais.addEventListener('input', resumo);
    mais.addEventListener('change', resumo);
    resumo();

    const assin = el('label', 'skt-assin', '<input type="checkbox"><span class="skt-sw" aria-hidden="true"></span><span>Assinatura</span>');
    const chk = assin.querySelector('input');
    chk.checked = comAssinatura;
    const assinInfo = () => { assin.title = [perfil.name, perfil.sector, perfil.role].filter(Boolean).join(' · ') || 'Perfil não preenchido nas configurações'; };
    assinInfo(); setTimeout(assinInfo, 400);
    chk.addEventListener('change', () => { comAssinatura = chk.checked; salvarPrefs({ assinatura: comAssinatura }); });

    const botoes = form.querySelector('.js-submit-buttons-rendered');
    rodape.append(btnMais, assin);
    if (botoes) rodape.appendChild(botoes);
    form.appendChild(rodape);

    // sobras do layout original (textos soltos, grade das estimativas) saem de cena
    [...form.childNodes].forEach((n) => {
      if (n.nodeType === 3) { if (!n.textContent.replace(/ /g, '').trim()) n.remove(); return; }
      if (n.nodeType === 1 && n !== corpo && n !== mais && n !== rodape && n.tagName !== 'INPUT') n.style.display = 'none';
    });

    // ── envio: completa título e texto ──
    form.addEventListener('submit', () => {
      const n = nums?.[tipo];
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
      if (n) usados[ids.taskId] = { ...(usados[ids.taskId] || {}), [tipo]: n };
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
  #modal-box.skt-req-box #modal-header{position:absolute!important;top:8px;right:10px;z-index:5;margin:0!important;padding:0!important;border:0!important;background:none!important}
  #modal-box.skt-req-box #modal-header a{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:8px;color:var(--skt-mut)!important}
  #modal-box.skt-req-box #modal-header a:hover{background:var(--skt-borda);color:var(--skt-txt)!important}
  #modal-box.skt-req-box #modal-content{flex:1;min-height:0;max-height:none!important;display:flex;flex-direction:column;overflow:hidden!important;padding:0!important}
  #modal-box.skt-req-box .page-header{flex-shrink:0;display:flex;align-items:center;margin:0!important;padding:8px 56px 8px 20px!important;border:0!important}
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
  .skt-topo{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .skt-seg{display:inline-flex;gap:2px;padding:2px;border-radius:7px;background:var(--skt-campo);border:1px solid var(--skt-borda)}
  .skt-seg button{min-height:26px;padding:0 10px;border:0;border-radius:5px;background:none;color:var(--skt-txt2);font-size:12px;font-weight:600;font-family:inherit;cursor:pointer}
  .skt-seg button[aria-pressed="true"]{background:var(--skt-acc2);color:#fff}
  .skt-seq{font-size:12px;color:var(--skt-mut)}
  .skt-corpo{flex:1;min-height:0;display:flex;flex-direction:column;gap:10px;padding:4px 20px 12px;overflow:auto}
  form.skt-req .skt-titulo{flex-shrink:0;display:flex!important;align-items:stretch!important;justify-content:flex-start!important;border:1px solid var(--skt-borda2);border-radius:8px;background:var(--skt-campo);overflow:hidden}
  form.skt-req .skt-titulo:focus-within{border-color:var(--skt-acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--skt-acc) 25%,transparent)}
  .skt-pre{display:inline-flex;align-items:center;padding:0 12px;border-right:1px solid var(--skt-borda);background:color-mix(in srgb,var(--skt-acc) 18%,var(--skt-campo));color:var(--skt-link);font:600 14px Consolas,'Cascadia Mono',monospace;white-space:nowrap}
  form.skt-req .skt-titulo input{flex:1;max-width:none!important;width:auto!important;min-height:42px;margin:0!important;padding:8px 14px!important;border:0!important;box-shadow:none!important;background:none!important;color:var(--skt-txt)!important;font-size:15px!important;font-weight:500;outline:none}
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
  .skt-mais{flex-shrink:0;display:flex;flex-direction:column;gap:12px;max-height:45vh;overflow:auto;padding:12px 20px;border-top:1px solid var(--skt-borda);background:var(--skt-card)}
  .skt-mais[hidden]{display:none!important}
  .skt-linha{display:grid;grid-template-columns:minmax(0,2fr) repeat(4,minmax(0,1fr));gap:10px;align-items:end}
  .skt-campo{display:flex;flex-direction:column;gap:4px;min-width:0;position:relative}
  .skt-campo label{font-size:11.5px!important;font-weight:600!important;color:var(--skt-mut)!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .skt-sel{display:flex;align-items:center;gap:8px;min-width:0}
  .skt-sel select{flex:1;min-width:0}
  form.skt-req select,form.skt-req .skt-horas input{width:100%!important;max-width:none!important;min-height:32px;margin:0!important;padding:4px 10px!important;border:1px solid var(--skt-borda2)!important;border-radius:7px!important;background:var(--skt-campo)!important;color:var(--skt-txt)!important;font-size:12.5px!important;box-shadow:none!important}
  form.skt-req .skt-horas input{padding-right:24px!important}
  .skt-un{position:absolute;right:9px;bottom:8px;font-size:11.5px;color:var(--skt-mut);pointer-events:none}
  .skt-sel small a{font-size:12px;font-weight:600;color:var(--skt-link)!important;white-space:nowrap}
  .skt-det{border:1px solid var(--skt-borda);border-radius:8px;background:var(--skt-bg)}
  .skt-det>summary{display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;list-style:none;font-size:12px;font-weight:600;color:var(--skt-txt2)}
  .skt-det>summary::-webkit-details-marker{display:none}
  .skt-det>summary::before,.skt-chev{content:'';display:inline-block;width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform .15s;margin-right:2px}
  .skt-det[open]>summary::before{transform:rotate(45deg)}
  .skt-det>:not(summary){margin:0 12px 12px}
  form.skt-req .skt-outro{display:inline-flex!important;align-items:center;gap:6px;font-size:12px!important;font-weight:400!important;color:var(--skt-txt2)!important}
  .skt-rodape{flex-shrink:0;display:flex;align-items:center;gap:14px;min-height:46px;padding:6px 12px 6px 14px;border-top:1px solid var(--skt-borda)}
  .skt-mais-btn{display:inline-flex;align-items:center;gap:8px;min-height:30px;min-width:0;padding:0 10px;border:0;border-radius:7px;background:none;color:var(--skt-txt2);font:600 12px inherit;font-family:inherit;cursor:pointer}
  .skt-mais-btn:hover{background:var(--skt-borda)}
  .skt-mais-btn[aria-expanded="true"] .skt-chev{transform:rotate(-135deg)}
  .skt-mais-btn small{font-weight:400;color:var(--skt-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:40vw}
  form.skt-req .skt-assin{display:inline-flex!important;align-items:center;gap:7px;cursor:pointer;font-size:12px!important;font-weight:400!important;color:var(--skt-txt2)!important}
  .skt-assin input{position:absolute;opacity:0;width:0;height:0}
  .skt-sw{position:relative;flex-shrink:0;width:28px;height:16px;border-radius:999px;background:var(--skt-borda2);transition:background .15s}
  .skt-sw::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .15s}
  .skt-assin input:checked+.skt-sw{background:var(--skt-acc)}
  .skt-assin input:checked+.skt-sw::after{transform:translateX(12px)}
  .skt-assin input:focus-visible+.skt-sw{outline:2px solid var(--skt-acc);outline-offset:2px}
  .skt-rodape .js-submit-buttons-rendered{margin-left:auto}
  .skt-rodape .form-actions{display:flex;align-items:center;gap:4px;margin:0!important;padding:0!important;border:0!important;font-size:0!important}
  .skt-rodape .form-actions a{order:-1;display:inline-flex;align-items:center;min-height:32px;padding:0 12px;border-radius:7px;font-size:12.5px!important;color:var(--skt-mut)!important;text-decoration:none!important}
  .skt-rodape .form-actions a:hover{background:var(--skt-borda);color:var(--skt-txt)!important}
  .skt-rodape .form-actions .btn{min-height:32px;padding:0 18px!important;border-radius:7px!important;font-size:13px!important;font-weight:600}
  @media (max-width:900px){.skt-linha{grid-template-columns:1fr 1fr}.skt-linha .skt-designacao{grid-column:1/-1}}
  `;
  // por último: o CSS acima precisa existir quando o modal já está na página
  new MutationObserver(procurar).observe(document.body, { childList: true, subtree: true });
  procurar();
})();
