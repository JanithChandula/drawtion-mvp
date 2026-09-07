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
    return 'https://chromewebstore.google.com/detail/pdf-note-taker-annotator/hjkcjckbfhnmanmlepghgpgcnnnblofl?utm_source=jotlayer_ext&utm_medium=app&utm_campaign=extenstion_notif';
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

  // The pitch in one picture: the page splits open and blank space appears to
  // write into. Renders in its opened state, so it still reads if the animation
  // is suppressed.
  static get VIZ() {
    return `
      <svg class="drawtion-promo-viz" viewBox="0 0 240 84" aria-hidden="true">
        <rect x="72" y="3" width="96" height="78" rx="5" fill="#ffffff" stroke="#dcdce4" stroke-width="1.5"/>
        <g stroke="#c9c9d4" stroke-width="3.2" stroke-linecap="round">
          <path d="M82 16h72"/>
          <path d="M82 25h58"/>
        </g>
        <rect class="gap" x="80" y="32" width="80" height="26" rx="3"
              fill="#eeedff" stroke="#a5a1f5" stroke-width="1.4" stroke-dasharray="4 3"/>
        <path class="ink" d="M87 48c5-8 10 4 15-3s10 4 15-3 10 4 15-3"
              fill="none" stroke="#6965db" stroke-width="2.6" stroke-linecap="round"/>
        <g class="below" stroke="#c9c9d4" stroke-width="3.2" stroke-linecap="round">
          <path d="M82 66h66"/>
          <path d="M82 75h44"/>
        </g>
        <g class="arrows" stroke="#a5a1f5" stroke-width="2" stroke-linecap="round" fill="none">
          <path d="M62 31l5-5 5 5M67 26v12"/>
          <path d="M168 59l5 5 5-5M173 64v-12"/>
        </g>
      </svg>`;
  }

  show() {
    if (this.active) return;
    this.active = true;

    const node = document.createElement('div');
    node.className = 'drawtion-promo';
    node.setAttribute('role', 'complementary');
    node.setAttribute('aria-label', 'SidePDF');
    node.innerHTML = `
      <button class="drawtion-promo-close" type="button" aria-label="${window.jlText('promoDismiss')}">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
      </button>
      <div class="drawtion-promo-hero">${DrawtionPromo.VIZ}</div>
      <div class="drawtion-promo-body">
        <img class="drawtion-promo-icon" src="${chrome.runtime.getURL('sidepdf-con-128.png')}" alt="SidePDF">
        <div class="drawtion-promo-title">${window.jlText('promoTitle')}</div>
        <p class="drawtion-promo-text">${window.jlText('promoBody')}</p>
        <button class="drawtion-promo-cta" type="button">${window.jlText('promoCta')}</button>
      </div>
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
