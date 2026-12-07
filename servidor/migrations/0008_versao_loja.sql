-- De onde veio a versão do aparelho (loja ou pasta local) e se ela foi
-- publicada como obrigatória. A maior versão da loja marcada como obrigatória
-- vira a versão mínima aceita pelo serviço.
ALTER TABLE chaves ADD COLUMN versao_loja INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chaves ADD COLUMN versao_obrigatoria INTEGER NOT NULL DEFAULT 1;
