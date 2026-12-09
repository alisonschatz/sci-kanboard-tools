// Cache local para reduzir requisições ao Kanboard.

const KEY = "monitorCache";

export const TTL = {
  me: 24 * 3_600_000, // usuário logado (id e nome)
  board: 3 * 60_000, // quadro de cada sprint
  tracking: 3 * 60_000, // requisitos dos cards
  reprovados: 10 * 60_000, // requisitos reprovados dos cards designados a você
  offHoursIdle: 5 * 60_000, // fora do expediente sem cronômetro aberto
};

const empty = () => ({
  me: null, // { at, id, name, username }
  boards: {}, // { [sprintId]: { at, columns, cards } }
  tracking: {}, // { [taskId]: { at, entries } }
  myOpen: [], // taskIds com cronômetro aberto no último scan
  lastScan: 0,
});

export async function loadCache() {
  const { [KEY]: cache } = await chrome.storage.local.get(KEY);
  return { ...empty(), ...(cache ?? {}) };
}

export const saveCache = (cache) => chrome.storage.local.set({ [KEY]: cache });

export const clearCache = () => chrome.storage.local.remove(KEY);

export const isFresh = (at, ttl) => Boolean(at) && Date.now() - at < ttl;
