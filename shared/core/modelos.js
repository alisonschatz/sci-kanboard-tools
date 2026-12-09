// Modelos padrão da equipe: formato do arquivo modelos/padroes.json e validação.
//
// O mesmo código valida o arquivo no GitHub (scripts/modelos.mjs), no serviço
// (antes de gravar no banco) e na extensão (antes de usar). Sem dependências.

export const ARQUIVO_VERSAO = 1;

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ATALHO = /^:[a-z0-9][a-z0-9_-]*$/;
const MAX_TEXTO = 20000;

const isText = (v) => typeof v === "string";

/** "texto" pode ser uma string ou uma lista de linhas (mais fácil de editar e revisar). */
export function textoDe(texto) {
  return Array.isArray(texto) ? texto.map(String).join("\n") : String(texto ?? "");
}

/**
 * Valida o arquivo. Devolve { ok, erros: [string], modelos: [modelo interno] }.
 * Modelo interno: { id, trigger, name, replace, interactive, assinatura, category, description }
 * (os nomes que a biblioteca da extensão já usa).
 */
export function validarArquivo(data) {
  const erros = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, erros: ["O arquivo precisa ser um objeto JSON."], modelos: [] };
  }
  if (data.versao !== ARQUIVO_VERSAO) erros.push(`"versao" precisa ser ${ARQUIVO_VERSAO}.`);
  if (!Array.isArray(data.modelos) || !data.modelos.length) {
    erros.push('"modelos" precisa ser uma lista com pelo menos um modelo.');
    return { ok: false, erros, modelos: [] };
  }

  const ids = new Set();
  const atalhos = new Set();
  const modelos = [];
  data.modelos.forEach((m, i) => {
    const onde = `Modelo ${i + 1}${m?.atalho ? ` (${m.atalho})` : ""}`;
    if (!m || typeof m !== "object") {
      erros.push(`${onde}: precisa ser um objeto.`);
      return;
    }
    const id = String(m.id ?? "");
    const atalho = String(m.atalho ?? "");
    const nome = String(m.nome ?? "").trim();
    const texto = textoDe(m.texto);

    if (!ID.test(id)) erros.push(`${onde}: "id" usa só letras minúsculas, números e hífen (ex.: aprovacao-solicitacao).`);
    else if (ids.has(id)) erros.push(`${onde}: o id "${id}" já existe em outro modelo.`);
    if (!ATALHO.test(atalho)) erros.push(`${onde}: "atalho" começa com ":" e usa letras minúsculas, números, "-" ou "_" (ex.: :aprovar).`);
    else if (atalhos.has(atalho)) erros.push(`${onde}: o atalho "${atalho}" já existe em outro modelo.`);
    if (!nome) erros.push(`${onde}: "nome" é obrigatório.`);
    if (!(isText(m.texto) || (Array.isArray(m.texto) && m.texto.every(isText)))) erros.push(`${onde}: "texto" é uma string ou uma lista de linhas.`);
    else if (!texto.trim()) erros.push(`${onde}: "texto" está vazio.`);
    else if (texto.length > MAX_TEXTO) erros.push(`${onde}: "texto" passa de ${MAX_TEXTO} caracteres.`);
    if (m.interativo !== undefined && typeof m.interativo !== "boolean") erros.push(`${onde}: "interativo" é true ou false.`);
    if (m.assinatura !== undefined && typeof m.assinatura !== "boolean") erros.push(`${onde}: "assinatura" é true ou false.`);
    if (atalho === ":ass") erros.push(`${onde}: o atalho ":ass" é o da assinatura, que não é um modelo.`);
    if (m.categoria !== undefined && !isText(m.categoria)) erros.push(`${onde}: "categoria" é um texto.`);
    if (m.descricao !== undefined && !isText(m.descricao)) erros.push(`${onde}: "descricao" é um texto.`);
    const extras = Object.keys(m).filter((k) => !["id", "atalho", "nome", "categoria", "descricao", "interativo", "assinatura", "texto"].includes(k));
    if (extras.length) erros.push(`${onde}: campo desconhecido ${extras.map((k) => `"${k}"`).join(", ")}.`);

    ids.add(id);
    atalhos.add(atalho);
    modelos.push({
      id,
      trigger: atalho,
      name: nome || atalho,
      replace: texto.replace(/\r\n/g, "\n").trimEnd(),
      interactive: m.interativo === true,
      assinatura: m.assinatura !== false,
      category: isText(m.categoria) ? m.categoria.trim() : "",
      description: isText(m.descricao) ? m.descricao.trim() : "",
    });
  });

  return { ok: erros.length === 0, erros, modelos: erros.length ? [] : modelos };
}

/** Lista de modelos internos válida (vinda do serviço ou do cache)? */
export function modelosValidos(lista) {
  return Array.isArray(lista) && lista.length > 0
    && lista.every((m) => m && ATALHO.test(String(m.trigger ?? "")) && isText(m.name) && isText(m.replace) && m.replace.trim());
}

/** Hash curto e estável do conteúdo (identifica a versão publicada). */
export async function hashModelos(modelos) {
  const data = new TextEncoder().encode(JSON.stringify(modelos));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
