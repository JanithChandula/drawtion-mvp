// Supabase Configuration
// TODO: Replace these with your actual Supabase project credentials
const SUPABASE_URL = 'https://yolcsrlipcjqhxvjbakn.supabase.co'; // e.g., 'https://xxxxx.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlvbGNzcmxpcGNqcWh4dmpiYWtuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njg0NzQ1ODQsImV4cCI6MjA4NDA1MDU4NH0.2CfNGR-uT73wsxqOr_emDL72GCCtSzw3s3l_fbOOKUc';

// Export for use in other files
// Export for use in other files
const DEBUG_MODE = true;
const TEMPORARILY_FREE = true; // Toggle this to flip between pro and free mode
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SUPABASE_URL, SUPABASE_ANON_KEY, DEBUG_MODE, TEMPORARILY_FREE };
}
