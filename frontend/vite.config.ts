import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Base d'exposition de l'application. Absolue : le bundle emet
// `/vauban/assets/...`, directement servable derriere un reverse proxy qui
// expose l'application sous ce prefixe, sans reecriture cote serveur.
// Doit rester alignee sur le `<base href>` de index.html.
const BASE = '/vauban/';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

  base: BASE,

  server: {
    port: 3002,
    proxy: {
      // `public/config.js` derive `apiBaseUrl` du `<base href>`, donc le
      // frontend appelle `/vauban/api/...` et non `/api/...`. En production
      // c'est nginx qui sert l'application sous ce prefixe et proxifie
      // `/vauban/api` vers le backend ; en dev il faut le reproduire ici.
      //
      // Sans cette entree la requete ne matche aucun proxy, tombe dans le
      // fallback SPA de Vite et le client recoit `index.html` en `text/html` :
      // `response.json()` echoue alors sur un « invalid JSON » qui ne dit rien
      // de la vraie cause.
      [`${BASE}api`]: {
        target: 'http://localhost:4001',
        changeOrigin: true,
        // '/vauban/api/entries' -> '/api/entries'
        rewrite: (p: string) => p.slice(BASE.length - 1),
      },
      // Conserve pour les appels directs sans prefixe (curl, sondes, outils).
      '/api': {
        target: 'http://localhost:4001',
        changeOrigin: true,
      },
    },
  },
}));
