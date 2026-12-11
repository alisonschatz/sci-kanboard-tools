/**
 * Visual do Kanboard: as telas que a extensão reorganiza, cada uma com os arquivos que injeta.
 * Sem acesso ao Chrome, para o service worker, as opções e o popup importarem o mesmo módulo.
 *
 * "Original" não injeta nada nessas telas (nem CSS): o Kanboard aparece como ele desenha.
 * Modelos de texto, controle de horas e Nova solicitação continuam valendo nos dois modos.
 */

// "2": desde a 7.1 o visual começa desligado para todos — instalação nova e quem já tinha (a chave
// antiga, com o visual ligado, é ignorada e apagada). Só liga pelas configurações (⋯ › Visual do Kanboard).
export const VISUAL_KEY = "kanboardVisual2";
export const VISUAL_KEY_ANTIGA = "kanboardVisual";
export const KANBOARD_MATCH = "https://kanboard.sci.com.br/*";
export const KANBOARD_HML_MATCH = "https://kanboard-hml.sci.com.br/*";
// Produção e homologação recebem as mesmas telas.
export const KANBOARD_MATCHES = [KANBOARD_MATCH, KANBOARD_HML_MATCH];

/**
 * modulo: "board" ou "card" (como aparece nas configurações), ou "laboratorio" (recurso em teste);
 * oculta: não aparece no popup nem nas contagens, começa desligada e só é ligada no laboratório das configurações;
 * opcoes: ajustes dentro da tela, cada um numa chave própria do storage.sync;
 * flag:  global que o script grava ao carregar (no mundo isolado da extensão);
 * marca: seletor presente quando o script já mexeu na página aberta.
 */
export const VISUAL_AREAS = [
  {
    id: "dicas",
    titulo: "Dicas ao passar o mouse",
    modulo: "board",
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
    modulo: "board",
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
    modulo: "board",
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
    modulo: "laboratorio",
    oculta: true,
    descricao: "Cor da prioridade no card inteiro, idade em faixa com a fase, complexidade em pontos, equipe com a foto de cada função, horas em h/min e barra de progresso.",
    js: ["content/cards.js"],
    css: ["content/cards.css"],
    runAt: "document_start",
    flag: "__sktCards",
    marca: "#board .task-board[data-skt-card]",
  },
  {
    id: "cronograma",
    titulo: "Cronograma das épicas",
    modulo: "board",
    descricao: "No quadro de épicas, o botão Cronograma mostra as filhas de cada épica numa linha do tempo, semana a semana.",
    js: ["content/cronograma.js"],
    css: ["content/cronograma.css"],
    flag: "__sktCronograma",
    marca: ".skt-crono-botao",
  },
  {
    id: "resumo",
    titulo: "Resumo",
    modulo: "card",
    descricao: "Índice das seções e horas em h/min. Campos vazios ficam recolhidos.",
    js: ["content/resumo.js"],
    css: ["content/resumo.css"],
    flag: "__sktResumo",
    marca: "#task-summary[data-skt-resumo]",
  },
  {
    id: "menu",
    titulo: "Menu lateral",
    modulo: "card",
    descricao: "Ícones nos itens, página atual destacada, Cancelar separado dos demais e Mover para coluna sem voltar ao quadro. Editar, Mover, Liberar e Cancelar mostram o que vai acontecer antes de confirmar.",
    js: ["content/menu.js", "content/mover.js", "content/janelas.js"],
    css: ["content/menu.css", "content/mover.css", "content/janelas.css"],
    runAt: "document_start",
    flag: "__sktMenu",
    marca: '#task-view .sidebar[data-skt-menu]',
  },
  {
    id: "atividades",
    titulo: "Atividades",
    modulo: "card",
    descricao: "Filtre por tipo e veja o histórico inteiro numa página, separado por dia.",
    js: ["content/atividades.js"],
    css: ["content/atividades.css"],
    flag: "__sktAtividades",
    marca: "[data-skt-ativ]",
  },
  {
    id: "teste",
    titulo: "Teste do requisito",
    modulo: "card",
    descricao: "Aprove, reprove ou inicie direto na linha do requisito. Ao reprovar, o motivo é obrigatório e o rascunho fica salvo.",
    js: ["content/teste.js"],
    css: ["content/teste.css"],
    flag: "__sktTeste",
    marca: ".skt-teste-acoes, #modal-box.skt-teste-box",
  },
  {
    id: "requisito",
    titulo: "Novo requisito",
    modulo: "card",
    descricao: "Formulário em tela cheia, com RF/RNF numerado e rascunho salvo.",
    js: ["content/requisito.js"],
    flag: "__sktRequisito",
    marca: "form[data-skt-req]",
  },
];

export const VISUAL_PADRAO = {
  otimizado: false,
  areas: Object.fromEntries(VISUAL_AREAS.map((a) => [a.id, false])),
};

/** Mescla o que foi salvo com o padrão (tudo desligado). */
export function normalizarVisual(salvo) {
  const areas = { ...VISUAL_PADRAO.areas };
  const s = salvo && typeof salvo === "object" ? salvo : {};
  if (s.areas && typeof s.areas === "object") {
    for (const id of Object.keys(areas)) if (typeof s.areas[id] === "boolean") areas[id] = s.areas[id];
    // tela nova (ainda sem valor salvo) segue o módulo dela: quem já tem o módulo ligado ganha a tela junto
    for (const a of VISUAL_AREAS) {
      if (a.oculta || typeof s.areas[a.id] === "boolean") continue;
      areas[a.id] = VISUAL_AREAS.some((b) => b.modulo === a.modulo && b.id !== a.id && !b.oculta && s.areas[b.id] === true);
    }
  }
  return { otimizado: typeof s.otimizado === "boolean" ? s.otimizado : VISUAL_PADRAO.otimizado, areas };
}

/** Ids das telas que de fato recebem o visual da extensão. */
export function areasAtivas(cfg) {
  if (!cfg.otimizado) return new Set();
  return new Set(VISUAL_AREAS.filter((a) => cfg.areas[a.id]).map((a) => a.id));
}

/** Módulos das configurações, na ordem em que aparecem. */
export const VISUAL_MODULOS = [
  { id: "board", titulo: "Módulo Board", descricao: "O quadro e o que fica em volta dele: cabeçalho, sprints, colunas e dicas." },
  { id: "card", titulo: "Módulo Card", descricao: "As telas de dentro do card: resumo, menu, atividades e requisitos." },
];

/** Telas que aparecem no popup e nas contagens (as ocultas ficam só no laboratório das configurações). */
export const VISUAL_VISIVEIS = VISUAL_AREAS.filter((a) => !a.oculta);
