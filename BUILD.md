# Drawtion Extension - Build Instructions

## Building the Extension

The extension uses esbuild to bundle the Supabase client library with the background script.

### Build Command
```bash
npm run build
```

This will create `background-bundle.js` which is used by the extension.

### Development Workflow

1. Make changes to `background.js`
2. Run `npm run build` to create the bundle
3. Reload the extension in Chrome

### Files
- `background.js` - Source file (uses ES6 imports)
- `background-bundle.js` - Bundled file (used by extension)
- The manifest.json points to `background-bundle.js`

**Important**: Always run `npm run build` after modifying `background.js`!
