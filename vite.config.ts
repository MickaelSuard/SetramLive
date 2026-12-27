import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { APP_NAME } from './src/constants/brand.ts'

// https://vite.dev/config/
export default defineConfig({
  // The notices the libraries ask to be shipped with them.
  build: { license: { fileName: 'licences.md' } },
  plugins: [react(), tailwindcss(), { name: 'app-name', transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME) }],
})
