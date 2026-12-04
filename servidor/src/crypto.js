// Criptografia dos tokens (AES-GCM) e hash das chaves das extensões.

const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let cachedKey = null;
let cachedRaw = null;

async function masterKey(env) {
  const raw = String(env.CHAVE_MESTRA ?? "").trim();
  // Erro de configuração: a pessoa vê "serviço indisponível"; o motivo fica no log (npm run logs).
  const config = (motivo) => Object.assign(new Error(motivo), { status: 503 });
  if (!raw) throw config("CHAVE_MESTRA ausente.");
  if (cachedKey && cachedRaw === raw) return cachedKey;
  let bytes;
  try {
    bytes = unb64(raw);
  } catch {
    throw config("CHAVE_MESTRA não está em base64.");
  }
  if (bytes.length !== 32) throw config("CHAVE_MESTRA com tamanho errado (precisa de 32 bytes).");
  cachedKey = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  cachedRaw = raw;
  return cachedKey;
}

/** "v1:<iv>:<dados>" */
export async function encrypt(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await masterKey(env), enc.encode(text));
  return `v1:${b64(iv)}:${b64(data)}`;
}

export async function decrypt(env, payload) {
  const [version, iv, data] = String(payload).split(":");
  if (version !== "v1") throw new Error("Formato de token desconhecido.");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await masterKey(env), unb64(data));
  return dec.decode(plain);
}

/** Chave aleatória entregue à extensão (só aparece uma vez). */
export function newDeviceKey() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
