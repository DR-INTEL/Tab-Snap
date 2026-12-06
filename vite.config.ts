import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const localPath = (path: string) => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react()],
  publicDir: localPath('public'),
  server: {
    host: '127.0.0.1', port: 5173, strictPort: true, cors: false,
    fs: {
      strict: true,
      allow: ['src', 'shared', 'node_modules', 'index.html'].map(localPath),
      deny: ['.env', '.env.*', '*.{pem,crt}', '**/.git/**', '**/*.{mkv,mp4,avi,mov,m4v,mpg,mpeg,webm,pdf,zip,exe}'],
    },
    watch: { ignored: ['**/tmp/**', '**/output/**', '**/release/**', '**/.tabsnap-projects/**'] },
  },
})
