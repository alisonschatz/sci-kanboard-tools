/**
 * Expande os atalhos de modelos (ex.: ":abrir") em qualquer campo de texto
 * e atende ao menu de contexto "SCI Kanboard Tools".
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;

  const MAX_LOOKBACK = 60;

  // Janelas da própria extensão (Shadow DOM) não devem disparar expansão.
  const IGNORED_INPUT_HOST_IDS = new Set(['skt-assistant', 'skt-request-host']);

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
    if (!item) return;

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