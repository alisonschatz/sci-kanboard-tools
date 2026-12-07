-- Versão da extensão usada em cada aparelho. A maior versão em uso indica a
-- que está publicada na loja (o Chrome atualiza sozinho).
ALTER TABLE chaves ADD COLUMN versao TEXT;
