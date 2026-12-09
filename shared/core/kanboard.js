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

/**
 * Status dos requisitos no Kanboard SCI (levantados nas sprints em dez/2026).
 * A extensão só age em desenvolvimento e teste:
 *   desenvolvimento: 1 = Em desenvolvimento, 2 = Desenvolvimento parado
 *   teste:           4 = Teste em andamento, 5 = Teste parado
 * Parados que nunca contam como em andamento: 0 = A fazer, 3 = Desenvolvimento finalizado,
 * 8 = Reprovado (lista "Voltou do teste" do dev), 10 = Aprovado. Outros códigos (atividades, por exemplo) só contam como
 * em andamento com o cronômetro aberto, e aparecem sem ações.
 */
const IN_PROGRESS = new Set(["1", "4"]);
const STOPPED = new Set(["0", "2", "3", "5", "8", "10"]);
const RESUME_STATUS = { 2: "1", 5: "4" };
const PAUSE_STATUS = { 1: "2", 4: "5" };
const FASE = { 1: "desenvolvimento", 2: "desenvolvimento", 4: "teste", 5: "teste" };

/** 8 = Reprovado: aparece em "Voltou do teste" para o dev designado no card. */
export const estaReprovado = (status) => String(status ?? "") === "8";

/** "desenvolvimento" ou "teste" quando o status é de uma das duas fases; senão null. */
export const faseDoStatus = (status) => FASE[String(status ?? "")] ?? null;
/** O requisito pode ser pausado pela extensão (1 ou 4). */
export const podePausar = (status) => String(status ?? "") in PAUSE_STATUS;
/** O requisito pode ser retomado pela extensão (2 ou 5). */
export const podeRetomar = (status) => String(status ?? "") in RESUME_STATUS;

const timerFlagOn = (value) => value === true || value === 1 || value === "1";

/** Requisito que pode estar contando tempo. A Designação não entra nessa decisão. */
function subtaskLooksRunning(sub) {
  const status = String(sub?.status ?? "");
  if (IN_PROGRESS.has(status)) return true;
  if (STOPPED.has(status)) return false;
  return timerFlagOn(sub?.is_timer_started);
}

/** Requisitos do card com o cronômetro desta conta aberto. */
function mineEntries(subs, timerById, now = Date.now()) {
  return subs
    .filter((sub) => timerById.get(String(sub.id)) === true)
    .map((sub) => ({
      subtaskId: String(sub.id),
      subtaskTitle: sub.title ?? "",
      status: String(sub.status ?? ""),
      statusName: sub.status_name ?? "",
      fase: faseDoStatus(sub.status),
      start: Number(sub.timer_start_date) ? Number(sub.timer_start_date) * 1000 : now,
      startKnown: Number(sub.timer_start_date) > 0,
      end: 0,
      mine: true,
    }));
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

/** hasSubtaskTimer do usuário logado. Map id -> true/false. */
async function timersFor(creds, subs, userId, stats) {
  const ids = subs.map((sub) => String(sub?.id ?? "")).filter(Boolean);
  const out = new Map();
  if (!ids.length || !userId || userId === "undefined") return out;
  const res = await rpc(creds, ids.map((id) => ({ method: "hasSubtaskTimer", params: { subtask_id: Number(id), user_id: Number(userId) } })), stats);
  ids.forEach((id, i) => out.set(id, !res[i]?.error && timerFlagOn(res[i]?.result)));
  return out;
}

/**
 * Requisitos seus em andamento, por card. Map taskId -> entries
 * ({ subtaskId, subtaskTitle, status, statusName, fase, start, end, mine }).
 * Card sem o seu cronômetro fica com lista vazia.
 */
export async function loadCardEntries({ creds, cards, me, stats }) {
  const result = new Map();
  if (!cards.length) return result;
  const subsRes = await rpc(creds, cards.map((c) => ({ method: "getAllSubtasks", params: { task_id: Number(c.taskId) } })), stats);
  const subsByCard = cards.map((card, i) => ({ card, subs: Array.isArray(subsRes[i]?.result) ? subsRes[i].result : [] }));
  const timerById = await timersFor(creds, subsByCard.flatMap((row) => row.subs.filter(subtaskLooksRunning)), me?.id, stats);
  for (const row of subsByCard) result.set(row.card.taskId, mineEntries(row.subs, timerById));
  return result;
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

/** Comentário da pausa no card. Falha aqui não desfaz a pausa do cronômetro. */
export async function notePause(creds, taskId, userId, comment = PAUSE_COMMENT) {
  try {
    await rpcOne(creds, "createComment", { task_id: Number(taskId), user_id: Number(userId), content: comment });
    return true;
  } catch {
    return false;
  }
}

/**
 * Retoma ou pausa um requisito só pela API, e só em desenvolvimento e teste.
 * retomar: 2 -> 1 ou 5 -> 4 e abre o cronômetro (se a troca de status não tiver aberto).
 * pausar:  fecha o cronômetro (setSubtaskEndTime aceita só subtask_id nesta instalação)
 *          e passa 1 -> 2 ou 4 -> 5.
 * Devolve { ok, fase, statusDepois, error }.
 */
export async function trocarStatusPelaApi(creds, userId, subtaskId, acao) {
  const id = Number(subtaskId);
  const antes = await rpcOne(creds, "getSubtask", { subtask_id: id });
  if (!antes || typeof antes !== "object") return { ok: false, error: "Requisito não encontrado no Kanboard." };
  const atual = String(antes.status ?? "");
  const fase = faseDoStatus(atual);
  const novo = (acao === "retomar" ? RESUME_STATUS : PAUSE_STATUS)[atual];
  if (!novo) {
    const nome = antes.status_name ? `"${antes.status_name}"` : `de código ${atual}`;
    return { ok: false, fase, error: `O requisito está com status ${nome}, sem ${acao === "retomar" ? "retomada" : "pausa"} pela extensão.` };
  }
  const timerAberto = async () => timerFlagOn((await rpc(creds, [{ method: "hasSubtaskTimer", params: { subtask_id: id, user_id: Number(userId) } }]))[0]?.result);
  const calls = acao === "retomar"
    ? [{ method: "updateSubtask", params: { id, task_id: Number(antes.task_id), status: Number(novo) } }]
    : [
      { method: "setSubtaskEndTime", params: { subtask_id: id } },
      { method: "updateSubtask", params: { id, task_id: Number(antes.task_id), status: Number(novo) } },
    ];
  const res = await rpc(creds, calls);
  const update = res.at(-1);
  if (update?.error || !update?.result) return { ok: false, fase, error: `O Kanboard não mudou o status: ${update?.error ?? "sem confirmação"}.` };
  if (acao === "retomar" && !(await timerAberto())) {
    await rpc(creds, [{ method: "setSubtaskStartTime", params: { subtask_id: id, user_id: Number(userId) } }]);
  }
  const aberto = await timerAberto();
  if (aberto !== (acao === "retomar")) {
    return { ok: false, fase, error: acao === "retomar" ? "O Kanboard não abriu o apontamento." : "O Kanboard não fechou o apontamento." };
  }
  return { ok: true, fase, statusDepois: novo, error: "" };
}
