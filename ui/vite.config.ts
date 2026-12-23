import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Served by tsfunnel at /owner (embedded from ../tsfunnel/ownerui).
export default defineConfig({ plugins: [react()], base: '/owner/', build: { assetsInlineLimit: 100000000 } });
