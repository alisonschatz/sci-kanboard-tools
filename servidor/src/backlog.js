// Backlog de manutenção técnica.
//
//   GET    /v1/backlog                          tudo que a página precisa
//   POST   /v1/backlog/topicos                  { titulo, contexto, categoriaId, timeId }
//   PUT    /v1/backlog/topicos/:id              autor (em votação) ou admin; status, trimestre e card só admin
//   DELETE /v1/backlog/topicos/:id              admin
//   PUT    /v1/backlog/topicos/:id/voto         { moscow, custo, beneficio }  membro do time do tópico
//   DELETE /v1/backlog/topicos/:id/voto
//   PUT    /v1/backlog/config                   admin: { admins, times, categorias, capacidade }
//
// Estimativa (admin): PUT do tópico com { estimativa: { semMin, semMax, complexidade } }.
// Com semanas, a complexidade é automática (ou ajustada); só com complexidade, a
// capacidade usa a faixa dela.
//
// Pessoas são identificadas pelo id do usuário no Kanboard.

const STATUS = ["votacao", "andamento", "implementado", "descartado"];
const MOSCOW = ["M", "S", "C", "W"];
const CORES = ["roxo", "azul", "laranja", "anil", "vermelho", "verde", "cinza", "rosa", "amarelo"];
const PRIMEIRO_ANO = 2027;
const ESCALA_PADRAO = [
  { sigla: "P", min: 0, max: 2, erro: 10 },
  { sigla: "M", min: 4, max: 6, erro: 20 },
  { sigla: "G", min: 7, max: 10, erro: 30 },
  { sigla: "GG", min: 11, max: 14, erro: 40 },
  { sigla: "XGG", min: 15, max: 20, erro: 50 },
  { sigla: "G1", min: 21, max: 30, erro: 80 },
];
const num = (v, min, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

async function lerConfig(db) {
  const { results = [] } = await db.prepare("SELECT chave, valor FROM backlog_config").all();
  return configDe(results);
}

function configDe(results) {
  const m = Object.fromEntries(results.map((r) => [r.chave, r.valor]));
  let escala = ESCALA_PADRAO;
  try { escala = JSON.parse(m.complexidades) || ESCALA_PADRAO; } catch { /* padrão */ }
  return {
    complexidades: escala,
    semanasPorDev: Number(m.semanas_por_dev) || 46,
    diasPorSemana: Number(m.dias_por_semana) || 5,
  };
}

/** Escala válida, ordenada pelo máximo, ou null. */
function limparEscala(lista) {
  if (!Array.isArray(lista) || !lista.length || lista.length > 12) return null;
  const vistas = new Set();
  const out = [];
  for (const c of lista) {
    const sigla = texto(c?.sigla, 4).toUpperCase();
    const min = num(c?.min, 0, 520);
    const max = num(c?.max, 0, 520);
    const erro = num(c?.erro, 0, 100);
    if (!sigla || vistas.has(sigla) || min === null || max === null || erro === null || max < min) return null;
    vistas.add(sigla);
    out.push({ sigla, min, max, erro });
  }
  return out.sort((a, b) => a.max - b.max);
}

const texto = (v, max) => String(v ?? "").trim().slice(0, max);
const inteiro = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const nota = (v) => (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 5 ? Number(v) : null);
const cor = (v, padrao) => (CORES.includes(v) ? v : padrao);
const trimestreValido = (v) => {
  const m = /^(\d{4})-T([1-4])$/.exec(String(v ?? ""));
  return m && Number(m[1]) >= PRIMEIRO_ANO ? v : null;
};

/**
 * Tudo o que a página do backlog mostra, numa única ida ao banco (batch).
 * Também é devolvido depois de cada alteração, para a página não precisar
 * fazer uma segunda requisição.
 */
async function estado(db, user) {
  const [cfgRows, admins, times, membros, categorias, topicos, votos, pessoas] = await db.batch([
    db.prepare("SELECT chave, valor FROM backlog_config"),
    db.prepare("SELECT usuario_id AS id, nome FROM backlog_admins ORDER BY nome"),
    db.prepare("SELECT id, nome, cor, ativo, devs, orcamento FROM backlog_times ORDER BY nome"),
    db.prepare("SELECT time_id, usuario_id AS id, nome FROM backlog_membros ORDER BY nome"),
    db.prepare("SELECT id, nome, cor, ativo FROM backlog_categorias ORDER BY ordem, nome"),
    db.prepare("SELECT * FROM backlog_topicos ORDER BY criado_em DESC"),
    db.prepare("SELECT topico_id, usuario_id AS id, nome, moscow, custo, beneficio FROM backlog_votos ORDER BY votado_em"),
    db.prepare("SELECT id, nome, usuario FROM usuarios ORDER BY nome"),
  ]);
  const isAdmin = admins.results.some((a) => a.id === user.id);
  const meusTimes = [...new Set(membros.results.filter((m) => m.id === user.id).map((m) => m.time_id))];
  const votosPor = new Map();
  for (const v of votos.results) {
    if (!votosPor.has(v.topico_id)) votosPor.set(v.topico_id, []);
    votosPor.get(v.topico_id).push({ id: v.id, nome: v.nome, moscow: v.moscow, custo: v.custo, beneficio: v.beneficio });
  }
  return {
    eu: { id: user.id, nome: user.nome, admin: isAdmin, times: meusTimes },
    admins: admins.results,
    config: configDe(cfgRows.results),
    times: times.results.map((t) => ({
      id: t.id, nome: t.nome, cor: t.cor, ativo: t.ativo === 1, devs: t.devs ?? 0, orcamento: t.orcamento || null,
      membros: membros.results.filter((m) => m.time_id === t.id).map(({ id, nome }) => ({ id, nome })),
    })),
    categorias: categorias.results.map((c) => ({ id: c.id, nome: c.nome, cor: c.cor, ativo: c.ativo === 1 })),
    pessoas: isAdmin ? pessoas.results : [],
    topicos: topicos.results.map((t) => ({
      id: t.id,
      timeId: t.time_id,
      categoriaId: t.categoria_id,
      titulo: t.titulo,
      contexto: t.contexto,
      status: t.status,
      trimestre: t.trimestre,
      autor: { id: t.autor_id, nome: t.autor_nome },
      editadoPor: t.editado_por,
      card: t.card_tarefa ? { projeto: t.card_projeto, tarefa: t.card_tarefa } : null,
      estimativa: t.sem_min || t.complexidade
        ? { semMin: t.sem_min ?? null, semMax: t.sem_max ?? null, complexidade: t.complexidade || null }
        : null,
      criadoEm: t.criado_em,
      atualizadoEm: t.atualizado_em,
      votos: votosPor.get(t.id) ?? [],
    })),
  };
}

export async function backlogRoute({ request, env, user, path, now, json, fail, readBody }) {
  if (!path.startsWith("/v1/backlog")) return null;
  const db = env.DB;
  const erro = (status, msg) => fail(request, status, msg);

  // Permissões (e o tópico, quando a rota é de um tópico) numa só ida ao banco.
  const mTopico = /^\/v1\/backlog\/topicos\/(\d+)(\/voto)?$/.exec(path);
  const [rAdmin, rTimes, rTopico] = await db.batch([
    db.prepare("SELECT 1 AS ok FROM backlog_admins WHERE usuario_id = ?").bind(user.id),
    db.prepare("SELECT time_id FROM backlog_membros WHERE usuario_id = ?").bind(user.id),
    ...(mTopico ? [db.prepare("SELECT * FROM backlog_topicos WHERE id = ?").bind(Number(mTopico[1]))] : []),
  ]);
  const isAdmin = rAdmin.results.length > 0;
  const timesDoUsuario = new Set(rTimes.results.map((r) => r.time_id));
  /** Resposta de alteração já com o estado novo da página. */
  const feito = async (extra = {}) => json(request, 200, { ok: true, ...extra, estado: await estado(db, user) });

  // ── Leitura ──
  if (path === "/v1/backlog" && request.method === "GET") {
    return json(request, 200, { ok: true, ...(await estado(db, user)) });
  }

  // ── Tópicos ──
  if (path === "/v1/backlog/topicos" && request.method === "POST") {
    const body = await readBody(request);
    const titulo = texto(body.titulo, 160);
    if (!titulo) return erro(400, "Tópico sem título.");
    const timeId = inteiro(body.timeId);
    if (!timeId) return erro(400, "Tópico sem time.");
    if (!isAdmin && !timesDoUsuario.has(timeId)) return erro(403, "Você não faz parte desse time.");
    const r = await db.prepare(
      `INSERT INTO backlog_topicos (time_id, categoria_id, titulo, contexto, autor_id, autor_nome, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(timeId, inteiro(body.categoriaId), titulo, texto(body.contexto, 4000), user.id, user.nome, now, now).run();
    return feito({ id: r.meta.last_row_id });
  }

  if (mTopico) {
    const id = Number(mTopico[1]);
    const topico = rTopico?.results[0];
    if (!topico) return erro(404, "Tópico não encontrado.");

    if (mTopico[2]) {
      if (!timesDoUsuario.has(topico.time_id)) return erro(403, "Só quem é do time do tópico vota nele.");
      if (topico.status !== "votacao") return erro(409, "A votação desse tópico terminou.");
      if (request.method === "DELETE") {
        await db.prepare("DELETE FROM backlog_votos WHERE topico_id = ? AND usuario_id = ?").bind(id, user.id).run();
        return feito();
      }
      if (request.method === "PUT") {
        const body = await readBody(request);
        const moscow = MOSCOW.includes(body.moscow) ? body.moscow : null;
        const custo = nota(body.custo);
        const beneficio = nota(body.beneficio);
        if (!moscow || !custo || !beneficio) return erro(400, "Voto incompleto.");
        await db.prepare(
          `INSERT INTO backlog_votos (topico_id, usuario_id, nome, moscow, custo, beneficio, votado_em)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(topico_id, usuario_id) DO UPDATE SET nome = ?3, moscow = ?4, custo = ?5, beneficio = ?6, votado_em = ?7`,
        ).bind(id, user.id, user.nome, moscow, custo, beneficio, now).run();
        return feito();
      }
      return null;
    }

    if (request.method === "DELETE") {
      if (!isAdmin) return erro(403, "Só admin exclui tópicos.");
      await db.prepare("DELETE FROM backlog_topicos WHERE id = ?").bind(id).run();
      return feito();
    }

    if (request.method === "PUT") {
      const body = await readBody(request);
      const autor = topico.autor_id === user.id && topico.status === "votacao";
      if (!isAdmin && !autor) return erro(403, "Só o autor ou um admin edita esse tópico.");
      const novo = { ...topico };
      if ("titulo" in body) {
        novo.titulo = texto(body.titulo, 160);
        if (!novo.titulo) return erro(400, "Tópico sem título.");
      }
      if ("contexto" in body) novo.contexto = texto(body.contexto, 4000);
      if ("categoriaId" in body) novo.categoria_id = inteiro(body.categoriaId);
      if ("timeId" in body) {
        const t = inteiro(body.timeId);
        if (!t || (!isAdmin && !timesDoUsuario.has(t))) return erro(403, "Você não faz parte desse time.");
        novo.time_id = t;
      }
      const decisao = ["status", "trimestre", "card", "estimativa"].some((k) => k in body);
      if (decisao && !isAdmin) return erro(403, "Só admin decide status, trimestre e card.");
      if ("status" in body) {
        if (!STATUS.includes(body.status)) return erro(400, "Status desconhecido.");
        novo.status = body.status;
      }
      if ("trimestre" in body) {
        novo.trimestre = body.trimestre ? trimestreValido(body.trimestre) : null;
        if (body.trimestre && !novo.trimestre) return erro(400, `Trimestre inválido (a partir de ${PRIMEIRO_ANO}).`);
      }
      if ("card" in body) {
        novo.card_projeto = inteiro(body.card?.projeto);
        novo.card_tarefa = inteiro(body.card?.tarefa);
      }
      if ("estimativa" in body) {
        if (body.estimativa === null) {
          novo.sem_min = novo.sem_max = novo.complexidade = null;
        } else {
          const e = body.estimativa ?? {};
          const temSemanas = e.semMin != null || e.semMax != null;
          const semMin = temSemanas ? num(e.semMin, 0.1, 520) : null;
          const semMax = temSemanas ? num(e.semMax, 0.1, 520) : null;
          if (temSemanas && (!semMin || !semMax || semMax < semMin)) return erro(400, "Estimativa inválida: o máximo de semanas precisa ser maior ou igual ao mínimo.");
          const sigla = e.complexidade ? texto(e.complexidade, 4).toUpperCase() : null;
          if (!temSemanas && !sigla) return erro(400, "Estimativa sem semanas e sem complexidade.");
          if (sigla && !(await lerConfig(db)).complexidades.some((c) => c.sigla === sigla)) return erro(400, "Complexidade fora da escala.");
          novo.sem_min = semMin;
          novo.sem_max = semMax;
          novo.complexidade = sigla;
        }
      }
      const editou = ["titulo", "contexto", "categoriaId", "timeId"].some((k) => k in body);
      await db.prepare(
        `UPDATE backlog_topicos SET titulo = ?, contexto = ?, categoria_id = ?, time_id = ?, status = ?, trimestre = ?,
           card_projeto = ?, card_tarefa = ?, sem_min = ?, sem_max = ?, complexidade = ?, editado_por = ?, atualizado_em = ? WHERE id = ?`,
      ).bind(novo.titulo, novo.contexto, novo.categoria_id, novo.time_id, novo.status, novo.trimestre,
        novo.card_projeto, novo.card_tarefa, novo.sem_min ?? null, novo.sem_max ?? null, novo.complexidade ?? null,
        editou && topico.autor_id !== user.id ? user.nome : topico.editado_por, now, id).run();
      return feito();
    }
    return null;
  }

  // ── Configuração (admin) ──
  if (path === "/v1/backlog/config" && request.method === "PUT") {
    if (!isAdmin) return erro(403, "Só admin altera as configurações do backlog.");
    const body = await readBody(request);
    const ops = [];
    let siglas = (await lerConfig(db)).complexidades.map((c) => c.sigla);

    if (body.capacidade) {
      const c = body.capacidade;
      if ("complexidades" in c) {
        const escala = limparEscala(c.complexidades);
        if (!escala) return erro(400, "Escala de complexidade inválida: cada faixa precisa de sigla única e máximo maior ou igual ao mínimo.");
        siglas = escala.map((x) => x.sigla);
        ops.push(db.prepare("INSERT OR REPLACE INTO backlog_config (chave, valor) VALUES ('complexidades', ?)").bind(JSON.stringify(escala)));
      }
      if ("semanasPorDev" in c) {
        const v = num(c.semanasPorDev, 1, 52);
        if (!v) return erro(400, "Semanas por dev precisa estar entre 1 e 52.");
        ops.push(db.prepare("INSERT OR REPLACE INTO backlog_config (chave, valor) VALUES ('semanas_por_dev', ?)").bind(String(v)));
      }
      if ("diasPorSemana" in c) {
        const v = num(c.diasPorSemana, 1, 7);
        if (!v) return erro(400, "Dias por semana precisa estar entre 1 e 7.");
        ops.push(db.prepare("INSERT OR REPLACE INTO backlog_config (chave, valor) VALUES ('dias_por_semana', ?)").bind(String(v)));
      }
    }
    const orcamento = (v) => (v && siglas.includes(String(v).toUpperCase()) ? String(v).toUpperCase() : null);
    const devs = (v) => Math.round(num(v, 0, 200) ?? 0);

    if (Array.isArray(body.admins)) {
      const admins = body.admins.map((a) => ({ id: inteiro(a?.id), nome: texto(a?.nome, 120) })).filter((a) => a.id && a.nome);
      if (!admins.length) return erro(400, "O backlog precisa de pelo menos um admin.");
      ops.push(db.prepare("DELETE FROM backlog_admins"));
      for (const a of admins) ops.push(db.prepare("INSERT INTO backlog_admins (usuario_id, nome) VALUES (?, ?)").bind(a.id, a.nome));
    }

    const novosTimes = [];
    if (Array.isArray(body.times)) {
      for (const t of body.times) {
        const nome = texto(t?.nome, 60);
        if (!nome) continue;
        const membros = (Array.isArray(t.membros) ? t.membros : [])
          .map((m) => ({ id: inteiro(m?.id), nome: texto(m?.nome, 120) })).filter((m) => m.id && m.nome);
        const id = inteiro(t.id);
        if (id) {
          ops.push(db.prepare("UPDATE backlog_times SET nome = ?, cor = ?, ativo = ?, devs = ?, orcamento = ? WHERE id = ?")
            .bind(nome, cor(t.cor, "roxo"), t.ativo === false ? 0 : 1, devs(t.devs), orcamento(t.orcamento), id));
          ops.push(db.prepare("DELETE FROM backlog_membros WHERE time_id = ?").bind(id));
          for (const m of membros) {
            ops.push(db.prepare("INSERT INTO backlog_membros (time_id, usuario_id, nome) VALUES (?, ?, ?)").bind(id, m.id, m.nome));
          }
        } else {
          novosTimes.push({ nome, cor: cor(t.cor, "roxo"), ativo: t.ativo === false ? 0 : 1, membros, devs: devs(t.devs), orcamento: orcamento(t.orcamento) });
        }
      }
    }

    if (Array.isArray(body.categorias)) {
      body.categorias.forEach((c, i) => {
        const nome = texto(c?.nome, 40);
        if (!nome) return;
        const id = inteiro(c.id);
        if (id) {
          ops.push(db.prepare("UPDATE backlog_categorias SET nome = ?, cor = ?, ativo = ?, ordem = ? WHERE id = ?")
            .bind(nome, cor(c.cor, "cinza"), c.ativo === false ? 0 : 1, i, id));
        } else {
          ops.push(db.prepare("INSERT INTO backlog_categorias (nome, cor, ativo, ordem) VALUES (?, ?, ?, ?)")
            .bind(nome, cor(c.cor, "cinza"), c.ativo === false ? 0 : 1, i));
        }
      });
    }

    if (ops.length) await db.batch(ops);
    for (const t of novosTimes) {
      const r = await db.prepare("INSERT INTO backlog_times (nome, cor, ativo, devs, orcamento) VALUES (?, ?, ?, ?, ?)")
        .bind(t.nome, t.cor, t.ativo, t.devs, t.orcamento).run();
      const tid = r.meta.last_row_id;
      if (t.membros.length) {
        await db.batch(t.membros.map((m) =>
          db.prepare("INSERT INTO backlog_membros (time_id, usuario_id, nome) VALUES (?, ?, ?)").bind(tid, m.id, m.nome)));
      }
    }
    return feito();
  }

  return erro(404, "Rota não encontrada.");
}
