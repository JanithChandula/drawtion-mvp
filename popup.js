// Popup script for authentication UI
// Debug mode is available globally from config.js
const log = (...args) => {
    if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) {
        console.log(...args);
    }
};
// Chrome does not substitute __MSG_*__ inside HTML, so the popup's markup is
// annotated with data-i18n attributes and filled in here.
function localizePopup() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = window.jlText(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const arg = el.dataset.i18nArg;
        el.title = window.jlText(el.dataset.i18nTitle, arg ? [arg] : undefined);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        el.placeholder = window.jlText(el.dataset.i18nPlaceholder);
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    localizePopup();
    const loadingState = document.getElementById('loading-state');
    const signedOutState = document.getElementById('signed-out-state');
    const signedInState = document.getElementById('signed-in-state');
    const errorState = document.getElementById('error-state');

    const signInBtn = document.getElementById('sign-in-btn');
    const signOutBtn = document.getElementById('sign-out-btn');
    const retryBtn = document.getElementById('retry-btn');

    const userAvatar = document.getElementById('user-avatar');
    const userName = document.getElementById('user-name');
    const userEmail = document.getElementById('user-email');
    const errorText = document.getElementById('error-text');

    // Subscription elements
    const subscriptionBadge = document.getElementById('subscription-badge');
    const usageText = document.getElementById('usage-text');
    const usageFill = document.getElementById('usage-fill');
    const upgradeBtn = document.getElementById('upgrade-btn');
    const refreshBtn = document.getElementById('refresh-btn');
    const subscriptionSection = document.getElementById('subscription-section');

    let currentUserId = null;

    // Show specific state
    function showState(state) {
        [loadingState, signedOutState, signedInState, errorState].forEach(s => {
            s.style.display = 'none';
        });
        state.style.display = 'block';
    }

    // Update subscription UI
    async function updateSubscriptionUI() {
        try {
            const response = await chrome.runtime.sendMessage({ action: 'getSubscriptionStatus' });

            if (response.success && response.data) {
                const { is_pro, subscription_status, page_count, page_limit, userId } = response.data;
                currentUserId = userId;

                if (is_pro) {
                    // Pro or Lifetime user
                    if (subscription_status === 'lifetime') {
                        subscriptionBadge.textContent = window.jlText('popupBadgeLifetime');
                        subscriptionBadge.classList.remove('free', 'pro');
                        subscriptionBadge.classList.add('lifetime');
                    } else {
                        subscriptionBadge.textContent = window.jlText('popupBadgePro');
                        subscriptionBadge.classList.remove('free', 'lifetime');
                        subscriptionBadge.classList.add('pro');
                    }
                    usageText.textContent = window.jlText('popupUnlimited');
                    usageFill.style.width = '100%';
                    usageFill.classList.add('pro');
                    upgradeBtn.style.display = 'none';
                } else {
                    // Free user
                    subscriptionBadge.textContent = window.jlText('popupBadgeFree');
                    subscriptionBadge.classList.remove('pro', 'lifetime');
                    subscriptionBadge.classList.add('free');
                    usageText.textContent = window.jlText('popupUsage', [String(page_count), String(page_limit)]);
                    const percentage = Math.min((page_count / page_limit) * 100, 100);
                    usageFill.style.width = `${percentage}%`;
                    usageFill.classList.remove('pro');

                    // Show upgrade button
                    upgradeBtn.style.display = 'flex';
                }

                if (typeof TEMPORARILY_FREE !== 'undefined' && TEMPORARILY_FREE) {
                    subscriptionBadge.style.display = 'none';
                    subscriptionSection.style.display = 'none';
                } else {
                    subscriptionBadge.style.display = '';
                    subscriptionSection.style.display = '';
                }
            }
        } catch (error) {
            console.error('Error fetching subscription status:', error);
        }
    }

    // Check authentication status
    async function checkAuth() {
        showState(loadingState);

        try {
            const response = await chrome.runtime.sendMessage({ action: 'getSession' });

            if (response.session && response.session.user) {
                // User is signed in
                const user = response.session.user;
                currentUserId = user.id;
                userAvatar.src = user.user_metadata?.avatar_url || user.user_metadata?.picture || '';
                userName.textContent = user.user_metadata?.full_name || user.user_metadata?.name || 'User';
                userEmail.textContent = user.email || '';
                showState(signedInState);

                // Fetch subscription status
                await updateSubscriptionUI();
            } else {
                // User is not signed in
                showState(signedOutState);
            }
        } catch (error) {
            console.error('Error checking auth:', error);
            errorText.textContent = window.jlText('popupErrorAuth');
            showState(errorState);
        }
    }

    // Sign in with Google
    signInBtn.addEventListener('click', async () => {
        showState(loadingState);

        try {
            const response = await chrome.runtime.sendMessage({ action: 'signInWithGoogle' });

            if (response.success) {
                await checkAuth();
            } else {
                errorText.textContent = response.error || 'Sign-in failed';
                showState(errorState);
            }
        } catch (error) {
            console.error('Error signing in:', error);
            errorText.textContent = window.jlText('popupErrorSignIn');
            showState(errorState);
        }
    });

    // Sign out
    signOutBtn.addEventListener('click', async () => {
        showState(loadingState);

        try {
            await chrome.runtime.sendMessage({ action: 'signOut' });
            showState(signedOutState);
        } catch (error) {
            console.error('Error signing out:', error);
            errorText.textContent = window.jlText('popupErrorSignOut');
            showState(errorState);
        }
    });

    // Upgrade button click
    upgradeBtn.addEventListener('click', () => {
        const pricingUrl = currentUserId
            ? `https://www.jotlayer.com/pricing?uid=${currentUserId}`
            : 'https://www.jotlayer.com/pricing';
        chrome.tabs.create({ url: pricingUrl });
    });

    // Refresh subscription status button
    refreshBtn.addEventListener('click', async () => {
        // Show loading state
        refreshBtn.classList.add('spinning');
        usageText.textContent = window.jlText('popupRefreshing');

        try {
            // Force refresh from server (bypass cache)
            await chrome.runtime.sendMessage({ action: 'refreshSubscription' });
            // Update UI with fresh data
            await updateSubscriptionUI();
        } catch (error) {
            console.error('Error refreshing subscription:', error);
        }

        refreshBtn.classList.remove('spinning');
    });

    // Retry button
    retryBtn.addEventListener('click', () => {
        checkAuth();
    });


    // Rate Us button
    const rateUsBtn = document.getElementById('rate-us-btn');
    rateUsBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: 'https://chromewebstore.google.com/detail/jotlayer-draw-on-notion/jagldjpfejaiccobhdgofbjaemjkmpjo' });
    });

    // Replay the onboarding tour in the active Notion tab.
    const tourBtn = document.getElementById('tour-btn');
    tourBtn.addEventListener('click', async () => {
        const original = tourBtn.innerHTML;
        try {
            const response = await chrome.runtime.sendMessage({ action: 'startTour' });
            if (response && response.success) {
                window.close();
                return;
            }
            tourBtn.textContent = (response && response.error) || window.jlText('popupOpenNotion');
        } catch (error) {
            console.error('Error starting tour:', error);
            tourBtn.textContent = window.jlText('popupOpenNotion');
        }
        setTimeout(() => { tourBtn.innerHTML = original; }, 2200);
    });

    // Feedback handling
    const feedbackBtn = document.getElementById('feedback-btn');
    const feedbackModal = document.getElementById('feedback-modal');
    const cancelFeedbackBtn = document.getElementById('cancel-feedback');
    const submitFeedbackBtn = document.getElementById('submit-feedback');
    const feedbackMessage = document.getElementById('feedback-message');
    const starInputs = document.querySelectorAll('input[name="rating"]');

    function resetFeedbackForm() {
        feedbackMessage.value = '';
        starInputs.forEach(input => input.checked = false);
        submitFeedbackBtn.disabled = true;
        submitFeedbackBtn.textContent = window.jlText('rateSubmit');
    }

    // Toggle submit button based on validation
    function validateFeedbackForm() {
        const rating = document.querySelector('input[name="rating"]:checked');
        const message = feedbackMessage.value.trim();
        submitFeedbackBtn.disabled = !rating || !message;
    }

    starInputs.forEach(input => {
        input.addEventListener('change', validateFeedbackForm);
    });

    feedbackMessage.addEventListener('input', validateFeedbackForm);

    feedbackBtn.addEventListener('click', () => {
        resetFeedbackForm();
        feedbackModal.classList.add('active');
    });

    cancelFeedbackBtn.addEventListener('click', () => {
        feedbackModal.classList.remove('active');
    });

    // Close modal on outside click
    feedbackModal.addEventListener('click', (e) => {
        if (e.target === feedbackModal) {
            feedbackModal.classList.remove('active');
        }
    });

    submitFeedbackBtn.addEventListener('click', async () => {
        const ratingInput = document.querySelector('input[name="rating"]:checked');
        if (!ratingInput) return;

        const rating = parseInt(ratingInput.value);
        const message = feedbackMessage.value.trim();

        if (!message) return;

        // Show loading state on button
        submitFeedbackBtn.disabled = true;
        submitFeedbackBtn.textContent = window.jlText('popupSending');

        try {
            const response = await chrome.runtime.sendMessage({
                action: 'submitFeedback',
                rating: rating,
                message: message
            });

            if (chrome.runtime.lastError || !response) {
                console.error('Connection error:', chrome.runtime.lastError);
                submitFeedbackBtn.textContent = window.jlText('popupReloadNeeded');
                submitFeedbackBtn.style.background = '#e53935';
                submitFeedbackBtn.disabled = false;

                // Show error message in the textarea placeholder or append a message
                const errorMsg = document.createElement('div');
                errorMsg.style.color = '#e53935';
                errorMsg.style.fontSize = '12px';
                errorMsg.style.marginTop = '8px';
                errorMsg.style.textAlign = 'center';
                errorMsg.textContent = window.jlText('popupReloadHint');

                // Avoid duplicates
                const existingErr = document.querySelector('.feedback-error-msg');
                if (existingErr) existingErr.remove();

                errorMsg.className = 'feedback-error-msg';
                document.querySelector('.modal-content').appendChild(errorMsg);
                return;
            }

            if (response.success) {
                // Show success feedback
                submitFeedbackBtn.textContent = window.jlText('popupSent');
                submitFeedbackBtn.style.background = '#4caf50';

                setTimeout(() => {
                    feedbackModal.classList.remove('active');
                    submitFeedbackBtn.style.background = ''; // Reset color
                }, 1000);
            } else {
                submitFeedbackBtn.textContent = window.jlText('popupFailed');
                submitFeedbackBtn.disabled = false;
                console.error('Feedback error:', response.error);
            }
        } catch (error) {
            console.error('Error submitting feedback:', error);
            submitFeedbackBtn.textContent = window.jlText('popupError');
            submitFeedbackBtn.disabled = false;
        }
    });

    // Initial check
    checkAuth();
});
