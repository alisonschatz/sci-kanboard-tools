-- Capacidade do time e complexidade dos tópicos (TA Manutenção).
-- Estimativa em dias (mínimo e máximo), convertida em semanas e classificada pela
-- escala de complexidade, que o admin configura.

CREATE TABLE IF NOT EXISTS backlog_config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);

INSERT OR IGNORE INTO backlog_config (chave, valor) VALUES
  ('complexidades', '[{"sigla":"P","min":0,"max":2,"erro":10},{"sigla":"M","min":4,"max":6,"erro":20},{"sigla":"G","min":7,"max":10,"erro":30},{"sigla":"GG","min":11,"max":14,"erro":40},{"sigla":"XGG","min":15,"max":20,"erro":50},{"sigla":"G1","min":21,"max":30,"erro":80}]'),
  ('semanas_por_dev', '46'),
  ('dias_por_semana', '5');

-- Devs do time e orçamento de manutenção por trimestre (sigla da escala, ex.: "G").
ALTER TABLE backlog_times ADD COLUMN devs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE backlog_times ADD COLUMN orcamento TEXT;

-- Estimativa do tópico. complexidade nula = classificação automática pela escala.
ALTER TABLE backlog_topicos ADD COLUMN dias_min REAL;
ALTER TABLE backlog_topicos ADD COLUMN dias_max REAL;
ALTER TABLE backlog_topicos ADD COLUMN complexidade TEXT;
