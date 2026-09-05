// Cross promotion for SidePDF, our PDF note taker.
//
// A small dismissible notification in the corner of the page, shown once, a
// little after the rating prompt has been dealt with. Deliberately quieter than
// the tour and rating cards: it is an aside, not a step in a flow.

class DrawtionPromo {
  constructor(app) {
    this.app = app;
    this.node = null;
    this.active = false;
  }

  static get STORAGE_KEY() {
    return 'jotlayer_sidepdf_promo_v1';
  }

  // How long after the rating prompt closes before the notification appears.
  static get DELAY_MS() {
    return 45 * 1000;
  }

  static get STORE_URL() {
    return 'https://chromewebstore.google.com/detail/sidepdf-pdf-note-taker-an/hjkcjckbfhnmanmlepghgpgcnnnblofl';
  }

  static async hasSeen() {
    try {
      const stored = await chrome.storage.local.get([DrawtionPromo.STORAGE_KEY]);
      return !!stored[DrawtionPromo.STORAGE_KEY];
    } catch (_) {
      return true; // storage unavailable: never nag
    }
  }

  static async markSeen(payload) {
    try {
      await chrome.storage.local.set({
        [DrawtionPromo.STORAGE_KEY]: { at: Date.now(), ...payload }
      });
    } catch (_) {
      /* best effort */
    }
  }

  show() {
    if (this.active) return;
    this.active = true;

    const node = document.createElement('div');
    node.className = 'drawtion-promo';
    node.setAttribute('role', 'complementary');
    node.setAttribute('aria-label', 'SidePDF');
    node.innerHTML = `
      <img class="drawtion-promo-icon" src="${chrome.runtime.getURL('sidepdf-con-128.png')}" alt="SidePDF">
      <div class="drawtion-promo-body">
        <div class="drawtion-promo-title">Work with PDFs too?</div>
        <p class="drawtion-promo-text">SidePDF is our PDF note taker and editor. Handwrite, highlight and type on any PDF, then save it all back into the file.</p>
        <button class="drawtion-promo-cta" type="button">Get SidePDF</button>
      </div>
      <button class="drawtion-promo-close" type="button" aria-label="Dismiss">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
      </button>
    `;

    node.querySelector('.drawtion-promo-cta').addEventListener('click', () => {
      // Synchronous, so the tab keeps the click's user activation.
      window.open(DrawtionPromo.STORE_URL, '_blank', 'noopener');
      this.close({ clicked: true });
    });
    node.querySelector('.drawtion-promo-close').addEventListener('click', () => this.close({ dismissed: true }));

    document.body.appendChild(node);
    requestAnimationFrame(() => node.classList.add('is-in'));
    this.node = node;

    // Recorded on show, not on dismissal: this is a one time aside, and a user
    // who ignores it should not be asked again.
    DrawtionPromo.markSeen({ shown: true });
  }

  close(payload) {
    if (!this.active) return;
    this.active = false;

    if (this.node) {
      const node = this.node;
      node.classList.remove('is-in');
      setTimeout(() => node.remove(), 220);
      this.node = null;
    }
    if (payload) DrawtionPromo.markSeen(payload);
  }
}

if (typeof window !== 'undefined') {
  window.DrawtionPromo = DrawtionPromo;
}
