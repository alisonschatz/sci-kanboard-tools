/**
 * Resolvedor de reCAPTCHA v2 (checkbox): roda DENTRO dos iframes do reCAPTCHA
 * (anchor = checkbox, bframe = desafio). Só responde a comandos do service
 * worker (service/captcha-solver.js); não faz nada por conta própria.
 *
 * Script clássico (content script não aceita módulo). Depende de
 * shared/messages.js carregado antes no manifest.
 */
(function () {
  'use strict';

  const Message = globalThis.SKTMessage;
  const path = location.pathname;
  const ROLE = /\/anchor$/.test(path) ? 'anchor' : /\/bframe$/.test(path) ? 'challenge' : 'other';
  if (ROLE === 'other') return;

  const POLL_MS = 120;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = fn();
      if (value) return value;
      await sleep(POLL_MS);
    }
    return null;
  }

  function humanClick(el) {
    const rect = el.getBoundingClientRect();
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
      button: 0,
    };
    for (const type of ['pointerover', 'pointerdown', 'pointerup']) {
      el.dispatchEvent(new PointerEvent(type, opts));
    }
    for (const type of ['mouseover', 'mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, opts));
    }
  }

  // ── Anchor (checkbox) ─────────────────────────────────────────────────
  function anchorEl() {
    return document.querySelector('#recaptcha-anchor');
  }

  function anchorChecked() {
    const el = anchorEl();
    return !!el && (
      el.getAttribute('aria-checked') === 'true' ||
      el.classList.contains('recaptcha-checkbox-checked')
    );
  }

  // ── Challenge (bframe) ────────────────────────────────────────────────
  function challengeBlocked() {
    if (document.querySelector('.rc-doscaptcha-header, #rc-doscaptcha')) return true;
    return /automated queries|consultas automatizadas/i.test(document.body?.innerText || '');
  }

  function challengeOpen() {
    // O iframe do desafio nasce com ~1px de altura e cresce quando o desafio abre.
    return window.innerHeight > 40 && !!document.querySelector('.rc-imageselect-desc, #recaptcha-audio-button, .rc-audiochallenge-tdownload-link');
  }

  function audioButton() {
    const btn = document.querySelector('#recaptcha-audio-button');
    if (!btn) return null;
    const disabled = btn.disabled || (btn.className || '').includes('rc-button-disabled');
    return disabled ? null : btn;
  }

  function audioLink() {
    const a = document.querySelector('.rc-audiochallenge-tdownload-link');
    const href = a?.getAttribute('href');
    return href ? new URL(href, location.href).href : null;
  }

  // ── Comandos ──────────────────────────────────────────────────────────
  const commands = {
    state() {
      if (ROLE === 'anchor') {
        return { role: ROLE, present: !!anchorEl(), checked: anchorChecked() };
      }
      return {
        role: ROLE,
        open: challengeOpen(),
        blocked: challengeBlocked(),
        audioReady: !!audioButton(),
        hasLink: !!audioLink(),
      };
    },

    async clickCheckbox() {
      if (ROLE !== 'anchor') return { ok: false, error: 'wrong-frame' };
      const el = await waitFor(anchorEl, 6000);
      if (!el) return { ok: false, error: 'no-checkbox' };
      humanClick(el);
      return { ok: true };
    },

    async switchAudio() {
      if (ROLE !== 'challenge') return { ok: false, error: 'wrong-frame' };
      if (challengeBlocked()) return { ok: false, error: 'blocked' };
      const btn = await waitFor(audioButton, 8000);
      if (!btn) return { ok: false, error: 'no-audio-button' };
      humanClick(btn);
      return { ok: true };
    },

    async audioLink() {
      if (ROLE !== 'challenge') return { ok: false, error: 'wrong-frame' };
      if (challengeBlocked()) return { ok: false, error: 'blocked' };
      const href = await waitFor(audioLink, 8000);
      return href ? { ok: true, href } : { ok: false, error: 'no-audio-link' };
    },

    async submitAnswer({ text }) {
      if (ROLE !== 'challenge') return { ok: false, error: 'wrong-frame' };
      const input = await waitFor(() => document.querySelector('#audio-response'), 6000);
      if (!input) return { ok: false, error: 'no-response-input' };
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const verify = document.querySelector('#recaptcha-verify-button');
      if (verify && !verify.disabled) {
        humanClick(verify);
      } else {
        for (const type of ['keydown', 'keypress', 'keyup']) {
          input.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, which: 13 }));
        }
      }
      return { ok: true };
    },
  };

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.action !== Message.captchaFrame) return false;
    const handler = commands[msg.command];
    if (!handler) return false;
    Promise.resolve(handler(msg)).then(
      (result) => sendResponse(result),
      (error) => sendResponse({ ok: false, error: String(error?.message || error) }),
    );
    return true;
  });
})();
