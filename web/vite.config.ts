import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Excalidraw expects process.env.IS_PREACT to be defined at build time.
export default defineConfig({
  plugins: [react()],
  define: {
    "process.env.IS_PREACT": JSON.stringify("false"),
  },
});
