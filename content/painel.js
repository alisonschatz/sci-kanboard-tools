/**
 * Ponte com o painel de erros SQL (mesma aba, via window.postMessage).
 * - criar-solicitacao: abre a Nova solicitação preenchida com o erro e devolve o link do card;
 * - entrar: abre a sessão do painel com o login salvo nas Configurações.
 * A senha só passa pelo content script e vai direto ao /api/entrar desta origem.
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;
  const FONTE_PAINEL = 'painel-erros-sql';
  const FONTE_EXTENSAO = 'sci-kanboard-tools';
  const VERSAO = chrome.runtime.getManifest().version;

  /** Backlog da Nova solicitação pelo projeto do painel. */
  const BACKLOG_POR_PROJETO = { rhnet: '43', sciweb: '216' };
  const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  function backlogDe(projeto) {
    const porId = BACKLOG_POR_PROJETO[normal(projeto?.id)];
    if (porId) return porId;
    const nome = normal(projeto?.nome);
    if (nome.includes('rhnet')) return '43';
    if (nome.includes('sciweb')) return '216';
    return '';
  }

  const responder = (id, tipo, dados = {}) =>
    window.postMessage({ fonte: FONTE_EXTENSAO, tipo, id, ...dados }, location.origin);

  const anunciar = () => responder(undefined, 'pronta', { versao: VERSAO });

  async function enviarAoServico(msg) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (e) {
      return { ok: false, erro: 'A extensão foi atualizada. Recarregue a página do painel.' };
    }
  }

  async function criarSolicitacao(id, pedido) {
    const Request = globalThis.SKTRequest;
    if (!Request) return responder(id, 'falhou', { mensagem: 'O formulário da extensão não carregou nesta página. Recarregue o painel.' });
    if (Request.isOpen()) return responder(id, 'falhou', { mensagem: 'O formulário da Nova solicitação já está aberto.' });
    if (!(await Request.garantirConta())) return responder(id, 'cancelada');
    const sistemaId = backlogDe(pedido?.projeto);
    const abriu = Request.open({
      sistemaId,
      origem: 'Do painel de erros SQL',
      // tipo, classificação, criticidade e status vêm dos padrões do formulário
      valores: {
        titulo: String(pedido?.titulo || '').slice(0, 150),
        descricao: String(pedido?.descricao || '')
      },
      onSubmit: () => responder(id, 'etapa', { etapa: 'enviando' }),
      onCancel: () => responder(id, 'cancelada'),
      onDone: async (res) => {
        if (!res?.solicitacaoId) {
          responder(id, 'falhou', { mensagem: 'A solicitação foi criada, mas a Intranet não informou o número. Confira na Intranet e cole o link do card.' });
          return;
        }
        const titulo = res.payload?.titulo || '';
        responder(id, 'etapa', { etapa: 'conferindo' });
        const link = await enviarAoServico({
          action: Message.painelLinkCard,
          solicitacaoId: res.solicitacaoId, titulo, sistemaId: res.payload?.sistemaId || sistemaId
        });
        responder(id, 'criada', {
          solicitacaoId: String(res.solicitacaoId),
          link: link?.link || '',
          conferido: !!link?.conferido,
          etapaManual: !!res.manualStep2
        });
      }
    });
    if (abriu) responder(id, 'etapa', { etapa: 'formulario' });
    else responder(id, 'falhou', { mensagem: 'O formulário da Nova solicitação já está aberto.' });
  }

  async function entrar(id) {
    const r = await enviarAoServico({ action: Message.painelCredenciais });
    if (!r?.ok || !r.usuario) return responder(id, 'sessao', { ok: false });
    try {
      const resp = await fetch('/api/entrar', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Painel': '1' },
        body: JSON.stringify({ usuario: r.usuario, senha: r.senha })
      });
      responder(id, 'sessao', { ok: resp.ok });
    } catch (e) {
      responder(id, 'sessao', { ok: false });
    }
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data;
    if (!d || d.fonte !== FONTE_PAINEL || typeof d.tipo !== 'string') return;
    if (d.tipo === 'ping') anunciar();
    else if (d.tipo === 'criar-solicitacao') criarSolicitacao(d.id, d.pedido);
    else if (d.tipo === 'entrar') entrar(d.id);
  });

  document.documentElement.dataset.sciKanboardTools = VERSAO;
  anunciar();
})();
