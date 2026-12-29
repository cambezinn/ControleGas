import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import basicSsl from '@vitejs/plugin-basic-ssl'

// https://vite.dev/config/
export default defineConfig({
  // HTTPS no desenvolvimento: o celular só libera "Compartilhar" (WhatsApp, e-mail...)
  // em páginas https. O certificado é local, então o navegador avisa na 1ª vez:
  // toque em "Avançado" → "Continuar para o site".
  plugins: [vue(), basicSsl()],
  server: {
    host: true, // acessível pelo celular na mesma rede Wi-Fi
    // Lista de clientes da ProntoSoft: repassa para o Worker rodando no computador
    // (cd worker && npm run dev). Assim o celular também alcança, pela mesma página https.
    proxy: {
      '/api/clientes': { target: 'http://127.0.0.1:8787', rewrite: (p) => p.replace(/^\/api\/clientes/, '/clientes') },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})
