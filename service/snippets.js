// Sincronização dos modelos de texto e menu de contexto.

import "../shared/messages.js";
import "../shared/snippet-library.js";
import { SCIYamlParser } from "../shared/yaml-parser.js";

const Message = globalThis.SKTMessage;

const IS_DEV = !("update_url" in chrome.runtime.getManifest());

const SOURCE_URL = IS_DEV
  ? chrome.runtime.getURL("assets/data/snippets.yml")
  : "https://raw.githubusercontent.com/alisonschatz/sci-kanboard-tools/main/assets/data/snippets.yml";

const ALARM = "snippetsSync";
const SYNC_INTERVAL_MINUTES = 30;
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2000;
const MENU_ROOT = "skt-root";
const MENU_TEAM = "skt-team";
const MENU_MINE = "skt-mine";
const MENU_PREFIX = "skt:";
const Library = globalThis.SCILibrary;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(url) {
  let lastError;
  for (let i = 0; i < RETRY_ATTEMPTS; i++) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`O servidor respondeu com erro ${res.status}.`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (i < RETRY_ATTEMPTS - 1) await sleep(RETRY_DELAY_MS * (i + 1));
    }
  }
  throw lastError;
}

export async function syncSnippets() {
  const timestamp = new Date().toISOString();
  try {
    const snippets = SCIYamlParser.parse(await fetchWithRetry(SOURCE_URL));
    if (!Array.isArray(snippets) || snippets.length === 0) {
      throw new Error("Nenhum modelo encontrado no arquivo.");
    }
    // Só os padrões da equipe. snippetLibrary (edições e modelos da pessoa) fica intacto.
    await chrome.storage.local.set({
      teamSnippets: snippets,
      lastSync: timestamp,
      syncStatus: { success: true, timestamp, count: snippets.length, message: "" },
    });
    return { success: true, count: snippets.length };
  } catch (err) {
    const message = /Failed to fetch|NetworkError/i.test(String(err?.message))
      ? "Sem conexão com o servidor de modelos."
      : String(err?.message ?? err);
    await chrome.storage.local.set({ syncStatus: { success: false, timestamp, count: 0, message } });
    return { success: false, error: message };
  }
}

function buildContextMenus(snippets) {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({ id: MENU_ROOT, title: "SCI Kanboard Tools", contexts: ["editable"] });

    const list = (snippets || []).filter((item) => item.trigger);
    if (!list.length) {
      chrome.contextMenus.create({
        id: `${MENU_PREFIX}__empty__`,
        parentId: MENU_ROOT,
        title: "Nenhum modelo disponível",
        enabled: false,
        contexts: ["editable"],
      });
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
      return;
    }
    list.forEach((item) => place(MENU_ROOT, item));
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
