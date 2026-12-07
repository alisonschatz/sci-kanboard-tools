-- Estimativa direto em semanas (antes era em dias). Converte as que já existem
-- usando 5 dias úteis por semana.
ALTER TABLE backlog_topicos ADD COLUMN sem_min REAL;
ALTER TABLE backlog_topicos ADD COLUMN sem_max REAL;
UPDATE backlog_topicos SET sem_min = dias_min / 5.0, sem_max = dias_max / 5.0 WHERE dias_min IS NOT NULL;
