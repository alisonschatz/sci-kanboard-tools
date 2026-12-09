// Pausa os cronômetros de uma pessoa pela API do Kanboard.
// Usa o mesmo núcleo da extensão (shared/core/kanboard.js).

import {
  PAUSE_COMMENT,
  loadCardEntries,
  podePausar,
  readBoard,
  selectedSprints,
  trocarStatusPelaApi,
} from "../../shared/core/kanboard.js";

/**
 * Para todos os cronômetros abertos da pessoa nas sprints acompanhadas.
 * Retorna { itens: [{ ref, taskId, title, column, subtaskId, subtaskTitle, ok }], falhas }.
 * Lança erro só quando nada pôde ser lido (rede, token).
 */
export async function pauseUser({ creds, me, cfg, rpc }) {
  const sprintIds = selectedSprints(cfg.sprintIds);
  if (!sprintIds.length) return { itens: [], falhas: 0 };
  const stats = { fetched: 0 };

  // 1) Quadros das sprints, numa chamada.
  const boards = await rpc(creds, sprintIds.map((id) => ({ method: "getBoard", params: { project_id: Number(id) } })), stats);
  const cards = [];
  boards.forEach((res, i) => {
    if (res.error || !Array.isArray(res.result)) return;
    for (const card of readBoard(res.result, cfg).cards) cards.push({ ...card, projectId: sprintIds[i] });
  });
  if (!cards.length && boards.every((b) => b.error)) throw new Error(boards[0]?.error || "Nenhum quadro lido.");
  const watched = cards.filter((c) => c.columnKind || /teste/i.test(c.columnName ?? ""));

  // 2) Requisitos com o cronômetro desta pessoa. Só desenvolvimento e teste são pausados.
  const entries = await loadCardEntries({ creds, cards: watched, me, stats });
  const targets = [];
  for (const card of watched) {
    for (const e of entries.get(card.taskId) ?? []) {
      if (e.end || !e.mine || !podePausar(e.status)) continue;
      targets.push({
        ref: `${card.projectId}/${card.taskId}`,
        taskId: card.taskId,
        title: card.title,
        column: card.columnName,
        subtaskId: e.subtaskId,
        subtaskTitle: e.subtaskTitle,
        fase: e.fase,
      });
    }
  }
  if (!targets.length) return { itens: [], falhas: 0, chamadas: stats.fetched };

  // 3) Pausa cada requisito pela API (fecha o cronômetro e passa para parado) e comenta "pausa" nos cards.
  const okIds = new Set();
  for (const t of targets) {
    const r = await trocarStatusPelaApi(creds, me.id, t.subtaskId, "pausar").catch(() => ({ ok: false }));
    if (r.ok) okIds.add(String(t.subtaskId));
  }
  const pausedTasks = [...new Set(targets.filter((t) => okIds.has(String(t.subtaskId))).map((t) => t.taskId))];
  if (pausedTasks.length) {
    await rpc(creds, pausedTasks.map((taskId) => ({
      method: "createComment",
      params: { task_id: Number(taskId), user_id: Number(me.id), content: PAUSE_COMMENT },
    })), stats).catch(() => {});
  }
  const itens = targets.map((t) => ({ ...t, ok: okIds.has(String(t.subtaskId)) }));
  return { itens, falhas: itens.filter((i) => !i.ok).length, chamadas: stats.fetched };
}
