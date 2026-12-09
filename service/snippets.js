// Modelos padrão da equipe e menu de contexto.
//
// Os padrões vêm do serviço da equipe (GET /v1/modelos, publicado a partir de
// modelos/padroes.json no GitHub). Sem serviço configurado, ou antes da primeira
// sincronização, a extensão usa a cópia de modelos/padroes.json que vai no pacote.

import "../shared/messages.js";
import "../shared/snippet-library.js";
import { SERVICE_URL } from "../shared/service-config.js";
import { modelosValidos, validarArquivo } from "../shared/core/modelos.js";

const Message = globalThis.SKTMessage;

const BUNDLED_URL = chrome.runtime.getURL("modelos/padroes.json");
const VERSION_KEY = "teamSnippetsVersion";

const ALARM = "snippetsSync";
const SYNC_INTERVAL_MINUTES = 30;
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;
const TIMEOUT_MS = 15000;
const MENU_ROOT = "skt-root";
const MENU_TEAM = "skt-team";
const MENU_MINE = "skt-mine";
const MENU_PREFIX = "skt:";
const Library = globalThis.SCILibrary;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Padrões publicados no serviço. Com a versão atual em mãos, o serviço responde só "nada mudou". */
async function fromService(currentVersion) {
  let lastError;
  for (let i = 0; i < RETRY_ATTEMPTS; i++) {
    try {
      const res = await fetch(`${SERVICE_URL.replace(/\/+$/, "")}/v1/modelos`, {
        cache: "no-store",
        headers: currentVersion ? { "If-None-Match": `"${currentVersion}"` } : {},
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 304) return { unchanged: true };
      if (!res.ok) throw new Error(`O serviço respondeu com erro ${res.status}.`);
      const data = await res.json();
      if (!modelosValidos(data.modelos)) throw new Error("O serviço devolveu modelos inválidos.");
      return { snippets: data.modelos, version: data.versao, source: "service" };
    } catch (err) {
      lastError = err;
      if (i < RETRY_ATTEMPTS - 1) await sleep(RETRY_DELAY_MS * (i + 1));
    }
  }
  throw lastError;
}

/** Cópia que vai no pacote da extensão. */
async function fromBundle() {
  const res = await fetch(BUNDLED_URL);
  const result = validarArquivo(await res.json());
  if (!result.ok) throw new Error(`Modelos do pacote inválidos: ${result.erros[0]}`);
  return { snippets: result.modelos, version: "pacote", source: "bundle" };
}

export async function syncSnippets() {
  const timestamp = new Date().toISOString();
  const stored = await chrome.storage.local.get(["teamSnippets", VERSION_KEY]);
  const hasCache = modelosValidos(stored.teamSnippets);
  const save = (r) => chrome.storage.local.set({
    teamSnippets: r.snippets,
    [VERSION_KEY]: r.version,
    lastSync: timestamp,
    syncStatus: { success: true, timestamp, count: r.snippets.length, message: "", source: r.source },
  });

  if (SERVICE_URL) {
    try {
      const r = await fromService(hasCache && stored[VERSION_KEY] !== "pacote" ? stored[VERSION_KEY] : "");
      if (r.unchanged) {
        await chrome.storage.local.set({
          lastSync: timestamp,
          syncStatus: { success: true, timestamp, count: stored.teamSnippets.length, message: "", source: "service" },
        });
        return { success: true, count: stored.teamSnippets.length };
      }
      // Só os padrões da equipe. snippetLibrary (edições e modelos da pessoa) fica intacto.
      await save(r);
      return { success: true, count: r.snippets.length };
    } catch (err) {
      const message = /Failed to fetch|NetworkError|TimeoutError|aborted/i.test(String(err?.message ?? err?.name))
        ? "Sem conexão com o serviço de modelos."
        : String(err?.message ?? err);
      if (hasCache) {
        await chrome.storage.local.set({ syncStatus: { success: false, timestamp, count: stored.teamSnippets.length, message } });
        return { success: false, error: message };
      }
      // Primeira vez e sem serviço: usa a cópia do pacote para ninguém ficar sem modelos.
    }
  }

  try {
    const r = await fromBundle();
    await save(r);
    return { success: true, count: r.snippets.length };
  } catch (err) {
    const message = String(err?.message ?? err);
    await chrome.storage.local.set({ syncStatus: { success: false, timestamp, count: 0, message } });
    return { success: false, error: message };
  }
}

function buildContextMenus(snippets) {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({ id: MENU_ROOT, title: "SCI Kanboard Tools", contexts: ["editable"] });

    // a assinatura não é modelo: entra no fim do menu, separada
    const list = (snippets || []).filter((item) => item.trigger && !item.fixo);
    const fixo = (snippets || []).find((item) => item.fixo);
    const assinatura = () => {
      if (!fixo) return;
      chrome.contextMenus.create({ id: `${MENU_PREFIX}__sep__`, parentId: MENU_ROOT, type: "separator", contexts: ["editable"] }, () => void chrome.runtime.lastError);
      chrome.contextMenus.create({ id: MENU_PREFIX + fixo.trigger, parentId: MENU_ROOT, title: `Assinatura do perfil   ${fixo.trigger}`, contexts: ["editable"] }, () => void chrome.runtime.lastError);
    };
    if (!list.length) {
      chrome.contextMenus.create({
        id: `${MENU_PREFIX}__empty__`,
        parentId: MENU_ROOT,
        title: "Nenhum modelo disponível",
        enabled: false,
        contexts: ["editable"],
      });
      assinatura();
      return;
    }

    const place = (parentId, item) => {
      chrome.contextMenus.create({
        id: MENU_PREFIX + item.trigger,
        parentId,
        title: item.name ? `${item.name}   ${item.trigger}` : item.trigger,
        contexts: ["editable"],
      }, () => void chrome.runtime.lastError);
    };

    const team = list.filter((item) => item.source === "team");
    const mine = list.filter((item) => item.source !== "team");
    if (team.length && mine.length) {
      chrome.contextMenus.create({ id: MENU_TEAM, parentId: MENU_ROOT, title: "Equipe", contexts: ["editable"] });
      chrome.contextMenus.create({ id: MENU_MINE, parentId: MENU_ROOT, title: "Meus modelos", contexts: ["editable"] });
      team.forEach((item) => place(MENU_TEAM, item));
      mine.forEach((item) => place(MENU_MINE, item));
      assinatura();
      return;
    }
    list.forEach((item) => place(MENU_ROOT, item));
    assinatura();
  });
}

async function activeSnippets() {
  const { teamSnippets, snippetLibrary } = await chrome.storage.local.get(["teamSnippets", "snippetLibrary"]);
  if (!Library?.resolve) return teamSnippets || [];
  return Library.resolve(teamSnippets || [], snippetLibrary);
}

export async function refreshContextMenus() {
  buildContextMenus(await activeSnippets());
}

export function scheduleSnippetSync() {
  chrome.alarms.get(ALARM, (existing) => {
    if (!existing) chrome.alarms.create(ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
  });
}

export function registerSnippets() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.teamSnippets || changes.snippetLibrary)) refreshContextMenus();
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (typeof info.menuItemId !== "string" || !info.menuItemId.startsWith(MENU_PREFIX)) return;
    if (!tab || tab.id === undefined) return;
    const trigger = info.menuItemId.slice(MENU_PREFIX.length);
    if (!trigger || trigger === "__empty__") return;
    chrome.tabs.sendMessage(
      tab.id,
      { action: Message.snippetsInsert, trigger },
      { frameId: info.frameId },
      () => void chrome.runtime.lastError,
    );
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) syncSnippets();
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action === Message.snippetsPrepareAssistant) {
      const tabId = sender.tab?.id;
      if (tabId == null) {
        sendResponse({ ok: false });
        return false;
      }
      chrome.scripting.executeScript({
        target: { tabId, frameIds: [sender.frameId] },
        files: ["content/snippets-assistant.js"],
      }).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false }),
      );
      return true;
    }
    if (message?.action === Message.snippetsSync) {
      syncSnippets().then((r) => sendResponse({ status: r.success ? "success" : "error", ...r }));
      return true;
    }
    if (message?.action === Message.snippetsLog) {
      chrome.storage.local.get("usageStats").then(({ usageStats = {} }) => {
        usageStats[message.trigger] = (usageStats[message.trigger] || 0) + 1;
        usageStats._lastUsed = new Date().toISOString();
        chrome.storage.local.set({ usageStats });
      });
      sendResponse({ status: "logged" });
      return false;
    }
    return false;
  });
}
