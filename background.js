// Background script for Supabase authentication and extension management
import { createClient } from '@supabase/supabase-js';
import { ENV, SUPABASE_URL, SUPABASE_ANON_KEY, DEBUG_MODE, TEMPORARILY_FREE } from './config.js';
const storageAdapter = {
    getItem: (key) => {
        return new Promise((resolve) => {
            chrome.storage.local.get([key], (result) => {
                resolve(result[key]);
            });
        });
    },
    setItem: (key, value) => {
        return new Promise((resolve) => {
            chrome.storage.local.set({ [key]: value }, () => {
                resolve();
            });
        });
    },
    removeItem: (key) => {
        return new Promise((resolve) => {
            chrome.storage.local.remove([key], () => {
                resolve();
            });
        });
    },
};

// Initialize Supabase client with custom storage
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        storage: storageAdapter,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
    },
});

// Migration: Check for legacy session storage and migrate if exists
async function migrateLegacySession() {
    try {
        const result = await chrome.storage.local.get(['supabase_session']);
        if (result.supabase_session) {
            if (DEBUG_MODE) console.log('Migrating legacy session to new storage adapter...');
            const { error } = await supabaseClient.auth.setSession(result.supabase_session);
            if (!error) {
                // Remove legacy key after successful migration
                await chrome.storage.local.remove(['supabase_session']);
                if (DEBUG_MODE) console.log('Migration successful');
            } else {
                if (DEBUG_MODE) console.warn('Failed to migrate session:', error);
            }
        }
    } catch (e) {
        console.error('Error during migration:', e);
    }
}

// Run migration on startup
migrateLegacySession();

// Handle extension install/uninstall redirects
chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
        // Open getting started page on fresh install
        chrome.tabs.create({ url: 'https://jotlayer.com/blog/getting-started' });
    }
});

// Set uninstall feedback URL
chrome.runtime.setUninstallURL('https://jotlayer.com/uninstall-feedback');


// Subscription constants
const FREE_TIER_PAGE_LIMIT = 5;
const SUBSCRIPTION_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Fetch user profile from Supabase profiles table
async function fetchUserProfile(userId) {
    try {
        const { data, error } = await supabaseClient
            .from('profiles')
            .select('subscription_status')
            .eq('id', userId)
            .single();

        if (error) {
            // If profile doesn't exist, treat as free user
            if (error.code === 'PGRST116') {
                return { is_pro: TEMPORARILY_FREE || false, subscription_status: 'free' };
            }
            throw error;
        }

        // Check if subscription_status is 'pro' or 'lifetime' (both get unlimited pages)
        const status = data?.subscription_status || 'free';
        const isPro = TEMPORARILY_FREE || status === 'pro' || status === 'lifetime';
        return {
            is_pro: isPro,
            subscription_status: status
        };
    } catch (error) {
        console.error('Error fetching user profile:', error);
        return { is_pro: TEMPORARILY_FREE || false, subscription_status: 'free' };
    }
}

// Count boards the user has created (used for free-tier limit)
async function countUserBoards(userId) {
    try {
        const { count, error } = await supabaseClient
            .from('boards')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId);

        if (error) throw error;

        return count || 0;
    } catch (error) {
        console.error('Error counting user boards:', error);
        return 0;
    }
}

// Refresh subscription cache
async function refreshSubscriptionCache() {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return null;
        }

        const userId = sessionData.session.user.id;

        // Fetch profile and board count in parallel
        const [profile, pageCount] = await Promise.all([
            fetchUserProfile(userId),
            countUserBoards(userId)
        ]);

        const subscriptionData = {
            userId: userId,
            is_pro: profile.is_pro,
            subscription_status: profile.subscription_status,
            page_count: pageCount,
            page_limit: FREE_TIER_PAGE_LIMIT,
            cached_at: Date.now()
        };

        // Cache the result
        await chrome.storage.local.set({ subscription_cache: subscriptionData });

        return subscriptionData;
    } catch (error) {
        console.error('Error refreshing subscription cache:', error);
        return null;
    }
}

// Get subscription status (with caching)
async function getSubscriptionStatus() {
    try {
        // Check cache first
        const result = await chrome.storage.local.get(['subscription_cache']);
        const cache = result.subscription_cache;

        // If cache exists and is valid, return it
        if (cache && (Date.now() - cache.cached_at) < SUBSCRIPTION_CACHE_TTL) {
            return { success: true, data: cache };
        }

        // Cache expired or missing, refresh it
        const freshData = await refreshSubscriptionCache();

        if (freshData) {
            return { success: true, data: freshData };
        }

        return { success: false, error: 'Not authenticated' };
    } catch (error) {
        console.error('Error getting subscription status:', error);
        return { success: false, error: error.message };
    }
}

// Create a new board for the signed-in user and return its id + capability token.
// The free-tier board limit is enforced here (server-side) before inserting.
async function createBoard(pageUrl) {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return { success: false, reason: 'auth', error: 'Not authenticated' };
        }

        const userId = sessionData.session.user.id;

        // Free-tier gate: re-check from the DB (not cache) before creating.
        const profile = await fetchUserProfile(userId);
        if (!profile.is_pro) {
            const boardCount = await countUserBoards(userId);
            if (boardCount >= FREE_TIER_PAGE_LIMIT) {
                return {
                    success: false,
                    reason: 'limit',
                    page_count: boardCount,
                    page_limit: FREE_TIER_PAGE_LIMIT
                };
            }
        }

        // Capability token: two UUIDs concatenated (~256 bits of entropy).
        const editToken = `${crypto.randomUUID()}${crypto.randomUUID()}`.replace(/-/g, '');

        const { data, error } = await supabaseClient
            .from('boards')
            .insert({
                user_id: userId,
                page_url: pageUrl || null,
                edit_token: editToken,
                scene: {}
            })
            .select('id')
            .single();

        if (error) throw error;

        // Board count changed; refresh the cached subscription status.
        await refreshSubscriptionCache();

        return { success: true, boardId: data.id, editToken };
    } catch (error) {
        console.error('Error creating board:', error);
        return { success: false, reason: 'error', error: error.message };
    }
}

// Handle Google OAuth sign-in
async function signInWithGoogle() {
    try {
        // Get the OAuth URL from Supabase
        const { data, error } = await supabaseClient.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: chrome.identity.getRedirectURL(),
                skipBrowserRedirect: true
            }
        });

        if (error) throw error;

        // Launch OAuth flow
        const redirectUrl = await new Promise((resolve, reject) => {
            chrome.identity.launchWebAuthFlow(
                {
                    url: data.url,
                    interactive: true
                },
                (callbackUrl) => {
                    if (chrome.runtime.lastError) {
                        reject(chrome.runtime.lastError);
                    } else {
                        resolve(callbackUrl);
                    }
                }
            );
        });

        // Extract tokens from callback URL
        const url = new URL(redirectUrl);
        const hashParams = new URLSearchParams(url.hash.substring(1));
        const access_token = hashParams.get('access_token');
        const refresh_token = hashParams.get('refresh_token');

        if (!access_token) {
            throw new Error('No access token received');
        }

        // Set the session - Supabase adapter will automatically save it
        const { data: sessionData, error: sessionError } = await supabaseClient.auth.setSession({
            access_token,
            refresh_token
        });

        if (sessionError) throw sessionError;

        // Cache subscription status immediately
        await refreshSubscriptionCache();

        return { success: true, session: sessionData.session };
    } catch (error) {
        const errorMessage = error?.message || (typeof error === 'string' ? error : JSON.stringify(error));
        console.error('Sign-in error:', errorMessage, error);
        return { success: false, error: errorMessage };
    }
}

// Handle sign-out
async function signOut() {
    try {
        await supabaseClient.auth.signOut();
        // Clear local subscription cache also
        await chrome.storage.local.remove(['subscription_cache']);
        return { success: true };
    } catch (error) {
        console.error('Sign-out error:', error);
        return { success: false, error: error.message };
    }
}

// Get current session
async function getSession() {
    try {
        // Try to get session from Supabase (uses storageAdapter)
        const { data, error } = await supabaseClient.auth.getSession();

        if (error) throw error;
        return { session: data.session };
    } catch (error) {
        console.error('Get session error:', error);
        return { session: null, error: error.message };
    }
}

// Submit feedback to Supabase
async function submitFeedback(rating, message) {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return { success: false, error: 'Not authenticated' };
        }

        const userId = sessionData.session.user.id;

        const { error } = await supabaseClient
            .from('feedback')
            .insert({
                user_id: userId,
                rating: rating,
                message: message
            });

        if (error) throw error;

        return { success: true };
    } catch (error) {
        console.error('Error submitting feedback:', error);
        return { success: false, error: error.message };
    }
}

// Listen for messages from popup and content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'signInWithGoogle') {
        signInWithGoogle().then(sendResponse);
        return true; // Keep channel open for async response
    }

    if (message.action === 'signOut') {
        signOut().then(sendResponse);
        return true;
    }


    if (message.action === 'getSession') {
        getSession().then(sendResponse);
        return true;
    }

    if (message.action === 'createBoard') {
        createBoard(message.pageUrl).then(sendResponse);
        return true;
    }

    if (message.action === 'submitFeedback') {
        submitFeedback(message.rating, message.message).then(sendResponse);
        return true;
    }

    if (message.action === 'getSubscriptionStatus') {
        getSubscriptionStatus().then(sendResponse);
        return true;
    }

    if (message.action === 'refreshSubscription') {
        refreshSubscriptionCache().then(data => {
            sendResponse({ success: !!data, data });
        });
        return true;
    }

    if (message.action === 'toggleToolbar') {
        // Forward to content script
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]?.id) {
                chrome.tabs.sendMessage(tabs[0].id, { action: 'toggleToolbar' });
            }
        });
    }

});

// Listen for auth state changes
supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (DEBUG_MODE) console.log('Auth state changed:', event);

    if (event === 'SIGNED_OUT') {
        // Notify all tabs that user signed out
        chrome.tabs.query({}, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, { action: 'SIGNED_OUT' }).catch(() => {
                    // Ignore errors for tabs that don't have content script
                });
            });
        });
    } else if (event === 'SIGNED_IN') {
        // Notify all tabs that user signed in to hot-load the toolbar
        chrome.tabs.query({}, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, { action: 'SIGNED_IN' }).catch(() => {
                    // Ignore errors for tabs that don't have content script
                });
            });
        });
    }
});
