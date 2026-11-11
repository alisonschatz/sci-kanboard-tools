// Monitor de cronômetro: confere periodicamente se os seus cards no Kanboard estão
// com o cronômetro coerente com a coluna e com o expediente configurado.

import "../../shared/messages.js";
import { KANBOARD_URL, SETTINGS_KEY, getSettings } from "./config.js";
import { TTL, clearCache, isFresh, loadCache, saveCache } from "./cache.js";
import { fetchKanboard, getCreds, rpc, rpcOne } from "./api.js";
import { boardCandidates, loadCardEntries } from "./kanboard.js";
import { evaluate, isLoginPage, isMe, isWorkTime, parseConfirmForm, parseSubtasks } from "./logic.js";

const Message = globalThis.SKTMessage;

const ALARM = "monitorTick";
const ICON = chrome.runtime.getURL("assets/icons/icon128.png");
const PAUSE_COMMENT = "pausa";
const SNOOZE_MINUTES = 60;

export const STATUS_KEY = "monitorStatus";
const REPORT_KEY = "monitorReport";
const SENT_KEY = "monitorSent";
const PAUSED_KEY = "monitorPausedByUs";
const SNOOZE_KEY = "monitorSnoozeUntil";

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

function notify(id, title, message, ref, { snoozable = true } = {}) {
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: ICON,
    title,
    message,
    priority: 2,
    requireInteraction: true,
    contextMessage: ref ? "Clique para abrir o card" : "SCI Kanboard Tools",
    buttons: snoozable ? [{ title: `Silenciar avisos por ${SNOOZE_MINUTES} min` }] : undefined,
  });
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

// ── Kanboard (sessão do navegador, usada só para pausar) ────────────────────

async function getHtml(path) {
  const res = await fetchKanboard(`${KANBOARD_URL}${path}`, { credentials: "include" });
  const html = await res.text();
  if (isLoginPage(res.url, html)) throw new Error("login");
  return html;
}

async function pauseSubtask(href, result) {
  const modal = await fetchKanboard(`${KANBOARD_URL}${href}`, {
    credentials: "include",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
  const html = await modal.text();
  const form = parseConfirmForm(html, PAUSE_COMMENT);
  if (!form) {
    result.note = "Formulário de confirmação da pausa não encontrado";
    return false;
  }
  const res = await fetchKanboard(new URL(form.action || href, KANBOARD_URL).href, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
    },
    body: form.params.toString(),
  });
  result.httpStatus = res.status;
  return res.ok;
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

async function apiFailure(e, status, cfg) {
  status.state = "error";
  if (e?.message === "token-invalido") {
    status.error = "O Kanboard recusou seu usuário ou token da API. Atualize-os nas Configurações.";
    if (await shouldNotify("token", cfg))
      notify("token", "Acesso ao Kanboard recusado", status.error, "", { snoozable: false });
  } else if (/Failed to fetch|NetworkError/i.test(errorText(e))) {
    status.error = "Não foi possível conectar ao Kanboard. Verifique sua conexão ou a VPN.";
  } else {
    status.error = errorText(e);
  }
}

/**
 * Executa uma verificação. force = ignora o cache (botão "Verificar agora").
 * Retorna o status publicado para o popup.
 */
export async function check({ force = false } = {}) {
  const status = { state: "idle", alerts: [], cards: [] };
  const report = { at: new Date().toLocaleString("pt-BR"), force };
  try {
    await runCheck(status, report, force);
  } catch (e) {
    status.state = "error";
    status.error = errorText(e);
    report.error = errorText(e);
  }
  await publish(status, report);
  return status;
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
  const stats = { hits: 0, fetched: 0 };
  report.cache = stats;

  const workTime = isWorkTime(new Date(), cfg);
  status.schedule = { source: "manual", reason: scheduleText(cfg) };
  status.workTime = workTime;
  status.state = workTime ? "working" : "off";

  // Fora do expediente e sem cronômetro meu conhecido: reaproveita o último resultado.
  if (!force && !workTime && cache.myOpen.length === 0 && isFresh(cache.lastScan, TTL.offHoursIdle)) {
    const { [STATUS_KEY]: prev } = await chrome.storage.local.get(STATUS_KEY);
    status.cards = prev?.cards ?? [];
    status.me = prev?.me;
    report.skipped = "fora do expediente, sem cronômetro aberto";
    await saveCache(cache);
    return;
  }

  // 1) Usuário e sprints
  let me = cache.me;
  let sprintIds = cfg.sprintIds.split(/[\s,;]+/).filter((x) => /^\d+$/.test(x));
  try {
    if (force || !isFresh(me?.at, TTL.me)) {
      const user = await rpcOne(creds, "getMe", {}, stats);
      me = cache.me = { at: Date.now(), id: String(user.id), name: user.name, username: user.username };
    } else stats.hits += 1;
    if (!sprintIds.length) {
      if (force || !isFresh(cache.sprints?.at, TTL.sprints)) {
        const projects = await rpcOne(creds, "getMyProjects", {}, stats);
        cache.sprints = {
          at: Date.now(),
          ids: projects.filter((p) => String(p.is_active) === "1").map((p) => String(p.id)),
        };
      } else stats.hits += 1;
      sprintIds = cache.sprints.ids;
    }
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }
  const myName = cfg.myName || me.name;
  status.me = myName;
  report.sprints = sprintIds;

  // 2) Quadros: só guarda cards das colunas acompanhadas
  report.sprintErrors = {};
  try {
    const stale = sprintIds.filter((sid) => force || !isFresh(cache.boards[sid]?.at, TTL.board));
    if (stale.length) {
      const boards = await rpc(
        creds,
        stale.map((sid) => ({ method: "getBoard", params: { project_id: Number(sid) } })),
        stats,
      );
      stale.forEach((sid, i) => {
        if (boards[i].error) report.sprintErrors[sid] = boards[i].error;
        else cache.boards[sid] = { at: Date.now(), cards: boardCandidates(boards[i].result, cfg) };
      });
    }
    stats.hits += sprintIds.length - stale.length;
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }
  for (const sid of Object.keys(cache.boards)) if (!sprintIds.includes(sid)) delete cache.boards[sid];
  const candidates = sprintIds.flatMap((sid) =>
    (cache.boards[sid]?.cards ?? []).map((c) => ({ ...c, projectId: sid, ref: `${sid}/${c.taskId}` })),
  );

  // 3) Cronômetros dos cards
  const loadEntries = async (list) => {
    const map = await loadCardEntries({
      creds, cards: list, me, myName, spentCache: cache.spent, spentTtl: TTL.spent, stats,
    });
    for (const c of list) cache.tracking[c.taskId] = { at: Date.now(), entries: map.get(c.taskId) };
  };
  let cards, alerts, toPause;
  try {
    const needs = (c) => {
      const cached = cache.tracking[c.taskId];
      const ttl = cache.myOpen.includes(c.taskId) ? 0 : TTL.tracking;
      return force || !cached || !isFresh(cached.at, ttl);
    };
    const stale = candidates.filter(needs);
    await loadEntries(stale);
    stats.hits += candidates.length - stale.length;
    const staleIds = new Set(stale.map((c) => c.taskId));
    cards = candidates.map((c) => ({
      ...c,
      entries: cache.tracking[c.taskId].entries,
      fromCache: !staleIds.has(c.taskId),
    }));

    ({ alerts, toPause } = evaluate({ cards, myName, workTime, cfg }));

    // Antes de avisar ou pausar, confirma com dados atualizados.
    if ((alerts.length || toPause.length) && cards.some((c) => c.fromCache)) {
      const cached = cards.filter((c) => c.fromCache);
      await loadEntries(cached);
      for (const c of cached) {
        c.entries = cache.tracking[c.taskId].entries;
        c.fromCache = false;
      }
      ({ alerts, toPause } = evaluate({ cards, myName, workTime, cfg }));
    }
  } catch (e) {
    await apiFailure(e, status, cfg);
    return;
  }

  const ids = new Set(candidates.map((c) => c.taskId));
  for (const id of Object.keys(cache.tracking)) if (!ids.has(id)) delete cache.tracking[id];
  cache.myOpen = cards.filter((c) => c.entries.some((e) => !e.end && isMe(e.user, myName))).map((c) => c.taskId);
  cache.lastScan = Date.now();
  await saveCache(cache);

  status.alerts = alerts.map(({ key, ref, title, message }) => ({ key, ref, title, message }));
  status.cards = cards
    .map((c) => {
      const running = c.entries.filter((e) => !e.end && isMe(e.user, myName));
      const latest = c.entries.reduce((a, b) => (b.start > (a?.start ?? 0) ? b : a), null);
      return {
        ref: c.ref,
        taskId: c.taskId,
        title: c.title,
        column: c.columnName,
        kind: c.columnKind,
        running: running.length > 0,
        subtask: running[0]?.subtaskTitle ?? "",
        mine: running.length > 0 || Boolean(latest && isMe(latest.user, myName)),
      };
    })
    .filter((c) => c.mine);
  report.alerts = status.alerts.map((a) => a.message);
  report.toPause = toPause.map((p) => p.title);

  const muted = await isSnoozed();
  if (!muted)
    for (const a of alerts)
      if (await shouldNotify(a.key, cfg)) notify(a.key, a.title, a.message, a.ref);

  if (workTime) {
    await resumeReminder();
    return;
  }

  // Fora do expediente: pausa pela interface web (exige a sessão do Kanboard no navegador).
  const paused = [];
  report.pauseResults = [];
  for (const p of toPause) {
    const card = cards.find((c) => c.ref === p.ref);
    const label = `${p.title} – ${p.subtaskTitle}`;
    const result = { card: p.ref, wanted: p.subtaskTitle };
    report.pauseResults.push(result);

    let subtask;
    if (cfg.autoPause) {
      try {
        const pageHtml = await getHtml(`/sprint/${card.projectId}/solicitacao/${p.taskId}`);
        const running = parseSubtasks(pageHtml).filter((s) => s.running && s.pauseHref);
        subtask = running.find((s) => s.title === p.subtaskTitle) ?? (running.length === 1 ? running[0] : undefined);
      } catch (e) {
        result.note = e.message === "login" ? "Sessão do Kanboard não está aberta no navegador" : errorText(e);
      }
    }

    if (subtask && (await pauseSubtask(subtask.pauseHref, result))) {
      paused.push({ ref: p.ref, title: label });
      delete cache.tracking[p.taskId];
      await saveCache(cache);
    } else if (await shouldNotify(`offhours:${p.ref}`, cfg)) {
      notify(
        `offhours:${p.ref}`,
        "Pause o cronômetro",
        `Você está fora do expediente e ${label} continua contando tempo.`,
        p.ref,
        { snoozable: false },
      );
    }
  }
  if (paused.length) {
    const { [PAUSED_KEY]: before = [] } = await chrome.storage.local.get(PAUSED_KEY);
    await chrome.storage.local.set({ [PAUSED_KEY]: [...before, ...paused] });
    notify(
      `paused:${Date.now()}`,
      paused.length === 1 ? "Cronômetro pausado" : "Cronômetros pausados",
      `Pausado automaticamente por estar fora do expediente:\n${paused.map((p) => p.title).join("\n")}`,
      paused[0].ref,
      { snoozable: false },
    );
    for (const c of status.cards) if (paused.some((p) => p.ref === c.ref)) c.running = false;
  }
}

/** Na volta ao expediente, lembra o que foi pausado automaticamente. */
async function resumeReminder() {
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

/** Valida usuário e token (botão "Testar conexão"). */
export async function testConnection(candidate) {
  const creds = candidate?.user && candidate?.token ? candidate : await getCreds();
  if (!creds) return { ok: false, error: "Informe o usuário e o token da API." };
  try {
    const u = await rpcOne(creds, "getMe", {});
    return { ok: true, name: u.name, username: u.username };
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
      case Message.monitorReset:
        resetMonitor().then(() => sendResponse(true));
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
