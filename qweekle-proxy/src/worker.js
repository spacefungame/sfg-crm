const ALLOWED_ORIGINS = new Set([
  'https://spacefungame.github.io',
  'http://localhost:5173',
  'http://localhost:5174',
]);

function corsHeaders(origin) {
  const allowed = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://spacefungame.github.io';
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (request.method !== 'GET') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/qweekle\/(share_and_fun|space_fun_games)(\/.*)$/);
    if (!match) {
      return new Response(JSON.stringify({ ok: true, service: 'sfg-crm-qweekle-proxy' }), {
        status: 200,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const [, estKey, restPath] = match;
    const creds =
      estKey === 'share_and_fun'
        ? { apiKey: env.SF_API_KEY, tenant: env.SF_TENANT, ventureId: env.SF_VENTURE_ID }
        : { apiKey: env.SFG_API_KEY, tenant: env.SFG_TENANT, ventureId: env.SFG_VENTURE_ID };

    if (!creds.apiKey || !creds.tenant || !creds.ventureId) {
      return new Response(JSON.stringify({ error: `Missing credentials for ${estKey}` }), {
        status: 500,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const targetUrl = `https://api.qweekle.app/api${restPath}${url.search}`;
    const upstream = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        tenant: creds.tenant,
        'x-venture-id': creds.ventureId,
        Accept: 'application/json',
      },
    });

    const body = await upstream.text();
    return new Response(body, {
      status: upstream.status,
      headers: {
        ...headers,
        'Content-Type': upstream.headers.get('content-type') || 'application/json',
      },
    });
  },
};
