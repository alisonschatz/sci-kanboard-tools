/**
 * Modelos de texto: cada pessoa cria os seus. A assinatura é fixa e vem do perfil.
 *
 * chrome.storage.local.snippetLibrary — { custom }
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
    return { custom: [] };
  },

  /**
   * Documento da pessoa: { custom }. Versões até a 6.2 tinham padrões da equipe;
   * a versão que a pessoa editou de um padrão vira modelo dela (o original saiu).
   */
  normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const custom = [];
    const add = clean => {
      if (!clean || clean.trigger === this.ATALHO_ASSINATURA) return;
      if (custom.some(other => other.id === clean.id || other.trigger === clean.trigger)) return;
      custom.push(clean);
    };
    if (Array.isArray(src.custom)) src.custom.forEach(item => add(cleanCustom(item)));
    if (src.overrides && typeof src.overrides === 'object') {
      Object.keys(src.overrides).forEach(key => add(fromLegacyOverride(key, src.overrides[key])));
    }
    return { custom };
  },

  /** Modelos da pessoa, do mais recente ao mais antigo. */
  entries(library) {
    return this.normalize(library).custom
      .slice()
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  },

  /** O que o atalho, o menu e o popup usam: a assinatura fixa e os modelos da pessoa. */
  resolve(library) {
    const out = [this.atalhoAssinatura()];
    this.entries(library).forEach(item => {
      out.push({
        trigger: item.trigger,
        name: item.name,
        replace: item.assinatura === false ? this.semAssinatura(item.replace) : this.comAssinatura(item.replace),
        interactive: item.interactive === true,
        assinatura: item.assinatura !== false,
        source: 'mine',
        id: item.id,
        baseKey: item.id
      });
    });
    return out;
  },

  /** Atalhos ocupados, menos o do modelo que está sendo editado. */
  takenTriggers(library, exceptId) {
    const taken = new Set([this.ATALHO_ASSINATURA]);
    this.normalize(library).custom.forEach(item => {
      if (item.id !== exceptId) taken.add(item.trigger);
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

  removeCustom(library, id) {
    const lib = this.normalize(library);
    lib.custom = lib.custom.filter(item => item.id !== id);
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

/** Edição de um padrão antigo da equipe: vira modelo da pessoa, com id fixo para somar entre navegadores. */
function fromLegacyOverride(key, item) {
  if (!item || typeof item !== 'object') return null;
  const trigger = String(item.trigger || key || '').trim();
  const replace = SCILibrary.semAssinatura(item.replace);
  if (!trigger || !replace.trim()) return null;
  return cleanCustom({
    id: 'eq_' + trigger.replace(/[^a-z0-9_-]/gi, ''),
    trigger,
    name: item.name,
    replace,
    interactive: item.interactive === true,
    assinatura: item.assinatura !== false,
    createdAt: item.updatedAt,
    updatedAt: item.updatedAt
  });
}

globalThis.SCILibrary = SCILibrary;
