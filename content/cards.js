/**
 * Cards do quadro (o resto é CSS: content/cards.css).
 * - Equipe: no rodapé, uma faixa com as funções do card (AN, AS, AT, DEV, CR, QA…), cada uma com a foto
 *   de quem responde por ela ou um círculo vazio. A função da etapa em que o card está (DEV em
 *   desenvolvimento, CR em code review, QA em teste) fica destacada. Substitui a linha "▸ Responsáveis",
 *   que escondia tudo isso atrás de um clique. Clicar numa foto filtra pela pessoa, como no Kanboard.
 * - Idade: faixa própria com a fase (No prazo, Atenção, Atrasado, Crítico) e os dias, no relógio colorido.
 * - Complexidade: as etiquetas BAIXA/MÉDIA/ALTA viram "Simples", "Moderada" ou "Complexa" com 3 pontos, no rodapé.
 * - Horas: "2.52/0h" vira "2h31" (ou "2h31 de 8h"); passando da estimativa, fica laranja.
 * - Progresso dos requisitos: o "50%" vira uma barra com o número (verde com ✓ ao terminar).
 * - Título longo (cortado em 3 linhas pelo CSS): o texto completo no title.
 *
 * Roda desde o início do carregamento: cada card é ajustado assim que termina de chegar, antes de ser
 * pintado, e de novo quando o Kanboard redesenha o quadro.
 */
(() => {
  if (window.__sktCards) return;
  window.__sktCards = true;

  const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const sem = (t) => limpo(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /** Função que responde pela etapa (coluna) em que o card está. */
  function funcaoDaEtapa(card) {
    const td = card.closest('td');
    const tr = td?.parentElement;
    const cab = tr?.parentElement?.querySelector('tr[class*="columns"]') || document.querySelector('#board tr[class*="columns"]');
    if (!td || !cab) return '';
    const i = [...tr.children].indexOf(td);
    const t = sem(cab.children[i]?.querySelector('.board-column-title')?.textContent);
    if (/code review/.test(t)) return 'CR';
    if (/desenvolv|reprovad/.test(t)) return 'DEV';
    if (/teste/.test(t)) return 'QA';
    return '';
  }

  const horas = (h) => {
    const m = Math.round(h * 60);
    const hh = Math.floor(m / 60), mm = m % 60;
    return hh ? (mm ? `${hh}h${String(mm).padStart(2, '0')}` : `${hh}h`) : `${mm}min`;
  };

  function equipe(card, resp) {
    const pos = [...resp.querySelectorAll('.task-board-responsibles-position')];
    if (!pos.length) return null;
    const ativa = funcaoDaEtapa(card);
    const faixa = document.createElement('div');
    faixa.className = 'skt-equipe';
    for (const p of pos) {
      const papel = limpo(p.querySelector('.task-board-responsibles-role')?.textContent);
      const pessoa = p.querySelector('.task-board-responsibles-person');
      const slot = pessoa ? pessoa.cloneNode(true) : document.createElement('span');
      slot.className = `skt-eq${pessoa ? ' filter-helper' : ' skt-eq-vazio'}${papel === ativa ? ' skt-eq-ativo' : ''}`;
      slot.title = p.title || papel;
      slot.setAttribute('aria-label', slot.title);
      slot.querySelectorAll('[title]').forEach((n) => n.removeAttribute('title'));
      if (!pessoa) slot.innerHTML = '<span class="skt-eq-foto"></span>';
      else {
        const foto = document.createElement('span');
        foto.className = 'skt-eq-foto';
        foto.append(...slot.childNodes);
        slot.append(foto);
      }
      const rot = document.createElement('span');
      rot.className = 'skt-eq-papel';
      rot.textContent = papel;
      slot.append(rot);
      faixa.append(slot);
    }
    return faixa;
  }

  function ajustar(card) {
    if (card.dataset.sktCard) return;
    card.dataset.sktCard = '1';
    const titulo = card.querySelector('.task-board-title a');
    if (titulo && !titulo.title) titulo.title = limpo(titulo.textContent);

    const exp = card.querySelector('.task-board-expanded');
    // horas: "2.52/0h" → "2h31" (de 8h)
    const tempo = card.querySelector('.task-time-estimated');
    const m = /([\d.]+)\s*\/\s*([\d.]+)\s*h/.exec(tempo?.textContent || '');
    if (m) {
      const gasto = +m[1], est = +m[2];
      tempo.textContent = est ? `${horas(gasto)} de ${horas(est)}` : horas(gasto);
      tempo.title = est ? `Tempo gasto: ${horas(gasto)} de ${horas(est)} estimadas` : `Tempo gasto: ${horas(gasto)} (sem estimativa)`;
      tempo.classList.toggle('skt-estourou', !!est && gasto > est);
    }

    // progresso dos requisitos: o "50%" solto vira uma barra com o número, no começo do rodapé
    const spanPct = [...card.querySelectorAll('.task-board-icons-row > span')].find((x) => /^\d{1,3}%$/.test(limpo(x.textContent)));
    if (spanPct) {
      const v = Math.min(100, parseInt(limpo(spanPct.textContent), 10) || 0);
      const prog = document.createElement('span');
      prog.className = `skt-progresso${v >= 100 ? ' skt-progresso-ok' : v === 0 ? ' skt-progresso-zero' : ''}`;
      prog.title = v >= 100 ? 'Todos os requisitos concluídos' : `Requisitos concluídos: ${v}%`;
      prog.innerHTML = `<span class="skt-progresso-trilho"><i style="width:${v}%"></i></span><b>${v >= 100 ? '✓' : `${v}%`}</b>`;
      spanPct.classList.add('skt-oculto');
      spanPct.before(prog);
    }

    // complexidade (etiquetas BAIXA, MÉDIA, ALTA): sai das etiquetas e vira uma palavra que já diz o que é
    // (Simples, Moderada, Complexa) com 3 pontos; continua filtrando pela etiqueta ao clicar
    const NIVEL = { BAIXA: 1, 'MÉDIA': 2, MEDIA: 2, ALTA: 3 };
    const tagCx = [...card.querySelectorAll('.task-tags li.task-tag')].find((li) => NIVEL[limpo(li.textContent).toUpperCase()]);
    const linhaIcones = card.querySelector('.task-board-icons-row');
    if (tagCx && linhaIcones) {
      const n = NIVEL[limpo(tagCx.textContent).toUpperCase()];
      const link = tagCx.querySelector('a');
      const cx = document.createElement(link ? 'a' : 'span');
      if (link) { cx.href = link.getAttribute('href') || '#'; cx.className = 'filter-helper'; cx.dataset.filter = link.dataset.filter || ''; }
      cx.classList.add('skt-cx', `skt-cx-${n}`);
      cx.title = `${['', 'Complexidade baixa', 'Complexidade média', 'Complexidade alta'][n]}\nClique para filtrar o quadro`;
      cx.innerHTML = `<span class="skt-cx-pontos" aria-hidden="true"><i></i><i></i><i></i></span>${['', 'Simples', 'Moderada', 'Complexa'][n]}`;
      tagCx.classList.add('skt-oculto');
      linhaIcones.append(cx);
    }

    // idade: sai do rodapé e vira uma faixa própria, com o nome da fase ("Crítico") e os dias — o mesmo
    // relógio colorido do filtro Idade do card. Continua sendo o link do Kanboard (clicar filtra pela fase).
    const idade = card.querySelector('.task-board-icons .card-age-clock');
    if (idade && exp) {
      const fase = { green: 'No prazo', yellow: 'Atenção', orange: 'Atrasado', red: 'Crítico' }[
        [...idade.classList].find((c) => c.startsWith('card-age-color-'))?.slice(15)] || 'Idade';
      const n = parseInt(limpo(idade.textContent), 10);
      idade.classList.add('skt-idade');
      idade.innerHTML = `<i class="fa fa-clock-o" aria-hidden="true"></i><b>${fase}</b><span>${Number.isFinite(n) ? `${n} ${n === 1 ? 'dia' : 'dias'}` : limpo(idade.textContent)}</span>`;
      const icones = card.querySelector('.task-board-icons');
      icones.before(idade);
    }

    const resp = card.querySelector('.task-board-responsibles');
    const faixa = resp && equipe(card, resp);
    if (faixa) resp.before(faixa);
  }

  // durante o carregamento, um card só está completo quando algo depois dele já começou a chegar
  // (o próximo card, a próxima coluna...) ou quando a página terminou
  let carregando = document.readyState === 'loading';
  const pendentes = new Set();
  function completo(card) {
    if (!carregando) return true;
    for (let n = card; n && n.id !== 'board'; n = n.parentElement) if (n.nextElementSibling) return true;
    return false;
  }

  new MutationObserver((lista) => {
    for (const m of lista) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.matches('.task-board')) pendentes.add(n);
      else n.querySelectorAll?.('.task-board:not([data-skt-card])').forEach((c) => pendentes.add(c));
    }
    for (const c of pendentes) if (completo(c)) { pendentes.delete(c); ajustar(c); }
  }).observe(document, { childList: true, subtree: true });

  const tudo = () => document.querySelectorAll('#board .task-board:not([data-skt-card])').forEach(ajustar);
  if (carregando) document.addEventListener('DOMContentLoaded', () => { carregando = false; pendentes.clear(); tudo(); }, { once: true });
  else tudo();
})();
