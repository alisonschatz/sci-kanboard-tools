// Configurações da Intranet: keep-alive de sessão e credenciais para login
// automático quando a sessão expira (a senha fica salva sem criptografia).

export const INTRANET_KEY = "intranet";
export const INTRANET_HOME = "https://www.s1991.com.br/";

export async function getIntranetSettings() {
  const { [INTRANET_KEY]: cfg } = await chrome.storage.local.get(INTRANET_KEY);
  return { keepAlive: true, user: "", pass: "", ...(cfg || {}) };
}
