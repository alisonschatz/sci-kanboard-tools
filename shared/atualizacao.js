/**
 * Atualização obrigatória.
 *
 * Por padrão, toda versão nova é obrigatória: quando ela chega pela loja aos
 * aparelhos, o serviço da equipe deixa de aceitar as versões anteriores e
 * quem não atualizou vê "Atualização necessária".
 *
 * Exceção: antes de gerar uma versão que pode conviver com a anterior
 * (ajuste visual, texto), mude para false. Ela aparece como "versão nova
 * disponível", sem bloquear quem ainda não atualizou.
 */
export const ATUALIZACAO_OBRIGATORIA = false;

/** Cabeçalhos que dizem ao serviço qual versão é esta e de onde ela veio. */
export function cabecalhosVersao() {
  const manifest = chrome.runtime.getManifest();
  return {
    "X-Extensao-Versao": manifest.version,
    // Instalação pela loja traz update_url; pasta local (desenvolvimento, Firefox) não.
    "X-Extensao-Origem": manifest.update_url ? "loja" : "local",
    "X-Extensao-Obrigatoria": ATUALIZACAO_OBRIGATORIA ? "1" : "0",
  };
}
