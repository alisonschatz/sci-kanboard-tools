/**
 * Formulário guiado para modelos interativos. Abre sobre a página, em Shadow DOM,
 * e insere o texto final no campo onde o atalho foi digitado.
 */
(function () {
  'use strict';

  if (window.SCIAssistant) return;

  const Message = globalThis.SKTMessage;

  const HOST_ID = 'skt-assistant';
  const ACCESS_TYPES = ['Administrador', 'Cliente', 'Usuário adicional', 'Colaborador'];
  const LONG_LABEL_KEYS = ['comportamento', 'descri', 'motivo', 'dúvida', 'duvida', 'observa', 'testar',
    'feito', 'correç', 'cenári', 'valida', 'quest', 'impact', 'alteraç'];

  const ICONS = {
    info: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>',
    edit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
  };

  let activeHost = null;

  // Select compacto customizado (a linha de acesso usa a interface .value).
  function createMiniSelect(values, onChange) {
    const box = document.createElement('div');
    box.className = 'msel';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msel-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = `<span class="msel-label"></span><span class="msel-caret">${ICONS.chevron}</span>`;
    const list = document.createElement('ul');
    list.className = 'msel-list';
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    box.append(btn, list);

    let value = '';
    const close = (focus = false) => {
      if (list.hidden) return;
      box.classList.remove('open');
      list.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (focus) btn.focus();
    };
    const set = (v, fire = true) => {
      value = v;
      btn.querySelector('.msel-label').textContent = v;
      list.querySelectorAll('li').forEach(li => {
        const selected = li.dataset.value === v;
        li.classList.toggle('selected', selected);
        li.setAttribute('aria-selected', selected ? 'true' : 'false');
      });
      if (fire && onChange) onChange(v);
    };
    values.forEach(v => {
      const li = document.createElement('li');
      li.dataset.value = v;
      li.setAttribute('role', 'option');
      li.innerHTML = `<span></span>${ICONS.check}`;
      li.querySelector('span').textContent = v;
      li.addEventListener('click', () => { set(v); close(true); });
      list.appendChild(li);
    });

    const open = () => {
      const r = btn.getBoundingClientRect();
      list.style.minWidth = `${r.width}px`;
      list.hidden = false;
      box.classList.add('open');
      btn.setAttribute('aria-expanded', 'true');
      const lh = list.offsetHeight;
      let top = r.bottom + 4;
      if (top + lh > window.innerHeight - 8 && r.top - lh - 4 > 8) top = r.top - lh - 4;
      list.style.left = `${r.left}px`;
      list.style.top = `${top}px`;
      (list.querySelector('.selected') || list.firstElementChild)?.scrollIntoView({ block: 'nearest' });
    };
    btn.addEventListener('click', () => (list.hidden ? open() : close()));
    btn.addEventListener('keydown', (e) => {
      const i = values.indexOf(value);
      if (list.hidden && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault(); open();
      } else if (!list.hidden && e.key === 'ArrowDown') {
        e.preventDefault(); set(values[Math.min(i + 1, values.length - 1)]);
      } else if (!list.hidden && e.key === 'ArrowUp') {
        e.preventDefault(); set(values[Math.max(i - 1, 0)]);
      } else if (!list.hidden && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); close(true);
      } else if (e.key === 'Escape') {
        close(true);
      }
    });
    box.addEventListener('focusout', (e) => {
      // Clique em item da lista tem relatedTarget nulo; o próprio clique fecha.
      if (e.relatedTarget && !box.contains(e.relatedTarget)) close();
    });

    if (values.length) set(values[0], false);
    return {
      el: box,
      get value() { return value; },
      set value(v) { if (values.includes(v)) set(v, false); },
      focus() { btn.focus(); },
      close
    };
  }

  function insertTextInInput(element, text) {
    const start = element.selectionStart || 0;
    const end = element.selectionEnd || 0;
    const value = element.value || '';
    element.value = value.substring(0, start) + text + value.substring(end);
    const pos = start + text.length;
    element.setSelectionRange(pos, pos);
    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
  }

  function insertTextInRichEditor(element, text, savedRange) {
    element.focus();
    const selection = window.getSelection();
    if (!selection) return;
    if (savedRange && element.contains(savedRange.startContainer)) {
      selection.removeAllRanges();
      selection.addRange(savedRange);
    }
    if (!selection.rangeCount) return;
    if (!document.execCommand('insertText', false, text)) {
      const range = selection.getRangeAt(0);
      const node = document.createTextNode(text);
      range.deleteContents();
      range.insertNode(node);
      const after = document.createRange();
      after.setStartAfter(node);
      after.collapse(true);
      selection.removeAllRanges();
      selection.addRange(after);
    }
    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
  }

  const isLongLabel = (label) => LONG_LABEL_KEYS.some(k => label.toLowerCase().includes(k));
  const hasEvidenceSection = (template) => /^\s{0,3}#{1,3}\s+.*evid[êe]ncia/im.test(template || '');

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str == null ? '' : String(str);
    return div.innerHTML;
  }

  const STYLES = `
    :host { all: initial; }
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background-color: #cdd5e1; border: 3px solid transparent; border-radius: 999px; background-clip: padding-box; }
    ::-webkit-scrollbar-thumb:hover { background-color: #a9b4c7; }
    @supports not selector(::-webkit-scrollbar) { * { scrollbar-width: thin; scrollbar-color: #cdd5e1 transparent; } }
    * { box-sizing: border-box; }
    .overlay {
      position: fixed; inset: 0; z-index: 2147483647;
      display: flex; align-items: center; justify-content: center; padding: 16px;
      background: rgba(15, 23, 42, 0.5); backdrop-filter: blur(2px);
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
      animation: fade .15s ease;
    }
    @keyframes fade { from { opacity: 0; } }
    @keyframes rise { from { opacity: 0; transform: translateY(10px) scale(.98); } }
    .modal {
      width: 660px; max-width: 100%; max-height: 92vh; display: flex; flex-direction: column;
      background: #fff; border-radius: 14px; overflow: hidden; color: #1f2a44;
      box-shadow: 0 24px 64px rgba(15, 23, 42, .35); animation: rise .2s ease;
    }
    .header { display: flex; align-items: flex-start; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid #e8ecf3; }
    .header-text { flex: 1; min-width: 0; }
    .header h2 { margin: 0; font-size: 16px; font-weight: 700; color: #1f2a44; }
    .header p { margin: 3px 0 0; font-size: 12.5px; color: #64708a; }
    .trigger { font-family: Consolas, 'SFMono-Regular', monospace; font-size: 12px; font-weight: 600;
      color: #38486c; background: #eef3fb; border: 1px solid #d6e0f0; padding: 3px 8px; border-radius: 6px; }
    .icon-btn { position: relative; border: 0; background: transparent; color: #64708a; cursor: pointer; padding: 4px; border-radius: 6px; display: inline-flex; }
    .icon-btn:hover { background: #f1f4f9; color: #1f2a44; }
    [data-tip]:hover::after, [data-tip]:focus-visible::after {
      content: attr(data-tip); position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
      width: max-content; max-width: 200px; padding: 6px 10px; background: #1f2a44; color: #fff; border-radius: 7px;
      box-shadow: 0 8px 20px rgba(15, 23, 42, .25); font-size: 12px; font-weight: 400; line-height: 1.4;
      white-space: normal; text-align: center; pointer-events: none; z-index: 20;
    }
    .progress { height: 3px; background: #eef1f6; }
    .progress > span { display: block; height: 100%; width: 0; background: #2e7d32; transition: width .2s ease; }
    .body { padding: 18px 22px; overflow-y: auto; flex: 1; }
    .notice { display: flex; gap: 10px; align-items: flex-start; background: #fff8eb; border: 1px solid #f5dfb0;
      color: #7a5310; font-size: 12.5px; line-height: 1.45; border-radius: 10px; padding: 10px 12px; margin-bottom: 18px; }
    .notice svg { flex-shrink: 0; margin-top: 1px; }
    .section { margin-bottom: 20px; }
    .section:last-child { margin-bottom: 0; }
    .section-title { margin: 0 0 10px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #7b88a3; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
    .field { min-width: 0; }
    .field.full { grid-column: 1 / -1; }
    .field > label { display: flex; align-items: baseline; gap: 6px; font-size: 12.5px; font-weight: 600; color: #2b3a5c; margin-bottom: 5px; }
    .req { color: #c62828; }
    .hint { font-weight: 400; font-size: 11.5px; color: #8a96ad; }
    input, textarea, select { font: inherit; }
    .field input, .field textarea, .access-row .msel-btn, .access-row input {
      width: 100%; padding: 9px 11px; font-size: 13px; color: #1f2a44; background: #fff;
      border: 1px solid #d5dbe6; border-radius: 8px; outline: none; transition: border-color .15s, box-shadow .15s;
    }
    .field input:focus, .field textarea:focus, .access-row .msel-btn:focus, .access-row input:focus {
      border-color: #38486c; box-shadow: 0 0 0 3px rgba(56, 72, 108, .12);
    }
    .field textarea { resize: none; min-height: 40px; line-height: 1.5; overflow: hidden; }
    .field.invalid input, .field.invalid textarea, .field.invalid .access-row input { border-color: #c62828; box-shadow: 0 0 0 3px rgba(198, 40, 40, .1); }
    .field .error { display: none; margin-top: 5px; font-size: 11.5px; color: #c62828; }
    .field.invalid .error { display: block; }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill { padding: 7px 14px; border-radius: 999px; border: 1px solid #d5dbe6; background: #fff; color: #2b3a5c;
      font-size: 12.5px; font-weight: 600; cursor: pointer; transition: all .15s; }
    .pill:hover { border-color: #38486c; }
    .pill.selected { background: #38486c; border-color: #38486c; color: #fff; }
    .field.invalid .pill { border-color: #e7a5a5; }
    .access-rows { display: flex; flex-direction: column; gap: 8px; margin-bottom: 8px; }
    .access-row { display: flex; gap: 8px; align-items: center; }
    .access-row .msel { flex: 0 0 160px; }
    .access-row .icon-btn:disabled { opacity: .35; cursor: not-allowed; background: transparent; }
    .msel { position: relative; }
    .msel-btn { display: flex; align-items: center; justify-content: space-between; gap: 6px; cursor: pointer; }
    .msel-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .msel-caret { display: inline-flex; flex-shrink: 0; color: #7b88a3; transition: transform .15s; }
    .msel.open .msel-caret { transform: rotate(180deg); }
    .msel.open .msel-btn { border-color: #38486c; box-shadow: 0 0 0 3px rgba(56, 72, 108, .12); }
    .msel-list {
      position: fixed; z-index: 30; margin: 0; padding: 4px; list-style: none;
      max-height: 180px; overflow-y: auto; background: #fff; border: 1px solid #d5dbe6;
      border-radius: 8px; box-shadow: 0 4px 16px rgba(15, 23, 42, .12);
    }
    .msel-list li {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 7px 9px; border-radius: 6px; font-size: 13px; color: #1f2a44; cursor: pointer;
    }
    .msel-list li:hover { background: #f1f4f9; }
    .msel-list li.selected { color: #38486c; font-weight: 600; }
    .msel-list li svg { visibility: hidden; flex-shrink: 0; }
    .msel-list li.selected svg { visibility: visible; }
    .link-btn { border: 0; background: transparent; color: #38486c; font-size: 12.5px; font-weight: 600; cursor: pointer; padding: 4px 2px; }
    .link-btn:hover { text-decoration: underline; }
    .preview { white-space: pre-wrap; margin: 0; font-family: Consolas, 'SFMono-Regular', monospace; font-size: 12.5px; line-height: 1.55;
      background: #f7f9fc; border: 1px solid #e3e8f0; border-radius: 10px; padding: 14px; color: #1f2a44; }
    .footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 22px;
      border-top: 1px solid #e8ecf3; background: #fafbfd; }
    .footer-info { font-size: 12px; color: #7b88a3; }
    .footer-info.error { color: #c62828; font-weight: 600; }
    kbd { font-family: inherit; font-size: 11px; background: #fff; border: 1px solid #d5dbe6; border-bottom-width: 2px; border-radius: 4px; padding: 0 5px; }
    .actions { display: flex; gap: 8px; flex-shrink: 0; }
    .btn { display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: 8px; font-size: 13px; font-weight: 600;
      cursor: pointer; border: 1px solid transparent; transition: background .15s, border-color .15s; }
    .btn-secondary { background: #fff; border-color: #d5dbe6; color: #2b3a5c; }
    .btn-secondary:hover { background: #f1f4f9; }
    .btn-primary { background: #38486c; color: #fff; }
    .btn-primary:hover { background: #2a3652; }
    .btn-danger { background: #c62828; color: #fff; }
    .btn-danger:hover { background: #a61f1f; }
    [hidden] { display: none !important; }
    @media (max-width: 560px) { .grid { grid-template-columns: 1fr; } .access-row .msel { flex-basis: 120px; } }
  `;

  function openAssistant(snippet, target, userInfo) {
    if (activeHost) closeAssistant();

    const sel = window.getSelection();
    const savedRange = target.type === 'rich' && sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;

    const fields = SCIUtils.extractEditableFields(snippet.replace);
    const baseTemplate = SCIUtils.parseTemplate(snippet.replace, userInfo || {});

    const sections = [];
    fields.forEach(field => {
      const key = field.section || '';
      let bucket = sections.find(s => s.key === key);
      if (!bucket) sections.push(bucket = { key, fields: [] });
      bucket.fields.push(field);
    });

    const host = document.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${STYLES}</style>
      <div class="overlay" part="overlay">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="title">
          <div class="header">
            <div class="header-text">
              <h2 id="title">${escapeHtml(snippet.name)}</h2>
              <p>O texto será inserido onde você digitou o atalho.</p>
            </div>
            <span class="trigger">${escapeHtml(snippet.trigger)}</span>
            <button class="icon-btn" id="close" type="button" aria-label="Fechar">${ICONS.close}</button>
          </div>
          <div class="progress" id="progressBar" hidden><span></span></div>
          <div class="body">
            <div id="form"></div>
            <pre class="preview" id="preview" hidden></pre>
          </div>
          <div class="footer">
            <span class="footer-info" id="footerInfo"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> para inserir · <kbd>Esc</kbd> para fechar</span>
            <div class="actions" id="mainActions">
              <button class="btn btn-secondary" id="togglePreview" type="button">${ICONS.eye}<span>Pré-visualizar</span></button>
              <button class="btn btn-primary" id="insert" type="button">Inserir texto</button>
            </div>
            <div class="actions" id="discardActions" hidden>
              <button class="btn btn-secondary" id="keepEditing" type="button">Continuar editando</button>
              <button class="btn btn-danger" id="discard" type="button">Descartar</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const $ = (id) => shadow.getElementById(id);
    const form = $('form');
    const controllers = {};

    if (hasEvidenceSection(snippet.replace)) {
      const notice = document.createElement('div');
      notice.className = 'notice';
      notice.innerHTML = `${ICONS.info}<span>Anexe ao card os prints ou o vídeo que comprovam o cenário.</span>`;
      form.appendChild(notice);
    }

    sections.forEach(section => {
      const sectionEl = document.createElement('div');
      sectionEl.className = 'section';
      if (section.key) {
        const title = document.createElement('p');
        title.className = 'section-title';
        title.textContent = section.key;
        sectionEl.appendChild(title);
      }
      const grid = document.createElement('div');
      grid.className = 'grid';

      section.fields.forEach(field => {
        const wrapper = document.createElement('div');
        const isBlock = field.type === 'block';
        const full = isBlock || field.type === 'access' || field.type === 'select' || isLongLabel(field.label);
        wrapper.className = 'field' + (full ? ' full' : '');

        const redundant = isBlock && field.section &&
          field.label.trim().toLowerCase() === field.section.trim().toLowerCase();
        const displayLabel = redundant ? (field.bulletStyle === 'numbered' ? 'Passos' : 'Itens') : field.label;

        const label = document.createElement('label');
        label.innerHTML = `${escapeHtml(displayLabel)}${field.required ? '<span class="req">*</span>' : ''}` +
          (isBlock ? '<span class="hint">um item por linha</span>' : '') +
          (field.type === 'access' ? '<span class="hint">apenas os preenchidos entram no texto</span>' : '');
        wrapper.appendChild(label);

        const clearInvalid = () => { wrapper.classList.remove('invalid'); updateProgress(); };

        if (field.type === 'select') {
          const group = document.createElement('div');
          group.className = 'pills';
          group.setAttribute('role', 'radiogroup');
          let selected = field.currentValue || '';
          const buttons = field.options.map(opt => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pill' + (opt === selected ? ' selected' : '');
            btn.textContent = opt;
            btn.setAttribute('role', 'radio');
            btn.addEventListener('click', () => {
              selected = selected === opt && !field.required ? '' : opt;
              buttons.forEach(b => b.classList.toggle('selected', b.textContent === selected));
              clearInvalid();
            });
            group.appendChild(btn);
            return btn;
          });
          wrapper.appendChild(group);
          controllers[field.label] = { getValue: () => selected, focus: () => buttons[0]?.focus(), wrapper };
        } else if (field.type === 'access') {
          const rowsEl = document.createElement('div');
          rowsEl.className = 'access-rows';
          const rows = [];
          const refresh = () => rows.forEach(r => { r.remove.disabled = rows.length <= 1; });

          const addRow = (focus) => {
            const row = document.createElement('div');
            row.className = 'access-row';
            const type = createMiniSelect(ACCESS_TYPES, clearInvalid);
            const next = ACCESS_TYPES.find(t => !rows.some(r => r.type.value === t));
            if (next) type.value = next;
            const value = document.createElement('input');
            value.type = 'text';
            value.placeholder = 'Usuário de acesso';
            value.addEventListener('input', clearInvalid);
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'icon-btn';
            remove.setAttribute('data-tip', 'Remover acesso');
            remove.setAttribute('aria-label', 'Remover acesso');
            remove.innerHTML = ICONS.trash;
            remove.addEventListener('click', () => {
              if (rows.length <= 1) return;
              row.remove();
              rows.splice(rows.findIndex(r => r.row === row), 1);
              refresh();
              updateProgress();
            });
            row.append(type.el, value, remove);
            rowsEl.appendChild(row);
            rows.push({ row, type, value, remove });
            refresh();
            if (focus) value.focus();
          };

          const add = document.createElement('button');
          add.type = 'button';
          add.className = 'link-btn';
          add.textContent = '+ Adicionar acesso';
          add.addEventListener('click', () => addRow(true));
          wrapper.append(rowsEl, add);
          addRow(false);
          controllers[field.label] = {
            getValue: () => rows.map(r => ({ type: r.type.value, value: r.value.value })),
            focus: () => rows[0]?.value.focus(),
            wrapper
          };
        } else {
          const useTextarea = isBlock || isLongLabel(field.label);
          const input = document.createElement(useTextarea ? 'textarea' : 'input');
          if (!useTextarea) input.type = 'text';
          input.placeholder = field.placeholder || '';
          if (useTextarea) {
            input.rows = isBlock ? 3 : 2;
            input.addEventListener('input', () => autoGrow(input));
          }
          input.addEventListener('input', clearInvalid);
          wrapper.appendChild(input);
          controllers[field.label] = { getValue: () => input.value, focus: () => input.focus(), wrapper };
        }

        if (field.required) {
          const err = document.createElement('div');
          err.className = 'error';
          err.textContent = field.type === 'access' ? 'Informe pelo menos um acesso.' :
            field.type === 'select' ? 'Selecione uma opção.' : 'Campo obrigatório.';
          wrapper.appendChild(err);
        }
        grid.appendChild(wrapper);
      });

      sectionEl.appendChild(grid);
      form.appendChild(sectionEl);
    });

    const collectValues = () => {
      const values = {};
      Object.entries(controllers).forEach(([label, c]) => { values[label] = c.getValue(); });
      return values;
    };
    const isFilled = (field, val) => field.type === 'access'
      ? Array.isArray(val) && val.some(e => e.value && e.value.trim())
      : String(val || '').trim().length > 0;

    const required = fields.filter(f => f.required && controllers[f.label]);
    const progressBar = $('progressBar');
    progressBar.hidden = required.length === 0;
    function updateProgress() {
      if (!required.length) return;
      const values = collectValues();
      const done = required.filter(f => isFilled(f, values[f.label])).length;
      progressBar.firstElementChild.style.width = `${Math.round((done / required.length) * 100)}%`;
    }

    const isDirty = () => {
      const values = collectValues();
      return fields.some(f => f.type !== 'select' && isFilled(f, values[f.label]));
    };

    const buildText = () => SCIUtils.parseTemplate(
      SCIUtils.applyFieldValues(baseTemplate, fields, collectValues()), userInfo || {}
    );

    const footerInfo = $('footerInfo');
    const defaultInfo = footerInfo.innerHTML;
    const setInfo = (html, isError) => {
      footerInfo.innerHTML = html;
      footerInfo.classList.toggle('error', !!isError);
    };

    const showDiscardPrompt = (show) => {
      $('mainActions').hidden = show;
      $('discardActions').hidden = !show;
      setInfo(show ? 'Descartar o que foi preenchido?' : defaultInfo, false);
      if (show) $('keepEditing').focus();
    };

    const requestClose = () => {
      if (!$('discardActions').hidden) return closeAssistant();
      if (isDirty()) return showDiscardPrompt(true);
      closeAssistant();
    };

    const doInsert = () => {
      const values = collectValues();
      let firstInvalid = null;
      required.forEach(field => {
        const ctrl = controllers[field.label];
        const ok = isFilled(field, values[field.label]);
        ctrl.wrapper.classList.toggle('invalid', !ok);
        if (!ok && !firstInvalid) firstInvalid = ctrl;
      });
      if (firstInvalid) {
        if (!$('preview').hidden) togglePreview();
        setInfo('Preencha os campos obrigatórios destacados.', true);
        firstInvalid.focus();
        return;
      }

      const text = buildText();
      if (target.type === 'input') insertTextInInput(target.element, text);
      else insertTextInRichEditor(target.element, text, savedRange);
      try { chrome.runtime.sendMessage({ action: Message.snippetsLog, trigger: snippet.trigger }); } catch (e) { /* extensão recarregada */ }
      closeAssistant();
    };

    const togglePreview = () => {
      const preview = $('preview');
      const showing = preview.hidden;
      if (showing) preview.textContent = buildText();
      preview.hidden = !showing;
      form.hidden = showing;
      $('togglePreview').innerHTML = showing
        ? `${ICONS.edit}<span>Voltar à edição</span>`
        : `${ICONS.eye}<span>Pré-visualizar</span>`;
    };

    $('close').addEventListener('click', requestClose);
    $('insert').addEventListener('click', doInsert);
    $('togglePreview').addEventListener('click', togglePreview);
    $('keepEditing').addEventListener('click', () => showDiscardPrompt(false));
    $('discard').addEventListener('click', closeAssistant);

    const overlay = shadow.querySelector('.overlay');
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) requestClose(); });
    const closeMsels = (except) => shadow.querySelectorAll('.msel.open').forEach(m => {
      if (m === except) return;
      m.classList.remove('open');
      m.querySelector('.msel-list').hidden = true;
      m.querySelector('.msel-btn').setAttribute('aria-expanded', 'false');
    });
    shadow.addEventListener('pointerdown', (e) => {
      if (!e.target.closest || !e.target.closest('.msel')) closeMsels();
    });
    shadow.querySelector('.body').addEventListener('scroll', () => closeMsels());

    host.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doInsert(); }
    });

    // Impede que atalhos de teclado e cliques da página reajam ao formulário.
    const stop = (e) => e.stopPropagation();
    ['keydown', 'keyup', 'keypress', 'input', 'beforeinput', 'click', 'mousedown', 'mouseup']
      .forEach(type => host.addEventListener(type, stop));

    document.body.appendChild(host);
    activeHost = host;
    shadow.querySelectorAll('textarea').forEach(autoGrow);
    updateProgress();
    setTimeout(() => form.querySelector('input, textarea, button')?.focus(), 50);
  }

  function closeAssistant() {
    if (!activeHost) return;
    activeHost.remove();
    activeHost = null;
  }

  window.SCIAssistant = { open: openAssistant, close: closeAssistant };
})();
