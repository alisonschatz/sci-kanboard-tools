/**
 * Tela de modelos: lista, filtros e editor.
 * O que a pessoa salva vai para snippetLibrary e não altera o arquivo da equipe.
 */

const FILTERS = [
  ['all', 'Todos'],
  ['team', 'Equipe'],
  ['mine', 'Meus'],
  ['edited', 'Editados'],
  ['hidden', 'Ocultos']
];

const FIELD_KIND = { line: 'Texto', select: 'Escolha', block: 'Lista', access: 'Acessos' };
const FIELD_WRAP = { name: 'wrapName', trigger: 'wrapTrigger', body: 'wrapBody' };

const ICON_FORM = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>';
const ICON_TEXT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>';

const LEAD = {
  list: 'Os padrões da equipe continuam no repositório. Edite, oculte ou crie os seus — eles ficam salvos só neste navegador.',
  new: 'Um exemplo já está no texto. Troque pelo seu. Este modelo não volta para o repositório.',
  team: 'Ao salvar, a sua versão fica neste navegador. O padrão da equipe continua disponível para restaurar.',
  teamCustom: 'Você está vendo a sua versão. Restaurar padrão devolve o texto da equipe.',
  mine: 'Modelo seu, salvo só neste navegador.',
  orphan: 'A equipe removeu este padrão. Salvar guarda o texto como modelo seu.'
};

export async function initLibrary({ $, Dialog, Toast, relativeTime, send, Message }) {
  let catalog = [];
  let library = SCILibrary.empty();
  let usage = {};
  let filter = 'all';
  let editing = null;
  let baseline = '';

  const data = await chrome.storage.local.get([
    'teamSnippets', 'snippetLibrary', 'usageStats', 'syncStatus', 'lastSync'
  ]);
  catalog = data.teamSnippets || [];
  library = SCILibrary.normalize(data.snippetLibrary);
  usage = data.usageStats || {};
  if (catalog.length) {
    const compacted = SCILibrary.compact(library, catalog);
    if (JSON.stringify(compacted) !== JSON.stringify(library)) {
      library = compacted;
      await chrome.storage.local.set({ [SCILibrary.KEY]: library });
    }
  }

  bind();
  renderSync(data.syncStatus, data.lastSync);
  showList();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.teamSnippets) {
      catalog = changes.teamSnippets.newValue || [];
      if (editing && editing.kind === 'team') {
        const fresh = catalog.find(item => item && item.trigger === editing.baseKey);
        if (fresh) editing.original = teamSnapshot(fresh);
      }
    }
    if (changes.snippetLibrary) library = SCILibrary.normalize(changes.snippetLibrary.newValue);
    if (changes.usageStats) usage = changes.usageStats.newValue || {};
    if (changes.syncStatus || changes.lastSync) {
      chrome.storage.local.get(['syncStatus', 'lastSync']).then(d => renderSync(d.syncStatus, d.lastSync));
    }
    if (!editing && (changes.teamSnippets || changes.snippetLibrary || changes.usageStats)) renderList();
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
    $('editorRestore').addEventListener('click', restoreFromEditor);
    $('libraryEditor').querySelectorAll('[data-insert]').forEach(btn => {
      btn.addEventListener('click', () => insertToken(btn.dataset.insert));
    });
    $('libraryRows').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const host = btn.closest('[data-key]');
      const row = allRows().find(item => item.kind === host.dataset.kind && item.baseKey === host.dataset.key);
      if (row) handleAction(btn.dataset.action, row);
    });
    $('syncNow').addEventListener('click', syncNow);
    $('resetUsage').addEventListener('click', resetUsage);
  }

  function allRows() {
    return SCILibrary.entries(catalog, library);
  }

  function counts(rows) {
    return {
      all: rows.filter(row => !row.hidden).length,
      team: rows.filter(row => row.kind === 'team' && !row.hidden).length,
      mine: rows.filter(row => row.kind !== 'team' && !row.hidden).length,
      edited: rows.filter(row => row.kind === 'team' && row.customized && !row.hidden).length,
      hidden: rows.filter(row => row.hidden).length
    };
  }

  function matches(row) {
    if (filter === 'hidden') return row.hidden;
    if (row.hidden) return false;
    if (filter === 'team') return row.kind === 'team';
    if (filter === 'mine') return row.kind !== 'team';
    if (filter === 'edited') return row.kind === 'team' && row.customized;
    return true;
  }

  function renderList() {
    renderFilters();
    renderRows();
  }

  function renderFilters() {
    const tally = counts(allRows());
    const host = $('libraryFilters');
    host.innerHTML = '';
    FILTERS.forEach(([id, label]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-btn' + (filter === id ? ' is-on' : '');
      btn.dataset.filter = id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', filter === id ? 'true' : 'false');
      btn.textContent = `${label} ${tally[id]}`;
      btn.addEventListener('click', () => {
        filter = id;
        host.querySelectorAll('.filter-btn').forEach(el => {
          const on = el.dataset.filter === filter;
          el.classList.toggle('is-on', on);
          el.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderRows();
      });
      host.appendChild(btn);
    });
  }

  function renderRows() {
    const query = $('librarySearch').value.trim();
    const tally = counts(allRows());
    const folded = fold(query);
    const rows = allRows().filter(matches).filter(row => {
      if (!folded) return true;
      const hay = fold([row.name, row.trigger, row.original && row.original.name, row.original && row.original.trigger]
        .filter(Boolean).join(' '));
      return hay.includes(folded);
    });
    const host = $('libraryRows');
    host.innerHTML = '';
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'library-empty';
      empty.textContent = emptyMessage(query, tally);
      host.appendChild(empty);
      return;
    }
    rows.forEach(row => host.appendChild(renderRow(row)));
  }

  function emptyMessage(query, tally) {
    if (query) return `Nenhum modelo corresponde a “${query}”.`;
    if (filter === 'mine') return 'Você ainda não criou modelos. Eles aparecem aqui e ficam só neste navegador.';
    if (filter === 'edited') return 'Nenhum padrão da equipe foi editado.';
    if (filter === 'hidden') return 'Nenhum modelo oculto.';
    if (filter === 'all' && tally.hidden && !tally.all) return 'Todos os modelos estão ocultos. Abra o filtro Ocultos para mostrar de novo.';
    if (!tally.all) return 'Nenhum modelo carregado. Atualize os padrões da equipe ou crie o seu.';
    return 'Nenhum modelo neste filtro.';
  }

  function renderRow(row) {
    const article = document.createElement('article');
    article.className = 'model-row' + (row.hidden ? ' is-hidden' : '');
    article.dataset.kind = row.kind;
    article.dataset.key = row.baseKey;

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
    if (row.updatedAt && row.kind !== 'team') bits.push(`salvo ${relativeTime(row.updatedAt)}`);
    else if (row.updatedAt && row.customized) bits.push(`editado ${relativeTime(row.updatedAt)}`);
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
    if (row.kind === 'mine') tags.push({ label: 'Meu', tone: 'info' });
    if (row.kind === 'orphan') tags.push({ label: 'Original removido', tone: 'warning' });
    if (row.kind === 'team' && row.customized) tags.push({ label: 'Editado', tone: 'warning' });
    if (row.hidden) tags.push({ label: 'Oculto' });
    if (row.interactive) tags.push({ label: 'Formulário', tone: 'info' });
    return tags;
  }

  function actionsFor(row) {
    if (row.hidden) {
      return [
        ['show', 'Mostrar', 'btn btn-secondary btn-sm', 'Volta a aparecer nos atalhos e no menu'],
        ['duplicate', 'Duplicar', 'btn btn-ghost btn-sm', 'Cria um modelo seu a partir deste']
      ];
    }
    const actions = [['edit', 'Editar', 'btn btn-secondary btn-sm', '']];
    if (row.kind !== 'orphan') actions.push(['duplicate', 'Duplicar', 'btn btn-ghost btn-sm', 'Cria um modelo seu a partir deste']);
    if (row.kind === 'team' && row.customized) actions.push(['restore', 'Restaurar', 'btn btn-ghost btn-sm', 'Descarta a sua versão e volta ao padrão da equipe']);
    if (row.kind === 'team') actions.push(['hide', 'Ocultar', 'btn btn-ghost btn-sm', 'Some dos atalhos e do menu. Dá para mostrar de novo']);
    if (row.kind === 'mine') actions.push(['delete', 'Excluir', 'btn btn-danger btn-sm', '']);
    if (row.kind === 'orphan') {
      actions.push(['keep', 'Manter', 'btn btn-secondary btn-sm', 'Guarda este texto como modelo seu']);
      actions.push(['discard', 'Descartar', 'btn btn-danger btn-sm', '']);
    }
    return actions;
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
    if (action === 'duplicate') return openEditor({ kind: 'new', draft: SCILibrary.duplicateDraft(row, SCILibrary.takenTriggers(catalog, library)) });
    if (action === 'hide') return confirmAndSave({
      title: 'Ocultar este modelo?',
      text: 'Ele deixa de aparecer nos atalhos e no menu. Você pode mostrar de novo quando quiser.',
      confirmButtonText: 'Ocultar'
    }, () => SCILibrary.hide(library, row.baseKey), 'Modelo oculto');
    if (action === 'show') return persist(SCILibrary.show(library, row.baseKey), 'Modelo visível de novo');
    if (action === 'restore') return confirmAndSave({
      title: 'Restaurar o padrão da equipe?',
      text: 'A sua versão deste modelo será descartada.',
      confirmButtonText: 'Restaurar'
    }, () => SCILibrary.clearOverride(library, row.baseKey), 'Voltou ao padrão da equipe');
    if (action === 'delete') return confirmAndSave({
      title: 'Excluir este modelo?',
      text: 'Essa ação não pode ser desfeita.',
      confirmButtonText: 'Excluir',
      confirmButtonColor: '#c62828'
    }, () => SCILibrary.removeCustom(library, row.id), 'Modelo excluído');
    if (action === 'keep') return persist(SCILibrary.adoptOrphan(library, row.baseKey, row), 'Modelo mantido como seu');
    if (action === 'discard') return confirmAndSave({
      title: 'Descartar este modelo?',
      text: 'A equipe já removeu o original. O texto que você tinha editado será apagado.',
      confirmButtonText: 'Descartar',
      confirmButtonColor: '#c62828'
    }, () => SCILibrary.clearOverride(library, row.baseKey), 'Modelo descartado');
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
    const id = source.kind === 'mine' ? source.id : (source.kind === 'new' ? newCustomId() : '');

    editing = {
      kind: source.kind,
      baseKey: source.kind === 'new' ? id : source.baseKey,
      id,
      original: source.original || null,
      customized: !!source.customized
    };

    $('snipName').value = draft.name || '';
    $('snipTrigger').value = draft.trigger || '';
    $('snipBody').value = draft.replace || '';
    $('snipInteractive').checked = source.kind === 'new' ? draft.interactive !== false : !!draft.interactive;
    clearError();
    $('editorRestore').hidden = !(editing.kind === 'team' && editing.customized);
    $('editorNote').textContent = noteFor(editing);
    $('editorNote').className = 'callout' + (editing.kind === 'orphan' ? ' warn' : '');

    $('libraryList').hidden = true;
    $('libraryEditor').hidden = false;
    $('newSnippet').hidden = true;
    $('libraryTitle').textContent = editing.kind === 'new' ? 'Novo modelo' : 'Editar modelo';
    $('libraryLead').textContent = 'O atalho insere o texto no card. Com formulário, os campos detectados são preenchidos antes.';
    baseline = draftSnapshot();
    updateTriggerHint();
    refreshPreview();
    document.getElementById('modelos').scrollIntoView({ block: 'start' });
    setTimeout(() => $('snipName').focus(), 30);
  }

  function noteFor(state) {
    if (state.kind === 'new') return LEAD.new;
    if (state.kind === 'mine') return LEAD.mine;
    if (state.kind === 'orphan') return LEAD.orphan;
    return state.customized ? LEAD.teamCustom : LEAD.team;
  }

  function newCustomId() {
    return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function draftSnapshot() {
    return JSON.stringify({
      name: $('snipName').value,
      trigger: $('snipTrigger').value,
      interactive: $('snipInteractive').checked,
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
      interactive: $('snipInteractive').checked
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
      : 'Letras e números, sem espaço. Ex.: :retorno';
  }

  function refreshPreview() {
    if (!editing || typeof SCIUtils === 'undefined') return;
    const body = $('snipBody').value.replace(/\r\n/g, '\n');
    const fields = SCIUtils.extractEditableFields(body);
    const guides = $('snipInteractive').checked && fields.length > 0;
    const source = guides ? SCIUtils.applyFieldValues(body, fields, {}) : body;
    $('templatePreview').textContent = SCIUtils.parseTemplate(source, {
      name: $('userName').value,
      role: $('userRole').value,
      sector: $('userSector').value
    });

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
      warning.textContent = `Rótulos repetidos (${dupes.join(', ')}). Cada campo precisa de um nome único, senão o formulário junta os valores.`;
    } else warning.hidden = true;

    $('interactiveHelp').textContent = !fields.length
      ? 'Nenhum campo detectado: o texto entra direto no card.'
      : $('snipInteractive').checked
        ? `Abre um formulário com ${fields.length} ${fields.length === 1 ? 'campo' : 'campos'}.`
        : 'Os campos estão no texto, mas o modelo entra de uma vez, sem formulário.';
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
    const taken = SCILibrary.takenTriggers(catalog, library, editing.baseKey);
    const result = SCILibrary.validate(readDraft(), taken);
    if (!result.ok) {
      showError(result.field, result.error);
      const wrap = FIELD_WRAP[result.field];
      if (wrap) $(wrap).querySelector('input, textarea')?.focus();
      return;
    }

    const snippet = { ...result.snippet, id: editing.id };
    let next;
    let toast = 'Modelo salvo';
    if (editing.kind === 'team') {
      const hadOverride = !!SCILibrary.normalize(library).overrides[editing.baseKey];
      next = SCILibrary.saveTeam(library, editing.baseKey, snippet, editing.original);
      if (hadOverride && !next.overrides[editing.baseKey]) toast = 'Voltou ao padrão da equipe';
    } else if (editing.kind === 'orphan') {
      next = SCILibrary.adoptOrphan(library, editing.baseKey, snippet);
      toast = 'Modelo salvo como seu';
    } else {
      const creating = editing.kind === 'new';
      next = SCILibrary.saveCustom(library, snippet);
      toast = creating ? 'Modelo criado' : 'Modelo salvo';
    }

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

  async function restoreFromEditor() {
    if (!editing || editing.kind !== 'team') return;
    const result = await Dialog.fire({
      icon: 'question',
      title: 'Restaurar o padrão da equipe?',
      text: 'A sua versão deste modelo será descartada.',
      showCancelButton: true,
      confirmButtonText: 'Restaurar',
      cancelButtonText: 'Cancelar'
    });
    if (!result.isConfirmed) return;
    const next = SCILibrary.clearOverride(library, editing.baseKey);
    editing = null;
    baseline = '';
    await persist(next);
    showList();
    Toast.fire({ icon: 'success', title: 'Voltou ao padrão da equipe' });
  }

  function fold(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function teamSnapshot(item) {
    return {
      trigger: String(item.trigger || '').trim(),
      name: String(item.name || item.trigger || '').trim(),
      replace: String(item.replace || '').replace(/\r\n/g, '\n').trimEnd(),
      interactive: item.interactive === true
    };
  }

  async function renderSync(status, lastSync) {
    const el = $('syncInfo');
    const count = catalog.length;
    if (status && status.success === false) {
      el.className = 'connection error';
      el.textContent = `Última tentativa falhou: ${status.message}`;
    } else if (lastSync) {
      el.className = 'connection ok';
      el.textContent = `${count} ${count === 1 ? 'padrão da equipe' : 'padrões da equipe'} · atualizados ${relativeTime(lastSync)}`;
    } else {
      el.className = 'connection';
      el.textContent = 'Os padrões da equipe ainda não foram baixados.';
    }
  }

  async function syncNow() {
    const btn = $('syncNow');
    btn.disabled = true;
    btn.textContent = 'Atualizando…';
    const response = await send({ action: Message.snippetsSync });
    btn.disabled = false;
    btn.textContent = 'Atualizar padrões';
    const fresh = await chrome.storage.local.get(['syncStatus', 'lastSync', 'teamSnippets']);
    if (fresh.teamSnippets) catalog = fresh.teamSnippets;
    renderSync(fresh.syncStatus, fresh.lastSync);
    if (!editing) renderList();
    Toast.fire(response?.success
      ? { icon: 'success', title: 'Padrões atualizados', text: 'Seus modelos foram mantidos.' }
      : { icon: 'error', title: response?.error || 'Não foi possível atualizar os padrões' });
  }

  async function resetUsage() {
    const result = await Dialog.fire({
      icon: 'question',
      title: 'Zerar estatísticas de uso?',
      text: 'A ordem de mais usados no menu da extensão será reiniciada.',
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
    isDirty,
    isEditing: () => !!editing,
    save: saveEditor,
    refreshPreview
  };
}
