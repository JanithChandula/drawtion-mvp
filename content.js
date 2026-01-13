class Drawtion {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.isDrawing = false;
    this.isPenActive = false;
    this.isEraserActive = false;
    this.isTextActive = false;
    this.toolbar = null;
    this.dropdown = null;
    this.scrollContainer = null;
    this.textBoxes = [];
    this.currentPageUrl = window.location.href;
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

    if (!canDrawResult.canDraw &&
      (canDrawResult.reason === 'Page limit reached' || canDrawResult.reason === 'Page limit exceeded')) {
      // User is at/over their page limit - show upgrade prompt
      this.showUpgradePrompt(canDrawResult);
      return;
    }

    // User is authenticated and can draw - proceed with normal initialization
    this.loadSettings();
    this.createCanvas();
    this.createToolbar();
    this.createDropdown();
    this.loadSavedDrawing();
    this.setupEventListeners();
    this.observeUrlChanges();
    this.setupMessageListener();
  }

  showLoginPrompt() {
    // Create overlay
    const overlay = document.createElement('div');
    overlay.className = 'drawtion-login-overlay';

    // Create prompt
    const prompt = document.createElement('div');
    prompt.className = 'drawtion-login-prompt';
    prompt.innerHTML = `
      <img src="${chrome.runtime.getURL('icon.png')}" alt="Drawtion" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>Drawtion</h2>
      <p>Sign in to start drawing on your Notion pages and sync across devices</p>
      <button class="drawtion-login-btn">Sign In with Google</button>
    `;

    // Add click handler
    const loginBtn = prompt.querySelector('.drawtion-login-btn');
    loginBtn.addEventListener('click', async () => {
      // Disable button and show loading state
      loginBtn.disabled = true;
      loginBtn.textContent = 'Signing in...';

      try {
        // Trigger sign-in flow via background script
        const response = await chrome.runtime.sendMessage({ action: 'signInWithGoogle' });

        if (response.success) {
          // Sign-in successful - remove prompt and initialize extension
          overlay.remove();
          prompt.remove();

          // Re-initialize the extension with authenticated state
          this.loadSettings();
          this.createCanvas();
          this.createToolbar();
          this.createDropdown();
          this.loadSavedDrawing();
          this.setupEventListeners();
          this.observeUrlChanges();
          this.setupMessageListener();
        } else {
          // Sign-in failed - show error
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
      <img src="${chrome.runtime.getURL('icon.png')}" alt="Drawtion" style="width: 48px; height: 48px; margin-bottom: 12px;">
      <h2>Page Limit Reached</h2>
      <p class="drawtion-usage-text">You've used <strong>${canDrawResult.page_count}/${canDrawResult.page_limit}</strong> pages on the free plan.</p>
      <p>Upgrade to Pro for unlimited pages and sync across all your devices.</p>
      <button class="drawtion-upgrade-btn">Upgrade to Pro</button>
      <button class="drawtion-dismiss-btn">Maybe Later</button>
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

    // Store references for cleanup
    this.upgradeOverlay = overlay;
    this.upgradePrompt = prompt;
  }

  createCanvas() {
    // Find Notion's scroll container
    this.scrollContainer = document.querySelector('.notion-scroller') || document.body;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'drawtion-canvas';

    // Size canvas to match the scrollable area
    this.canvas.width = this.scrollContainer.scrollWidth;
    this.canvas.height = this.scrollContainer.scrollHeight;

    // Prevent context menu on canvas
    this.canvas.addEventListener('contextmenu', (e) => {
      if (this.isPenActive || this.isEraserActive) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
    });

    // Append canvas to the scroll container (Sticky Note method)
    this.scrollContainer.appendChild(this.canvas);

    // Ensure canvas is positioned correctly
    this.canvas.style.position = 'absolute';
    this.canvas.style.top = '0';
    this.canvas.style.left = '0';

    this.ctx = this.canvas.getContext('2d');
    this.ctx.strokeStyle = this.currentColor;
    this.ctx.lineWidth = this.currentPenWidth;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';

    // Initialize scroll tracking (mostly for text boxes now)
    this.scrollOffset = { x: 0, y: 0 };
    this.reinitializeScrollTracking();
  }

  createToolbar() {
    this.toolbar = document.createElement('div');
    this.toolbar.className = 'drawtion-toolbar';
    this.toolbar.style.zIndex = '100000';
    this.toolbar.innerHTML = `
      <button id="drawtion-pen" title="Pen Settings">
        <svg viewBox="0 0 24 24">
          <path d="M20.71 7.04c.39-.39.39-1.04 0-1.41l-2.34-2.34c-.37-.39-1.02-.39-1.41 0l-1.84 1.83 3.75 3.75M3 17.25V21h3.75L17.81 9.93l-3.75-3.75L3 17.25z"/>
        </svg>
      </button>
      <button id="drawtion-eraser" title="Eraser">
        <svg viewBox="0 0 24 24">
          <path d="M16.24 11.51l-4.75-4.75 2.12-2.12c.78-.78 2.05-.78 2.83 0l1.92 1.92c.78.78.78 2.05 0 2.83l-2.12 2.12zm-1.41 1.41l-8.09 8.09c-.39.39-1.02.39-1.41 0l-1.09-1.09c-.39-.39-.39-1.02 0-1.41l8.09-8.09 2.5 2.5zm6.19-7.61c1.17 1.17 1.17 3.07 0 4.24l-9.19 9.19c-.39.39-1.02.39-1.41 0l-3.18-3.18c-.39-.39-.39-1.02 0-1.41l9.19-9.19c1.17-1.17 3.07-1.17 4.24 0z"/>
        </svg>
      </button>
      <button id="drawtion-text" title="Text Tool">
        <svg viewBox="0 0 24 24">
          <path d="M5 4v3h5.5v12h3V7H19V4z"/>
        </svg>
      </button>
      <button id="drawtion-clear" title="Clear All Drawings">
        <svg viewBox="0 0 24 24">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
        </svg>
      </button>
      <button id="drawtion-close" title="Close Toolbar">
        <svg viewBox="0 0 24 24">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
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
        <div class="drawtion-dropdown-label">Colors</div>
        <div class="drawtion-palette">
          ${this.presetColors.map(color => `
            <button class="drawtion-palette-color" data-color="${color}" style="background:${color}"></button>
          `).join('')}
        </div>
        <input type="color" id="drawtion-color" class="drawtion-color-picker" value="${this.currentColor}" title="Custom Color">
      </div>
      <div class="drawtion-thickness-section">
        <div class="drawtion-thickness-label">Thickness</div>
        <input type="range" id="drawtion-width" class="drawtion-width-slider" min="1" max="40" value="${this.currentPenWidth}" title="Pen/Eraser Width">
        <div class="drawtion-thickness-labels">
          <span>Thin</span>
          <span>Thick</span>
        </div>
      </div>
    `;
    document.body.appendChild(this.dropdown);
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
    const eraserButton = this.toolbar.querySelector('#drawtion-eraser');
    const textButton = this.toolbar.querySelector('#drawtion-text');
    const clearButton = this.toolbar.querySelector('#drawtion-clear');
    const closeButton = this.toolbar.querySelector('#drawtion-close');
    const colorPicker = this.dropdown.querySelector('#drawtion-color');
    const widthSlider = this.dropdown.querySelector('#drawtion-width');
    const paletteButtons = this.dropdown.querySelectorAll('.drawtion-palette-color');

    // Pen button toggle
    penButton.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = penButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isPenActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'block' : 'none';
      this.isPenActive = willShow;
      this.isEraserActive = false;
      this.canvas.classList.toggle('active', willShow);
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';
      penButton.classList.toggle('active', willShow);
      eraserButton.classList.remove('active');
      // Show color section, hide if eraser
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = 'block';
      // Update slider to pen width
      widthSlider.value = this.currentPenWidth;
      this.ctx.lineWidth = this.currentPenWidth;
    });

    // Eraser button toggle
    eraserButton.addEventListener('click', (e) => {
      e.stopPropagation();
      const rect = eraserButton.getBoundingClientRect();
      const dropdownWidth = this.dropdown.offsetWidth || 260;
      let left = rect.left + window.scrollX;
      if (left + dropdownWidth > window.innerWidth - 8) {
        left = window.innerWidth - dropdownWidth - 8;
      }
      const willShow = this.dropdown.style.display === 'none' || !this.isEraserActive;
      this.dropdown.style.top = `${rect.bottom + 6 + window.scrollY}px`;
      this.dropdown.style.left = `${left}px`;
      this.dropdown.style.display = willShow ? 'block' : 'none';
      this.isEraserActive = willShow;
      this.isPenActive = false;
      this.canvas.classList.toggle('active', willShow);
      this.canvas.style.cursor = willShow ? 'crosshair' : 'default';
      eraserButton.classList.toggle('active', willShow);
      penButton.classList.remove('active');
      // Hide color section when eraser is active
      const colorSection = this.dropdown.querySelector('.drawtion-dropdown-section');
      if (colorSection) colorSection.style.display = willShow ? 'none' : 'block';
      // Update slider to eraser width
      widthSlider.value = this.currentEraserWidth;
    });

    // Text button toggle
    textButton.addEventListener('click', () => {
      this.isTextActive = !this.isTextActive;
      this.isPenActive = false;
      this.isEraserActive = false;
      this.canvas.classList.toggle('active', this.isTextActive);
      this.canvas.classList.toggle('text-mode', this.isTextActive);
      textButton.classList.toggle('active', this.isTextActive);
      penButton.classList.remove('active');
      eraserButton.classList.remove('active');
      this.dropdown.style.display = 'none';
    });

    // Hide dropdown on outside click, do not deactivate pen/eraser
    //sample comment
    document.addEventListener('mousedown', (e) => {
      if (!this.dropdown.contains(e.target) && !this.toolbar.contains(e.target)) {
        this.dropdown.style.display = 'none';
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
      if (this.isPenActive) {
        this.currentPenWidth = newWidth;
        this.ctx.lineWidth = this.currentPenWidth;
      } else if (this.isEraserActive) {
        this.currentEraserWidth = newWidth;
      }
      this.saveSettings();
    });

    // Clear button with confirmation
    clearButton.addEventListener('click', () => {
      if (confirm('Are you sure you want to clear all drawings and text boxes?')) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.clearTextBoxes();
        this.saveDrawing();

        // Also delete from Supabase
        this.supabaseHelper.deleteDrawing(this.currentPageUrl)
          .then(response => {
            if (response.success) {
              console.log('Drawing deleted from Supabase');
            } else {
              console.log('Supabase delete skipped:', response.error);
            }
          })
          .catch(error => {
            console.warn('Supabase delete error:', error);
          });
      }
    });

    // Close button to hide toolbar
    closeButton.addEventListener('click', () => {
      this.toolbar.style.display = 'none';
      this.dropdown.style.display = 'none';
      // Deactivate all tools
      this.isPenActive = false;
      this.isEraserActive = false;
      this.isTextActive = false;
      this.canvas.classList.remove('active', 'text-mode');
      penButton.classList.remove('active');
      eraserButton.classList.remove('active');
      textButton.classList.remove('active');
    });

    // Drawing and text events via Window Capture Firewall
    // This intercepts ALL events before Notion sees them when drawing tools are active
    window.addEventListener('pointerdown', (e) => {
      // Allow interactions with our own UI
      if (e.target.closest('.drawtion-toolbar') ||
        e.target.closest('.drawtion-dropdown') ||
        e.target.closest('.drawtion-textbox-wrapper') ||
        e.target.closest('.drawtion-login-overlay')) {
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
      if (!this.isPenActive && !this.isEraserActive) return;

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
      if (this.isPenActive) {
        this.ctx.beginPath();
        this.ctx.moveTo(coords.x, coords.y);
      } else if (this.isEraserActive) {
        this.eraseAt(coords.x, coords.y);
      }
    }, { capture: true });

    window.addEventListener('pointermove', (e) => {
      if (!this.isDrawing || (!this.isPenActive && !this.isEraserActive)) return;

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
      }
    }, { capture: true });

    window.addEventListener('pointerup', (e) => {
      if (!this.isDrawing) return;

      if (this.isPenActive || this.isEraserActive) {
        // FIREWALL
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        this.isDrawing = false;
        this.saveDrawing();
      }
    }, { capture: true });
    // Debounce helper
    const debounce = (func, wait) => {
      let timeout;
      return (...args) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
      };
    };

    // Resize handlers to keep canvas matched to viewport size and preserve drawing
    const resizeCanvasPreserve = debounce(() => {
      if (!this.scrollContainer) return;

      const newW = this.scrollContainer.scrollWidth;
      const newH = this.scrollContainer.scrollHeight;

      // Only resize if dimensions changed significantly
      if (Math.abs(newW - this.canvas.width) < 5 && Math.abs(newH - this.canvas.height) < 5) return;

      console.log('Resizing canvas to match content:', newW, newH);

      const snapshot = new Image();
      snapshot.src = this.canvas.toDataURL('image/png');
      snapshot.onload = () => {
        this.canvas.width = newW;
        this.canvas.height = newH;
        this.ctx.drawImage(snapshot, 0, 0);
        this.ctx.strokeStyle = this.currentColor;
        this.ctx.lineWidth = this.isPenActive ? this.currentPenWidth : this.currentEraserWidth;
        this.ctx.lineCap = 'round';
        this.ctx.lineJoin = 'round';
      };
    }, 200); // 200ms debounce

    window.addEventListener('resize', resizeCanvasPreserve);

    // Detect content-driven size changes
    // We observe the scroll container and its children to detect when content grows
    try {
      const ro = new ResizeObserver(() => {
        // When any observed element changes size, check if we need to resize canvas
        resizeCanvasPreserve();
      });

      // Observe the scroller itself (for window resize)
      if (this.scrollContainer) {
        ro.observe(this.scrollContainer);
        // Observe direct children which usually hold the content that grows
        Array.from(this.scrollContainer.children).forEach(child => {
          ro.observe(child);
        });
      }

      // Also observe notion-body just in case
      ro.observe(document.body);

      this._resizeObserver = ro;
    } catch (_) {
      // Fallback polling if ResizeObserver unavailable
      if (!this._sizePoller) {
        this._sizePoller = setInterval(resizeCanvasPreserve, 1000);
      }
    }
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

  async onUrlChanged(newUrl) {
    // Persist current drawing under old URL key
    this.saveDrawing();
    // Switch to new URL context
    this.currentPageUrl = newUrl;

    // Check if user can draw on this new page (subscription check)
    const canDrawResult = await this.supabaseHelper.canDrawOnPage(newUrl);

    if (!canDrawResult.canDraw &&
      (canDrawResult.reason === 'Page limit reached' || canDrawResult.reason === 'Page limit exceeded')) {
      // User is at/over their page limit - disable drawing and show upgrade prompt
      this.disableDrawingTools();
      this.showUpgradePrompt(canDrawResult);
      return;
    }

    // User can draw - ensure tools are enabled and load the drawing
    this.enableDrawingTools();

    // Clear and load drawing for the new URL
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.loadSavedDrawing();

    // Reinitialize scroll tracking for new page
    this.reinitializeScrollTracking();
    // Keep tool state as-is; only the page key changes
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
    // When using window-level interception, events are relative to viewport (clientX/Y)
    // We need to map them to the canvas element's coordinate space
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

    console.log('Creating text box at relative layout:', x, y);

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
    textBox.textContent = 'Type here...';

    // Store text box data
    const textBoxData = {
      id: Date.now(),
      x,
      y,
      element: wrapper
    };
    this.textBoxes.push(textBoxData);

    // Create delete button as sibling (not child) of textBox
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'drawtion-textbox-delete';
    deleteBtn.innerHTML = '×';
    deleteBtn.title = 'Delete text box';
    deleteBtn.contentEditable = 'false';  // Explicitly make it non-editable
    deleteBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation(); // prevent window firewall from eating this
      wrapper.remove();
      this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
      this.saveDrawing();
    });

    // Explicitly allow interaction with delete button through firewall
    deleteBtn.classList.add('drawtion-ui-element');

    // Add textBox and deleteBtn to wrapper
    wrapper.appendChild(textBox);
    wrapper.appendChild(deleteBtn);

    // Add wrapper to Scroll Container (not body)
    this.scrollContainer.appendChild(wrapper);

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

  saveDrawing() {
    const imageData = this.canvas.toDataURL('image/png');

    // Prepare text box data for saving
    const textBoxesData = this.textBoxes.map(tb => {
      // tb.element is now the wrapper, so we need to find the textBox inside it
      const textBox = tb.element ? tb.element.querySelector('.drawtion-textbox') : null;
      return {
        id: tb.id,
        x: tb.x,
        y: tb.y,
        creationScrollX: tb.creationScrollX || 0,
        creationScrollY: tb.creationScrollY || 0,
        text: textBox ? textBox.textContent : tb.text
      };
    });

    const drawingData = {
      image: imageData,
      textBoxes: textBoxesData,
      timestamp: new Date().toISOString() // Add timestamp for sync comparison
    };

    // HYBRID STORAGE: Save to localStorage first (immediate, for performance)
    if (chrome && chrome.storage && chrome.storage.local) {
      try {
        chrome.storage.local.set({ [this.currentPageUrl]: drawingData }, () => {
          if (chrome.runtime.lastError) {
            console.warn('Chrome storage error:', chrome.runtime.lastError.message);
            this.saveToLocalStorage(drawingData);
          } else {
            console.log('Drawing saved to chrome storage');
          }
        });
      } catch (error) {
        console.warn('Extension context invalidated, using localStorage fallback:', error.message);
        this.saveToLocalStorage(drawingData);
      }
    } else {
      console.warn('Chrome storage not available, using localStorage fallback');
      this.saveToLocalStorage(drawingData);
    }

    // HYBRID STORAGE: Also save to Supabase (background sync)
    this.supabaseHelper.saveDrawing(this.currentPageUrl, drawingData)
      .then(response => {
        if (response.success) {
          console.log('Drawing synced to Supabase');
        } else {
          console.log('Supabase sync skipped:', response.error);
        }
      })
      .catch(error => {
        console.warn('Supabase sync error:', error);
      });
  }

  saveToLocalStorage(drawingData) {
    try {
      localStorage.setItem(`drawtion_${this.currentPageUrl}`, JSON.stringify(drawingData));
      console.log('Drawing saved to localStorage');
    } catch (error) {
      console.error('Failed to save drawing:', error.message);
    }
  }

  async loadSavedDrawing() {
    // HYBRID LOADING: Load from local storage first (fast), then sync with Supabase
    let localDrawingData = null;
    let localTimestamp = null;

    // Step 1: Load from local storage first for immediate display
    const loadLocalData = () => {
      return new Promise((resolve) => {
        if (chrome && chrome.storage && chrome.storage.local) {
          try {
            chrome.storage.local.get([this.currentPageUrl], (result) => {
              if (chrome.runtime.lastError) {
                console.warn('Chrome storage error:', chrome.runtime.lastError.message);
                // Fallback to localStorage
                const localStorageData = this.getFromLocalStorage();
                resolve(localStorageData);
              } else if (result[this.currentPageUrl]) {
                resolve(result[this.currentPageUrl]);
              } else {
                // No data in chrome storage, try localStorage
                const localStorageData = this.getFromLocalStorage();
                resolve(localStorageData);
              }
            });
          } catch (error) {
            console.warn('Extension context invalidated, using localStorage fallback:', error.message);
            const localStorageData = this.getFromLocalStorage();
            resolve(localStorageData);
          }
        } else {
          console.warn('Chrome storage not available, using localStorage fallback');
          const localStorageData = this.getFromLocalStorage();
          resolve(localStorageData);
        }
      });
    };

    // Load local data
    localDrawingData = await loadLocalData();

    // Display local data immediately if available
    if (localDrawingData) {
      this.renderDrawingData(localDrawingData);
      localTimestamp = localDrawingData.timestamp || null;
      console.log('Drawing loaded from local storage');
    }

    // Step 2: Fetch from Supabase in the background
    try {
      const supabaseResponse = await this.supabaseHelper.loadDrawing(this.currentPageUrl);

      if (supabaseResponse.success && supabaseResponse.data) {
        const supabaseData = supabaseResponse.data;
        const supabaseTimestamp = supabaseResponse.updated_at;

        console.log('Drawing fetched from Supabase');

        // Step 3: Compare timestamps and use the newer version
        let shouldUseSupabaseData = false;

        if (!localDrawingData) {
          // No local data, use Supabase data
          shouldUseSupabaseData = true;
          console.log('No local data found, using Supabase data');
        } else if (supabaseTimestamp && localTimestamp) {
          // Both have timestamps, compare them
          const supabaseDate = new Date(supabaseTimestamp);
          const localDate = new Date(localTimestamp);

          if (supabaseDate > localDate) {
            shouldUseSupabaseData = true;
            console.log('Supabase data is newer, updating local storage');
          } else {
            console.log('Local data is up to date');
          }
        } else if (supabaseTimestamp && !localTimestamp) {
          // Supabase has timestamp but local doesn't, prefer Supabase
          shouldUseSupabaseData = true;
          console.log('Supabase data has timestamp, local data does not, using Supabase data');
        }

        // Update if Supabase data is newer
        if (shouldUseSupabaseData) {
          // Clear current drawing and render Supabase data
          this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
          this.clearTextBoxes();
          this.renderDrawingData(supabaseData);

          // Update local storage with Supabase data
          const dataToStore = {
            ...supabaseData,
            timestamp: supabaseTimestamp
          };

          if (chrome && chrome.storage && chrome.storage.local) {
            try {
              chrome.storage.local.set({ [this.currentPageUrl]: dataToStore }, () => {
                if (chrome.runtime.lastError) {
                  this.saveToLocalStorage(dataToStore);
                } else {
                  console.log('Local storage updated with Supabase data');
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
        console.log('No drawing found in local storage or Supabase');
      }
    } catch (error) {
      console.warn('Error fetching from Supabase:', error);
      // If Supabase fails, we already have local data displayed (if it existed)
    }
  }

  getFromLocalStorage() {
    try {
      const savedData = localStorage.getItem(`drawtion_${this.currentPageUrl}`);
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

  renderDrawingData(drawingData) {
    // Handle both old format (string) and new format (object)
    if (typeof drawingData === 'string') {
      // Old format: just image data
      const img = new Image();
      img.onload = () => {
        this.ctx.drawImage(img, 0, 0);
      };
      img.src = drawingData;
    } else {
      // New format: object with image and textBoxes
      if (drawingData.image) {
        const img = new Image();
        img.onload = () => {
          this.ctx.drawImage(img, 0, 0);
        };
        img.src = drawingData.image;
      }
      if (drawingData.textBoxes) {
        this.restoreTextBoxes(drawingData.textBoxes);
      }
    }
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
        textBox.contentEditable = 'true';
        textBox.textContent = data.text;

        // Reconstruct data object
        const textBoxData = {
          id: data.id,
          x: data.x,
          y: data.y,
          text: data.text,
          element: wrapper
        };
        this.textBoxes.push(textBoxData);

        // Add delete button
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'drawtion-textbox-delete drawtion-ui-element'; // Add UI element class
        deleteBtn.innerHTML = '×';
        deleteBtn.title = 'Delete text box';
        deleteBtn.contentEditable = 'false';

        // Use proper pointer event for delete
        deleteBtn.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          wrapper.remove();
          this.textBoxes = this.textBoxes.filter(tb => tb.id !== textBoxData.id);
          this.saveDrawing();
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

      if (message.action === 'SIGNED_OUT') {
        // User signed out - clean up UI and show login prompt
        this.handleSignOut();
      }
    });
  }

  handleSignOut() {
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

    // Show login prompt
    this.showLoginPrompt();
  }

  clearTextBoxes() {
    this.textBoxes.forEach(tb => {
      if (tb.element) tb.element.remove();
    });
    this.textBoxes = [];
  }
}

// Initialize Drawtion when the page loads
new Drawtion(); 