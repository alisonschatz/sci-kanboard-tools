/**
 * Tela de modelos: lista e editor. Os modelos são da pessoa (snippetLibrary);
 * a assinatura é fixa e só entra ou não em cada um.
 */

const FIELD_KIND = { line: 'Texto', select: 'Escolha', block: 'Lista', access: 'Acessos' };
const FIELD_WRAP = { name: 'wrapName', trigger: 'wrapTrigger', body: 'wrapBody' };

const ICON_FORM = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>';
const ICON_TEXT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>';

const LEAD = {
  list: 'Textos que entram no card pelo atalho. Valem só para você e acompanham a sua conta.',
  edit: 'O atalho insere o texto no card.',
  new: 'O texto começa com um exemplo de campo de formulário.'
};

export async function initLibrary({ $, Dialog, Toast, relativeTime, onChange }) {
  let library = SCILibrary.empty();
  let usage = {};
  let editing = null;
  let baseline = '';

  const data = await chrome.storage.local.get(['snippetLibrary', 'usageStats']);
  library = SCILibrary.normalize(data.snippetLibrary);
  usage = data.usageStats || {};

  bind();
  showList();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.snippetLibrary) library = SCILibrary.normalize(changes.snippetLibrary.newValue);
    if (changes.usageStats) usage = changes.usageStats.newValue || {};
    if (changes.snippetLibrary && onChange) onChange();
    if (!editing && (changes.snippetLibrary || changes.usageStats)) renderList();
  });

  function bind() {
    $('newSnippet').addEventListener('click', () => openEditor({ kind: 'new' }));
    $('librarySearch').addEventListener('input', renderRows);
    $('libraryEditor').addEventListener('submit', (e) => {
      e.preventDefault();
      saveEditor();
    });
    $('libraryEditor').addEventListener('input', () => {
      clearError();
      updateTriggerHint();
      refreshPreview();
    });
    $('libraryEditor').addEventListener('change', refreshPreview);
    $('libraryEditor').addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelEditor();
      }
    });
    $('snipName').addEventListener('blur', () => {
      if ($('snipTrigger').value.trim()) return;
      const suggested = SCILibrary.suggestFromName($('snipName').value);
      if (!suggested) return;
      $('snipTrigger').value = suggested;
      updateTriggerHint();
    });
    $('snipTrigger').addEventListener('blur', () => {
      const normalized = SCILibrary.normalizeTrigger($('snipTrigger').value);
      if (normalized) $('snipTrigger').value = normalized;
      updateTriggerHint();
    });
    $('editorCancel').addEventListener('click', cancelEditor);
    $('editorSave').addEventListener('click', saveEditor);
    $('libraryEditor').querySelectorAll('[data-insert]').forEach(btn => {
      btn.addEventListener('click', () => insertToken(btn.dataset.insert));
    });
    $('libraryRows').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const host = btn.closest('[data-key]');
      const row = allRows().find(item => item.id === host.dataset.key);
      if (row) handleAction(btn.dataset.action, row);
    });
    $('resetUsage').addEventListener('click', resetUsage);
    $('libraryRows').addEventListener('click', (e) => {
      if (e.target.closest('[data-create]')) openEditor({ kind: 'new' });
    });
  }

  function allRows() {
    return SCILibrary.entries(library);
  }

  function renderList() {
    const total = allRows().length;
    // sem modelos, só o convite para criar o primeiro
    $('libraryToolbar').hidden = total < 2;
    $('libraryFoot').hidden = total === 0;
    $('newSnippet').hidden = total === 0;
    $('libraryCount').textContent = `${total} ${total === 1 ? 'modelo' : 'modelos'}`;
    $('resetUsage').hidden = !Object.keys(usage).some(key => key !== '_lastUsed' && usage[key] > 0);
    renderRows();
  }

  function renderRows() {
    const query = $('librarySearch').value.trim();
    const folded = fold(query);
    const all = allRows();
    const rows = all.filter(row => !folded || fold(`${row.name} ${row.trigger}`).includes(folded));
    const host = $('libraryRows');
    host.innerHTML = '';
    if (!all.length) {
      host.innerHTML = `<div class="library-empty first">
        <strong>Nenhum modelo criado</strong>
        <p>Um modelo guarda um texto que você repete nos cards. No Kanboard, o atalho dele (como <code>:retorno</code>) insere o texto, e os campos marcados viram um formulário para preencher.</p>
        <button type="button" class="btn btn-primary" data-create>Criar o primeiro modelo</button>
      </div>`;
      return;
    }
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent = `Nenhum modelo corresponde a “${query}”.`;
      host.appendChild(empty);
      return;
    }
    rows.forEach(row => host.appendChild(renderRow(row)));
  }

  function renderRow(row) {
    const article = document.createElement('article');
    article.className = 'model-row';
    article.dataset.key = row.id;

    const icon = document.createElement('span');
    icon.className = 'model-icon' + (row.interactive ? '' : ' plain');
    icon.innerHTML = row.interactive ? ICON_FORM : ICON_TEXT;
    icon.title = row.interactive ? 'Abre um formulário' : 'Insere o texto direto';

    const main = document.createElement('div');
    main.className = 'model-main';

    const title = document.createElement('div');
    title.className = 'model-title';
    const name = document.createElement('strong');
    name.textContent = row.name || row.trigger;
    const trigger = document.createElement('span');
    trigger.className = 'model-trigger';
    trigger.textContent = row.trigger;
    title.append(name, trigger);

    const meta = document.createElement('div');
    meta.className = 'model-meta';
    tagsFor(row).forEach(tag => {
      const el = document.createElement('span');
      el.className = 'tag' + (tag.tone ? ' ' + tag.tone : '');
      el.textContent = tag.label;
      meta.appendChild(el);
    });
    const times = Number(usage[row.trigger]) || 0;
    const bits = [];
    if (times > 0) bits.push(`${times} ${times === 1 ? 'uso' : 'usos'}`);
    if (row.updatedAt) bits.push(`salvo ${relativeTime(row.updatedAt)}`);
    if (bits.length) {
      const when = document.createElement('span');
      when.className = 'model-usage';
      when.textContent = bits.join(' · ');
      meta.appendChild(when);
    }
    main.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'model-actions';
    actionsFor(row).forEach(action => actions.appendChild(actionButton(action)));

    article.append(icon, main, actions);
    return article;
  }

  function tagsFor(row) {
    const tags = [];
    if (row.interactive) tags.push({ label: 'Formulário', tone: 'info' });
    if (row.assinatura === false) tags.push({ label: 'Sem assinatura' });
    return tags;
  }

  function actionsFor() {
    return [
      ['edit', 'Editar', 'btn btn-secondary btn-sm', ''],
      ['delete', 'Excluir', 'btn btn-ghost btn-sm', '']
    ];
  }

  function actionButton([action, label, className, title]) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.dataset.action = action;
    btn.textContent = label;
    if (title) btn.title = title;
    return btn;
  }

  async function handleAction(action, row) {
    if (action === 'edit') return openEditor(row);
    if (action === 'delete') return confirmAndSave({
      title: `Excluir ${row.name || row.trigger}?`,
      text: `O atalho ${row.trigger} deixa de funcionar. Essa ação não pode ser desfeita.`,
      confirmButtonText: 'Excluir',
      confirmButtonColor: '#c62828'
    }, () => SCILibrary.removeCustom(library, row.id), 'Modelo excluído');
  }

  async function confirmAndSave(options, mutate, toast) {
    const result = await Dialog.fire({
      icon: 'question',
      showCancelButton: true,
      cancelButtonText: 'Cancelar',
      ...options
    });
    if (!result.isConfirmed) return;
    await persist(mutate(), toast);
  }

  async function persist(next, toast) {
    library = next;
    await chrome.storage.local.set({ [SCILibrary.KEY]: library });
    if (!editing) renderList();
    if (toast) Toast.fire({ icon: 'success', title: toast });
  }

  function showList() {
    editing = null;
    baseline = '';
    $('libraryList').hidden = false;
    $('libraryEditor').hidden = true;
    $('newSnippet').hidden = false;
    $('libraryTitle').textContent = 'Modelos de texto';
    $('libraryLead').textContent = LEAD.list;
    renderList();
  }

  async function openEditor(source) {
    if (isDirty()) {
      const result = await Dialog.fire({
        icon: 'question',
        title: 'Descartar alterações?',
        text: 'O que você mudou neste modelo ainda não foi salvo.',
        showCancelButton: true,
        confirmButtonText: 'Descartar',
        cancelButtonText: 'Continuar editando',
        confirmButtonColor: '#c62828'
      });
      if (!result.isConfirmed) return;
    }

    const draft = source.draft || (source.kind === 'new'
      ? { name: '', trigger: '', replace: SCILibrary.STARTER, interactive: true }
      : source);
    const creating = source.kind === 'new';
    editing = { creating, id: creating ? newCustomId() : source.id };

    $('snipName').value = draft.name || '';
    $('snipTrigger').value = draft.trigger || '';
    $('snipBody').value = draft.replace || '';
    $('snipInteractive').checked = creating ? draft.interactive !== false : !!draft.interactive;
    $('snipAssinaturaOn').checked = draft.assinatura !== false;
    clearError();
    $('editorNote').textContent = LEAD.new;
    $('editorNote').hidden = !creating;

    $('libraryList').hidden = true;
    $('libraryEditor').hidden = false;
    $('newSnippet').hidden = true;
    $('libraryTitle').textContent = creating ? 'Novo modelo' : 'Editar modelo';
    $('libraryLead').textContent = LEAD.edit;
    baseline = draftSnapshot();
    updateTriggerHint();
    refreshPreview();
    document.getElementById('modelos').scrollIntoView({ block: 'start' });
    setTimeout(() => $('snipName').focus(), 30);
  }

  function newCustomId() {
    return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function draftSnapshot() {
    return JSON.stringify({
      name: $('snipName').value,
      trigger: $('snipTrigger').value,
      interactive: $('snipInteractive').checked,
      assinatura: $('snipAssinaturaOn').checked,
      body: $('snipBody').value
    });
  }

  function isDirty() {
    return !!editing && draftSnapshot() !== baseline;
  }

  function readDraft() {
    return {
      id: editing && editing.id,
      name: $('snipName').value,
      trigger: $('snipTrigger').value,
      replace: $('snipBody').value,
      interactive: $('snipInteractive').checked,
      assinatura: $('snipAssinaturaOn').checked
    };
  }

  function clearError() {
    $('editorError').hidden = true;
    Object.values(FIELD_WRAP).forEach(id => $(id).classList.remove('invalid'));
  }

  function showError(field, message) {
    if (field && FIELD_WRAP[field]) $(FIELD_WRAP[field]).classList.add('invalid');
    const el = $('editorError');
    el.hidden = false;
    el.textContent = message;
  }

  function updateTriggerHint() {
    const trigger = SCILibrary.normalizeTrigger($('snipTrigger').value);
    $('triggerHint').textContent = trigger
      ? `No card, digite ${trigger} para inserir este modelo.`
      : 'Letras e números, sem espaço.';
  }

  function refreshPreview() {
    if (!editing || typeof SCIUtils === 'undefined') return;
    const body = $('snipBody').value.replace(/\r\n/g, '\n');
    const fields = SCIUtils.extractEditableFields(body);
    const guides = $('snipInteractive').checked && fields.length > 0;
    const source = guides ? SCIUtils.applyFieldValues(body, fields, {}) : body;
    const perfil = { name: $('userName').value, role: $('userRole').value, sector: $('userSector').value };
    $('templatePreview').textContent = SCIUtils.parseTemplate(SCILibrary.semAssinatura(source), perfil);
    // a assinatura é fixa, fora do texto: o modelo só escolhe se ela entra
    const comAssinatura = $('snipAssinaturaOn').checked;
    const assinatura = SCIUtils.parseTemplate(SCILibrary.ASSINATURA, perfil);
    $('snipAssinaturaWrap').classList.toggle('off', !comAssinatura);
    $('snipAssinatura').textContent = assinatura.replace(/^-{3,}\n/, ''); // o bloco já separa do texto
    $('templatePreviewAssinatura').hidden = !comAssinatura;
    $('templatePreviewAssinatura').textContent = assinatura;

    const list = $('fieldPreview');
    list.innerHTML = '';
    if (!fields.length) {
      const item = document.createElement('li');
      item.className = 'field-empty';
      item.textContent = 'Nenhum campo. O texto entra direto no card.';
      list.appendChild(item);
    } else {
      fields.forEach(field => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = field.label + (field.required ? ' *' : '');
        const kind = document.createElement('span');
        kind.textContent = FIELD_KIND[field.type] || 'Texto';
        item.append(label, kind);
        list.appendChild(item);
      });
    }

    const dupes = duplicateLabels(fields);
    const warning = $('fieldWarning');
    if (dupes.length) {
      warning.hidden = false;
      warning.textContent = `Rótulos repetidos: ${dupes.join(', ')}. Cada campo precisa de um nome único.`;
    } else warning.hidden = true;

    $('interactiveHelp').textContent = !fields.length
      ? 'Sem campos: o texto entra direto no card.'
      : $('snipInteractive').checked
        ? `Abre um formulário com ${fields.length} ${fields.length === 1 ? 'campo' : 'campos'}.`
        : 'Desligado: o texto entra de uma vez, sem formulário.';
  }

  function duplicateLabels(fields) {
    const seen = new Map();
    fields.forEach(field => seen.set(field.label, (seen.get(field.label) || 0) + 1));
    return [...seen.entries()].filter(([, n]) => n > 1).map(([label]) => label);
  }

  function insertToken(token) {
    const area = $('snipBody');
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? start;
    area.value = area.value.slice(0, start) + token + area.value.slice(end);
    const pos = start + token.length;
    area.focus();
    area.setSelectionRange(pos, pos);
    clearError();
    refreshPreview();
  }

  async function saveEditor() {
    if (!editing) return;
    const normalized = SCILibrary.normalizeTrigger($('snipTrigger').value);
    if (normalized) $('snipTrigger').value = normalized;
    const taken = SCILibrary.takenTriggers(library, editing.id);
    const result = SCILibrary.validate(readDraft(), taken);
    if (!result.ok) {
      showError(result.field, result.error);
      const wrap = FIELD_WRAP[result.field];
      if (wrap) $(wrap).querySelector('input, textarea')?.focus();
      return;
    }

    const next = SCILibrary.saveCustom(library, { ...result.snippet, id: editing.id });
    const toast = editing.creating ? 'Modelo criado' : 'Modelo salvo';

    editing = null;
    baseline = '';
    await persist(next);
    showList();
    Toast.fire({ icon: 'success', title: toast });
  }

  async function cancelEditor() {
    if (isDirty()) {
      const result = await Dialog.fire({
        icon: 'question',
        title: 'Descartar alterações?',
        text: 'O que você mudou neste modelo ainda não foi salvo.',
        showCancelButton: true,
        confirmButtonText: 'Descartar',
        cancelButtonText: 'Continuar editando',
        confirmButtonColor: '#c62828'
      });
      if (!result.isConfirmed) return;
    }
    showList();
  }

  function fold(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  async function resetUsage() {
    const result = await Dialog.fire({
      icon: 'question',
      title: 'Zerar estatísticas de uso?',
      text: 'A ordem de mais usados no menu recomeça.',
      showCancelButton: true,
      confirmButtonText: 'Zerar',
      cancelButtonText: 'Cancelar'
    });
    if (!result.isConfirmed) return;
    await chrome.storage.local.remove('usageStats');
    usage = {};
    if (!editing) renderList();
    Toast.fire({ icon: 'success', title: 'Estatísticas zeradas' });
  }

  return {
    count: () => allRows().length,
    isDirty,
    isEditing: () => !!editing,
    save: saveEditor,
    refreshPreview
  };
}
