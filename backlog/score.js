// Pontuação dos tópicos: MoSCoW pela média dos votos e custo-benefício pela razão
// entre as médias de benefício e custo.

export const MOSCOW = {
  M: { nome: "Must", desc: "Precisa entrar", peso: 3 },
  S: { nome: "Should", desc: "Deveria entrar", peso: 2 },
  C: { nome: "Could", desc: "Seria bom", peso: 1 },
  W: { nome: "Won't", desc: "Não agora", peso: 0 },
};
export const ORDEM_MOSCOW = ["M", "S", "C", "W"];

const media = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);

/** Resumo dos votos de um tópico. */
export function pontuar(votos = []) {
  const n = votos.length;
  const contagem = { M: 0, S: 0, C: 0, W: 0 };
  for (const v of votos) if (v.moscow in contagem) contagem[v.moscow] += 1;
  if (!n) return { votos: 0, contagem, moscow: null, pesoMedio: 0, beneficio: 0, custo: 0, razao: 0, prioridade: 0 };

  const pesoMedio = media(votos.map((v) => MOSCOW[v.moscow]?.peso ?? 0));
  // Classe pela média: 2,5+ Must, 1,5+ Should, 0,5+ Could, abaixo Won't.
  const moscow = pesoMedio >= 2.5 ? "M" : pesoMedio >= 1.5 ? "S" : pesoMedio >= 0.5 ? "C" : "W";
  const beneficio = media(votos.map((v) => v.beneficio));
  const custo = media(votos.map((v) => v.custo));
  const razao = custo ? beneficio / custo : 0;
  // Ordena primeiro pelo MoSCoW e, dentro dele, pelo custo-benefício.
  const prioridade = pesoMedio * 10 + razao;
  return { votos: n, contagem, moscow, pesoMedio, beneficio, custo, razao, prioridade };
}

export const decimal = (v) => v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Trimestres a partir de 2027 até o fim do ano seguinte ao atual. */
export function trimestres(agora = new Date()) {
  const fim = Math.max(2027, agora.getFullYear() + 1);
  const out = [];
  for (let ano = 2027; ano <= fim; ano += 1) for (let t = 1; t <= 4; t += 1) out.push(`${ano}-T${t}`);
  return out;
}

export const nomeTrimestre = (t) => (t ? t.replace(/^(\d{4})-T(\d)$/, "$2º tri $1") : "");

/** Trimestre atual, ou o primeiro de 2027 se ainda não chegou. */
export function trimestreAtual(agora = new Date()) {
  if (agora.getFullYear() < 2027) return "2027-T1";
  return `${agora.getFullYear()}-T${Math.floor(agora.getMonth() / 3) + 1}`;
}
