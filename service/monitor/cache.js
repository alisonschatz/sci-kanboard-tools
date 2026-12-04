// Cache local para reduzir requisições ao Kanboard.

const KEY = "monitorCache";

export const TTL = {
  me: 24 * 3_600_000, // usuário logado (id e nome)
  sprints: 6 * 3_600_000, // lista de "Minhas sprints"
  columns: 12 * 3_600_000, // nomes das colunas mudam pouco
  board: 3 * 60_000, // quadro enxuto da sprint escolhida
  tracking: 3 * 60_000, // requisitos desses cards
  spent: 30 * 60_000, // legado; a leitura atual não consulta mais o histórico
  offHoursIdle: 5 * 60_000, // fora do expediente sem cronômetro meu: reescaneia com menos frequência
};

const empty = () => ({
  me: null, // { at, id, name, username }
  sprints: null,
  board: null, // { at, sprintId, columns, cards }
  boards: {},
  tracking: {}, // { [taskId]: { at, entries } } (entradas sintéticas de cronômetro)
  spent: {}, // { [taskId]: { at, mine } }
  myOpen: [], // taskIds com cronômetro meu aberto no último scan
  lastScan: 0,
});

export async function loadCache() {
  const { [KEY]: cache } = await chrome.storage.local.get(KEY);
  return { ...empty(), ...(cache ?? {}) };
}

export const saveCache = (cache) => chrome.storage.local.set({ [KEY]: cache });

export const clearCache = () => chrome.storage.local.remove(KEY);

export const isFresh = (at, ttl) => Boolean(at) && Date.now() - at < ttl;
