// Post-in-Bio request handler, shared by the local server (server.js) and Vercel (api/[...path].js).
// Storage: local files by default; Vercel Blob when BLOB_READ_WRITE_TOKEN is set.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const UPLOADS = path.join(ROOT, 'uploads');
const DB = path.join(ROOT, 'data', 'posts.json');
const MAX_BODY = 4.4e6; // Vercel functions accept ~4.5 MB request bodies
const SESSION_MS = 7 * 24 * 3600e3;

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

// ---------- storage ----------
const useBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const blob = () => require('@vercel/blob');
const isBlobUrl = (u) => { try { return /\.blob\.vercel-storage\.com$/.test(new URL(u).hostname); } catch { return false; } };

const store = {
  async readPosts() {
    if (useBlob()) {
      const { head } = blob();
      let meta;
      try { meta = await head('posts.json'); } catch (e) { if (e.name === 'BlobNotFoundError' || /not exist|not found/i.test(e.message)) return []; throw e; }
      const r = await fetch(`${meta.url}?t=${Date.now()}`, { cache: 'no-store' }); // query string skips the CDN's cached copy
      return r.ok ? r.json() : [];
    }
    fs.mkdirSync(path.dirname(DB), { recursive: true });
    if (!fs.existsSync(DB)) fs.writeFileSync(DB, '[]');
    return JSON.parse(fs.readFileSync(DB, 'utf8'));
  },
  async writePosts(posts) {
    const json = JSON.stringify(posts, null, 2);
    if (useBlob()) {
      return blob().put('posts.json', json, { access: 'public', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
    }
    fs.writeFileSync(DB, json);
  },
  async saveImage(buf, type) {
    const name = crypto.randomBytes(8).toString('hex') + EXT[type];
    if (useBlob()) return (await blob().put(`images/${name}`, buf, { access: 'public', contentType: type, addRandomSuffix: false })).url;
    fs.mkdirSync(UPLOADS, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS, name), buf);
    return '/uploads/' + name;
  },
  async deleteImage(ref) {
    try {
      if (isBlobUrl(ref) && useBlob()) await blob().del(ref);
      else if (ref.startsWith('/uploads/')) fs.rmSync(path.join(UPLOADS, path.basename(ref)), { force: true });
    } catch {}
  },
};

// ---------- helpers ----------
const send = (res, code, body, headers = {}) => {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json' : 'text/plain', 'Cache-Control': 'no-store', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
};
const body = (req) => new Promise((resolve, reject) => {
  // Vercel may have already parsed the body onto req.body
  if (req.body !== undefined && req.body !== null) {
    try {
      const b = req.body;
      return resolve(Buffer.isBuffer(b) ? JSON.parse(b.toString() || '{}') : typeof b === 'string' ? JSON.parse(b || '{}') : b);
    } catch (e) { return reject(e); }
  }
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Image too large (limit about 4 MB)')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch (e) { reject(e); } });
});
const validUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };

// ---------- stateless admin session (signed cookie; works across serverless invocations) ----------
const password = () => process.env.ADMIN_PASSWORD || (process.env.VERCEL ? '' : 'admin');
const sign = (v) => crypto.createHmac('sha256', crypto.createHash('sha256').update('post-in-bio:' + password()).digest()).update(v).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const makeSession = () => { const exp = String(Date.now() + SESSION_MS); return `${exp}.${sign(exp)}`; };
const isAdmin = (req) => {
  if (!password()) return false;
  const m = /(?:^|;\s*)sid=([0-9]+\.[a-f0-9]+)/.exec(req.headers.cookie || '');
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  return Number(exp) > Date.now() && safeEq(sig, sign(exp));
};
const cookie = (req, value, maxAge) =>
  `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

function serveFile(res, file) {
  const resolved = path.resolve(file);
  if (!resolved.startsWith(PUBLIC) && !resolved.startsWith(UPLOADS)) return send(res, 403, 'Forbidden');
  fs.readFile(resolved, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream' });
    res.end(data);
  });
}

// ---------- handler ----------
module.exports = async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/api/posts' && req.method === 'GET') return send(res, 200, await store.readPosts());

    if (p === '/api/login' && req.method === 'POST') {
      if (!password()) return send(res, 503, { error: 'ADMIN_PASSWORD is not set on the server' });
      const { password: given } = await body(req);
      if (!safeEq(sign(String(given || '')), sign(password()))) return send(res, 401, { error: 'Wrong password' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, makeSession(), SESSION_MS / 1000) });
    }
    if (p === '/api/logout' && req.method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) });
    if (p === '/api/me') return send(res, 200, { admin: isAdmin(req) });

    if (p.startsWith('/api/') && req.method !== 'GET') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });

      if (p === '/api/import' && req.method === 'POST') {
        // Read the public preview (og:image / og:description) of an Instagram post and return the image.
        const { url: igUrl } = await body(req);
        let u;
        try { u = new URL(igUrl); } catch { return send(res, 400, { error: 'Not a valid URL' }); }
        const m = /^\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/.exec(u.pathname);
        if (!/^(www\.)?instagram\.com$/.test(u.hostname) || !m) return send(res, 400, { error: 'Paste an instagram.com/p/… post link' });
        const UA = { 'User-Agent': 'facebookexternalhit/1.1' };
        const page = await fetch(`https://www.instagram.com/${m[1]}/${m[2]}/`, { headers: UA, signal: AbortSignal.timeout(15000) });
        if (!page.ok) return send(res, 502, { error: `Instagram returned ${page.status}. Upload the image manually instead.` });
        const html = await page.text();
        const meta = (prop) => {
          const r = new RegExp(`<meta[^>]+property="og:${prop}"[^>]+content="([^"]*)"`).exec(html);
          return r ? r[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
        };
        const imgUrl = meta('image');
        if (!imgUrl || !validUrl(imgUrl)) return send(res, 502, { error: 'Could not find an image (post may be private, or Instagram blocked this server). Upload it manually instead.' });
        const img = await fetch(imgUrl, { headers: UA, signal: AbortSignal.timeout(15000) });
        const type = (img.headers.get('content-type') || '').split(';')[0];
        if (!img.ok || !EXT[type]) return send(res, 502, { error: 'Image download failed. Upload it manually instead.' });
        const buf = Buffer.from(await img.arrayBuffer());
        if (buf.length > 3e6) return send(res, 502, { error: 'Image too large' });
        // caption is inside the quotes of og:description: `user on Date: "caption"`
        const cm = /:\s*"([\s\S]*)"\.?\s*$/.exec(meta('description'));
        const caption = (cm ? cm[1] : '').replace(/\s+/g, ' ').trim().slice(0, 200);
        return send(res, 200, { image: `data:${type};base64,${buf.toString('base64')}`, caption });
      }

      if (p === '/api/posts' && req.method === 'POST') {
        const { image, link, caption } = await body(req);
        if (!validUrl(link)) return send(res, 400, { error: 'Link must be a valid http(s) URL' });
        let imageRef;
        const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(image || '');
        if (m) imageRef = await store.saveImage(Buffer.from(m[2], 'base64'), m[1]);
        else if (validUrl(image)) imageRef = image;
        else return send(res, 400, { error: 'Provide an image upload or image URL' });
        const posts = await store.readPosts();
        const post = { id: crypto.randomBytes(6).toString('hex'), image: imageRef, link, caption: (caption || '').slice(0, 200) };
        posts.unshift(post);
        await store.writePosts(posts);
        return send(res, 201, post);
      }
      const del = /^\/api\/posts\/([a-f0-9]+)$/.exec(p);
      if (del && req.method === 'DELETE') {
        const posts = await store.readPosts();
        const hit = posts.find((x) => x.id === del[1]);
        await store.writePosts(posts.filter((x) => x.id !== del[1]));
        if (hit) await store.deleteImage(hit.image);
        return send(res, 200, { ok: true });
      }
      if (del && req.method === 'PATCH') {
        const { link, caption } = await body(req);
        const posts = await store.readPosts();
        const hit = posts.find((x) => x.id === del[1]);
        if (!hit) return send(res, 404, { error: 'Not found' });
        if (link !== undefined) { if (!validUrl(link)) return send(res, 400, { error: 'Invalid link' }); hit.link = link; }
        if (caption !== undefined) hit.caption = String(caption).slice(0, 200);
        await store.writePosts(posts);
        return send(res, 200, hit);
      }
      return send(res, 404, { error: 'Not found' });
    }

    // Static files: only used by the local server (Vercel serves public/ itself)
    if (p.startsWith('/uploads/')) return serveFile(res, path.join(UPLOADS, path.basename(p)));
    if (p === '/') return serveFile(res, path.join(PUBLIC, 'index.html'));
    if (p === '/admin') return serveFile(res, path.join(PUBLIC, 'admin.html'));
    return serveFile(res, path.join(PUBLIC, p));
  } catch (e) {
    send(res, 400, { error: e.message });
  }
};
