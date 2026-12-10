/**
 * Visual do Kanboard: as telas que a extensão reorganiza, cada uma com os arquivos que injeta.
 * Sem acesso ao Chrome, para o service worker, as opções e o popup importarem o mesmo módulo.
 *
 * "Original" não injeta nada nessas telas (nem CSS): o Kanboard aparece como ele desenha.
 * Modelos de texto, controle de horas e Nova solicitação continuam valendo nos dois modos.
 */

export const VISUAL_KEY = "kanboardVisual";
export const KANBOARD_MATCH = "https://kanboard.sci.com.br/*";

/**
 * grupo: título sob o qual a tela aparece nas configurações;
 * opcoes: ajustes dentro da tela, cada um numa chave própria do storage.sync;
 * flag:  global que o script grava ao carregar (no mundo isolado da extensão);
 * marca: seletor presente quando o script já mexeu na página aberta.
 */
export const VISUAL_AREAS = [
  {
    id: "dicas",
    titulo: "Dicas ao passar o mouse",
    grupo: "Geral",
    descricao: "Explicação curta ao parar o mouse sobre botões, ícones, etiquetas e números, no visual da extensão. Itens sem explicação no Kanboard também ganham uma.",
    js: ["content/dica.js"],
    css: ["content/dica.css"],
    runAt: "document_start",
    flag: "__sktDica",
    marca: "[data-skt-dica]",
  },
  {
    id: "cabecalho",
    titulo: "Cabeçalho e sprints",
    grupo: "Sprint",
    descricao: "Troque de sprint pelo título ou com B / Ctrl+K, com as sprints agrupadas por time e busca. O selo SKT volta ao original.",
    js: ["content/cabecalho.js"],
    css: ["content/cabecalho.css"],
    runAt: "document_start",
    flag: "__sktCabecalho",
    marca: "header.skt-cab",
  },
  {
    id: "quadro",
    titulo: "Quadro",
    grupo: "Sprint",
    descricao: "Cada coluna rola sozinha, com atalhos para o topo e o fim. Navegue entre colunas pelo rodapé ou pelas setas do teclado.",
    js: ["content/quadro.js"],
    css: ["content/quadro.css"],
    runAt: "document_start",
    flag: "__sktQuadro",
    // ajustes dentro da tela: cada um com a própria chave no storage.sync (o script lê e acompanha)
    opcoes: [
      { chave: "sktQuadroRoda", titulo: "Rolar para os lados com a roda do mouse", descricao: "Girar a roda anda pelo quadro na horizontal. Dentro de uma coluna com mais cards, rola a coluna primeiro. Também no botão ao lado das visões, no quadro.", padrao: false },
    ],
    marca: "#board-container.skt-quadro-pronto",
  },
  {
    id: "cards",
    titulo: "Cards do quadro",
    grupo: "Sprint",
    descricao: "Cor da prioridade no card inteiro (só os urgentes ganham tom), equipe com a foto de cada função e a da etapa atual em destaque, horas em h/min, barra de progresso dos requisitos e etiquetas de prioridade com cor.",
    js: ["content/cards.js"],
    css: ["content/cards.css"],
    runAt: "document_start",
    flag: "__sktCards",
    marca: "#board .task-board[data-skt-card]",
  },
  {
    id: "resumo",
    titulo: "Resumo",
    grupo: "Card",
    descricao: "Índice das seções, horas em h/min e motivo do bloqueio no topo. Campos vazios ficam recolhidos.",
    js: ["content/resumo.js"],
    css: ["content/resumo.css"],
    flag: "__sktResumo",
    marca: "#task-summary[data-skt-resumo]",
  },
  {
    id: "menu",
    titulo: "Menu lateral",
    grupo: "Card",
    descricao: "Ícones nos itens, página atual destacada e Cancelar separado dos demais.",
    js: ["content/menu.js"],
    css: ["content/menu.css"],
    runAt: "document_start",
    flag: "__sktMenu",
    marca: '#task-view .sidebar[data-skt-menu]',
  },
  {
    id: "atividades",
    titulo: "Atividades",
    grupo: "Card",
    descricao: "Filtre por tipo e veja o histórico inteiro numa página, separado por dia.",
    js: ["content/atividades.js"],
    css: ["content/atividades.css"],
    flag: "__sktAtividades",
    marca: "[data-skt-ativ]",
  },
  {
    id: "teste",
    titulo: "Teste do requisito",
    grupo: "Requisitos",
    descricao: "Aprove, reprove ou inicie direto na linha do requisito. Ao reprovar, o motivo é obrigatório e o rascunho fica salvo.",
    js: ["content/teste.js"],
    css: ["content/teste.css"],
    flag: "__sktTeste",
    marca: ".skt-teste-acoes, #modal-box.skt-teste-box",
  },
  {
    id: "requisito",
    titulo: "Novo requisito",
    grupo: "Requisitos",
    descricao: "Formulário em tela cheia, com RF/RNF numerado e rascunho salvo.",
    js: ["content/requisito.js"],
    flag: "__sktRequisito",
    marca: "form[data-skt-req]",
  },
];

export const VISUAL_PADRAO = {
  otimizado: true,
  areas: Object.fromEntries(VISUAL_AREAS.map((a) => [a.id, true])),
};

/** Mescla o que foi salvo com o padrão. Telas novas chegam ligadas. */
export function normalizarVisual(salvo) {
  const areas = { ...VISUAL_PADRAO.areas };
  const s = salvo && typeof salvo === "object" ? salvo : {};
  if (s.areas && typeof s.areas === "object") {
    for (const id of Object.keys(areas)) if (typeof s.areas[id] === "boolean") areas[id] = s.areas[id];
  }
  return { otimizado: typeof s.otimizado === "boolean" ? s.otimizado : VISUAL_PADRAO.otimizado, areas };
}

/** Ids das telas que de fato recebem o visual da extensão. */
export function areasAtivas(cfg) {
  if (!cfg.otimizado) return new Set();
  return new Set(VISUAL_AREAS.filter((a) => cfg.areas[a.id]).map((a) => a.id));
}

/** Grupos das telas, na ordem em que aparecem nas configurações. */
export const VISUAL_GRUPOS = ["Geral", "Sprint", "Card", "Requisitos"];
