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

    // --- On-page canvas drawings -------------------------------------------

    // Save drawing to Supabase
    async saveDrawing(pageUrl, drawingData) {
        try {
            // Check authentication first
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) console.log('User not authenticated, skipping Supabase save');
                return { success: false, error: 'Not authenticated' };
            }

            // Send message to background script to save to Supabase
            const response = await chrome.runtime.sendMessage({
                action: 'saveDrawing',
                pageUrl: pageUrl,
                drawingData: drawingData
            });

            return response;
        } catch (error) {
            console.error('Error saving to Supabase:', error);
            return { success: false, error: error.message };
        }
    }

    // Load drawing from Supabase
    async loadDrawing(pageUrl) {
        try {
            // Check authentication first
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) console.log('User not authenticated, skipping Supabase load');
                return { success: false, error: 'Not authenticated' };
            }

            // Send message to background script to load from Supabase
            const response = await chrome.runtime.sendMessage({
                action: 'loadDrawing',
                pageUrl: pageUrl
            });

            return response;
        } catch (error) {
            console.error('Error loading from Supabase:', error);
            return { success: false, error: error.message };
        }
    }

    // Sync local storage with Supabase
    async syncDrawing(pageUrl, localData) {
        try {
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                return { success: false, error: 'Not authenticated' };
            }

            // Load from Supabase
            const supabaseData = await this.loadDrawing(pageUrl);

            if (supabaseData.success && supabaseData.data) {
                // Compare timestamps or use Supabase data as source of truth
                return { success: true, data: supabaseData.data, source: 'supabase' };
            } else if (localData) {
                // If no Supabase data but we have local data, upload it
                await this.saveDrawing(pageUrl, localData);
                return { success: true, data: localData, source: 'local' };
            }

            return { success: false, error: 'No data found' };
        } catch (error) {
            console.error('Error syncing drawing:', error);
            return { success: false, error: error.message };
        }
    }

    // Delete drawing from Supabase
    async deleteDrawing(pageUrl) {
        try {
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                return { success: false, error: 'Not authenticated' };
            }

            const response = await chrome.runtime.sendMessage({
                action: 'deleteDrawing',
                pageUrl: pageUrl
            });

            return response;
        } catch (error) {
            console.error('Error deleting from Supabase:', error);
            return { success: false, error: error.message };
        }
    }

    // Check if user can draw on a specific page
    async canDrawOnPage(pageUrl) {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'canDrawOnPage',
                pageUrl: pageUrl
            });

            return response;
        } catch (error) {
            console.error('Error checking if can draw:', error);
            return { canDraw: true, reason: 'Error - allowing' }; // Fail open
        }
    }

    // --- Embedded Excalidraw boards ----------------------------------------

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
