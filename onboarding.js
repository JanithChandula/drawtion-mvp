// JotLayer onboarding tour.
//
// A spotlight walkthrough of the floating toolbar: one welcome card, then an
// anchored popover per tool. Runs once per user (remembered in
// chrome.storage.local) and can be replayed from the extension popup.
//
// The tour only describes the UI - it never activates a tool or draws anything,
// so a user can be walked through the toolbar without touching their page.

class DrawtionTour {
  constructor(app) {
    this.app = app; // the Drawtion instance that owns the toolbar
    this.index = 0;
    this.active = false;
    this.nodes = null;
    this.spotEl = null;
    this.spotPrevPosition = null;
    this.onKeyDown = this.onKeyDown.bind(this);
    this.reposition = this.reposition.bind(this);
  }

  static get STORAGE_KEY() {
    return 'jotlayer_tour_seen_v1';
  }

  // Each step anchors to a toolbar button by id. A step whose target is missing
  // from the DOM is skipped rather than pointing at nothing. Copy lives in
  // _locales/<lang>/messages.json and is read fresh on every call.
  static get STEPS() {
    const t = window.jlText;
    return [
      {
        id: 'welcome',
        target: null,
        title: t('tourWelcomeTitle'),
        body: t('tourWelcomeBody'),
        next: t('tourWelcomeCta'),
        skip: t('tourSkip')
      },
      { id: 'toolbar', target: '.drawtion-toolbar', title: t('tourToolbarTitle'), body: t('tourToolbarBody') },
      { id: 'cursor', target: '#drawtion-cursor', title: t('toolCursor'), body: t('tourCursorBody') },
      { id: 'pen', target: '#drawtion-pen', title: t('tourPenTitle'), body: t('tourPenBody') },
      { id: 'arrow', target: '#drawtion-arrow', title: t('tourArrowTitle'), body: t('tourArrowBody') },
      { id: 'eraser', target: '#drawtion-eraser', title: t('tourEraserTitle'), body: t('tourEraserBody') },
      { id: 'text', target: '#drawtion-text', title: t('tourTextTitle'), body: t('tourTextBody') },
      { id: 'rectangle', target: '#drawtion-rectangle', title: t('tourRectangleTitle'), body: t('tourRectangleBody') },
      { id: 'highlighter', target: '#drawtion-highlighter', title: t('tourHighlighterTitle'), body: t('tourHighlighterBody') },
      { id: 'board', target: '#drawtion-board', title: t('tourBoardTitle'), body: t('tourBoardBody') },
      { id: 'share', target: '#drawtion-share', title: t('tourShareTitle'), body: t('tourShareBody') },
      { id: 'clear', target: '#drawtion-clear', title: t('tourClearTitle'), body: t('tourClearBody') },
      { id: 'close', target: '#drawtion-close', title: t('tourHideTitle'), body: t('tourHideBody') },
      {
        id: 'finish',
        target: null,
        title: t('tourFinishTitle'),
        body: t('tourFinishBody'),
        next: t('tourFinishCta'),
        skip: t('tourBack')
      }
    ];
  }

  // --- lifecycle -------------------------------------------------------------

  static async hasSeen() {
    try {
      const stored = await chrome.storage.local.get([DrawtionTour.STORAGE_KEY]);
      return !!stored[DrawtionTour.STORAGE_KEY];
    } catch (_) {
      return true; // storage unavailable: never nag
    }
  }

  static async markSeen() {
    try {
      await chrome.storage.local.set({ [DrawtionTour.STORAGE_KEY]: Date.now() });
    } catch (_) {
      /* best effort */
    }
  }

  start() {
    if (this.active) return;

    // The tour describes the toolbar, so make sure it is on screen and that no
    // panel is left open underneath the popovers.
    if (this.app.toolbar) this.app.toolbar.style.display = 'flex';
    if (this.app.dropdown) this.app.dropdown.style.display = 'none';
    if (this.app.shareMenu) this.app.shareMenu.style.display = 'none';

    this.active = true;
    this.index = 0;
    this.build();
    this.render();

    document.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('resize', this.reposition);
    window.addEventListener('scroll', this.reposition, true);
  }

  stop() {
    if (!this.active) return;
    this.active = false;

    document.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('resize', this.reposition);
    window.removeEventListener('scroll', this.reposition, true);

    this.spotlight(null);

    if (this.nodes) {
      this.nodes.root.remove();
      this.nodes = null;
    }
    DrawtionTour.markSeen();

    // Banners suppressed during the tour (they sit right on top of the toolbar)
    // are released now.
    if (this.app && typeof this.app.onTourEnd === 'function') this.app.onTourEnd();
  }

  next() {
    const target = this.nextIndex(this.index, 1);
    if (target === null) return this.stop();
    this.index = target;
    this.render();
  }

  back() {
    const target = this.nextIndex(this.index, -1);
    if (target === null) return;
    this.index = target;
    this.render();
  }

  // Walk in `direction` until a step whose anchor actually exists is found.
  nextIndex(from, direction) {
    const steps = DrawtionTour.STEPS;
    for (let i = from + direction; i >= 0 && i < steps.length; i += direction) {
      if (!steps[i].target || document.querySelector(steps[i].target)) return i;
    }
    return null;
  }

  onKeyDown(e) {
    if (!this.active) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.stop();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.next();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.back();
    }
  }

  // --- DOM -------------------------------------------------------------------

  build() {
    const root = document.createElement('div');
    root.className = 'drawtion-tour';

    // One element does the dimming: a transparent ring over the highlighted
    // control, with an enormous box-shadow painting everything around it.
    const ring = document.createElement('div');
    ring.className = 'drawtion-tour-ring';

    // Swallows clicks so a stray press cannot draw on the page mid-tour.
    const blocker = document.createElement('div');
    blocker.className = 'drawtion-tour-blocker';

    const card = document.createElement('div');
    card.className = 'drawtion-tour-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.innerHTML = `
      <div class="drawtion-tour-art">${DrawtionTour.ART}</div>
      <div class="drawtion-tour-main">
        <div class="drawtion-tour-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
               stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5.5 5.5L20 7"/></svg>
        </div>
        <button class="drawtion-tour-close" type="button" aria-label="${window.jlText('tourClose')}">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>
        </button>
        <h2 class="drawtion-tour-title"></h2>
        <p class="drawtion-tour-text"></p>
        <div class="drawtion-tour-foot">
          <span class="drawtion-tour-count"></span>
          <div class="drawtion-tour-actions">
            <button class="drawtion-tour-btn drawtion-tour-btn--ghost" type="button"></button>
            <button class="drawtion-tour-btn drawtion-tour-btn--primary" type="button"></button>
          </div>
        </div>
      </div>
      <div class="drawtion-tour-arrow"></div>
    `;

    root.append(ring, blocker, card);
    document.body.appendChild(root);

    this.nodes = {
      root,
      ring,
      card,
      arrow: card.querySelector('.drawtion-tour-arrow'),
      title: card.querySelector('.drawtion-tour-title'),
      text: card.querySelector('.drawtion-tour-text'),
      count: card.querySelector('.drawtion-tour-count'),
      ghost: card.querySelector('.drawtion-tour-btn--ghost'),
      primary: card.querySelector('.drawtion-tour-btn--primary')
    };

    card.querySelector('.drawtion-tour-close').addEventListener('click', () => this.stop());
    this.nodes.primary.addEventListener('click', () => this.next());
    this.nodes.ghost.addEventListener('click', () => {
      if (this.index === 0) this.stop();
      else this.back();
    });
  }

  render() {
    const steps = DrawtionTour.STEPS;
    const step = steps[this.index];
    const n = this.nodes;

    n.card.classList.toggle('drawtion-tour-card--centered', !step.target);
    n.card.classList.toggle('drawtion-tour-card--welcome', step.id === 'welcome');
    n.card.classList.toggle('drawtion-tour-card--finish', step.id === 'finish');
    n.title.textContent = step.title;
    n.text.textContent = step.body;
    n.count.textContent = window.jlText('tourStep', [String(this.index + 1), String(steps.length)]);
    n.primary.textContent = step.next || window.jlText('tourNext');
    n.ghost.textContent = step.skip || window.jlText('tourBack');
    n.ghost.style.visibility = this.index === 0 || this.nextIndex(this.index, -1) !== null
      ? 'visible'
      : 'hidden';

    this.place();
  }

  reposition() {
    if (this.active && this.nodes) this.place();
  }

  place() {
    const step = DrawtionTour.STEPS[this.index];
    const { card, ring, arrow } = this.nodes;
    const target = step.target ? document.querySelector(step.target) : null;

    this.spotlight(target);

    if (!target) {
      // Centred card: a zero-size ring dims the whole page behind it.
      card.style.top = '';
      card.style.left = '';
      card.dataset.placement = 'center';
      arrow.style.display = 'none';
      ring.style.width = '0px';
      ring.style.height = '0px';
      ring.style.top = '50%';
      ring.style.left = '50%';
      return;
    }

    const r = target.getBoundingClientRect();
    const pad = 6;
    ring.style.top = `${r.top - pad}px`;
    ring.style.left = `${r.left - pad}px`;
    ring.style.width = `${r.width + pad * 2}px`;
    ring.style.height = `${r.height + pad * 2}px`;

    const gap = 14;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;

    let placement = 'bottom';
    let top = r.bottom + gap;
    if (top + ch > window.innerHeight - 12) {
      const above = r.top - gap - ch;
      if (above >= 12) {
        top = above;
        placement = 'top';
      } else {
        top = Math.max(12, window.innerHeight - ch - 12);
        placement = 'detached';
      }
    }

    let left = r.left + r.width / 2 - cw / 2;
    left = Math.min(Math.max(12, left), Math.max(12, window.innerWidth - cw - 12));

    card.style.top = `${top}px`;
    card.style.left = `${left}px`;
    card.dataset.placement = placement;

    // Keep the arrow pointing at the control even when the card was clamped.
    const arrowX = Math.min(Math.max(r.left + r.width / 2 - left, 22), Math.max(22, cw - 22));
    arrow.style.left = `${arrowX}px`;
    arrow.style.display = placement === 'detached' ? 'none' : 'block';
  }

  // Lifts the current control above the dimming layer and rings it in accent,
  // so the spotlight reads as "this button" rather than "roughly over there".
  spotlight(el) {
    const next = el || null;
    if (this.spotEl === next) return;

    if (this.spotEl) {
      this.spotEl.classList.remove('drawtion-tour-spotlit');
      if (this.spotPrevPosition !== null) {
        this.spotEl.style.position = this.spotPrevPosition;
        this.spotPrevPosition = null;
      }
    }

    this.spotEl = next;
    if (!this.spotEl) return;

    // z-index only applies to positioned elements, but an existing position
    // must never be replaced: the toolbar is fixed, and overriding that with
    // `relative` drops it out of its slot and into the page flow.
    if (getComputedStyle(this.spotEl).position === 'static') {
      this.spotPrevPosition = this.spotEl.style.position;
      this.spotEl.style.position = 'relative';
    }

    this.spotEl.classList.add('drawtion-tour-spotlit');
  }

  // Decorative panel for the welcome card: JotLayer's tools in orbit.
  static get ART() {
    return `
      <svg viewBox="0 0 300 320" width="100%" height="100%" aria-hidden="true">
        <g fill="none" stroke="rgba(255,255,255,0.16)">
          <circle cx="150" cy="160" r="52"/>
          <circle cx="150" cy="160" r="88"/>
          <circle cx="150" cy="160" r="124"/>
        </g>
        <g fill="#ffffff" opacity="0.9">
          <circle cx="150" cy="36" r="4"/><circle cx="46" cy="196" r="3"/>
          <circle cx="256" cy="120" r="3"/><circle cx="196" cy="278" r="4"/>
        </g>
        <g fill="#a5a1f5">
          <path d="M92 62l6 14 14 6-14 6-6 14-6-14-14-6 14-6z"/>
          <path d="M232 214l5 11 11 5-11 5-5 11-5-11-11-5 11-5z"/>
        </g>

        <!-- centre: a page being drawn on -->
        <g transform="translate(118 124)">
          <rect width="64" height="76" rx="8" fill="#6965db"/>
          <g stroke="#ffffff" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.95">
            <path d="M14 26h36"/><path d="M14 40h24"/>
            <path d="M14 56c8-12 14 6 22-6s14 6 20-4" stroke="#ffe08a"/>
          </g>
        </g>

        <!-- pen -->
        <g transform="translate(214 54) rotate(24)">
          <rect width="46" height="18" rx="6" fill="#ffffff"/>
          <path d="M46 3l12 6-12 6z" fill="#ffd43b"/>
        </g>
        <!-- text box -->
        <g transform="translate(30 108)">
          <rect width="54" height="44" rx="8" fill="#ffd43b"/>
          <g stroke="#3b3200" stroke-width="4" stroke-linecap="round">
            <path d="M14 16h26"/><path d="M14 28h16"/>
          </g>
        </g>
        <!-- highlighter swatch -->
        <g transform="translate(196 246) rotate(-18)">
          <rect width="40" height="22" rx="6" fill="#ffa94d"/>
        </g>
        <!-- board -->
        <g transform="translate(38 232)">
          <rect width="56" height="46" rx="8" fill="#ffffff"/>
          <path d="M10 32c7-11 12 5 19-5s12 5 17-4" stroke="#6965db" stroke-width="4"
                fill="none" stroke-linecap="round"/>
        </g>
        <!-- rectangle tool -->
        <g transform="translate(238 158) rotate(14)">
          <rect width="30" height="30" rx="6" fill="#63e6be"/>
        </g>
      </svg>
    `;
  }
}

if (typeof window !== 'undefined') {
  window.DrawtionTour = DrawtionTour;
}
