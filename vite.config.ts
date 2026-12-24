import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { APP_NAME } from './src/constants/brand.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), { name: 'app-name', transformIndexHtml: (html) => html.replaceAll('%APP_NAME%', APP_NAME) }],
})
