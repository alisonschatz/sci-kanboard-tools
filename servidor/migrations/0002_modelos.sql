-- Modelos padrão da equipe, publicados a partir de modelos/padroes.json (GitHub).
CREATE TABLE IF NOT EXISTS modelos_equipe (
  id TEXT PRIMARY KEY,              -- id fixo do modelo (ex.: aprovacao-solicitacao)
  ordem INTEGER NOT NULL,
  atalho TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  categoria TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL DEFAULT '',
  interativo INTEGER NOT NULL DEFAULT 0,
  texto TEXT NOT NULL
);

-- Histórico das publicações. A mais recente identifica a versão em uso.
CREATE TABLE IF NOT EXISTS publicacoes_modelos (
  versao TEXT PRIMARY KEY,          -- hash do conteúdo
  quantidade INTEGER NOT NULL,
  origem TEXT NOT NULL DEFAULT '',  -- commit ou "manual"
  publicado_em INTEGER NOT NULL
);

-- Modelos de cada pessoa: edições dos padrões, modelos próprios e ocultos.
CREATE TABLE IF NOT EXISTS modelos_pessoais (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  biblioteca TEXT NOT NULL,         -- { custom, overrides, hidden }
  atualizado_em INTEGER NOT NULL
);
