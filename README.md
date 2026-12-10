# SCI Kanboard Tools

Extensão do Kanboard da SCI: modelos de texto, controle de
cronômetro, Solicitação SCI e backlog técnico. Publicada na Chrome Web Store
como ferramenta interna. A mesma pasta instala no Firefox.

## Como atualizar

Tudo sai do GitHub. É só dar push na `main`:

| O que mudou | O que acontece sozinho |
| --- | --- |
| `servidor/` ou `shared/` | Banco e serviço na Cloudflare |
| `version` no `manifest.json` | `.zip` e release `v<versão>` no GitHub |
| Qualquer coisa | Site e `.zip` atualizados no GitHub Pages |

O único passo manual é a loja: baixe o `.zip` da release e envie
em [Chrome Web Store › Pacote › Enviar novo pacote][loja].

Mudou a regra de pausa em `shared/core/`? Ela vale no serviço e na
extensão: suba também uma versão nova.

### Versão nova e atualização obrigatória

Toda versão nova é obrigatória. Quando ela chega pela loja aos aparelhos,
o serviço deixa de aceitar as anteriores e quem não atualizou vê
**Atualização necessária**, com o botão **Atualizar agora**. A extensão
confere ao abrir as páginas e a cada 6 horas.

Exceções:

- **Versão que pode conviver com a anterior** (ajuste visual, texto): antes de
  gerar, mude `ATUALIZACAO_OBRIGATORIA` para `false` em `shared/atualizacao.js`.
  Ela aparece só como "versão nova disponível".
- **Regra fixa no serviço**: `EXTENSAO_VERSAO_MINIMA` no `servidor/wrangler.toml`
  aceita `"nenhuma"` (não exige) ou uma versão (ex.: `"5.3.0"`). Vazio é o padrão.

Só contam versões instaladas pela loja: pasta local (desenvolvimento,
Firefox) não vira mínima.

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
| `npm run backlog:admin -- <usuário>` | Primeiro admin do backlog técnico |
| `npm run gerar-chave` | Nova chave mestra, se vazar |

Depois do `secret put`, apague os cadastros. As extensões se
cadastram de novo sozinhas.

```bash
npx wrangler d1 execute sci-kanboard-tools --remote \
  --command "DELETE FROM chaves; DELETE FROM usuarios"
```

## Status dos requisitos

O controle de horas só pausa e retoma requisitos de desenvolvimento e
teste, pela API do Kanboard (`updateSubtask` muda o status;
`setSubtaskStartTime` e `setSubtaskEndTime` abrem e fecham o registro de
horas). Os códigos estão em `shared/core/kanboard.js`.

| Código | Status | Fase | Pela extensão |
| --- | --- | --- | --- |
| 1 | Em desenvolvimento | Desenvolvimento | Pausar (vai para 2) |
| 2 | Desenvolvimento parado | Desenvolvimento | Retomar (vai para 1) |
| 3 | Desenvolvimento finalizado | Desenvolvimento | Nenhuma ação: concluído |
| 4 | Teste em andamento | Teste | Pausar (vai para 5) |
| 5 | Teste parado | Teste | Retomar (vai para 4) |
| 8 | Reprovado | Teste | Aparece em **Voltou do teste** para o dev designado no card (só abre no Kanboard) |
| 10 | Aprovado | Teste | Nenhuma: só registrado aqui |

Requisito em qualquer outro status (atividades de análise, code review
etc.) aparece no popup só para abrir no Kanboard, sem ações.

**Voltou do teste:** a designação do card fica com o dev durante todo o
ciclo, então a extensão mostra a cada dev os requisitos Reprovado (8) dos
cards designados a ele, fora das colunas de entregue (finalizado,
liberar produção etc.). Consulta a cada 10 minutos.

`setSubtaskEndTime` aceita só `subtask_id` nesta instalação: com
`user_id` o Kanboard responde `Invalid params`.

## Modelos de texto

Não há modelos padrão da equipe: cada pessoa cria os seus em
**Configurações › Modelos de texto**. Eles ficam em `snippetLibrary` e acompanham
a conta pelo serviço (`/v1/modelos/meus`). A assinatura não é modelo: tem o atalho
fixo `:ass`, monta o texto com o **Perfil e assinatura** e cada modelo escolhe se
ela entra no final.

Ao atualizar da 6.2 ou anterior, a versão que a pessoa tinha editado de um padrão
vira modelo dela; os padrões sem edição saem.

## Requisito guiado

No modal **Adicionar um requisito** do Kanboard (`content/requisito.js`), a
extensão reorganiza a tela sem trocar os campos do Kanboard:

- tipo RF (requisito funcional) ou RNF (requisito não funcional), com o próximo número da sequência
  do card no título (`RF04 - …`, `RNF01 - …`), lido da página do card;
- Análise de negócios no editor do Kanboard (markdown e prints colados), com
  atalhos de seção e a assinatura do perfil acrescentada ao salvar (opcional);
- análise de sistema e tempo gasto recolhidos; designação e estimativas numa linha;
- Salvar fixo no rodapé, rolagem discreta.

## Visual do Kanboard

Em **Configurações › Visual do Kanboard** (ou na aba Atalhos do popup) a pessoa escolhe
entre o visual **Otimizado** e o **Original** do Kanboard, e pode ligar cada tela à parte
(Cabeçalho e seletor de sprint, Quadro, Resumo, Atividades, Teste do requisito, Menu lateral e Novo requisito).
No cabeçalho, o selo **SKT otimizado** mostra que o visual está ligado e abre essas opções;
o seletor de sprint (título, botão de busca, tecla B ou Ctrl+K) agrupa as sprints por time. As telas ficam em `shared/visual.js`.

Elas não entram pelo `manifest.json`: o `service/visual-kanboard.js` registra os scripts
e o CSS de cada tela ligada (`chrome.scripting.registerContentScripts`). No modo original
nada é injetado nelas. Ao trocar, as abas abertas recebem a tela na hora; ao desligar, o
script para de agir e a aba que já foi ajustada aparece em "Recarregar agora".

## Pastas

```text
background.js   fundo da extensão
service/        lógica do fundo (cronômetro, modelos, Intranet, serviço)
shared/         código comum; shared/core também roda no serviço
content/        scripts das páginas
popup/ options/ menu e configurações
offscreen/      reCAPTCHA da Intranet (só Chrome)
backlog/        backlog técnico (MoSCoW, trimestres, card no Kanboard)
servidor/       serviço na Cloudflare (Worker + D1)
site/           página de download e privacidade
loja/           textos e imagens da Chrome Web Store
scripts/        build do pacote
```

[loja]: https://chrome.google.com/webstore/devconsole
