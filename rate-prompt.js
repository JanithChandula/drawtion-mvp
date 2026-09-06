// JotLayer rating prompt.
//
// A centred card asking for a star rating, shown once, a minute after the
// onboarding tour finishes. Submitting records the rating in the same
// `feedback` table the popup writes to and opens the Chrome Web Store review
// page in a new tab.
//
// Asked at most once per user: answering it, dismissing it, or closing it all
// record a response, so it never comes back.

class DrawtionRatePrompt {
  constructor(app) {
    this.app = app;
    this.rating = 0;
    this.nodes = null;
    this.active = false;
    this.onKeyDown = this.onKeyDown.bind(this);
  }

  static get STORAGE_KEY() {
    return 'jotlayer_rating_v1';
  }

  // How long after the tour ends before asking.
  static get DELAY_MS() {
    return 60 * 1000;
  }

  static get REVIEW_URL() {
    return 'https://chromewebstore.google.com/detail/jotlayer-draw-on-notion-h/jagldjpfejaiccobhdgofbjaemjkmpjo/reviews';
  }

  static async hasResponded() {
    try {
      const stored = await chrome.storage.local.get([DrawtionRatePrompt.STORAGE_KEY]);
      return !!stored[DrawtionRatePrompt.STORAGE_KEY];
    } catch (_) {
      return true; // storage unavailable: never nag
    }
  }

  static async markResponded(payload) {
    try {
      await chrome.storage.local.set({
        [DrawtionRatePrompt.STORAGE_KEY]: { at: Date.now(), ...payload }
      });
    } catch (_) {
      /* best effort */
    }
  }

  // --- lifecycle -------------------------------------------------------------

  show() {
    if (this.active) return;
    this.active = true;
    this.rating = 0;
    this.build();
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  // `responded` is false only for paths that should let the prompt come back
  // later; every user-facing exit records a response.
  close(payload = { dismissed: true }) {
    if (!this.active) return;
    this.active = false;
    document.removeEventListener('keydown', this.onKeyDown, true);

    if (this.nodes) {
      this.nodes.root.remove();
      this.nodes = null;
    }
    if (payload) DrawtionRatePrompt.markResponded(payload);

    // The SidePDF notification queues up behind this card so the two never
    // land on top of each other.
    if (this.app && typeof this.app.onRatePromptClosed === 'function') this.app.onRatePromptClosed();
  }

  onKeyDown(e) {
    if (!this.active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    }
  }

  // --- DOM -------------------------------------------------------------------

  build() {
    const root = document.createElement('div');
    root.className = 'drawtion-rate';
    root.innerHTML = `
      <div class="drawtion-rate-backdrop"></div>
      <div class="drawtion-rate-card" role="dialog" aria-modal="true" aria-label="${window.jlText('rateDialogLabel')}">
        <div class="drawtion-rate-art">${DrawtionRatePrompt.ART}</div>
        <div class="drawtion-rate-main">
          <button class="drawtion-rate-close" type="button" aria-label="${window.jlText('rateClose')}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
          </button>
          <h2 class="drawtion-rate-title">${window.jlText('rateTitle')}</h2>
          <p class="drawtion-rate-text">${window.jlText('rateBody')}</p>
          <div class="drawtion-rate-stars" role="radiogroup" aria-label="${window.jlText('rateStarsLabel')}"></div>
          <div class="drawtion-rate-actions">
            <button class="drawtion-rate-btn drawtion-rate-btn--primary" type="button" disabled>${window.jlText('rateSubmit')}</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(root);

    this.nodes = {
      root,
      card: root.querySelector('.drawtion-rate-card'),
      title: root.querySelector('.drawtion-rate-title'),
      text: root.querySelector('.drawtion-rate-text'),
      stars: root.querySelector('.drawtion-rate-stars'),
      actions: root.querySelector('.drawtion-rate-actions'),
      submit: root.querySelector('.drawtion-rate-btn--primary')
    };

    this.buildStars();

    root.querySelector('.drawtion-rate-close').addEventListener('click', () => this.close());
    this.nodes.submit.addEventListener('click', () => this.submit());
  }

  buildStars() {
    for (let value = 1; value <= 5; value++) {
      const star = document.createElement('button');
      star.type = 'button';
      star.className = 'drawtion-rate-star';
      star.dataset.value = String(value);
      star.setAttribute('role', 'radio');
      star.setAttribute('aria-checked', 'false');
      star.setAttribute('aria-label', value === 1
        ? window.jlText('rateStarOne')
        : window.jlText('rateStarMany', [String(value)]));
      star.innerHTML = `
        <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true">
          <path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95z"/>
        </svg>`;

      star.addEventListener('click', () => this.select(value));
      star.addEventListener('mouseenter', () => this.paint(value));
      star.addEventListener('focus', () => this.paint(value));
      this.nodes.stars.appendChild(star);
    }

    // Leaving the row returns to whatever is actually selected.
    this.nodes.stars.addEventListener('mouseleave', () => this.paint(this.rating));
  }

  // Fills stars up to `value` without changing the selection.
  paint(value) {
    this.nodes.stars.querySelectorAll('.drawtion-rate-star').forEach((star) => {
      star.classList.toggle('is-on', Number(star.dataset.value) <= value);
    });
  }

  select(value) {
    this.rating = value;
    this.paint(value);
    this.nodes.stars.querySelectorAll('.drawtion-rate-star').forEach((star) => {
      star.setAttribute('aria-checked', String(Number(star.dataset.value) === value));
    });
    this.nodes.submit.disabled = false;
  }

  submit() {
    if (!this.rating) return;

    const rating = this.rating;
    this.nodes.submit.disabled = true;
    this.nodes.submit.textContent = window.jlText('rateSubmitting');

    // Opened synchronously, while the click's user activation is still live:
    // awaiting the rating send first can get the tab blocked as a popup.
    window.open(DrawtionRatePrompt.REVIEW_URL, '_blank', 'noopener');

    // Fire and forget - recording the rating must never hold up the redirect.
    try {
      const pending = chrome.runtime.sendMessage({
        action: 'submitFeedback',
        rating,
        message: 'Rated from the in-page prompt'
      });
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (_) {
      /* the rating is a nicety, not a transaction */
    }

    this.close({ rating, reviewed: true });
  }

  // Decorative panel: a happy star in orbit, matching the tour's welcome card.
  static get ART() {
    return `
      <svg viewBox="0 0 300 320" width="100%" height="100%" aria-hidden="true">
        <g fill="none" stroke="rgba(255,255,255,0.16)">
          <circle cx="150" cy="160" r="58"/>
          <circle cx="150" cy="160" r="96"/>
          <circle cx="150" cy="160" r="132"/>
        </g>
        <g>
          <circle cx="150" cy="42" r="5" fill="#63e6be"/>
          <circle cx="46" cy="168" r="5" fill="#748ffc"/>
          <circle cx="256" cy="152" r="5" fill="#ffffff"/>
          <circle cx="118" cy="292" r="5" fill="#63e6be"/>
          <circle cx="74" cy="252" r="4" fill="#748ffc"/>
        </g>
        <g fill="#a5a1f5">
          <path d="M86 88l5 12 12 5-12 5-5 12-5-12-12-5 12-5z"/>
          <path d="M232 248l5 12 12 5-12 5-5 12-5-12-12-5 12-5z"/>
        </g>
        <g fill="#ffd43b">
          <path d="M214 84l5 12 12 5-12 5-5 12-5-12-12-5 12-5z"/>
        </g>
        <g fill="#ffffff">
          <path d="M74 236l4 10 10 4-10 4-4 10-4-10-10-4 10-4z"/>
        </g>

        <!-- the star itself -->
        <g transform="translate(150 158)">
          <path d="M0 -66L19.4 -20.4 68 -16.4 31.2 15.6 42.4 63 0 38 -42.4 63 -31.2 15.6 -68 -16.4 -19.4 -20.4z"
                fill="#ffd43b"/>
          <g fill="#c2410c" opacity="0.35">
            <ellipse cx="-22" cy="6" rx="7" ry="5"/>
            <ellipse cx="22" cy="6" rx="7" ry="5"/>
          </g>
          <g fill="#3b2f00">
            <path d="M-17 -12c3-4 9-4 12 0" stroke="#3b2f00" stroke-width="3.4" fill="none" stroke-linecap="round"/>
            <path d="M5 -12c3-4 9-4 12 0" stroke="#3b2f00" stroke-width="3.4" fill="none" stroke-linecap="round"/>
            <path d="M-11 4a11 11 0 0 0 22 0z"/>
          </g>
        </g>
      </svg>
    `;
  }
}

if (typeof window !== 'undefined') {
  window.DrawtionRatePrompt = DrawtionRatePrompt;
}
