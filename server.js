// Post-in-Bio: zero-dependency Node server.
// Public grid at /, admin at /admin. Run: ADMIN_PASSWORD=secret node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const UPLOADS = path.join(ROOT, 'uploads');
const DB = path.join(ROOT, 'data', 'posts.json');
fs.mkdirSync(UPLOADS, { recursive: true });
fs.mkdirSync(path.dirname(DB), { recursive: true });
if (!fs.existsSync(DB)) fs.writeFileSync(DB, '[]');

const sessions = new Set();
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

const readPosts = () => JSON.parse(fs.readFileSync(DB, 'utf8'));
const writePosts = (p) => fs.writeFileSync(DB, JSON.stringify(p, null, 2));
const send = (res, code, body, headers = {}) => {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json' : 'text/plain', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
};
const body = (req, limit = 12e6) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch (e) { reject(e); } });
});
const isAdmin = (req) => {
  const m = /sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return !!m && sessions.has(m[1]);
};
const validUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };

function serveFile(res, file) {
  const resolved = path.resolve(file);
  if (!resolved.startsWith(PUBLIC) && !resolved.startsWith(UPLOADS)) return send(res, 403, 'Forbidden');
  fs.readFile(resolved, (err, data) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(resolved)] || 'application/octet-stream' });
    res.end(data);
  });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/api/posts' && req.method === 'GET') return send(res, 200, readPosts());

    if (p === '/api/login' && req.method === 'POST') {
      const { password } = await body(req);
      if (password !== PASSWORD) return send(res, 401, { error: 'Wrong password' });
      const sid = crypto.randomBytes(24).toString('hex');
      sessions.add(sid);
      return send(res, 200, { ok: true }, { 'Set-Cookie': `sid=${sid}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (p === '/api/me') return send(res, 200, { admin: isAdmin(req) });

    if (p.startsWith('/api/') && req.method !== 'GET') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });

      if (p === '/api/import' && req.method === 'POST') {
        // Read the public preview (og:image / og:description) of an Instagram post and cache the image.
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
        if (!imgUrl || !validUrl(imgUrl)) return send(res, 502, { error: 'Could not find an image (post may be private). Upload it manually instead.' });
        const img = await fetch(imgUrl, { headers: UA, signal: AbortSignal.timeout(15000) });
        const type = (img.headers.get('content-type') || '').split(';')[0];
        if (!img.ok || !EXT[type]) return send(res, 502, { error: 'Image download failed. Upload it manually instead.' });
        const buf = Buffer.from(await img.arrayBuffer());
        if (buf.length > 8e6) return send(res, 502, { error: 'Image too large' });
        // caption is inside the quotes of og:description: `user on Date: "caption"`
        const desc = meta('description');
        const cm = /:\s*"([\s\S]*)"\.?\s*$/.exec(desc);
        const caption = (cm ? cm[1] : '').replace(/\s+/g, ' ').trim().slice(0, 200);
        return send(res, 200, { image: `data:${type};base64,${buf.toString('base64')}`, caption });
      }

      if (p === '/api/posts' && req.method === 'POST') {
        const { image, link, caption } = await body(req);
        if (!validUrl(link)) return send(res, 400, { error: 'Link must be a valid http(s) URL' });
        let imagePath;
        const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(image || '');
        if (m) {
          const name = crypto.randomBytes(8).toString('hex') + EXT[m[1]];
          fs.writeFileSync(path.join(UPLOADS, name), Buffer.from(m[2], 'base64'));
          imagePath = '/uploads/' + name;
        } else if (validUrl(image)) imagePath = image;
        else return send(res, 400, { error: 'Provide an image upload or image URL' });
        const posts = readPosts();
        const post = { id: crypto.randomBytes(6).toString('hex'), image: imagePath, link, caption: (caption || '').slice(0, 200) };
        posts.unshift(post);
        writePosts(posts);
        return send(res, 201, post);
      }
      const del = /^\/api\/posts\/([a-f0-9]+)$/.exec(p);
      if (del && req.method === 'DELETE') {
        const posts = readPosts();
        const hit = posts.find((x) => x.id === del[1]);
        if (hit && hit.image.startsWith('/uploads/')) fs.rm(path.join(UPLOADS, path.basename(hit.image)), () => {});
        writePosts(posts.filter((x) => x.id !== del[1]));
        return send(res, 200, { ok: true });
      }
      if (del && req.method === 'PATCH') {
        const { link, caption } = await body(req);
        const posts = readPosts();
        const hit = posts.find((x) => x.id === del[1]);
        if (!hit) return send(res, 404, { error: 'Not found' });
        if (link !== undefined) { if (!validUrl(link)) return send(res, 400, { error: 'Invalid link' }); hit.link = link; }
        if (caption !== undefined) hit.caption = String(caption).slice(0, 200);
        writePosts(posts);
        return send(res, 200, hit);
      }
      return send(res, 404, { error: 'Not found' });
    }

    if (p.startsWith('/uploads/')) return serveFile(res, path.join(UPLOADS, path.basename(p)));
    if (p === '/') return serveFile(res, path.join(PUBLIC, 'index.html'));
    if (p === '/admin') return serveFile(res, path.join(PUBLIC, 'admin.html'));
    return serveFile(res, path.join(PUBLIC, p));
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(PORT, () => console.log(`Post-in-Bio running: http://localhost:${PORT}  (admin: /admin, password: ${process.env.ADMIN_PASSWORD ? '(from env)' : 'admin'})`));
