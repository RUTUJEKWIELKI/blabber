import { createServer, request } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// This helper is run only by the disposable loopback fixture. The app/API
// share an origin, and the secure document alone receives WASM permissions.
if (process.env.E2EE_LOCAL_SMOKE !== '1' || process.argv.length !== 3) throw new Error('Expected disposable fixture output directory.');
const root = resolve(process.argv[2]);
if (!root.startsWith('/tmp/incommon-assurance-app.')) throw new Error('Expected disposable fixture output directory.');
const types = {'.html':'text/html;charset=utf-8','.js':'text/javascript;charset=utf-8','.mjs':'text/javascript;charset=utf-8','.json':'application/json','.css':'text/css;charset=utf-8','.wasm':'application/wasm','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.jpeg':'image/jpeg','.jpg':'image/jpeg','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.ico':'image/x-icon','.txt':'text/plain;charset=utf-8'};
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url, 'http://localhost:3001');
    if (url.origin !== 'http://localhost:3001') {res.writeHead(400).end();return;}
    if (/^\/(?:api|trpc)(?:\/|$)/.test(url.pathname) || url.pathname === '/health' || url.pathname === '/healthz') {
      const forward = request({ hostname:'127.0.0.1', port:3000, path:url.pathname+url.search, method:req.method, headers:{...req.headers,host:'localhost:3001'} }, upstream=>{
        res.writeHead(upstream.statusCode,upstream.headers);upstream.pipe(res);res.on('close',()=>upstream.destroy());
      });
      forward.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
      req.pipe(forward);return;
    }
    if (!['GET','HEAD'].includes(req.method)) {res.writeHead(405).end();return;}
    const localPath = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!localPath.startsWith(root+sep) && localPath !== root) {res.writeHead(400).end();return;}
    const actual = await stat(localPath).catch(()=>null);
    if (!actual?.isFile() && extname(url.pathname)) {res.writeHead(404).end();return;}
    const path = actual?.isFile() ? localPath : resolve(root,'index.html');
    const secure = /^\/secure-messages\/?$/.test(url.pathname);
    const header = {
      'Content-Type':types[extname(path)] ?? 'application/octet-stream',
      'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer', 'X-Frame-Options':'DENY',
      'Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; script-src 'self'" + (secure ? " 'wasm-unsafe-eval'" : "") + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self'; connect-src 'self' http://127.0.0.1:18008; worker-src 'self' blob:; manifest-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    };
    res.writeHead(200,header);
    if(req.method==='HEAD'){res.end();return;}
    const stream=createReadStream(path);stream.on('error',()=>res.destroy());stream.pipe(res);
  } catch { if(!res.headersSent)res.writeHead(400);res.end(); }
});
server.listen(3001,'127.0.0.1',()=>console.log('Loopback web fixture listening.'));
