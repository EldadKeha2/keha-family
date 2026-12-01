const SCENE_ORIGIN = 'https://keha-scene-review.enthusiastictick16.chatgpt.site';
const SCENE_PREFIX = '/picture-review';
const SCENE_ROUTE = /^\/picture-review\/([a-f0-9]{48})(\/.*)?$/;
const SCENE_COOKIES = new Set(['__Secure-scene-reviewer', '__Secure-scene-admin']);
const SCENE_VOTE = /^\/api\/votes\/S(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/;
const SCENE_V2_VOTE = /^\/api\/votes\/(?:V2_|S)(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/;
const SCENE_V3_VOTE = /^\/api\/votes\/V3_(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/;
const SCENE_V4_VOTE = /^\/api\/votes\/V4_(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/;
const SCENE_V5_VOTE = /^\/api\/votes\/V5_(?:00[1-9]|0[1-9]\d|1[01]\d|120)$/;
const SCENE_VOTES_BY_COLLECTION = { v2: SCENE_V2_VOTE, v3: SCENE_V3_VOTE, v4: SCENE_V4_VOTE, v5: SCENE_V5_VOTE };
const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

function sceneError(status, message) {
  return new Response(message, { status, headers: { ...PRIVATE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' } });
}

function sceneRequestCookie(request) {
  const values = new Map();
  for (const item of (request.headers.get('Cookie') || '').split(';')) {
    const pair = item.trim();
    const split = pair.indexOf('=');
    if (split < 0) continue;
    const name = pair.slice(0, split);
    const value = pair.slice(split + 1);
    if (SCENE_COOKIES.has(name) && /^[a-f0-9]{64}$/.test(value) && !values.has(name)) values.set(name, value);
  }
  return [...values].map(([name, value]) => `${name}=${value}`).join('; ');
}

function sceneResponseCookies(headers, path) {
  let items;
  if (typeof headers.getSetCookie === 'function') items = headers.getSetCookie();
  else if (typeof headers.getAll === 'function') items = headers.getAll('Set-Cookie');
  else items = (headers.get('Set-Cookie') || '').split(/,(?=\s*[^\s;,=]+=)/);
  const result = [];
  for (const raw of items) {
    const fields = raw.split(';').map(s => s.trim());
    const pair = /^([^=]+)=([a-f0-9]{64}|)$/.exec(fields[0]);
    if (!pair || !SCENE_COOKIES.has(pair[1])) continue;
    const lifeField = fields.find(field => /^max-age=\d+$/i.test(field));
    if (!lifeField) continue;
    const lifespan = Math.min(Number(lifeField.slice(8)), pair[1] === '__Secure-scene-admin' ? 28800 : 31536000);
    if ((!pair[2]) !== (lifespan === 0)) continue;
    result.push(`${pair[1]}=${pair[2]}; Path=${path}/; Max-Age=${lifespan}; HttpOnly; Secure; SameSite=Lax`);
  }
  return result;
}

function scenePermittedMethod(method, path, collection) {
  if (method === 'GET' || method === 'HEAD') return !path.startsWith('/api/') || path === '/api/me' || path === '/api/stats';
  if (method === 'PUT') return (SCENE_VOTES_BY_COLLECTION[collection] || SCENE_VOTE).test(path);
  return (method === 'POST' || method === 'DELETE') && path === '/api/admin/session';
}

async function sceneForward(request, url, match) {
  const basePath = `${SCENE_PREFIX}/${match[1]}`;
  const suffix = match[2] || '';
  const collection = /^\/(v[2345])(?:\/|$)/.exec(suffix)?.[1];
  const path = collection ? suffix.slice(collection.length + 1) : suffix;
  if (!scenePermittedMethod(request.method, path, collection)) return sceneError(405, 'Method unavailable.');
  const isWrite = request.method !== 'GET' && request.method !== 'HEAD';
  if (isWrite && request.headers.get('Origin') !== url.origin) return sceneError(403, 'Origin mismatch.');

  const upstream = new URL(SCENE_ORIGIN);
  upstream.pathname = url.pathname;
  upstream.search = url.search;
  const headers = new Headers();
  // Do not use a cloned Request. Only gallery session values cross origins.
  const cookie = path.startsWith('/api/') && sceneRequestCookie(request);
  if (cookie) headers.set('Cookie', cookie);
  let body;
  if (isWrite) {
    headers.set('Origin', SCENE_ORIGIN);
    if (request.method !== 'DELETE') {
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return sceneError(415, 'Expected JSON.');
      if (Number(request.headers.get('Content-Length')) > 1024) return sceneError(413, 'Request too large.');
      if (!request.body) return sceneError(400, 'Expected JSON.');
      headers.set('Content-Type', 'application/json');
      // The origin limits streamed JSON to 1 KiB, including requests without Content-Length.
      body = request.body;
    }
  }
  try {
    const upstreamResponse = await fetch(upstream.href, {
      method: request.method, headers, body, redirect: 'manual', ...(body ? { duplex: 'half' } : {}),
      cache: 'no-store',
    });
    const resultHeaders = new Headers(PRIVATE_HEADERS);
    const status = upstreamResponse.status;
    if ([301, 302, 303, 307, 308].includes(status)) {
      const location = upstreamResponse.headers.get('Location');
      if (!location) return sceneError(502, 'Invalid gallery redirect.');
      const target = new URL(location, upstream);
      if (target.origin !== SCENE_ORIGIN || !(target.pathname === basePath || target.pathname.startsWith(basePath + '/'))) {
        return sceneError(502, 'Unexpected gallery redirect.');
      }
      resultHeaders.set('Location', target.pathname + target.search + target.hash);
      return new Response(null, { status, headers: resultHeaders });
    }
    for (const header of ['Content-Type', 'Retry-After', 'Content-Disposition']) {
      if (upstreamResponse.headers.has(header)) resultHeaders.set(header, upstreamResponse.headers.get(header));
    }
    if (path.startsWith('/api/')) {
      for (const value of sceneResponseCookies(upstreamResponse.headers, basePath)) resultHeaders.append('Set-Cookie', value);
    }
    const noBody = request.method === 'HEAD' || [204, 205, 304].includes(status);
    return new Response(noBody ? null : upstreamResponse.body, { status, headers: resultHeaders });
  } catch {
    return sceneError(502, 'The gallery is temporarily unavailable.');
  }
}

export function proxySceneReview(request) {
  const url = new URL(request.url);
  if (url.pathname !== SCENE_PREFIX && !url.pathname.startsWith(SCENE_PREFIX + '/')) return null;
  const match = SCENE_ROUTE.exec(url.pathname);
  if (!match || /%2f|%5c|%00/i.test(url.pathname)) return sceneError(404, 'Not found.');
  return sceneForward(request, url, match);
}
