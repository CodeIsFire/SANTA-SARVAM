import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run dev` serves the built app through Wrangler. For live reload, also run `npx vite`.
export default defineConfig({ plugins: [react()], server: { proxy: { '/api': 'http://localhost:8787' } } });
