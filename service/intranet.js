// Configurações da Intranet: keep-alive de sessão e credenciais para login
// automático quando a sessão expira (a senha fica salva criptografada).

import "../shared/crypto.js";

export const INTRANET_KEY = "intranet";
export const INTRANET_HOME = "https://www.s1991.com.br/";

export async function getIntranetSettings() {
  const { [INTRANET_KEY]: cfg } = await chrome.storage.local.get(INTRANET_KEY);
  const settings = { keepAlive: true, user: "", pass: "", ...(cfg || {}) };
  if (!settings.pass) return settings;
  if (SKTCrypto.isEncrypted(settings.pass)) {
    settings.pass = await SKTCrypto.decryptText(settings.pass);
    return settings;
  }
  // Legado em texto puro: migra para criptografado na primeira leitura.
  const pass = settings.pass;
  SKTCrypto.encryptText(pass).then(async (enc) => {
    const cur = (await chrome.storage.local.get(INTRANET_KEY))[INTRANET_KEY];
    if (cur?.pass === pass) await chrome.storage.local.set({ [INTRANET_KEY]: { ...cur, pass: enc } });
  }).catch(() => {});
  return settings;
}
