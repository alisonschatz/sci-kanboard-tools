// Gera a CHAVE_MESTRA (32 bytes em base64) que criptografa os tokens no banco.
import { webcrypto } from "node:crypto";
const bytes = webcrypto.getRandomValues(new Uint8Array(32));
console.log(Buffer.from(bytes).toString("base64"));
console.error("\nGuarde esta chave num cofre de senhas. Sem ela, os tokens salvos não podem ser lidos.");
