// Local server. Run: ADMIN_PASSWORD=secret node local.js
// (Not used on Vercel: there, public/ is served statically and api/[...path].js handles /api/*.)
const http = require('http');
const handler = require('./lib/app');
const PORT = process.env.PORT || 3000;
http.createServer(handler).listen(PORT, () =>
  console.log(`Post-in-Bio running: http://localhost:${PORT}  (admin: /admin, password: ${process.env.ADMIN_PASSWORD ? '(from env)' : 'admin'})`));
