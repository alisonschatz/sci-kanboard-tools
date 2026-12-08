// Depois de criar a Solicitação SCI pelo painel de erros: acha o card no Kanboard
// para devolver o link certo (/sprint/<projeto>/solicitacao/<nº>).

import { getCreds, rpcOne } from "./monitor/api.js";
import { KANBOARD_URL } from "./monitor/config.js";

const normal = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const cardUrl = (projeto, tarefa) => `${KANBOARD_URL}/sprint/${projeto}/solicitacao/${tarefa}`;

/**
 * O card da solicitação tem o mesmo número; confere pelo título (a sincronização leva
 * alguns segundos). Sem achar (conta não conectada, card ainda não sincronizado), monta
 * o link pelo backlog e avisa que não foi conferido.
 */
export async function linkDoCard({ solicitacaoId, titulo, sistemaId }) {
  const id = Number(solicitacaoId);
  const montado = { link: cardUrl(sistemaId, id), conferido: false };
  if (!id) return montado;
  const creds = await getCreds().catch(() => null);
  if (!creds) return montado;
  for (let i = 0; i < 5; i++) {
    try {
      const t = await rpcOne(creds, "getTask", { task_id: id });
      if (t && normal(t.title) === normal(titulo)) return { link: cardUrl(Number(t.project_id), id), conferido: true };
    } catch (e) { /* tenta de novo */ }
    await espera(3000);
  }
  return montado;
}
