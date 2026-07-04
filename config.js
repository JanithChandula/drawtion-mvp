// Supabase Configuration
//
// Switch between environments by changing ENV below.
//   'dev'  -> development Supabase project
//   'prod' -> production Supabase project
const ENV = 'dev'; // 'dev' | 'prod'

const SUPABASE_CONFIGS = {
    dev: {
        SUPABASE_URL: 'https://ijfzpdawpunxgrgchogu.supabase.co',
        SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlqZnpwZGF3cHVueGdyZ2Nob2d1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY2NDQ0NTYsImV4cCI6MjA4MjIyMDQ1Nn0.AE-lVMcH-eG_61rLX-3TjDeJfxSJ0dlsUINOlRM9uls',
        // Base URL of the hosted Excalidraw board app (no trailing slash).
        EMBED_APP_URL: 'http://localhost:5173',
    },
    prod: {
        SUPABASE_URL: 'https://yolcsrlipcjqhxvjbakn.supabase.co',
        SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlvbGNzcmxpcGNqcWh4dmpiYWtuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njg0NzQ1ODQsImV4cCI6MjA4NDA1MDU4NH0.2CfNGR-uT73wsxqOr_emDL72GCCtSzw3s3l_fbOOKUc',
        // Base URL of the hosted Excalidraw board app (no trailing slash).
        EMBED_APP_URL: 'https://jotlayer-board.vercel.app',
    },
};

const { SUPABASE_URL, SUPABASE_ANON_KEY, EMBED_APP_URL } = SUPABASE_CONFIGS[ENV];

const DEBUG_MODE = true;
const TEMPORARILY_FREE = true; // Toggle this to flip between pro and free mode

// Export for use in other files
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ENV, SUPABASE_URL, SUPABASE_ANON_KEY, EMBED_APP_URL, DEBUG_MODE, TEMPORARILY_FREE };
}
