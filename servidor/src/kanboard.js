// Transporte da API JSON-RPC do Kanboard dentro do Worker.

import { useTransport } from "../../shared/core/kanboard.js";

const CHUNK = 40;
const TIMEOUT_MS = 20000;

export function setupKanboard(env, onReady) {
  const base = String(env.KANBOARD_URL || "").replace(/\/+$/, "");
  const transport = {
    async rpc(creds, calls, stats) {
      const out = [];
      for (let i = 0; i < calls.length; i += CHUNK) {
        const slice = calls.slice(i, i + CHUNK);
        const body = slice.map((c, k) => ({ jsonrpc: "2.0", id: k + 1, method: c.method, params: c.params ?? {} }));
        let res;
        try {
          res = await fetch(`${base}/jsonrpc.php`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Basic ${btoa(`${creds.user}:${creds.token}`)}`,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
        } catch (e) {
          if (e?.name === "TimeoutError" || e?.name === "AbortError") throw new Error("O Kanboard demorou demais para responder.");
          throw e;
        }
        if (res.status === 401) throw new Error("token-invalido");
        if (!res.ok) throw new Error(`O Kanboard respondeu com erro ${res.status}.`);
        if (stats) stats.fetched = (stats.fetched ?? 0) + 1;
        const json = await res.json();
        const byId = new Map((Array.isArray(json) ? json : [json]).map((r) => [r.id, r]));
        for (let k = 0; k < slice.length; k++) {
          const r = byId.get(k + 1);
          out.push(r?.error ? { error: r.error.message ?? "Erro desconhecido" } : { result: r?.result });
        }
      }
      return out;
    },
  };
  useTransport(transport);
  onReady?.(transport);
}
