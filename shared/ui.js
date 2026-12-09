/* Utilidades de interface compartilhadas pelo popup e pela página de configurações. */

const UI = (() => {
  const Dialog = typeof Swal !== 'undefined' ? Swal.mixin({
    confirmButtonColor: '#38486c',
    cancelButtonColor: '#64708a',
    reverseButtons: true,
    buttonsStyling: true
  }) : null;

  // Aviso discreto no rodapé da página (sem barra de tempo).
  const TOAST_ICONS = {
    success: '<path d="M20 6 9 17l-5-5"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>'
  };
  const Toast = {
    fire({ icon = 'info', title = '', text = '', timer = 3200 } = {}) {
      let stack = document.getElementById('ui-toasts');
      if (!stack) {
        stack = document.createElement('div');
        stack.id = 'ui-toasts';
        stack.setAttribute('aria-live', 'polite');
        document.body.appendChild(stack);
      }
      const el = document.createElement('div');
      el.className = `ui-toast ${icon}`;
      el.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${TOAST_ICONS[icon] || TOAST_ICONS.info}</svg>
        <div><strong></strong>${text ? '<p></p>' : ''}</div>`;
      el.querySelector('strong').textContent = title;
      if (text) el.querySelector('p').textContent = text;
      stack.appendChild(el);
      const close = () => {
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 180);
      };
      el.addEventListener('click', close);
      setTimeout(close, timer);
    }
  };

  const svg = (path, size = 16, extra = '') =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${path}</svg>`;

  const icons = {
    settings: svg('<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>', 18),
    plus: svg('<path d="M12 5v14M5 12h14"/>', 16, 'stroke-width="2.4"'),
    refresh: svg('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>', 15),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>', 15),
    close: svg('<path d="M18 6 6 18M6 6l12 12"/>', 14),
    form: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>', 15),
    text: svg('<path d="M4 7V4h16v3M9 20h6M12 4v16"/>', 15),
    clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 22),
    play: svg('<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>', 15),
    pause: svg('<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>', 15),
    moon: svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>', 22),
    alert: svg('<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>', 16),
    key: svg('<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>', 22),
    off: svg('<circle cx="12" cy="12" r="9"/><path d="m4.9 4.9 14.2 14.2"/>', 22),
    bell: svg('<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>', 15),
    bellOff: svg('<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20"/>', 15),
    external: svg('<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', 13),
    check: svg('<path d="M20 6 9 17l-5-5"/>', 16),
    user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', 16),
    help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>', 16),
    more: svg('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>', 16, 'fill="currentColor"'),
    backlog: svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3 6 1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>', 18)
  };

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  function relativeTime(value) {
    if (!value) return '';
    const ms = Date.now() - new Date(value).getTime();
    if (Number.isNaN(ms)) return '';
    const sec = Math.round(ms / 1000);
    if (sec < 30) return 'agora mesmo';
    const min = Math.round(sec / 60);
    if (min < 60) return `há ${Math.max(min, 1)} min`;
    const h = Math.round(min / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.round(h / 24);
    return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  }

  function clockTime(value) {
    return new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

  // ── Select personalizado ─────────────────────────────────────────────
  // O <select> original permanece no formulário (valor e evento change),
  // só fica oculto; a interação acontece no botão + lista customizados.
  const CSEL_CARET = '<path d="m6 9 6 6 6-6"/>';
  const CSEL_CHECK = '<path d="M20 6 9 17l-5-5"/>';
  const selectValueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');

  /** Bolinha de cor da opção (<option data-dot="#hex ou var(--cor)">). */
  function cselDot(color) {
    const dot = document.createElement('span');
    dot.className = 'csel-dot';
    dot.style.background = color;
    return dot;
  }

  function syncCsel(select) {
    const wrap = select.closest('.csel');
    if (!wrap) return;
    const label = wrap.querySelector('.csel-value');
    const opt = select.selectedOptions[0];
    label.textContent = opt ? opt.textContent : '';
    wrap.querySelector('.csel-face').title = opt && label.scrollWidth > label.clientWidth ? opt.textContent : '';
    if (opt?.dataset.dot) label.prepend(cselDot(opt.dataset.dot));
    wrap.querySelectorAll('.csel-option').forEach(li => {
      const selected = li.dataset.value === select.value;
      li.classList.toggle('selected', selected);
      li.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }

  function closeCsel(wrap, focusFace = false) {
    if (!wrap.classList.contains('open')) return;
    wrap.classList.remove('open');
    wrap.querySelector('.csel-list').hidden = true;
    const face = wrap.querySelector('.csel-face');
    face.setAttribute('aria-expanded', 'false');
    if (focusFace) face.focus();
  }

  /** Retângulo visível do ancestral que corta o conteúdo (overflow), ou a janela. */
  function cselBoundary(el) {
    const win = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (/(auto|scroll|hidden)/.test(st.overflowX + st.overflowY)) {
        const r = n.getBoundingClientRect();
        return { top: Math.max(r.top, 0), left: Math.max(r.left, 0), right: Math.min(r.right, win.right), bottom: Math.min(r.bottom, win.bottom) };
      }
    }
    return win;
  }

  function closeAllCsels(except) {
    document.querySelectorAll('.csel.open').forEach(w => { if (w !== except) closeCsel(w); });
  }

  function openCsel(wrap) {
    const select = wrap.querySelector('select');
    if (select.disabled) return;
    closeAllCsels(wrap);
    Tip.hide(); // a dica do rótulo cobriria a lista
    const face = wrap.querySelector('.csel-face');
    const list = wrap.querySelector('.csel-list');

    list.innerHTML = '';
    Array.from(select.options).forEach((opt, i) => {
      const li = document.createElement('li');
      li.className = 'csel-option' + (opt.disabled ? ' disabled' : '');
      li.dataset.value = opt.value;
      li.dataset.index = i;
      li.setAttribute('role', 'option');
      li.innerHTML = `<span class="csel-text"></span><span class="check">${svg(CSEL_CHECK, 14)}</span>`;
      li.querySelector('.csel-text').textContent = opt.textContent;
      if (opt.dataset.dot) li.prepend(cselDot(opt.dataset.dot));
      list.appendChild(li);
    });

    wrap.classList.add('open');
    list.hidden = false;
    face.setAttribute('aria-expanded', 'true');

    // A lista abre dentro da área visível do contêiner que rola (painel lateral,
    // janela do popup): para cima quando falta espaço embaixo e alinhada à direita
    // quando passaria da borda.
    const rect = face.getBoundingClientRect();
    const area = cselBoundary(wrap);
    const below = area.bottom - rect.bottom;
    const above = rect.top - area.top;
    wrap.classList.toggle('up', below < 190 && above > below);
    list.style.maxWidth = '';
    wrap.classList.remove('right');
    const largura = list.getBoundingClientRect().width;
    if (rect.left + largura > area.right - 4) {
      if (rect.right - largura >= area.left + 4) wrap.classList.add('right');
      else list.style.maxWidth = `${Math.max(rect.width, area.right - rect.left - 8)}px`;
    }

    syncCsel(select);
    setCselActive(wrap, select.selectedIndex >= 0 ? select.selectedIndex : 0);
  }

  function setCselActive(wrap, index) {
    const items = Array.from(wrap.querySelectorAll('.csel-option'));
    if (!items.length) return;
    const i = Math.max(0, Math.min(index, items.length - 1));
    items.forEach(li => li.classList.remove('active'));
    items[i].classList.add('active');
    items[i].scrollIntoView({ block: 'nearest' });
  }

  function pickCsel(wrap, li) {
    if (!li || li.classList.contains('disabled')) return;
    const select = wrap.querySelector('select');
    selectValueDesc.set.call(select, li.dataset.value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
    closeCsel(wrap, true);
  }

  function enhanceSelect(select) {
    if (!(select instanceof HTMLSelectElement) || select.multiple || select.dataset.csel) return;
    // O SweetAlert2 traz um <select> oculto próprio em todo diálogo: não é campo nosso.
    if (select.classList.contains('swal2-select') || select.closest('.swal2-container')) return;
    select.dataset.csel = '1';
    select.classList.add('csel-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');

    const wrap = document.createElement('div');
    wrap.className = 'csel';
    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(select);

    const face = document.createElement('button');
    face.type = 'button';
    face.className = 'csel-face';
    face.setAttribute('aria-haspopup', 'listbox');
    face.setAttribute('aria-expanded', 'false');
    face.innerHTML = `<span class="csel-value"></span><span class="csel-caret">${svg(CSEL_CARET, 14)}</span>`;
    const list = document.createElement('ul');
    list.className = 'csel-list';
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    wrap.append(face, list);

    // Um <label for> aponta para o select oculto; o foco visível vai para o botão.
    if (select.id) {
      const label = document.querySelector(`label[for="${select.id}"]`);
      if (label) label.addEventListener('click', (e) => { e.preventDefault(); face.focus(); });
    }
    // Select dentro de um <label>: o clique no rótulo ou na lista não pode chegar ao
    // select oculto, senão o navegador abre a lista nativa.
    const wrapper = wrap.closest('label');
    if (wrapper) {
      wrapper.addEventListener('click', (e) => {
        if (face.contains(e.target)) return;
        e.preventDefault();
        if (!wrap.contains(e.target)) face.focus();
      });
    }
    select.addEventListener('mousedown', (e) => e.preventDefault());

    face.addEventListener('click', () => {
      if (wrap.classList.contains('open')) closeCsel(wrap);
      else openCsel(wrap);
    });

    face.addEventListener('keydown', (e) => {
      const open = wrap.classList.contains('open');
      if (!open && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        openCsel(wrap);
        if (e.key === 'ArrowUp') {
          const items = wrap.querySelectorAll('.csel-option');
          setCselActive(wrap, items.length - 1);
        }
        return;
      }
      if (!open) return;
      const select = wrap.querySelector('select');
      const items = Array.from(wrap.querySelectorAll('.csel-option'));
      const active = items.findIndex(li => li.classList.contains('active'));
      if (e.key === 'ArrowDown') { e.preventDefault(); setCselActive(wrap, active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setCselActive(wrap, active - 1); }
      else if (e.key === 'Home') { e.preventDefault(); setCselActive(wrap, 0); }
      else if (e.key === 'End') { e.preventDefault(); setCselActive(wrap, items.length - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickCsel(wrap, items[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); closeCsel(wrap, true); }
      else if (e.key.length === 1 && /\S/.test(e.key)) {
        // Digitação localiza a opção, como no select nativo.
        const now = Date.now();
        wrap._typed = now - (wrap._typedAt || 0) < 600 ? (wrap._typed || '') + e.key : e.key;
        wrap._typedAt = now;
        const hit = Array.from(select.options).findIndex(o =>
          o.textContent.trim().toLowerCase().startsWith(wrap._typed.toLowerCase()));
        if (hit >= 0) setCselActive(wrap, hit);
      }
    });

    list.addEventListener('pointermove', (e) => {
      const li = e.target.closest('.csel-option');
      if (li && !li.classList.contains('active')) setCselActive(wrap, Number(li.dataset.index));
    });
    list.addEventListener('click', (e) => {
      e.preventDefault();
      const li = e.target.closest('.csel-option');
      if (li) pickCsel(wrap, li);
    });

    // Valor alterado pelo código (load das configurações) reflete no rótulo.
    Object.defineProperty(select, 'value', {
      configurable: true,
      get() { return selectValueDesc.get.call(this); },
      set(v) { selectValueDesc.set.call(this, v); syncCsel(this); }
    });
    select.addEventListener('change', () => syncCsel(select));

    const syncDisabled = () => { face.disabled = select.disabled; };
    new MutationObserver(syncDisabled).observe(select, { attributes: true, attributeFilter: ['disabled'] });
    // Opções trocadas pelo código (listas carregadas depois) atualizam o rótulo.
    new MutationObserver(() => syncCsel(select)).observe(select, { childList: true });
    syncDisabled();
    syncCsel(select);
  }

  // ── Dica flutuante (tooltip) ─────────────────────────────────────────
  const Tip = (() => {
    let bubble = null;
    let current = null;
    let timer = 0;

    function adopt(el) {
      const text = el.getAttribute('title');
      if (text) {
        el.setAttribute('data-tip', text);
        el.removeAttribute('title');
      }
      return el.getAttribute('data-tip');
    }

    function ensure() {
      if (bubble) return bubble;
      bubble = document.createElement('div');
      bubble.className = 'ui-tip';
      bubble.setAttribute('role', 'tooltip');
      document.body.appendChild(bubble);
      return bubble;
    }

    function show(el) {
      const text = adopt(el);
      if (!text || !el.isConnected) return;
      if (el.closest('.csel.open')) return; // lista aberta já mostra o texto inteiro
      current = el;
      const b = ensure();
      b.textContent = text;
      b.classList.remove('show');
      b.style.visibility = 'hidden';
      b.style.left = '0px';
      b.style.top = '0px';
      const r = el.getBoundingClientRect();
      const bw = b.offsetWidth;
      const bh = b.offsetHeight;
      let left = r.left + r.width / 2 - bw / 2;
      left = Math.max(6, Math.min(left, window.innerWidth - bw - 6));
      let top = r.bottom + 8;
      if (top + bh > window.innerHeight - 6 && r.top - bh - 8 > 6) top = r.top - bh - 8;
      b.style.left = `${left}px`;
      b.style.top = `${top}px`;
      b.style.visibility = '';
      requestAnimationFrame(() => { if (current === el && !el.closest('.csel.open')) b.classList.add('show'); });
    }

    function hide() {
      clearTimeout(timer);
      timer = 0;
      current = null;
      if (bubble) bubble.classList.remove('show');
    }

    function schedule(el) {
      clearTimeout(timer);
      timer = setTimeout(() => show(el), 380);
    }

    function init() {
      document.addEventListener('mouseover', (e) => {
        const el = e.target.closest ? e.target.closest('[title], [data-tip]') : null;
        if (el && el !== current) schedule(el);
      });
      document.addEventListener('mouseout', (e) => {
        const el = e.target.closest ? e.target.closest('[title], [data-tip]') : null;
        if (el && (!e.relatedTarget || !el.contains(e.relatedTarget))) hide();
      });
      document.addEventListener('focusin', (e) => {
        const el = e.target.closest ? e.target.closest('[title], [data-tip]') : null;
        if (el) { clearTimeout(timer); show(el); }
      });
      document.addEventListener('focusout', hide);
      document.addEventListener('pointerdown', hide);
      document.addEventListener('scroll', hide, true);
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
      document.documentElement.addEventListener('mouseleave', hide);
      document.querySelectorAll('[title]').forEach(adopt);
    }

    return { init, adopt, hide };
  })();

  // ── Campo de horário ─────────────────────────────────────────────────
  // O <input type="time"> continua aceitando digitação; o relógio nativo do
  // navegador dá lugar a uma lista de horários no mesmo estilo dos selects.
  const CTIME_PASSO = 15; // minutos entre as opções da lista
  const CTIME_HORARIOS = Array.from({ length: (24 * 60) / CTIME_PASSO }, (_, i) => {
    const m = i * CTIME_PASSO;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  });
  const minutos = (hhmm) => {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };

  function closeCtime(wrap, focusInput = false) {
    if (!wrap.classList.contains('open')) return;
    wrap.classList.remove('open');
    wrap.querySelector('.csel-list').hidden = true;
    wrap.querySelector('.ctime-btn').setAttribute('aria-expanded', 'false');
    if (focusInput) wrap.querySelector('input').focus();
  }

  function closeAllCtimes(except) {
    document.querySelectorAll('.ctime.open').forEach(w => { if (w !== except) closeCtime(w); });
  }

  function setCtimeActive(wrap, index) {
    const items = Array.from(wrap.querySelectorAll('.csel-option'));
    const i = Math.max(0, Math.min(index, items.length - 1));
    items.forEach(li => li.classList.remove('active'));
    items[i].classList.add('active');
    items[i].scrollIntoView({ block: 'nearest' });
  }

  function openCtime(wrap) {
    const input = wrap.querySelector('input');
    if (input.disabled || input.readOnly) return;
    closeAllCsels();
    closeAllCtimes(wrap);
    Tip.hide();
    const list = wrap.querySelector('.csel-list');
    const atual = input.value;
    // o horário digitado fora do passo também aparece, na posição certa
    const horarios = atual && !CTIME_HORARIOS.includes(atual)
      ? [...CTIME_HORARIOS, atual].sort((a, b) => minutos(a) - minutos(b))
      : CTIME_HORARIOS;
    list.innerHTML = horarios.map(h => `<li class="csel-option${h === atual ? ' selected' : ''}" role="option" data-value="${h}" aria-selected="${h === atual}"><span class="csel-text">${h}</span><span class="check">${svg(CSEL_CHECK, 14)}</span></li>`).join('');

    wrap.classList.add('open');
    list.hidden = false;
    wrap.querySelector('.ctime-btn').setAttribute('aria-expanded', 'true');
    const rect = wrap.getBoundingClientRect();
    const area = cselBoundary(wrap);
    wrap.classList.toggle('up', area.bottom - rect.bottom < 190 && rect.top - area.top > area.bottom - rect.bottom);

    // abre no horário escolhido ou no mais próximo dele (08:00 sem valor)
    const alvo = minutos(atual) ?? 8 * 60;
    let perto = 0;
    horarios.forEach((h, i) => { if (Math.abs(minutos(h) - alvo) < Math.abs(minutos(horarios[perto]) - alvo)) perto = i; });
    setCtimeActive(wrap, perto);
    const item = list.children[perto];
    list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
  }

  function pickCtime(wrap, li) {
    if (!li) return;
    const input = wrap.querySelector('input');
    input.value = li.dataset.value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    closeCtime(wrap, true);
  }

  function enhanceTime(input) {
    if (!(input instanceof HTMLInputElement) || input.type !== 'time' || input.dataset.ctime) return;
    input.dataset.ctime = '1';
    const wrap = document.createElement('div');
    wrap.className = 'ctime';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctime-btn';
    btn.tabIndex = -1; // pelo teclado, Alt+↓ no campo abre a lista
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Escolher horário');
    btn.innerHTML = svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 15);
    const list = document.createElement('ul');
    list.className = 'csel-list';
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    wrap.append(btn, list);

    btn.addEventListener('click', () => {
      if (wrap.classList.contains('open')) closeCtime(wrap, true);
      else openCtime(wrap);
    });
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => pickCtime(wrap, e.target.closest('.csel-option')));
    list.addEventListener('mousemove', (e) => {
      const li = e.target.closest('.csel-option');
      if (li && !li.classList.contains('active')) setCtimeActive(wrap, [...list.children].indexOf(li));
    });

    input.addEventListener('keydown', (e) => {
      const open = wrap.classList.contains('open');
      if (!open) {
        if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); openCtime(wrap); }
        return;
      }
      const items = Array.from(list.children);
      const active = items.findIndex(li => li.classList.contains('active'));
      if (e.key === 'ArrowDown') { e.preventDefault(); setCtimeActive(wrap, active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setCtimeActive(wrap, active - 1); }
      else if (e.key === 'Enter') { e.preventDefault(); pickCtime(wrap, items[active]); }
      else if (e.key === 'Escape' || e.key === 'Tab') closeCtime(wrap);
    });
    // digitar fecha a lista: o valor digitado vale
    input.addEventListener('input', (e) => { if (e.isTrusted) closeCtime(wrap); });
  }

  // ── Inicialização automática ─────────────────────────────────────────
  function initEnhancements() {
    document.querySelectorAll('select').forEach(enhanceSelect);
    document.querySelectorAll('input[type="time"]').forEach(enhanceTime);
    Tip.init();

    new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.target.hasAttribute && m.target.hasAttribute('title')) Tip.adopt(m.target);
          continue;
        }
        m.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.matches && node.matches('[title]')) Tip.adopt(node);
          if (node.querySelectorAll) node.querySelectorAll('[title]').forEach(Tip.adopt);
          if (node.matches && node.matches('select')) enhanceSelect(node);
          if (node.querySelectorAll) node.querySelectorAll('select').forEach(enhanceSelect);
          if (node.matches && node.matches('input[type="time"]')) enhanceTime(node);
          if (node.querySelectorAll) node.querySelectorAll('input[type="time"]').forEach(enhanceTime);
        });
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });

    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest || !e.target.closest('.csel')) closeAllCsels();
      if (!e.target.closest || !e.target.closest('.ctime')) closeAllCtimes();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllCsels(); });
    window.addEventListener('resize', () => { closeAllCsels(); closeAllCtimes(); });
    window.addEventListener('blur', () => { closeAllCsels(); closeAllCtimes(); Tip.hide(); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEnhancements);
  } else {
    initEnhancements();
  }

  return { Dialog, Toast, icons, escapeHtml, relativeTime, clockTime, copyText, send, enhance: enhanceSelect, enhanceTime, tip: Tip };
})();
