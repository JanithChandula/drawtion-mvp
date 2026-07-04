// Supabase helper module for drawing storage
// This module handles communication between content script and background script for Supabase operations

class SupabaseHelper {
    constructor() {
        this.isAuthenticated = false;
        this.currentUser = null;
    }

    // Check if user is authenticated
    async checkAuthStatus() {
        try {
            const response = await chrome.runtime.sendMessage({ action: 'getSession' });
            this.isAuthenticated = !!(response && response.session && response.session.user);
            this.currentUser = response?.session?.user || null;
            return this.isAuthenticated;
        } catch (error) {
            console.error('Error checking auth status:', error);
            this.isAuthenticated = false;
            this.currentUser = null;
            return false;
        }
    }

    // Create a new Excalidraw board for the current user.
    // Returns { success, boardId, editToken } or { success:false, reason }.
    async createBoard(pageUrl) {
        try {
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                return { success: false, reason: 'auth', error: 'Not authenticated' };
            }

            const response = await chrome.runtime.sendMessage({
                action: 'createBoard',
                pageUrl: pageUrl
            });

            return response;
        } catch (error) {
            console.error('Error creating board:', error);
            return { success: false, reason: 'error', error: error.message };
        }
    }

    // Get subscription status (cached)
    async getSubscriptionStatus() {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'getSubscriptionStatus'
            });

            return response;
        } catch (error) {
            console.error('Error getting subscription status:', error);
            return { success: false, error: error.message };
        }
    }

    // Get the pricing page URL with user ID
    getPricingUrl() {
        if (this.currentUser && this.currentUser.id) {
            return `https://www.jotlayer.com/pricing?uid=${this.currentUser.id}`;
        }
        return 'https://www.jotlayer.com/pricing';
    }

    // Refresh subscription cache
    async refreshSubscription() {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'refreshSubscription'
            });

            return response;
        } catch (error) {
            console.error('Error refreshing subscription:', error);
            return { success: false, error: error.message };
        }
    }
}

// Export for use in content.js
if (typeof window !== 'undefined') {
    window.SupabaseHelper = SupabaseHelper;
}
