// Modelos da pessoa no menu de contexto e mensagens dos atalhos.
//
// Não há mais padrões da equipe: cada pessoa cria os seus modelos (snippetLibrary)
// e a assinatura do perfil tem atalho fixo.

import "../shared/messages.js";
import "../shared/snippet-library.js";

const Message = globalThis.SKTMessage;

const MENU_ROOT = "skt-root";
const MENU_PREFIX = "skt:";
const MENU_CRIAR = `${MENU_PREFIX}__criar__`;
const Library = globalThis.SCILibrary;

// Restos das versões com padrões da equipe (até a 6.2).
const CHAVES_ANTIGAS = ["teamSnippets", "teamSnippetsVersion", "syncStatus", "lastSync"];
const ALARME_ANTIGO = "snippetsSync";

/** Apaga a cópia dos padrões e guarda a biblioteca no formato novo (edições viram modelos da pessoa). */
export async function limparPadroesAntigos() {
  chrome.alarms.clear(ALARME_ANTIGO, () => void chrome.runtime.lastError);
  const { snippetLibrary } = await chrome.storage.local.get("snippetLibrary");
  if (snippetLibrary && (snippetLibrary.overrides || snippetLibrary.hidden)) {
    await chrome.storage.local.set({ snippetLibrary: Library.normalize(snippetLibrary) });
  }
  await chrome.storage.local.remove(CHAVES_ANTIGAS);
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
      chrome.contextMenus.create({ id: MENU_CRIAR, parentId: MENU_ROOT, title: "Criar modelo…", contexts: ["editable"] });
      assinatura();
      return;
    }

    list.forEach((item) => {
      chrome.contextMenus.create({
        id: MENU_PREFIX + item.trigger,
        parentId: MENU_ROOT,
        title: item.name ? `${item.name}   ${item.trigger}` : item.trigger,
        contexts: ["editable"],
      }, () => void chrome.runtime.lastError);
    });
    assinatura();
  });
}

async function activeSnippets() {
  const { snippetLibrary } = await chrome.storage.local.get("snippetLibrary");
  return Library.resolve(snippetLibrary);
}

export async function refreshContextMenus() {
  buildContextMenus(await activeSnippets());
}

export function registerSnippets() {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.snippetLibrary) refreshContextMenus();
  });

  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (typeof info.menuItemId !== "string" || !info.menuItemId.startsWith(MENU_PREFIX)) return;
    if (!tab || tab.id === undefined) return;
    if (info.menuItemId === MENU_CRIAR) {
      chrome.tabs.create({ url: chrome.runtime.getURL("options/options.html#modelos") });
      return;
    }
    const trigger = info.menuItemId.slice(MENU_PREFIX.length);
    if (!trigger) return;
    chrome.tabs.sendMessage(
      tab.id,
      { action: Message.snippetsInsert, trigger },
      { frameId: info.frameId },
      () => void chrome.runtime.lastError,
    );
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
