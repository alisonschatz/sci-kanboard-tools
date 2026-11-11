# SCI Kanboard Tools

Extensão para Chrome/Edge (Manifest V3) de uso interno da SCI. Reúne três ferramentas do dia a dia no Kanboard:

| Ferramenta | O que faz |
|---|---|
| **Modelos de texto** | Digite um atalho (ex.: `:abrir`) em qualquer campo de texto para inserir um modelo pronto. Modelos guiados abrem um formulário com os campos a preencher. Também disponível pelo botão direito do mouse. |
| **Nova Solicitação SCI** | Botão no Kanboard (e no menu da extensão) que abre um formulário e registra a solicitação na Intranet, incluindo classificação, criticidade e status. |
| **Cronômetro** | Avisa quando um card seu está em andamento sem cronômetro, ou pausado com cronômetro rodando. Fora do expediente configurado (padrão 08:00–12:15 e 13:30–18:00, de segunda a sexta), pausa seus requisitos e lembra de retomá-los na volta. |

## Instalação

1. Acesse `chrome://extensions` (ou `edge://extensions`).
2. Ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione esta pasta.
4. A página de **Configurações** abre automaticamente. Preencha seu perfil e conecte sua conta do Kanboard (usuário + token da API, gerado em *Meu perfil › API*).

Ao atualizar a partir do kan2sci, remova a extensão antiga e o Card Guard antes de carregar esta versão, para não receber avisos em dobro.

## Estrutura

```
manifest.json
background.js               Service worker (módulo): registra os serviços abaixo
service/
  snippets.js               Sincronização dos modelos e menu de contexto
  request.js                Preenchimento automático da Solicitação SCI na Intranet
  monitor/
    index.js                Verificação periódica, notificações e pausa automática
    api.js                  Cliente JSON-RPC do Kanboard
    kanboard.js             Leitura de quadros, requisitos e cronômetros
    logic.js                Regras de aviso e pausa (funções puras)
    cache.js, config.js     Cache local e configurações padrão
content/
  content.js                Detecta atalhos e insere os modelos
  content-assistant.js      Formulário guiado dos modelos interativos
  kanboard-request.js/.css  Botão e formulário de Nova Solicitação SCI no Kanboard
popup/                      Menu da extensão (modelos e status do cronômetro)
options/                    Página de configurações
lib/
  utils.js, yaml-parser.js  Leitura e preenchimento dos modelos
  ui.js, ui.css             Base visual compartilhada
  vendor/sweetalert2.*      Diálogos e avisos (SweetAlert2 11.14.5, licença MIT)
data/snippets.yml           Modelos usados no modo desenvolvedor
```

## Formato dos modelos (`snippets.yml`)

```yaml
- trigger: ":abrir"
  name: "Abertura de Solicitação"
  interactive: true
  replace: |
    ## CONTEXTUALIZAÇÃO DO REQUISITO
    - **URL!:** https://
```

- `trigger`: atalho digitado.
- `name`: nome exibido no menu.
- `interactive`: `true` abre o formulário guiado; `false` insere o texto direto.
- `replace`: texto do modelo. Aceita `{{current_date}}`, `{{user_name}}`, `{{user_role}}`, `{{user_sector}}` e `{{assinatura}}`.

| Padrão no modelo | Campo no formulário |
|---|---|
| `- **Rótulo:** valor` | Linha |
| `- Rótulo: ` | Linha |
| `**Rótulo:** [ ] A \| [ ] B` | Escolha única |
| `1. ` (sob um título) | Lista numerada, um item por linha |
| `- ` vazio (sob um título) | Lista de itens |
| `{{acessos}}` | Lista de acessos (rótulo = negrito acima) |

Um `!` antes do fechamento do rótulo (`**URL!:**`) ou no fim do título (`## COMO REPRODUZIR!`) torna o campo obrigatório. Uma seção `## Evidências` exibe o lembrete de anexar prints ou vídeo.

## Configurações técnicas

- **Fonte dos modelos:** `service/snippets.js` → `SOURCE_URL` (arquivo local em modo desenvolvedor, GitHub em produção).
- **Formulário da Intranet:** `service/request.js` → `KANBOARD_REQUEST_FORM_URL`.
- **Colunas acompanhadas pelo cronômetro:** `service/monitor/config.js` (`workingColumnPattern` e `pausedColumnPattern`).

## Permissões

| Permissão | Uso |
|---|---|
| `storage` | Perfil, modelos, configurações e cache local |
| `alarms` | Atualização dos modelos e verificação do cronômetro |
| `contextMenus` | Inserir modelos pelo botão direito |
| `notifications` | Avisos do cronômetro |
| `scripting`, `tabs` | Preencher a Solicitação SCI na Intranet |
| Hosts `kanboard.sci.com.br`, `s1991.com.br`, `raw.githubusercontent.com` | Kanboard, Intranet e fonte dos modelos |
