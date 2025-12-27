// Background script for Supabase authentication and extension management
import { createClient } from '@supabase/supabase-js';

// Supabase configuration
const SUPABASE_URL = 'https://ijfzpdawpunxgrgchogu.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlqZnpwZGF3cHVueGdyZ2Nob2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY2NDQ0NTYsImV4cCI6MjA4MjIyMDQ1Nn0.AE-lVMcH-eG_61rLX-3TjDeJfxSJ0dlsUINOlRM9uls';

// Initialize Supabase client
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Session state
let currentSession = null;

// Initialize - check for existing session
chrome.runtime.onInstalled.addListener(async () => {
    console.log('Extension installed/updated');
    await loadSession();
});

// Load session from storage
async function loadSession() {
    try {
        const result = await chrome.storage.local.get(['supabase_session']);
        if (result.supabase_session) {
            currentSession = result.supabase_session;
            // Set the session in Supabase client
            await supabaseClient.auth.setSession(currentSession);
        }
    } catch (error) {
        console.error('Error loading session:', error);
    }
}

// Save session to storage
async function saveSession(session) {
    try {
        currentSession = session;
        await chrome.storage.local.set({ supabase_session: session });
    } catch (error) {
        console.error('Error saving session:', error);
    }
}

// Clear session from storage
async function clearSession() {
    try {
        currentSession = null;
        await chrome.storage.local.remove(['supabase_session']);
    } catch (error) {
        console.error('Error clearing session:', error);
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

        // Set the session
        const { data: sessionData, error: sessionError } = await supabaseClient.auth.setSession({
            access_token,
            refresh_token
        });

        if (sessionError) throw sessionError;

        // Save session
        await saveSession(sessionData.session);

        return { success: true, session: sessionData.session };
    } catch (error) {
        console.error('Sign-in error:', error);
        return { success: false, error: error.message };
    }
}

// Handle sign-out
async function signOut() {
    try {
        await supabaseClient.auth.signOut();
        await clearSession();
        return { success: true };
    } catch (error) {
        console.error('Sign-out error:', error);
        return { success: false, error: error.message };
    }
}

// Get current session
async function getSession() {
    try {
        // Try to get session from Supabase
        const { data, error } = await supabaseClient.auth.getSession();

        if (error) throw error;

        if (data.session) {
            await saveSession(data.session);
            return { session: data.session };
        }

        // No session found
        return { session: null };
    } catch (error) {
        console.error('Get session error:', error);
        return { session: null, error: error.message };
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

    if (message.action === 'toggleToolbar') {
        // Forward to content script
        chrome.tabs.sendMessage(sender.tab.id, { action: 'toggleToolbar' });
    }
});

// Listen for auth state changes
supabaseClient.auth.onAuthStateChange(async (event, session) => {
    console.log('Auth state changed:', event);

    if (event === 'SIGNED_IN' && session) {
        await saveSession(session);
    } else if (event === 'SIGNED_OUT') {
        await clearSession();
    } else if (event === 'TOKEN_REFRESHED' && session) {
        await saveSession(session);
    }
});

// Load session on startup
loadSession();
