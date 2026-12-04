/** Padrões do cronômetro. Sem acesso ao Chrome, para a página de opções e o service worker importarem o mesmo módulo. */

export const SETTINGS_KEY = "monitorSettings";

export const DEFAULTS = {
  enabled: true,
  // Sprints separadas por vírgula. Vazio = a extensão não consulta o Kanboard.
  sprintIds: "",
  // Nome como aparece no rastreamento de tempo. Vazio = detecta pelo usuário da API.
  myName: "",
  checkEveryMinutes: 1,
  renotifyEveryMinutes: 60,
  // Avisos por notificação e pausa automática são independentes.
  alertsEnabled: true,
  autoPause: true,
  // Cronômetro iniciado fora do horário conta como início do expediente (não é pausado).
  autoStartOnTimer: true,
  // Pausa pelo serviço da equipe (Cloudflare) com o navegador fechado. Só vale com SERVICE_URL preenchido.
  cloudEnabled: true,
  days: [1, 2, 3, 4, 5],
  workIntervals: [
    { start: "08:00", end: "12:15" },
    { start: "13:30", end: "17:40" },
  ],
  // Colunas classificadas pelo nome (sem acento, maiúsculo), pois os ids mudam por sprint.
  workingColumnPattern: "^EM ",
  pausedColumnPattern: "PAUSAD|PARAD",
};

// Padrões de versões anteriores: quem nunca alterou passa a usar o padrão atual.
const LEGACY_INTERVALS = [
  JSON.stringify([
    { start: "08:00", end: "12:45" },
    { start: "14:00", end: "18:00" },
  ]),
  JSON.stringify([
    { start: "08:00", end: "12:15" },
    { start: "13:30", end: "18:00" },
  ]),
];

const isTime = (v) => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);
const positive = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
const bool = (v, fallback) => (typeof v === "boolean" ? v : fallback);
const str = (v, fallback) => (typeof v === "string" ? v : fallback);

// Intervalos oferecidos na página de opções (máx. 1 hora). Valores antigos
// salvos fora da lista (ex.: 2h/4h) caem no mais próximo permitido.
export const RENOTIFY_OPTIONS = [5, 10, 15, 20, 30, 45, 60];
const nearestRenotify = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return DEFAULTS.renotifyEveryMinutes;
  return RENOTIFY_OPTIONS.reduce((best, cur) =>
    Math.abs(cur - n) < Math.abs(best - n) ? cur : best, RENOTIFY_OPTIONS[0]);
};

/** Mescla o que foi salvo com os padrões, descartando valores inválidos ou obsoletos. */
export function normalizeSettings(saved) {
  // eslint-disable-next-line no-unused-vars
  const { useRhNet, rhEarlyMinutes, rhLunchGraceMinutes, ...s } = saved ?? {};
  const validIntervals =
    Array.isArray(s.workIntervals) &&
    s.workIntervals.length === 2 &&
    s.workIntervals.every((i) => isTime(i?.start) && isTime(i?.end)) &&
    !LEGACY_INTERVALS.includes(JSON.stringify(s.workIntervals.map(({ start, end }) => ({ start, end }))));
  return {
    ...DEFAULTS,
    ...s,
    enabled: bool(s.enabled, DEFAULTS.enabled),
    workIntervals: validIntervals ? s.workIntervals : DEFAULTS.workIntervals,
    days: Array.isArray(s.days) && s.days.length ? s.days.map(Number) : DEFAULTS.days,
    renotifyEveryMinutes: nearestRenotify(s.renotifyEveryMinutes),
    checkEveryMinutes: positive(s.checkEveryMinutes, DEFAULTS.checkEveryMinutes),
    alertsEnabled: bool(s.alertsEnabled, DEFAULTS.alertsEnabled),
    autoPause: bool(s.autoPause, DEFAULTS.autoPause),
    autoStartOnTimer: bool(s.autoStartOnTimer, DEFAULTS.autoStartOnTimer),
    cloudEnabled: bool(s.cloudEnabled, DEFAULTS.cloudEnabled),
    myName: str(s.myName, DEFAULTS.myName),
    sprintIds: str(s.sprintIds, DEFAULTS.sprintIds),
    workingColumnPattern: str(s.workingColumnPattern, "") || DEFAULTS.workingColumnPattern,
    pausedColumnPattern: str(s.pausedColumnPattern, "") || DEFAULTS.pausedColumnPattern,
  };
}
