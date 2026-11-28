import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const pfxPath = process.env.UCU_LOCAL_TLS_PFX
const passphrasePath = process.env.UCU_LOCAL_TLS_PASSPHRASE_FILE

if (Boolean(pfxPath) !== Boolean(passphrasePath)) {
  throw new Error('Both UCU_LOCAL_TLS_PFX and UCU_LOCAL_TLS_PASSPHRASE_FILE must be set to enable local HTTPS.')
}

export default defineConfig({
  plugins: [react()],
  server: {
    https: pfxPath && passphrasePath
      ? {
        pfx: readFileSync(pfxPath),
        passphrase: readFileSync(passphrasePath, 'utf8').trim(),
      }
      : undefined,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
})
