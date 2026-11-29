import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

function qweekleProxyPlugin(env: Record<string, string>): Plugin {
  const establishments: Record<string, { apiKey: string; tenant: string; ventureId: string }> = {
    share_and_fun: {
      apiKey: env.QWEEKLE_SF_API_KEY || '',
      tenant: env.QWEEKLE_SF_TENANT || '',
      ventureId: env.QWEEKLE_SF_VENTURE_ID || '',
    },
    space_fun_games: {
      apiKey: env.QWEEKLE_SFG_API_KEY || '',
      tenant: env.QWEEKLE_SFG_TENANT || '',
      ventureId: env.QWEEKLE_SFG_VENTURE_ID || '',
    },
  }

  const middleware = async (req: any, res: any, next: any) => {
    const url: string = req.url || ''
    const match = url.match(/^\/api\/qweekle\/(share_and_fun|space_fun_games)(\/.*)$/)
    if (!match) return next()

    const [, estKey, restPath] = match
    const creds = establishments[estKey]
    if (!creds || !creds.apiKey || !creds.tenant || !creds.ventureId) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'Missing local Qweekle credentials in .env.local' }))
      return
    }

    try {
      const targetUrl = `https://api.qweekle.app/api${restPath}`
      const upstream = await fetch(targetUrl, {
        method: req.method || 'GET',
        headers: {
          Authorization: `Bearer ${creds.apiKey}`,
          tenant: creds.tenant,
          'x-venture-id': creds.ventureId,
          Accept: 'application/json',
        },
      })

      res.statusCode = upstream.status
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json')
      const body = await upstream.text()
      res.end(body)
    } catch (err: any) {
      res.statusCode = 502
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ error: 'Qweekle proxy error', details: err?.message || String(err) }))
    }
  }

  return {
    name: 'qweekle-api-proxy',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    base: './',
    plugins: [react(), qweekleProxyPlugin(env)],
  }
})
