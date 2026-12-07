-- Backlog de manutenção técnica: o time sugere melhorias, cada membro classifica
-- pelo MoSCoW com notas de custo e benefício, e o tech lead define o trimestre.
-- Pessoas são identificadas pelo id do usuário no Kanboard (usuarios.id).

CREATE TABLE IF NOT EXISTS backlog_admins (
  usuario_id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backlog_times (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT 'roxo',
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS backlog_membros (
  time_id INTEGER NOT NULL REFERENCES backlog_times(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  PRIMARY KEY (time_id, usuario_id)
);

CREATE TABLE IF NOT EXISTS backlog_categorias (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cor TEXT NOT NULL DEFAULT 'cinza',
  ativo INTEGER NOT NULL DEFAULT 1,
  ordem INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS backlog_topicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time_id INTEGER REFERENCES backlog_times(id) ON DELETE SET NULL,
  categoria_id INTEGER REFERENCES backlog_categorias(id) ON DELETE SET NULL,
  titulo TEXT NOT NULL,
  contexto TEXT NOT NULL DEFAULT '',
  -- votacao | andamento | implementado | descartado
  status TEXT NOT NULL DEFAULT 'votacao',
  trimestre TEXT,                -- "2027-T1"
  autor_id INTEGER,
  autor_nome TEXT NOT NULL DEFAULT '',
  editado_por TEXT,
  card_projeto INTEGER,
  card_tarefa INTEGER,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS backlog_topicos_status ON backlog_topicos (status);

CREATE TABLE IF NOT EXISTS backlog_votos (
  topico_id INTEGER NOT NULL REFERENCES backlog_topicos(id) ON DELETE CASCADE,
  usuario_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  moscow TEXT NOT NULL,          -- M | S | C | W
  custo INTEGER NOT NULL,        -- 1 (baixo) a 5 (alto)
  beneficio INTEGER NOT NULL,    -- 1 (baixo) a 5 (alto)
  votado_em INTEGER NOT NULL,
  PRIMARY KEY (topico_id, usuario_id)
);

INSERT INTO backlog_categorias (nome, cor, ordem) VALUES
  ('PHP', 'roxo', 1),
  ('Banco de Dados', 'azul', 2),
  ('Infraestrutura', 'laranja', 3),
  ('Refatoração', 'anil', 4),
  ('Segurança', 'vermelho', 5),
  ('App', 'verde', 6),
  ('Outros', 'cinza', 7);
