class Drawtion {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.isDrawing = false;
    this.isPenActive = false;
    this.isEraserActive = false;
    this.isTextActive = false;
    this.isArrowActive = false; // New state
    this.toolbar = null;
    this.dropdown = null;
    this.scrollContainer = null;
    this.textBoxes = [];
    this.rectangles = []; // Rectangle objects
    this.isRectangleActive = false;
    this.currentRectangleStyle = 'outline'; // 'outline' or 'solid'
    this.isHighlighterActive = false;
    this.currentHighlighterWidth = 20; // Wide default for highlighter
    this.currentPageUrl = window.location.href;
    this.inserting = false; // Guard against double-clicks on the board button
    this.tour = null; // Lazily created DrawtionTour
    this.tourPending = false; // Tour is running or about to
    this.bannersDeferred = false; // Banners held back by the tour
    this.ratePrompt = null; // Lazily created DrawtionRatePrompt
    this.ratePromptTimer = null;
    this.promo = null; // Lazily created DrawtionPromo
    this.promoTimer = null;
    this.isLoaded = false; // Flag to prevent saving before loading is complete
    this.hasRendered = false; // Flag to track if ANY content has been drawn (for resize logic)
    this.cachedDrawingData = null; // Store source data to allow re-rendering instead of snapshotting
    this.idleTimer = null;
    this.hasShownIdlePrompt = false;
    this.hasShownRatePrompt = false;
    this.pagePermission = null; // Store permission status
    this.currentColor = '#000000';
    this.currentPenWidth = 2;
    this.currentEraserWidth = 20;
    this.presetColors = [
      '#000000', '#444444', '#888888', '#cccccc', '#ffffff',
      '#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#3949ab',
      '#1e88e5', '#039be5', '#00acc1', '#00897b', '#43a047',
      '#7cb342', '#c0ca33', '#fdd835', '#ffb300', '#fb8c00',
      '#f4511e', '#6d4c41', '#757575', '#bdbdbd', '#ffeb3b',
    ];
    // Initialize Supabase helper for cloud sync
    this.supabaseHelper = new window.SupabaseHelper();
    this.init();
  }

  log(...args) {
    if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) {
      console.log(...args);
    }
  }

  warn(...args) {
    if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) {
      console.warn(...args);
    }
  }

  get embedAppUrl() {
    // EMBED_APP_URL is a global from config.js (loaded before this script).
    return (typeof EMBED_APP_URL !== 'undefined' && EMBED_APP_URL) || '';
  }

  async init() {
    // Check authentication status with retry (wait for session to load from storage)
    let isAuthenticated = false;
    let retries = 3;

    // Retry authentication check to give time for session to load from chrome.storage
    for (let i = 0; i < retries; i++) {
      isAuthenticated = await this.supabaseHelper.checkAuthStatus();
      if (isAuthenticated) {
        break;
      }
      // Wait a bit before retrying (exponential backoff)
      if (i < retries - 1) {
        await new Promise(resolve => setTimeout(resolve, 100 * (i + 1)));
      }
    }

    if (!isAuthenticated) {
      // User not authenticated after retries - show login prompt
      this.showLoginPrompt();
      return;
    }

    // Check if user can draw on this page (subscription check)
    const canDrawResult = await this.supabaseHelper.canDrawOnPage(this.currentPageUrl);

    // Allow tool initialization but store restrictions
    this.pagePermission = canDrawResult;

    // User is authenticated and can draw - proceed with normal initialization
    // User is authenticated and can draw - proceed with normal initialization
    this.loadSettings();

    // Define debounce helper
    const debounce = (func, wait) => {
      let timeout;
      return (...args) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
      };
    };

    // Define resize handler early so it's available for createCanvas/reinitializeCanvas
    this.resizeCanvasPreserve = debounce(() => {
      if (!this.scrollContainer || !this.canvas) return;

      const newW = this.scrollContainer.scrollWidth;
      const newH = this.scrollContainer.scrollHeight;

      // Only resize if dimensions changed significantly
      if (Math.abs(newW - this.canvas.width) < 5 && Math.abs(newH - this.canvas.height) < 5) return;

      this.log('Resizing canvas to match content:', newW, newH);

      // CRITICAL RACE FIX: If we haven't rendered anything yet (still loading or empty),
      // we must NOT snapshot/redraw because we might overwrite the pending load with a blank canvas.
      if (!this.hasRendered) {
        this.log('Resize before first render - resizing canvas without snapshot path');
        this.canvas.width = newW;
        this.canvas.height = newH;
        // Restore context settings as resizing clears them
        this.restoreContextSettings();
        return;
      }

      // BETTER RESIZE STRATEGY: Use cached source data if available
      // This solves the issue where a small initial canvas clips the drawing, and then
      // a snapshot-based resize permanently loses the clipped data.
      if (this.cachedDrawingData) {
        this.log('Resizing using cached data re-render');
        this.canvas.width = newW;
        this.canvas.height = newH;
        this.restoreContextSettings();

        // Re-render the full drawing (async but robust)
        this.renderDrawingData(this.cachedDrawingData).then(() => {
          this.restoreContextSettings(); // Ensure settings persist after render
        });
        return;
      }

      // Fallback to snapshot if no cache (legacy)
      const snapshot = new Image();
      snapshot.src = this.canvas.toDataURL('image/png');
      snapshot.onload = () => {
        if (!this.ctx) return;
        this.canvas.width = newW;
        this.canvas.height = newH;
        this.ctx.drawImage(snapshot, 0, 0);
        this.restoreContextSettings();
      };
    }, 200);

    this.restoreContextSettings = () => {
      if (!this.ctx) return;
      this.ctx.lineCap = 'round';
      this.ctx.lineJoin = 'round';
      this.ctx.strokeStyle = this.currentColor;
      this.ctx.lineWidth = this.isPenActive ? this.currentPenWidth : this.currentEraserWidth;
    };

    // styles.css renders the empty-text-box placeholder from this property,
    // since CSS content cannot call chrome.i18n itself.
    document.documentElement.style.setProperty(
      '--jl-textbox-placeholder',
      JSON.stringify(window.jlText('textPlaceholder'))
    );

    this.createCanvas();
    this.createToolbar();
    this.createDropdown();
    this.createShareMenu();
    this.loadSavedDrawing();
    this.setupEventListeners();
    this.setupCursorMode();
    this.observeUrlChanges();
    this.setupMessageListener();

    // Start a periodic check to ensure canvas stays attached (fixes SPA navigation issues)
    this.startCanvasPersistenceCheck();

    this.maybeStartTour();
  }

  // First run only: walk the user through the toolbar. Replayed on demand from
  // the extension popup via the 'startTour' message.
  async maybeStartTour() {
    if (typeof window.DrawtionTour === 'undefined') return;
    this.tour = this.tour || new window.DrawtionTour(this);
    this.tourPending = true; // set before the await, so banners defer meanwhile
    if (await window.DrawtionTour.hasSeen()) {
      this.tourPending = false;
      this.showCursorIntroduction();
      return;
    }
    // Let Notion settle so the toolbar is measured in its final position.
    setTimeout(() => this.tour.start(), 800);
  }

  // These banners are positioned over the toolbar, so they are held back while
  // the tour is running (or about to run) and released by onTourEnd().
  showPageBanners() {
    if (this.tourPending || (this.tour && this.tour.active)) {
      this.bannersDeferred = true;
      this.log('Page banners deferred until the tour finishes');
      return;
    }

    this.showWelcomeBanner();
    this.showFreePlanWarning();
    this.showRateUsBanner();
  }

  onTourEnd() {
    this.showCursorIntroduction();
    this.tourPending = false;
    this.scheduleRatePrompt();

    if (!this.bannersDeferred) return;
    this.bannersDeferred = false;
    setTimeout(() => this.showPageBanners(), 600);
  }

  // The SidePDF notification trails the rating card, so a new user gets the
  // tour, then the rating, then this, never two at once.
  onRatePromptClosed() {
    if (typeof window.DrawtionPromo === 'undefined') return;
    if (this.promoTimer) return;

    this.promoTimer = setTimeout(async () => {
      this.promoTimer = null;
      if (await window.DrawtionPromo.hasSeen()) return;
      if (this.tour && this.tour.active) return;
      if (!this.toolbar || !document.body.contains(this.toolbar)) return;

      this.promo = this.promo || new window.DrawtionPromo(this);
      this.promo.show();
    }, window.DrawtionPromo.DELAY_MS);
  }

  // The rating card follows the tour by a minute, so the user has actually
  // touched the tools before being asked what they think.
  scheduleRatePrompt() {
    if (typeof window.DrawtionRatePrompt === 'undefined') return;
    if (this.ratePromptTimer) return;

    this.ratePromptTimer = setTimeout(async () => {
      this.ratePromptTimer = null;
      if (await window.DrawtionRatePrompt.hasResponded()) return;
      if (this.tour && this.tour.active) return; // replaying the tour, ask later
      if (!this.toolbar || !document.body.contains(this.toolbar)) return;

      this.ratePrompt = this.ratePrompt || new window.DrawtionRatePrompt(this);
      this.ratePrompt.show();
    }, window.DrawtionRatePrompt.DELAY_MS);
  }

  startTour() {
    if (typeof window.DrawtionTour === 'undefined') return;
    if (!this.toolbar) return;
    this.tour = this.tour || new window.DrawtionTour(this);
    this.tourPending = true;
    this.tour.start();
  }

  startCanvasPersistenceCheck() {
    // Check every 1 second if the canvas is arguably attached to the current valid scroller
    // Check every 1 second if the canvas is arguably attached to the current valid scroller
    setInterval(() => {
      // Find the main scroller again to compare
      const scrollers = document.querySelectorAll('.notion-scroller');
      let mainScroller = null;
      let maxWidth = 0;
      scrollers.forEach(s => {
        if (s.clientWidth > maxWidth) {
          maxWidth = s.clientWidth;
          mainScroller = s;
        }
      });

      // If we found a main scroller, check if our canvas is in it
      const currentScroller = mainScroller;

      if (currentScroller && this.canvas && !currentScroller.contains(this.canvas)) {
        this.log('Canvas detached detected by poller - reinitializing...');
        this.reinitializeCanvas();
      } else if (currentScroller && !this.canvas) {
        this.log('Canvas missing detected by poller - reinitializing...');
        this.reinitializeCanvas();
      } else if (currentScroller && this.scrollContainer !== currentScroller) {
        // We are attached to a scroller, but it's not the main one anymore?
        this.log('Attached to wrong scroller - reinitializing...');
        this.reinitializeCanvas();
      }
    }, 1000);
  }

  showLoginPrompt() {
    // Create overlay
    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    // Create prompt
    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="JotLayer" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>JotLayer</h2>
      <p>${window.jlText('loginBody')}</p>
      <button class="drawtion-login-btn">${window.jlText('loginButton')}</button>
    `;

    // Add click handler
    const loginBtn = prompt.querySelector('.drawtion-login-btn');
    loginBtn.addEventListener('click', async () => {
      // Disable button and show loading state
      loginBtn.disabled = true;
      loginBtn.textContent = window.jlText('loginSigningIn');

      try {
        // Trigger sign-in flow via background script
        const response = await chrome.runtime.sendMessage({ action: 'signInWithGoogle' });

        if (response.success) {
          // Sign-in successful - remove prompt and initialize extension
          overlay.remove();
          prompt.remove();

          // Re-initialize the extension with authenticated state if not already done by SIGNED_IN event
          if (!this.toolbar) {
            this.init();
          }
        } else {
          // Sign-in failed - show error
          loginBtn.disabled = false;
          loginBtn.textContent = window.jlText('loginFailed');
          console.error('Sign-in error:', response.error);
        }
      } catch (error) {
        console.error('Sign-in error:', error);
        loginBtn.disabled = false;
        loginBtn.textContent = window.jlText('loginButton');
      }
    });

    // Add to page
    document.body.appendChild(overlay);
    document.body.appendChild(prompt);

    // Store references for cleanup
    this.loginOverlay = overlay;
    this.loginPrompt = prompt;
  }

  showUpgradePrompt(canDrawResult) {
    // Create overlay
    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    // Create prompt
    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt drawtion-upgrade-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="JotLayer" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>${window.jlText('upgradeTitle')}</h2>
      <p class="drawtion-usage-text">${window.jlText('upgradeUsage', ['<strong>' + canDrawResult.page_count + '/' + canDrawResult.page_limit + '</strong>'])}</p>
      <p>${window.jlText('upgradeBody')}</p>
      <button class="drawtion-upgrade-btn">${window.jlText('upgradeCta')}</button>
      <button class="drawtion-dismiss-btn">${window.jlText('upgradeLater')}</button>
    `;

    // Add click handlers
    const upgradeBtn = prompt.querySelector('.drawtion-upgrade-btn');
    upgradeBtn.addEventListener('click', () => {
      // Open pricing page with user ID
      const pricingUrl = this.supabaseHelper.getPricingUrl();
      window.open(pricingUrl, '_blank');
    });

    const dismissBtn = prompt.querySelector('.drawtion-dismiss-btn');
    dismissBtn.addEventListener('click', () => {
      overlay.remove();
      prompt.remove();
    });

    // Add to page
    document.body.appendChild(overlay);
    document.body.appendChild(prompt);

    this.upgradeOverlay = overlay;
    this.upgradePrompt = prompt;
  }

  showFeatureLockedPrompt(featureName) {
    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt drawtion-upgrade-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="JotLayer" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>${window.jlText('featureLockedTitle')}</h2>
      <p>${window.jlText('featureLockedBody', [featureName])}</p>
      <p>${window.jlText('featureLockedBody2')}</p>
      <button class="drawtion-upgrade-btn">${window.jlText('upgradeCta')}</button>
      <button class="drawtion-dismiss-btn">${window.jlText('upgradeLater')}</button>
    `;

    const upgradeBtn = prompt.querySelector('.drawtion-upgrade-btn');
    upgradeBtn.addEventListener('click', () => {
      const pricingUrl = this.supabaseHelper.getPricingUrl();
      window.open(pricingUrl, '_blank');
    });

    const dismissBtn = prompt.querySelector('.drawtion-dismiss-btn');
    dismissBtn.addEventListener('click', () => {
      overlay.remove();
      prompt.remove();
    });

    document.body.appendChild(overlay);
    document.body.appendChild(prompt);
  }

  showFreePlanWarning() {
    this.log('[JotLayer] showFreePlanWarning triggered. hasShownIdlePrompt:', this.hasShownIdlePrompt);

    if (this.hasShownIdlePrompt) {
      this.log('[JotLayer] Skipping free plan warning: Already shown for this page load/session');
      return;
    }

    this.log('[JotLayer] Checking subscription for free plan warning...');
    // Check subscription before showing
    this.supabaseHelper.getSubscriptionStatus().then(status => {
      this.log('[JotLayer] Subscription status received for banner:', status);

      const isSuccess = status.success;
      const isPro = status.data?.is_pro;
      const pageCount = status.data?.page_count;
      const isUnderLimit = pageCount < 5;

      this.log(`[JotLayer] Banner conditions check: Success=${isSuccess}, IsPro=${isPro}, PageCount=${pageCount}, IsUnderLimit=${isUnderLimit}`);

      if (isSuccess && !isPro && isUnderLimit) { // Only for free users under limit
        // If already over limit, they can't draw, so this won't trigger. 
        // But if they are barely under limit, we show this upsell.

        this.log('[JotLayer] Conditions met. Showing free plan warning banner...');
        this.hasShownIdlePrompt = true;

        const banner = document.createElement('div');
        banner.className = 'drawtion-upsell-banner';
        banner.style.cssText = `
          position: fixed;
          top: 20px;
          right: 340px; /* Positioned further left to avoid toolbar overlap */
          z-index: 2147483647;
          background: rgba(0, 0, 0, 0.85);
          color: white;
          padding: 8px 16px;
          border-radius: 20px;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          font-size: 13px;
          display: flex;
          align-items: center;
          gap: 12px;
          box-shadow: 0 4px 6px rgba(0,0,0,0.1);
          backdrop-filter: blur(5px);
          transition: opacity 0.3s ease;
          pointer-events: auto;
        `;

        banner.innerHTML = `
          <span>${window.jlText('bannerFreePlan')}</span>
          <button style="
            background: #FFD700;
            color: black;
            border: none;
            border-radius: 12px;
            padding: 4px 10px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          ">${window.jlText('bannerUpgrade')}</button>
          <button class="drawtion-banner-close" style="
            background: transparent;
            border: none;
            color: rgba(255,255,255,0.7);
            cursor: pointer;
            font-size: 16px;
            padding: 0 4px;
            line-height: 1;
          ">×</button>
        `;

        // Upgrade action
        const upgradeBtn = banner.querySelector('button');
        upgradeBtn.addEventListener('click', () => {
          this.log('[JotLayer] Banner upgrade button clicked');
          window.open(this.supabaseHelper.getPricingUrl(), '_blank');
        });

        // Close action
        const closeBtn = banner.querySelector('.drawtion-banner-close');
        closeBtn.addEventListener('click', () => {
          this.log('[JotLayer] Banner closed by user');
          banner.style.opacity = '0';
          setTimeout(() => banner.remove(), 300);
        });

        document.body.appendChild(banner);
        this.currentBanner = banner; // Store reference if we need to remove on page change
      } else {
        this.log('[JotLayer] Banner not shown. Reason:',
          !isSuccess ? 'Status request failed' :
            isPro ? 'User is Pro' :
              !isUnderLimit ? 'Page limit reached/exceeded' : 'Unknown');
      }
    });
  }

  showWelcomeBanner() {
    // Check if user has seen onboarding
    chrome.storage.local.get(['drawtion_onboarding_seen'], (result) => {
      if (result.drawtion_onboarding_seen) {
        this.log('[JotLayer] Welcome banner already seen.');
        return;
      }

      this.log('[JotLayer] Showing Welcome Banner...');

      const banner = document.createElement('div');
      banner.className = 'drawtion-welcome-banner';
      // reuse similar styles but maybe slightly different position or color if preferred
      // reusing existing style block for consistency
      banner.style.cssText = `
        position: fixed;
        top: 20px;
        right: 340px; 
        z-index: 2147483647;
        background: rgba(0, 0, 0, 0.85); /* Dark background */
        color: white;
        padding: 8px 16px;
        border-radius: 20px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        font-size: 13px;
        display: flex;
        align-items: center;
        gap: 12px;
        box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        backdrop-filter: blur(5px);
        transition: opacity 0.3s ease;
        pointer-events: auto;
      `;

      banner.innerHTML = `
        <span>${window.jlText('bannerWelcome')}</span>
        <button style="
          background: #6366f1; /* Indigo brand color */
          color: white;
          border: none;
          border-radius: 12px;
          padding: 4px 10px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        ">${window.jlText('bannerReadGuide')}</button>
        <button class="drawtion-banner-close" style="
          background: transparent;
          border: none;
          color: rgba(255,255,255,0.7);
          cursor: pointer;
          font-size: 16px;
          padding: 0 4px;
          line-height: 1;
        ">×</button>
      `;

      // Action: Open Blog
      const readBtn = banner.querySelector('button');
      readBtn.addEventListener('click', () => {
        window.open(chrome.runtime.getURL('tutorial.html'), '_blank', 'noopener');
        // Mark as seen on click too? Or keep showing until dismissed? 
        // Usually dismiss implies "don't show again". Click implies "I'm going to read it".
        // Let's mark as seen on click too so it doesn't annoy them when they return.
        chrome.storage.local.set({ 'drawtion_onboarding_seen': true });
        banner.style.opacity = '0';
        setTimeout(() => banner.remove(), 300);
      });

      // Action: Close
      const closeBtn = banner.querySelector('.drawtion-banner-close');
      closeBtn.addEventListener('click', () => {
        chrome.storage.local.set({ 'drawtion_onboarding_seen': true });
        banner.style.opacity = '0';
        setTimeout(() => banner.remove(), 300);
      });

      document.body.appendChild(banner);
    });
  }

  showRateUsBanner() {
    this.log('[Drawtion] showRateUsBanner triggered.');

    if (this.hasShownRatePrompt) {
      this.log('[Drawtion] Skipping Rate Us banner: Already shown this session');
      return;
    }

    // The in-page rating card asks the same question; if it has been answered,
    // do not ask again from a banner.
    if (typeof window.DrawtionRatePrompt !== 'undefined') {
      window.DrawtionRatePrompt.hasResponded().then((responded) => {
        if (responded) {
          this.log('[Drawtion] Skipping Rate Us banner: already rated');
          return;
        }
        this.renderRateUsBanner();
      });
      return;
    }

    this.renderRateUsBanner();
  }

  renderRateUsBanner() {

    // Check if user already dismissed the banner for this page count milestone
    chrome.storage.local.get(['drawtion_rate_dismissed_at_count'], (result) => {
      const dismissedAtCount = result.drawtion_rate_dismissed_at_count || 0;

      this.supabaseHelper.getSubscriptionStatus().then(status => {
        this.log('[Drawtion] Subscription status for Rate Us:', status);

        const pageCount = status.data?.page_count;

        if (status.success && pageCount > 0 && pageCount % 4 === 0 && pageCount > dismissedAtCount) {
          this.log(`[Drawtion] Page count ${pageCount} is multiple of 4 and > dismissed count ${dismissedAtCount}. Showing Rate Us banner...`);
          this.hasShownRatePrompt = true;

          // Remove any existing rate banner to prevent stacking
          if (this.currentRateBanner && this.currentRateBanner.parentNode) {
            this.currentRateBanner.remove();
          }
          // Also remove any orphaned rate banners in the DOM
          document.querySelectorAll('.drawtion-rate-banner').forEach(el => el.remove());

          const banner = document.createElement('div');
          banner.className = 'drawtion-rate-banner';
          // Positioned lower than upsell banner (top: 20px) to avoid overlap
          banner.style.cssText = `
            position: fixed;
            top: 70px;
            right: 340px; 
            z-index: 2147483647;
            background: rgba(0, 0, 0, 0.85);
            color: white;
            padding: 8px 16px;
            border-radius: 20px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            font-size: 13px;
            display: flex;
            align-items: center;
            gap: 12px;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
            backdrop-filter: blur(5px);
            transition: opacity 0.3s ease;
            pointer-events: auto;
          `;

          banner.innerHTML = `
            <span>${window.jlText('bannerRate')}</span>
            <button style="
              background: #FFD700;
              color: black;
              border: none;
              border-radius: 12px;
              padding: 4px 10px;
              font-size: 12px;
              font-weight: 600;
              cursor: pointer;
            ">${window.jlText('bannerRateCta')}</button>
            <button class="drawtion-rate-close" style="
              background: transparent;
              border: none;
              color: rgba(255,255,255,0.7);
              cursor: pointer;
              font-size: 16px;
              padding: 0 4px;
              line-height: 1;
            ">×</button>
          `;

          // Rate action
          const rateBtn = banner.querySelector('button');
          rateBtn.addEventListener('click', () => {
            const storeUrl = 'https://chromewebstore.google.com/detail/jotlayer-draw-on-notion/jagldjpfejaiccobhdgofbjaemjkmpjo';
            window.open(storeUrl, '_blank');
            // Persist dismissal at this page count so it won't show again until next milestone
            chrome.storage.local.set({ 'drawtion_rate_dismissed_at_count': pageCount });
            banner.style.opacity = '0';
            setTimeout(() => banner.remove(), 300);
            this.currentRateBanner = null;
          });

          // Close action
          const closeBtn = banner.querySelector('.drawtion-rate-close');
          closeBtn.addEventListener('click', () => {
            // Persist dismissal at this page count so it won't show again until next milestone
            chrome.storage.local.set({ 'drawtion_rate_dismissed_at_count': pageCount });
            banner.style.opacity = '0';
            setTimeout(() => banner.remove(), 300);
            this.currentRateBanner = null;
          });

          document.body.appendChild(banner);
          this.currentRateBanner = banner;
        } else {
          this.log(`[Drawtion] Rate Us condition not met. PageCount: ${pageCount}, DismissedAt: ${dismissedAtCount}`);
        }
      });
    });
  }

  createCanvas() {
    // Redirect to robust re-initialization
    this.reinitializeCanvas();
  }

  activateCursorMode() {
    if (this.isDrawing) {
      if (this.isRectangleActive) this.finalizeRectangle();
      this.saveDrawing();
    }
    this.isDrawing = false;
    this.snapshot = null;
    for (const tool of ['Pen', 'Arrow', 'Eraser', 'Text', 'Rectangle', 'Highlighter']) {
      this['is' + tool + 'Active'] = false;
      this.toolbar?.querySelector('#drawtion-' + tool.toLowerCase())?.classList.remove('active');
    }
    if (this.ctx) this.ctx.globalAlpha = 1;
    if (this.canvas) {
      this.canvas.classList.remove('active', 'text-mode');
      this.canvas.style.cursor = 'default';
    }
    if (this.dropdown) this.dropdown.style.display = 'none';
    if (this.shareMenu) this.shareMenu.style.display = 'none';
    document.activeElement?.closest?.('.drawtion-textbox-wrapper') && document.activeElement.blur();
    document.body.classList.remove('drawtion-drawing-mode');
    this.syncCursorMode();
  }

  syncCursorMode() {
    const idle = !['Pen', 'Arrow', 'Eraser', 'Text', 'Rectangle', 'Highlighter']
      .some(tool => this['is' + tool + 'Active']);
    const button = this.toolbar?.querySelector('#drawtion-cursor');
    if (button) {
      button.classList.toggle('active', idle);
      button.setAttribute('aria-pressed', String(idle));
    }
    document.body.classList.toggle('drawtion-cursor-mode', idle);
  }

  setupCursorMode() {
    this.cursorObserver?.disconnect();
    this.toolbar.querySelector('#drawtion-cursor').addEventListener('click', (event) => {
      event.stopPropagation();
      this.activateCursorMode();
    });
    // Existing tools update their active classes, including after async permission checks.
    this.cursorObserver = new MutationObserver(records => {
      if (records.some(r => r.target.id !== 'drawtion-cursor')) this.syncCursorMode();
    });
    this.cursorObserver.observe(this.toolbar, {subtree: true, attributes: true, attributeFilter: ['class']});
    this.syncCursorMode();
  }

  async showCursorIntroduction() {
    const key = 'jotlayer_cursor_board_intro_v1';
    const stored = await chrome.storage.local.get([key, 'jotlayer_cursor_update_pending']);
    if (stored[key] || !stored.jotlayer_cursor_update_pending || !this.toolbar) return;
    await chrome.storage.local.set({[key]: true, jotlayer_cursor_update_pending: false});
    if (!this.toolbar) return;
    const notice = document.createElement('div');
    notice.className = 'drawtion-cursor-intro';
    notice.setAttribute('role', 'dialog');
    notice.setAttribute('aria-label', window.jlText('updateFeaturesTitle'));
    const title = document.createElement('h2');
    title.textContent = window.jlText('updateFeaturesTitle');
    const body = document.createElement('p');
    body.textContent = window.jlText('updateCursorBody');
    const cursorTitle = document.createElement('h3');
    cursorTitle.textContent = window.jlText('toolCursor');
    const boardTitle = document.createElement('h3');
    boardTitle.textContent = window.jlText('tourBoardTitle');
    const boardBody = document.createElement('p');
    boardBody.textContent = window.jlText('updateBoardBody');
    const done = document.createElement('button');
    done.textContent = window.jlText('cursorUpdateCta');
    done.onclick = () => { this.activateCursorMode(); notice.remove(); };
    notice.append(title, cursorTitle, body, boardTitle, boardBody, done);
    document.body.appendChild(notice);
    this.cursorIntroduction = notice;
  }

  createToolbar() {
    this.toolbar = document.createElement('div');
    this.toolbar.className = 'drawtion-toolbar';
    this.toolbar.style.zIndex = '100000';
    this.toolbar.innerHTML = `
      <button id="drawtion-cursor" title="${window.jlText('toolCursor')}" aria-label="${window.jlText('toolCursor')}" aria-pressed="true" class="active">
        <svg viewBox="0 0 24 24"><path d="M5 3l14 10-7 1-3 7z"/></svg>
      </button>
      <button id="drawtion-pen" title="${window.jlText('toolPen')}">
        <svg viewBox="0 0 24 24">
          <path d="M4 20h4L18.5 9.5a2.83 2.83 0 0 0-4-4L4 16v4z"/>
          <path d="M13.5 6.5l4 4"/>
        </svg>
      </button>
      <button id="drawtion-arrow" title="${window.jlText('toolArrow')}">
        <svg viewBox="0 0 24 24">
          <path d="M4 12h15"/>
          <path d="M13 6l6 6-6 6"/>
        </svg>
      </button>
      <button id="drawtion-eraser" title="${window.jlText('toolEraser')}">
        <svg viewBox="0 0 24 24">
          <path d="M19 20H8.5l-4.21-4.3a1 1 0 0 1 0-1.41l10-10a1 1 0 0 1 1.41 0l5 5a1 1 0 0 1 0 1.41L11.5 20"/>
          <path d="M18 13.3l-6.3-6.3"/>
        </svg>
      </button>
      <button id="drawtion-text" title="${window.jlText('toolText')}">
        <svg viewBox="0 0 24 24">
          <path d="M5 7V5h14v2"/>
          <path d="M12 5v14"/>
          <path d="M9 19h6"/>
        </svg>
      </button>
      <button id="drawtion-rectangle" title="${window.jlText('toolRectangle')}">
        <svg viewBox="0 0 24 24">
          <rect x="4" y="6" width="16" height="12" rx="2"/>
        </svg>
      </button>
      <button id="drawtion-highlighter" title="${window.jlText('toolHighlighter')}">
        <svg viewBox="0 0 24 24">
          <path d="M15.8 3.2l5 5-6.6 6.6-5-5z"/>
          <path d="M9.2 9.8L5.8 13.2V17h3.8l3.4-3.4"/>
          <path d="M4 21h16" stroke-width="2.4"/>
        </svg>
      </button>
      <div class="drawtion-toolbar-sep"></div>
      <button id="drawtion-board" title="${window.jlText('toolBoard')}">
        <svg viewBox="0 0 24 24">
          <rect x="3" y="4" width="18" height="16" rx="2.5"/>
          <path d="M7 14.5c1.6-2.8 2.7.9 4.3-1.9s2.7.9 4.3-1.9"/>
        </svg>
      </button>
      <button id="drawtion-share" title="${window.jlText('toolShare')}">
        <svg viewBox="0 0 24 24">
          <circle cx="6" cy="12" r="2.5"/>
          <circle cx="18" cy="6" r="2.5"/>
          <circle cx="18" cy="18" r="2.5"/>
          <path d="M8.3 10.8l7.4-3.6"/>
          <path d="M8.3 13.2l7.4 3.6"/>
        </svg>
      </button>
      <button id="drawtion-clear" title="${window.jlText('toolClear')}">
        <svg viewBox="0 0 24 24">
          <path d="M4 7h16"/>
          <path d="M10 11v6"/>
          <path d="M14 11v6"/>
          <path d="M5.5 7l.9 12a2 2 0 0 0 2 1.9h7.2a2 2 0 0 0 2-1.9l.9-12"/>
          <path d="M9 7V4.6a.6.6 0 0 1 .6-.6h4.8a.6.6 0 0 1 .6.6V7"/>
        </svg>
      </button>
      <div class="drawtion-toolbar-sep"></div>
      <button id="drawtion-close" title="${window.jlText('toolCloseToolbar')}">
        <svg viewBox="0 0 24 24">
          <path d="M6.5 6.5l11 11"/>
          <path d="M17.5 6.5l-11 11"/>
        </svg>
      </button>
    `;
    document.body.appendChild(this.toolbar);
    this.setupToolbarDrag();
  }

  createDropdown() {
    this.dropdown = document.createElement('div');
    this.dropdown.className = 'drawtion-dropdown';
    this.dropdown.style.display = 'none';
    this.dropdown.style.zIndex = '100000';
    this.dropdown.innerHTML = `
      <div class="drawtion-dropdown-section">
        <div class="drawtion-dropdown-label">${window.jlText('panelColor')}</div>
        <div class="drawtion-palette">
          ${this.presetColors.map(color => `
            <button class="drawtion-palette-color" data-color="${color}" style="background:${color}"></button>
          `).join('')}
        </div>
        <label class="drawtion-custom-color">
          <input type="color" id="drawtion-color" class="drawtion-color-picker" value="${this.currentColor}" title="${window.jlText('panelCustomColorTitle')}">
          <span>${window.jlText('panelCustom')}</span>
        </label>
      </div>
      <div class="drawtion-fill-style-section" style="display: none;">
        <div class="drawtion-fill-style-label">${window.jlText('panelFillStyle')}</div>
        <div class="drawtion-fill-options">
          <label class="drawtion-fill-option">
            <input type="radio" name="drawtion-fill-style" value="outline" checked>
            <span>${window.jlText('panelFillBorder')}</span>
          </label>
          <label class="drawtion-fill-option">
            <input type="radio" name="drawtion-fill-style" value="solid">
            <span>${window.jlText('panelFillSolid')}</span>
          </label>
        </div>
      </div>
      <div class="drawtion-thickness-section">
        <div class="drawtion-thickness-label">${window.jlText('panelThickness')}</div>
        <input type="range" id="drawtion-width" class="drawtion-width-slider" min="1" max="40" value="${this.currentPenWidth}" title="${window.jlText('panelWidthTitle')}">
        <div class="drawtion-thickness-labels">
          <span>${window.jlText('panelThin')}</span>
          <span>${window.jlText('panelThick')}</span>
        </div>
      </div>
    `;
    document.body.appendChild(this.dropdown);
  }

  createShareMenu() {
    this.shareMenu = document.createElement('div');
    this.shareMenu.className = 'drawtion-share-menu';
    this.shareMenu.style.display = 'none';
    this.shareMenu.style.zIndex = '100001';
    this.shareMenu.innerHTML = `
      <button class="drawtion-share-option" id="drawtion-share-pdf" type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z"/>
          <path d="M14 3v5h5"/>
          <path d="M9 13h6"/>
          <path d="M9 17h4"/>
        </svg>
        <div class="drawtion-share-option-text">
          <div class="drawtion-share-option-title">${window.jlText('sharePdfTitle')}</div>
          <div class="drawtion-share-option-desc">${window.jlText('sharePdfDesc')}</div>
        </div>
      </button>
      <button class="drawtion-share-option" id="drawtion-share-image" type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2"/>
          <circle cx="8.5" cy="10" r="1.5"/>
          <path d="M21 16l-5-5-9 8"/>
        </svg>
        <div class="drawtion-share-option-text">
          <div class="drawtion-share-option-title">${window.jlText('shareImageTitle')}</div>
          <div class="drawtion-share-option-desc">${window.jlText('shareImageDesc')}</div>
        </div>
      </button>
    `;
    document.body.appendChild(this.shareMenu);
  }

  setupToolbarDrag() {
    let isDragging = false;
    let currentX;
    let currentY;
    let initialX;
    let initialY;
    let xOffset = 0;
    let yOffset = 0;

    this.toolbar.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      initialX = e.clientX - xOffset;
      initialY = e.clientY - yOffset;
      isDragging = true;
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      e.preventDefault();
      currentX = e.clientX - initialX;
      currentY = e.clientY - initialY;
      xOffset = currentX;
      yOffset = currentY;
      this.toolbar.style.transform = `translate(${currentX}px, ${currentY}px)`;
      this.dropdown.style.transform = `translate(${currentX}px, ${currentY}px)`;
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
    });
  }

  setupEventListeners() {
    const penButton = this.toolbar.querySelector('#drawtion-pen');
    const arrowButton = this.toolbar.querySelector('#drawtion-arrow');
    const eraserButton = this.toolbar.querySelector('#drawtion-eraser');
    const textButton = this.toolbar.querySelector('#drawtion-text');
    const clearButton = this.toolbar.querySelector('#drawtion-clear');
    const closeButton = this.toolbar.querySelector('#drawtion-close');
    const shareButton = this.toolbar.querySelector('#drawtion-share');
    const colorPicker = this.dropdown.querySelector('#drawtion-color');
    const widthSlider = this.dropdown.querySelector('#drawtion-width');
    const paletteButtons = this.dropdown.querySelectorAll('.drawtion-palette-color');
    const rectangleButton = this.toolbar.querySelector('#drawtion-rectangle');
    const highlighterButton = this.toolbar.querySelector('#drawtion-highlighter');
    const boardButton = this.toolbar.querySelector('#drawtion-board');
    const fillStyleInputs = this.dropdown.querySelectorAll('input[name="drawtion-fill-style"]');

    // Pen button toggle
    penButton.addEventListener('click', (e) => {
      e.stopPropagation();

      // Check permission before activating
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }
      const rect = penButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isPenActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'flex' : 'none';
      this.isPenActive = willShow;
      this.isArrowActive = false; // Reset arrow
      this.isEraserActive = false;
      this.isTextActive = false;
      this.canvas.classList.toggle('active', willShow);
      this.canvas.classList.remove('text-mode');
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';
      penButton.classList.toggle('active', willShow);
      arrowButton.classList.remove('active');
      eraserButton.classList.remove('active');
      textButton.classList.remove('active');
      // Show color section, hide if eraser
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = 'block';
      const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
      if (thicknessSection) thicknessSection.style.display = 'flex'; // Ensure thickness is shown for pen

      const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
      if (fillStyleSection) fillStyleSection.style.display = 'none';

      // Update slider to pen width
      widthSlider.value = this.currentPenWidth;
      this.ctx.lineWidth = this.currentPenWidth;
    });

    // Arrow button toggle
    arrowButton.addEventListener('click', async (e) => {
      e.stopPropagation();

      // Check permission before activating
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }

      // FEATURE GATE: Check if user is Pro
      const status = await this.supabaseHelper.getSubscriptionStatus();
      if (status.success && !status.data.is_pro) {
        this.showFeatureLockedPrompt(window.jlText('toolArrow'));
        return;
      }

      const rect = arrowButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isArrowActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'flex' : 'none';

      this.isArrowActive = willShow;
      this.isPenActive = false;
      this.isEraserActive = false;
      this.isTextActive = false;

      this.canvas.classList.toggle('active', willShow);
      this.canvas.classList.remove('text-mode');
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';

      arrowButton.classList.toggle('active', willShow);
      penButton.classList.remove('active');
      eraserButton.classList.remove('active');
      textButton.classList.remove('active');

      // Show color section
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = 'block';

      // Hide thickness for arrow (using default/pen width logic is usually fine but let's hide for simplicity or use pen width)
      // Decision: Use pen width setting for arrow too, so Show thickness section
      const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
      if (thicknessSection) thicknessSection.style.display = 'flex';

      const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
      if (fillStyleSection) fillStyleSection.style.display = 'none';

      // Update slider to pen width (shared)
      widthSlider.value = this.currentPenWidth;
      this.ctx.lineWidth = this.currentPenWidth;
    });

    // Eraser button toggle
    eraserButton.addEventListener('click', (e) => {
      e.stopPropagation();

      // Check permission before activating
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }
      const rect = eraserButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isEraserActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'flex' : 'none';
      this.isEraserActive = willShow;
      this.isPenActive = false;
      this.isArrowActive = false;
      this.isTextActive = false;
      this.canvas.classList.toggle('active', willShow);
      this.canvas.classList.remove('text-mode');
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';
      eraserButton.classList.toggle('active', willShow);
      penButton.classList.remove('active');
      arrowButton.classList.remove('active');
      textButton.classList.remove('active');
      // Hide color section when eraser is active
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = willShow ? 'none' : 'block';

      const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
      if (thicknessSection) thicknessSection.style.display = 'flex'; // Ensure thickness is shown for eraser

      const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
      if (fillStyleSection) fillStyleSection.style.display = 'none';

      // Update slider to eraser width
      widthSlider.value = this.currentEraserWidth;
    });

    // Text button toggle
    textButton.addEventListener('click', (e) => {
      e.stopPropagation();

      // Check permission before activating
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }
      const rect = textButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }

      const willShow = !this.isTextActive || this.dropdown.style.display === 'none';

      // Toggle logic
      if (this.isTextActive && this.dropdown.style.display !== 'none') {
        // If already active and dropdown open, maybe close dropdown?
        // But usually clicking tool again toggles it off.
        // Let's stick to standard toggle behavior:
        this.isTextActive = false;
        this.dropdown.style.display = 'none';
      } else {
        this.isTextActive = true;
        // Show dropdown for color selection
        this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
        this.dropdown.style.left = `${left}px`;
        this.dropdown.style.display = 'flex';

        // Update UI
        const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
        if (colorSection) colorSection.style.display = 'block';

        // Hide thickness section for text (optional, but good UX since slider doesn't affect text size yet)
        const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
        if (thicknessSection) thicknessSection.style.display = 'none';

        const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
        if (fillStyleSection) fillStyleSection.style.display = 'none';
      }

      this.isPenActive = false;
      this.isArrowActive = false;
      this.isEraserActive = false;

      this.canvas.classList.toggle('active', this.isTextActive);
      this.canvas.classList.toggle('text-mode', this.isTextActive);

      textButton.classList.toggle('active', this.isTextActive);
      penButton.classList.remove('active');
      eraserButton.classList.remove('active');
      arrowButton.classList.remove('active');
      rectangleButton.classList.remove('active');
    });

    // Rectangle button toggle
    rectangleButton.addEventListener('click', async (e) => {
      e.stopPropagation();

      // Check permission
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }

      // Pro feature check (optional, but requested for Arrow so maybe for Rect too? sticking to basics for now unless prompted)
      // FEATURE GATE: Check if user is Pro
      const status = await this.supabaseHelper.getSubscriptionStatus();
      if (status.success && !status.data.is_pro) {
        this.showFeatureLockedPrompt(window.jlText('toolRectangle'));
        return;
      }

      const rect = rectangleButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }

      const willShow = !this.isRectangleActive || this.dropdown.style.display === 'none';

      if (this.isRectangleActive && this.dropdown.style.display !== 'none') {
        this.isRectangleActive = false;
        this.dropdown.style.display = 'none';
      } else {
        this.isRectangleActive = true;
        this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
        this.dropdown.style.left = `${left}px`;
        this.dropdown.style.display = 'flex';

        // Show color section
        const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
        if (colorSection) colorSection.style.display = 'block';

        // Show Fill Style section
        const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
        if (fillStyleSection) fillStyleSection.style.display = 'flex';

        // Hide thickness (rectangles have fixed border width usually, or use pen width? let's hide for simplicity)
        const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
        if (thicknessSection) thicknessSection.style.display = 'flex'; // Use thickness for border
      }

      this.isPenActive = false;
      this.isArrowActive = false;
      this.isEraserActive = false;
      this.isTextActive = false;

      this.canvas.classList.toggle('active', this.isRectangleActive);
      this.canvas.classList.remove('text-mode');
      this.canvas.style.cursor = this.isRectangleActive ? 'crosshair' : 'default';

      rectangleButton.classList.toggle('active', this.isRectangleActive);
      penButton.classList.remove('active');
      eraserButton.classList.remove('active');
      arrowButton.classList.remove('active');
      textButton.classList.remove('active');
      highlighterButton.classList.remove('active');
    });

    // Highlighter button toggle
    highlighterButton.addEventListener('click', (e) => {
      e.stopPropagation();

      // Check permission before activating
      if (this.pagePermission && !this.pagePermission.canDraw &&
        (this.pagePermission.reason === 'Page limit reached' || this.pagePermission.reason === 'Page limit exceeded')) {
        this.showUpgradePrompt(this.pagePermission);
        return;
      }

      const rect = highlighterButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isHighlighterActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'flex' : 'none';
      this.isHighlighterActive = willShow;
      this.isPenActive = false;
      this.isArrowActive = false;
      this.isEraserActive = false;
      this.isTextActive = false;
      this.isRectangleActive = false;
      this.canvas.classList.toggle('active', willShow);
      this.canvas.classList.remove('text-mode');
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';
      highlighterButton.classList.toggle('active', willShow);
      penButton.classList.remove('active');
      arrowButton.classList.remove('active');
      eraserButton.classList.remove('active');
      textButton.classList.remove('active');
      rectangleButton.classList.remove('active');

      // Show color section, show thickness
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = 'block';
      const thicknessSection = this.dropdown.querySelector('.drawtion-thickness-section');
      if (thicknessSection) thicknessSection.style.display = 'flex';
      const fillStyleSection = this.dropdown.querySelector('.drawtion-fill-style-section');
      if (fillStyleSection) fillStyleSection.style.display = 'none';

      // Update slider to highlighter width
      widthSlider.value = this.currentHighlighterWidth;
      this.ctx.lineWidth = this.currentHighlighterWidth;
    });

    // Fill Style Selection
    fillStyleInputs.forEach(input => {
      input.addEventListener('change', (e) => {
        this.currentRectangleStyle = e.target.value;
      });
    });

    // Hide dropdown on outside click, do not deactivate pen/eraser
    //sample comment
    document.addEventListener('mousedown', (e) => {
      if (!this.dropdown.contains(e.target) && !this.toolbar.contains(e.target)) {
        this.dropdown.style.display = 'none';
      }
      if (!this.shareMenu.contains(e.target) && !this.toolbar.contains(e.target)) {
        this.shareMenu.style.display = 'none';
      }
    });

    // Palette color selection
    paletteButtons.forEach(btn => {
      btn.addEventListener('click', (e) => {
        this.currentColor = btn.getAttribute('data-color');
        this.ctx.strokeStyle = this.currentColor;
        colorPicker.value = this.currentColor;
        paletteButtons.forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');

        // Close dropdown on selection as requested
        this.dropdown.style.display = 'none';
      });
    });

    // Custom color picker
    colorPicker.addEventListener('input', (e) => {
      this.currentColor = e.target.value;
      this.ctx.strokeStyle = this.currentColor;
      paletteButtons.forEach(b => b.classList.remove('selected'));
    });

    // Thickness slider
    widthSlider.addEventListener('input', (e) => {
      const newWidth = parseInt(e.target.value);
      if (this.isPenActive || this.isArrowActive) { // Update for both
        this.currentPenWidth = newWidth;
        this.ctx.lineWidth = this.currentPenWidth;
      } else if (this.isEraserActive) {
        this.currentEraserWidth = newWidth;
      } else if (this.isHighlighterActive) {
        this.currentHighlighterWidth = newWidth;
        this.ctx.lineWidth = this.currentHighlighterWidth;
      }
      this.saveSettings();
    });

    // Board button - drops an embedded Excalidraw board into the Notion page
    boardButton.addEventListener('click', (e) => {
      e.stopPropagation();
      this.insertBoard();
    });

    // Clear button with confirmation
    clearButton.addEventListener('click', () => {
      if (confirm(window.jlText('confirmClear'))) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.clearTextBoxes();
        this.clearRectangles(); // Clear rectangles

        // Explicitly clear local storage to prevent persistence zombies
        try {
          const storageKey = this.getStorageKey();
          localStorage.removeItem(`drawtion_${storageKey}`);
          this.log('Deleted local storage backup');
        } catch (e) {
          this.warn('Could not clear local storage');
        }

        this.saveDrawing();
        // Also delete from Supabase
        this.supabaseHelper.deleteDrawing(this.currentPageUrl)
          .then(response => {
            if (response.success) {
              this.log('Drawing deleted from Supabase');
            } else {
              this.log('Supabase delete skipped:', response.error);
            }
          })
          .catch(error => {
            this.warn('Supabase delete error:', error);
          });
      }
    });

    // Close button to hide toolbar
    closeButton.addEventListener('click', () => {
      this.activateCursorMode();
      this.toolbar.style.display = 'none';
      this.dropdown.style.display = 'none';
      // Deactivate all tools
      this.isPenActive = false;
      this.isArrowActive = false;
      this.isEraserActive = false;
      this.isTextActive = false;
      this.isRectangleActive = false;
      this.isHighlighterActive = false;
      this.canvas.classList.remove('active', 'text-mode');
      penButton.classList.remove('active');
      arrowButton.classList.remove('active');
      eraserButton.classList.remove('active');
      textButton.classList.remove('active');
      rectangleButton.classList.remove('active');
      highlighterButton.classList.remove('active');
    });

    // Share menu (PDF / viewport image)
    shareButton.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = shareButton.getBoundingClientRect();
      const menuWidth = this.shareMenu.offsetWidth || 280;
      let left = rect.right + window.scrollX - menuWidth;
      if (left < 8) left = 8;
      const willShow = this.shareMenu.style.display === 'none';
      this.shareMenu.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.shareMenu.style.left = `${left}px`;
      this.shareMenu.style.display = willShow ? 'flex' : 'none';
    });

    const sharePdfOption = this.shareMenu.querySelector('#drawtion-share-pdf');
    const shareImageOption = this.shareMenu.querySelector('#drawtion-share-image');
    sharePdfOption.addEventListener('click', () => {
      this.shareMenu.style.display = 'none';
      this.shareAsPdf();
    });
    shareImageOption.addEventListener('click', () => {
      this.shareMenu.style.display = 'none';
      this.shareAsImage();
    });

    // Drawing and text events via Window Capture Firewall
    // This intercepts ALL events before Notion sees them when drawing tools are active
    window.addEventListener('pointerdown', (e) => {
      // Allow interactions with our own UI
      // Fix: Check if target is an Element before calling closest
      const target = e.target.nodeType === Node.TEXT_NODE ? e.target.parentElement : e.target;
      if (!target || !target.closest) return; // Safety check

      if (target.closest('.drawtion-cursor-intro') ||
        target.closest('.drawtion-toolbar') ||
        target.closest('.drawtion-dropdown') ||
        target.closest('.drawtion-textbox-wrapper') ||
        target.closest('.drawtion-rectangle-wrapper') ||
        target.closest('.drawtion-login-overlay')) {
        return;
      }

      // Handle text tool
      if (this.isTextActive) {
        // Only intercept if clicking on the canvas area/page content
        // (logic simplified for now, assuming text tool usage implies interception)
        // Check if we clicked on an existing text box handled by the exemption above

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        // Close dropdown if open
        if (this.dropdown.style.display !== 'none') {
          this.dropdown.style.display = 'none';
        }

        this.createTextBox(e.clientX, e.clientY);
        return;
      }

      // Handle drawing tools
      if (!this.isPenActive && !this.isEraserActive && !this.isArrowActive && !this.isRectangleActive && !this.isHighlighterActive) return;

      // FIREWALL: Stop this event from reaching Notion
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      // Close dropdown if open (fix for click-outside broken by firewall)
      if (this.dropdown.style.display !== 'none') {
        this.dropdown.style.display = 'none';
      }

      // Capture pointer to window to track movement outside elements if needed
      // (Using window capture is implicit for global listeners usually, but explicit capture 
      // on canvas helps if we were binding to canvas, here we are binding to window)

      this.isDrawing = true;
      const coords = this.getCanvasCoordinates(e);
      this.startX = coords.x; // Store start for arrow
      this.startY = coords.y;

      if (this.isRectangleActive) {
        this.createRectangle(coords.x, coords.y);
      } else if (this.isPenActive) {
        this.ctx.beginPath();
        this.ctx.moveTo(coords.x, coords.y);
      } else if (this.isEraserActive) {
        this.eraseAt(coords.x, coords.y);
      } else if (this.isArrowActive) {
        // Prepare preview snapshot
        this.snapshot = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
      } else if (this.isHighlighterActive) {
        this.ctx.globalAlpha = 0.2;
        this.ctx.lineWidth = this.currentHighlighterWidth;
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
        this.lastHighlighterX = coords.x;
        this.lastHighlighterY = coords.y;
      }
    }, { capture: true });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDrawing || (!this.isPenActive && !this.isEraserActive && !this.isArrowActive && !this.isRectangleActive && !this.isHighlighterActive)) return;

      // FIREWALL
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const coords = this.getCanvasCoordinates(e);
      if (this.isPenActive) {
        this.ctx.lineTo(coords.x, coords.y);
        this.ctx.stroke();
      } else if (this.isEraserActive) {
        this.eraseAt(coords.x, coords.y);
      } else if (this.isArrowActive) {
        // Restore snapshot to clear previous frame of arrow preview
        if (this.snapshot) {
          this.ctx.putImageData(this.snapshot, 0, 0);
        }
        this.drawArrow(this.ctx, this.startX, this.startY, coords.x, coords.y);
      } else if (this.isRectangleActive) {
        this.updateRectanglePreview(coords.x, coords.y);
      } else if (this.isHighlighterActive) {
        // Draw individual segments to prevent opacity accumulation
        this.ctx.beginPath();
        this.ctx.moveTo(this.lastHighlighterX, this.lastHighlighterY);
        this.ctx.lineTo(coords.x, coords.y);
        this.ctx.stroke();
        this.lastHighlighterX = coords.x;
        this.lastHighlighterY = coords.y;
      }
    }, { capture: true });

    window.addEventListener('pointerup', (e) => {
      if (!this.isDrawing) return;

      if (this.isPenActive || this.isEraserActive || this.isArrowActive || this.isRectangleActive || this.isHighlighterActive) {
        // FIREWALL
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        this.isDrawing = false;
        this.snapshot = null;
        if (this.isRectangleActive) {
          this.finalizeRectangle();
        }
        if (this.isHighlighterActive) {
          this.ctx.globalAlpha = 1.0; // Reset alpha
        }
        this.saveDrawing();
      }
    }, { capture: true }); // Capture helps ensure we get the up event even if something tries to stop it
  }


  // Helper to draw an arrow
  drawArrow(ctx, fromx, fromy, tox, toy) {
    const headlen = 15; // length of head in pixels
    const dx = tox - fromx;
    const dy = toy - fromy;
    const angle = Math.atan2(dy, dx);

    ctx.beginPath();
    ctx.moveTo(fromx, fromy);
    ctx.lineTo(tox, toy);
    ctx.stroke();

    // Draw Arrowhead
    ctx.beginPath();
    ctx.moveTo(tox, toy);
    ctx.lineTo(tox - headlen * Math.cos(angle - Math.PI / 6), toy - headlen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(tox, toy);
    ctx.lineTo(tox - headlen * Math.cos(angle + Math.PI / 6), toy - headlen * Math.sin(angle + Math.PI / 6));
    ctx.stroke();
  }

  observeUrlChanges() {
    const notifyChange = () => {
      const newUrl = window.location.href;
      if (newUrl !== this.currentPageUrl) {
        this.onUrlChanged(newUrl);
      }
    };

    // Hook history API changes (SPA navigations)
    const originalPushState = history.pushState;
    history.pushState = function () {
      const result = originalPushState.apply(this, arguments);
      setTimeout(notifyChange, 0);
      return result;
    };

    const originalReplaceState = history.replaceState;
    history.replaceState = function () {
      const result = originalReplaceState.apply(this, arguments);
      setTimeout(notifyChange, 0);
      return result;
    };

    // Back/forward and hash changes
    window.addEventListener('popstate', notifyChange);
    window.addEventListener('hashchange', notifyChange);

    // Periodic URL polling to handle SPA navigations we cannot hook
    if (!this._urlPoller) {
      this._urlPoller = setInterval(notifyChange, 500);
    }
  }

  // Helper to get sanitized storage key (INCLUDES query params)
  getStorageKey() {
    try {
      const url = new URL(this.currentPageUrl);
      // Use origin + pathname + search as base key to differentiate views
      let key = url.origin + url.pathname + url.search;

      // SEGREGATION: Append User ID if available to prevent data mixing
      if (this.supabaseHelper && this.supabaseHelper.currentUser && this.supabaseHelper.currentUser.id) {
        key += `_${this.supabaseHelper.currentUser.id}`;
      }

      return key;
    } catch (e) {
      // Fallback
      let key = this.currentPageUrl;
      if (this.supabaseHelper && this.supabaseHelper.currentUser && this.supabaseHelper.currentUser.id) {
        key += `_${this.supabaseHelper.currentUser.id}`;
      }
      return key;
    }
  }

  onUrlChanged(newUrl) {
    if (newUrl === this.currentPageUrl) return;

    this.log('URL Changed:', newUrl);

    // CRITICAL: Disable saving immediately to prevent data corruption during transition
    this.isLoaded = false;
    this.currentPageUrl = newUrl;

    // Check authentication and subscription again for the new page
    this.supabaseHelper.canDrawOnPage(newUrl).then(result => {
      this.pagePermission = result;
      // Re-initialize for the new page context regardless of permission (tools will be locked)
      this.reinitializeCanvas();
    });
  }

  // Remove canvas helper
  removeCanvas() {
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }
    // Also remove text boxes
    // Also remove text boxes
    this.clearTextBoxes();
    this.clearRectangles();
  }

  // Robust re-initialization that handles Notion's DOM destruction
  reinitializeCanvas() {
    this.log('Reinitializing canvas...');

    // 1. Reset state
    if (this.canvas) { // Ensure canvas exists before trying to remove it
      this.canvas.remove();
    }
    this.canvas = null;
    this.ctx = null;
    this.isLoaded = false; // Block saves
    this.hasRendered = false; // Reset render tracking
    this.hasRendered = false; // Reset render tracking
    this.clearTextBoxes(); // Fix leakage: Explicitly remove old text boxes
    this.clearRectangles();

    // Reset idle prompt for new page so they can see it again eventually (optional, or per session)
    // User request implies "when user... draws... and stays idle". Usually per session is better but 
    // resetting here allows it to show once per page which is reasonable.
    this.hasShownIdlePrompt = false;
    // Remove existing rate banner on page change to prevent stacking
    if (this.currentRateBanner && this.currentRateBanner.parentNode) {
      this.currentRateBanner.remove();
      this.currentRateBanner = null;
    }
    this.hasShownRatePrompt = false;
    clearTimeout(this.idleTimer);

    // Trigger upsell warning immediately on load (User Request)
    // Trigger upsell warning immediately on load (User Request)
    setTimeout(() => this.showPageBanners(), 1000);

    // 2. Find the new scroller (Notion likely replaced it)
    // We must find the MAIN scroller, not the sidebar scroller (which is narrow)
    const scrollers = document.querySelectorAll('.notion-scroller');
    let bestScroller = null;
    let maxWidth = 0;

    scrollers.forEach(scroller => {
      // The main scroller is usually the widest one
      if (scroller.clientWidth > maxWidth) {
        maxWidth = scroller.clientWidth;
        bestScroller = scroller;
      }
    });

    this.scrollContainer = bestScroller;

    if (!this.scrollContainer) {
      // If scroller isn't ready, wait and retry
      this.log('Scroller not found, retrying initialization...');
      setTimeout(() => this.reinitializeCanvas(), 500);
      return;
    }

    this.log(`Attached to scroller with width: ${this.scrollContainer.clientWidth}px`);

    // 3. Create fresh canvas
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'drawtion-canvas';
    this.canvas.style.position = 'absolute';
    this.canvas.style.top = '0';
    this.canvas.style.left = '0';
    this.canvas.style.zIndex = '2147483647'; // Max z-index
    this.canvas.style.touchAction = 'none'; // Prevent scrolling while drawing
    this.canvas.style.userSelect = 'none';

    // 4. Size it
    this.resizeCanvasPreserve(); // This will help set initial size

    // 5. Attach to DOM
    this.scrollContainer.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    // 6. Restore Context Settings
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
    this.ctx.strokeStyle = this.currentColor;
    this.ctx.lineWidth = this.isEraserActive ? this.currentEraserWidth : this.currentPenWidth;

    // Restore active state (cursor and pointer-events) if tool was active
    if (this.isPenActive || this.isEraserActive) {
      this.canvas.classList.add('active');
      this.canvas.style.cursor = 'crosshair';
    } else if (this.isTextActive) {
      this.canvas.classList.add('active');
      this.canvas.classList.add('text-mode');
    }

    // 7. Re-attach Listeners
    // We need to remove old ones first to be safe, but creating new canvas handles most of it.
    // However, window-level listeners need care. setupEventListeners handles checks.
    // The event listeners are attached to `window` or `document` and are not tied to the canvas element itself.
    // So, they don't need to be re-attached here.
    // The `setupEventListeners` method is called once during initial `init()`.
    // this.setupEventListeners(); // REMOVED: Prevent duplicate listeners
    this.setupResizeObserver();

    // 9. Load Data
    this.loadSavedDrawing();
  }

  setupResizeObserver() {
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
    }

    try {
      const ro = new ResizeObserver(() => {
        this.resizeCanvasPreserve();
      });

      if (this.scrollContainer) {
        ro.observe(this.scrollContainer);
        Array.from(this.scrollContainer.children).forEach(child => {
          ro.observe(child);
        });
      }
      ro.observe(document.body);
      this._resizeObserver = ro;
    } catch (_) {
      // Ignore if not supported
    }
  }

  disableDrawingTools() {
    // Hide toolbar and dropdown
    if (this.toolbar) this.toolbar.style.display = 'none';
    if (this.dropdown) this.dropdown.style.display = 'none';

    // Disable canvas interactions
    if (this.canvas) {
      this.canvas.classList.remove('active', 'text-mode');
      this.canvas.style.pointerEvents = 'none';
    }

    // Reset tool states
    this.isPenActive = false;
    this.isEraserActive = false;
    this.isTextActive = false;
  }

  enableDrawingTools() {
    // Show toolbar
    if (this.toolbar) this.toolbar.style.display = 'flex';

    // Re-enable canvas (pointer-events controlled by active class)
    if (this.canvas) {
      this.canvas.style.pointerEvents = '';
    }

    // Remove any existing upgrade prompts
    if (this.upgradeOverlay) {
      this.upgradeOverlay.remove();
      this.upgradeOverlay = null;
    }
    if (this.upgradePrompt) {
      this.upgradePrompt.remove();
      this.upgradePrompt = null;
    }
  }

  reinitializeScrollTracking(retryCount = 0) {
    // Remove old scroll listener if exists
    if (this._scrollListener && this.scrollContainer) {
      this.scrollContainer.removeEventListener('scroll', this._scrollListener);
    }

    // Try to find scroll container
    const scrollContainer = document.querySelector('.notion-scroller');

    if (!scrollContainer && retryCount < 10) {
      // Retry after a short delay if container not found
      setTimeout(() => this.reinitializeScrollTracking(retryCount + 1), 200);
      return;
    }

    // Use found container or fallback to body
    this.scrollContainer = scrollContainer || document.body;

    // Ensure canvas is in the correct container (e.g. if found after retry)
    if (this.canvas && this.canvas.parentNode !== this.scrollContainer) {
      this.scrollContainer.appendChild(this.canvas);
      // Trigger resize to match new container dimensions
      const resizeEvent = new Event('resize');
      window.dispatchEvent(resizeEvent);
    }

    // Create and attach new scroll listener
    this._scrollListener = () => this.updateScrollOffset();
    this.scrollContainer.addEventListener('scroll', this._scrollListener);

    // Update scroll offset immediately
    this.updateScrollOffset();
  }

  updateScrollOffset() {
    this.scrollOffset.x = this.scrollContainer.scrollLeft || 0;
    this.scrollOffset.y = this.scrollContainer.scrollTop || 0;

    // Canvas moves naturally with the scroller, so no transform needed
    this.canvas.style.transform = 'none';

    // Text boxes now also move naturally with the scroller (absolute positioning)
    // No manual transform update needed
  }

  getCanvasCoordinates(e) {
    // Robust coordinate calculation relative to the canvas, regardless of event target
    // This is necessary because we use window-level capture and e.target might be
    // an underlying text element if pointer-events falls through
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }

  eraseAt(x, y) {
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'destination-out';
    this.ctx.beginPath();
    this.ctx.arc(x, y, this.currentEraserWidth / 2, 0, 2 * Math.PI, false);
    this.ctx.fill();
    this.ctx.restore();
  }

  createTextBox(clientX, clientY) {
    // Calculate coordinates relative to the scroll container
    // We can use the canvas BoundingRect to help localize the point since canvas is 
    // top-0/left-0 in the scroll container
    const canvasRect = this.canvas.getBoundingClientRect();
    const x = clientX - canvasRect.left;
    const y = clientY - canvasRect.top;

    this.log('Creating text box at relative layout:', x, y);

    // Create wrapper container for text box and delete button
    const wrapper = document.createElement('div');
    wrapper.className = 'drawtion-textbox-wrapper';
    wrapper.style.position = 'absolute'; // Changed from fixed
    wrapper.style.left = `${x}px`;
    wrapper.style.top = `${y}px`;
    wrapper.style.zIndex = '2147483647'; // Max z-index
    wrapper.style.transform = 'none';

    // Create the actual text box (contentEditable)
    const textBox = document.createElement('div');
    textBox.className = 'drawtion-textbox';
    textBox.contentEditable = 'true';
    textBox.textContent = window.jlText('textPlaceholder');
    textBox.style.color = this.currentColor; // Apply selected color

    // Store text box data
    const textBoxData = {
      id: Date.now(),
      x,
      y,
      color: this.currentColor, // Store color
      element: wrapper
    };
    this.textBoxes.push(textBoxData);

    // Create move handle
    this.createMoveHandle(wrapper, textBoxData);

    // Create delete button as sibling (not child) of textBox
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'drawtion-textbox-delete';
    deleteBtn.innerHTML = '×';
    deleteBtn.title = window.jlText('handleDeleteText');
    deleteBtn.contentEditable = 'false';  // Explicitly make it non-editable
    deleteBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); // prevent window firewall from eating this
      // Safe removal: Check if still connected multiple ways and handle errors
      if (wrapper && wrapper.parentNode && document.contains(wrapper)) {
        try {
          wrapper.remove();
          this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
          this.saveDrawing();
        } catch (err) {
          // Ignore NotFoundError if it was removed by race condition (e.g. blur)
        }
      }
    });

    // Explicitly allow interaction with delete button through firewall
    deleteBtn.classList.add('drawtion-ui-element');

    // Add textBox and deleteBtn to wrapper
    wrapper.appendChild(textBox);
    wrapper.appendChild(deleteBtn);

    // Add wrapper to Scroll Container (not body)
    this.scrollContainer.appendChild(wrapper);

    // Stop propagation of events to Notion to ensure effective editing
    ['pointerdown', 'mousedown', 'click', 'keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut'].forEach(eventType => {
      wrapper.addEventListener(eventType, (e) => {
        e.stopPropagation();
      });
    });

    // Clear placeholder text when user starts typing
    let isPlaceholder = true;

    // Clear placeholder on first keypress
    textBox.addEventListener('keydown', (e) => {
      if (isPlaceholder && textBox.textContent === 'Type here...') {
        textBox.textContent = '';
        isPlaceholder = false;
      }
    });

    // Select all placeholder text when clicked
    textBox.addEventListener('click', (e) => {
      if (isPlaceholder && textBox.textContent === 'Type here...') {
        document.execCommand('selectAll', false, null);
      }
    });

    textBox.addEventListener('input', (e) => {
      if (isPlaceholder) {
        isPlaceholder = false;
      }
      // Save the text content
      textBoxData.text = textBox.textContent;
    });

    // Auto-focus and select all text
    textBox.focus();
    document.execCommand('selectAll', false, null);

    // Save on blur or content change
    textBox.addEventListener('blur', () => {
      const actualText = textBox.textContent.trim();

      // Only remove if truly empty (not placeholder)
      if (actualText === '' || actualText === 'Type here...') {
        wrapper.remove();
        this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
      }
      this.saveDrawing();
    });
  }

  getDocumentSize() {
    const body = document.body;
    const html = document.documentElement;
    const width = Math.max(
      body.scrollWidth, html.scrollWidth, body.offsetWidth, html.offsetWidth, html.clientWidth
    );
    const height = Math.max(
      body.scrollHeight, html.scrollHeight, body.offsetHeight, html.offsetHeight, html.clientHeight
    );
    return { width, height };
  }

  shareAsPdf() {
    const scrollerWidth = this.scrollContainer.clientWidth;

    // Measure the scroller's actual computed padding-top. Notion adds internal
    // padding that may be removed or changed by its own @media print rules.
    const scrollerStyle = window.getComputedStyle(this.scrollContainer);
    const scrollerPaddingTop = parseFloat(scrollerStyle.paddingTop) || 0;
    this.log('PDF: scroller paddingTop =', scrollerPaddingTop, 'scrollerWidth =', scrollerWidth);

    const style = document.createElement('style');
    style.id = 'drawtion-print-style';
    style.textContent = `
      @media print {
        /* Hide toolbar chrome (fixed position, won't affect layout) */
        .drawtion-toolbar,
        .drawtion-dropdown,
        .drawtion-share-menu,
        .drawtion-upsell-banner,
        .drawtion-welcome-banner,
        .drawtion-rate-banner,
        #drawtion-print-overlay { display: none !important; }

        /* Freeze the scroller layout to exactly match the screen */
        .notion-scroller {
          position: relative !important;
          overflow: visible !important;
          width: ${scrollerWidth}px !important;
          min-width: ${scrollerWidth}px !important;
        }

        /* Keep the drawing canvas visible. Shift up by the scroller's
           padding-top to compensate for Notion removing it in print. */
        .drawtion-canvas {
          display: block !important;
          position: absolute !important;
          top: -${scrollerPaddingTop}px !important;
          left: 0 !important;
          pointer-events: none !important;
          z-index: 2147483647 !important;
          will-change: auto !important;
        }

        /* Keep text boxes and rectangles visible */
        .drawtion-textbox-wrapper,
        .drawtion-rectangle-wrapper {
          display: block !important;
          pointer-events: none !important;
          margin-top: -${scrollerPaddingTop}px !important;
        }

        /* Hide interactive controls on annotations */
        .drawtion-textbox-delete,
        .drawtion-textbox-move,
        .drawtion-resize-handle { display: none !important; }

        /* Remove text box focus styling in print */
        .drawtion-textbox {
          border-color: transparent !important;
          box-shadow: none !important;
          background: transparent !important;
        }
      }
    `;
    // Append to documentElement (not head) so our rules come LAST
    // and override Notion's own @media print rules.
    document.documentElement.appendChild(style);

    const cleanup = () => { style.remove(); };
    window.addEventListener('afterprint', cleanup, { once: true });

    try {
      window.print();
    } catch (e) {
      this.warn('window.print() failed:', e);
      cleanup();
    }
  }

  async shareAsImage() {
    // Early check: detect if extension context is invalidated (e.g. extension was
    // reloaded while this page was open). In that case, chrome.runtime.sendMessage
    // will fail and there's no way to capture the page content — user must refresh.
    if (!chrome?.runtime?.id) {
      alert('The extension was reloaded. Please refresh this page and try again.');
      return;
    }

    // Hide our own toolbar chrome AND Notion's sidebar/header so the screenshot
    // shows only the content area with drawings.
    const hideStyle = document.createElement('style');
    hideStyle.id = 'drawtion-capture-hide';
    hideStyle.textContent = `
      /* Hide extension toolbar chrome (fixed position, safe to remove) */
      .drawtion-toolbar,
      .drawtion-dropdown,
      .drawtion-share-menu { display: none !important; }

      /* Hide Notion sidebar — use visibility:hidden (not display:none)
         to preserve the layout so drawings don't shift */
      .notion-sidebar-container,
      .notion-sidebar { visibility: hidden !important; }

      /* Hide Notion top bar / breadcrumb header */
      .notion-topbar,
      .notion-topbar-mobile { visibility: hidden !important; }

      /* Hide Notion AI agents panel and help/intercom widgets */
      .notion-ai-agents,
      [class*="notion-agent"],
      .notion-chat-button,
      [data-testid="ai-chat"],
      .intercom-lightweight-app,
      #intercom-container,
      .notion-help-button { visibility: hidden !important; }
    `;
    document.head.appendChild(hideStyle);

    // Wait for the browser to fully repaint with elements hidden.
    // Two rAF frames + a small timeout ensures the compositor has
    // flushed the hidden state before captureVisibleTab reads pixels.
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise(r => setTimeout(r, 150));

    let response;
    try {
      response = await chrome.runtime.sendMessage({ action: 'captureViewport' });
    } catch (e) {
      this.warn('captureViewport failed:', e);
    } finally {
      hideStyle.remove();
    }

    if (response && response.success && response.dataUrl) {
      this._downloadPng(response.dataUrl);
      return;
    }

    // captureVisibleTab failed — show the actual error for debugging
    const errorDetail = response?.error || 'Unknown error';
    this.warn('Viewport capture failed:', errorDetail);
    alert(`Could not capture the viewport: ${errorDetail}`);
  }

  /** Helper: trigger a PNG download from a dataURL. */
  _downloadPng(dataUrl) {
    const link = document.createElement('a');
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    link.href = dataUrl;
    link.download = `drawtion-${ts}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  saveDrawing() {
    // Prevent saving if we haven't finished loading yet (avoids overwriting with blank canvas)
    if (!this.isLoaded) {
      this.log('Skipping save: Initial load not complete');
      return;
    }

    const imageData = this.canvas.toDataURL('image/png');

    // Prepare text box data for saving
    const textBoxesData = this.textBoxes.map(tb => {
      // tb.element is now the wrapper, so we need to find the textBox inside it
      const textBox = tb.element ? tb.element.querySelector('.drawtion-textbox') : null;
      return {
        id: tb.id,
        x: tb.x,
        y: tb.y,
        color: tb.color || '#1e293b', // Save color with fallback
        text: textBox ? textBox.textContent : tb.text
      };
    });

    // Prepare rectangle data for saving
    const rectanglesData = this.rectangles.map(rect => {
      const element = rect.element;
      // Don't save if element is missing
      if (!element) return null;

      return {
        id: rect.id,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color: rect.color,
        style: rect.style
      };
    }).filter(r => r !== null);


    const drawingData = {
      image: imageData,
      textBoxes: textBoxesData,
      rectangles: rectanglesData, // Save rectangles
      timestamp: new Date().toISOString() // Add timestamp for sync comparison
    };

    const storageKey = this.getStorageKey();

    // HYBRID STORAGE: Save to localStorage first (immediate, for performance)
    if (chrome && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.set({ [storageKey]: drawingData }, () => {
          if (chrome.runtime.lastError) {
            this.warn('Chrome storage error:', chrome.runtime.lastError.message);
            this.saveToLocalStorage(drawingData);
          } else {
            this.log('Drawing saved to chrome storage');
          }
        });
      } catch (error) {
        this.warn('Extension context invalidated, using localStorage fallback:', error.message);
        this.saveToLocalStorage(drawingData);
      }
    } else {
      this.warn('Chrome storage not available, using localStorage fallback');
      this.saveToLocalStorage(drawingData);
    }

    // HYBRID STORAGE: Also save to Supabase (background sync)
    this.cachedDrawingData = drawingData; // Update cache for resizing
    this.supabaseHelper.saveDrawing(this.currentPageUrl, drawingData)
      .then(response => {
        if (response.success) {
          this.log('Drawing synced to Supabase');
        } else {
          this.log('Supabase sync skipped:', response.error);
        }
      })
      .catch(error => {
        this.warn('Supabase sync error:', error);
      });
  }

  saveToLocalStorage(drawingData) {
    try {
      const storageKey = this.getStorageKey();
      localStorage.setItem(`drawtion_${storageKey}`, JSON.stringify(drawingData));
      this.log('Drawing saved to localStorage');
    } catch (error) {
      console.error('Failed to save drawing:', error.message);
    }
  }

  async loadSavedDrawing() {
    // HYBRID LOADING: Load from local storage first (fast), then sync with Supabase
    let localDrawingData = null;
    let localTimestamp = null;

    // Ensure we unblock saving (finally block logic simulated)
    try {
      // Step 1: Load from local storage first for immediate display
      const loadLocalData = () => {
        return new Promise((resolve) => {
          const storageKey = this.getStorageKey();

          if (chrome && chrome.storage && chrome.storage.local) {
            try {
              chrome.storage.local.get([storageKey], (result) => {
                if (chrome.runtime.lastError) {
                  this.warn('Chrome storage error:', chrome.runtime.lastError.message);
                  // Fallback to localStorage
                  const localStorageData = this.getFromLocalStorage();
                  resolve(localStorageData);
                } else if (result[storageKey]) {
                  resolve(result[storageKey]);
                } else {
                  // No data in chrome storage, try localStorage
                  const localStorageData = this.getFromLocalStorage();
                  resolve(localStorageData);
                }
              });
            } catch (error) {
              this.warn('Extension context invalidated, using localStorage fallback:', error.message);
              const localStorageData = this.getFromLocalStorage();
              resolve(localStorageData);
            }
          } else {
            this.warn('Chrome storage not available, using localStorage fallback');
            const localStorageData = this.getFromLocalStorage();
            resolve(localStorageData);
          }
        });
      };

      // Load local data
      localDrawingData = await loadLocalData();

      // Display local data immediately if available
      if (localDrawingData) {
        await this.renderDrawingData(localDrawingData);
        this.cachedDrawingData = localDrawingData; // Cache local data
        localTimestamp = localDrawingData.timestamp || null;
        this.log('Drawing loaded from local storage');
      }

      // Step 2: Fetch from Supabase in the background
      try {
        const supabaseResponse = await this.supabaseHelper.loadDrawing(this.currentPageUrl);

        if (supabaseResponse.success && supabaseResponse.data) {
          const supabaseData = supabaseResponse.data;
          const supabaseTimestamp = supabaseResponse.updated_at;

          this.log('Drawing fetched from Supabase');

          // Step 3: Compare timestamps and use the newer version
          let shouldUseSupabaseData = false;

          if (!localDrawingData) {
            // No local data, use Supabase data
            shouldUseSupabaseData = true;
            this.log('No local data found, using Supabase data');
          } else if (supabaseTimestamp && localTimestamp) {
            // Both have timestamps, compare them
            const supabaseDate = new Date(supabaseTimestamp);
            const localDate = new Date(localTimestamp);

            if (supabaseDate > localDate) {
              shouldUseSupabaseData = true;
              this.log('Supabase data is newer, updating local storage');
            } else {
              this.log('Local data is up to date');
            }
          } else if (supabaseTimestamp && !localTimestamp) {
            // Supabase has timestamp but local doesn't, prefer Supabase
            shouldUseSupabaseData = true;
            this.log('Supabase data has timestamp, local data does not, using Supabase data');
          }

          // Update if Supabase data is newer
          if (shouldUseSupabaseData) {
            // Clear current drawing and render Supabase data
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.clearTextBoxes();
            await this.renderDrawingData(supabaseData);
            this.cachedDrawingData = supabaseData; // Cache supabase data

            // Update local storage with Supabase data
            const dataToStore = {
              ...supabaseData,
              timestamp: supabaseTimestamp
            };

            const storageKey = this.getStorageKey();

            if (chrome && chrome.storage && chrome.storage.local) {
              try {
                chrome.storage.local.set({ [storageKey]: dataToStore }, () => {
                  if (chrome.runtime.lastError) {
                    this.saveToLocalStorage(dataToStore);
                  } else {
                    this.log('Local storage updated with Supabase data');
                  }
                });
              } catch (error) {
                this.saveToLocalStorage(dataToStore);
              }
            } else {
              this.saveToLocalStorage(dataToStore);
            }
          }
        } else if (!localDrawingData) {
          this.log('No drawing found in local storage or Supabase');
        }
      } catch (error) {
        this.warn('Error fetching from Supabase:', error);
        // If Supabase fails, we already have local data displayed (if it existed)
      }
    } finally {
      // CRITICAL: Always enable saving after load attempts, even if errors occurred
      this.isLoaded = true;
      this.log('Initial load sequence finished, saving enabled');
    }
  }

  getFromLocalStorage() {
    try {
      const storageKey = this.getStorageKey();
      const savedData = localStorage.getItem(`drawtion_${storageKey}`);
      if (savedData) {
        const drawingData = JSON.parse(savedData);
        // Handle both old format (string) and new format (object)
        if (typeof drawingData === 'string') {
          // Old format: just image data - convert to new format
          return {
            image: drawingData,
            textBoxes: [],
            timestamp: null
          };
        } else {
          // New format: object with image and textBoxes
          return drawingData;
        }
      }
      return null;
    } catch (error) {
      console.error('Failed to load drawing from localStorage:', error.message);
      return null;
    }
  }

  async renderDrawingData(drawingData) {
    return new Promise((resolve) => {
      // Handle both old format (string) and new format (object)
      if (typeof drawingData === 'string') {
        // Old format: just image data
        const img = new Image();
        img.onload = () => {
          if (!this.ctx) return;
          this.ctx.drawImage(img, 0, 0);
          this.hasRendered = true; // Mark as having content
          resolve();
        };
        img.onerror = resolve; // Resolve anyway to not block
        img.src = drawingData;
      } else {
        // New format: object with image and textBoxes
        let imagePromise = Promise.resolve();

        if (drawingData.image) {
          imagePromise = new Promise((imgResolve) => {
            const img = new Image();
            img.onload = () => {
              if (!this.ctx) {
                imgResolve();
                return;
              }
              this.ctx.drawImage(img, 0, 0);
              this.hasRendered = true; // Mark as having content
              imgResolve();
            };
            img.onerror = imgResolve;
            img.src = drawingData.image;
          });
        }

        if (drawingData.textBoxes) {
          this.restoreTextBoxes(drawingData.textBoxes);
          if (drawingData.textBoxes.length > 0) {
            this.hasRendered = true;
          }
        }

        if (drawingData.rectangles) {
          this.restoreRectangles(drawingData.rectangles);
          if (drawingData.rectangles.length > 0) {
            this.hasRendered = true;
          }
        }

        imagePromise.then(resolve);
      }
    });
  }

  saveSettings() {
    const settings = {
      penWidth: this.currentPenWidth,
      eraserWidth: this.currentEraserWidth,
      color: this.currentColor
    };

    if (chrome && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.set({ 'drawtion_settings': settings }, () => {
          if (chrome.runtime.lastError) {
            localStorage.setItem('drawtion_settings', JSON.stringify(settings));
          }
        });
      } catch (error) {
        localStorage.setItem('drawtion_settings', JSON.stringify(settings));
      }
    } else {
      localStorage.setItem('drawtion_settings', JSON.stringify(settings));
    }
  }

  loadSettings() {
    if (chrome && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.get(['drawtion_settings'], (result) => {
          if (chrome.runtime.lastError || !result.drawtion_settings) {
            this.loadSettingsFromLocalStorage();
          } else {
            this.applySettings(result.drawtion_settings);
          }
        });
      } catch (error) {
        this.loadSettingsFromLocalStorage();
      }
    } else {
      this.loadSettingsFromLocalStorage();
    }
  }

  loadSettingsFromLocalStorage() {
    try {
      const savedSettings = localStorage.getItem('drawtion_settings');
      if (savedSettings) {
        this.applySettings(JSON.parse(savedSettings));
      }
    } catch (error) {
      console.error('Failed to load settings:', error.message);
    }
  }

  applySettings(settings) {
    if (settings.penWidth) this.currentPenWidth = settings.penWidth;
    if (settings.eraserWidth) this.currentEraserWidth = settings.eraserWidth;
    if (settings.color) this.currentColor = settings.color;
  }

  restoreTextBoxes(textBoxesData) {
    this.clearTextBoxes();
    textBoxesData.forEach(data => {
      // Skip empty or default text boxes
      if (data.text && data.text.trim() && data.text !== 'Type here...') {

        // Create wrapper container
        const wrapper = document.createElement('div');
        wrapper.className = 'drawtion-textbox-wrapper';
        wrapper.style.position = 'absolute';
        wrapper.style.left = `${data.x}px`;
        wrapper.style.top = `${data.y}px`;
        wrapper.style.zIndex = '2147483647';
        wrapper.style.transform = 'none';

        // Create the actual text box
        const textBox = document.createElement('div');
        textBox.className = 'drawtion-textbox';
        textBox.style.color = data.color || '#1e293b'; // Restore color with fallback
        textBox.contentEditable = 'true';
        textBox.textContent = data.text;

        // Reconstruct data object
        const textBoxData = {
          id: data.id,
          x: data.x,
          y: data.y,
          color: data.color || '#1e293b',
          text: data.text,
          element: wrapper
        };
        this.textBoxes.push(textBoxData);

        // Create move handle
        this.createMoveHandle(wrapper, textBoxData);

        // Add delete button
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'drawtion-textbox-delete drawtion-ui-element'; // Add UI element class
        deleteBtn.innerHTML = '×';
        deleteBtn.title = window.jlText('handleDeleteText');
        deleteBtn.contentEditable = 'false';

        // Use proper pointer event for delete
        deleteBtn.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          // Safe removal
          if (wrapper && wrapper.parentNode && document.contains(wrapper)) {
            try {
              wrapper.remove();
              this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
              this.saveDrawing();
            } catch (err) {
              // Ignore
            }
          }
        });

        // Add to wrapper
        wrapper.appendChild(textBox);
        wrapper.appendChild(deleteBtn);

        // Add to Scroll Container
        if (this.scrollContainer) {
          this.scrollContainer.appendChild(wrapper);
        } else {
          document.body.appendChild(wrapper); // Fallback
        }

        // Stop propagation of events to Notion
        ['pointerdown', 'mousedown', 'click', 'keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut'].forEach(eventType => {
          wrapper.addEventListener(eventType, (e) => {
            e.stopPropagation();
          });
        });

        // Re-attach listeners matches createTextBox logic

        // 1. Click to select all (safe selection)
        textBox.addEventListener('click', (e) => {
          document.execCommand('selectAll', false, null);
        });

        // 2. Input listener to update data
        textBox.addEventListener('input', () => {
          const textNode = Array.from(textBox.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
          const actualText = textNode ? textNode.textContent : textBox.textContent;
          textBoxData.text = actualText;
        });

        // 3. Blur listener to save/cleanup
        textBox.addEventListener('blur', () => {
          const textNode = Array.from(textBox.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
          const actualText = textNode ? textNode.textContent.trim() : textBox.textContent.trim();

          if (actualText === '' || actualText === 'Type here...') {
            wrapper.remove();
            this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
          }
          this.saveDrawing();
        });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Embedded Excalidraw boards
  //
  // The second drawing surface: instead of painting on the page itself, this
  // creates a board row in Supabase and drops a native Notion `/embed` block
  // pointing at the hosted Excalidraw editor. All scene persistence for these
  // boards happens inside the iframe, not here.
  // ---------------------------------------------------------------------------

  async insertBoard() {
    if (this.inserting) return;

    if (!this.embedAppUrl) {
      this.showToast(window.jlText('toastNotConfigured'), true);
      return;
    }

    this.inserting = true;
    this.setBoardButtonBusy(true);

    try {
      const res = await this.supabaseHelper.createBoard(this.currentPageUrl);

      if (!res || !res.success) {
        if (res && res.reason === 'limit') {
          this.showUpgradePrompt(res);
        } else if (res && res.reason === 'auth') {
          this.showLoginPrompt();
        } else {
          this.showToast(window.jlText('toastBoardFailed'), true);
        }
        return;
      }

      const embedUrl = `${this.embedAppUrl}/b/${res.boardId}#k=${res.editToken}`;
      await this.insertEmbedBlock(embedUrl);
    } catch (e) {
      this.warn('insertBoard failed', e);
      this.showToast(window.jlText('toastInsertFailed'), true);
    } finally {
      this.inserting = false;
      this.setBoardButtonBusy(false);
    }
  }

  setBoardButtonBusy(busy) {
    const button = this.toolbar && this.toolbar.querySelector('#drawtion-board');
    if (!button) return;
    button.classList.toggle('busy', busy);
    button.disabled = busy;
  }

  // Drive Notion's /embed slash menu to drop the board. Falls back to copying the
  // URL to the clipboard if Notion's (undocumented) DOM doesn't cooperate.
  async insertEmbedBlock(url) {
    try {
      // Poll briefly: the board creation round trip can land before Notion has
      // finished rendering the page body.
      const editable = await this.waitFor(() => this.focusNotionEditable(), 1500).catch(() => null);
      if (!editable) {
        this.logNoEditable();
        throw new Error('No Notion editable block found');
      }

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

      this.showToast(window.jlText('toastBoardInserted'));
    } catch (e) {
      this.warn('Embed automation failed; using clipboard fallback', e);
      await this.clipboardFallback(url);
    }
  }

  async clipboardFallback(url) {
    try {
      await navigator.clipboard.writeText(url);
      this.showToast(window.jlText('toastClipboard'), false, 7000);
    } catch (_) {
      // Last resort: surface the URL so it's never lost.
      this.showToast(window.jlText('toastBoardManual') + '\n' + url, false, 12000);
    }
  }

  // --- Notion DOM helpers (best-effort; resilient via the clipboard fallback) --

  // Containers Notion has used for the page body. Class names here are
  // undocumented and drift between releases, hence the cascade below.
  static get PAGE_CONTAINERS() {
    return ['.notion-page-content', '.notion-frame', '.notion-scroller', 'main'];
  }

  // Find a Notion block to type the slash command into. Tries progressively
  // looser strategies rather than trusting a single selector, because a rename
  // on Notion's side used to take the whole feature down. Quiet by design: it
  // gets polled, so the diagnostic lives in logNoEditable() instead.
  focusNotionEditable() {
    // 1. A block the user already had focused.
    const active = document.activeElement;
    if (this.isPageEditable(active)) {
      this.placeCaretEnd(active);
      return active;
    }

    // 2. The last editable block inside a known page container.
    for (const selector of Drawtion.PAGE_CONTAINERS) {
      for (const scope of document.querySelectorAll(selector)) {
        const target = this.lastEditableIn(scope);
        if (target) return this.focusEditable(target);
      }
    }

    // 3. Any editable block on the page that isn't one of ours. If Notion has
    //    renamed its containers, an editable block is still an editable block.
    const fallback = this.lastEditableIn(document);
    return fallback ? this.focusEditable(fallback) : null;
  }

  focusEditable(el) {
    el.focus();
    this.placeCaretEnd(el);
    return el;
  }

  // Editable, laid out on screen, and not part of JotLayer's own UI - our text
  // boxes are contenteditable too and must never be typed into.
  isPageEditable(el) {
    if (!el || !el.isContentEditable) return false;
    if (el.closest('.drawtion-textbox-wrapper, .drawtion-toolbar, .drawtion-dropdown, .drawtion-share-menu, .drawtion-login-prompt')) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  lastEditableIn(root) {
    const editables = root.querySelectorAll('[contenteditable="true"]');
    for (let i = editables.length - 1; i >= 0; i--) {
      if (this.isPageEditable(editables[i])) return editables[i];
    }
    return null;
  }

  // Dumps what the page actually looked like, so a future breakage is
  // diagnosable from the error report alone.
  logNoEditable() {
    this.warn('No Notion editable block found', {
      url: location.href,
      contentEditables: document.querySelectorAll('[contenteditable="true"]').length,
      containersPresent: Drawtion.PAGE_CONTAINERS.filter((sel) => document.querySelector(sel)),
      sameOriginFrames: document.querySelectorAll('iframe').length
    });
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

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === 'toggleToolbar') {
        if (this.toolbar.style.display === 'none') {
          this.toolbar.style.display = 'flex';
        } else {
          this.toolbar.style.display = 'none';
          this.dropdown.style.display = 'none';
        }
      }

      if (message.action === 'startTour') {
        this.startTour();
      }

      if (message.action === 'SIGNED_OUT') {
        // User signed out - clean up UI and show login prompt
        this.handleSignOut();
      }

      if (message.action === 'SIGNED_IN') {
        // User signed in (e.g., via popup) - hot-load the extension if not already initialized
        if (!this.toolbar) {
          if (this.loginOverlay) {
            this.loginOverlay.remove();
            this.loginOverlay = null;
          }
          if (this.loginPrompt) {
            this.loginPrompt.remove();
            this.loginPrompt = null;
          }
          // Re-run initialization cleanly
          this.init();
        }
      }
    });
  }

  handleSignOut() {
    this.cursorObserver?.disconnect();
    this.cursorIntroduction?.remove();
    document.body.classList.remove('drawtion-cursor-mode');
    if (this.tour) {
      this.tour.stop();
      this.tour = null;
    }

    if (this.ratePromptTimer) {
      clearTimeout(this.ratePromptTimer);
      this.ratePromptTimer = null;
    }
    if (this.ratePrompt) {
      this.ratePrompt.close(null); // no response recorded: ask again later
      this.ratePrompt = null;
    }

    if (this.promoTimer) {
      clearTimeout(this.promoTimer);
      this.promoTimer = null;
    }
    if (this.promo) {
      this.promo.close(null);
      this.promo = null;
    }

    // Hide and remove toolbar
    if (this.toolbar) {
      this.toolbar.remove();
      this.toolbar = null;
    }

    // Hide and remove dropdown
    if (this.dropdown) {
      this.dropdown.remove();
      this.dropdown = null;
    }

    // Clear canvas
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
    }

    // Clear all text boxes
    this.clearTextBoxes();
    this.clearRectangles();

    // Show login prompt
    this.showLoginPrompt();
  }

  createMoveHandle(wrapper, textBoxData) {
    const moveHandle = document.createElement('div');
    moveHandle.className = 'drawtion-textbox-move drawtion-ui-element';
    moveHandle.innerHTML = `
      <svg viewBox="0 0 24 24" width="12" height="12" fill="white">
        <path d="M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2l-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z"/>
      </svg>
    `;
    moveHandle.title = window.jlText('handleMoveText');

    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    const onPointerDown = (e) => {
      e.stopPropagation();
      e.preventDefault(); // Prevent text selection
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      initialLeft = parseFloat(wrapper.style.left || 0);
      initialTop = parseFloat(wrapper.style.top || 0);

      moveHandle.style.cursor = 'grabbing';
      document.body.style.cursor = 'grabbing';

      // Capture pointer to track movement outside the handle
      moveHandle.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!isDragging) return;
      e.stopPropagation();
      e.preventDefault();

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      const newLeft = initialLeft + dx;
      const newTop = initialTop + dy;

      wrapper.style.left = `${newLeft}px`;
      wrapper.style.top = `${newTop}px`;
    };

    const onPointerUp = (e) => {
      if (!isDragging) return;
      isDragging = false;
      moveHandle.style.cursor = 'grab';
      document.body.style.cursor = '';
      moveHandle.releasePointerCapture(e.pointerId);

      // Update data and save
      textBoxData.x = parseFloat(wrapper.style.left);
      textBoxData.y = parseFloat(wrapper.style.top);
      this.saveDrawing();
    };

    moveHandle.addEventListener('pointerdown', onPointerDown);
    moveHandle.addEventListener('pointermove', onPointerMove);
    moveHandle.addEventListener('pointerup', onPointerUp);

    // Safety check for lost pointer capture
    moveHandle.addEventListener('lostpointercapture', (e) => {
      if (isDragging) onPointerUp(e);
    });

    wrapper.appendChild(moveHandle);
  }

  clearTextBoxes() {
    this.textBoxes.forEach(tb => {
      if (tb.element) tb.element.remove();
    });
    this.textBoxes = [];
  }

  // --- Rectangle Methods ---

  createRectangle(x, y) {
    this.activeRectangle = {
      startX: x,
      startY: y,
      element: document.createElement('div'),
      wrapper: document.createElement('div')
    };

    const wrapper = this.activeRectangle.wrapper;
    wrapper.className = 'drawtion-rectangle-wrapper';
    wrapper.style.left = `${x}px`;
    wrapper.style.top = `${y}px`;
    wrapper.style.width = '0px';
    wrapper.style.height = '0px';

    const rect = this.activeRectangle.element;
    rect.className = 'drawtion-rectangle';

    // Apply styles
    if (this.currentRectangleStyle === 'solid') {
      rect.style.backgroundColor = this.currentColor;
      rect.style.border = 'none';
    } else {
      rect.style.backgroundColor = 'transparent';
      rect.style.border = `${this.currentPenWidth}px solid ${this.currentColor}`;
    }

    wrapper.appendChild(rect);

    if (this.scrollContainer) {
      this.scrollContainer.appendChild(wrapper);
    } else {
      document.body.appendChild(wrapper);
    }
  }

  updateRectanglePreview(x, y) {
    if (!this.activeRectangle) return;

    const startX = this.activeRectangle.startX;
    const startY = this.activeRectangle.startY;

    const width = Math.abs(x - startX);
    const height = Math.abs(y - startY);
    const left = Math.min(x, startX);
    const top = Math.min(y, startY);

    const wrapper = this.activeRectangle.wrapper;
    wrapper.style.left = `${left}px`;
    wrapper.style.top = `${top}px`;
    wrapper.style.width = `${width}px`;
    wrapper.style.height = `${height}px`;
  }

  finalizeRectangle() {
    if (!this.activeRectangle) return;

    const wrapper = this.activeRectangle.wrapper;

    // If rectangle is too small, discard it
    if (parseInt(wrapper.style.width) < 5 || parseInt(wrapper.style.height) < 5) {
      wrapper.remove();
      this.activeRectangle = null;
      return;
    }

    const rectData = {
      id: Date.now().toString() + Math.random().toString().substr(2, 5),
      x: parseFloat(wrapper.style.left),
      y: parseFloat(wrapper.style.top),
      width: parseFloat(wrapper.style.width),
      height: parseFloat(wrapper.style.height),
      color: this.currentColor,
      style: this.currentRectangleStyle,
      element: wrapper
    };

    this.rectangles.push(rectData);

    // Add handles and UI
    this.createResizeHandles(wrapper, rectData);
    this.createRectangleMoveHandle(wrapper, rectData);
    this.createRectangleDeleteButton(wrapper, rectData);

    this.activeRectangle = null;
  }

  createResizeHandles(wrapper, rectData) {
    const handles = ['nw', 'ne', 'sw', 'se'];

    handles.forEach(pos => {
      const handle = document.createElement('div');
      handle.className = `drawtion-resize-handle drawtion-handle-${pos} drawtion-ui-element`;

      let isResizing = false;
      let startX, startY;
      let startLeft, startTop, startWidth, startHeight;

      const onPointerDown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        isResizing = true;
        wrapper.classList.add('resizing');

        startX = e.clientX;
        startY = e.clientY;
        startLeft = parseFloat(wrapper.style.left);
        startTop = parseFloat(wrapper.style.top);
        startWidth = parseFloat(wrapper.style.width);
        startHeight = parseFloat(wrapper.style.height);

        handle.setPointerCapture(e.pointerId);
      };

      const onPointerMove = (e) => {
        if (!isResizing) return;
        e.stopPropagation();
        e.preventDefault();

        const dx = e.clientX - startX;
        const dy = e.clientY - startY;

        let newLeft = startLeft;
        let newTop = startTop;
        let newWidth = startWidth;
        let newHeight = startHeight;

        // Calculate new dimensions based on handle position
        if (pos.includes('w')) { // Left side
          newWidth = startWidth - dx;
          newLeft = startLeft + dx;
        } else { // Right side
          newWidth = startWidth + dx;
        }

        if (pos.includes('n')) { // Top side
          newHeight = startHeight - dy;
          newTop = startTop + dy;
        } else { // Bottom side
          newHeight = startHeight + dy;
        }

        // Apply constraints (min size)
        if (newWidth >= 10) {
          wrapper.style.width = `${newWidth}px`;
          wrapper.style.left = `${newLeft}px`;
          rectData.width = newWidth;
          rectData.x = newLeft;
        }
        if (newHeight >= 10) {
          wrapper.style.height = `${newHeight}px`;
          wrapper.style.top = `${newTop}px`;
          rectData.height = newHeight;
          rectData.y = newTop;
        }
      };

      const onPointerUp = (e) => {
        if (isResizing) {
          isResizing = false;
          wrapper.classList.remove('resizing');
          this.saveDrawing();
          handle.releasePointerCapture(e.pointerId);
        }
      };

      handle.addEventListener('pointerdown', onPointerDown);
      handle.addEventListener('pointermove', onPointerMove);
      handle.addEventListener('pointerup', onPointerUp);
      handle.addEventListener('pointercancel', onPointerUp);

      wrapper.appendChild(handle);
    });
  }

  createRectangleMoveHandle(wrapper, rectData) {
    const moveHandle = document.createElement('div');
    moveHandle.className = 'drawtion-textbox-move drawtion-ui-element'; // Reuse style
    moveHandle.innerHTML = `
        <svg viewBox="0 0 24 24" width="12" height="12" fill="white">
            <path d="M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2l-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z"/>
        </svg>
        `;
    moveHandle.title = window.jlText('handleMoveRect');

    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    const onPointerDown = (e) => {
      e.stopPropagation();
      e.preventDefault();
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      initialLeft = parseFloat(wrapper.style.left || 0);
      initialTop = parseFloat(wrapper.style.top || 0);

      moveHandle.style.cursor = 'grabbing';
      document.body.style.cursor = 'grabbing';

      moveHandle.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!isDragging) return;
      e.stopPropagation();
      e.preventDefault();

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      const newLeft = initialLeft + dx;
      const newTop = initialTop + dy;

      wrapper.style.left = `${newLeft}px`;
      wrapper.style.top = `${newTop}px`;

      // Update data object
      rectData.x = newLeft;
      rectData.y = newTop;
    };

    const onPointerUp = (e) => {
      if (isDragging) {
        isDragging = false;
        moveHandle.style.cursor = 'grab';
        document.body.style.cursor = '';
        this.saveDrawing();
        moveHandle.releasePointerCapture(e.pointerId);
      }
    };

    moveHandle.addEventListener('pointerdown', onPointerDown);
    moveHandle.addEventListener('pointermove', onPointerMove);
    moveHandle.addEventListener('pointerup', onPointerUp);
    moveHandle.addEventListener('pointercancel', onPointerUp);

    wrapper.appendChild(moveHandle);
  }

  createRectangleDeleteButton(wrapper, rectData) {
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'drawtion-textbox-delete drawtion-ui-element'; // Reuse style
    deleteBtn.innerHTML = '×';
    deleteBtn.title = window.jlText('handleDeleteRect');

    deleteBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (wrapper && wrapper.parentNode) {
        wrapper.remove();
        this.rectangles = this.rectangles.filter(r => r.id !== rectData.id);
        this.saveDrawing();
      }
    });

    wrapper.appendChild(deleteBtn);
  }

  clearRectangles() {
    this.rectangles.forEach(rect => {
      if (rect.element) rect.element.remove();
    });
    this.rectangles = [];
  }

  restoreRectangles(rectanglesData) {
    this.clearRectangles();
    if (!rectanglesData) return;

    rectanglesData.forEach(data => {
      const wrapper = document.createElement('div');
      wrapper.className = 'drawtion-rectangle-wrapper';
      wrapper.style.left = `${data.x}px`;
      wrapper.style.top = `${data.y}px`;
      wrapper.style.width = `${data.width}px`;
      wrapper.style.height = `${data.height}px`;

      const rect = document.createElement('div');
      rect.className = 'drawtion-rectangle';

      if (data.style === 'solid') {
        rect.style.backgroundColor = data.color;
        rect.style.border = 'none';
      } else {
        rect.style.backgroundColor = 'transparent';
        rect.style.border = `${this.currentPenWidth}px solid ${data.color}`;
      }

      wrapper.appendChild(rect);

      const rectData = {
        ...data,
        element: wrapper
      };
      this.rectangles.push(rectData);

      this.createResizeHandles(wrapper, rectData);
      this.createRectangleMoveHandle(wrapper, rectData);
      this.createRectangleDeleteButton(wrapper, rectData);

      if (this.scrollContainer) {
        this.scrollContainer.appendChild(wrapper);
      } else {
        document.body.appendChild(wrapper);
      }
    });
  }
}

// Initialize Drawtion when the page loads
new Drawtion(); 