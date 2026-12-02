/**
 * Diferenças entre navegadores num só lugar.
 *
 * O código da extensão usa a API `chrome.*`, que o Chrome e o Firefox (MV3)
 * aceitam com Promises. O que muda de um para o outro fica aqui, por detecção
 * de recurso, e nunca espalhado em `if (firefox)` pelo projeto.
 *
 * Sem `export`: é carregado como script clássico (content scripts e páginas) e
 * importado por efeito colateral no service worker, como `messages.js`.
 */
(function () {
  const api = globalThis.chrome;
  const baseUrl = api?.runtime?.getURL ? api.runtime.getURL("") : "";
  const isFirefox = baseUrl.startsWith("moz-extension:");

  const features = {
    // Documento offscreen: só no Chrome. No Firefox o fundo já é uma página com DOM.
    offscreen: !!api?.offscreen?.createDocument,
    // Botões, requireInteraction e contextMessage nas notificações: só no Chrome.
    // O Firefox recusa a notificação inteira se receber essas propriedades.
    richNotifications: !isFirefox,
  };

  /** Remove das opções da notificação o que o navegador atual não aceita. */
  function notificationOptions(options) {
    const opts = { ...options };
    if (!features.richNotifications) {
      delete opts.buttons;
      delete opts.requireInteraction;
      delete opts.contextMessage;
      delete opts.priority;
    }
    if (!opts.buttons) delete opts.buttons;
    return opts;
  }

  /** Origens que a extensão precisa para funcionar, lidas do próprio manifest. */
  function requiredOrigins() {
    const manifest = api?.runtime?.getManifest ? api.runtime.getManifest() : {};
    return manifest.host_permissions || [];
  }

  /**
   * No Firefox a pessoa pode negar ou revogar o acesso aos sites. Devolve as
   * origens que estão faltando (lista vazia = tudo certo).
   */
  async function missingOrigins() {
    if (!api?.permissions?.contains) return [];
    const origins = requiredOrigins();
    const missing = [];
    for (const origin of origins) {
      try {
        if (!(await api.permissions.contains({ origins: [origin] }))) missing.push(origin);
      } catch (e) { /* origem não reconhecida pelo navegador: ignora */ }
    }
    return missing;
  }

  /** Pede as origens que faltam. Precisa ser chamado a partir de um clique. */
  function requestOrigins(origins) {
    return api.permissions.request({ origins: origins && origins.length ? origins : requiredOrigins() });
  }

  globalThis.SKTPlatform = {
    name: isFirefox ? "firefox" : "chrome",
    isFirefox,
    features,
    notificationOptions,
    requiredOrigins,
    missingOrigins,
    requestOrigins,
  };
})();
