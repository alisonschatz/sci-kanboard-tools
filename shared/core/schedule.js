// Regras de horário do expediente, com fuso horário.
//
// Usado pela extensão (fuso do navegador) e pelo serviço na Cloudflare (que roda em UTC
// e recebe o fuso de cada pessoa). Sem dependência de navegador ou de servidor.
//
// cfg: { days: [0..6], workIntervals: [{ start: "08:00", end: "12:15" }, ...] }
// tz:  fuso IANA (ex.: "America/Sao_Paulo"). Vazio = fuso do ambiente.

const formatters = new Map();

function formatter(tz) {
  const key = tz || "";
  if (!formatters.has(key)) {
    formatters.set(key, new Intl.DateTimeFormat("en-US", {
      timeZone: tz || undefined,
      hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      weekday: "short",
    }));
  }
  return formatters.get(key);
}

const WEEKDAY = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Data e hora locais de um instante, no fuso informado. */
export function localParts(ts, tz) {
  const parts = {};
  for (const p of formatter(tz).formatToParts(new Date(ts))) parts[p.type] = p.value;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAY[parts.weekday],
  };
}

/** Instante (ms) de uma data/hora local no fuso informado. */
export function zonedTime(year, month, day, hour, minute, tz) {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 3; i++) {
    const p = localParts(guess, tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const diff = Date.UTC(year, month - 1, day, hour, minute) - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

/** Instante de "HH:MM" no mesmo dia local de `ts`, deslocado `dayOffset` dias. */
function atLocal(ts, hhmm, tz, dayOffset = 0) {
  const p = localParts(ts, tz);
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day + dayOffset));
  const [h, m] = String(hhmm).split(":").map(Number);
  return zonedTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, m, tz);
}

function weekdayOf(ts, tz, dayOffset = 0) {
  return (localParts(ts, tz).weekday + dayOffset + 7 * 10) % 7;
}

/** Está no horário configurado? */
export function isWorkTime(ts, cfg, tz) {
  const p = localParts(ts, tz);
  if (!cfg.days.includes(p.weekday)) return false;
  const now = p.hour * 60 + p.minute;
  return cfg.workIntervals.some((i) => now >= toMin(i.start) && now < toMin(i.end));
}

/** Fim do dia local (23:59:59.999) de `ts`. */
export function endOfDay(ts, tz) {
  return atLocal(ts, "00:00", tz, 1) - 1;
}

/**
 * Onde o horário está agora.
 * Retorna { inWork, currentStart, currentEnd, nextStart } com instantes (ms) ou null.
 */
export function workWindow(ts, cfg, tz) {
  const now = new Date(ts).getTime();
  let currentStart = null;
  let currentEnd = null;
  if (cfg.days.includes(weekdayOf(now, tz))) {
    for (const i of cfg.workIntervals) {
      const start = atLocal(now, i.start, tz);
      const end = atLocal(now, i.end, tz);
      if (now >= start && now < end) {
        currentStart = start;
        currentEnd = end;
      }
    }
  }
  let nextStart = null;
  for (let offset = 0; offset <= 7 && nextStart === null; offset++) {
    if (!cfg.days.includes(weekdayOf(now, tz, offset))) continue;
    const starts = cfg.workIntervals.map((i) => atLocal(now, i.start, tz, offset)).filter((t) => t > now).sort((a, b) => a - b);
    if (starts.length) nextStart = starts[0];
  }
  return { inWork: currentEnd !== null, currentStart, currentEnd, nextStart };
}

/** Próximo início de período ainda hoje (antes do horário ou no intervalo), ou null. */
export function nextStartToday(ts, cfg, tz) {
  const now = new Date(ts).getTime();
  if (!cfg.days.includes(weekdayOf(now, tz))) return null;
  const starts = cfg.workIntervals.map((i) => atLocal(now, i.start, tz)).filter((t) => t > now).sort((a, b) => a - b);
  return starts[0] ?? null;
}

/**
 * Até quando vale um expediente iniciado fora do horário agora: até o próximo período
 * começar (antes do horário ou no intervalo), quando o horário normal assume; depois
 * do último período, ou em dia fora da escala, até o fim do dia.
 */
export function startedWorkUntil(ts, cfg, tz) {
  return nextStartToday(ts, cfg, tz) ?? endOfDay(new Date(ts).getTime(), tz);
}

/**
 * Expediente efetivo: o horário configurado, ajustado pelo que a pessoa pediu.
 * override: { mode: "on" | "off", until } — "on" trabalha fora do horário, "off" encerra o dia.
 */
export function effectiveWorkTime(ts, cfg, override, tz) {
  const now = new Date(ts).getTime();
  const active = override && override.until > now ? override : null;
  if (active?.mode === "off") return false;
  if (active?.mode === "on") return true;
  return isWorkTime(now, cfg, tz);
}

/** Override ainda válido (ou null). */
export function activeOverride(override, ts) {
  return override?.mode && override.until > new Date(ts).getTime() ? override : null;
}
