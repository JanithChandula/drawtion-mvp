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

    // Save drawing to Supabase
    async saveDrawing(pageUrl, drawingData) {
        try {
            // Check authentication first
            const isAuth = await this.checkAuthStatus();
            if (!isAuth) {
                console.log('User not authenticated, skipping Supabase save');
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
                console.log('User not authenticated, skipping Supabase load');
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
}

// Export for use in content.js
if (typeof window !== 'undefined') {
    window.SupabaseHelper = SupabaseHelper;
}
