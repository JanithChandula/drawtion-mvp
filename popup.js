// Popup script for authentication UI
document.addEventListener('DOMContentLoaded', async () => {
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

    // Show specific state
    function showState(state) {
        [loadingState, signedOutState, signedInState, errorState].forEach(s => {
            s.style.display = 'none';
        });
        state.style.display = 'block';
    }

    // Check authentication status
    async function checkAuth() {
        showState(loadingState);

        try {
            const response = await chrome.runtime.sendMessage({ action: 'getSession' });

            if (response.session && response.session.user) {
                // User is signed in
                const user = response.session.user;
                userAvatar.src = user.user_metadata?.avatar_url || user.user_metadata?.picture || '';
                userName.textContent = user.user_metadata?.full_name || user.user_metadata?.name || 'User';
                userEmail.textContent = user.email || '';
                showState(signedInState);
            } else {
                // User is not signed in
                showState(signedOutState);
            }
        } catch (error) {
            console.error('Error checking auth:', error);
            errorText.textContent = 'Failed to check authentication status';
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
            errorText.textContent = 'Failed to sign in. Please try again.';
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
            errorText.textContent = 'Failed to sign out';
            showState(errorState);
        }
    });

    // Retry button
    retryBtn.addEventListener('click', () => {
        checkAuth();
    });

    // Initial check
    checkAuth();
});
