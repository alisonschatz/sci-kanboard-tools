// Regras do monitor de cronômetro. Funções puras, testáveis fora do navegador.

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

const text = (html) =>
  decode(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const normalize = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export function isLoginPage(url, html) {
  return /\/login(\?|$)/.test(url) || /<title>\s*Login\s*<\/title>/i.test(html);
}

/**
 * Classifica a coluna pelo nome: "paused" (PAUSADO/PARADO), "working" (EM ...) ou null.
 * Os padrões (regex, sem acento e maiúsculo) vêm de cfg.
 */
export function classifyColumn(name, cfg) {
  const n = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
  if (new RegExp(cfg.pausedColumnPattern, "i").test(n)) return "paused";
  if (new RegExp(cfg.workingColumnPattern, "i").test(n)) return "working";
  return null;
}

const selectedOption = (html) => {
  const selected = /<option\b[^>]*\bselected\b[^>]*>[\s\S]*?<\/option>/i.exec(html)?.[0] ?? "";
  const label = text(/>([\s\S]*?)<\/option>/i.exec(selected)?.[1] ?? "");
  const value = /value="([^"]*)"/i.exec(selected)?.[1] ?? "";
  return { label, value };
};

const inProgressLabel = (label, status) =>
  ["1", "4"].includes(String(status ?? ""))
  || /teste em andamento|em desenvolvimento|em andamento|in[\s-]?progress/i.test(String(label ?? ""));

const tokens = (s) => normalize(String(s ?? "")).split(/[^a-z0-9]+/).filter((part) => part.length >= 2);

/** Designação e usuário da API. "João Ponchiroli" também vale para joao.ponchiroli. */
export function samePerson(value, names) {
  const gotTokens = tokens(value);
  if (!gotTokens.length) return false;
  const gotFlat = gotTokens.join("");
  return names.filter(Boolean).some((name) => {
    const wantTokens = tokens(name);
    if (!wantTokens.length) return false;
    const wantFlat = wantTokens.join("");
    if (gotFlat === wantFlat) return true;
    if (gotTokens.length >= 2 && gotTokens.every((part) => wantFlat.includes(part))) return true;
    if (wantTokens.length >= 2 && wantTokens.every((part) => gotFlat.includes(part))) return true;
    const surname = gotTokens.length >= 2 ? gotTokens[gotTokens.length - 1] : "";
    if (surname.length >= 6 && wantFlat.includes(surname) && wantFlat.startsWith(gotTokens[0].slice(0, 1))) return true;
    // Login ou nome curto: "joao" corresponde a "João Ponchiroli", sem pegar outro sobrenome.
    const short = (single, full) => single.length === 1 && single[0].length >= 4 && full.some((part) => part === single[0]);
    return short(wantTokens, gotTokens) || short(gotTokens, wantTokens);
  });
}

/** Tabela de Requisitos: colunas Status e Designação. */
function parseRequirementTables(html) {
  const rows = [];
  for (const table of String(html ?? "").split(/<table\b/i).slice(1)) {
    const body = table.split(/<\/table>/i)[0];
    let headers = [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((match) => text(match[1]));
    let dataRows = body.split(/<tr\b/i).slice(1);
    let statusIdx = headers.findIndex((header) => /status/i.test(header));
    let personIdx = headers.findIndex((header) => /designa|assignee|respons/i.test(header));
    if (statusIdx < 0 || personIdx < 0) {
      const firstCells = [...(dataRows[0] ?? "").matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => text(match[1]));
      const status = firstCells.findIndex((header) => /status/i.test(header));
      const person = firstCells.findIndex((header) => /designa|assignee|respons/i.test(header));
      if (status < 0 || person < 0) continue;
      headers = firstCells;
      dataRows = dataRows.slice(1);
      statusIdx = status;
      personIdx = person;
    }
    const titleIdx = headers.findIndex((header) => /título|titulo|requisito|atividade|nome/i.test(header));
    for (const part of dataRows) {
      const row = part.split(/<\/tr>/i)[0];
      if (/<th\b/i.test(row)) continue;
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
      if (!cells.length) continue;
      const chosen = selectedOption(cells[statusIdx] ?? "");
      const statusLabel = chosen.label || (/<select\b/i.test(cells[statusIdx] ?? "") ? "" : text(cells[statusIdx] ?? ""));
      const status = chosen.value;
      const person = selectedOption(cells[personIdx] ?? "");
      const assignee = person.label || (/<select\b/i.test(cells[personIdx] ?? "") ? "" : text(cells[personIdx] ?? ""));
      const title = text(titleIdx >= 0 ? (cells[titleIdx] ?? "") : (cells[0] ?? ""));
      const visible = cells.map((cell) => {
        const chosenCell = selectedOption(cell);
        return chosenCell.label || (/<select\b/i.test(cell) ? "" : text(cell));
      }).join(" ");
      rows.push({
        id: /data-(?:subtask|requisito|requirement)-id="(\d+)"/i.exec(row)?.[1] ?? "",
        title,
        statusClass: "",
        status,
        statusLabel,
        assignee,
        userId: /^\d+$/.test(person.value) ? person.value : (/data-(?:user|assignee)-id="(\d+)"/i.exec(cells[personIdx] ?? "")?.[1] ?? ""),
        text: visible,
        running: inProgressLabel(statusLabel, status),
        pauseHref: null,
      });
    }
  }
  return rows;
}

/** Linha em que o status escolhido e a designação aparecem, mesmo sem o cabeçalho da tabela. */
function parseVisibleRows(html) {
  const rows = [];
  for (const part of String(html ?? "").split(/<tr\b/i).slice(1)) {
    const row = part.split(/<\/tr>/i)[0];
    if (/<th\b/i.test(row)) continue;
    const visible = text(row.replace(/<select\b[\s\S]*?<\/select>/gi, (select) => selectedOption(select).label));
    const statusLabel = /teste em andamento|em desenvolvimento|em andamento/i.exec(visible)?.[0] ?? "";
    if (!statusLabel) continue;
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => {
      const chosen = selectedOption(match[1]);
      return chosen.label || (/<select\b/i.test(match[1]) ? "" : text(match[1]));
    });
    rows.push({
      id: /data-(?:subtask|requisito|requirement)-id="(\d+)"/i.exec(row)?.[1] ?? "",
      title: cells[0] ?? "",
      statusClass: "",
      status: "",
      statusLabel,
      assignee: "",
      userId: "",
      text: visible,
      running: true,
      pauseHref: null,
    });
  }
  return rows;
}

/** Requisitos/atividades da página de um card. */
export function parseSubtasks(html) {
  const source = String(html ?? "");
  const marker = ['<tr data-subtask-id="', 'data-subtask-id="', 'data-requisito-id="', 'data-requirement-id="']
    .find((item) => source.includes(item));
  const parts = marker ? source.split(marker).slice(1) : [];
  const marked = parts.map((part) => {
    const row = part.split("</tr>")[0];
    const id = /^(\d+)"/.exec(part)?.[1] ?? "";
    const title = text(/class="subtask-title"[^>]*>([\s\S]*?)<\/span>/.exec(row)?.[1] ?? "");
    const statusClass = /class="(subtask-status-[\w-]+)"/.exec(row)?.[1] ?? "";
    const chosen = selectedOption(row);
    const statusLabel = chosen.label;
    const status = chosen.value;
    const assigneeHtml = /class="[^"]*(?:assignee|designa|subtask-user)[^"]*"[^>]*>([\s\S]*?)<\//i.exec(row)?.[1]
      ?? /<select\b[^>]*(?:user|assignee|designa)[^>]*>([\s\S]*?)<\/select>/i.exec(row)?.[0]
      ?? "";
    const person = selectedOption(assigneeHtml);
    const assignee = person.label || text(assigneeHtml);
    const userId = /^\d+$/.test(person.value) ? person.value : (/data-(?:user|assignee)-id="(\d+)"/i.exec(row)?.[1] ?? "");
    const pause = [...row.matchAll(/<a href="([^"]+)"[^>]*>[^<]*<i[^>]*><\/i>\s*(Pausar[^<]*)</g)].map(
      (m) => decode(m[1]),
    )[0];
    return {
      id,
      title,
      statusClass,
      status,
      statusLabel,
      assignee,
      userId,
      text: text(row.replace(/<select\b[\s\S]*?<\/select>/gi, (select) => selectedOption(select).label)),
      running: /inprogress/i.test(statusClass) || inProgressLabel(statusLabel, status),
      pauseHref: pause ?? null,
    };
  });
  const rows = [];
  const seen = new Set();
  for (const row of [...parseRequirementTables(source), ...marked, ...parseVisibleRows(source)]) {
    const key = row.id ? `id:${row.id}` : `${row.title}|${row.assignee}|${row.statusLabel}`;
    if (seen.has(key)) {
      const prev = rows.find((item) => row.id && item.id === row.id);
      if (prev && !prev.pauseHref && row.pauseHref) prev.pauseHref = row.pauseHref;
      if (prev && !prev.assignee && row.assignee) prev.assignee = row.assignee;
      if (prev && row.running) prev.running = true;
      continue;
    }
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export function isWorkTime(date, cfg) {
  if (!cfg.days.includes(date.getDay())) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  return cfg.workIntervals.some((i) => now >= toMin(i.start) && now < toMin(i.end));
}

/** Fim do dia (23:59:59.999) da data informada. */
export function endOfDay(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

const at = (date, hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return d.getTime();
};

/**
 * Onde o horário está agora: fim do trecho atual (se em trabalho) e o próximo início.
 * Retorna { inWork, currentStart, currentEnd, nextStart } com timestamps ou null.
 */
export function workWindow(date, cfg) {
  const now = new Date(date).getTime();
  let currentEnd = null;
  let currentStart = null;
  if (cfg.days.includes(new Date(now).getDay())) {
    for (const i of cfg.workIntervals) {
      if (now >= at(now, i.start) && now < at(now, i.end)) {
        currentStart = at(now, i.start);
        currentEnd = at(now, i.end);
      }
    }
  }
  let nextStart = null;
  for (let offset = 0; offset <= 7 && nextStart === null; offset++) {
    const day = new Date(now);
    day.setDate(day.getDate() + offset);
    if (!cfg.days.includes(day.getDay())) continue;
    const starts = cfg.workIntervals.map((i) => at(day, i.start)).filter((t) => t > now).sort((x, y) => x - y);
    if (starts.length) nextStart = starts[0];
  }
  return { inWork: currentEnd !== null, currentStart, currentEnd, nextStart };
}

/**
 * Até quando vale um expediente iniciado à mão agora: o fim do próximo trecho de
 * hoje (antes do horário, ou no intervalo) ou o fim do dia, se não houver mais trechos.
 */
export function startedWorkUntil(date, cfg) {
  const now = new Date(date).getTime();
  if (cfg.days.includes(new Date(now).getDay())) {
    const ends = cfg.workIntervals.map((i) => at(now, i.end)).filter((t) => t > now).sort((x, y) => x - y);
    if (ends.length) return ends[0];
  }
  return endOfDay(now);
}

/**
 * Expediente efetivo: o horário configurado, ajustado pelo que a pessoa pediu no popup.
 * override: { mode: "on" | "off", until } — "on" inicia fora do horário, "off" encerra o dia.
 */
export function effectiveWorkTime(date, cfg, override) {
  const now = new Date(date).getTime();
  const active = override && override.until > now ? override : null;
  if (active?.mode === "off") return false;
  if (active?.mode === "on") return true;
  return isWorkTime(new Date(now), cfg);
}

export const isMe = (user, myName) => {
  if (!myName || !user) return false;
  const a = normalize(user);
  const n = normalize(myName);
  return a.includes(n) || n.includes(a);
};

/**
 * Decide o que fazer.
 * - "Tramitado" = tenho cronômetro aberto (registro sem Fim) no card.
 * - Card é "meu" se tenho cronômetro aberto ou o registro de tempo mais recente é meu.
 * cards: [{ ref, taskId, title, columnName, columnKind, entries }] (apenas colunas monitoradas)
 *   ref = "<sprint>/<card>"; columnKind = "working" | "paused"
 * Retorna { alerts: [{key, ref, title, message}], toPause: [{ref, taskId, title, subtaskTitle}] }
 */
export function evaluate({ cards, myName, workTime, cfg }) {
  const alerts = [];
  const toPause = [];

  // Em expediente sem nenhum card meu em andamento (cronômetro aberto): um único aviso geral.
  const openEntries = (card) => card.entries.filter((e) => !e.end && (e.mine || isMe(e.user, myName)));
  const nothingRunning = !cards.some((c) => openEntries(c).length > 0);
  if (workTime && nothingRunning) {
    alerts.push({
      key: "nothing-running",
      ref: "",
      title: "Nenhum card em andamento",
      message: "Você está no expediente e nenhum card seu está em andamento no Kanboard.",
    });
  }

  for (const card of cards) {
    const openMine = openEntries(card);
    const latest = card.entries.reduce((a, b) => (b.start > (a?.start ?? 0) ? b : a), null);
    const isMine = openMine.length > 0 || (latest && isMe(latest.user, myName));
    if (!isMine) continue;
    const label = `#${card.taskId} ${card.title}`.trim();

    if (!workTime) {
      for (const e of openMine)
        toPause.push({
          ref: card.ref,
          taskId: card.taskId,
          title: label,
          subtaskTitle: e.subtaskTitle,
          subtaskId: e.subtaskId,
        });
      continue;
    }

    if (!nothingRunning && card.columnKind === "working" && openMine.length === 0) {
      alerts.push({
        key: `idle:${card.ref}`,
        ref: card.ref,
        title: "Cronômetro parado",
        message: `${label} está em ${card.columnName} sem cronômetro rodando.`,
      });
    }
    if (card.columnKind === "paused" && openMine.length > 0) {
      alerts.push({
        key: `running-paused:${card.ref}`,
        ref: card.ref,
        title: "Card pausado com cronômetro rodando",
        message: `${label} está em ${card.columnName} e "${openMine[0].subtaskTitle}" continua contando tempo.`,
      });
    }
  }
  return { alerts, toPause };
}

const attr = (tag, name) =>
  new RegExp(String.raw`(?:^|\s)${name}\s*=\s*"([^"]*)"`, "i").exec(tag)?.[1] ?? "";

/**
 * Lê o formulário da janela de confirmação (js-modal-confirm) e monta o envio,
 * preenchendo o campo de observação com `comment`.
 * Retorna { action, params, commentField } ou null se não houver formulário.
 */
export function parseConfirmForm(html, comment) {
  const form = /<form\b([^>]*)>([\s\S]*?)<\/form>/i.exec(html);
  if (!form) return null;
  const action = decode(attr(form[1], "action"));
  const params = new URLSearchParams();
  let commentField = "";

  for (const m of form[2].matchAll(/<input\b[^>]*>/gi)) {
    const name = attr(m[0], "name");
    const type = (attr(m[0], "type") || "text").toLowerCase();
    if (!name || ["submit", "button", "reset", "file"].includes(type)) continue;
    if (["checkbox", "radio"].includes(type) && !/\bchecked\b/i.test(m[0])) continue;
    params.set(name, decode(attr(m[0], "value")));
    if (type === "text" && !commentField && /coment|observ|motivo|note|descr/i.test(name))
      commentField = name;
  }
  const textarea = /<textarea\b([^>]*)>/i.exec(form[2]);
  if (textarea) commentField = attr(textarea[1], "name") || commentField;
  if (commentField) params.set(commentField, comment);

  return { action, params, commentField };
}
