# Modelos padrão da equipe

`padroes.json` é a fonte dos modelos de texto da equipe (`:abrir`, `:aprovar`, `:reprovar`…). Toda alteração aprovada na branch `main` é validada e publicada no serviço da equipe. Em até 30 minutos, a extensão de todo mundo recebe a versão nova.

Os modelos que cada pessoa edita, oculta ou cria nas configurações da extensão **não** ficam aqui. Eles ficam no banco do serviço, separados por pessoa, e uma alteração neste arquivo não apaga a personalização de ninguém.

## Como alterar um modelo

1. No GitHub, abra `modelos/padroes.json` e clique no lápis (**Edit this file**).
2. Altere o modelo. Cada linha do texto é um item da lista `"texto"`:

   ```json
   {
     "id": "aprovacao-solicitacao",
     "atalho": ":aprovar",
     "nome": "Aprovação de Solicitação",
     "categoria": "Validação de teste",
     "descricao": "Registra o teste aprovado, com ambiente, acessos, validações e evidências.",
     "interativo": true,
     "texto": [
       "## CONTEXTUALIZAÇÃO DO TESTE",
       "- **Ambiente!:** [ ] Produção | [ ] Homologação"
     ]
   }
   ```

3. Em **Commit changes**, escolha **Create a new branch and start a pull request**. Alguém da equipe revisa.
4. Ao abrir o pull request, o GitHub valida o arquivo. Se aparecer um ✗, o detalhe do erro mostra o que corrigir (ex.: atalho repetido).
5. Depois do merge na `main`, a publicação no serviço é automática.

## Campos

| Campo | Obrigatório | O que é |
|---|---|---|
| `id` | sim | Identificador fixo, com letras minúsculas e hífen. **Não mude depois de publicado**: é o que liga o modelo às personalizações de cada pessoa. |
| `atalho` | sim | O que se digita no Kanboard. Começa com `:`. Não pode repetir. |
| `nome` | sim | Nome no popup e no menu do botão direito. |
| `texto` | sim | Conteúdo, uma linha por item. |
| `interativo` | não | `true` abre um formulário para preencher os campos antes de inserir. |
| `assinatura` | não | `false` insere o modelo sem a assinatura ao final. O padrão é com assinatura. |
| `categoria` | não | Agrupamento (ex.: "Validação de teste"). |
| `descricao` | não | Para que serve, em uma frase. |

## Marcações do texto (modelos interativos)

| No texto | No formulário |
|---|---|
| `- **Campo!:** ` | Campo obrigatório (o `!` não aparece no texto final) |
| `- **Campo:** ` | Campo opcional |
| `**Campo:** [ ] Opção A \| [ ] Opção B` | Escolha de uma opção (`[x]` deixa marcada) |
| `{{acessos}}` sozinho na linha | Lista de acessos (perfil e usuário) |
| `## TÍTULO!` seguido de `1. ` ou `- ` vazio | Lista de itens, um por linha (o `!` torna obrigatório) |

## Assinatura

A assinatura não é um modelo nem faz parte do texto. Ela é montada com nome, cargo e setor de **Configurações › Perfil e assinatura** e a data, e:

- entra ao final dos modelos que a incluem (campo `assinatura`, ligado por padrão; cada pessoa também liga ou desliga no editor);
- tem o atalho fixo `:ass`, que não pode ser usado por modelos.

Um `Atenciosamente, {{assinatura}}` no fim do texto é ignorado.

## Validar no seu computador

```
node scripts/modelos.mjs
```

O editor (VS Code) também aponta erros enquanto você digita, graças ao `schema.json`.
