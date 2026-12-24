import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { webConfigProblem } from './lib/buildConfig.js'

const config = {
  server: {
    proxy: {
      '/api': 'http://localhost:3001',
      '/parse-pdf': 'http://localhost:3001'
    },
    // Serve index.html for all non-API routes so react-router-dom handles them
    historyApiFallback: true,
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon-48.png', 'apple-touch-icon.png', 'logo-189-ink.png'],
      workbox: {
        maximumFileSizeToCacheInBytes: 5000000
      },
      manifest: {
        name: '189PREP',
        short_name: '189PREP',
        description: 'Test preparation platform',
        theme_color: '#f8f4f1',
        background_color: '#f8f4f1',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable'
          }
        ]
      }
    })
  ],
  build: {
    chunkSizeWarningLimit: 3000
  }
}

export default defineConfig(({ mode, isPreview }) => {
  // Preview only serves a finished build.
  const problem = isPreview ? null : webConfigProblem(loadEnv(mode, process.cwd(), 'VITE_'))
  if (problem) throw new Error(problem)
  return config
})
