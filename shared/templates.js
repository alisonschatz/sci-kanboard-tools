/**
 * Preenchimento dos modelos. Script clássico: o content script do Chrome não
 * aceita módulo, então a página de opções e o manifest carregam este arquivo e usam `SCIUtils`.
 */

const SCIUtils = {
  formatDateBR(date = new Date()) {
    const d = String(date.getDate()).padStart(2, '0');
    const m = String(date.getMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${date.getFullYear()}`;
  },

  /**
   * Substitui as variáveis do modelo:
   * {{current_date}}, {{user_name}}, {{user_role}}, {{user_sector}} e {{assinatura}}.
   */
  parseTemplate(template, userInfo = {}) {
    const name = (userInfo.name || 'Colaborador').trim();
    const role = (userInfo.role || 'Equipe SCI').trim();
    const sector = (userInfo.sector || '').trim();
    const date = this.formatDateBR(new Date());

    const trailing = [sector, role, date].filter(part => part && part.trim());
    const signatureLine = `Fábrica WEB SCI${trailing.length ? ' - ' + trailing.join(' | ') : ''}`;

    return template
      .replace(/\{\{assinatura\}\}/g, `${name}\n${signatureLine}`)
      .replace(/\{\{current_date\}\}/g, date)
      .replace(/\{\{user_name\}\}/g, name)
      .replace(/\{\{user_role\}\}/g, role)
      .replace(/\{\{user_sector\}\}/g, sector || 'Fábrica WEB SCI');
  },

  log(level, message, data) {
    const method = ['error', 'warn'].includes(level) ? level : 'log';
    if (data !== undefined) console[method]('[SCI Kanboard Tools]', message, data);
    else console[method]('[SCI Kanboard Tools]', message);
  },

  /**
   * Lê os campos editáveis de um modelo.
   *
   * Tipos:
   *  - line   "- **Rótulo:** valor" ou "- Rótulo: "
   *  - select "**Rótulo:** [ ] A | [ ] B"
   *  - block  linhas "1. " ou "- " vazias sob um título (um item por linha no formulário)
   *  - access linha "{{acessos}}" (lista de acessos; rótulo vem do negrito acima)
   *
   * Um "!" antes do fechamento do rótulo (ou no fim do título da seção, para blocos)
   * marca o campo como obrigatório. O "!" nunca aparece no texto final.
   */
  extractEditableFields(template) {
    const fields = [];
    const lines = template.split('\n');

    // "**Rótulo:** [ ] Opção A | [ ] Opção B | ..." → campo de seleção única (pills).
    const selectFieldRegex = /^(\s*[-*]?\s*\*\*([^*]+?)(!)?(?::\*\*|\*\*:)\s*)(\[[ xX]?\]\s*.+)$/;
    // "{{acessos}}" isolado em uma linha → campo dinâmico de acessos.
    const accessLineRegex = /^\s*\{\{\s*acessos\s*\}\}\s*$/i;
    // "**Label:**"/"**Label**:" seguido de valor/placeholder → campo de linha única.
    const boldFieldRegex   = /^(\s*[-*]?\s*\*\*([^*]+?)(!)?(?::\*\*|\*\*:)\s*)(\{\{[^}]+\}\}|https?:\/\/|)\s*$/;
    const plainFieldRegex  = /^(\s*[-*]\s+)([^:\[\]]+?)(!)?(:\s*)$/;
    const stepLineRegex    = /^\s*\d+\.\s*$/;
    const emptyBulletLine  = /^\s*[-*]\s*$/;
    const headingRegex     = /^(#{1,3})\s+(.+)$/;

    // "URL!:**" -> "URL:**"
    const stripRequiredMarker = (str) => str.replace(/!(?=:\*\*|\*\*:)/, '');

    let currentHeading = '';
    let currentHeadingRequired = false;
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      const headingMatch = line.match(headingRegex);
      if (headingMatch) {
        let headingText = headingMatch[2].trim();
        currentHeadingRequired = headingText.endsWith('!');
        if (currentHeadingRequired) headingText = headingText.slice(0, -1).trim();
        currentHeading = headingText;
        i++;
        continue;
      }

      let m;

      // 1) Campo de acessos dinâmico: "{{acessos}}"
      if (accessLineRegex.test(line)) {
        // Rótulo = negrito logo acima (ex: "**Acessos para Teste!**").
        let label = 'Acessos';
        let required = false;
        for (let k = i - 1; k >= 0; k--) {
          const prevTrimmed = lines[k].trim();
          if (prevTrimmed === '') continue;
          const boldOnly = prevTrimmed.match(/^\*\*([^*]+?)(!)?\*\*$/);
          if (boldOnly) {
            label = boldOnly[1].trim();
            required = !!boldOnly[2];
          }
          break;
        }
        fields.push({
          type: 'access',
          startLine: i,
          endLine: i,
          label,
          section: currentHeading,
          currentValue: [],
          required,
          placeholder: ''
        });
        i++;
        continue;
      }

      // 2) Campo de seleção única: "**Rótulo:** [ ] Opção A | [ ] Opção B"
      if ((m = line.match(selectFieldRegex))) {
        const label = m[2].trim();
        const rawOptions = m[4].split('|').map(s => s.trim());
        const options = rawOptions.map(opt => {
          const checked = /^\[[xX]\]/.test(opt);
          const text = opt.replace(/^\[[ xX]?\]\s*/, '').trim();
          return { text, checked };
        }).filter(o => o.text);
        const defaultOption = options.find(o => o.checked);

        fields.push({
          type: 'select',
          lineIndex: i,
          label,
          section: currentHeading,
          prefix: stripRequiredMarker(m[1]),
          options: options.map(o => o.text),
          currentValue: defaultOption ? defaultOption.text : '',
          required: !!m[3],
          placeholder: ''
        });
        i++;
        continue;
      }

      // 3) Campo em negrito: "- **Label:** valor|{{..}}|https://"
      if ((m = line.match(boldFieldRegex))) {
        const label = m[2].trim();
        fields.push({
          type: 'line',
          lineIndex: i,
          label,
          section: currentHeading,
          prefix: stripRequiredMarker(m[1]),
          currentValue: m[4] || '',
          required: !!m[3],
          placeholder: this.inferPlaceholder(label)
        });
        i++;
        continue;
      }

      // 4) Campo simples sem negrito: "- Admin: ", "- Cliente*: "
      if ((m = line.match(plainFieldRegex))) {
        const label = m[2].trim();
        fields.push({
          type: 'line',
          lineIndex: i,
          label,
          section: currentHeading,
          prefix: m[1] + label + m[4],
          currentValue: '',
          required: !!m[3],
          placeholder: this.inferPlaceholder(label)
        });
        i++;
        continue;
      }

      // 5) Bloco de passos numerados consecutivos ("1.", "2.", "3.") → 1 campo dinâmico.
      //    Obrigatoriedade vem do título da seção (ex: "## COMO REPRODUZIR!").
      if (stepLineRegex.test(line)) {
        const start = i;
        let j = i;
        while (j < lines.length && stepLineRegex.test(lines[j])) j++;
        const label = currentHeading || 'Passos';
        fields.push({
          type: 'block',
          bulletStyle: 'numbered',
          startLine: start,
          endLine: j - 1,
          label,
          section: currentHeading,
          currentValue: '',
          required: currentHeadingRequired,
          placeholder: 'Acesse o módulo X\nClique em "Y"\nObserve o erro Z'
        });
        i = j;
        continue;
      }

      // 6) Bloco de bullets vazios consecutivos ("- ") sob uma seção → 1 campo dinâmico.
      if (emptyBulletLine.test(line) && currentHeading) {
        const start = i;
        let j = i;
        while (j < lines.length && emptyBulletLine.test(lines[j])) j++;
        fields.push({
          type: 'block',
          bulletStyle: 'bullet',
          startLine: start,
          endLine: j - 1,
          label: currentHeading,
          section: currentHeading,
          currentValue: '',
          required: currentHeadingRequired,
          placeholder: 'Um item por linha'
        });
        i = j;
        continue;
      }

      i++;
    }

    return fields;
  },

  /** Texto de exemplo exibido no campo, conforme o rótulo. */
  inferPlaceholder(label) {
    const map = {
      'URL': 'https://www.sciweb.com.br/...',
      'Caminho': 'Módulo > Submenu',
      'Comportamento Atual': 'Descreva o que acontece...',
      'Comportamento Esperado': 'Descreva o que deveria acontecer...',
      'Comportamento Obtido': 'Descreva o que aconteceu no teste...',
      'Motivo': 'Descreva o motivo...',
      'Dúvida': 'Qual é a dúvida?',
      'Correção Principal': 'O que foi corrigido?',
      'Cenários Relacionados / Regressão': 'Quais cenários foram testados?',
      'O que foi feito': 'Liste as alterações realizadas...',
      'Onde/como testar': 'Descreva o cenário de teste...',
      'Impactos/alterações adicionais': 'Houve impacto em outros módulos?',
      'Cenário Principal': 'Descreva o cenário principal de teste...',
      'Cenário Atual': 'O que acontece hoje?'
    };
    return map[label] || '';
  },

  /**
   * Monta o texto final do modelo com os valores preenchidos.
   * values: { [rótulo]: string | [{ type, value }] }
   */
  applyFieldValues(template, fields, values) {
    const lines = template.split('\n');

    const lineFields = new Map();
    const expandableFields = [];
    fields.forEach(f => {
      if (f.type === 'block' || f.type === 'access') expandableFields.push(f);
      else lineFields.set(f.lineIndex, f);
    });
    expandableFields.sort((a, b) => a.startLine - b.startLine);

    const output = [];
    let i = 0;
    let expPtr = 0;

    while (i < lines.length) {
      const exp = expandableFields[expPtr];

      if (exp && exp.startLine === i) {
        if (exp.type === 'block') {
          const raw = values[exp.label] !== undefined ? values[exp.label] : exp.currentValue;
          const items = String(raw || '')
            .split('\n')
            .map(s => s.trim())
            .filter(s => s.length > 0);

          if (items.length === 0) {
            // Mantém o marcador vazio para preservar a estrutura.
            output.push(exp.bulletStyle === 'numbered' ? '1. ' : '- ');
          } else {
            items.forEach((item, idx) => {
              const bullet = exp.bulletStyle === 'numbered' ? `${idx + 1}. ` : '- ';
              output.push(bullet + item);
            });
          }
        } else if (exp.type === 'access') {
          const raw = values[exp.label] !== undefined ? values[exp.label] : exp.currentValue;
          const entries = Array.isArray(raw) ? raw : [];
          entries
            .filter(e => e && String(e.value || '').trim().length > 0)
            .forEach(e => output.push(`- ${e.type}: ${String(e.value).trim()}`));
        }

        i = exp.endLine + 1;
        expPtr++;
        continue;
      }

      if (lineFields.has(i)) {
        const field = lineFields.get(i);

        if (field.type === 'select') {
          const selected = values[field.label] !== undefined ? values[field.label] : field.currentValue;
          // Só a opção escolhida vai para o texto final.
          output.push(field.prefix + (selected || ''));
        } else {
          const value = values[field.label] !== undefined ? values[field.label] : field.currentValue;
          const sep = value && !/\s$/.test(field.prefix) ? ' ' : '';
          output.push(field.prefix + sep + value);
        }
      } else {
        // Remove o marcador "!" de títulos e rótulos ("## TÍTULO!", "**Rótulo!**").
        output.push(lines[i]
          .replace(/^(\s{0,3}#{1,6}\s+.*?)!\s*$/, '$1')
          .replace(/^(\s*\*\*[^*]+?)!(\*\*\s*)$/, '$1$2'));
      }
      i++;
    }

    return output.join('\n');
  },

  /** True se o modelo abre o formulário guiado. */
  isInteractiveSnippet(snippet) {
    return snippet && snippet.interactive === true;
  }
};

globalThis.SCIUtils = SCIUtils;
if (typeof module !== 'undefined' && module.exports) module.exports = SCIUtils;