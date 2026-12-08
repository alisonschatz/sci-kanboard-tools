// Monitor de cronômetro: confere periodicamente se os seus cards no Kanboard estão
// com o cronômetro coerente com a coluna e com o expediente configurado.

import "../../shared/messages.js";
import "../../shared/platform.js";
import { KANBOARD_URL, SETTINGS_KEY, getSettings } from "./config.js";
import { TTL, clearCache, isFresh, loadCache, saveCache } from "./cache.js";
import { fetchKanboard, getCreds, rpc, rpcOne } from "./api.js";
import {
  PAUSE_COMMENT,
  getSubtasksByIds,
  loadCardEntries,
  readAccount,
  notePause,
  openTimerIds,
  readBoard,
  selectedSprints,
  stillOpenTimers,
  stopSubtaskTimers,
} from "./kanboard.js";
import {
  effectiveWorkTime,
  endOfDay,
  evaluate,
  isLoginPage,
  isMe,
  parseConfirmForm,
  parseSubtasks,
  samePerson,
  startedWorkUntil,
  workWindow,
} from "./logic.js";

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
// Expediente ajustado à mão: { mode: "on" | "off", since, until, auto }.
// "on" = trabalhando fora do horário configurado; "off" = dia encerrado antes do horário.
const OVERRIDE_KEY = "monitorWorkOverride";
const END_COMMENT = "pausa: fim do expediente";
const START_GRACE_MS = 10 * 60_000;
// Fim do expediente: a pausa automática espera 5 minutos, com avisos, para dar tempo de fazer hora extra.
const END_GRACE_MS = 5 * 60_000;
const ALARM_END = "monitorFim";
const ALARM_GRACE_WARN = "monitorGracaAviso";
const ALARM_GRACE = "monitorGraca";
const CACHE_SCOPE = "mine-v10";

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

async function loadOverride() {
  const { [OVERRIDE_KEY]: o } = await chrome.storage.local.get(OVERRIDE_KEY);
  if (!o?.mode || !(o.until > Date.now())) {
    if (o) await chrome.storage.local.remove(OVERRIDE_KEY);
    return null;
  }
  return o;
}

const setOverride = (o) => chrome.storage.local.set({ [OVERRIDE_KEY]: o });
const clearOverride = () => chrome.storage.local.remove(OVERRIDE_KEY);

const hhmm = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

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

/**
 * action: o que o botão da notificação faz ("snooze" por padrão, "start-work" ou nenhum).
 * O Firefox não mostra botões; lá a mesma ação fica no menu da extensão.
 */
function notify(id, title, message, ref, { snoozable = true, action, buttons: custom } = {}) {
  const extra = action === "start-work"
    ? { title: "Iniciar expediente agora", act: "start-work" }
    : snoozable ? { title: `Silenciar ${SNOOZE_MINUTES === 60 ? "1 hora" : `${SNOOZE_MINUTES} min`}`, act: "snooze" } : null;
  // Com card: "Abrir o card" primeiro; depois a ação do aviso. `custom` substitui os dois.
  const buttons = custom ?? [ref ? { title: "Abrir o card", act: "open" } : null, extra].filter(Boolean);
  chrome.notifications.create(id, globalThis.SKTPlatform.notificationOptions({
    type: "basic",
    iconUrl: ICON,
    title,
    message,
    priority: 2,
    requireInteraction: true,
    contextMessage: ref ? "Clique para abrir o card" : "SCI Kanboard Tools",
    buttons: buttons.length ? buttons.map((b) => ({ title: b.title })) : undefined,
  }));
  chrome.storage.session.set({ [`notif:${id}`]: ref ?? "", [`notifAct:${id}`]: buttons.map((b) => b.act).join(",") });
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
  if (!prev || !["working", "off", "day-paused", "ended"].includes(prev.state)) return false;
  if (Date.now() - (prev.at || 0) > TTL.offHoursIdle) return false;
  status.state = prev.state;
  status.cards = prev.cards ?? [];
  status.alerts = prev.alerts ?? [];
  status.schedule = prev.schedule;
  status.override = prev.override;
  status.dayPause = prev.dayPause;
  status.workTime = prev.workTime;
  status.me = prev.me;
  status.error = "";
  return true;
}

async function apiFailure(e, status, cfg) {
  if (await keepIfSlow(e, status)) return;
  status.state = "error";
  if (e?.message === "token-invalido") {
    status.error = "O Kanboard recusou o usuário ou o token da API.";
    if (cfg.alertsEnabled && await shouldNotify("token", cfg))
      notify("token", "Acesso ao Kanboard recusado", status.error, "", { snoozable: false });
  } else if (/Failed to fetch|NetworkError|demorou demais/i.test(errorText(e))) {
    status.error = /demorou demais/i.test(errorText(e))
      ? errorText(e)
      : "Sem conexão com o Kanboard.";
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

  let cache = await loadCache();
  if (cache.scope !== CACHE_SCOPE) {
    // Formato antigo: começa do zero, guardando só o usuário.
    cache = { me: cache.me, boards: {}, tracking: {}, myOpen: [], lastScan: 0, scope: CACHE_SCOPE };
  }
  const stats = { hits: 0, fetched: 0 };
  report.cache = stats;

  const sprintIds = selectedSprints(cfg.sprintIds);
  report.sprints = sprintIds;
  if (!sprintIds.length) {
    status.state = "choose-sprint";
    return;
  }

  const { [OVERRIDE_KEY]: rawOverride } = await chrome.storage.local.get(OVERRIDE_KEY);
  let override = await loadOverride();
  let workTime = effectiveWorkTime(Date.now(), cfg, override);
  const fillSchedule = () => {
    const win = workWindow(new Date(), cfg);
    status.schedule = {
      source: "manual",
      reason: scheduleText(cfg),
      // Até quando o expediente atual vale e quando o próximo começa (o popup mostra "até 12:15" ou "volta às 13:30").
      until: override?.mode === "on" ? override.until : win.currentEnd,
      nextStart: win.nextStart,
    };
    status.override = override ? {
      mode: override.mode, since: override.since, until: override.until, auto: !!override.auto,
      horaExtra: !!override.horaExtra, origem: override.origem ?? null,
    } : null;
    status.workTime = workTime;
  };
  fillSchedule();

  // Pausa do expediente: vale só dentro do trecho de trabalho. Fora dele, expira sozinha.
  let dayPause = await loadDayPause();
  if (dayPause && !workTime) {
    await clearDayPause();
    dayPause = null;
  }
  status.dayPause = dayPause;
  const stateNow = () => (override?.mode === "off" ? "ended" : dayPause ? "day-paused" : workTime ? "working" : "off");
  status.state = stateNow();

  // Fora do expediente e sem cronômetro meu conhecido: reaproveita o último resultado.
  if (!force && !workTime && cache.myOpen.length === 0 && isFresh(cache.lastScan, TTL.offHoursIdle)) {
    const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
    status.cards = prev?.cards ?? [];
    status.me = prev?.me;
    report.skipped = "fora do expediente, sem apontamento aberto";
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
  // Colunas de trabalho, de teste e de pausa (para avisar de card pausado com cronômetro rodando).
  const watched = candidates.filter((card) => card.columnKind || /teste/i.test(card.columnName ?? ""));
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

    // Cronômetro iniciado fora do horário, depois de a extensão já ter visto tudo parado:
    // foi de propósito. Conta como início do expediente em vez de pausar.
    // Cronômetro que vem de antes (esquecido no fim do dia) continua sendo pausado.
    if (!workTime && toPause.length && cfg.autoStartOnTimer && cache.cleanOffSince) {
      const now = Date.now();
      const first = cards.find((c) => c.entries.some((e) => !e.end && e.mine));
      override = {
        mode: "on", since: now, until: startedWorkUntil(now, cfg), auto: true,
        origem: first ? { ref: first.ref, taskId: first.taskId, title: first.title } : null,
      };
      await setOverride(override);
      workTime = true;
      fillSchedule();
      status.state = stateNow();
      ({ alerts, toPause } = evaluate({ cards, myName, workTime, cfg }));
      report.autoStarted = true;
      if (cfg.alertsEnabled) notify(
        `autostart:${now}`,
        "Expediente iniciado",
        `${first ? `#${first.taskId} ${first.title}`.trim() : "Um card seu"} começou a contar tempo fora do horário. A pausa automática volta a valer às ${hhmm(override.until)}.`,
        first?.ref ?? "",
        { snoozable: false },
      );
    }
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }

  const ids = new Set(candidates.map((c) => c.taskId));
  for (const id of Object.keys(cache.tracking)) if (!ids.has(id)) delete cache.tracking[id];
  cache.myOpen = cards.filter((c) => c.entries.some((e) => !e.end && e.mine)).map((c) => c.taskId);
  cache.lastScan = Date.now();
  // "Tudo parado fora do horário": a partir daqui, um cronômetro novo é intencional.
  if (workTime) delete cache.cleanOffSince;
  else if (!cache.myOpen.length) cache.cleanOffSince ??= Date.now();
  await saveCache(cache);

  // Tolerância no começo do expediente: "nenhum card em andamento" logo ao iniciar é só o tempo de abrir o card.
  const win = workWindow(new Date(), cfg);
  const startedAt = override?.mode === "on" ? override.since : win.currentStart;
  if (workTime && startedAt && Date.now() - startedAt < START_GRACE_MS)
    alerts = alerts.filter((a) => a.key !== "nothing-running");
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
  // Requisito que a extensão viu contando e parou sem ela: pausado no Kanboard. Entra na lista para retomar.
  const prevRunning = Array.isArray(cache.lastRunning) ? cache.lastRunning : [];
  const pausedHere = prevRunning.filter((item) => {
    if (runningSubs.has(`${item.ref}:${item.subtaskId}`)) return false;
    const live = byRef.get(item.ref);
    const [sprint] = String(item.ref).split("/");
    return live && !failedSprints.has(sprint) && (live.columnKind || /teste/i.test(live.columnName ?? ""));
  });
  if (pausedHere.length) {
    const now = Date.now();
    await addMyPaused(pausedHere.map((item) => ({ ...item, at: now, origem: "kanboard" })));
  }
  cache.lastRunning = cards.flatMap((c) => c.entries.filter((e) => !e.end && e.mine && e.subtaskId).map((e) => ({
    ref: c.ref, taskId: c.taskId, title: c.title, column: c.columnName, subtaskId: String(e.subtaskId), subtaskTitle: e.subtaskTitle ?? "",
  })));
  await saveCache(cache);
  const registry = await loadMyPaused();
  // Requisitos dos cards pausados: confere se ainda são seus (uma chamada para todos).
  let subInfo = new Map();
  if (registry.length) {
    try {
      subInfo = await getSubtasksByIds(creds, registry.map((item) => item.subtaskId), stats);
    } catch (e) {
      report.pausedCheckError = errorText(e);
    }
  }
  const stillPaused = [];
  const dropped = [];
  let registryChanged = false;
  for (const item of registry) {
    const [sprint] = String(item.ref).split("/");
    const live = byRef.get(item.ref);
    if (!live) {
      // Sprint com erro nesta rodada: mantém sem revalidar.
      if (failedSprints.has(sprint)) stillPaused.push(item);
      else { registryChanged = true; dropped.push({ ref: item.ref, why: "saiu das sprints" }); }
      continue;
    }
    if (runningSubs.has(`${item.ref}:${item.subtaskId}`)) {
      registryChanged = true;
      continue;
    }
    const why = pausedGoneReason(item, live, subInfo, me);
    if (why) {
      registryChanged = true;
      dropped.push({ ref: item.ref, why });
      continue;
    }
    const fresh = {
      ...item,
      title: live.title,
      column: live.columnName,
      // Dono do card na primeira conferência depois da pausa. Se mudar, alguém puxou o card.
      ownerId: item.ownerId ?? live.ownerId ?? "",
      subUserId: item.subUserId ?? (subInfo.get(String(item.subtaskId))?.user_id ?? undefined),
    };
    if (fresh.subUserId !== undefined) fresh.subUserId = String(fresh.subUserId);
    if (fresh.title !== item.title || fresh.column !== item.column || fresh.ownerId !== item.ownerId
      || fresh.subUserId !== item.subUserId) registryChanged = true;
    stillPaused.push(fresh);
  }
  if (dropped.length) report.pausedDropped = dropped;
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
        pausedAt: item.at ?? 0,
        origem: item.origem ?? "",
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
    // um alarme no fim do trecho atual: o primeiro aviso sai na hora, sem esperar a próxima verificação
    const fim = override?.mode === "on" ? override.until : win.currentEnd;
    if (fim) chrome.alarms.create(ALARM_END, { when: fim + 2_000 });
    return;
  }

  // Acabou de terminar (trecho do horário ou hora extra): avisa e espera 5 minutos antes de pausar.
  const endedAt = recentEnd(Date.now(), cfg, rawOverride);
  if (endedAt && override?.mode !== "off" && cfg.autoPause && toPause.length) {
    await graceWarnings({ cfg, endedAt, toPause, status, report });
    return;
  }

  await pauseOffHours({ cfg, creds, me, toPause, cache, status, report });
}

/** Fim de trecho (ou de hora extra) há menos de 5 minutos; senão null. */
function recentEnd(now, cfg, rawOverride) {
  const ends = [];
  if (rawOverride?.mode === "on" && rawOverride.until <= now) ends.push(rawOverride.until);
  const d = new Date(now);
  if (cfg.days.includes(d.getDay())) {
    for (const i of cfg.workIntervals) {
      const [h, m] = String(i.end).split(":").map(Number);
      ends.push(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime());
    }
  }
  const recent = ends.filter((t) => t <= now && now - t < END_GRACE_MS).sort((a, b) => b - a);
  return recent[0] ?? null;
}

/** Durante os 5 minutos: o popup mostra a contagem e as notificações oferecem hora extra ou pausar agora. */
async function graceWarnings({ cfg, endedAt, toPause, status, report }) {
  const pauseAt = endedAt + END_GRACE_MS;
  const refs = [...new Set(toPause.map((item) => item.ref))];
  status.grace = { endedAt, pauseAt, cards: refs.length };
  report.grace = { endedAt: new Date(endedAt).toLocaleTimeString("pt-BR"), cards: refs.length };
  chrome.alarms.create(ALARM_GRACE_WARN, { when: pauseAt - 60_000 });
  chrome.alarms.create(ALARM_GRACE, { when: pauseAt + 3_000 });
  if (!cfg.alertsEnabled) return;
  const lista = [...new Set(toPause.map((item) => item.title))].slice(0, 3).join("\n");
  const buttons = [{ title: "Fazer hora extra (1 hora)", act: "overtime" }, { title: "Pausar agora", act: "pause-now" }];
  const { [SENT_KEY]: sent = {} } = await chrome.storage.local.get(SENT_KEY);
  const avisar = async (key, title, message) => {
    if (sent[key]) return;
    sent[key] = Date.now();
    await chrome.storage.local.set({ [SENT_KEY]: sent });
    notify(key, title, message, "", { buttons });
  };
  const umCard = refs.length === 1;
  await avisar(`fim:${endedAt}`, `Expediente terminou às ${hhmm(endedAt)}`,
    `Em 5 minutos, às ${hhmm(pauseAt)}, ${umCard ? "o card em andamento será pausado" : `os ${refs.length} cards em andamento serão pausados`} automaticamente.\n${lista}`);
  if (Date.now() >= pauseAt - 70_000) {
    await avisar(`fim1:${endedAt}`, "Pausa automática em 1 minuto",
      `${umCard ? "O card em andamento será pausado" : `Os ${refs.length} cards em andamento serão pausados`} às ${hhmm(pauseAt)}.\n${lista}`);
  }
}

/**
 * Por que um card pausado não é mais "seu pausado" (ou "" se continua).
 * - outra pessoa puxou o card (o dono mudou depois da pausa);
 * - o card saiu das colunas de trabalho e de pausa (ex.: Concluído, Backlog);
 * - o requisito foi concluído, excluído ou designado a outra pessoa.
 */
function pausedGoneReason(item, live, subInfo, me) {
  const owner = String(live.ownerId ?? "");
  const known = item.ownerId !== undefined && item.ownerId !== null;
  if (known && owner && owner !== "0" && owner !== String(item.ownerId) && owner !== String(me?.id ?? ""))
    return "outra pessoa puxou o card";
  if (!live.columnKind && !/teste/i.test(live.columnName ?? "")) return `movido para ${live.columnName}`;
  if (!subInfo.has(String(item.subtaskId))) return "";
  const sub = subInfo.get(String(item.subtaskId));
  if (sub === null) return "requisito excluído";
  if (String(sub.status ?? "") === "2") return "requisito concluído";
  // A designação pode ser de outra pessoa com o cronômetro sendo seu: só a mudança conta.
  const assignee = String(sub.user_id ?? "");
  const knownSub = item.subUserId !== undefined && item.subUserId !== null;
  if (knownSub && assignee && assignee !== "0" && assignee !== String(item.subUserId) && assignee !== String(me?.id ?? ""))
    return "requisito designado a outra pessoa";
  return "";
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
    return { ok: false, error: "Sem sessão do Kanboard neste navegador para pausar." };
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
    return { ok: false, error: "Sem sessão do Kanboard neste navegador para pausar." };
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
      ? "Sem sessão do Kanboard neste navegador para pausar."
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
  // O serviço da equipe pode ter pausado no mesmo minuto: o que já não está aberto conta como pausado.
  const refused = ids.filter((id) => !okIds.has(id));
  if (refused.length) {
    try {
      const open = await stillOpenTimers(creds, me.id, refused);
      for (const id of refused) if (!open.has(id)) okIds.add(id);
    } catch { /* segue para a pausa pela página */ }
  }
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
  const error = okIds.size ? "" : pageError || apiError || "O Kanboard não pausou o apontamento.";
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
        "Apontamento correndo fora do expediente",
        `${label} continua contando tempo.`,
        item.ref,
        { snoozable: false, action: "start-work" },
      );
    }
  }
  if (paused.length) {
    cache.myOpen = cache.myOpen.filter((id) =>
      (cache.tracking[id]?.entries ?? []).some((entry) => !entry.end && entry.subtaskId),
    );
    if (!cache.myOpen.length) cache.cleanOffSince ??= Date.now();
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
          origem: "fim",
        })),
    );
    const { [PAUSED_KEY]: before = [] } = await chrome.storage.local.get(PAUSED_KEY);
    await chrome.storage.local.set({ [PAUSED_KEY]: [...before, ...paused] });
    if (cfg.alertsEnabled) notify(
      `paused:${Date.now()}`,
      paused.length === 1 ? "Apontamento pausado fora do expediente" : "Apontamentos pausados fora do expediente",
      `${paused.map((item) => item.title).join("\n")}\n“Iniciar expediente”, no menu da extensão, libera os apontamentos.`,
      paused[0].ref,
      { snoozable: false, action: "start-work" },
    );
    for (const card of status.cards) {
      const pending = toPause.some((item) => item.ref === card.ref && !okIds.has(String(item.subtaskId)));
      if (!pending && paused.some((item) => item.ref === card.ref)) {
        card.running = false;
        card.paused = true;
        card.pausedAt = now;
      }
    }
  }
}

/** Pausa o cronômetro de um card a partir do menu da extensão. `comment` é o motivo escolhido no popup. */
export async function pauseCard(ref, comment = PAUSE_COMMENT, origem = "manual") {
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
        origem,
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
      const result = await pauseCard(card.ref, comment, "pausa-dia");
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
export async function resumeDay(ref = "") {
  await clearDayPause();
  const { [OVERRIDE_KEY]: o } = await chrome.storage.local.get(OVERRIDE_KEY);
  if (o?.mode === "off") await clearOverride();
  if (ref) return resumeCard(ref);
  const status = await check({ force: true });
  return { ok: true, status };
}

/**
 * Inicia o expediente agora, fora do horário configurado (antes da hora, no
 * intervalo ou depois do fim). Vale até o fim do próximo trecho de hoje.
 * Dentro do horário, só desfaz um "Encerrar o dia".
 */
export async function startWork(ref = "") {
  const cfg = await getSettings();
  await clearDayPause();
  const now = Date.now();
  if (workWindow(new Date(now), cfg).inWork) await clearOverride();
  else await setOverride({ mode: "on", since: now, until: startedWorkUntil(now, cfg), auto: false, origem: await origemDe(ref) });
  if (ref) return resumeCard(ref);
  const status = await check({ force: true });
  return { ok: true, status };
}

async function origemDe(ref) {
  if (!ref) return null;
  const item = (await loadMyPaused()).find((i) => i.ref === ref);
  return { ref, taskId: item?.taskId ?? String(ref).split("/")[1], title: item?.title ?? "" };
}

/**
 * Hora extra: o expediente continua até `minutes` a partir de agora (0 = até o fim do dia).
 * Vale também durante os 5 minutos de tolerância: nada é pausado.
 */
export async function startOvertime(minutes = 60) {
  const now = Date.now();
  const { [OVERRIDE_KEY]: o } = await chrome.storage.local.get(OVERRIDE_KEY);
  const base = o?.mode === "on" && o.until > now ? o.until : now;
  const until = minutes > 0 ? Math.min(base + minutes * 60_000, endOfDay(now)) : endOfDay(now);
  await clearDayPause();
  await setOverride({
    mode: "on", since: o?.mode === "on" && o.until > now ? o.since : now, until, auto: false,
    horaExtra: true, origem: o?.origem ?? null,
  });
  await chrome.alarms.clear(ALARM_GRACE);
  await chrome.alarms.clear(ALARM_GRACE_WARN);
  const status = await check({ force: true });
  return { ok: true, status };
}

/** Pausa agora os cards em andamento (fim do trecho, sem esperar os 5 minutos). */
export async function pauseNow() {
  const { [STATUS_KEY]: current } = await chrome.storage.local.get(STATUS_KEY);
  const running = (current?.cards ?? []).filter((card) => card.running);
  let paused = 0;
  for (const card of running) {
    const result = await pauseCard(card.ref, END_COMMENT, "fim").catch(() => null);
    if (result?.ok) paused += 1;
  }
  await chrome.alarms.clear(ALARM_GRACE);
  await chrome.alarms.clear(ALARM_GRACE_WARN);
  const status = await check({ force: true });
  return { ok: true, paused, failed: running.length - paused, status };
}

/** Abre o link "Retomar" do requisito na página do card (quando a API não inicia o apontamento). */
async function resumeOnPage(projectId, taskId, subtaskIds) {
  let html;
  try {
    html = await getHtml(`/sprint/${projectId}/solicitacao/${taskId}`);
  } catch (e) {
    return { ok: false, startedIds: [], error: e.message === "login" ? "Sem sessão do Kanboard neste navegador para retomar." : errorText(e) };
  }
  const wanted = new Set((subtaskIds ?? []).map(String));
  const rows = parseSubtasks(html).filter((s) => s.resumeHref && wanted.has(s.id));
  if (!rows.length) return { ok: false, startedIds: [], error: "Não encontrei o botão de retomar do seu requisito neste card." };
  for (const row of rows) {
    const url = new URL(row.resumeHref, `${KANBOARD_URL}/`).href;
    const res = await fetchKanboard(url, { credentials: "include", headers: { "X-Requested-With": "XMLHttpRequest" } });
    const body = await res.text();
    if (isLoginPage(res.url, body)) return { ok: false, startedIds: [], error: "Sem sessão do Kanboard neste navegador para retomar." };
    const form = /<form\b/i.test(body) ? parseConfirmForm(body, "") : null;
    if (form) {
      await fetchKanboard(new URL(form.action || url, `${KANBOARD_URL}/`).href, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest" },
        body: form.params.toString(),
      });
    }
  }
  return { ok: true, startedIds: rows.map((r) => r.id), error: "" };
}

/**
 * Retoma o apontamento de um card pausado (os requisitos que a extensão registrou).
 * pausarOutros: pausa antes os cards em andamento, para não contar tempo em dois ao mesmo tempo.
 * Fora do expediente, retomar inicia o expediente com o card como origem.
 */
export async function resumeCard(ref, { pausarOutros = false } = {}) {
  const creds = await getCreds();
  if (!creds) return { ok: false, error: "Conta do Kanboard não conectada." };
  const registry = await loadMyPaused();
  const items = registry.filter((item) => item.ref === ref);
  const ids = [...new Set(items.map((item) => String(item.subtaskId)).filter(Boolean))];
  if (!ids.length) return { ok: false, error: "Este card não está mais entre os pausados." };
  const [projectId, taskId] = String(ref).split("/");

  const cache = await loadCache();
  let me = cache.me;
  if (!me?.id) {
    try {
      me = cache.me = { at: Date.now(), v: 2, ...readAccount(await rpcOne(creds, "getMe", {})) };
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }

  if (pausarOutros) {
    const { [STATUS_KEY]: current } = await chrome.storage.local.get(STATUS_KEY);
    for (const card of (current?.cards ?? []).filter((c) => c.running && c.ref !== ref)) {
      await pauseCard(card.ref, PAUSE_COMMENT, "troca").catch(() => null);
    }
  }

  // Expediente: pausado ou fora do horário, retomar o card é voltar ao trabalho.
  const cfg = await getSettings();
  const now = Date.now();
  await clearDayPause();
  if (!effectiveWorkTime(now, cfg, await loadOverride())) {
    await setOverride({ mode: "on", since: now, until: startedWorkUntil(now, cfg), auto: false, origem: { ref, taskId, title: items[0]?.title ?? "" } });
  }

  let okIds = new Set();
  let apiError = "";
  try {
    const res = await rpc(creds, ids.map((id) => ({ method: "setSubtaskStartTime", params: { subtask_id: Number(id), user_id: Number(me.id) } })));
    res.forEach((r, i) => { if (r?.result === true || r?.result === 1 || r?.result === "1") okIds.add(ids[i]); else if (r?.error) apiError = errorText(r.error); });
  } catch (e) {
    apiError = errorText(e);
  }
  try {
    const open = await stillOpenTimers(creds, me.id, ids);
    okIds = open;
  } catch { /* sem conferência: fica com a resposta da API */ }
  const faltam = ids.filter((id) => !okIds.has(id));
  let pageError = "";
  if (faltam.length) {
    const page = await resumeOnPage(projectId, taskId, faltam);
    if (page.ok) page.startedIds.forEach((id) => okIds.add(String(id)));
    else pageError = page.error;
  }
  if (!okIds.size) {
    return { ok: false, error: pageError || apiError || "O Kanboard não retomou o apontamento. Abra o card para retomar." };
  }

  await saveMyPaused(registry.filter((item) => !(item.ref === ref && okIds.has(String(item.subtaskId)))));
  delete cache.tracking[taskId];
  cache.myOpen = [...new Set([...(cache.myOpen ?? []), taskId])];
  delete cache.cleanOffSince;
  await saveCache(cache);
  const status = await check({ force: true });
  return { ok: true, status, started: okIds.size };
}

/** Encerra o dia: pausa os cards em andamento e desliga os avisos até o fim do dia. */
export async function endWork() {
  const { [STATUS_KEY]: current } = await chrome.storage.local.get(STATUS_KEY);
  const running = (current?.cards ?? []).filter((card) => card.running);
  let paused = 0;
  const errors = [];
  for (const card of running) {
    try {
      const result = await pauseCard(card.ref, END_COMMENT, "fim");
      if (result?.ok) paused += 1;
      else errors.push(`${card.title}: ${result?.error ?? "não pausou"}`);
    } catch (e) {
      errors.push(`${card.title}: ${errorText(e)}`);
    }
  }
  await clearDayPause();
  const now = Date.now();
  await setOverride({ mode: "off", since: now, until: endOfDay(now), auto: false });
  const status = await check({ force: true });
  return { ok: true, paused, failed: running.length - paused, errors, status };
}

/** Tira um card pausado da lista do popup. Não muda nada no Kanboard. */
export async function dismissPaused(ref) {
  const list = await loadMyPaused();
  await saveMyPaused(list.filter((item) => item.ref !== ref));
  const stored = await chrome.storage.local.get([STATUS_KEY, REPORT_KEY]);
  const status = stored[STATUS_KEY];
  if (status?.cards) {
    status.cards = status.cards.filter((card) => !(card.ref === ref && card.paused && !card.running));
    await publish(status, stored[REPORT_KEY] ?? {});
  }
  return { ok: true, status };
}

/**
 * Pausas feitas pelo serviço da equipe (navegador fechado): entram na lista de pausados,
 * com um aviso, e a próxima verificação relê esses cards.
 */
export async function addPausesFromService(items, at) {
  const list = (items ?? []).filter((item) => item?.ref && item?.subtaskId);
  if (!list.length) return;
  await addMyPaused(list.map((item) => ({
    ref: item.ref,
    taskId: String(item.taskId),
    title: item.title ?? "",
    column: item.column ?? "",
    subtaskId: String(item.subtaskId),
    subtaskTitle: item.subtaskTitle ?? "",
    at,
  })));
  const cache = await loadCache();
  for (const item of list) delete cache.tracking[String(item.taskId)];
  cache.myOpen = cache.myOpen.filter((id) => !list.some((item) => String(item.taskId) === String(id)));
  await saveCache(cache);
  const cfg = await getSettings();
  if (cfg.alertsEnabled) {
    const titles = [...new Set(list.map((item) => `#${item.taskId} ${item.title}`.trim()))];
    notify(
      `cloud:${at}`,
      titles.length === 1 ? "Apontamento pausado no fim do expediente" : "Apontamentos pausados no fim do expediente",
      `${titles.join("\n")}\nPausado às ${hhmm(at)} pelo serviço da equipe.`,
      list[0].ref,
      { snoozable: false },
    );
  }
  check({ force: true }).catch(console.error);
}

/** Na volta ao expediente, lembra o que foi pausado automaticamente. */
async function resumeReminder(cfg) {
  if (cfg && !cfg.alertsEnabled) return;
  const { [PAUSED_KEY]: list = [] } = await chrome.storage.local.get(PAUSED_KEY);
  if (!list.length) return;
  await chrome.storage.local.set({ [PAUSED_KEY]: [] });
  notify(
    `resume:${Date.now()}`,
    list.length === 1 ? "Apontamento pausado no intervalo" : "Apontamentos pausados no intervalo",
    `Continuam parados:\n${list.map((p) => p.title).join("\n")}`,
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
      return { ok: false, error: "Sem conexão com o Kanboard." };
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
    if ([ALARM_END, ALARM_GRACE_WARN, ALARM_GRACE].includes(a.name)) check({ force: true }).catch(console.error);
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
    if (id.startsWith("descricao:") || id.startsWith("retorno:")) return; // tratados em descricao-card.js e painel-erros.js
    const key = `notif:${id}`;
    const { [key]: ref } = await chrome.storage.session.get(key);
    if (id === "token") chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: cardUrl(ref) });
    chrome.notifications.clear(id);
  });

  chrome.notifications.onButtonClicked.addListener(async (id, index) => {
    if (id.startsWith("descricao:") || id.startsWith("retorno:")) return;
    const actKey = `notifAct:${id}`;
    const refKey = `notif:${id}`;
    const { [actKey]: acts = "", [refKey]: ref } = await chrome.storage.session.get([actKey, refKey]);
    const act = String(acts).split(",")[index] || "snooze";
    chrome.notifications.clear(id);
    if (act === "open") {
      chrome.tabs.create({ url: cardUrl(ref) });
      return;
    }
    if (act === "start-work") {
      await startWork();
      return;
    }
    if (act === "overtime") {
      await startOvertime(60);
      return;
    }
    if (act === "pause-now") {
      await pauseNow();
      return;
    }
    await snooze();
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
        resumeDay(msg.ref)
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorWorkStart:
        startWork(msg.ref)
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorWorkEnd:
        endWork()
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorResume:
        resumeCard(msg.ref, { pausarOutros: !!msg.pausarOutros })
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorOvertime:
        startOvertime(Number(msg.minutes) || 0)
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorPauseNow:
        pauseNow()
          .then(sendResponse, (e) => sendResponse({ ok: false, error: errorText(e) }));
        return true;
      case Message.monitorDismissPaused:
        dismissPaused(msg.ref)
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
          "É assim que você será avisado sobre o apontamento dos seus cards.",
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
