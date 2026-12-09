/**
 * Modelos de texto: o repositório traz os padrões da equipe e cada pessoa
 * guarda, neste navegador, o que editou, ocultou ou criou.
 *
 * chrome.storage.local.teamSnippets  — cópia dos padrões (a sincronização substitui só isto)
 * chrome.storage.local.snippetLibrary — { custom, overrides, hidden }
 *
 * Script clássico: a página de opções, o popup e o content script usam `SCILibrary`.
 * O service worker importa o arquivo e lê o mesmo global.
 */

const SCILibrary = {
  KEY: 'snippetLibrary',

  STARTER: [
    '## TÍTULO',
    '',
    '- **Campo!:** '
  ].join('\n'),

  /** Assinatura fixa: dados do perfil. Não é modelo: tem atalho próprio e entra ao final dos modelos que a incluem. */
  ASSINATURA: '---\nAtenciosamente,\n{{assinatura}}',
  ATALHO_ASSINATURA: ':ass',
  RE_ASSINATURA: /\n*(?:-{3,}\s*\n+)?(?:\s*Atenciosamente,?\s*\n+)?\s*\{\{assinatura\}\}\s*$/,

  /** Texto do modelo sem a assinatura do final (modelos antigos traziam no texto). */
  semAssinatura(texto) {
    const t = String(texto || '').replace(/\r\n/g, '\n').trimEnd();
    return t.replace(this.RE_ASSINATURA, '').trimEnd() || t;
  },

  /** Texto final: o modelo e a assinatura fixa, uma vez só. */
  comAssinatura(texto) {
    const corpo = this.semAssinatura(texto);
    return this.temAssinatura(corpo) ? corpo : `${corpo}\n\n${this.ASSINATURA}`;
  },

  /** O texto já usa {{assinatura}} por conta própria, fora do final. */
  temAssinatura(texto) {
    return /\{\{assinatura\}\}/.test(String(texto || ''));
  },

  /** Atalho fixo da assinatura: aparece à parte no popup e no menu, nunca na lista de modelos. */
  atalhoAssinatura() {
    return {
      trigger: this.ATALHO_ASSINATURA,
      name: 'Assinatura',
      replace: 'Atenciosamente,\n{{assinatura}}',
      interactive: false,
      assinatura: false,
      source: 'fixo',
      fixo: true,
      baseKey: this.ATALHO_ASSINATURA,
      customized: false
    };
  },

  empty() {
    return { custom: [], overrides: {}, hidden: [] };
  },

  normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const custom = [];
    if (Array.isArray(src.custom)) {
      src.custom.forEach(item => {
        const clean = cleanCustom(item);
        if (clean && !custom.some(other => other.id === clean.id)) custom.push(clean);
      });
    }
    const overrides = {};
    if (src.overrides && typeof src.overrides === 'object') {
      Object.keys(src.overrides).forEach(key => {
        const clean = cleanOverride(src.overrides[key]);
        if (key && clean) overrides[key] = clean;
      });
    }
    const hidden = [];
    if (Array.isArray(src.hidden)) {
      src.hidden.forEach(key => {
        const id = String(key || '').trim();
        if (id && !hidden.includes(id)) hidden.push(id);
      });
    }
    return { custom, overrides, hidden };
  },

  /**
   * Linhas da tela de gerenciamento, inclusive padrões ocultos.
   * kind: "team" | "mine" | "orphan"
   */
  entries(catalog, library) {
    const lib = this.normalize(library);
    const hidden = new Set(lib.hidden);
    const rows = [];
    const seen = new Set();

    // o atalho da assinatura é fixo: um padrão antigo com ele não vira modelo
    seen.add(this.ATALHO_ASSINATURA);
    (Array.isArray(catalog) ? catalog : []).forEach(item => {
      if (!item || !item.trigger || seen.has(item.trigger)) return;
      seen.add(item.trigger);
      const original = teamOriginal(item);
      const over = lib.overrides[original.trigger];
      const applied = applyOverride(original, over);
      rows.push({
        kind: 'team',
        baseKey: original.trigger,
        hidden: hidden.has(original.trigger),
        customized: applied.customized,
        trigger: applied.trigger,
        name: applied.name,
        replace: applied.replace,
        interactive: applied.interactive,
        assinatura: applied.assinatura,
        original,
        updatedAt: over && over.updatedAt || ''
      });
    });

    const mine = lib.custom.slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    mine.forEach(item => {
      rows.push({
        kind: 'mine',
        baseKey: item.id,
        id: item.id,
        hidden: false,
        customized: true,
        trigger: item.trigger,
        name: item.name,
        replace: item.replace,
        interactive: item.interactive,
        assinatura: item.assinatura,
        original: null,
        updatedAt: item.updatedAt
      });
    });

    Object.keys(lib.overrides).forEach(baseKey => {
      if (seen.has(baseKey)) return;
      const over = lib.overrides[baseKey];
      rows.push({
        kind: 'orphan',
        baseKey,
        hidden: false,
        customized: true,
        trigger: over.trigger || baseKey,
        name: over.name || baseKey,
        replace: over.replace || '',
        interactive: over.interactive === true,
        assinatura: over.assinatura !== false,
        original: null,
        updatedAt: over.updatedAt || ''
      });
    });

    return rows;
  },

  /** Modelos que o atalho, o menu e o popup realmente usam. */
  resolve(catalog, library) {
    const out = [this.atalhoAssinatura()];
    const seen = new Set([this.ATALHO_ASSINATURA]);
    this.entries(catalog, library).forEach(row => {
      if (row.hidden || !row.trigger || seen.has(row.trigger)) return;
      seen.add(row.trigger);
      out.push({
        trigger: row.trigger,
        name: row.name,
        replace: row.assinatura === false ? this.semAssinatura(row.replace) : this.comAssinatura(row.replace),
        interactive: row.interactive === true,
        assinatura: row.assinatura !== false,
        source: row.kind === 'team' ? 'team' : row.kind,
        baseKey: row.baseKey,
        customized: row.kind === 'team' ? row.customized : true
      });
    });
    return out;
  },

  /** Atalhos ocupados, menos o modelo que está sendo editado. */
  takenTriggers(catalog, library, exceptBaseKey) {
    const taken = new Set([this.ATALHO_ASSINATURA]);
    this.entries(catalog, library).forEach(row => {
      if (row.baseKey === exceptBaseKey) return;
      if (row.trigger) taken.add(row.trigger);
      if (row.original && row.original.trigger) taken.add(row.original.trigger);
    });
    return taken;
  },

  normalizeTrigger(value) {
    let trigger = String(value || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!trigger) return '';
    if (!trigger.startsWith(':')) trigger = ':' + trigger;
    return trigger;
  },

  suggestFromName(name) {
    const slug = String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24)
      .replace(/-$/g, '');
    return slug ? ':' + slug : '';
  },

  /**
   * @returns {{ ok: true, snippet: object } | { ok: false, field: string, error: string }}
   */
  validate(snippet, taken) {
    const name = String(snippet && snippet.name || '').trim();
    const trigger = this.normalizeTrigger(snippet && snippet.trigger);
    const replace = this.semAssinatura(snippet && snippet.replace);
    const interactive = !!(snippet && snippet.interactive);
    if (!name) return { ok: false, field: 'name', error: 'Dê um nome ao modelo.' };
    if (name.length > 80) return { ok: false, field: 'name', error: 'Use um nome de até 80 caracteres.' };
    if (!trigger) return { ok: false, field: 'trigger', error: 'Escolha um atalho, como :retorno.' };
    if (!/^:[a-z0-9][a-z0-9_-]{0,30}$/.test(trigger)) {
      return { ok: false, field: 'trigger', error: 'Use : seguido de letras, números, _ ou -. Sem espaço nem acento.' };
    }
    if (trigger === this.ATALHO_ASSINATURA) {
      return { ok: false, field: 'trigger', error: `O atalho ${trigger} é o da assinatura.` };
    }
    if (taken && taken.has(trigger)) {
      return { ok: false, field: 'trigger', error: `O atalho ${trigger} já está em uso.` };
    }
    if (!replace.trim()) return { ok: false, field: 'body', error: 'Escreva o texto do modelo.' };
    if (replace.length > 20000) return { ok: false, field: 'body', error: 'Este modelo passou de 20 mil caracteres.' };
    const assinatura = !(snippet && snippet.assinatura === false);
    return { ok: true, snippet: { name, trigger, replace, interactive, assinatura } };
  },

  same(item, original) {
    if (!item || !original) return false;
    return item.trigger === original.trigger
      && item.name === original.name
      && item.replace === original.replace
      && !!item.interactive === !!original.interactive
      && (item.assinatura !== false) === (original.assinatura !== false);
  },

  /** Remove overrides idênticos ao padrão e ocultações de modelos que a equipe já retirou. */
  compact(library, catalog) {
    const lib = this.normalize(library);
    if (!Array.isArray(catalog) || !catalog.length) return lib;
    const byTrigger = new Map();
    catalog.forEach(item => {
      if (item && item.trigger) byTrigger.set(item.trigger, item);
    });
    Object.keys(lib.overrides).forEach(key => {
      const item = byTrigger.get(key);
      if (!item) return;
      const original = teamOriginal(item);
      const applied = applyOverride(original, lib.overrides[key]);
      if (!applied.customized) delete lib.overrides[key];
    });
    lib.hidden = lib.hidden.filter(key => byTrigger.has(key));
    return lib;
  },

  saveCustom(library, snippet) {
    const lib = this.normalize(library);
    const now = new Date().toISOString();
    const id = String(snippet.id || '').trim() || newId();
    const entry = {
      id,
      trigger: snippet.trigger,
      name: snippet.name,
      replace: snippet.replace,
      interactive: !!snippet.interactive,
      assinatura: snippet.assinatura !== false,
      updatedAt: now
    };
    const index = lib.custom.findIndex(item => item.id === id);
    if (index >= 0) {
      entry.createdAt = lib.custom[index].createdAt || now;
      lib.custom[index] = entry;
    } else {
      entry.createdAt = now;
      lib.custom.unshift(entry);
    }
    return lib;
  },

  saveTeam(library, baseKey, snippet, original) {
    const lib = this.normalize(library);
    if (original && this.same(snippet, original)) delete lib.overrides[baseKey];
    else {
      lib.overrides[baseKey] = {
        trigger: snippet.trigger,
        name: snippet.name,
        replace: snippet.replace,
        interactive: !!snippet.interactive,
        assinatura: snippet.assinatura !== false,
        updatedAt: new Date().toISOString()
      };
    }
    lib.hidden = lib.hidden.filter(key => key !== baseKey);
    return lib;
  },

  adoptOrphan(library, baseKey, snippet) {
    const lib = this.normalize(library);
    delete lib.overrides[baseKey];
    return this.saveCustom(lib, snippet);
  },

  clearOverride(library, baseKey) {
    const lib = this.normalize(library);
    delete lib.overrides[baseKey];
    return lib;
  },

  removeCustom(library, id) {
    const lib = this.normalize(library);
    lib.custom = lib.custom.filter(item => item.id !== id);
    return lib;
  },

  hide(library, baseKey) {
    const lib = this.normalize(library);
    if (!lib.hidden.includes(baseKey)) lib.hidden.push(baseKey);
    return lib;
  },

  show(library, baseKey) {
    const lib = this.normalize(library);
    lib.hidden = lib.hidden.filter(key => key !== baseKey);
    return lib;
  }
};

function newId() {
  return 'm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function cleanCustom(item) {
  if (!item || typeof item !== 'object') return null;
  const id = String(item.id || '').trim();
  const trigger = String(item.trigger || '').trim();
  if (!id || !trigger) return null;
  return {
    id,
    trigger,
    name: String(item.name || trigger).trim() || trigger,
    replace: SCILibrary.semAssinatura(item.replace),
    interactive: item.interactive === true,
    assinatura: item.assinatura !== false,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : ''
  };
}

function cleanOverride(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    trigger: String(item.trigger || '').trim(),
    name: item.name == null ? '' : String(item.name).trim(),
    replace: SCILibrary.semAssinatura(item.replace),
    interactive: item.interactive === true,
    assinatura: typeof item.assinatura === 'boolean' ? item.assinatura : undefined,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : ''
  };
}

function teamOriginal(item) {
  const trigger = String(item.trigger || '').trim();
  return {
    trigger,
    name: String(item.name || trigger).trim() || trigger,
    replace: SCILibrary.semAssinatura(item.replace),
    interactive: item.interactive === true,
    assinatura: item.assinatura !== false
  };
}

function applyOverride(original, over) {
  if (!over) return { ...original, customized: false };
  const next = {
    trigger: over.trigger || original.trigger,
    name: over.name || original.name,
    replace: over.replace != null ? over.replace : original.replace,
    interactive: typeof over.interactive === 'boolean' ? over.interactive : original.interactive,
    assinatura: typeof over.assinatura === 'boolean' ? over.assinatura : original.assinatura
  };
  const customized = next.trigger !== original.trigger
    || next.name !== original.name
    || next.replace !== original.replace
    || !!next.interactive !== !!original.interactive
    || next.assinatura !== original.assinatura;
  return { ...next, customized };
}

globalThis.SCILibrary = SCILibrary;
