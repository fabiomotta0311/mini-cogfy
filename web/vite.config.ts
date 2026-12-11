// Painel em React + Vite + Tailwind (a mesma base do frontend do Cogfy).
// Em desenvolvimento (npm run web), o Vite repassa as chamadas da API para o Express na porta 3000.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const api = 'http://localhost:3000';

export default defineConfig({
  root: __dirname,
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    proxy: {
      '/assistants': api,
      '/providers': api,
      '/conversations': api,
      '/usage': api,
      '/jobs': api,
      '/collections': api,
      '/connections': api,
      '/workspace': api,
      '/redteam': api,
      '/guardrails': api,
      '/socket.io': { target: api, ws: true },
    },
  },
});
