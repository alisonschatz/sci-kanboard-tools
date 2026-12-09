// Monitor de cronômetro: confere periodicamente se os seus cards no Kanboard estão
// com o cronômetro coerente com a coluna e com o expediente configurado.

import "../../shared/messages.js";
import "../../shared/platform.js";
import { KANBOARD_URL, SETTINGS_KEY, getSettings } from "./config.js";
import { TTL, clearCache, isFresh, loadCache, saveCache } from "./cache.js";
import { getCreds, rpc, rpcOne } from "./api.js";
import {
  PAUSE_COMMENT,
  estaReprovado,
  faseDoStatus,
  getSubtasksByIds,
  loadCardEntries,
  notePause,
  podePausar,
  podeRetomar,
  readAccount,
  readBoard,
  selectedSprints,
  trocarStatusPelaApi,
} from "./kanboard.js";
import {
  effectiveWorkTime,
  endOfDay,
  evaluate,
  nextStartToday,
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
// Meus requisitos de desenvolvimento e teste: os que a extensão viu contando com o seu apontamento
// e os parados em desenvolvimento nos cards designados a você. Ficam guardados enquanto estiverem
// no fluxo (status 1, 2, 4 ou 5); a lista "Pausados" mostra os parados (2 ou 5).
const MEUS_KEY = "monitorMeusRequisitos";
const MEUS_KEY_ANTIGA = "monitorMyPaused"; // versões até 5.8: só os pausados
const MEUS_MAX = 200;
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
// Fora do horário sem nenhum card contando: o expediente fora do horário encerra sozinho.
const FORA_SEM_CARD_MS = 5 * 60_000;
const ALARM_SEMCARD = "monitorSemCard";
// Último encerramento do expediente fora do horário: { at, auto, volta } (volta = início do próximo período).
const FORA_FIM_KEY = "monitorForaEncerrado";
const CACHE_SCOPE = "mine-v11";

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

async function loadMeus() {
  const stored = await chrome.storage.local.get([MEUS_KEY, MEUS_KEY_ANTIGA]);
  if (Array.isArray(stored[MEUS_KEY])) return stored[MEUS_KEY];
  // Primeira vez nesta versão: aproveita a lista antiga de pausados.
  const antiga = Array.isArray(stored[MEUS_KEY_ANTIGA]) ? stored[MEUS_KEY_ANTIGA] : [];
  const list = antiga.filter((i) => i?.ref && i?.subtaskId).map((i) => ({ ...i, subtaskId: String(i.subtaskId), running: false }));
  await chrome.storage.local.set({ [MEUS_KEY]: list });
  await chrome.storage.local.remove(MEUS_KEY_ANTIGA);
  return list;
}

const saveMeus = (list) => chrome.storage.local.set({ [MEUS_KEY]: list.slice(-MEUS_MAX) });

/** Grava ou atualiza requisitos seus, um por requisito (subtaskId). */
async function upsertMeus(items) {
  const byId = new Map((await loadMeus()).map((i) => [String(i.subtaskId), i]));
  for (const it of items ?? []) {
    if (!it?.ref || !it?.subtaskId) continue;
    const id = String(it.subtaskId);
    byId.set(id, { ...(byId.get(id) ?? {}), ...it, subtaskId: id });
  }
  await saveMeus([...byId.values()]);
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
        if (prev?.reprovados?.length) status.reprovados = prev.reprovados;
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
  status.foraEncerrado = await foraEncerradoHoje(status.state);

  // Fora do expediente e sem cronômetro meu conhecido: reaproveita o último resultado.
  if (!force && !workTime && cache.myOpen.length === 0 && isFresh(cache.lastScan, TTL.offHoursIdle)) {
    const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
    status.cards = prev?.cards ?? [];
    status.reprovados = prev?.reprovados ?? [];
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
  report.columnCards = snapshot.cards.length;
  const candidates = snapshot.cards.map((c) => ({ ...c, ref: `${c.projectId}/${c.taskId}` }));
  // Colunas de trabalho, de teste e de pausa (para avisar de card pausado com cronômetro rodando).
  const watched = candidates.filter((card) => card.columnKind || /teste/i.test(card.columnName ?? ""));
  report.watched = watched.length;

  // 3) Cronômetros dos cards
  const loadEntries = async (list) => {
    const map = await loadCardEntries({ creds, cards: list, me, stats });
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
      report.entriesError = errorText(e);
    }
    stats.hits += watched.length - stale.length;
    const staleIds = new Set(stale.map((c) => c.taskId));
    cards = watched.map((c) => ({
      ...c,
      entries: cache.tracking[c.taskId]?.entries ?? [],
      fromCache: !staleIds.has(c.taskId),
    }));

    ({ alerts, toPause } = evaluate({ cards, workTime }));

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
      ({ alerts, toPause } = evaluate({ cards, workTime }));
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

  // Fora do horário e nenhum card contando: em 5 minutos o expediente fora do horário encerra.
  const foraHorario = override?.mode === "on" && !override.horaExtra && workTime && !dayPause;
  if (foraHorario && !cache.myOpen.length) {
    cache.semCardDesde ??= Date.now();
    const ate = cache.semCardDesde + FORA_SEM_CARD_MS;
    if (Date.now() >= ate) {
      delete cache.semCardDesde;
      const at = Date.now();
      const volta = await encerrarForaDoHorario(at, cfg, true);
      if (cfg.alertsEnabled) notify(
        `semcard:${at}`,
        "Expediente fora do horário encerrado",
        `5 min sem card contando.${volta ? ` Horário normal a partir das ${hhmm(volta)}.` : ""}`,
        "",
        { snoozable: false },
      );
      override = await loadOverride();
      workTime = effectiveWorkTime(Date.now(), cfg, override);
      fillSchedule();
      status.state = stateNow();
      status.foraEncerrado = await foraEncerradoHoje(status.state);
    } else {
      status.semCard = { desde: cache.semCardDesde, ate };
      chrome.alarms.create(ALARM_SEMCARD, { when: ate + 2_000 });
      // A contagem já diz que não há card contando: sem o aviso repetido.
      alerts = alerts.filter((a) => a.key !== "nothing-running");
      status.alerts = status.alerts.filter((a) => a.key !== "nothing-running");
    }
  } else if (cache.semCardDesde) {
    delete cache.semCardDesde;
    chrome.alarms.clear(ALARM_SEMCARD);
  }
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
      // Com mais de um requisito contando, o de desenvolvimento/teste decide as ações do card.
      const main = running.find((e) => e.fase) ?? running[0];
      return {
        ref: c.ref,
        taskId: c.taskId,
        title: c.title,
        column: c.columnName,
        kind: c.columnKind,
        running: running.length > 0,
        subtask: main?.subtaskTitle ?? "",
        since: main?.startKnown ? main.start : 0,
        status: main?.status ?? "",
        statusName: main?.statusName ?? "",
        fase: main?.fase ?? null,
        acao: !!main && podePausar(main.status),
        mine: running.length > 0,
      };
    })
    .filter((c) => c.mine);

  // Meus requisitos (ver MEUS_KEY): atualiza com o que está contando agora e com os parados
  // em desenvolvimento dos cards designados a você; quem parou de contar desde a última
  // verificação foi pausado (no Kanboard ou pelo serviço) e entra em "Pausados".
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  const runningRefs = new Set(runningCards.map((c) => c.ref));
  const runningNow = cards.flatMap((c) => c.entries.filter((e) => !e.end && e.mine && e.fase).map((e) => ({
    ref: c.ref, taskId: c.taskId, title: c.title, column: c.columnName, ownerId: c.ownerId,
    subtaskId: String(e.subtaskId), subtaskTitle: e.subtaskTitle ?? "", fase: e.fase, status: e.status, running: true,
  })));
  const runningIds = new Set(runningNow.map((r) => r.subtaskId));
  let doDev = { reprovados: cache.doDev?.reprovados ?? [], parados: [] };
  try {
    doDev = await loadCardsDoDev({ creds, candidates, me, cache, force, stats });
  } catch (e) {
    report.doDevError = errorText(e);
  }
  status.reprovados = doDev.reprovados;

  const byId = new Map((await loadMeus()).map((i) => [String(i.subtaskId), i]));
  for (const r of runningNow) byId.set(r.subtaskId, { ...(byId.get(r.subtaskId) ?? {}), ...r });
  for (const p of doDev.parados) if (!byId.has(p.subtaskId)) byId.set(p.subtaskId, { ...p, running: false });
  const now = Date.now();
  for (const item of byId.values()) {
    const [sprint] = String(item.ref).split("/");
    if (item.running && !runningIds.has(String(item.subtaskId)) && !failedSprints.has(sprint)) {
      Object.assign(item, { running: false, at: now, origem: "kanboard" });
    }
  }
  // Os que não estão contando: confere no Kanboard (uma chamada para todos).
  const parados = [...byId.values()].filter((i) => !i.running);
  let subInfo = new Map();
  if (parados.length) {
    try {
      subInfo = await getSubtasksByIds(creds, parados.map((i) => i.subtaskId), stats);
    } catch (e) {
      report.pausedCheckError = errorText(e);
    }
  }
  const meus = [];
  const dropped = [];
  for (const item of byId.values()) {
    if (item.running) { meus.push(item); continue; }
    const [sprint] = String(item.ref).split("/");
    const live = byRef.get(item.ref);
    if (!live) {
      if (failedSprints.has(sprint)) meus.push(item); // sprint com erro nesta rodada: mantém sem revalidar
      else dropped.push({ ref: item.ref, why: "saiu das sprints" });
      continue;
    }
    const why = pausedGoneReason(item, live, subInfo, me);
    if (why) { dropped.push({ ref: item.ref, why }); continue; }
    const sub = subInfo.get(String(item.subtaskId));
    meus.push({
      ...item,
      status: sub ? String(sub.status ?? "") : item.status ?? "",
      statusName: sub ? sub.status_name ?? "" : item.statusName ?? "",
      title: live.title,
      column: live.columnName,
      // Dono do card na primeira conferência. Se mudar, alguém puxou o card.
      ownerId: item.ownerId ?? live.ownerId ?? "",
      subUserId: String(item.subUserId ?? sub?.user_id ?? ""),
    });
  }
  if (dropped.length) report.pausedDropped = dropped;
  await saveMeus(meus);
  const pausados = meus.filter((i) => !i.running && podeRetomar(i.status) && !runningRefs.has(i.ref));
  status.cards = [
    ...runningCards,
    ...pausados.map((item) => ({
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
      status: item.status ?? "",
      statusName: item.statusName ?? "",
      fase: faseDoStatus(item.status),
      acao: true,
      mine: false,
    })),
  ];
  report.alerts = status.alerts.map((a) => a.message);
  report.inProgress = runningCards.length;
  report.paused = pausados.length;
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

/** Colunas de card já entregue: reprovado ali é histórico, não volta para a lista. */
const COLUNA_ENTREGUE = /finaliz|conclu|liberar|produ[cç][aã]o|arquiv/i;

/**
 * Cards designados a você (o dev fica designado o ciclo todo), fora das colunas de entregue:
 * - reprovados: requisitos Reprovado (8), para "Voltou do teste";
 * - parados: requisitos Desenvolvimento parado (2), que entram em "Pausados" mesmo sem a extensão
 *   ter visto o apontamento.
 * Uma chamada a cada 10 minutos (ou ao verificar agora).
 */
async function loadCardsDoDev({ creds, candidates, me, cache, force, stats }) {
  const doDev = candidates.filter((c) => me?.id && String(c.ownerId) === String(me.id) && !COLUNA_ENTREGUE.test(c.columnName ?? ""));
  const key = doDev.map((c) => c.taskId).join(",");
  const prev = cache.doDev;
  if (!force && prev && prev.key === key && isFresh(prev.at, TTL.reprovados)) return prev;
  const reprovados = [];
  const parados = [];
  if (doDev.length) {
    const res = await rpc(creds, doDev.map((c) => ({ method: "getAllSubtasks", params: { task_id: Number(c.taskId) } })), stats);
    doDev.forEach((card, i) => {
      for (const sub of Array.isArray(res[i]?.result) ? res[i].result : []) {
        const item = { ref: card.ref, taskId: card.taskId, title: card.title, column: card.columnName, ownerId: card.ownerId, subtaskId: String(sub.id), subtaskTitle: sub.title ?? "" };
        if (estaReprovado(sub.status)) reprovados.push(item);
        else if (faseDoStatus(sub.status) === "desenvolvimento" && podeRetomar(sub.status)) parados.push({ ...item, fase: "desenvolvimento", status: String(sub.status) });
      }
    });
  }
  cache.doDev = { at: Date.now(), key, reprovados, parados };
  delete cache.reprovados;
  await saveCache(cache);
  return cache.doDev;
}

/**
 * Encerra o expediente fora do horário. Antes do horário ou no intervalo, só tira o trecho
 * fora do horário (o próximo período segue normal); depois do horário, encerra o dia.
 */
async function encerrarForaDoHorario(now, cfg, auto) {
  const volta = nextStartToday(now, cfg);
  if (volta) await clearOverride();
  else await setOverride({ mode: "off", since: now, until: endOfDay(now), auto });
  await chrome.storage.local.set({ [FORA_FIM_KEY]: { at: now, auto, volta } });
  await chrome.alarms.clear(ALARM_SEMCARD);
  return volta;
}

/** Encerramento fora do horário de hoje, para o popup explicar o estado (ou null). */
async function foraEncerradoHoje(state) {
  const { [FORA_FIM_KEY]: rec } = await chrome.storage.local.get(FORA_FIM_KEY);
  if (!rec?.at) return null;
  const hoje = new Date().toDateString() === new Date(rec.at).toDateString();
  if (!hoje || !["off", "ended"].includes(state) || (rec.volta && rec.volta <= Date.now())) {
    await chrome.storage.local.remove(FORA_FIM_KEY);
    return null;
  }
  return rec;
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
 * Por que um requisito sai de "meus requisitos" (ou "" se continua).
 * - outra pessoa puxou o card (o dono mudou depois da pausa);
 * - o card saiu das colunas de trabalho e de pausa (ex.: Concluído, Backlog);
 * - o requisito saiu de desenvolvimento e teste, foi excluído ou designado a outra pessoa.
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
  // Fica guardado enquanto está em desenvolvimento ou teste (1, 2, 4 ou 5).
  if (!faseDoStatus(sub.status)) return `status ${sub.status} (${sub.status_name || "fora de desenvolvimento e teste"})`;
  // A designação pode ser de outra pessoa com o cronômetro sendo seu: só a mudança conta.
  const assignee = String(sub.user_id ?? "");
  const knownSub = item.subUserId !== undefined && item.subUserId !== null;
  if (knownSub && assignee && assignee !== "0" && assignee !== String(item.subUserId) && assignee !== String(me?.id ?? ""))
    return "requisito designado a outra pessoa";
  return "";
}

/**
 * Pausa pela API: fecha o cronômetro, passa o requisito para parado (1 -> 2, 4 -> 5)
 * e grava o comentário "pausa" no card.
 */
async function pauseTargets(creds, me, targets, comment = PAUSE_COMMENT) {
  const ids = [...new Set(targets.map((item) => String(item.subtaskId)).filter(Boolean))];
  const okIds = new Set();
  const errors = [];
  for (const id of ids) {
    try {
      const r = await trocarStatusPelaApi(creds, me.id, id, "pausar");
      if (r.ok) okIds.add(id);
      else errors.push(r.error);
    } catch (e) {
      errors.push(errorText(e));
    }
  }
  const noted = new Set();
  for (const item of targets) {
    if (!okIds.has(String(item.subtaskId)) || noted.has(item.taskId)) continue;
    noted.add(item.taskId);
    await notePause(creds, item.taskId, me.id, comment);
  }
  const error = okIds.size ? "" : errors[0] || "O Kanboard não pausou o apontamento.";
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
    await upsertMeus(
      toPause
        .filter((item) => okIds.has(String(item.subtaskId)))
        .map((item) => ({
          running: false,
          ref: item.ref,
          taskId: item.taskId,
          title: infoByRef.get(item.ref)?.title ?? "",
          column: infoByRef.get(item.ref)?.column ?? "",
          subtaskId: String(item.subtaskId),
          subtaskTitle: item.subtaskTitle ?? "",
          fase: item.fase,
          status: item.fase === "teste" ? "5" : "2",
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
        card.origem = "fim";
        card.status = card.fase === "teste" ? "5" : "2";
      }
    }
  }
}

/**
 * Pausa o apontamento de um card pelo menu da extensão (só desenvolvimento e teste).
 * `comment` é o motivo escolhido no popup.
 */
export async function pauseCard(ref, comment = PAUSE_COMMENT, origem = "manual") {
  const creds = await getCreds();
  if (!creds) return { ok: false, error: "Conta do Kanboard não conectada." };
  const taskId = String(ref ?? "").split("/")[1];
  if (!taskId) return { ok: false, error: "Card inválido." };

  const cache = await loadCache();
  let me = cache.me;
  if (!me?.id) {
    try {
      me = cache.me = { at: Date.now(), v: 2, ...readAccount(await rpcOne(creds, "getMe", {})) };
      await saveCache(cache);
    } catch (e) {
      return { ok: false, error: errorText(e) };
    }
  }

  const open = (cache.tracking[taskId]?.entries ?? []).filter((e) => !e.end && e.mine && e.subtaskId);
  const targets = open.filter((e) => podePausar(e.status)).map((e) => ({ ref, taskId, ...e }));
  if (!targets.length) {
    return { ok: false, error: open.length
      ? "O requisito em andamento neste card está em um status sem pausa pela extensão."
      : "Nenhum requisito seu está em andamento neste card." };
  }

  const { okIds, error } = await pauseTargets(creds, me, targets, comment);
  if (!okIds.size) return { ok: false, error };

  const now = Date.now();
  for (const e of open) if (okIds.has(String(e.subtaskId))) e.end = now;
  if (!open.some((e) => !e.end)) cache.myOpen = cache.myOpen.filter((id) => id !== taskId);
  await saveCache(cache);

  const stored = await chrome.storage.local.get([STATUS_KEY, REPORT_KEY]);
  const current = stored[STATUS_KEY];
  const info = current?.cards?.find((card) => card.ref === ref);
  await upsertMeus(targets.filter((t) => okIds.has(String(t.subtaskId))).map((t) => ({
    running: false,
    ref,
    taskId,
    title: info?.title ?? "",
    column: info?.column ?? "",
    subtaskId: String(t.subtaskId),
    subtaskTitle: t.subtaskTitle ?? "",
    fase: t.fase,
    status: t.fase === "teste" ? "5" : "2",
    at: now,
    origem,
  })));
  if (current?.cards && !open.some((e) => !e.end)) {
    for (const card of current.cards) {
      if (card.ref !== ref) continue;
      card.running = false;
      card.paused = true;
      card.pausedAt = now;
      card.origem = origem;
      card.status = card.fase === "teste" ? "5" : "2";
      card.acao = true;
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
  const running = (current?.cards ?? []).filter((card) => card.running && card.acao);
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
  const item = (await loadMeus()).find((i) => i.ref === ref);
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
  const running = (current?.cards ?? []).filter((card) => card.running && card.acao);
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

/**
 * Retoma o apontamento de um card pausado (só desenvolvimento e teste), pela API.
 * pausarOutros: pausa antes os cards em andamento, para não contar tempo em dois ao mesmo tempo.
 * Fora do expediente, retomar inicia o expediente com o card como origem.
 */
export async function resumeCard(ref, { pausarOutros = false } = {}) {
  const creds = await getCreds();
  if (!creds) return { ok: false, error: "Conta do Kanboard não conectada." };
  const items = (await loadMeus()).filter((item) => item.ref === ref && !item.running && podeRetomar(item.status));
  const ids = [...new Set(items.map((item) => String(item.subtaskId)).filter(Boolean))];
  if (!ids.length) return { ok: false, error: "Este card não está mais entre os pausados." };
  const taskId = String(ref).split("/")[1];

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
    for (const card of (current?.cards ?? []).filter((c) => c.running && c.acao && c.ref !== ref)) {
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

  const okIds = new Set();
  let error = "";
  for (const id of ids) {
    try {
      const r = await trocarStatusPelaApi(creds, me.id, id, "retomar");
      if (r.ok) okIds.add(id);
      else error ||= r.error;
    } catch (e) {
      error ||= errorText(e);
    }
  }
  if (!okIds.size) return { ok: false, error: error || "O Kanboard não retomou o apontamento." };

  await upsertMeus(items.filter((i) => okIds.has(String(i.subtaskId))).map((i) => ({ ...i, running: true, status: i.fase === "teste" ? "4" : "1" })));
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
  const running = (current?.cards ?? []).filter((card) => card.running && card.acao);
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
  const ov = await loadOverride();
  // Fora do horário: encerra só o trecho fora do horário (no intervalo, a tarde segue normal).
  if (ov?.mode === "on" && !ov.horaExtra) await encerrarForaDoHorario(now, await getSettings(), false);
  else await setOverride({ mode: "off", since: now, until: endOfDay(now), auto: false });
  const status = await check({ force: true });
  return { ok: true, paused, failed: running.length - paused, errors, status };
}

/**
 * Pausas feitas pelo serviço da equipe (navegador fechado): entram na lista de pausados,
 * com um aviso, e a próxima verificação relê esses cards.
 */
export async function addPausesFromService(items, at) {
  const list = (items ?? []).filter((item) => item?.ref && item?.subtaskId);
  if (!list.length) return;
  await upsertMeus(list.map((item) => ({
    running: false,
    origem: "fim",
    ref: item.ref,
    taskId: String(item.taskId),
    title: item.title ?? "",
    column: item.column ?? "",
    subtaskId: String(item.subtaskId),
    subtaskTitle: item.subtaskTitle ?? "",
    fase: item.fase ?? null,
    status: item.fase === "teste" ? "5" : item.fase === "desenvolvimento" ? "2" : "",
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
    if ([ALARM_END, ALARM_GRACE_WARN, ALARM_GRACE, ALARM_SEMCARD].includes(a.name)) check({ force: true }).catch(console.error);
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
