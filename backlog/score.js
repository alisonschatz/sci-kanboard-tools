// Pontuação dos tópicos: MoSCoW pela média dos votos e custo-benefício pela razão
// entre as médias de benefício e custo.

// pt: tradução do termo; desc: quando usar.
export const MOSCOW = {
  M: { nome: "Must", pt: "Precisa ter", desc: "Essencial, entra no trimestre", peso: 3 },
  S: { nome: "Should", pt: "Deveria ter", desc: "Importante, mas pode esperar", peso: 2 },
  C: { nome: "Could", pt: "Poderia ter", desc: "Desejável, se sobrar tempo", peso: 1 },
  W: { nome: "Won't", pt: "Não terá agora", desc: "Fica para depois", peso: 0 },
};
export const moscowTexto = (k) => (MOSCOW[k] ? `${MOSCOW[k].nome} (${MOSCOW[k].pt.toLowerCase()})` : "");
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

// ── Complexidade e capacidade (TA Manutenção) ──────────────────────────────
// Estimativa em semanas (mínimo e máximo). A classe sai pelo ponto médio: a primeira
// faixa cujo máximo cobre a média. Média entre duas faixas (lacuna) fica na faixa
// maior, marcada com *. Sem semanas, vale a faixa da complexidade escolhida.

// Escala do PDF "TA Manutenção 2027", usada enquanto o serviço não devolve a configuração.
export const CONFIG_PADRAO = {
  semanasPorDev: 46,
  complexidades: [
    { sigla: 'P', min: 0, max: 2, erro: 10 }, { sigla: 'M', min: 4, max: 6, erro: 20 },
    { sigla: 'G', min: 7, max: 10, erro: 30 }, { sigla: 'GG', min: 11, max: 14, erro: 40 },
    { sigla: 'XGG', min: 15, max: 20, erro: 50 }, { sigla: 'G1', min: 21, max: 30, erro: 80 },
  ],
};

export const CORES_COMPLEXIDADE = ['#d6e8f8', '#d9f2d4', '#fdf0c4', '#f9d4cf', '#e6dcf6', '#d3e3e6', '#ecd9c6', '#e2e2e2'];

export const semanas = (v) => decimal(v);

export function classificar(semMin, semMax, cfg) {
  const escala = [...(cfg?.complexidades ?? [])].sort((a, b) => a.max - b.max);
  const media = (semMin + semMax) / 2;
  let faixa = escala.find((c) => media <= c.max);
  const acima = !faixa;
  if (!faixa) faixa = escala.at(-1);
  const lacuna = Boolean(faixa) && !acima && media < faixa.min;
  const variacao = media ? ((semMax - media) / media) * 100 : 0;
  return {
    semMin, semMax, media,
    sigla: faixa?.sigla ?? null,
    faixa,
    marcada: lacuna || acima,
    lacuna, acima, variacao,
    // Passa do teto da faixa com o erro aceito, ou varia mais que o erro aceito
    // (na primeira faixa, que começa em zero, vale só o teto).
    variacaoAlta: Boolean(faixa) && (semMax > faixa.max * (1 + faixa.erro / 100) + 1e-9 || (faixa.min > 0 && variacao > faixa.erro + 0.5)),
  };
}

/**
 * Estimativa do tópico. Com semanas: classe automática (ou ajustada pelo admin).
 * Só com complexidade: semanas = faixa da complexidade (porFaixa).
 */
export function estimativaDe(t, cfg) {
  const e = t.estimativa;
  if (!e) return null;
  if (e.semMin != null && e.semMax != null) {
    const c = classificar(e.semMin, e.semMax, cfg);
    const manual = e.complexidade;
    return { ...c, final: manual || c.sigla, manual: Boolean(manual && manual !== c.sigla), porFaixa: false };
  }
  const f = faixaDe(e.complexidade, cfg);
  if (!f) return null;
  return {
    semMin: f.min, semMax: f.max, media: (f.min + f.max) / 2,
    sigla: f.sigla, final: f.sigla, faixa: f,
    marcada: false, lacuna: false, acima: false, variacao: 0, variacaoAlta: false, manual: false, porFaixa: true,
  };
}

export const faixaDe = (sigla, cfg) => (cfg?.complexidades ?? []).find((c) => c.sigla === sigla) ?? null;
export const corDe = (sigla, cfg) => {
  const i = [...(cfg?.complexidades ?? [])].sort((a, b) => a.max - b.max).findIndex((c) => c.sigla === sigla);
  return i >= 0 ? CORES_COMPLEXIDADE[i % CORES_COMPLEXIDADE.length] : '#eef1f6';
};

export const faixaTexto = (f) => (f ? (f.min > 0 ? `${decimal0(f.min)} a ${decimal0(f.max)}` : `Até ${decimal0(f.max)}`) : '');
const decimal0 = (v) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
export const pct = (v) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Capacidade de um time: semanas no ano e no trimestre. */
export function capacidade(time, cfg) {
  const anual = (time?.devs || 0) * (cfg?.semanasPorDev || 46);
  return { anual, trimestre: anual / 4 };
}

/** Período: "2027" (ano) ou "2027-T1" (trimestre). */
export const noPeriodo = (trimestre, periodo) => Boolean(trimestre) && (periodo.includes('-T') ? trimestre === periodo : trimestre.startsWith(`${periodo}-`));
