/**
 * Nomes das mensagens entre popup, opções, content scripts e service worker.
 *
 * Sem `export`: o content script do Chrome não aceita módulo. O manifest
 * carrega este arquivo como script clássico. O service worker e as páginas
 * importam o mesmo arquivo e leem `SKTMessage`.
 */
globalThis.SKTMessage = {
  optionsOpen: "options:open",
  snippetsSync: "snippets:sync",
  snippetsLog: "snippets:log",
  snippetsInsert: "snippets:insert",
  snippetsPrepareAssistant: "snippets:prepare-assistant",
  requestSubmit: "request:submit",
  requestOpen: "request:open",
  kanboardValidarConta: "kanboard:validar-conta",
  requestDescricaoCard: "request:descricao-card",
  monitorCheck: "monitor:check",
  monitorTest: "monitor:test",
  monitorProjects: "monitor:projects",
  monitorReset: "monitor:reset",
  monitorSnooze: "monitor:snooze",
  monitorPause: "monitor:pause",
  monitorDayPause: "monitor:day-pause",
  monitorDayResume: "monitor:day-resume",
  monitorWorkStart: "monitor:work-start",
  monitorWorkEnd: "monitor:work-end",
  monitorDismissPaused: "monitor:dismiss-paused",
  monitorResume: "monitor:resume",
  monitorOvertime: "monitor:overtime",
  monitorPauseNow: "monitor:pause-now",
  cloudStatus: "cloud:status",
  cloudDelete: "cloud:delete",
  backlogApi: "backlog:api",
  backlogKanboard: "backlog:kanboard",
  backlogOpen: "backlog:open",
  versaoEstado: "versao:estado",
  versaoAtualizar: "versao:atualizar",
  monitorReport: "monitor:report",
  monitorTestNotify: "monitor:testNotify",
  captchaFrame: "captcha:frame",
  asrWarmup: "asr:warmup",
  asrTranscribe: "asr:transcribe",
  intranetTest: "intranet:test",
  painelCredenciais: "painel:credenciais",
  painelLinkCard: "painel:link-card",
  painelTestar: "painel:testar",
  painelResumo: "painel:resumo",
};
