-- Pessoas cadastradas pela extensão. id = id do usuário no Kanboard.
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY,
  usuario TEXT NOT NULL,            -- login usado na API do Kanboard
  nome TEXT,
  token_cifrado TEXT NOT NULL,      -- token da API, criptografado com a CHAVE_MESTRA
  config TEXT NOT NULL DEFAULT '{}',-- horário, dias, sprints, fuso, pausa automática
  expediente TEXT,                  -- ajuste do dia: {"mode":"on"|"off","since":..,"until":..}
  em_expediente INTEGER,            -- 1/0 na última verificação (detecta a saída do horário)
  pendente INTEGER NOT NULL DEFAULT 0,  -- 1 = precisa pausar
  pendente_desde INTEGER,
  tentativas INTEGER NOT NULL DEFAULT 0,
  ultima_pausa TEXT,                -- {"at":..,"itens":[...]}
  ultimo_erro TEXT,
  criado_em INTEGER NOT NULL,
  atualizado_em INTEGER NOT NULL
);

-- Chaves das extensões (uma por navegador). Só o hash fica guardado.
CREATE TABLE IF NOT EXISTS chaves (
  hash TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criada_em INTEGER NOT NULL,
  usada_em INTEGER
);

CREATE INDEX IF NOT EXISTS idx_chaves_usuario ON chaves(usuario_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_pendente ON usuarios(pendente);
