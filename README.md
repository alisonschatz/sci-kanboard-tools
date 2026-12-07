# SCI Kanboard Tools

Extensão do Kanboard da SCI: modelos de texto, controle de
cronômetro, Solicitação SCI e backlog técnico. Publicada na Chrome Web Store
como ferramenta interna. A mesma pasta instala no Firefox.

## Como atualizar

Tudo sai do GitHub. É só dar push na `main`:

| O que mudou | O que acontece sozinho |
| --- | --- |
| `servidor/` ou `shared/` | Banco e serviço na Cloudflare |
| `modelos/padroes.json` | Validados; a extensão recebe em 30 min |
| `version` no `manifest.json` | `.zip` e release `v<versão>` no GitHub |
| Qualquer coisa | Site e `.zip` atualizados no GitHub Pages |

O único passo manual é a loja: baixe o `.zip` da release e envie
em [Chrome Web Store › Pacote › Enviar novo pacote][loja].

Mudou a regra de pausa em `shared/core/`? Ela vale no serviço e na
extensão: suba também uma versão nova.

### Versão nova e versão mínima

A extensão confere a versão a cada 6 horas e avisa no topo das páginas
quando há uma mais nova, com o botão **Atualizar agora**. No Chrome, a
versão vem da loja; no Firefox, quem usa a pasta local vê o aviso para
trocar a pasta.

Para obrigar todos a atualizar (mudança que quebra versões antigas),
preencha `EXTENSAO_VERSAO_MINIMA` no `servidor/wrangler.toml` com a
versão exigida e dê push. Quem estiver abaixo dela vê
**Atualização necessária** e o serviço recusa os pedidos dessa versão.
Publique a versão nova na loja antes de subir a mínima.

## Rodar localmente

- **Chrome/Edge:** `chrome://extensions` › Modo do desenvolvedor ›
  Carregar sem compactação › esta pasta.
- **Firefox:** `about:debugging#/runtime/this-firefox` ›
  Carregar extensão temporária › `manifest.json`.
- **Pacote da loja:** `npm run build` →
  `dist/sci-kanboard-tools-<versão>.zip`.
- **Serviço:** em `servidor/`, `npm install` e `npm run dev`.

## Configuração (feita uma vez)

**Cloudflare** (pasta `servidor/`):

```bash
npm install
npx wrangler login
# copie o id para database_id no wrangler.toml
npx wrangler d1 create sci-kanboard-tools
npm run banco:remoto
# copie a chave gerada
npm run gerar-chave
# cole a chave quando pedido
npx wrangler secret put CHAVE_MESTRA
npm run publicar
```

O endereço publicado
(`https://sci-kanboard-tools.<conta>.workers.dev`) vai em
`shared/service-config.js`.

**GitHub** › Settings › Secrets and variables › Actions:

- `CLOUDFLARE_ACCOUNT_ID`: id da conta (painel da Cloudflare,
  Workers & Pages, coluna da direita).
- `CLOUDFLARE_API_TOKEN`: token em *Manage Account › API Tokens*,
  modelo **Edit Cloudflare Workers** e permissão
  **Account › D1 › Edit**.

**GitHub Pages:** Settings › Pages › Source: **GitHub Actions**.

## Comandos do serviço

| Comando | Efeito |
| --- | --- |
| `npm run logs` | Log ao vivo dos erros do serviço |
| `npm run modelos:publicar` | Publica os modelos na hora |
| `npm run backlog:admin -- <usuário>` | Primeiro admin do backlog técnico |
| `npm run gerar-chave` | Nova chave mestra, se vazar |

Depois do `secret put`, apague os cadastros. As extensões se
cadastram de novo sozinhas.

```bash
npx wrangler d1 execute sci-kanboard-tools --remote \
  --command "DELETE FROM chaves; DELETE FROM usuarios"
```

## Pastas

```text
background.js   fundo da extensão
service/        lógica do fundo (cronômetro, modelos, Intranet, serviço)
shared/         código comum; shared/core também roda no serviço
content/        scripts das páginas
popup/ options/ menu e configurações
offscreen/      reCAPTCHA da Intranet (só Chrome)
backlog/        backlog técnico (MoSCoW, trimestres, card no Kanboard)
modelos/        modelos padrão (editar: modelos/LEIAME.md)
servidor/       serviço na Cloudflare (Worker + D1)
site/           página de download e privacidade
loja/           textos e imagens da Chrome Web Store
scripts/        build do pacote
```

[loja]: https://chrome.google.com/webstore/devconsole
