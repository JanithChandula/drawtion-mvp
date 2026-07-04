// JotLayer content script.
//
// The drawing surface is now a hosted Excalidraw board embedded as a native
// Notion `/embed` block. This script only:
//   1. gates on Google sign-in (login prompt),
//   2. shows a single floating toolbar button on Notion pages,
//   3. on click, creates a board (via the background worker) and drops a Notion
//      embed block pointing at the hosted editor.
// All drawing/persistence happens inside the embedded iframe + Supabase.

class Drawtion {
  constructor() {
    this.currentPageUrl = window.location.href;
    this.fab = null;
    this.loginOverlay = null;
    this.loginPrompt = null;
    this.inserting = false;
    this.supabaseHelper = new window.SupabaseHelper();
    this.init();
  }

  log(...args) {
    if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) console.log('[JotLayer]', ...args);
  }

  warn(...args) {
    if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) console.warn('[JotLayer]', ...args);
  }

  get embedAppUrl() {
    // EMBED_APP_URL is a global from config.js (loaded before this script).
    return (typeof EMBED_APP_URL !== 'undefined' && EMBED_APP_URL) || '';
  }

  async init() {
    // Wait for the session to load from chrome.storage (retry with backoff).
    let isAuthenticated = false;
    for (let i = 0; i < 3; i++) {
      isAuthenticated = await this.supabaseHelper.checkAuthStatus();
      if (isAuthenticated) break;
      if (i < 2) await new Promise((r) => setTimeout(r, 100 * (i + 1)));
    }

    if (!isAuthenticated) {
      this.showLoginPrompt();
      return;
    }

    this.createToolbar();
    this.setupMessageListener();
    this.observeUrlChanges();
  }

  // ---------------------------------------------------------------------------
  // Toolbar (single button)
  // ---------------------------------------------------------------------------

  createToolbar() {
    if (this.fab && document.body.contains(this.fab)) return;

    const fab = document.createElement('button');
    fab.className = 'drawtion-fab';
    fab.title = 'Insert a JotLayer drawing board';
    fab.setAttribute('aria-label', 'Insert a JotLayer drawing board');
    fab.innerHTML = `
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
           stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 19l7-7 3 3-7 7-3-3z"></path>
        <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path>
        <path d="M2 2l7.586 7.586"></path>
        <circle cx="11" cy="11" r="2"></circle>
      </svg>`;

    fab.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.insertBoard();
    });

    document.body.appendChild(fab);
    this.fab = fab;
    this.setupFabDrag(fab);
  }

  setupFabDrag(fab) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let originRight = 0;
    let originBottom = 0;

    fab.addEventListener('pointerdown', (e) => {
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = fab.getBoundingClientRect();
      originRight = window.innerWidth - rect.right;
      originBottom = window.innerHeight - rect.bottom;
      fab.setPointerCapture(e.pointerId);
    });

    fab.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      fab.style.right = `${Math.max(8, originRight - dx)}px`;
      fab.style.bottom = `${Math.max(8, originBottom - dy)}px`;
    });

    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      try { fab.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    fab.addEventListener('pointerup', end);
    fab.addEventListener('lostpointercapture', end);

    // Suppress the click that follows a drag.
    fab.addEventListener('click', (e) => {
      if (moved) {
        e.preventDefault();
        e.stopImmediatePropagation();
        moved = false;
      }
    }, true);
  }

  // ---------------------------------------------------------------------------
  // Board creation + Notion embed insertion
  // ---------------------------------------------------------------------------

  async insertBoard() {
    if (this.inserting) return;
    if (!this.embedAppUrl) {
      this.showToast('JotLayer is not configured (missing app URL).', true);
      return;
    }
    this.inserting = true;
    this.setFabBusy(true);

    try {
      const res = await this.supabaseHelper.createBoard(this.currentPageUrl);

      if (!res || !res.success) {
        if (res && res.reason === 'limit') {
          this.showUpgradePrompt(res);
        } else if (res && res.reason === 'auth') {
          this.showLoginPrompt();
        } else {
          this.showToast('Could not create board. Please try again.', true);
        }
        return;
      }

      const embedUrl = `${this.embedAppUrl}/b/${res.boardId}#k=${res.editToken}`;
      await this.insertEmbedBlock(embedUrl);
    } catch (e) {
      this.warn('insertBoard failed', e);
      this.showToast('Could not insert board. Please try again.', true);
    } finally {
      this.inserting = false;
      this.setFabBusy(false);
    }
  }

  setFabBusy(busy) {
    if (!this.fab) return;
    this.fab.classList.toggle('drawtion-fab--busy', busy);
    this.fab.disabled = busy;
  }

  // Drive Notion's /embed slash menu to drop the board. Falls back to copying the
  // URL to the clipboard if Notion's (undocumented) DOM doesn't cooperate.
  async insertEmbedBlock(url) {
    try {
      const editable = this.focusNotionEditable();
      if (!editable) throw new Error('No Notion editable block found');

      // Open the slash menu and filter to the Embed command.
      this.typeIntoEditable(editable, '/embed');

      const embedItem = await this.waitFor(
        () => this.findClickable(['Embed'], '.notion-overlay-container, [role="menu"], [role="listbox"]'),
        2500
      );
      this.dispatchClick(embedItem);

      // Notion shows a popover with a URL input and an "Embed link" button.
      const input = await this.waitFor(
        () => document.querySelector(
          '.notion-overlay-container input[type="url"], .notion-overlay-container input[type="text"], .notion-overlay-container input'
        ),
        2500
      );
      this.setInputValue(input, url);

      const embedBtn = await this.waitFor(
        () => this.findClickable(['Embed link', 'Embed'], '.notion-overlay-container'),
        2000
      );
      this.dispatchClick(embedBtn);

      this.showToast('Drawing board inserted ✏️');
    } catch (e) {
      this.warn('Embed automation failed; using clipboard fallback', e);
      await this.clipboardFallback(url);
    }
  }

  async clipboardFallback(url) {
    try {
      await navigator.clipboard.writeText(url);
      this.showToast('Board link copied — press ⌘/Ctrl+V on a Notion line, then choose "Create embed".', false, 7000);
    } catch (_) {
      // Last resort: surface the URL so it's never lost.
      this.showToast('Board created. Copy this link and embed it:\n' + url, false, 12000);
    }
  }

  // --- Notion DOM helpers (best-effort; resilient via the clipboard fallback) --

  focusNotionEditable() {
    const content = document.querySelector('.notion-page-content') || document.querySelector('.notion-frame');
    if (!content) return null;

    const active = document.activeElement;
    if (active && active.isContentEditable && content.contains(active)) {
      this.placeCaretEnd(active);
      return active;
    }

    const editables = content.querySelectorAll('[contenteditable="true"]');
    const target = editables[editables.length - 1];
    if (target) {
      target.focus();
      this.placeCaretEnd(target);
    }
    return target || null;
  }

  placeCaretEnd(el) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (_) {}
  }

  typeIntoEditable(el, text) {
    el.focus();
    // execCommand('insertText') fires native beforeinput/input that Notion observes.
    const ok = document.execCommand && document.execCommand('insertText', false, text);
    if (!ok) {
      el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    }
  }

  setInputValue(input, value) {
    const proto = input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Find the smallest visible element whose text exactly matches one of the labels.
  findClickable(labels, scopeSelector) {
    const scopes = document.querySelectorAll(scopeSelector);
    for (const scope of scopes) {
      const candidates = scope.querySelectorAll('div, a, span, button');
      for (const el of candidates) {
        const t = (el.textContent || '').trim();
        if (labels.includes(t) && el.offsetParent !== null && el.querySelectorAll('div,a,span,button').length === 0) {
          return el;
        }
      }
    }
    return null;
  }

  // Notion blocks react to pointer/mouse events, not just .click().
  dispatchClick(el) {
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
  }

  waitFor(fn, timeout = 2000, interval = 80) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const tick = () => {
        let result;
        try { result = fn(); } catch (_) { result = null; }
        if (result) return resolve(result);
        if (Date.now() - start >= timeout) return reject(new Error('waitFor timeout'));
        setTimeout(tick, interval);
      };
      tick();
    });
  }

  // ---------------------------------------------------------------------------
  // Toast
  // ---------------------------------------------------------------------------

  showToast(message, isError = false, duration = 3500) {
    const toast = document.createElement('div');
    toast.className = 'drawtion-toast' + (isError ? ' drawtion-toast--error' : '');
    toast.textContent = message;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('drawtion-toast--show'));
    setTimeout(() => {
      toast.classList.remove('drawtion-toast--show');
      setTimeout(() => toast.remove(), 250);
    }, duration);
  }

  // ---------------------------------------------------------------------------
  // Login / upgrade prompts (unchanged behavior)
  // ---------------------------------------------------------------------------

  showLoginPrompt() {
    if (this.loginPrompt) return;

    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="JotLayer" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>JotLayer</h2>
      <p>Sign in to add drawing boards to your Notion pages and sync them to the cloud</p>
      <button class="drawtion-login-btn">Sign In with Google</button>
    `;

    const loginBtn = prompt.querySelector('.drawtion-login-btn');
    loginBtn.addEventListener('click', async () => {
      loginBtn.disabled = true;
      loginBtn.textContent = 'Signing in...';
      try {
        const response = await chrome.runtime.sendMessage({ action: 'signInWithGoogle' });
        if (response.success) {
          overlay.remove();
          prompt.remove();
          this.loginOverlay = null;
          this.loginPrompt = null;
          if (!this.fab) this.init();
        } else {
          loginBtn.disabled = false;
          loginBtn.textContent = 'Sign In Failed - Try Again';
          console.error('Sign-in error:', response.error);
        }
      } catch (error) {
        console.error('Sign-in error:', error);
        loginBtn.disabled = false;
        loginBtn.textContent = 'Sign In with Google';
      }
    });

    document.body.appendChild(overlay);
    document.body.appendChild(prompt);
    this.loginOverlay = overlay;
    this.loginPrompt = prompt;
  }

  showUpgradePrompt(info) {
    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt drawtion-upgrade-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="JotLayer" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>Board Limit Reached</h2>
      <p class="drawtion-usage-text">You've used <strong>${info.page_count}/${info.page_limit}</strong> boards on the free plan.</p>
      <p>Upgrade to Pro for unlimited drawing boards across all your Notion pages.</p>
      <button class="drawtion-upgrade-btn">Upgrade to Pro</button>
      <button class="drawtion-dismiss-btn">Maybe Later</button>
    `;

    prompt.querySelector('.drawtion-upgrade-btn').addEventListener('click', () => {
      window.open(this.supabaseHelper.getPricingUrl(), '_blank');
    });
    prompt.querySelector('.drawtion-dismiss-btn').addEventListener('click', () => {
      overlay.remove();
      prompt.remove();
    });

    document.body.appendChild(overlay);
    document.body.appendChild(prompt);
  }

  // ---------------------------------------------------------------------------
  // SPA navigation + messaging
  // ---------------------------------------------------------------------------

  observeUrlChanges() {
    const onChange = () => {
      const newUrl = window.location.href;
      if (newUrl === this.currentPageUrl) return;
      this.currentPageUrl = newUrl;
      // Notion keeps document.body across navigations, but re-ensure the button.
      if (!this.fab || !document.body.contains(this.fab)) {
        this.fab = null;
        this.createToolbar();
      }
    };

    const wrap = (type) => {
      const orig = history[type];
      history[type] = function () {
        const ret = orig.apply(this, arguments);
        window.dispatchEvent(new Event('drawtion-locationchange'));
        return ret;
      };
    };
    wrap('pushState');
    wrap('replaceState');
    window.addEventListener('popstate', onChange);
    window.addEventListener('hashchange', onChange);
    window.addEventListener('drawtion-locationchange', onChange);

    if (!this._urlPoller) {
      this._urlPoller = setInterval(onChange, 1000);
    }
  }

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message) => {
      if (message.action === 'toggleToolbar' && this.fab) {
        this.fab.style.display = this.fab.style.display === 'none' ? 'flex' : 'none';
      }
      if (message.action === 'SIGNED_OUT') {
        this.handleSignOut();
      }
      if (message.action === 'SIGNED_IN') {
        if (!this.fab) {
          if (this.loginOverlay) { this.loginOverlay.remove(); this.loginOverlay = null; }
          if (this.loginPrompt) { this.loginPrompt.remove(); this.loginPrompt = null; }
          this.init();
        }
      }
    });
  }

  handleSignOut() {
    if (this.fab) {
      this.fab.remove();
      this.fab = null;
    }
    this.showLoginPrompt();
  }
}

new Drawtion();
