// Leitura enxuta do Kanboard e pausa de requisito pela API.
//
// Várias sprints, uma chamada getBoard por sprint. Só as colunas EM * têm os requisitos consultados.
// A Designação não decide de quem é o requisito: nesta instalação o card pode estar
// com João e o cronômetro com Alison. O que conta é hasSubtaskTimer do usuário da API
// num requisito em andamento (status 1, status 4 ou "Teste em andamento").
// A descrição do card é descartada.
// setSubtaskEndTime encerra o cronômetro. O comentário da pausa vai em createComment;
// se a API recusar o fim do cronômetro, a página do card confirma a pausa com o mesmo texto.

// Núcleo compartilhado pela extensão e pelo serviço na Cloudflare.
// O transporte (como chamar a API JSON-RPC) é injetado por quem usa:
// a extensão usa fetch com limite de tempo; o serviço usa o fetch do Worker.

let transport = null;

/** transport: { rpc(creds, calls, stats) -> [{ result } | { error }] } */
export function useTransport(t) {
  transport = t;
}

function rpc(creds, calls, stats) {
  if (!transport) throw new Error("Transporte do Kanboard não configurado.");
  return transport.rpc(creds, calls, stats);
}

async function rpcOne(creds, method, params, stats) {
  const [r] = await rpc(creds, [{ method, params }], stats);
  if (r?.error) throw new Error(`${method}: ${r.error}`);
  return r?.result;
}

const unaccent = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/**
 * Classifica a coluna pelo nome: "paused" (PAUSADO/PARADO), "working" (EM ...) ou null.
 * Os padrões (regex, sem acento e maiúsculo) vêm de cfg.
 */
export function classifyColumn(name, cfg) {
  const n = unaccent(name).toUpperCase().trim();
  if (new RegExp(cfg.pausedColumnPattern, "i").test(n)) return "paused";
  if (new RegExp(cfg.workingColumnPattern, "i").test(n)) return "working";
  return null;
}

export const PAUSE_COMMENT = "pausa";

/** getMe desta instalação nem sempre usa id/name/username. */
export function readAccount(user) {
  const id = user?.id ?? user?.user_id ?? user?.userId ?? "";
  const name = user?.name || user?.fullname || user?.full_name || user?.nome || user?.realname || "";
  const username = user?.username || user?.user_name || user?.login || "";
  const email = String(user?.email || "").split("@")[0];
  return { id: String(id ?? ""), name: String(name || ""), username: String(username || ""), email };
}

/** 1 = em desenvolvimento, 4 = teste em andamento. Outro status só entra se o cronômetro estiver ligado. */
const IN_PROGRESS = new Set(["1", "4"]);
const STATUS_LABELS = ["status_name", "status_title", "status_label", "test_status", "status_test"];

const timerFlagOn = (value) => value === true || value === 1 || value === "1";

/** Requisito que pode estar contando tempo. A Designação não entra nessa decisão. */
export function subtaskLooksRunning(sub) {
  if (!sub) return false;
  if (IN_PROGRESS.has(String(sub.status ?? ""))) return true;
  const label = STATUS_LABELS.map((key) => sub?.[key]).filter((value) => typeof value === "string").join(" ");
  if (/teste em andamento|em desenvolvimento|em andamento|in[\s-]?progress/i.test(label)) return true;
  return timerFlagOn(sub.is_timer_started);
}

/**
 * Separa os requisitos cujo cronômetro é desta conta.
 * timerById: id do requisito -> true quando hasSubtaskTimer confirmou, false quando negou.
 */
export function mineEntries(card, subs, timerById, who, now = Date.now()) {
  const entries = [];
  const seen = [];
  const interesting = /teste/i.test(card.columnName ?? "");
  for (const sub of subs) {
    const running = subtaskLooksRunning(sub);
    const timer = running ? timerById.get(String(sub.id)) : undefined;
    const keep = timer === true;
    if (keep || (interesting && seen.length < 12)) {
      const row = {
        taskId: card.taskId,
        status: sub.status ?? "",
        status_name: sub.status_name ?? "",
        user_id: sub.user_id ?? "",
        name: sub.name || sub.username || "",
        keep,
      };
      if (running) row.timer = timer === true;
      if (running && timerById.errors?.get(String(sub.id))) row.timerError = timerById.errors.get(String(sub.id));
      seen.push(row);
    }
    if (!keep) continue;
    entries.push({
      user: who,
      subtaskId: String(sub.id),
      subtaskTitle: sub.title ?? "",
      start: Number(sub.timer_start_date) ? Number(sub.timer_start_date) * 1000 : now,
      end: 0,
      mine: true,
    });
  }
  return { entries, seen };
}

/** Todas as sprints informadas (números separados por vírgula, espaço ou ponto e vírgula). */
export function selectedSprints(sprintIds) {
  const ids = String(sprintIds ?? "").split(/[\s,;]+/).filter((id) => /^\d+$/.test(id));
  return [...new Set(ids)];
}

/**
 * Todos os cards da sprint, sem descrição.
 * A coluna só serve para o aviso de cronômetro. Não decide se o card entra na lista.
 */
export function readBoard(board, cfg) {
  const columns = [];
  const cards = [];
  const seen = new Set();
  for (const lane of Array.isArray(board) ? board : []) {
    for (const col of lane?.columns ?? []) {
      const title = col.title ?? "";
      const kind = classifyColumn(title, cfg);
      const tasks = Array.isArray(col.tasks) ? col.tasks : [];
      columns.push({ title, tasks: tasks.length, read: true });
      for (const task of tasks) {
        const taskId = String(task?.id ?? "");
        if (!taskId || seen.has(taskId)) continue;
        seen.add(taskId);
        cards.push({
          taskId,
          title: task.title ?? "",
          columnId: String(col.id ?? ""),
          columnName: title,
          columnKind: kind,
          ownerId: String(task.owner_id ?? ""),
        });
      }
    }
  }
  return { columns, cards };
}

/** hasSubtaskTimer do usuário logado. Map id -> true/false, com .errors quando a API recusa a pergunta. */
async function timersFor(creds, subs, userId, stats) {
  const ids = subs.map((sub) => String(sub?.id ?? "")).filter(Boolean);
  const out = new Map();
  out.errors = new Map();
  if (!ids.length || userId === undefined || userId === null || userId === "" || userId === "undefined") return out;
  const res = await rpc(
    creds,
    ids.map((id) => ({
      method: "hasSubtaskTimer",
      params: { subtask_id: Number(id), user_id: Number(userId) },
    })),
    stats,
  );
  ids.forEach((id, i) => {
    if (res[i]?.error) out.errors.set(id, res[i].error);
    out.set(id, !res[i]?.error && timerFlagOn(res[i]?.result));
  });
  return out;
}

/**
 * Requisitos seus em andamento. entries: { user, subtaskId, subtaskTitle, start, end }.
 * Card sem o seu cronômetro fica com lista vazia e não entra em "Em andamento".
 */
export async function loadCardEntries({ creds, cards, me, myName, stats }) {
  const result = new Map();
  const seen = [];
  if (!cards.length) return Object.assign(result, { seen });
  const who = myName || me?.name || me?.username || "eu";

  const subsRes = await rpc(
    creds,
    cards.map((c) => ({ method: "getAllSubtasks", params: { task_id: Number(c.taskId) } })),
    stats,
  );
  const subsByCard = cards.map((card, i) => ({
    card,
    error: subsRes[i]?.error,
    subs: Array.isArray(subsRes[i]?.result) ? subsRes[i].result : [],
  }));
  const running = subsByCard.flatMap((row) => row.subs.filter(subtaskLooksRunning));
  const timerById = await timersFor(creds, running, me?.id, stats);

  for (const row of subsByCard) {
    const interesting = /teste/i.test(row.card.columnName ?? "");
    if (row.error && interesting) seen.push({ taskId: row.card.taskId, error: row.error });
    if (interesting && !row.error && !row.subs.length) {
      seen.push({ taskId: row.card.taskId, status: "", status_name: "", user_id: "", name: "", keep: false, empty: true });
    }
    const picked = mineEntries(row.card, row.error ? [] : row.subs, timerById, who);
    seen.push(...picked.seen);
    result.set(row.card.taskId, picked.entries);
  }
  result.seen = seen;
  return result;
}

/** Para os cronômetros indicados. Devolve [{ id, ok, error? }] na mesma ordem, sem ids repetidos. */
export async function stopSubtaskTimers(creds, userId, subtaskIds) {
  const ids = [...new Set((subtaskIds ?? []).map((id) => String(id)).filter(Boolean))];
  if (!ids.length) return [];
  const res = await rpc(
    creds,
    ids.map((id) => ({
      method: "setSubtaskEndTime",
      params: { subtask_id: Number(id), user_id: Number(userId) },
    })),
  );
  return ids.map((id, i) => ({
    id,
    ok: res[i].result === true || res[i].result === 1 || res[i].result === "1",
    error: res[i].error,
  }));
}

/** getSubtask de vários requisitos numa chamada. Map id -> requisito, ou null se não existe mais. */
export async function getSubtasksByIds(creds, subtaskIds, stats) {
  const ids = [...new Set((subtaskIds ?? []).map(String).filter((id) => /^\d+$/.test(id)))];
  const out = new Map();
  if (!ids.length) return out;
  const res = await rpc(creds, ids.map((id) => ({ method: "getSubtask", params: { subtask_id: Number(id) } })), stats);
  ids.forEach((id, i) => {
    if (res[i]?.error) return; // sem resposta: não decide nada sobre esse requisito
    const sub = res[i]?.result;
    if (sub && typeof sub === "object") out.set(id, sub);
    else if (sub === null || sub === false) out.set(id, null); // o Kanboard não achou o requisito
  });
  return out;
}

/** Dos requisitos informados, os que ainda têm o cronômetro desta pessoa aberto. */
export async function stillOpenTimers(creds, userId, subtaskIds) {
  const ids = [...new Set((subtaskIds ?? []).map(String).filter(Boolean))];
  if (!ids.length) return new Set();
  const res = await rpc(creds, ids.map((id) => ({
    method: "hasSubtaskTimer",
    params: { subtask_id: Number(id), user_id: Number(userId) },
  })));
  return new Set(ids.filter((id, i) => !res[i]?.error && timerFlagOn(res[i]?.result)));
}

/** Ids dos requisitos deste card cujo cronômetro é do usuário logado. */
export async function openTimerIds(creds, taskId, userId) {
  const subs = await rpcOne(creds, "getAllSubtasks", { task_id: Number(taskId) });
  const list = Array.isArray(subs) ? subs : [];
  const timerById = await timersFor(creds, list.filter(subtaskLooksRunning), userId);
  return list.filter((sub) => timerById.get(String(sub.id)) === true).map((sub) => String(sub.id));
}

/** Comentário da pausa no card. Falha aqui não desfaz a pausa do cronômetro. */
export async function notePause(creds, taskId, userId, comment = PAUSE_COMMENT) {
  try {
    await rpcOne(creds, "createComment", {
      task_id: Number(taskId),
      user_id: Number(userId),
      content: comment,
    });
    return true;
  } catch {
    return false;
  }
}
