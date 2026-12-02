// Monitor de cronômetro: confere periodicamente se os seus cards no Kanboard estão
// com o cronômetro coerente com a coluna e com o expediente configurado.

import "../../shared/messages.js";
import "../../shared/platform.js";
import { KANBOARD_URL, SETTINGS_KEY, getSettings } from "./config.js";
import { TTL, clearCache, isFresh, loadCache, saveCache } from "./cache.js";
import { fetchKanboard, getCreds, rpcOne } from "./api.js";
import {
  PAUSE_COMMENT,
  loadCardEntries,
  readAccount,
  notePause,
  openTimerIds,
  readBoard,
  selectedSprints,
  stopSubtaskTimers,
} from "./kanboard.js";
import { evaluate, isLoginPage, isMe, isWorkTime, parseConfirmForm, parseSubtasks, samePerson } from "./logic.js";

const Message = globalThis.SKTMessage;

const ALARM = "monitorTick";
const ICON = chrome.runtime.getURL("assets/icons/icon128.png");
const SNOOZE_MINUTES = 60;

let inflight = null;

export const STATUS_KEY = "monitorStatus";
const REPORT_KEY = "monitorReport";
const SENT_KEY = "monitorSent";
const PAUSED_KEY = "monitorPausedByUs";
const SNOOZE_KEY = "monitorSnoozeUntil";
// Pausa do expediente inteiro, pedida no popup: { reason, since }. Vale só no trecho de trabalho atual.
const DAYPAUSE_KEY = "monitorDayPause";
// Cards que a extensão pausou e que continuam parados: aparecem no popup até serem retomados no Kanboard.
const MYPAUSED_KEY = "monitorMyPaused";

export const cardUrl = (ref) => {
  const [sprint, task] = (ref ?? "").split("/");
  return task ? `${KANBOARD_URL}/sprint/${sprint}/solicitacao/${task}` : `${KANBOARD_URL}/listar/43`;
};

// ── Notificações ─────────────────────────────────────────────────────────

async function isSnoozed() {
  const { [SNOOZE_KEY]: until = 0 } = await chrome.storage.local.get(SNOOZE_KEY);
  return until > Date.now();
}

export async function snooze(minutes = SNOOZE_MINUTES) {
  const until = minutes > 0 ? Date.now() + minutes * 60_000 : 0;
  await chrome.storage.local.set({ [SNOOZE_KEY]: until });
  return until;
}

// ── Registro de pausados por nós (exibição no popup) ─────────────────────

async function loadDayPause() {
  const { [DAYPAUSE_KEY]: pause } = await chrome.storage.local.get(DAYPAUSE_KEY);
  return pause?.since ? pause : null;
}

async function clearDayPause() {
  await chrome.storage.local.remove(DAYPAUSE_KEY);
}

async function loadMyPaused() {
  const { [MYPAUSED_KEY]: list = [] } = await chrome.storage.local.get(MYPAUSED_KEY);
  return Array.isArray(list) ? list : [];
}

async function saveMyPaused(list) {
  await chrome.storage.local.set({ [MYPAUSED_KEY]: list });
}

async function addMyPaused(items) {
  const current = await loadMyPaused();
  const seen = new Set(current.map((item) => `${item.ref}:${item.subtaskId}`));
  const fresh = (items ?? []).filter((item) => item?.ref && item?.subtaskId && !seen.has(`${item.ref}:${item.subtaskId}`));
  if (fresh.length) await saveMyPaused([...current, ...fresh]);
}

function notify(id, title, message, ref, { snoozable = true } = {}) {
  chrome.notifications.create(id, globalThis.SKTPlatform.notificationOptions({
    type: "basic",
    iconUrl: ICON,
    title,
    message,
    priority: 2,
    requireInteraction: true,
    contextMessage: ref ? "Clique para abrir o card" : "SCI Kanboard Tools",
    buttons: snoozable ? [{ title: `Silenciar avisos por ${SNOOZE_MINUTES} min` }] : undefined,
  }));
  chrome.storage.session.set({ [`notif:${id}`]: ref ?? "" });
}

/** Evita repetir o mesmo aviso antes do intervalo configurado. */
async function shouldNotify(key, cfg) {
  const { [SENT_KEY]: sent = {} } = await chrome.storage.local.get(SENT_KEY);
  const now = Date.now();
  if (sent[key] && now - sent[key] < cfg.renotifyEveryMinutes * 60_000) return false;
  sent[key] = now;
  for (const k of Object.keys(sent)) if (now - sent[k] > 24 * 3_600_000) delete sent[k];
  await chrome.storage.local.set({ [SENT_KEY]: sent });
  return true;
}

async function setBadge(status) {
  let text = "";
  let color = "#38486c";
  if (status.state === "error") {
    text = "!";
    color = "#c62828";
  } else if (status.alerts?.length) {
    text = String(status.alerts.length);
    color = "#d97706";
  }
  await chrome.action.setBadgeText({ text });
  if (text) await chrome.action.setBadgeBackgroundColor({ color });
}

async function publish(status, report) {
  status.at = Date.now();
  status.snoozedUntil = (await chrome.storage.local.get(SNOOZE_KEY))[SNOOZE_KEY] ?? 0;
  await chrome.storage.local.set({ [STATUS_KEY]: status, [REPORT_KEY]: report });
  await setBadge(status);
}

const DAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function scheduleText(cfg) {
  const [m, t] = cfg.workIntervals;
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => cfg.days.includes(d));
  const dayText = days.join() === "1,2,3,4,5" ? "seg a sex" : days.map((d) => DAY_SHORT[d]).join(", ");
  return `${m.start}–${m.end} e ${t.start}–${t.end} · ${dayText}`;
}

// ── Verificação ──────────────────────────────────────────────────────────

const errorText = (e) => String(e?.message ?? e);

/** Uma leitura lenta não apaga a última lista boa. O popup deixa de piscar o erro a cada minuto. */
async function keepIfSlow(e, status) {
  if (!/demorou demais|Failed to fetch|NetworkError/i.test(errorText(e))) return false;
  const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
  if (!prev || !["working", "off"].includes(prev.state)) return false;
  if (Date.now() - (prev.at || 0) > TTL.offHoursIdle) return false;
  status.state = prev.state;
  status.cards = prev.cards ?? [];
  status.alerts = prev.alerts ?? [];
  status.schedule = prev.schedule;
  status.workTime = prev.workTime;
  status.me = prev.me;
  status.error = "";
  return true;
}

async function apiFailure(e, status, cfg) {
  if (await keepIfSlow(e, status)) return;
  status.state = "error";
  if (e?.message === "token-invalido") {
    status.error = "O Kanboard recusou seu usuário ou token da API. Atualize-os nas Configurações.";
    if (cfg.alertsEnabled && await shouldNotify("token", cfg))
      notify("token", "Acesso ao Kanboard recusado", status.error, "", { snoozable: false });
  } else if (/Failed to fetch|NetworkError|demorou demais/i.test(errorText(e))) {
    status.error = /demorou demais/i.test(errorText(e))
      ? errorText(e)
      : "Não foi possível conectar ao Kanboard. Verifique sua conexão ou a VPN.";
  } else {
    status.error = errorText(e);
  }
  const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
  if (prev?.cards?.length) status.cards = prev.cards;
}

/**
 * Executa uma verificação. force = ignora o cache (botão "Verificar agora").
 * Retorna o status publicado para o popup.
 */
export function check({ force = false } = {}) {
  if (inflight) return inflight;
  const status = { state: "idle", alerts: [], cards: [] };
  const report = { at: new Date().toLocaleString("pt-BR"), force };
  inflight = (async () => {
    try {
      await runCheck(status, report, force);
    } catch (e) {
      report.error = errorText(e);
      if (!(await keepIfSlow(e, status))) {
        status.state = "error";
        status.error = errorText(e);
        const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
        if (prev?.cards?.length) status.cards = prev.cards;
      }
    }
    await publish(status, report);
    return status;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function runCheck(status, report, force) {
  const cfg = await getSettings();
  if (!cfg.enabled) {
    status.state = "disabled";
    return;
  }

  const creds = await getCreds();
  if (!creds) {
    status.state = "not-configured";
    return;
  }

  const cache = await loadCache();
  if (cache.scope !== "mine-v9") {
    cache.boards = {};
    cache.tracking = {};
    cache.myOpen = [];
    cache.spent = {};
    cache.board = null;
    cache.scope = "mine-v9";
  }
  const stats = { hits: 0, fetched: 0 };
  report.cache = stats;

  const sprintIds = selectedSprints(cfg.sprintIds);
  report.sprints = sprintIds;
  if (!sprintIds.length) {
    status.state = "choose-sprint";
    return;
  }

  const workTime = isWorkTime(new Date(), cfg);
  status.schedule = { source: "manual", reason: scheduleText(cfg) };
  status.workTime = workTime;

  // Pausa do expediente: vale só dentro do trecho de trabalho. Fora dele, expira sozinha.
  let dayPause = await loadDayPause();
  if (dayPause && !workTime) {
    await clearDayPause();
    dayPause = null;
  }
  status.dayPause = dayPause;
  status.state = dayPause ? "day-paused" : workTime ? "working" : "off";

  // Fora do expediente e sem cronômetro meu conhecido: reaproveita o último resultado.
  if (!force && !workTime && cache.myOpen.length === 0 && isFresh(cache.lastScan, TTL.offHoursIdle)) {
    const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
    status.cards = prev?.cards ?? [];
    status.me = prev?.me;
    report.skipped = "fora do expediente, sem cronômetro aberto";
    await saveCache(cache);
    return;
  }

  // 1) Usuário. Uma chamada, guardada por um dia.
  let me = cache.me;
  try {
    if (!isFresh(me?.at, TTL.me) || me?.v !== 2) {
      const user = await rpcOne(creds, "getMe", {}, stats);
      me = cache.me = { at: Date.now(), v: 2, ...readAccount(user) };
    } else stats.hits += 1;
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }
  const aliases = [cfg.myName, me.name, me.username, me.email, creds.user].filter(Boolean);
  const myName = aliases[0] || "";
  status.me = myName;
  report.user = { id: me.id, name: me.name || "", username: me.username || creds.user || "" };

  // 2) Os quadros das sprints. Descrições não são guardadas.
  //    Uma sprint com erro não derruba as outras; só falha tudo se todas falharem.
  cache.boards ??= {};
  for (const id of Object.keys(cache.boards)) if (!sprintIds.includes(id)) delete cache.boards[id];
  const snapshot = { columns: [], cards: [] };
  const failures = [];
  const failedSprints = new Set();
  let firstError = null;
  for (const id of sprintIds) {
    try {
      const cached = cache.boards[id];
      if (!force && cached && isFresh(cached.at, TTL.board)) {
        stats.hits += 1;
      } else {
        const board = await rpcOne(creds, "getBoard", { project_id: Number(id) }, stats);
        if (!Array.isArray(board)) throw new Error(`O Kanboard não devolveu o quadro da sprint ${id}.`);
        const snap = readBoard(board, cfg);
        cache.boards[id] = { at: Date.now(), columns: snap.columns, cards: snap.cards };
      }
      const cachedBoard = cache.boards[id];
      snapshot.columns.push(...cachedBoard.columns.map((col) => ({ ...col, sprint: id })));
      snapshot.cards.push(...cachedBoard.cards.map((c) => ({ ...c, projectId: id })));
    } catch (e) {
      firstError ??= e;
      failedSprints.add(id);
      failures.push(`${id}: ${errorText(e)}`);
    }
  }
  if (failures.length === sprintIds.length) {
    await apiFailure(firstError, status, cfg);
    return;
  }
  if (failures.length) report.boardErrors = failures;
  report.columns = snapshot.columns;
  report.testCards = snapshot.cards
    .filter((card) => /teste/i.test(card.columnName ?? ""))
    .map((card) => ({ taskId: card.taskId, title: card.title, column: card.columnName }));
  report.columnCards = snapshot.cards.length;
  const candidates = snapshot.cards.map((c) => ({ ...c, ref: `${c.projectId}/${c.taskId}` }));
  const watched = candidates.filter((card) => card.columnKind === "working" || /teste/i.test(card.columnName ?? ""));
  report.watched = watched.length;

  // 3) Cronômetros dos cards
  const loadEntries = async (list) => {
    const map = await loadCardEntries({ creds, cards: list, me, myName, aliases, stats });
    report.requirements = [...(report.requirements ?? []), ...(map.seen ?? [])];
    for (const c of list) cache.tracking[c.taskId] = { at: Date.now(), entries: map.get(c.taskId) ?? [] };
  };
  let cards, alerts, toPause;
  try {
    const needs = (c) => {
      const cached = cache.tracking[c.taskId];
      const ttl = cache.myOpen.includes(c.taskId) ? 0 : TTL.tracking;
      return force || !cached || !isFresh(cached.at, ttl);
    };
    const stale = watched.filter(needs);
    try {
      await loadEntries(stale);
    } catch (e) {
      report.requirements = [...(report.requirements ?? []), { error: errorText(e) }];
    }
    stats.hits += watched.length - stale.length;
    const staleIds = new Set(stale.map((c) => c.taskId));
    cards = watched.map((c) => ({
      ...c,
      entries: cache.tracking[c.taskId]?.entries ?? [],
      fromCache: !staleIds.has(c.taskId),
    }));

    ({ alerts, toPause } = evaluate({ cards, myName, workTime, cfg }));
    await fillTestPages({ cards, me, myName, aliases, cache, report });
    ({ alerts, toPause } = evaluate({ cards, myName, workTime, cfg }));
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }

  const ids = new Set(candidates.map((c) => c.taskId));
  for (const id of Object.keys(cache.tracking)) if (!ids.has(id)) delete cache.tracking[id];
  cache.myOpen = cards.filter((c) => c.entries.some((e) => !e.end && e.mine)).map((c) => c.taskId);
  cache.lastScan = Date.now();
  await saveCache(cache);

  status.alerts = dayPause ? [] : alerts.map(({ key, ref, title, message }) => ({ key, ref, title, message }));
  const runningCards = cards
    .map((c) => {
      const running = c.entries.filter((e) => !e.end && e.mine);
      return {
        ref: c.ref,
        taskId: c.taskId,
        title: c.title,
        column: c.columnName,
        kind: c.columnKind,
        running: running.length > 0,
        subtask: running[0]?.subtaskTitle ?? "",
        mine: running.length > 0,
      };
    })
    .filter((c) => c.mine);

  // Cards que pausamos e continuam parados: ficam na lista, sinalizados como pausados.
  // Sai do registro quem foi retomado no Kanboard ou saiu das sprints acompanhadas.
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  const runningRefs = new Set(runningCards.map((c) => c.ref));
  const runningSubs = new Set();
  for (const c of cards) for (const e of c.entries) if (!e.end && e.mine) runningSubs.add(`${c.ref}:${e.subtaskId}`);
  const registry = await loadMyPaused();
  const stillPaused = [];
  let registryChanged = false;
  for (const item of registry) {
    const [sprint] = String(item.ref).split("/");
    const live = byRef.get(item.ref);
    if (!live) {
      // Sprint com erro nesta rodada: mantém sem revalidar.
      if (failedSprints.has(sprint)) stillPaused.push(item);
      else registryChanged = true;
      continue;
    }
    if (runningSubs.has(`${item.ref}:${item.subtaskId}`)) {
      registryChanged = true;
      continue;
    }
    const fresh = { ...item, title: live.title, column: live.columnName };
    if (fresh.title !== item.title || fresh.column !== item.column) registryChanged = true;
    stillPaused.push(fresh);
  }
  if (registryChanged) await saveMyPaused(stillPaused);
  status.cards = [
    ...runningCards,
    ...stillPaused
      .filter((item) => !runningRefs.has(item.ref))
      .map((item) => ({
        ref: item.ref,
        taskId: item.taskId,
        title: item.title,
        column: item.column,
        kind: "",
        running: false,
        paused: true,
        subtask: item.subtaskTitle ?? "",
        mine: false,
      })),
  ];
  report.alerts = status.alerts.map((a) => a.message);
  report.inProgress = runningCards.length;
  report.paused = stillPaused.length;
  report.toPause = toPause.map((p) => p.title);

  const muted = await isSnoozed();
  if (cfg.alertsEnabled && !muted && !dayPause)
    for (const a of alerts)
      if (await shouldNotify(a.key, cfg)) notify(a.key, a.title, a.message, a.ref);

  if (workTime) {
    if (!dayPause) await resumeReminder(cfg);
    return;
  }

  await pauseOffHours({ cfg, creds, me, toPause, cache, status, report });
}

/** A API às vezes não manda o texto "Teste em andamento". A página do card em EM TESTE manda. */
async function fillTestPages({ cards, me, myName, aliases = [], cache, report }) {
  const who = myName || me?.name || me?.username || "";
  const pending = cards.filter((card) => /teste/i.test(card.columnName ?? "") && !card.entries.some((e) => !e.end && e.mine));
  for (const card of pending.slice(0, 5)) {
    let html;
    try {
      html = await getHtml(`/sprint/${card.projectId}/solicitacao/${card.taskId}`);
    } catch (e) {
      report.requirements = [...(report.requirements ?? []), { taskId: card.taskId, page: e.message === "login" ? "sem sessão" : errorText(e) }];
      continue;
    }
    const rows = parseSubtasks(html).filter((row) => row.running && rowIsMine(row, me, who, aliases));
    report.requirements = [
      ...(report.requirements ?? []),
      ...parseSubtasks(html).filter((row) => row.running || /teste/i.test(card.columnName)).slice(0, 8).map((row) => ({
        taskId: card.taskId,
        page: true,
        status: row.status || row.statusLabel || row.statusClass,
        name: row.assignee,
        keep: row.running && rowIsMine(row, me, who, aliases),
      })),
    ];
    if (!rows.length) continue;
    card.entries = rows.map((row) => ({
      user: row.assignee || who || "eu",
      subtaskId: row.id,
      subtaskTitle: row.title,
      start: Date.now(),
      end: 0,
      mine: true,
    }));
    cache.tracking[card.taskId] = { at: Date.now(), entries: card.entries };
  }
}

const rowIsMine = (row, me, myName, aliases = []) => {
  if (row.userId && String(row.userId) === String(me?.id ?? "") && me?.id) return true;
  const names = [me?.name, me?.username, me?.email, myName, ...aliases];
  return samePerson(row.assignee, names) || samePerson(row.text, names);
};

async function getHtml(path) {
  const res = await fetchKanboard(`${KANBOARD_URL}${path}`, { credentials: "include" });
  const html = await res.text();
  if (isLoginPage(res.url, html)) throw new Error("login");
  if (!res.ok) throw new Error(`O Kanboard respondeu com erro ${res.status}.`);
  return html;
}

/** Envia o formulário "Pausar" do card com o comentário que o Kanboard SCI pede. */
async function submitPause(href, comment = PAUSE_COMMENT) {
  const url = new URL(href, `${KANBOARD_URL}/`);
  const modal = await fetchKanboard(url.href, {
    credentials: "include",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  const html = await modal.text();
  if (isLoginPage(modal.url, html)) {
    return { ok: false, error: "Abra o Kanboard neste navegador e entre na sua conta para pausar." };
  }
  const form = parseConfirmForm(html, comment);
  if (!form) return { ok: false, error: "Formulário de confirmação da pausa não encontrado." };
  if (!form.commentField) {
    form.params.set("comment", comment);
    form.params.set("comentario", comment);
  }
  const res = await fetchKanboard(new URL(form.action || url.href, `${KANBOARD_URL}/`).href, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: form.params.toString(),
  });
  const body = await res.text();
  if (isLoginPage(res.url, body)) {
    return { ok: false, error: "Abra o Kanboard neste navegador e entre na sua conta para pausar." };
  }
  if (!res.ok) return { ok: false, error: `O Kanboard respondeu com erro ${res.status}.` };
  return { ok: true };
}

/** Pausa pela página do card quando a API não encerra o cronômetro. */
async function pauseOnPage(projectId, taskId, subtaskIds, comment = PAUSE_COMMENT) {
  let html;
  try {
    html = await getHtml(`/sprint/${projectId}/solicitacao/${taskId}`);
  } catch (e) {
    const error = e.message === "login"
      ? "Abra o Kanboard neste navegador e entre na sua conta para pausar."
      : errorText(e);
    return { ok: false, stoppedIds: [], error };
  }
  const pausable = parseSubtasks(html).filter((s) => s.pauseHref);
  const wanted = new Set((subtaskIds ?? []).map(String).filter(Boolean));
  let targets = pausable.filter((s) => wanted.has(s.id));
  const running = pausable.filter((s) => s.running);
  if (!targets.length && running.length === 1) targets = running;
  if (!targets.length && pausable.length === 1) targets = pausable;
  if (!targets.length) {
    return { ok: false, stoppedIds: [], error: "Não encontrei o botão Pausar do seu requisito neste card." };
  }
  for (const sub of targets) {
    const result = await submitPause(sub.pauseHref, comment);
    if (!result.ok) return { ok: false, stoppedIds: [], error: result.error };
  }
  const matched = targets.some((sub) => wanted.has(sub.id));
  return { ok: true, stoppedIds: matched ? targets.map((sub) => sub.id) : [...wanted], error: "" };
}

/**
 * Encerra o cronômetro pela API e grava o comentário "pausa".
 * Se a API recusar, confirma a pausa no formulário do card, que também leva o comentário.
 */
async function pauseTargets(creds, me, targets, comment = PAUSE_COMMENT) {
  const ids = [...new Set(targets.map((item) => String(item.subtaskId)).filter(Boolean))];
  let api = [];
  let apiError = "";
  try {
    api = await stopSubtaskTimers(creds, me.id, ids);
  } catch (e) {
    apiError = errorText(e);
  }
  const okIds = new Set(api.filter((item) => item.ok).map((item) => item.id));
  const pending = new Map();
  for (const item of targets) {
    if (item.subtaskId && okIds.has(String(item.subtaskId))) continue;
    const [projectId, taskId] = String(item.ref).split("/");
    if (!pending.has(item.ref)) pending.set(item.ref, { projectId, taskId, ids: [] });
    if (item.subtaskId) pending.get(item.ref).ids.push(String(item.subtaskId));
  }
  let pageError = "";
  for (const group of pending.values()) {
    const page = await pauseOnPage(group.projectId, group.taskId, group.ids, comment);
    if (page.ok) for (const id of page.stoppedIds) okIds.add(String(id));
    else pageError = page.error;
  }
  const noted = new Set();
  for (const item of targets) {
    if (!okIds.has(String(item.subtaskId)) || noted.has(item.taskId)) continue;
    if (!api.some((row) => row.id === String(item.subtaskId) && row.ok)) continue;
    noted.add(item.taskId);
    await notePause(creds, item.taskId, me.id, comment);
  }
  const error = okIds.size ? "" : pageError || apiError || "O Kanboard não pausou o cronômetro.";
  return { okIds, error };
}

/** Fora do expediente, pausa os requisitos seus que ainda estão em andamento. */
async function pauseOffHours({ cfg, creds, me, toPause, cache, status, report }) {
  if (!toPause.length) return;
  const paused = [];
  report.pauseResults = [];
  let okIds = new Set();
  if (cfg.autoPause) {
    const result = await pauseTargets(creds, me, toPause);
    okIds = result.okIds;
    if (result.error) report.pauseError = result.error;
  }
  const now = Date.now();
  for (const item of toPause) {
    const label = `${item.title} – ${item.subtaskTitle}`;
    const ok = okIds.has(String(item.subtaskId));
    report.pauseResults.push({ card: item.ref, subtask: item.subtaskId, ok });
    if (ok) {
      paused.push({ ref: item.ref, title: label });
      const tracked = cache.tracking[item.taskId];
      if (tracked?.entries) {
        for (const entry of tracked.entries) if (String(entry.subtaskId) === String(item.subtaskId)) entry.end = now;
      }
    } else if (cfg.alertsEnabled && await shouldNotify(`offhours:${item.ref}`, cfg)) {
      notify(
        `offhours:${item.ref}`,
        "Pause o cronômetro",
        `Você está fora do expediente e ${label} continua contando tempo.`,
        item.ref,
        { snoozable: false },
      );
    }
  }
  if (paused.length) {
    cache.myOpen = cache.myOpen.filter((id) =>
      (cache.tracking[id]?.entries ?? []).some((entry) => !entry.end && entry.subtaskId),
    );
    await saveCache(cache);
    const infoByRef = new Map((status.cards ?? []).map((card) => [card.ref, card]));
    await addMyPaused(
      toPause
        .filter((item) => okIds.has(String(item.subtaskId)))
        .map((item) => ({
          ref: item.ref,
          taskId: item.taskId,
          title: infoByRef.get(item.ref)?.title ?? "",
          column: infoByRef.get(item.ref)?.column ?? "",
          subtaskId: String(item.subtaskId),
          subtaskTitle: item.subtaskTitle ?? "",
          at: now,
        })),
    );
    const { [PAUSED_KEY]: before = [] } = await chrome.storage.local.get(PAUSED_KEY);
    await chrome.storage.local.set({ [PAUSED_KEY]: [...before, ...paused] });
    if (cfg.alertsEnabled) notify(
      `paused:${Date.now()}`,
      paused.length === 1 ? "Cronômetro pausado" : "Cronômetros pausados",
      `Pausado fora do expediente:\n${paused.map((item) => item.title).join("\n")}`,
      paused[0].ref,
      { snoozable: false },
    );
    for (const card of status.cards) {
      const pending = toPause.some((item) => item.ref === card.ref && !okIds.has(String(item.subtaskId)));
      if (!pending && paused.some((item) => item.ref === card.ref)) card.running = false;
    }
  }
}

/** Pausa o cronômetro de um card a partir do menu da extensão. `comment` é o motivo escolhido no popup. */
export async function pauseCard(ref, comment = PAUSE_COMMENT) {
  const creds = await getCreds();
  if (!creds) return { ok: false, error: "Conta do Kanboard não conectada." };
  const taskId = String(ref ?? "").split("/")[1];
  if (!taskId) return { ok: false, error: "Card inválido." };

  const cache = await loadCache();
  const cfg = await getSettings();
  let me = cache.me;
  if (!me?.id) {
    try {
      const user = await rpcOne(creds, "getMe", {});
      me = cache.me = { at: Date.now(), v: 2, ...readAccount(user) };
      await saveCache(cache);
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }
  const myName = cfg.myName || me.name || me.username || "";

  /** Registra os requisitos pausados para o card aparecer como pausado no popup. */
  const registerPaused = async (stoppedIds) => {
    const { [STATUS_KEY]: current } = await chrome.storage.local.get(STATUS_KEY);
    const info = current?.cards?.find((card) => card.ref === ref);
    const titles = new Map(
      (cache.tracking[taskId]?.entries ?? []).map((entry) => [String(entry.subtaskId), entry.subtaskTitle]),
    );
    await addMyPaused(
      (stoppedIds ?? []).filter(Boolean).map((id) => ({
        ref,
        taskId,
        title: info?.title ?? "",
        column: info?.column ?? "",
        subtaskId: String(id),
        subtaskTitle: titles.get(String(id)) ?? info?.subtask ?? "",
        at: Date.now(),
      })),
    );
  };

  let ids = (cache.tracking[taskId]?.entries ?? [])
    .filter((entry) => !entry.end && entry.subtaskId && (entry.mine || isMe(entry.user, myName)))
    .map((entry) => entry.subtaskId);
  if (!ids.length) {
    try {
      ids = await openTimerIds(creds, taskId, me.id);
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }
  if (!ids.length) {
    const [projectId] = String(ref).split("/");
    const page = await pauseOnPage(projectId, taskId, [], comment);
    if (!page.ok) return { ok: false, error: page.error || "Nenhum requisito seu está em andamento neste card." };
    const tracked = cache.tracking[taskId];
    if (tracked?.entries) {
      const now = Date.now();
      for (const entry of tracked.entries) if (entry.mine) entry.end = now;
      cache.myOpen = cache.myOpen.filter((id) => id !== taskId);
      await saveCache(cache);
    }
    const stopped = page.stoppedIds.filter(Boolean);
    if (stopped.length) await registerPaused(stopped);
    const stored = await chrome.storage.local.get([STATUS_KEY, REPORT_KEY]);
    const current = stored[STATUS_KEY];
    if (current?.cards) {
      for (const card of current.cards) {
        if (card.ref !== ref) continue;
        card.running = false;
        card.paused = true;
      }
      await publish(current, stored[REPORT_KEY] ?? {});
    }
    return { ok: true, stopped: stopped.length || 1 };
  }

  const targets = ids.map((id) => ({ ref, taskId, subtaskId: id }));
  const { okIds, error } = await pauseTargets(creds, me, targets, comment);
  if (!okIds.size) return { ok: false, error };

  const now = Date.now();
  const tracked = cache.tracking[taskId];
  if (tracked?.entries) {
    for (const entry of tracked.entries) if (okIds.has(String(entry.subtaskId))) entry.end = now;
    const still = tracked.entries.some((entry) => !entry.end && entry.subtaskId && (entry.mine || isMe(entry.user, myName)));
    cache.myOpen = still
      ? [...new Set([...cache.myOpen, taskId])]
      : cache.myOpen.filter((id) => id !== taskId);
    await saveCache(cache);
  }

  await registerPaused(ids.filter((id) => okIds.has(String(id))));
  const stored = await chrome.storage.local.get([STATUS_KEY, REPORT_KEY]);
  const current = stored[STATUS_KEY];
  if (current?.cards) {
    const stillOpen = (tracked?.entries ?? []).some(
      (entry) => !entry.end && entry.subtaskId && (entry.mine || isMe(entry.user, myName)),
    );
    const allStopped = ids.every((id) => okIds.has(String(id)));
    for (const card of current.cards) {
      if (card.ref !== ref || stillOpen || !allStopped) continue;
      card.running = false;
      card.paused = true;
    }
    await publish(current, stored[REPORT_KEY] ?? {});
  }
  return { ok: true, stopped: okIds.size };
}

/**
 * Pausa o expediente inteiro: para todos os cards seus em andamento (com o motivo,
 * como na pausa de um card) e silencia os avisos até a retomada. Expira sozinha no
 * fim do trecho de trabalho.
 */
export async function pauseDay(reason = "") {
  const display = String(reason ?? "").trim();
  const comment = display ? `pausa: ${display.toLowerCase()}` : PAUSE_COMMENT;
  const { [STATUS_KEY]: current } = await chrome.storage.local.get(STATUS_KEY);
  const running = (current?.cards ?? []).filter((card) => card.running);
  let paused = 0;
  const errors = [];
  for (const card of running) {
    try {
      const result = await pauseCard(card.ref, comment);
      if (result?.ok) paused += 1;
      else errors.push(`${card.title}: ${result?.error ?? "não pausou"}`);
    } catch (e) {
      errors.push(`${card.title}: ${errorText(e)}`);
    }
  }

  const pause = { reason: display, since: Date.now() };
  await chrome.storage.local.set({ [DAYPAUSE_KEY]: pause });
  const stored = await chrome.storage.local.get([STATUS_KEY, REPORT_KEY]);
  const status = stored[STATUS_KEY];
  if (status && status.state === "working") {
    status.state = "day-paused";
    status.dayPause = pause;
    status.alerts = [];
    await publish(status, stored[REPORT_KEY] ?? {});
  }
  // Confere o quadro em seguida para refletir as pausas na lista.
  check({ force: true }).catch(console.error);
  return { ok: true, paused, failed: running.length - paused, errors };
}

/** Retoma o expediente: tira a pausa do dia e recalcula o estado. Retomar os
 *  cronômetros em si é no Kanboard. */
export async function resumeDay() {
  await clearDayPause();
  const status = await check({ force: true });
  return { ok: true, status };
}

/** Na volta ao expediente, lembra o que foi pausado automaticamente. */
async function resumeReminder(cfg) {
  if (cfg && !cfg.alertsEnabled) return;
  const { [PAUSED_KEY]: list = [] } = await chrome.storage.local.get(PAUSED_KEY);
  if (!list.length) return;
  await chrome.storage.local.set({ [PAUSED_KEY]: [] });
  notify(
    `resume:${Date.now()}`,
    "Retome seus cronômetros",
    `Pausados durante o intervalo:\n${list.map((p) => p.title).join("\n")}`,
    list[0].ref,
    { snoozable: false },
  );
}

/** Lista as sprints ativas para o seletor das configurações. Não roda na verificação. */
export async function listProjects() {
  const creds = await getCreds();
  if (!creds) return { ok: false, error: "Informe o usuário e o token da API e salve." };
  try {
    const projects = await rpcOne(creds, "getMyProjects", {});
    const list = (Array.isArray(projects) ? projects : [])
      .filter((p) => String(p.is_active) === "1" || p.is_active === true)
      .map((p) => ({ id: String(p.id), name: p.name || `Sprint ${p.id}` }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt"));
    return { ok: true, projects: list };
  } catch (e) {
    if (e.message === "token-invalido") return { ok: false, error: "Usuário ou token recusado pelo Kanboard." };
    return { ok: false, error: errorText(e) };
  }
}

/** Valida usuário e token (botão "Testar conexão"). */
export async function testConnection(candidate) {
  const creds = candidate?.user && candidate?.token ? candidate : await getCreds();
  if (!creds) return { ok: false, error: "Informe o usuário e o token da API." };
  try {
    const u = await rpcOne(creds, "getMe", {});
    const account = readAccount(u);
    return { ok: true, name: account.name, username: account.username };
  } catch (e) {
    if (e.message === "token-invalido") return { ok: false, error: "Usuário ou token recusado pelo Kanboard." };
    if (/Failed to fetch|NetworkError/i.test(errorText(e)))
      return { ok: false, error: "Não foi possível conectar ao Kanboard. Verifique sua conexão ou a VPN." };
    return { ok: false, error: errorText(e) };
  }
}

export async function schedule() {
  const cfg = await getSettings();
  if (!cfg.enabled) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  await chrome.alarms.create(ALARM, { periodInMinutes: cfg.checkEveryMinutes });
}

export async function resetMonitor() {
  await clearCache();
  await chrome.storage.local.remove([SENT_KEY]);
}

export function registerMonitor() {
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === ALARM) check().catch(console.error);
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === "sync" && changes[SETTINGS_KEY]) {
      await resetMonitor();
      await schedule();
      check({ force: true }).catch(console.error);
    }
    if (area === "local" && changes.kbCreds) {
      await resetMonitor();
      check({ force: true }).catch(console.error);
    }
  });

  chrome.notifications.onClicked.addListener(async (id) => {
    const key = `notif:${id}`;
    const { [key]: ref } = await chrome.storage.session.get(key);
    if (id === "token") chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: cardUrl(ref) });
    chrome.notifications.clear(id);
  });

  chrome.notifications.onButtonClicked.addListener(async (id) => {
    await snooze();
    chrome.notifications.clear(id);
    const { [STATUS_KEY]: st } = await chrome.storage.local.get(STATUS_KEY);
    if (st) await publish(st, (await chrome.storage.local.get(REPORT_KEY))[REPORT_KEY] ?? {});
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    switch (msg?.action) {
      case Message.monitorCheck:
        check({ force: true }).then(sendResponse, (e) => sendResponse({
          state: "error",
          alerts: [],
          cards: [],
          error: errorText(e),
        }));
        return true;
      case Message.monitorTest:
        testConnection(msg.creds).then(sendResponse);
        return true;
      case Message.monitorProjects:
        listProjects().then(sendResponse);
        return true;
      case Message.monitorReset:
        resetMonitor().then(() => sendResponse(true));
        return true;
      case Message.monitorPause:
        pauseCard(msg.ref, String(msg.comment ?? "").trim() || PAUSE_COMMENT)
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorDayPause:
        pauseDay(msg.reason)
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorDayResume:
        resumeDay()
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorSnooze:
        snooze(msg.minutes).then(async (until) => {
          const { [STATUS_KEY]: st } = await chrome.storage.local.get(STATUS_KEY);
          if (st) {
            st.snoozedUntil = until;
            await chrome.storage.local.set({ [STATUS_KEY]: st });
          }
          sendResponse(until);
        });
        return true;
      case Message.monitorReport:
        chrome.storage.local.get(REPORT_KEY).then((d) => sendResponse(d[REPORT_KEY] ?? null));
        return true;
      case Message.monitorTestNotify:
        notify(
          "test",
          "As notificações estão funcionando",
          "É assim que você será avisado sobre o cronômetro dos seus cards.",
          "",
          { snoozable: false },
        );
        sendResponse(true);
        return false;
      default:
        return false;
    }
  });
}
