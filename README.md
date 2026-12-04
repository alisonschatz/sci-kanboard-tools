# SCI Kanboard Tools

Extensão do Kanboard da SCI: modelos de texto, controle de cronômetro e Solicitação SCI.
Publicada na Chrome Web Store como ferramenta interna. A mesma pasta instala no Firefox.

## Como atualizar

Tudo sai do GitHub. É só dar push na `main`:

| O que mudou | O que acontece sozinho |
|---|---|
| `servidor/` ou `shared/` | Banco atualizado e serviço publicado na Cloudflare |
| `modelos/padroes.json` | Modelos validados e publicados. A extensão de todos recebe em até 30 min |
| `version` no `manifest.json` | `.zip` gerado e release `v<versão>` criada no GitHub |
| Qualquer coisa | Site e `.zip` de download atualizados no GitHub Pages |

O único passo manual é a loja: baixe o `.zip` da release e envie em
[Chrome Web Store › Pacote › Enviar novo pacote](https://chrome.google.com/webstore/devconsole).

Mudou a regra de pausa em `shared/core/`? Ela vale no serviço e na extensão: suba também uma versão nova.

## Rodar localmente

- **Chrome/Edge:** `chrome://extensions` › Modo do desenvolvedor › Carregar sem compactação › esta pasta.
- **Firefox:** `about:debugging#/runtime/this-firefox` › Carregar extensão temporária › `manifest.json`.
- **Pacote da loja:** `npm run build` → `dist/sci-kanboard-tools-<versão>.zip`.
- **Serviço:** em `servidor/`, `npm install` e `npm run dev`.

## Configuração (feita uma vez)

**Cloudflare** (pasta `servidor/`):

```
npm install
npx wrangler login
npx wrangler d1 create sci-kanboard-tools   # copie o id para database_id no wrangler.toml
npm run banco:remoto
npm run gerar-chave                         # copie a chave
npx wrangler secret put CHAVE_MESTRA        # cole a chave
npm run publicar
```

O endereço publicado (`https://sci-kanboard-tools.<conta>.workers.dev`) vai em `shared/service-config.js`.

**GitHub** › Settings › Secrets and variables › Actions:

- `CLOUDFLARE_ACCOUNT_ID`: id da conta (painel da Cloudflare, Workers & Pages, coluna da direita).
- `CLOUDFLARE_API_TOKEN`: token criado em *Manage Account › API Tokens* com o modelo
  **Edit Cloudflare Workers** mais a permissão **Account › D1 › Edit**.

**GitHub Pages:** Settings › Pages › Source: **GitHub Actions**.

## Comandos do serviço

| | |
|---|---|
| `npm run logs` | Log ao vivo (motivo dos erros "Serviço da equipe indisponível") |
| `npm run modelos:publicar` | Publica os modelos sem esperar o GitHub |
| `npm run gerar-chave` | Nova chave mestra (se vazar). Depois do `secret put`, apague os cadastros: `npx wrangler d1 execute sci-kanboard-tools --remote --command "DELETE FROM chaves; DELETE FROM usuarios"`. As extensões se cadastram de novo sozinhas |

## Pastas

```
background.js   fundo da extensão
service/        lógica do fundo (cronômetro, modelos, Intranet, serviço)
shared/         código comum; shared/core também roda no serviço
content/        scripts das páginas
popup/ options/ menu e configurações
offscreen/      reCAPTCHA da Intranet (só Chrome)
modelos/        modelos padrão da equipe (como editar: modelos/LEIAME.md)
servidor/       serviço na Cloudflare (Worker + D1)
site/           página de download e privacidade
loja/           textos e imagens da Chrome Web Store
scripts/        build do pacote
```
