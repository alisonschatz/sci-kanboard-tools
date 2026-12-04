# SCI Kanboard Tools

Extensão para o Kanboard da SCI (Manifest V3). Insere modelos de texto, abre Solicitação SCI na Intranet e avisa sobre o cronômetro dos cards.

Publicada na **Chrome Web Store** como ferramenta interna. A mesma pasta também instala no **Firefox**, sem build.

## Rodar no Chrome ou no Edge

1. Abra `chrome://extensions` ou `edge://extensions`.
2. Ative o **Modo do desenvolvedor**.
3. Em **Carregar sem compactação**, selecione esta pasta.
4. Na página de configurações que abrir, preencha o perfil e o token da API do Kanboard (*Meu perfil › API*).

## Rodar no Firefox

1. Abra `about:debugging#/runtime/this-firefox`.
2. Clique em **Carregar extensão temporária** e escolha o `manifest.json` desta pasta.
3. Se o Firefox pedir, permita o acesso aos sites. Sem ele, o popup mostra "Acesso aos sites desativado".

O Firefox remove extensões temporárias ao fechar. Para deixar instalada de vez, use o Firefox Developer Edition ou ESR com `xpinstall.signatures.required` desligado em `about:config`.

O aviso "Permissão inválida: offscreen" no Firefox é esperado: essa permissão é do Chrome e o Firefox só ignora.

## Gerar o pacote da Chrome Web Store

Precisa do Node 18 ou mais novo.

```
npm run build
```

Cria `dist/sci-kanboard-tools-<versão>.zip`, com só os arquivos da extensão (sem site, scripts e documentação). A versão vem do `manifest.json`. O workflow **Empacotar para a Chrome Web Store** faz o mesmo no GitHub ao criar uma tag `v<versão>`.

## Diferenças entre os navegadores

| | Chrome e Edge | Firefox |
|---|---|---|
| Fundo | service worker | página de fundo (o Firefox lê `background.scripts`) |
| Resolver o reCAPTCHA da Intranet | automático (documento offscreen + Vosk) | manual: a aba da Intranet abre para você entrar |
| Botão "Silenciar" na notificação | sim | não (silencie pelo popup) |
| Acesso aos sites | concedido na instalação | a pessoa pode negar; o popup e as configurações pedem de novo |

No código, essas diferenças ficam só em `shared/platform.js`, por detecção de recurso (`SKTPlatform.features`). No `manifest.json`, `background.scripts` e `browser_specific_settings` existem só para o Firefox; o Chrome ignora e o build tira do pacote da loja.

## Modelos de texto

Os padrões da equipe ficam em **`modelos/padroes.json`** e são alterados por pull request no GitHub (passo a passo em [modelos/LEIAME.md](modelos/LEIAME.md)). Cada alteração é validada e publicada no serviço da equipe, e a extensão baixa a versão nova. Sem serviço, a extensão usa a cópia do arquivo que vai no pacote.

Em **Configurações › Modelos de texto**, cada pessoa edita, oculta ou cria os seus. Com o serviço conectado, eles ficam iguais em todos os navegadores da pessoa; atualizar os padrões não apaga essas alterações.

Para validar o arquivo: `node scripts/modelos.mjs`.

## Pausa com o navegador fechado (serviço na Cloudflare)

A pasta `servidor/` tem um serviço gratuito na Cloudflare que pausa os cronômetros no fim de cada período mesmo com o navegador fechado, serve os modelos padrão e guarda os modelos pessoais. A extensão funciona sem ele; a opção só aparece depois que o endereço do serviço é preenchido em `shared/service-config.js`.

Passo a passo de publicação, operação e segurança: **[servidor/GUIA.md](servidor/GUIA.md)**.

## Pastas

```
background.js    ponto de entrada do fundo: registra modelos, solicitação, cronômetro e serviço
shared/          código usado por mais de uma parte (mensagens, plataforma, UI, cripto)
shared/core/     regras de horário e de pausa, usadas pela extensão e pelo serviço
service/         lógica do fundo: sincronização, Intranet, cronômetro, captcha, serviço (cloud.js)
content/         o que roda nas páginas (Kanboard, campos de texto, reCAPTCHA)
offscreen/       transcrição de áudio do reCAPTCHA (só Chrome)
popup/           menu da extensão
options/         configurações
assets/          ícones, modelo Vosk e snippets.yml (legado, para versões até a 4.6.0)
modelos/         modelos padrão da equipe (padroes.json), formato e guia de edição
servidor/        serviço na Cloudflare (Worker + D1) e o guia de implementação
scripts/         build do pacote da Chrome Web Store
site/            página de download e privacidade (GitHub Pages)
loja/            textos e imagens da Chrome Web Store
```
