// Background script for Supabase authentication and extension management
import { createClient } from '@supabase/supabase-js';
import { DEBUG_MODE, TEMPORARILY_FREE } from './config.js';

// Supabase configuration
const SUPABASE_URL = 'https://ijfzpdawpunxgrgchogu.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlqZnpwZGF3cHVueGdyZ2Nob2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY2NDQ0NTYsImV4cCI6MjA4MjIyMDQ1Nn0.AE-lVMcH-eG_61rLX-3TjDeJfxSJ0dlsUINOlRM9uls';

// Custom Storage Adapter for Chrome Extension (MV3 Service Worker compatible)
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

// Count unique pages user has drawn on
async function countUserPages(userId) {
    try {
        const { count, error } = await supabaseClient
            .from('drawings')
            .select('*', { count: 'exact', head: true })
            .eq('user_id', userId);

        if (error) throw error;

        return count || 0;
    } catch (error) {
        console.error('Error counting user pages:', error);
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

        // Fetch profile and page count in parallel
        const [profile, pageCount] = await Promise.all([
            fetchUserProfile(userId),
            countUserPages(userId)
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

// Check if user can draw on a specific page
async function canDrawOnPage(pageUrl) {
    try {
        const status = await getSubscriptionStatus();

        if (!status.success) {
            return { canDraw: false, reason: 'Not authenticated' };
        }

        // Pro users can always draw
        if (status.data.is_pro) {
            return { canDraw: true, reason: 'Pro user' };
        }

        // Free user - check if they're over the limit
        // If over limit, block ALL pages (even existing ones)
        if (status.data.page_count > FREE_TIER_PAGE_LIMIT) {
            return {
                canDraw: false,
                reason: 'Page limit exceeded',
                page_count: status.data.page_count,
                page_limit: FREE_TIER_PAGE_LIMIT
            };
        }

        // At limit (exactly 5) - only allow existing pages
        if (status.data.page_count >= FREE_TIER_PAGE_LIMIT) {
            const { data: sessionData } = await supabaseClient.auth.getSession();
            if (!sessionData.session) {
                return { canDraw: false, reason: 'Not authenticated' };
            }

            const userId = sessionData.session.user.id;

            // Check if user already has a drawing on this page
            // Use limit(1) to be safe against duplicates
            const { data: existingData } = await supabaseClient
                .from('drawings')
                .select('id')
                .eq('user_id', userId)
                .eq('page_url', pageUrl)
                .limit(1);

            const existing = existingData && existingData.length > 0 ? existingData[0] : null;

            if (existing) {
                return { canDraw: true, reason: 'Existing page' };
            }

            // New page but at limit
            return {
                canDraw: false,
                reason: 'Page limit reached',
                page_count: status.data.page_count,
                page_limit: FREE_TIER_PAGE_LIMIT
            };
        }

        // Under limit - allow
        return { canDraw: true, reason: 'Under limit' };
    } catch (error) {
        console.error('Error checking if user can draw:', error);
        return { canDraw: true, reason: 'Error - allowing' }; // Fail open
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

// Save drawing to Supabase
async function saveDrawingToSupabase(pageUrl, drawingData) {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return { success: false, error: 'Not authenticated' };
        }

        const userId = sessionData.session.user.id;

        // Check if drawing already exists for this page
        // Use maybeSingle() to avoid errors if duplicates exist (though ideally they shouldn't)
        // Or better yet, just select 'id' and limit(1) to be safe against duplicates
        const { data: existingData, error: fetchError } = await supabaseClient
            .from('drawings')
            .select('id')
            .eq('user_id', userId)
            .eq('page_url', pageUrl)
            .limit(1); // Get any existing match

        const existing = existingData && existingData.length > 0 ? existingData[0] : null;

        let isNewPage = false;

        if (existing) {
            // Update existing drawing - always allowed
            const { error: updateError } = await supabaseClient
                .from('drawings')
                .update({
                    drawing_data: drawingData,
                    updated_at: new Date().toISOString()
                })
                .eq('id', existing.id);

            if (updateError) throw updateError;
        } else {
            // NEW PAGE - Server-side validation required!
            // Check subscription status directly from database (not cache)
            const profile = await fetchUserProfile(userId);

            if (!profile.is_pro) {
                // Free user - check page limit from database
                const pageCount = await countUserPages(userId);

                if (pageCount >= FREE_TIER_PAGE_LIMIT) {
                    return {
                        success: false,
                        error: 'Page limit reached',
                        page_count: pageCount,
                        page_limit: FREE_TIER_PAGE_LIMIT
                    };
                }
            }

            // User is Pro OR under the limit - allow insert
            const { error: insertError } = await supabaseClient
                .from('drawings')
                .insert({
                    user_id: userId,
                    page_url: pageUrl,
                    drawing_data: drawingData
                });

            if (insertError) throw insertError;
            isNewPage = true;
        }

        // Refresh subscription cache if this was a new page (updates page count)
        if (isNewPage) {
            await refreshSubscriptionCache();
        }

        return { success: true, isNewPage };
    } catch (error) {
        console.error('Error saving drawing to Supabase:', error);
        return { success: false, error: error.message };
    }
}

// Load drawing from Supabase
async function loadDrawingFromSupabase(pageUrl) {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return { success: false, error: 'Not authenticated' };
        }

        const userId = sessionData.session.user.id;

        const { data, error } = await supabaseClient
            .from('drawings')
            .select('drawing_data, updated_at')
            .eq('user_id', userId)
            .eq('page_url', pageUrl)
            .order('updated_at', { ascending: false }) // Get the latest one
            .limit(1)
            .maybeSingle();

        if (error) {
            if (error.code === 'PGRST116') {
                // No rows found
                return { success: true, data: null };
            }
            throw error;
        }

        return { success: true, data: data.drawing_data, updated_at: data.updated_at };
    } catch (error) {
        console.error('Error loading drawing from Supabase:', error);
        return { success: false, error: error.message };
    }
}

// Delete drawing from Supabase
async function deleteDrawingFromSupabase(pageUrl) {
    try {
        const { data: sessionData } = await supabaseClient.auth.getSession();
        if (!sessionData.session) {
            return { success: false, error: 'Not authenticated' };
        }

        const userId = sessionData.session.user.id;

        const { error } = await supabaseClient
            .from('drawings')
            .delete()
            .eq('user_id', userId)
            .eq('page_url', pageUrl);

        if (error) throw error;

        return { success: true };
    } catch (error) {
        console.error('Error deleting drawing from Supabase:', error);
        return { success: false, error: error.message };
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

    if (message.action === 'saveDrawing') {
        saveDrawingToSupabase(message.pageUrl, message.drawingData).then(sendResponse);
        return true;
    }


    if (message.action === 'loadDrawing') {
        loadDrawingFromSupabase(message.pageUrl).then(sendResponse);
        return true;
    }

    if (message.action === 'deleteDrawing') {
        deleteDrawingFromSupabase(message.pageUrl).then(sendResponse);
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

    if (message.action === 'canDrawOnPage') {
        canDrawOnPage(message.pageUrl).then(sendResponse);
        return true;
    }

    if (message.action === 'refreshSubscription') {
        refreshSubscriptionCache().then(data => {
            sendResponse({ success: !!data, data });
        });
        return true;
    }

    if (message.action === 'captureViewport') {
        const tabId = sender.tab?.id;
        const windowId = sender.tab?.windowId;
        const respond = (result) => sendResponse(result);
        const doCapture = () => {
            chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (dataUrl) => {
                if (chrome.runtime.lastError || !dataUrl) {
                    respond({ success: false, error: chrome.runtime.lastError?.message || 'captureVisibleTab returned no data' });
                } else {
                    respond({ success: true, dataUrl });
                }
            });
        };
        // Ensure the requesting tab is the active one in its window (captureVisibleTab only
        // captures the active tab), otherwise fall back to capturing whatever is active.
        if (tabId) {
            chrome.tabs.get(tabId, (tab) => {
                if (chrome.runtime.lastError || !tab) {
                    doCapture();
                } else if (tab.active) {
                    doCapture();
                } else {
                    respond({ success: false, error: 'Tab is not active' });
                }
            });
        } else {
            doCapture();
        }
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
    }
});
