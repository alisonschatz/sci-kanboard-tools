// Serviço da SCI Kanboard Tools na Cloudflare.
//
// Rotas (JSON):
//   GET    /v1/saude        situação do serviço
//   POST   /v1/cadastro     { usuario, token, config } -> { chave, usuario }
//   PUT    /v1/token        { token }                  troca o token (mesma pessoa)
//   PUT    /v1/config       { config }                 horário, dias, sprints, fuso
//   PUT    /v1/expediente   { expediente }             "Iniciar expediente" / "Encerrar o dia"
//   GET    /v1/situacao                                última pausa, pendências, erros
//   DELETE /v1/credenciais                             limpa o token e desconecta os navegadores (cadastro, modelos e backlog ficam)
//   GET    /v1/modelos                                 modelos padrão da equipe (público, com ETag)
//   GET    /v1/modelos/meus                            modelos da pessoa (edições, próprios, ocultos)
//   PUT    /v1/modelos/meus  { biblioteca, atualizadoEm }
//   GET    /v1/preferencias                            configurações da pessoa (perfil, horário, avisos)
//   PUT    /v1/preferencias  { preferencias, atualizadoEm }
//   DELETE /v1/chave                                   desconecta só este navegador
//   /v1/backlog/...                                    backlog de manutenção técnica (src/backlog.js)
// As rotas, menos saúde, cadastro e modelos padrão, pedem "Authorization: Bearer <chave da extensão>".
//
// Agendamento (a cada minuto): quem acabou de sair do horário entra na fila e, depois de
// 5 minutos de tolerância, tem os cronômetros pausados, como a extensão faz quando está aberta.

import { normalizeSettings } from "../../shared/settings.js";
import { backlogRoute } from "./backlog.js";
import "../../shared/snippet-library.js";
import { activeOverride, effectiveWorkTime } from "../../shared/core/schedule.js";
import { readAccount } from "../../shared/core/kanboard.js";
import { decrypt, encrypt, newDeviceKey, sha256 } from "./crypto.js";
import { setupKanboard } from "./kanboard.js";
import { pauseUser } from "./pause.js";

const VERSION = "1.4.0";
const MAX_TENTATIVAS = 15;
const MAX_CORPO = 32 * 1024;
const MAX_BIBLIOTECA = 256 * 1024;
const DIA = 86_400_000;
// Fim do expediente: a pausa espera 5 minutos (a extensão avisa e oferece hora extra nesse tempo).
const TOLERANCIA_FIM = 5 * 60_000;

// ── HTTP ─────────────────────────────────────────────────────────────────

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowed = /^(chrome-extension|moz-extension):\/\//.test(origin) ? origin : "";
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": allowed, Vary: "Origin" } : {}),
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Extensao-Versao, X-Extensao-Origem, X-Extensao-Obrigatoria",
    "Access-Control-Max-Age": "86400",
  };
}

const json = (request, status, data) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request) },
  });

const fail = (request, status, erro) => json(request, status, { ok: false, erro });

async function readBody(request, max = MAX_CORPO) {
  const text = await request.text();
  if (text.length > max) throw Object.assign(new Error("Corpo da requisição grande demais."), { status: 413 });
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error("JSON inválido."), { status: 400 });
  }
}

// ── Versão da extensão ───────────────────────────────────────────────────

/** "5.3.0" do cabeçalho da extensão, ou null. */
const versaoDe = (request) => {
  const v = (request.headers.get("X-Extensao-Versao") || "").trim();
  return /^\d+(\.\d+){0,3}$/.test(v) ? v : null;
};

/** Compara versões "5.10.0" e "5.9.2" número a número. */
function compararVersao(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

const VERSAO_RE = /^\d+(\.\d+){0,3}$/;

/**
 * Versão mínima aceita.
 *  - Padrão (EXTENSAO_VERSAO_MINIMA vazio): a maior versão instalada pela loja
 *    e publicada como obrigatória. Ou seja, cada versão nova na loja passa a
 *    ser a mínima assim que chega aos aparelhos.
 *  - "nenhuma": não exige versão.
 *  - "5.3.0": exige essa versão, no lugar da automática (exceção).
 * Guardada por 5 minutos na memória do Worker, para não consultar o banco a cada pedido.
 */
let minimaCache = { valor: null, ate: 0 };
async function versaoMinima(env, now = Date.now()) {
  const config = String(env.EXTENSAO_VERSAO_MINIMA || "").trim().toLowerCase();
  if (config === "nenhuma") return null;
  if (VERSAO_RE.test(config)) return config;
  if (now < minimaCache.ate) return minimaCache.valor;
  const { results = [] } = await env.DB.prepare(
    "SELECT DISTINCT versao FROM chaves WHERE versao IS NOT NULL AND versao_loja = 1 AND versao_obrigatoria = 1 AND usada_em > ?",
  ).bind(now - 30 * DIA).all();
  minimaCache = { valor: results.map((r) => r.versao).sort(compararVersao).at(-1) ?? null, ate: now + 5 * 60 * 1000 };
  return minimaCache.valor;
}

/** Recusa extensões abaixo da versão mínima (sem o cabeçalho = anterior à 5.3). */
async function versaoRecusada(request, env) {
  const minima = await versaoMinima(env);
  if (!minima) return null;
  const versao = versaoDe(request);
  if (versao && compararVersao(versao, minima) >= 0) return null;
  return json(request, 426, {
    ok: false,
    codigo: "versao-antiga",
    minima,
    erro: `Esta versão da extensão${versao ? ` (${versao})` : ""} não é mais aceita. Atualize para a ${minima} ou mais nova.`,
  });
}

/** Origem e tipo da versão informados pela extensão. */
const origemDe = (request) => ({
  loja: request.headers.get("X-Extensao-Origem") === "loja" ? 1 : 0,
  obrigatoria: request.headers.get("X-Extensao-Obrigatoria") === "0" ? 0 : 1,
});

async function authUser(request, env) {
  const header = request.headers.get("Authorization") || "";
  const key = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (!key) return null;
  const hash = await sha256(key);
  const row = await env.DB.prepare(
    "SELECT u.*, c.usada_em AS chave_usada_em, c.versao AS chave_versao, c.versao_loja AS chave_loja, c.versao_obrigatoria AS chave_obrig FROM chaves c JOIN usuarios u ON u.id = c.usuario_id WHERE c.hash = ?",
  ).bind(hash).first();
  if (!row) return null;
  // "Usada em" só precisa de precisão de horas: grava no máximo a cada 30 minutos,
  // ou na hora em que a extensão do aparelho muda de versão.
  const agora = Date.now();
  const versao = versaoDe(request);
  const { loja, obrigatoria } = origemDe(request);
  const mudou = versao && (versao !== row.chave_versao || loja !== row.chave_loja || obrigatoria !== row.chave_obrig);
  if (!row.chave_usada_em || agora - row.chave_usada_em > 30 * 60 * 1000 || mudou) {
    await env.DB.prepare(
      "UPDATE chaves SET usada_em = ?1, versao = COALESCE(?2, versao), versao_loja = CASE WHEN ?2 IS NULL THEN versao_loja ELSE ?3 END, versao_obrigatoria = CASE WHEN ?2 IS NULL THEN versao_obrigatoria ELSE ?4 END WHERE hash = ?5",
    ).bind(agora, versao, loja, obrigatoria, hash).run();
  }
  const { chave_usada_em: _u, chave_versao: _v, chave_loja: _l, chave_obrig: _o, ...user } = row;
  return { ...user, chave_hash: hash };
}

// ── Validação ────────────────────────────────────────────────────────────

const objeto = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const texto = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

/** Só os campos conhecidos. Senha da Intranet nunca é aceita. */
function limparPreferencias(p) {
  const { settings, perfil, solicitacao, intranet } = objeto(p);
  return {
    settings: normalizeSettings(objeto(settings)),
    perfil: { name: texto(objeto(perfil).name), role: texto(objeto(perfil).role), sector: texto(objeto(perfil).sector) },
    solicitacao: Object.fromEntries(
      ["clienteId", "nomeSolicitante", "emailParaRetorno"].map((k) => [k, texto(objeto(solicitacao)[k])]).filter(([, v]) => v),
    ),
    intranet: { keepAlive: objeto(intranet).keepAlive !== false, user: texto(objeto(intranet).user) },
  };
}

const isTz = (tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Só o que o serviço usa. O resto da configuração fica na extensão. */
function cleanConfig(input, env) {
  const cfg = normalizeSettings(input ?? {});
  return {
    enabled: cfg.enabled,
    autoPause: cfg.autoPause,
    days: cfg.days,
    workIntervals: cfg.workIntervals,
    sprintIds: cfg.sprintIds,
    workingColumnPattern: cfg.workingColumnPattern,
    pausedColumnPattern: cfg.pausedColumnPattern,
    tz: typeof input?.tz === "string" && isTz(input.tz) ? input.tz : env.FUSO_PADRAO,
  };
}

function cleanOverride(input, now) {
  if (!input) return null;
  const mode = input.mode;
  const until = Number(input.until);
  if (!["on", "off"].includes(mode) || !Number.isFinite(until)) return null;
  if (until <= now || until > now + 2 * DIA) return null;
  return { mode, since: Number(input.since) || now, until, auto: !!input.auto };
}

const parse = (text, fallback) => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

const workNow = (cfg, override, now, env) =>
  cfg.enabled !== false && effectiveWorkTime(now, cfg, activeOverride(override, now), cfg.tz || env.FUSO_PADRAO);

/** getMe com o token informado. Devolve a conta ou lança erro com mensagem para a pessoa. */
async function checkToken(user, token) {
  const { rpc } = kanboard;
  const [res] = await rpc({ user, token }, [{ method: "getMe", params: {} }]);
  if (res?.error) throw Object.assign(new Error("O Kanboard não aceitou o token."), { status: 401 });
  const account = readAccount(res?.result);
  if (!account.id) throw Object.assign(new Error("O Kanboard não devolveu o usuário."), { status: 401 });
  return account;
}

// Transporte atual (definido em setupKanboard). Guardado aqui para checkToken e o agendamento.
const kanboard = { rpc: null };

function setup(env) {
  setupKanboard(env, (t) => { kanboard.rpc = t.rpc; });
}

// ── Rotas ────────────────────────────────────────────────────────────────

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const now = Date.now();

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });

  // Versão mínima exigida e a mais nova em uso (sem autenticação).
  if (path === "/v1/versao" && request.method === "GET") {
    const { results = [] } = await env.DB.prepare("SELECT DISTINCT versao FROM chaves WHERE versao IS NOT NULL AND versao_loja = 1 AND usada_em > ?")
      .bind(now - 30 * DIA).all();
    const maisRecente = results.map((r) => r.versao).sort(compararVersao).at(-1) ?? null;
    return json(request, 200, { ok: true, minima: await versaoMinima(env, now), maisRecente });
  }

  if (path === "/v1/saude" && request.method === "GET") {
    return json(request, 200, { ok: true, versao: VERSION, kanboard: env.KANBOARD_URL, hora: new Date(now).toISOString() });
  }

  if (path === "/v1/modelos" && request.method === "GET") {
    const pub = await env.DB.prepare("SELECT versao, publicado_em FROM publicacoes_modelos ORDER BY publicado_em DESC LIMIT 1").first();
    if (!pub) return fail(request, 404, "Nenhum modelo publicado ainda.");
    const etag = `"${pub.versao}"`;
    const cache = { ETag: etag, "Cache-Control": "public, max-age=300" };
    if ((request.headers.get("If-None-Match") || "").includes(pub.versao)) {
      return new Response(null, { status: 304, headers: { ...cache, ...corsHeaders(request) } });
    }
    const { results = [] } = await env.DB.prepare(
      "SELECT id, atalho, nome, categoria, descricao, interativo, texto FROM modelos_equipe ORDER BY ordem",
    ).all();
    const res = json(request, 200, {
      ok: true,
      versao: pub.versao,
      publicadoEm: pub.publicado_em,
      modelos: results.map((m) => ({
        id: m.id,
        trigger: m.atalho,
        name: m.nome,
        replace: m.texto,
        interactive: m.interativo === 1,
        category: m.categoria,
        description: m.descricao,
      })),
    });
    for (const [k, v] of Object.entries(cache)) res.headers.set(k, v);
    return res;
  }

  const recusada = await versaoRecusada(request, env);
  if (recusada) return recusada;

  if (path === "/v1/cadastro" && request.method === "POST") {
    const body = await readBody(request);
    const usuario = String(body.usuario ?? "").trim();
    const token = String(body.token ?? "").trim();
    if (!usuario || !token) return fail(request, 400, "Usuário ou token do Kanboard não informado.");
    const account = await checkToken(usuario, token);
    const cfg = cleanConfig(body.config, env);
    const override = cleanOverride(body.expediente, now);
    const tokenCifrado = await encrypt(env, token);
    await env.DB.prepare(
      `INSERT INTO usuarios (id, usuario, nome, token_cifrado, config, expediente, em_expediente, criado_em, atualizado_em)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
       ON CONFLICT(id) DO UPDATE SET usuario = ?2, nome = ?3, token_cifrado = ?4, config = ?5, expediente = ?6,
         em_expediente = ?7, ultimo_erro = NULL, atualizado_em = ?8`,
    ).bind(account.id, usuario, account.name || account.username || usuario, tokenCifrado, JSON.stringify(cfg),
      override ? JSON.stringify(override) : null, workNow(cfg, override, now, env) ? 1 : 0, now).run();
    const chave = newDeviceKey();
    await env.DB.prepare("INSERT INTO chaves (hash, usuario_id, criada_em, usada_em) VALUES (?, ?, ?, ?)")
      .bind(await sha256(chave), account.id, now, now).run();
    return json(request, 200, { ok: true, chave, usuario: { id: account.id, nome: account.name || account.username } });
  }

  const user = await authUser(request, env);
  if (!user) return fail(request, 401, "Cadastro não encontrado no serviço.");

  const backlog = await backlogRoute({ request, env, user, path, now, json, fail, readBody });
  if (backlog) return backlog;

  if (path === "/v1/token" && request.method === "PUT") {
    const body = await readBody(request);
    const token = String(body.token ?? "").trim();
    if (!token) return fail(request, 400, "Token não informado.");
    const account = await checkToken(user.usuario, token);
    if (String(account.id) !== String(user.id)) return fail(request, 403, "Esse token é de outra pessoa.");
    await env.DB.prepare("UPDATE usuarios SET token_cifrado = ?, ultimo_erro = NULL, atualizado_em = ? WHERE id = ?")
      .bind(await encrypt(env, token), now, user.id).run();
    return json(request, 200, { ok: true });
  }

  if (path === "/v1/config" && request.method === "PUT") {
    const body = await readBody(request);
    const cfg = cleanConfig(body.config, env);
    const override = parse(user.expediente, null);
    await env.DB.prepare("UPDATE usuarios SET config = ?, em_expediente = ?, atualizado_em = ? WHERE id = ?")
      .bind(JSON.stringify(cfg), workNow(cfg, override, now, env) ? 1 : 0, now, user.id).run();
    return json(request, 200, { ok: true });
  }

  if (path === "/v1/expediente" && request.method === "PUT") {
    const body = await readBody(request);
    const override = cleanOverride(body.expediente, now);
    // A mudança de estado é tratada pelo agendamento (ex.: "Encerrar o dia" vira saída do horário).
    await env.DB.prepare("UPDATE usuarios SET expediente = ?, atualizado_em = ? WHERE id = ?")
      .bind(override ? JSON.stringify(override) : null, now, user.id).run();
    return json(request, 200, { ok: true });
  }

  if (path === "/v1/situacao" && request.method === "GET") {
    const cfg = parse(user.config, {});
    return json(request, 200, {
      ok: true,
      usuario: { id: user.id, nome: user.nome },
      emExpediente: user.em_expediente === 1,
      pendente: user.pendente === 1,
      ultimaPausa: parse(user.ultima_pausa, null),
      ultimoErro: user.ultimo_erro || "",
      fuso: cfg.tz || env.FUSO_PADRAO,
      atualizadoEm: user.atualizado_em,
    });
  }

  if (path === "/v1/modelos/meus" && request.method === "GET") {
    const row = await env.DB.prepare("SELECT biblioteca, atualizado_em FROM modelos_pessoais WHERE usuario_id = ?").bind(user.id).first();
    return json(request, 200, { ok: true, biblioteca: row ? parse(row.biblioteca, null) : null, atualizadoEm: row?.atualizado_em ?? 0 });
  }

  if (path === "/v1/modelos/meus" && request.method === "PUT") {
    const body = await readBody(request, MAX_BIBLIOTECA);
    const biblioteca = globalThis.SCILibrary.normalize(body.biblioteca);
    const atualizadoEm = Math.min(Number(body.atualizadoEm) || now, now);
    const atual = await env.DB.prepare("SELECT atualizado_em FROM modelos_pessoais WHERE usuario_id = ?").bind(user.id).first();
    // Vale a alteração mais recente: um navegador desatualizado não sobrescreve o que outro já salvou.
    if (atual && atual.atualizado_em > atualizadoEm) {
      return json(request, 409, { ok: false, erro: "Os modelos no serviço são mais recentes.", atualizadoEm: atual.atualizado_em });
    }
    await env.DB.prepare(
      `INSERT INTO modelos_pessoais (usuario_id, biblioteca, atualizado_em) VALUES (?1, ?2, ?3)
       ON CONFLICT(usuario_id) DO UPDATE SET biblioteca = ?2, atualizado_em = ?3`,
    ).bind(user.id, JSON.stringify(biblioteca), atualizadoEm).run();
    return json(request, 200, { ok: true, atualizadoEm });
  }

  if (path === "/v1/preferencias" && request.method === "GET") {
    const row = await env.DB.prepare("SELECT dados, atualizado_em FROM preferencias WHERE usuario_id = ?").bind(user.id).first();
    return json(request, 200, { ok: true, preferencias: row ? parse(row.dados, null) : null, atualizadoEm: row?.atualizado_em ?? 0 });
  }

  if (path === "/v1/preferencias" && request.method === "PUT") {
    const body = await readBody(request);
    const preferencias = limparPreferencias(body.preferencias);
    const atualizadoEm = Math.min(Number(body.atualizadoEm) || now, now);
    const atual = await env.DB.prepare("SELECT atualizado_em FROM preferencias WHERE usuario_id = ?").bind(user.id).first();
    if (atual && atual.atualizado_em > atualizadoEm) {
      return json(request, 409, { ok: false, erro: "As configurações no serviço são mais recentes.", atualizadoEm: atual.atualizado_em });
    }
    await env.DB.prepare(
      `INSERT INTO preferencias (usuario_id, dados, atualizado_em) VALUES (?1, ?2, ?3)
       ON CONFLICT(usuario_id) DO UPDATE SET dados = ?2, atualizado_em = ?3`,
    ).bind(user.id, JSON.stringify(preferencias), atualizadoEm).run();
    return json(request, 200, { ok: true, atualizadoEm });
  }

  if (path === "/v1/chave" && request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM chaves WHERE hash = ?").bind(user.chave_hash).run();
    return json(request, 200, { ok: true });
  }

  // A pessoa não exclui o cadastro: modelos, preferências e backlog ficam ligados ao id.
  // Limpa só o token (o servidor para de pausar) e desconecta todos os navegadores;
  // ao conectar de novo, o cadastro recebe o token novo.
  if (path === "/v1/credenciais" && request.method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("UPDATE usuarios SET token_cifrado = '', pendente = 0, tentativas = 0, ultimo_erro = NULL, atualizado_em = ? WHERE id = ?").bind(Date.now(), user.id),
      env.DB.prepare("DELETE FROM chaves WHERE usuario_id = ?").bind(user.id),
    ]);
    return json(request, 200, { ok: true });
  }

  return fail(request, 404, "Rota não encontrada.");
}

// ── Agendamento ──────────────────────────────────────────────────────────

/** Uma execução: atualiza quem está no horário e pausa quem acabou de sair. */
export async function runSchedule(env, now = Date.now()) {
  const report = { verificados: 0, entraramNaFila: 0, pausados: 0, erros: 0 };
  // sem token (credenciais limpas) não há o que pausar
  const { results: rows = [] } = await env.DB.prepare("SELECT * FROM usuarios WHERE token_cifrado <> ''").all();
  const writes = [];

  for (const row of rows) {
    report.verificados += 1;
    const cfg = parse(row.config, {});
    let override = parse(row.expediente, null);
    const expired = override && !activeOverride(override, now);
    if (expired) override = null;
    const work = workNow(cfg, override, now, env) ? 1 : 0;
    const left = row.em_expediente === 1 && work === 0;
    const queue = left && cfg.enabled !== false && cfg.autoPause !== false;

    if (queue) {
      report.entraramNaFila += 1;
      row.pendente = 1;
      // pendente_desde no futuro: a pausa só acontece depois da tolerância
      row.pendente_desde = now + TOLERANCIA_FIM;
      row.tentativas = 0;
    }
    // voltou ao expediente durante a tolerância (hora extra): a pausa marcada é cancelada
    const cancelou = work === 1 && row.pendente === 1 && (row.pendente_desde ?? 0) > now;
    if (cancelou) row.pendente = 0;
    if (queue || cancelou || expired || row.em_expediente !== work) {
      writes.push(env.DB.prepare(
        "UPDATE usuarios SET em_expediente = ?, expediente = ?, pendente = ?, pendente_desde = ?, tentativas = ? WHERE id = ?",
      ).bind(work, override ? JSON.stringify(override) : null, row.pendente, row.pendente_desde, row.tentativas, row.id));
    }
  }
  if (writes.length) await env.DB.batch(writes);

  const max = Math.max(1, Number(env.MAX_POR_EXECUCAO) || 8);
  const queue = rows.filter((r) => r.pendente === 1 && (r.pendente_desde ?? 0) <= now).sort((a, b) => (a.pendente_desde ?? 0) - (b.pendente_desde ?? 0)).slice(0, max);
  for (const row of queue) {
    const cfg = normalizeSettings(parse(row.config, {}));
    try {
      const creds = { user: row.usuario, token: await decrypt(env, row.token_cifrado) };
      const result = await pauseUser({ creds, me: { id: String(row.id), name: row.nome, username: row.usuario }, cfg, rpc: kanboard.rpc });
      const done = result.falhas === 0;
      const tentativas = done ? 0 : row.tentativas + 1;
      const desistir = !done && tentativas >= MAX_TENTATIVAS;
      const okItens = result.itens.filter((i) => i.ok);
      await env.DB.prepare(
        `UPDATE usuarios SET pendente = ?, tentativas = ?, ultimo_erro = ?,
           ultima_pausa = COALESCE(?, ultima_pausa) WHERE id = ?`,
      ).bind(done || desistir ? 0 : 1, tentativas,
        done ? null : `${result.falhas} apontamento(s) não pausaram.`,
        okItens.length ? JSON.stringify({ at: now, itens: okItens }) : null, row.id).run();
      report.pausados += okItens.length;
    } catch (e) {
      report.erros += 1;
      const tokenRecusado = e?.message === "token-invalido";
      const tentativas = row.tentativas + 1;
      const desistir = tokenRecusado || tentativas >= MAX_TENTATIVAS;
      await env.DB.prepare("UPDATE usuarios SET pendente = ?, tentativas = ?, ultimo_erro = ? WHERE id = ?")
        .bind(desistir ? 0 : 1, tentativas,
          tokenRecusado ? "O Kanboard recusou o token salvo." : String(e?.message ?? e),
          row.id).run();
    }
  }
  return report;
}

export default {
  async fetch(request, env) {
    setup(env);
    try {
      return await route(request, env);
    } catch (e) {
      const status = e?.status || (e?.message === "token-invalido" ? 401 : 500);
      if (status >= 500) {
        console.error(e); // motivo técnico: npm run logs
        return fail(request, status, "Serviço da equipe indisponível no momento.");
      }
      return fail(request, status, e.message === "token-invalido" ? "O Kanboard não aceitou o token." : e.message);
    }
  },

  async scheduled(event, env, ctx) {
    setup(env);
    ctx.waitUntil(runSchedule(env, event.scheduledTime).then((r) => {
      if (r.entraramNaFila || r.pausados || r.erros) console.log("agendamento", JSON.stringify(r));
    }));
  },
};
