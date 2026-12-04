-- Configurações da pessoa (perfil, horário, avisos, dados da solicitação), para
-- voltarem em qualquer navegador. Senhas nunca entram aqui.
CREATE TABLE IF NOT EXISTS preferencias (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
  dados TEXT NOT NULL,
  atualizado_em INTEGER NOT NULL
);
