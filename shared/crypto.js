/* Criptografia local dos segredos salvos (senha da Intranet, token do Kanboard).
 * AES-GCM 256 com chave aleatória gerada por instalação e guardada no storage.
 * Sem a chave, o valor salvo não é legível; valores antigos em texto puro
 * continuam funcionando e são migrados na primeira leitura. */

const SKTCrypto = (() => {
  const KEY_STORAGE = "encKey";
  const PREFIX = "enc1:";

  const bytesToB64 = (bytes) => btoa(String.fromCharCode(...bytes));
  const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  const importKey = (b64) =>
    crypto.subtle.importKey("raw", b64ToBytes(b64), "AES-GCM", false, ["encrypt", "decrypt"]);

  // Uma promessa por contexto evita gerar duas chaves em chamadas simultâneas.
  let keyPromise = null;
  function getKey() {
    return (keyPromise ??= (async () => {
      const stored = (await chrome.storage.local.get(KEY_STORAGE))[KEY_STORAGE];
      if (stored) return importKey(stored);
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
      const raw = bytesToB64(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
      await chrome.storage.local.set({ [KEY_STORAGE]: raw });
      // Se outro contexto gravou primeiro, converge para a chave vencedora.
      const again = (await chrome.storage.local.get(KEY_STORAGE))[KEY_STORAGE];
      return importKey(again || raw);
    })());
  }

  const isEncrypted = (value) => typeof value === "string" && value.startsWith(PREFIX);

  async function encryptText(plain) {
    if (!plain) return "";
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, await getKey(), new TextEncoder().encode(plain));
    return PREFIX + bytesToB64(iv) + "." + bytesToB64(new Uint8Array(cipher));
  }

  async function decryptText(payload) {
    if (!payload) return "";
    if (!isEncrypted(payload)) return String(payload); // legado em texto puro
    try {
      const [ivB64, cipherB64] = String(payload).slice(PREFIX.length).split(".");
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: b64ToBytes(ivB64) }, await getKey(), b64ToBytes(cipherB64));
      return new TextDecoder().decode(plain);
    } catch (e) {
      return ""; // chave perdida ou valor corrompido: pede para salvar de novo
    }
  }

  globalThis.SKTCrypto = { encryptText, decryptText, isEncrypted };
  return globalThis.SKTCrypto;
})();
