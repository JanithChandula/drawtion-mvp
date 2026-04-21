// Supabase Configuration
// TODO: Replace these with your actual Supabase project credentials
const SUPABASE_URL = 'https://ijfzpdawpunxgrgchogu.supabase.co'; // e.g., 'https://xxxxx.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlqZnpwZGF3cHVueGdyZ2Nob2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY2NDQ0NTYsImV4cCI6MjA4MjIyMDQ1Nn0.AE-lVMcH-eG_61rLX-3TjDeJfxSJ0dlsUINOlRM9uls';

// Export for use in other files
// Export for use in other files
const DEBUG_MODE = true;
const TEMPORARILY_FREE = true; // Toggle this to flip between pro and free mode
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { SUPABASE_URL, SUPABASE_ANON_KEY, DEBUG_MODE, TEMPORARILY_FREE };
}
