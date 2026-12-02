# SCI Kanboard Tools

Extensão de Chrome e Edge (Manifest V3) para o Kanboard da SCI. Insere modelos de texto, abre Solicitação SCI na Intranet e avisa sobre o cronômetro dos cards.

## Rodar

1. Abra `chrome://extensions` ou `edge://extensions`.
2. Ative o **Modo do desenvolvedor**.
3. Em **Carregar sem compactação**, selecione esta pasta.
4. Na página de configurações que abrir, preencha o perfil e o token da API do Kanboard (*Meu perfil › API*).

Em desenvolvimento, os padrões da equipe vêm de `assets/data/snippets.yml`. Em **Configurações › Modelos de texto** cada pessoa edita, oculta ou cria os seus. Isso fica salvo só no navegador; atualizar os padrões não apaga essas alterações.

## Pastas

```
background.js    registra modelos, solicitação e cronômetro
shared/          código usado por mais de uma parte
service/         sincronização, Intranet e cronômetro
content/         o que roda nas páginas
popup/           menu da extensão
options/         configurações
assets/          ícones e snippets.yml
site/            página de download e privacidade
```
