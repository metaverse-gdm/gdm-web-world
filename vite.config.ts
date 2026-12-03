import { defineConfig, loadEnv } from 'vite'
import preact from '@preact/preset-vite'

export default defineConfig(({ mode }) => {
  const defaultBase = '/worlds/'
  const base = loadEnv(mode, process.cwd()).VITE_BASE_PATH || defaultBase
  // A relative Vite base leaves the public deployment path unspecified.
  const publicBase = base === './' ? defaultBase : base
  const publicUrl = new URL(publicBase, 'https://gdm.tik-choco.com')
  if (!publicUrl.pathname.endsWith('/')) publicUrl.pathname += '/'

  return {
    base,
    plugins: [
      preact(),
      {
        name: 'public-site-url',
        transformIndexHtml(html) {
          return html.replaceAll('%PUBLIC_SITE_URL%', () => publicUrl.href.replaceAll('&', '&amp;'))
        },
      },
    ],
    optimizeDeps: { exclude: ['@tik-choco/mistlib', '@tik-choco/mistlib-web'] },
  }
})
