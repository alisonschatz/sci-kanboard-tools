export const KANBOARD_URL = "https://kanboard.sci.com.br";
export const SETTINGS_KEY = "monitorSettings";

export const DEFAULTS = {
  enabled: true,
  // Sprints a acompanhar (ids separados por vírgula). Vazio = todas as de "Minhas sprints".
  sprintIds: "",
  // Nome como aparece no rastreamento de tempo. Vazio = detecta pelo usuário da API.
  myName: "",
  checkEveryMinutes: 1,
  renotifyEveryMinutes: 60,
  autoPause: true,
  days: [1, 2, 3, 4, 5],
  workIntervals: [
    { start: "08:00", end: "12:15" },
    { start: "13:30", end: "18:00" },
  ],
  // Colunas classificadas pelo nome (sem acento, maiúsculo), pois os ids mudam por sprint.
  workingColumnPattern: "^EM ",
  pausedColumnPattern: "PAUSAD|PARAD",
};

// Padrão da versão anterior: quem nunca alterou passa a usar o padrão atual.
const LEGACY_INTERVALS = JSON.stringify([
  { start: "08:00", end: "12:45" },
  { start: "14:00", end: "18:00" },
]);

const isTime = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
const positive = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);
const str = (v, fallback) => (typeof v === "string" ? v : fallback);

/** Mescla o que foi salvo com os padrões, descartando valores inválidos ou obsoletos. */
export function normalizeSettings(saved) {
  // eslint-disable-next-line no-unused-vars
  const { useRhNet, rhEarlyMinutes, rhLunchGraceMinutes, ...s } = saved ?? {};
  const validIntervals =
    Array.isArray(s.workIntervals) &&
    s.workIntervals.length === 2 &&
    s.workIntervals.every((i) => isTime(i?.start) && isTime(i?.end)) &&
    JSON.stringify(s.workIntervals.map(({ start, end }) => ({ start, end }))) !== LEGACY_INTERVALS;
  return {
    ...DEFAULTS,
    ...s,
    enabled: bool(s.enabled, DEFAULTS.enabled),
    workIntervals: validIntervals ? s.workIntervals : DEFAULTS.workIntervals,
    days: Array.isArray(s.days) && s.days.length ? s.days.map(Number) : DEFAULTS.days,
    renotifyEveryMinutes: positive(s.renotifyEveryMinutes, DEFAULTS.renotifyEveryMinutes),
    checkEveryMinutes: positive(s.checkEveryMinutes, DEFAULTS.checkEveryMinutes),
    autoPause: bool(s.autoPause, DEFAULTS.autoPause),
    myName: str(s.myName, DEFAULTS.myName),
    sprintIds: str(s.sprintIds, DEFAULTS.sprintIds),
    workingColumnPattern: str(s.workingColumnPattern, "") || DEFAULTS.workingColumnPattern,
    pausedColumnPattern: str(s.pausedColumnPattern, "") || DEFAULTS.pausedColumnPattern,
  };
}

export async function getSettings() {
  const { [SETTINGS_KEY]: saved } = await chrome.storage.sync.get(SETTINGS_KEY);
  return normalizeSettings(saved);
}
