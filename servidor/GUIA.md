# Guia de implementação: do zero até a extensão na loja

Este guia leva a SCI Kanboard Tools 4.7.0 do código na sua pasta até a extensão publicada, com o serviço da equipe funcionando na Cloudflare. Siga as fases na ordem: cada uma depende da anterior.

| Fase | O que você faz | Tempo |
|---|---|---|
| [1. Conta na Cloudflare](#fase-1-criar-a-conta-na-cloudflare) | Cria a conta da equipe e ativa a segurança | 10 min |
| [2. Computador](#fase-2-preparar-o-computador) | Instala o Node.js e as dependências | 5 min |
| [3. Serviço](#fase-3-publicar-o-serviço-na-cloudflare) | Cria o banco, a chave e publica o serviço | 15 min |
| [4. Extensão](#fase-4-ligar-a-extensão-ao-serviço) | Aponta a extensão para o serviço e testa | 10 min |
| [5. GitHub](#fase-5-configurar-o-github) | Envia o código, ativa o site e a publicação automática | 15 min |
| [6. Chrome Web Store](#fase-6-publicar-na-chrome-web-store) | Envia o pacote, as imagens e os textos | 20 min |
| [7. Teste final](#fase-7-teste-final) | Confere tudo funcionando de verdade | 15 min |

> **Como ler os comandos:** tudo que aparece em bloco cinza é digitado no terminal (no Windows, o **PowerShell** ou o terminal do VS Code), dentro da pasta indicada. Depois de digitar, aperte Enter.

---

## Antes de começar

Separe estas coisas antes da fase 1:

- [ ] **Um e-mail da equipe**, de preferência uma caixa compartilhada (ex.: `sci-web@...`), e não o seu pessoal. A conta da Cloudflare fica ligada a esse e-mail. Se a pessoa sair da empresa, a equipe não perde o acesso.
- [ ] **Um aplicativo autenticador** no celular (Google Authenticator, Microsoft Authenticator ou similar) para a verificação em duas etapas.
- [ ] **Um cofre de senhas** da equipe (ex.: Bitwarden, 1Password, KeePass) para guardar a chave mestra e os tokens.
- [ ] **Acesso de administrador ao repositório** `sci-kanboard-tools` no GitHub. É preciso para criar segredos e ativar o site.
- [ ] **Acesso à conta de desenvolvedor da Chrome Web Store** da empresa.
- [ ] **Aval de quem cuida de segurança e LGPD.** O serviço vai guardar os tokens da API do Kanboard da equipe, criptografados.

---

## Fase 1. Criar a conta na Cloudflare

A Cloudflare hospeda o serviço de graça. Nenhum cartão de crédito é pedido no plano gratuito.

### 1.1 Criar a conta

1. Abra **[dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up)**.
2. Preencha o **e-mail da equipe** e uma senha forte. Guarde a senha no cofre.
3. Clique em **Create Account**.
4. Abra o e-mail que a Cloudflare enviou e clique no link de verificação. **Sem essa verificação, o serviço não publica.**

### 1.2 Pular a etapa de domínio

Logo depois do cadastro, a Cloudflare pode sugerir **adicionar um site ou domínio** ("Add a domain" / "Onboard a domain"). Não é necessário para este projeto.

- Clique no logo da Cloudflare no topo, ou em **Account home**, para voltar à página inicial da conta.

### 1.3 Ativar a verificação em duas etapas

1. Clique no ícone de pessoa, no canto superior direito › **My Profile**.
2. Abra a aba **Authentication**.
3. Em **Two-Factor Authentication**, clique para ativar e escaneie o QR code com o aplicativo autenticador.
4. Guarde os **códigos de recuperação** no cofre.

### 1.4 Abrir a área de Workers (cria o endereço do serviço)

1. No menu lateral, abra **Workers & Pages**. Se não encontrar, use a busca no topo do painel e digite `Workers`.
2. Na primeira visita, a Cloudflare cria um subdomínio para a conta, no formato `<algo>.workers.dev`. O serviço vai ficar em `https://sci-kanboard-tools.<algo>.workers.dev`.
3. Para trocar esse nome por algo reconhecível (ex.: `sci-web`), clique em **Change**, ao lado de **Your subdomain**, na mesma página.
4. Na mesma página, em **Account details**, aparece o **Account ID**. Copie e guarde no cofre: ele é usado na fase 5.

### 1.5 Adicionar outra pessoa da equipe (recomendado)

Para a conta não depender de uma pessoa só:

1. Volte para **Account home** › menu da conta › **Manage Account** › **Members**.
2. Clique em **Invite**, informe o e-mail da outra pessoa e escolha o papel **Administrator**.

✅ **Fase 1 pronta quando:** você entra no painel com a verificação em duas etapas e vê a página **Workers & Pages** com o seu subdomínio `workers.dev`.

---

## Fase 2. Preparar o computador

### 2.1 Instalar o Node.js

1. Abra **[nodejs.org](https://nodejs.org)** e baixe a versão **LTS**.
2. Instale com as opções padrão.
3. Feche e abra o terminal de novo e confira:

   ```
   node -v
   ```

   Deve aparecer `v18` ou maior (ex.: `v22.11.0`).

### 2.2 Instalar as dependências do serviço

No terminal, entre na pasta do serviço:

```
cd C:\alison\kan2sci\servidor
npm install
```

Isso baixa o **wrangler**, a ferramenta oficial da Cloudflare. Leva cerca de um minuto. Avisos amarelos (`npm warn`) podem ser ignorados.

✅ **Fase 2 pronta quando:** `npx wrangler --version` mostra um número de versão (ex.: `4.x.x`).

---

## Fase 3. Publicar o serviço na Cloudflare

Todos os comandos desta fase são na pasta `C:\alison\kan2sci\servidor`.

### 3.1 Conectar o wrangler à conta

```
npx wrangler login
```

1. O navegador abre uma página da Cloudflare pedindo permissão.
2. Confira se o e-mail no topo é o **da equipe** e clique em **Allow**.
3. Volte ao terminal. Deve aparecer `Successfully logged in`.

Para conferir:

```
npx wrangler whoami
```

Aparecem o e-mail e a conta. Se houver mais de uma conta, confirme que é a da equipe.

### 3.2 Criar o banco de dados

```
npx wrangler d1 create sci-kanboard-tools
```

A resposta mostra algo assim:

```
[[d1_databases]]
binding = "DB"
database_name = "sci-kanboard-tools"
database_id = "a1b2c3d4-5678-90ab-cdef-1234567890ab"
```

1. Copie o valor de **`database_id`**.
2. Abra `servidor/wrangler.toml` no VS Code (ou no Bloco de Notas).
3. Troque `COLE-AQUI-O-ID-DO-BANCO` pelo id copiado e salve:

   ```toml
   database_id = "a1b2c3d4-5678-90ab-cdef-1234567890ab"
   ```

**No painel:** o banco aparece em **Storage & Databases › D1 SQL Database** (ou busque `D1` no topo).

### 3.3 Criar as tabelas

```
npm run banco:remoto
```

Quando perguntar `Ok to proceed?`, digite `y` e Enter. Devem aparecer duas linhas com ✅: `0001_inicial.sql` e `0002_modelos.sql`.

### 3.4 Publicar os modelos padrão

```
npm run modelos:publicar
```

No fim aparece `6 modelos publicados (versão ...)`. Esse comando valida `modelos/padroes.json` antes de gravar. Se o arquivo tiver erro, ele lista o problema e não grava nada.

### 3.5 Criar a chave mestra

A chave mestra criptografa os tokens no banco.

```
npm run gerar-chave
```

1. Copie a linha que aparece (algo como `k3Jd9...=`).
2. **Guarde no cofre** com o nome "SCI Kanboard Tools — CHAVE_MESTRA". Sem ela, os tokens salvos não podem ser lidos.
3. Envie para a Cloudflare. Digite o comando **exatamente assim**, com a palavra `CHAVE_MESTRA` no final. Ela é o **nome** do segredo; a chave em si **não** vai no comando:

   ```
   npx wrangler secret put CHAVE_MESTRA
   ```

4. Se perguntar se deseja criar um Worker chamado `sci-kanboard-tools`, responda `y`.
5. Quando aparecer `Enter a secret value`, cole a chave (o texto pode não aparecer enquanto você cola) e aperte Enter.
6. Confira:

   ```
   npx wrangler secret list
   ```

   Deve aparecer `"name": "CHAVE_MESTRA"`. Se aparecer um nome estranho (a própria chave no lugar do nome), apague com `npx wrangler secret delete "<nome que apareceu>"` e repita o item 3.

### 3.6 Publicar o serviço

```
npm run publicar
```

No fim aparece o endereço do serviço:

```
https://sci-kanboard-tools.<seu-subdominio>.workers.dev
```

**Copie esse endereço**: ele é usado na fase 4.

### 3.7 Conferir no navegador

Abra estes dois endereços (troque pelo seu):

| Endereço | Resposta esperada |
|---|---|
| `https://sci-kanboard-tools.<seu-subdominio>.workers.dev/v1/saude` | `{"ok":true,"versao":"1.1.0",...}` |
| `https://sci-kanboard-tools.<seu-subdominio>.workers.dev/v1/modelos` | Lista com `:abrir`, `:aprovar`, `:reprovar`... |

### 3.8 Conhecer o serviço no painel

Em **Workers & Pages › sci-kanboard-tools**:

| Aba | O que mostra |
|---|---|
| **Overview** / **Metrics** | Quantidade de requisições e erros |
| **Settings › Triggers** (ou **Trigger Events**) | O agendamento `* * * * *` (a cada minuto) |
| **Settings › Variables and Secrets** | `KANBOARD_URL`, `FUSO_PADRAO`, `MAX_POR_EXECUCAO` e o segredo `CHAVE_MESTRA` (valor oculto) |
| **Settings › Bindings** | O banco `DB` ligado ao D1 |
| **Logs** / **Observability** | As execuções; o mesmo que `npm run logs` no terminal |

✅ **Fase 3 pronta quando:** `/v1/saude` responde `"ok":true` e `/v1/modelos` lista os 6 modelos.

---

## Fase 4. Ligar a extensão ao serviço

### 4.1 Informar o endereço do serviço

1. Abra `shared/service-config.js`.
2. Troque a linha vazia pelo endereço da fase 3.6 e salve:

   ```js
   export const SERVICE_URL = "https://sci-kanboard-tools.<seu-subdominio>.workers.dev";
   ```

   Sem barra no final.

### 4.2 Recarregar a extensão no seu Chrome

1. Abra `chrome://extensions`.
2. Se a extensão ainda não está instalada: ative o **Modo do desenvolvedor** › **Carregar sem compactação** › escolha `C:\alison\kan2sci`.
3. Se já está: clique no ícone de recarregar (↻) no cartão da SCI Kanboard Tools.

### 4.3 Conferir nas configurações

1. Clique com o botão direito no ícone da extensão › **Opções**.
2. Confira se o **perfil** e a **conta do Kanboard** (usuário e token, em *Meu perfil › API* no Kanboard) estão preenchidos e salvos.
3. Em **Acompanhamento**, a opção **Conectar ao serviço da equipe** deve estar ligada, com a linha:

   > ● Conectado como *Seu Nome* · sincronizado agora mesmo. Modelos pessoais sincronizados.

4. No popup, em **Modelos**, o rodapé deve mostrar "Padrões atualizados agora mesmo".

### 4.4 Teste rápido da pausa

1. No Kanboard, inicie o cronômetro de um card seu.
2. No popup, clique em **Encerrar o dia** › **Encerrar o dia**.
3. O cronômetro para e o card ganha o comentário "pausa: fim do expediente".
4. Para desfazer, use **Retomar expediente** no popup e retome o cronômetro no Kanboard.

✅ **Fase 4 pronta quando:** as configurações mostram "Conectado" e o rodapé dos modelos mostra "Padrões atualizados".

---

## Fase 5. Configurar o GitHub

### 5.1 Colocar os workflows no lugar

Os três workflows estão em `workflows-pendentes/`, porque a pasta `.github/workflows/` precisa ser alterada por você.

1. Mova os três arquivos de `workflows-pendentes/` para `.github/workflows/`, substituindo os que já existirem:
   - `publicar-site.yml`: publica o site e o `.zip` de download;
   - `empacotar.yml`: gera o pacote da loja quando você cria uma tag de versão;
   - `modelos.yml`: valida e publica os modelos padrão.
2. Apague a pasta `workflows-pendentes/`.

### 5.2 Criar o token da Cloudflare para o GitHub

O GitHub usa este token para publicar os modelos no banco.

1. No painel da Cloudflare: **Account home** › menu da conta › **Manage Account** › **API Tokens**. Prefira o token da conta, e não o pessoal (*My Profile › API Tokens*), para não depender de uma pessoa.
2. Clique em **Create Token** › **Create Custom Token** (ou **Get started**, ao lado de *Custom token*).
3. Preencha:
   - **Token name:** `GitHub — modelos SCI Kanboard Tools`
   - **Permissions:** `Account` › `D1` › `Edit`
   - **Account Resources** (se aparecer): a conta da equipe
4. Clique em **Continue to summary** › **Create Token**.
5. **Copie o token na hora**: ele aparece uma única vez. Guarde no cofre.

### 5.3 Criar os segredos no GitHub

1. No repositório, abra **Settings › Secrets and variables › Actions**.
2. Clique em **New repository secret** e crie:

   | Name | Secret |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | o token da etapa 5.2 |
   | `CLOUDFLARE_ACCOUNT_ID` | o Account ID da etapa 1.4 |

### 5.4 Ativar o site (GitHub Pages)

1. No repositório, abra **Settings › Pages**.
2. Em **Build and deployment › Source**, escolha **GitHub Actions**.

### 5.5 Enviar tudo para o GitHub

No terminal, na pasta do projeto:

```
cd C:\alison\kan2sci
git add -A
git status
```

Confira a lista. **Não** podem aparecer `servidor/.dev.vars`, `servidor/node_modules/` nem `dist/`; o `.gitignore` já cuida disso. Depois:

```
git commit -m "Versão 4.7.0: serviço da equipe, modelos no banco, novo site"
git push
```

### 5.6 Conferir as execuções

1. No repositório, abra a aba **Actions**.
2. **Publicar site** deve terminar com ✓. O endereço do site aparece na execução (em geral `https://<usuario>.github.io/sci-kanboard-tools/`).
3. Abra o site e a página **Privacidade**. **Copie o endereço da política**: ele é usado na fase 6.
4. Para testar a publicação dos modelos: **Actions › Modelos da equipe › Run workflow**.

✅ **Fase 5 pronta quando:** o site abre com o visual novo, e **Modelos da equipe** termina com ✓.

---

## Fase 6. Publicar na Chrome Web Store

### 6.1 Gerar o pacote

```
cd C:\alison\kan2sci
npm run build
```

O pacote fica em `dist\sci-kanboard-tools-4.7.0.zip`.

> Alternativa: criar a tag `v4.7.0` no GitHub (*Releases › Draft a new release › Choose a tag › v4.7.0*). O workflow **Empacotar para a Chrome Web Store** gera o mesmo `.zip`, que pode ser baixado na execução.

### 6.2 Enviar o pacote

1. Abra o **[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)** com a conta da empresa.
2. Item novo: **Add new item** › envie o `.zip`. Item existente: abra o item › **Package** › **Upload new package**.

### 6.3 Aba "Store listing"

Todos os textos e imagens estão na pasta `loja/`.

| Campo | O que usar |
|---|---|
| Description | O bloco DESCRIÇÃO de `loja/descricao.txt` |
| Category | Workflow & Planning (ou Developer Tools) |
| Language | Português (Brasil) |
| Store icon | `loja/icone-loja-128.png` |
| Screenshots | `loja/01-acompanhamento.png` a `loja/05-padroes-da-equipe.png` |
| Small promo tile | `loja/promo-pequeno-440x280.png` |
| Marquee promo tile | `loja/promo-marquee-1400x560.png` (opcional) |

### 6.4 Aba "Privacy practices"

Use `loja/praticas-de-privacidade.txt`:

1. **Single purpose description:** o bloco "Descrição do único propósito".
2. **Permission justification:** um bloco para cada permissão (storage, alarms, contextMenus, scripting, notifications, offscreen, webNavigation e Host permission). No bloco de host, troque `<endereço>` pelo seu subdomínio `workers.dev`.
3. **Remote code:** *No, I am not using remote code*.
4. **Data usage:** marque **Authentication information** e **Personally identifiable information**, e as três declarações no fim.
5. **Privacy policy URL:** o endereço da página Privacidade da etapa 5.6.

### 6.5 Aba "Distribution"

- **Visibilidade:**
  - **Private**, se a empresa usa Google Workspace: só contas do domínio da empresa (ou testadores escolhidos) veem a extensão;
  - **Unlisted**, se não usa: só quem tem o link encontra a extensão.
- **Regions:** Brasil (ou todas).

### 6.6 Enviar para revisão

Clique em **Submit for review**. A revisão costuma levar de alguns dias a duas semanas; por causa do acesso a todos os sites, pode demorar mais. O e-mail da conta recebe o resultado.

✅ **Fase 6 pronta quando:** o item aparece como **Pending review** (e depois **Published**).

---

## Fase 7. Teste final

Faça com a extensão instalada pela loja (ou pela pasta, se a revisão ainda não terminou).

- [ ] **Modelos:** `:aprovar` num comentário do Kanboard abre o formulário e insere o texto com a assinatura.
- [ ] **Modelos pessoais:** crie um modelo nas configurações. Em outro navegador (ou perfil do Chrome) conectado com a mesma conta, ele aparece em até 5 minutos.
- [ ] **Cronômetro:** com um card em andamento, o popup mostra "Contando". Um card em andamento sem cronômetro gera "Cronômetro parado".
- [ ] **Pausa com o navegador fechado:** inicie um cronômetro, feche o navegador antes do fim de um período (ex.: 12:15) e confira no Kanboard, pelo celular, que ele parou no horário com o comentário "pausa".
- [ ] **Aviso ao voltar:** ao abrir o navegador, chega "Cronômetro pausado no fim do expediente".
- [ ] **Solicitação SCI:** o botão no Kanboard abre o formulário e a solicitação chega na Intranet.
- [ ] **Remover dados:** em Configurações, "Remover meus dados do serviço" apaga o cadastro (confira com o comando de "Ver quem está cadastrado", na referência abaixo).

Pronto. Depois disso, o dia a dia é:

- **Alterar um modelo padrão:** pull request em `modelos/padroes.json` (guia em `modelos/LEIAME.md`). A publicação é automática.
- **Nova versão da extensão:** subir a versão no `manifest.json`, `npm run build` e enviar à loja.
- **Alterar o serviço:** `npm run publicar` na pasta `servidor`.

---

# Referência

## Como funciona

```
Extensão (navegador)                 Serviço (Cloudflare)                    Kanboard
─────────────────────                ────────────────────                    ────────
1. Cadastro: usuário + token  ─────▶ confere o token (getMe) ──────────────▶
                                     guarda o token criptografado
              ◀───────────────────── devolve uma chave só desta extensão

2. Horário, sprints, "Iniciar
   expediente", "Encerrar o dia" ──▶ guarda no banco

                                     3. A cada minuto: quem acabou de sair
                                        do horário entra na fila
                                        e tem os cronômetros pausados ─────▶ setSubtaskEndTime
                                                                             + comentário "pausa"

4. A cada 5 min: busca a última
   pausa feita pelo serviço   ◀───── devolve o que foi pausado
   e mostra na lista e no aviso
   e sincroniza os modelos   ◀────▶ modelos pessoais da pessoa
   pessoais

5. A cada 30 min: modelos    ◀───── modelos padrão da equipe
   padrão (só baixa se mudou)        (publicados pelo GitHub)
```

```
GitHub: modelos/padroes.json ──(pull request validado, merge na main)──▶ workflow ──▶ banco do serviço
```

**Regras da pausa (iguais às da extensão):**

- Só pausa **na saída do horário**: no fim do período da manhã, no fim da tarde ou no fim de um expediente iniciado à mão.
- Um cronômetro iniciado **depois** do fim do horário (de propósito, fora do horário) não é pausado.
- "Encerrar o dia" conta como saída do horário: o serviço pausa o que ainda estiver rodando.
- O fuso horário é o do navegador da pessoa, enviado pela extensão. O serviço roda em UTC e converte.
- Se o Kanboard falhar, o serviço tenta de novo a cada minuto, até 15 vezes.
- Cada execução pausa até 8 pessoas (limite de chamadas externas do plano gratuito). As demais ficam para o minuto seguinte.

---

## Operação do dia a dia

| Tarefa | Comando (na pasta `servidor`) |
|---|---|
| Ver as execuções ao vivo | `npm run logs` |
| Publicar uma alteração do serviço | `npm run publicar` |
| Publicar os modelos padrão à mão | `npm run modelos:publicar` |
| Ver o histórico de publicações dos modelos | `npx wrangler d1 execute sci-kanboard-tools --remote --command "SELECT versao, quantidade, origem, datetime(publicado_em/1000,'unixepoch') FROM publicacoes_modelos ORDER BY publicado_em DESC"` |
| Ver quem está cadastrado | `npx wrangler d1 execute sci-kanboard-tools --remote --command "SELECT id, usuario, nome, em_expediente, pendente, ultimo_erro FROM usuarios"` |
| Remover uma pessoa | `npx wrangler d1 execute sci-kanboard-tools --remote --command "DELETE FROM modelos_pessoais WHERE usuario_id = 7; DELETE FROM chaves WHERE usuario_id = 7; DELETE FROM usuarios WHERE id = 7"` |
| Ver pausas pendentes com erro | `... --command "SELECT usuario, tentativas, ultimo_erro FROM usuarios WHERE pendente = 1 OR ultimo_erro IS NOT NULL"` |

A própria pessoa também pode apagar os dados dela em **Configurações › Remover meus dados do serviço**, ou desligando a opção.

### Trocar a chave mestra

Faça isso se a chave vazar ou alguém com acesso sair da equipe.

1. `npm run gerar-chave` e guarde a nova no cofre.
2. `npx wrangler secret put CHAVE_MESTRA` com a nova chave.
3. Apague os cadastros antigos, que não podem mais ser lidos:
   `npx wrangler d1 execute sci-kanboard-tools --remote --command "DELETE FROM chaves; DELETE FROM usuarios"`
   Os modelos pessoais não são criptografados com a chave mestra e continuam no banco.
4. Pronto. Cada extensão percebe que o cadastro sumiu e se cadastra de novo sozinha na próxima sincronização (até 5 minutos), recuperando os modelos pessoais.

### Atualizar a regra de pausa

As regras ficam em `shared/core/` e são as mesmas da extensão. Depois de mudar, publique o serviço (`npm run publicar`) **e** gere uma nova versão da extensão.

---

## Modelos de texto: como funcionam

| | Modelos padrão da equipe | Modelos pessoais |
|---|---|---|
| Onde são editados | `modelos/padroes.json`, no GitHub, por pull request | Configurações da extensão › Modelos de texto |
| Onde ficam | Banco do serviço (`modelos_equipe`), com histórico em `publicacoes_modelos` | Banco do serviço (`modelos_pessoais`), um registro por pessoa |
| Quem vê | Toda a equipe (rota pública, só leitura) | Só a pessoa (rota com a chave dela) |
| Como chegam à extensão | A cada 30 min; só baixa se a versão mudou | A cada 5 min e logo depois de cada alteração |
| Sem serviço | A cópia de `modelos/padroes.json` que vai no pacote | Ficam só no navegador |

**Regras da sincronização dos modelos pessoais:**

- Vale a alteração mais recente. Um navegador desatualizado não sobrescreve o que outro já salvou: o serviço recusa e a extensão baixa a versão mais nova.
- Na **primeira** conexão de um navegador, os modelos que já existiam nele e no serviço são somados, sem perder nenhum.
- As personalizações dos padrões ficam ligadas ao atalho original. Mudar o texto de um padrão no GitHub não apaga a versão personalizada de ninguém.
- Desligar a conexão (ou "Remover meus dados do serviço") apaga os modelos pessoais do serviço; no navegador, eles continuam.

**Versões antigas da extensão** (até a 4.6.0) buscam os padrões em `assets/data/snippets.yml` no GitHub. Mantenha esse arquivo até todos atualizarem para a versão nova; depois, ele e `shared/yaml-parser.js` podem ser apagados.

---

## Limites do plano gratuito

Conferidos em dezembro de 2026. Os números podem mudar: confira em [developers.cloudflare.com/workers/platform/limits](https://developers.cloudflare.com/workers/platform/limits/).

| Recurso | Plano gratuito | Uso do serviço (equipe de 30 pessoas) |
|---|---|---|
| Requisições por dia | 100.000 | cerca de 12.000 (sincronização a cada 5 min, modelos a cada 30 min e agendamento) |
| Agendamentos (cron) por conta | 5 | 1 |
| Leituras no banco D1 por dia | 5 milhões | cerca de 45.000 |
| Gravações no banco D1 por dia | 100.000 | algumas centenas |
| Chamadas externas por execução | 50 | até 8 pessoas × ~5 chamadas |

Com folga até algumas centenas de pessoas. Se a equipe crescer muito, o plano pago da Cloudflare custa a partir de US$ 5 por mês.

O endereço `workers.dev` é indicado pela Cloudflare para projetos que não são críticos para o negócio. Se a empresa tiver um domínio na Cloudflare, dá para usar um endereço próprio (ex.: `kanboard-tools.sci.com.br`) em **Workers & Pages › sci-kanboard-tools › Settings › Domains & Routes**. Nesse caso, atualize `SERVICE_URL` na extensão e o texto de privacidade da loja.

---

## Segurança

| O quê | Como é tratado |
|---|---|
| Token da API do Kanboard | Criptografado com AES-GCM (chave de 256 bits) antes de ir para o banco. A chave mestra é um segredo da Cloudflare e não fica no código. |
| Chave da extensão | Gerada pelo serviço, entregue uma única vez. O banco guarda só o hash (SHA-256). |
| Cadastro | Só aceita token válido no Kanboard: quem não tem conta no Kanboard não consegue se cadastrar. |
| Troca de token | O serviço confere se o token novo é da mesma pessoa. |
| Remoção | Apaga a pessoa, o token e todas as chaves dela. |
| Tráfego | Só HTTPS. O serviço fala apenas com o Kanboard da SCI. |
| Dados guardados | Usuário, nome, token criptografado, horário, sprints, a última pausa e os modelos pessoais. Nada do conteúdo dos cards. |
| Modelos padrão | Rota pública, só leitura. A gravação só acontece pelo comando de publicação, com o token da Cloudflare: não existe rota para alterar os padrões. |

---

## Referência da API

Todas as respostas são JSON. Erros vêm como `{ "ok": false, "erro": "mensagem" }`.

| Método e rota | Autenticação | Corpo | Para quê |
|---|---|---|---|
| `GET /v1/saude` | — | — | Conferir se o serviço está no ar |
| `POST /v1/cadastro` | — | `{ usuario, token, config, expediente }` | Cadastrar a extensão; devolve `{ chave, usuario }` |
| `PUT /v1/token` | chave | `{ token }` | Trocar o token (mesma pessoa) |
| `PUT /v1/config` | chave | `{ config }` | Horário, dias, sprints, fuso, pausa automática |
| `PUT /v1/expediente` | chave | `{ expediente }` ou `{ expediente: null }` | "Iniciar expediente" (`mode: "on"`) ou "Encerrar o dia" (`mode: "off"`), com `until` |
| `GET /v1/situacao` | chave | — | Última pausa, pendências e erros |
| `DELETE /v1/cadastro` | chave | — | Apagar a pessoa, o token e os modelos pessoais |
| `GET /v1/modelos` | — | — | Modelos padrão da equipe; responde 304 se a versão (`ETag`) não mudou |
| `GET /v1/modelos/meus` | chave | — | Modelos pessoais e a data da última alteração |
| `PUT /v1/modelos/meus` | chave | `{ biblioteca, atualizadoEm }` | Salvar os modelos pessoais; 409 se o serviço já tiver uma versão mais recente |

"Chave" = cabeçalho `Authorization: Bearer <chave da extensão>`.

---

## Testar no seu computador antes de publicar (opcional)

```
cd servidor
npm run banco:local
npm run modelos:local          # publica modelos/padroes.json no banco local
npm run gerar-chave            # copie a chave
echo CHAVE_MESTRA="<chave>" > .dev.vars
npm run dev
```

Em outro terminal:

```
curl http://localhost:8787/v1/saude
curl http://localhost:8787/v1/modelos
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"     # dispara o agendamento na hora
```

Para a extensão usar o serviço local, coloque `http://localhost:8787` em `shared/service-config.js` e recarregue a extensão. O arquivo `.dev.vars` e a pasta `.wrangler/` estão no `.gitignore`.

---

## Problemas comuns

| Mensagem nas configurações | O que significa | Como resolver |
|---|---|---|
| "Sem conexão com o serviço da equipe." | A extensão não alcança o endereço do serviço. | Confira `SERVICE_URL` (fase 4.1) e abra `/v1/saude` no navegador. |
| "O Kanboard não aceitou o token." | O token salvo na extensão é inválido. | Gere um token novo no Kanboard (*Meu perfil › API*) e salve nas configurações. |
| "O Kanboard recusou o token. Atualize o token nas configurações da extensão." | O token foi revogado depois do cadastro. | Salve o token novo; a extensão envia ao serviço sozinha. |
| "Conta do Kanboard não conectada." | Falta usuário ou token nas configurações. | Preencha a conta do Kanboard e salve. |
| "O serviço está sem a CHAVE_MESTRA." | O segredo não existe ou foi criado com outro nome. | `npx wrangler secret list` deve mostrar `CHAVE_MESTRA`. Refaça a fase 3.5. |
| "A CHAVE_MESTRA do serviço tem o tamanho errado." | Foi colado algo além da chave. | Gere outra chave e envie só a primeira linha (fase 3.5). |
| "Erro interno do serviço (...)" | Outra falha; o motivo aparece entre parênteses. | Veja `npm run logs` enquanto repete a ação. |
| "N cronômetro(s) não pausaram." | O Kanboard recusou a pausa de algum requisito. | O serviço tenta de novo por 15 minutos. Se persistir, pause no Kanboard. |
| No popup: "Sem conexão com o serviço de modelos." | A extensão não alcançou `/v1/modelos`. | Os padrões já baixados continuam valendo. Confira o serviço e `SERVICE_URL`. |
| No popup: "O serviço devolveu modelos inválidos." | A publicação gravou algo fora do formato. | Rode `npm run modelos:publicar` de novo; o comando valida antes de gravar. |
| Workflow "Modelos da equipe" com ✗ na validação | `modelos/padroes.json` tem erro. | O log mostra cada problema (ex.: atalho repetido). Corrija no pull request. |
| Workflow com ✗ na publicação | Segredos do GitHub ausentes ou token sem permissão. | Confira as fases 5.2 e 5.3. |

---

## Arquivos

```
servidor/
  GUIA.md                 este guia
  wrangler.toml           configuração da Cloudflare (nome, cron, banco, variáveis)
  package.json            comandos (publicar, logs, banco, gerar-chave)
  migrations/             estrutura do banco D1 (pessoas, chaves, modelos)
  scripts/gerar-chave.mjs gera a CHAVE_MESTRA
  scripts/publicar-modelos.mjs  valida e publica modelos/padroes.json no banco
  src/index.js            rotas e agendamento
  src/pause.js            pausa dos cronômetros de uma pessoa
  src/kanboard.js         chamadas à API do Kanboard
  src/crypto.js           criptografia do token e hash das chaves

modelos/
  padroes.json            modelos padrão da equipe (fonte, editada pelo GitHub)
  schema.json             formato do arquivo (o editor aponta erros)
  LEIAME.md               como alterar um modelo

shared/core/              regras compartilhadas pela extensão e pelo serviço
  schedule.js             horário, fuso, "Iniciar/Encerrar expediente"
  kanboard.js             leitura do quadro, cronômetros, pausa pela API
  modelos.js              formato e validação dos modelos padrão
scripts/modelos.mjs       valida modelos/padroes.json (usado pelo GitHub)
.github/workflows/modelos.yml  valida nos pull requests e publica na main
shared/service-config.js  endereço do serviço usado pela extensão
service/cloud.js          lado da extensão: cadastro, sincronização, modelos pessoais, remoção
service/snippets.js       lado da extensão: modelos padrão (serviço ou cópia do pacote)
```
