import { createServer } from 'node:http';
import { ITAConnect, ConnectError } from '../../dist/index.js';
import { clientCredentials } from '../../dist/server.js';

const baseURL = process.env.ITA_CONNECT_URL ?? 'http://127.0.0.1:3030/api/connect/v1';
const base = new URL(baseURL);
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Demo accepts local test API only.');
const clientId = process.env.ITA_CONNECT_CLIENT_ID;
const clientSecret = process.env.ITA_CONNECT_CLIENT_SECRET;
if (!clientId || !clientSecret) throw new Error('Configure the test application credentials.');
const source = clientCredentials({ clientId, clientSecret, baseURL });
const ita = new ITAConnect({ baseURL, accessToken: source.accessToken });
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const html = (title, body) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHTML(title)}</title>
<style>body{max-width:720px;margin:auto;padding:20px;background:#101923;color:#f4f0e8;font:16px system-ui}
article{padding:16px;margin:12px 0;background:#1d302f;border:1px solid #315347;border-radius:12px}
a{color:#a6d9b9}h1{font-size:24px}p{white-space:pre-wrap;overflow-wrap:anywhere}nav{display:flex;gap:20px}</style>
<nav><a href="/">Feed</a><a href="/wiki">Wiki</a></nav><main><h1>${escapeHTML(title)}</h1>${body}</main><footer>ITA Connect · demonstração local</footer></html>`;
const cards = (items, kind) => items.map(item => `<article><a href="/${kind}/${encodeURIComponent(item.uuid)}">${escapeHTML(item.title)}</a>
<p>${escapeHTML(item.summary)}</p><small>${escapeHTML(item.author_username)}</small></article>`).join('');
const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  res.on('close', () => controller.abort());
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  const send = (status, title, body) => { res.statusCode = status; res.end(html(title, body)); };
  try {
    if (req.method !== 'GET') { send(405, 'Método não permitido', ''); return; }
    if (url.pathname === '/' || url.pathname === '/wiki') {
      const isWiki = url.pathname === '/wiki';
      const options = { cursor: url.searchParams.get('cursor') ?? undefined, signal: controller.signal };
      const [community, page] = await Promise.all([ita.community.get(controller.signal), isWiki ? ita.wiki.list(options) : ita.posts.list(options)]);
      const next = page.next_cursor ? `<a href="?cursor=${encodeURIComponent(page.next_cursor)}">Próxima página</a>` : '';
      send(200, community.name, `<p>${escapeHTML(community.description)}</p><details><summary>Regras</summary><p>${escapeHTML(community.guidelines)}</p></details>${cards(page.items, isWiki ? 'wiki' : 'post') || '<p>Nenhuma publicação.</p>'}${next}`);
      return;
    }
    const match = /^\/(post|wiki)\/([0-9a-f-]{36})$/i.exec(url.pathname);
    if (!match) { send(404, 'Não encontrado', ''); return; }
    const id = match[2];
    const [post, comments] = await Promise.all([
      match[1] === 'wiki' ? ita.wiki.get(id, controller.signal) : ita.posts.get(id, controller.signal),
      ita.comments.list(id, { signal: controller.signal }),
    ]);
    send(200, post.title, `<p>${escapeHTML(post.body || post.summary)}</p><h2>Comentários</h2>${comments.items.map(c => `<article><small>${escapeHTML(c.author_username)}</small><p>${escapeHTML(c.content)}</p></article>`).join('') || '<p>Nenhum comentário.</p>'}`);
  } catch (error) {
    const status = error instanceof ConnectError ? error.status : 503;
    if (status === 401) source.invalidate();
    send(status, 'Integração indisponível', status === 401 ? '<p>Token expirado ou integração revogada. Verifique a instalação no ITA.</p>' : status === 429 ? '<p>Limite de uso atingido.</p>' : '<p>Não foi possível consultar o conteúdo.</p>');
  } finally {
    clearTimeout(timeout);
  }
});
server.listen(3101, '127.0.0.1', () => console.log('Demo local: http://127.0.0.1:3101'));
