// Regras do monitor de apontamento. Funções puras, testáveis fora do navegador.

// Regras de horário: núcleo compartilhado com o serviço na Cloudflare.
export {
  effectiveWorkTime,
  endOfDay,
  startedWorkUntil,
  workWindow,
} from "../../shared/core/schedule.js";

/**
 * Decide os avisos e o que pausar fora do expediente.
 * cards: [{ ref, taskId, title, columnName, columnKind, entries }] (apenas colunas monitoradas)
 *   entries: requisitos seus com cronômetro (ver loadCardEntries); columnKind = "working" | "paused"
 * Só entra em toPause requisito de desenvolvimento ou teste (fase): outros status não têm ação.
 * Retorna { alerts: [{key, ref, title, message}], toPause: [{ref, taskId, title, subtaskId, subtaskTitle, fase}] }
 */
export function evaluate({ cards, workTime }) {
  const alerts = [];
  const toPause = [];
  const openEntries = (card) => card.entries.filter((e) => !e.end && e.mine);
  const nothingRunning = !cards.some((c) => openEntries(c).length > 0);
  if (workTime && nothingRunning) {
    alerts.push({
      key: "nothing-running",
      ref: "",
      title: "Nenhum card em andamento",
      message: "Expediente em andamento sem nenhum card seu contando tempo no Kanboard.",
    });
  }

  for (const card of cards) {
    if (!card.entries.length) continue;
    const openMine = openEntries(card);
    const label = `#${card.taskId} ${card.title}`.trim();

    if (!workTime) {
      for (const e of openMine) {
        if (!e.fase) continue;
        toPause.push({ ref: card.ref, taskId: card.taskId, title: label, subtaskId: e.subtaskId, subtaskTitle: e.subtaskTitle, fase: e.fase });
      }
      continue;
    }

    if (!nothingRunning && card.columnKind === "working" && openMine.length === 0) {
      alerts.push({
        key: `idle:${card.ref}`,
        ref: card.ref,
        title: "Apontamento parado",
        message: `${label} está em ${card.columnName} sem apontamento.`,
      });
    }
    if (card.columnKind === "paused" && openMine.length > 0) {
      alerts.push({
        key: `running-paused:${card.ref}`,
        ref: card.ref,
        title: "Card pausado com apontamento correndo",
        message: `${label} está em ${card.columnName} e "${openMine[0].subtaskTitle}" continua contando tempo.`,
      });
    }
  }
  return { alerts, toPause };
}
