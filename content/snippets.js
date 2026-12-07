/**
 * Expande os atalhos de modelos (ex.: ":abrir") em qualquer campo de texto
 * e atende ao menu de contexto "SCI Kanboard Tools".
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;

  const MAX_LOOKBACK = 60;

  // Janelas da própria extensão (Shadow DOM) não devem disparar expansão.
  const IGNORED_INPUT_HOST_IDS = new Set(['skt-assistant', 'skt-request-host', 'skt-suggest']);

  let catalogCache = [];
  let libraryCache = null;
  let snippetCache = [];
  let userInfoCache = { name: '', role: '', sector: '' };
  let isExpanding = false;

  // Campo em foco quando o menu de contexto foi aberto.
  let lastContextMenuTarget = null;

  function publishSnippets() {
    snippetCache = globalThis.SCILibrary
      ? SCILibrary.resolve(catalogCache, libraryCache)
      : (catalogCache || []);
  }

  async function loadData() {
    try {
      const storage = await chrome.storage.local.get(['teamSnippets', 'snippetLibrary', 'userInfo']);
      catalogCache = storage.teamSnippets || [];
      libraryCache = storage.snippetLibrary || null;
      userInfoCache = storage.userInfo || { name: '', role: '', sector: '' };
      publishSnippets();
    } catch (err) {
      SCIUtils.log('error', 'Não foi possível carregar os modelos.', err);
    }
  }

  loadData();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.teamSnippets) catalogCache = changes.teamSnippets.newValue || [];
    if (changes.snippetLibrary) libraryCache = changes.snippetLibrary.newValue || null;
    if (changes.teamSnippets || changes.snippetLibrary) publishSnippets();
    if (changes.userInfo) {
      userInfoCache = changes.userInfo.newValue || { name: '', role: '', sector: '' };
    }
  });

  function getActiveTextElement() {
    const active = document.activeElement;
    if (!active) return null;

    if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') {
      return { element: active, type: 'input' };
    }

    if (active.isContentEditable || active.getAttribute('role') === 'textbox') {
      return { element: active, type: 'rich' };
    }

    const editableParent = active.closest('[contenteditable="true"]');
    if (editableParent) {
      return { element: editableParent, type: 'rich' };
    }

    return null;
  }

  function getTextBeforeCursor(target) {
    if (target.type === 'input') {
      const el = target.element;
      const pos = el.selectionStart ?? (el.value || '').length;
      const value = el.value || '';
      return value.substring(Math.max(0, pos - MAX_LOOKBACK), pos);
    }

    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return '';
    const range = selection.getRangeAt(0);
    if (!range.collapsed) return '';

    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return '';

    const offset = range.startOffset;
    const text = node.textContent || '';
    return text.substring(Math.max(0, offset - MAX_LOOKBACK), offset);
  }

  function replaceInInput(element, shortcut, text) {
    const start = element.selectionStart || 0;
    const end = element.selectionEnd || 0;
    const value = element.value || '';

    if (start < shortcut.length) return false;

    const before = value.substring(0, start - shortcut.length);
    const after = value.substring(end);

    element.value = before + text + after;
    const newPos = before.length + text.length;
    element.setSelectionRange(newPos, newPos);

    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

    return true;
  }

  function replaceInRichEditor(element, shortcut, text) {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return false;

    const range = selection.getRangeAt(0);
    const textNode = range.startContainer;

    for (let i = 0; i < shortcut.length; i++) {
      document.execCommand('delete', false, null);
    }

    const success = document.execCommand('insertText', false, text);

    if (!success) {
      try {
        const newRange = document.createRange();
        const newTextNode = document.createTextNode(text);

        if (textNode.nodeType === Node.TEXT_NODE) {
          const offset = range.startOffset;
          const nodeText = textNode.textContent;
          const beforeText = nodeText.substring(0, offset - shortcut.length);
          const afterText = nodeText.substring(offset);

          textNode.textContent = beforeText;
          const insertedNode = textNode.parentNode.insertBefore(newTextNode, textNode.nextSibling);
          const afterNode = document.createTextNode(afterText);
          textNode.parentNode.insertBefore(afterNode, insertedNode.nextSibling);

          newRange.setStartAfter(insertedNode);
          newRange.collapse(true);
          selection.removeAllRanges();
          selection.addRange(newRange);
        }
      } catch (domErr) {
        SCIUtils.log('error', 'Não foi possível inserir o texto neste editor.', domErr);
        return false;
      }
    }

    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    return true;
  }

  /** Insere o texto; `shortcut` é o atalho a remover (vazio pelo menu de contexto). */
  function expandSnippet(target, shortcut, text, triggerForLog = shortcut) {
    isExpanding = true;
    try {
      const success = target.type === 'input'
        ? replaceInInput(target.element, shortcut, text)
        : replaceInRichEditor(target.element, shortcut, text);

      if (success) {
        try {
          chrome.runtime.sendMessage({ action: Message.snippetsLog, trigger: triggerForLog });
        } catch (e) {}
      }

      return success;
    } finally {
      isExpanding = false;
    }
  }

  function removeTrigger(target, shortcut) {
    isExpanding = true;
    try {
      if (target.type === 'input') {
        return replaceInInput(target.element, shortcut, '');
      } else {
        return replaceInRichEditor(target.element, shortcut, '');
      }
    } finally {
      isExpanding = false;
    }
  }

  function handleInput(e) {
    if (isExpanding) return;
    if (e.isComposing) return;
    if (!snippetCache.length) return;

    if (e.target && IGNORED_INPUT_HOST_IDS.has(e.target.id)) return;

    const target = getActiveTextElement();
    if (!target) return;

    const textBeforeCursor = getTextBeforeCursor(target);
    if (!textBeforeCursor) return;

    const item = snippetCache
      .filter(entry => entry.trigger && textBeforeCursor.endsWith(entry.trigger))
      .sort((a, b) => b.trigger.length - a.trigger.length)[0];
    if (!item) { Suggest.update(target, textBeforeCursor); return; }
    Suggest.close();

    if (wantsForm(item)) {
      void openInteractive(item, target, item.trigger);
      return;
    }
    expandSnippet(target, item.trigger, SCIUtils.parseTemplate(item.replace, userInfoCache));
  }

  document.addEventListener('contextmenu', () => {
    lastContextMenuTarget = getActiveTextElement();
  }, true);

  function insertSnippetFromContextMenu(trigger) {
    const item = snippetCache.find(s => s.trigger === trigger);
    if (!item) return;
    const target = (lastContextMenuTarget && document.contains(lastContextMenuTarget.element))
      ? lastContextMenuTarget
      : getActiveTextElement();

    if (!target) return;

    if (wantsForm(item)) {
      void openInteractive(item, target, '');
      return;
    }

    const processedText = SCIUtils.parseTemplate(item.replace, userInfoCache);
    expandSnippet(target, '', processedText, item.trigger);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === Message.snippetsInsert) {
      insertSnippetFromContextMenu(message.trigger);
    }
  });

  document.addEventListener('input', handleInput, true);

  /** Aplica o modelo escolhido na lista: troca o ":texto" digitado pelo modelo. */
  function applyFromSuggest(item, target, typed) {
    if (wantsForm(item)) { void openInteractive(item, target, typed); return; }
    expandSnippet(target, typed, SCIUtils.parseTemplate(item.replace, userInfoCache), item.trigger);
  }

  // ── Lista de modelos ao digitar ":" ─────────────────────────────────────
  // Aparece junto do cursor, filtrada pelo que vem depois dos dois-pontos.
  // Enter ou Tab insere, setas escolhem, Esc fecha.
  const Suggest = (() => {
    const MAX = 6;
    let host = null;
    let root = null;
    let state = null; // { target, typed, items, index }
    const fold = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function ensureHost() {
      if (host && document.contains(host)) return;
      host = document.createElement('div');
      host.id = 'skt-suggest';
      host.style.cssText = 'position:fixed;z-index:2147483646;left:0;top:0;display:none';
      root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        .box{width:320px;max-width:calc(100vw - 16px);background:#fff;border:1px solid #d5dbe6;border-radius:10px;box-shadow:0 10px 28px rgba(15,23,42,.16);padding:4px;font:13px/1.35 'Segoe UI',-apple-system,Roboto,Arial,sans-serif;color:#1f2a44}
        .opt{display:flex;align-items:center;gap:10px;width:100%;min-height:36px;padding:0 10px;border:0;border-radius:7px;background:none;font:inherit;font-weight:600;color:inherit;text-align:left;cursor:pointer}
        .opt[aria-selected="true"]{background:#eef3fb}
        .name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .kind{font-size:11px;font-weight:600;color:#5d6a85}
        .trg{font:600 12px Consolas,Menlo,monospace;color:#5d6a85}
        .opt[aria-selected="true"] .trg{color:#38486c}
        .foot{margin:2px 0 0;padding:6px 10px 4px;border-top:1px solid #eef1f6;font-size:11.5px;color:#5d6a85}
      </style><div class="box" role="listbox" aria-label="Modelos de texto"></div>`;
      root.addEventListener('mousedown', (e) => e.preventDefault()); // mantém o foco no campo
      root.addEventListener('click', (e) => {
        const opt = e.target.closest('.opt');
        if (opt && state) choose(Number(opt.dataset.i));
      });
      document.documentElement.appendChild(host);
    }

    /** Posição do cursor (canto inferior) num textarea/input, por um espelho invisível. */
    function caretRect(el) {
      if (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT') {
        const sel = window.getSelection();
        if (!sel?.rangeCount) return null;
        const r = sel.getRangeAt(0).cloneRange();
        r.collapse(true);
        const rect = r.getClientRects()[0] || r.getBoundingClientRect();
        return rect && (rect.width || rect.height || rect.left) ? rect : el.getBoundingClientRect();
      }
      const cs = getComputedStyle(el);
      const mirror = document.createElement('div');
      ['boxSizing', 'width', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight',
        'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'textIndent', 'wordSpacing', 'tabSize'].forEach((k) => { mirror.style[k] = cs[k]; });
      mirror.style.position = 'absolute';
      mirror.style.visibility = 'hidden';
      mirror.style.whiteSpace = el.tagName === 'TEXTAREA' ? 'pre-wrap' : 'pre';
      mirror.style.overflowWrap = 'break-word';
      mirror.style.top = '0';
      mirror.style.left = '-9999px';
      mirror.textContent = (el.value || '').slice(0, el.selectionStart ?? 0);
      const mark = document.createElement('span');
      mark.textContent = '\u200b';
      mirror.appendChild(mark);
      document.body.appendChild(mirror);
      const box = el.getBoundingClientRect();
      const top = box.top + mark.offsetTop - el.scrollTop;
      const left = box.left + mark.offsetLeft - el.scrollLeft;
      const h = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
      mirror.remove();
      return { left: Math.min(left, box.right - 20), top, bottom: Math.min(top + h, box.bottom), height: h };
    }

    function render() {
      ensureHost();
      const box = root.querySelector('.box');
      box.innerHTML = state.items.map((it, i) => `<button type="button" class="opt" role="option" data-i="${i}" aria-selected="${i === state.index}">
          <span class="name">${escapeHtml(it.name || it.trigger)}</span>${wantsForm(it) ? '<span class="kind">formulário</span>' : ''}<span class="trg">${escapeHtml(it.trigger)}</span></button>`).join('')
        + '<p class="foot">Enter insere · Esc fecha</p>';
      const rect = caretRect(state.target.element);
      if (!rect) return close();
      host.style.display = 'block';
      const w = box.offsetWidth;
      const hBox = box.offsetHeight;
      let left = Math.max(8, Math.min(rect.left, innerWidth - w - 8));
      let top = rect.bottom + 6;
      if (top + hBox > innerHeight - 8) top = Math.max(8, rect.top - hBox - 6);
      host.style.left = `${left}px`;
      host.style.top = `${top}px`;
    }

    function update(target, textBefore) {
      const el = target.element;
      if (el.tagName === 'INPUT' && !['text', 'search', ''].includes(el.type)) return close();
      const m = /(?:^|[\s(])(:[\p{L}\d_-]{0,24})$/u.exec(textBefore);
      if (!m) return close();
      const typed = m[1];
      const q = fold(typed.slice(1));
      const items = snippetCache
        .filter((s) => s.trigger && (fold(s.trigger).startsWith(fold(typed)) || (q && fold(s.name).includes(q))))
        .sort((a, b) => Number(fold(b.trigger).startsWith(fold(typed))) - Number(fold(a.trigger).startsWith(fold(typed)))
          || String(a.name || a.trigger).localeCompare(String(b.name || b.trigger), 'pt-BR'))
        .slice(0, MAX);
      if (!items.length) return close();
      state = { target, typed, items, index: 0 };
      render();
    }

    function choose(i) {
      const s = state;
      close();
      if (!s?.items[i]) return;
      s.target.element.focus();
      applyFromSuggest(s.items[i], s.target, s.typed);
    }

    function close() {
      state = null;
      if (host) host.style.display = 'none';
    }

    document.addEventListener('keydown', (e) => {
      if (!state || e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const n = state.items.length;
        state.index = (state.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        render();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        choose(state.index);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }, true);
    document.addEventListener('focusout', () => setTimeout(() => { if (state && document.activeElement !== state.target.element) close(); }, 0), true);
    window.addEventListener('scroll', () => { if (state) render(); }, true);

    return { update, close };
  })();

  /** Formulário só quando o modelo pede e o texto realmente tem campos. */
  function wantsForm(item) {
    return item.interactive === true && SCIUtils.extractEditableFields(item.replace || '').length > 0;
  }

  async function openInteractive(item, target, shortcut) {
    if (!window.SCIAssistant) {
      let response = null;
      try {
        response = await chrome.runtime.sendMessage({ action: Message.snippetsPrepareAssistant });
      } catch (e) {
        return;
      }
      if (!response?.ok || !window.SCIAssistant) return;
    }
    if (shortcut) removeTrigger(target, shortcut);
    window.SCIAssistant.open(item, target, userInfoCache);
  }
})();