/**
 * Aviso de versão nas páginas da extensão (popup, configurações, backlog).
 *  - Versão nova disponível: faixa discreta no topo, com "Atualizar agora".
 *  - Versão abaixo da mínima: tela "Atualização necessária" por cima da página.
 * Script clássico: incluir depois de messages.js.
 */
(function () {
  const Message = globalThis.SKTMessage;
  const DISPENSADA = 'skt-versao-dispensada';
  let ultimo = '';

  const css = `
.skt-ver-bar { position: relative; z-index: 90; display: flex; align-items: center; gap: 10px; padding: 7px 14px; background: #eef3fb; border-bottom: 1px solid #d6e0f0; color: #2a3652; font: 500 12.5px/1.4 'Segoe UI', -apple-system, Roboto, Arial, sans-serif; }
.skt-ver-bar strong { font-weight: 700; }
.skt-ver-bar .skt-ver-grow { flex: 1; min-width: 0; }
.skt-ver-btn { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border: 0; border-radius: 6px; background: #38486c; color: #fff; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }
.skt-ver-btn:hover:not(:disabled) { background: #2a3652; }
.skt-ver-btn:disabled { opacity: .75; cursor: progress; }
.skt-ver-x { display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 5px; background: none; color: #64708a; cursor: pointer; font-size: 16px; line-height: 1; }
.skt-ver-x:hover { background: #dfe7f4; color: #1f2a44; }
.skt-ver-msg { color: #4d5a76; font-weight: 500; }
.skt-ver-spin { width: 12px; height: 12px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: skt-ver-spin .7s linear infinite; }
@keyframes skt-ver-spin { to { transform: rotate(360deg); } }
.skt-ver-overlay { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; padding: 20px; background: rgba(15, 23, 42, .55); font: 13.5px/1.5 'Segoe UI', -apple-system, Roboto, Arial, sans-serif; color: #1f2a44; }
.skt-ver-card { width: min(420px, 100%); padding: 24px; border-radius: 12px; background: #fff; box-shadow: 0 20px 50px rgba(15, 23, 42, .25); text-align: center; }
.skt-ver-card h2 { margin: 10px 0 6px; font-size: 17px; }
.skt-ver-card p { margin: 0 0 16px; color: #4d5a76; }
.skt-ver-card .skt-ver-btn { padding: 9px 18px; font-size: 13.5px; }
.skt-ver-card .skt-ver-msg { display: block; margin-top: 10px; font-size: 12.5px; }
.skt-ver-ico { display: inline-grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: #fff4e2; color: #b45309; }
`;

  function estilo() {
    if (document.getElementById('skt-ver-css')) return;
    const s = document.createElement('style');
    s.id = 'skt-ver-css';
    s.textContent = css;
    document.head.appendChild(s);
  }

  const send = (action) => chrome.runtime.sendMessage({ action }).catch(() => null);

  const TEXTO = {
    reiniciando: 'Reiniciando a extensão…',
    baixando: 'Baixando a versão nova. A extensão reinicia sozinha em instantes.',
    aguarde: 'A loja pediu um intervalo entre verificações. Tente de novo em alguns minutos.',
    'sem-atualizacao': 'A loja ainda não liberou a versão nova para este navegador. Ela chega sozinha em algumas horas.',
    manual: 'Neste navegador a extensão roda de uma pasta: baixe a versão nova no site da extensão, troque a pasta e recarregue em about:debugging.',
    erro: 'Não foi possível atualizar agora.',
  };

  async function atualizar(btn, msgEl) {
    btn.disabled = true;
    const html = btn.innerHTML;
    btn.innerHTML = '<span class="skt-ver-spin" aria-hidden="true"></span>Atualizando…';
    const r = await send(Message.versaoAtualizar);
    const status = r?.status || 'erro';
    msgEl.textContent = TEXTO[status] || TEXTO.erro;
    msgEl.hidden = false;
    if (status !== 'reiniciando' && status !== 'baixando') {
      btn.disabled = false;
      btn.innerHTML = html;
    }
  }

  function limpar() {
    document.querySelectorAll('.skt-ver-bar, .skt-ver-overlay').forEach((el) => el.remove());
  }

  function render(e) {
    const chave = JSON.stringify(e);
    if (chave === ultimo) return;
    ultimo = chave;
    limpar();
    if (!e) return;
    estilo();

    if (e.obrigatoria) {
      const alvo = e.minima || e.nova;
      const el = document.createElement('div');
      el.className = 'skt-ver-overlay';
      el.setAttribute('role', 'alertdialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'skt-ver-title');
      el.innerHTML = `<div class="skt-ver-card">
          <span class="skt-ver-ico"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg></span>
          <h2 id="skt-ver-title">Atualização necessária</h2>
          <p>A versão ${e.atual} não é mais aceita pelo serviço da equipe${alvo ? `. A versão ${alvo} ou mais nova volta a funcionar normalmente` : ''}.</p>
          ${e.manual ? '' : '<button type="button" class="skt-ver-btn" data-ver="atualizar">Atualizar agora</button>'}
          <span class="skt-ver-msg" ${e.manual ? '' : 'hidden'}>${e.manual ? TEXTO.manual : ''}</span>
        </div>`;
      document.body.appendChild(el);
      const btn = el.querySelector('[data-ver="atualizar"]');
      btn?.addEventListener('click', () => atualizar(btn, el.querySelector('.skt-ver-msg')));
      btn?.focus();
      return;
    }

    if (e.nova && localStorage.getItem(DISPENSADA) !== e.nova) {
      const el = document.createElement('div');
      el.className = 'skt-ver-bar';
      el.setAttribute('role', 'status');
      el.innerHTML = `<span class="skt-ver-grow"><strong>Versão ${e.nova} disponível.</strong> <span class="skt-ver-msg">Você está na ${e.atual}.</span></span>
        ${e.manual ? '' : `<button type="button" class="skt-ver-btn" data-ver="atualizar">${e.pronta ? 'Reiniciar e atualizar' : 'Atualizar agora'}</button>`}
        <button type="button" class="skt-ver-x" data-ver="fechar" title="Dispensar este aviso" aria-label="Dispensar este aviso">×</button>`;
      document.body.prepend(el);
      const msg = el.querySelector('.skt-ver-msg');
      if (e.manual) msg.textContent = 'Baixe a versão nova no site da extensão e troque a pasta.';
      el.querySelector('[data-ver="atualizar"]')?.addEventListener('click', (ev) => atualizar(ev.currentTarget, msg));
      el.querySelector('[data-ver="fechar"]').addEventListener('click', () => {
        localStorage.setItem(DISPENSADA, e.nova);
        el.remove();
      });
    }
  }

  async function verificar() {
    render(await send(Message.versaoEstado));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', verificar);
  else verificar();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.versao) verificar();
  });
})();
