#!/usr/bin/env node
// Builds the one-file version of the site.
//
//   node tools/build.js
//
// Output (in dist/):
//   index.html  the whole site in ONE file: styles, scripts, guide text and icon are all inside it.
//               Upload just this file to any web host and it works, because there is nothing else to load.
//   worker.js   the same page as a Cloudflare Worker script (paste it into a Worker's "Edit code" box).
//
// No packages are needed, only Node. The page's Content-Security-Policy is written with the exact fingerprints (SHA-256) of
// the inline style and script, so the browser runs these and refuses anything else, and it blocks every network request.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n?/g, '\n');   // the browser reads line breaks as \n, and the fingerprint must match

// ------------------------------------------------------------------ scripts: join the modules into one script

function parseModule(rel) {
  const src = read(rel);
  const imports = [];
  let body = src.replace(/^import\s*\{([\s\S]*?)\}\s*from\s*'([^']+)';?[ \t]*\n/gm, (_, names, from) => {
    imports.push({
      from: path.posix.normalize(path.posix.join(path.posix.dirname(rel.split(path.sep).join('/')), from)),
      names: names.split(',').map((n) => n.trim()).filter(Boolean).map((n) => {
        const [orig, alias] = n.split(/\s+as\s+/);
        return alias ? `${orig}: ${alias}` : orig;
      }),
    });
    return '';
  });
  if (/^\s*import[\s({]/m.test(body)) throw new Error(rel + ': an import form this build does not understand');
  if (/^\s*export\s+default/m.test(body)) throw new Error(rel + ': export default is not supported');

  const exports = [];
  body = body.replace(/^export\s+(async\s+function|function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    exports.push(name);
    return `${kind} ${name}`;
  });
  body = body.replace(/^export\s*\{([^}]*)\};?[ \t]*\n/gm, (_, names) => {
    names.split(',').map((n) => n.trim()).filter(Boolean).forEach((n) => exports.push(n));
    return '';
  });
  if (/^\s*export\b/m.test(body)) throw new Error(rel + ': an export form this build does not understand');
  return { rel, imports, exports, body };
}

function bundle(entry) {
  const mods = new Map();
  const order = [];
  const visiting = new Set();
  (function visit(rel) {
    if (mods.has(rel)) return;
    if (visiting.has(rel)) throw new Error('Circular import at ' + rel);
    visiting.add(rel);
    const m = parseModule(rel);
    m.imports.forEach((i) => visit(i.from));
    visiting.delete(rel);
    mods.set(rel, m);
    order.push(m);
  }(entry));

  const id = (rel) => '__m_' + rel.replace(/[^A-Za-z0-9]/g, '_');
  const parts = order.map((m) => {
    const pulls = m.imports.map((i) => `const { ${i.names.join(', ')} } = ${id(i.from)};`).join('\n');
    return `const ${id(m.rel)} = (() => {\n${pulls}\n${m.body}\nreturn { ${m.exports.join(', ')} };\n})();`;
  });
  return parts.join('\n\n') + '\n';
}

// ------------------------------------------------------------------ the page

const sha = (text) => 'sha256-' + crypto.createHash('sha256').update(text, 'utf8').digest('base64');

function build() {
  const js = bundle('js/app.js');
  const css = read('css/app.css');
  const content = {};
  for (const id of ['core', 'ex', 'parent', 'friend', 'other']) content[id] = JSON.parse(read('content/' + id + '.json'));

  for (const [name, text] of [['script', js], ['style', css]]) {
    if (new RegExp('</' + name, 'i').test(text)) throw new Error('The ' + name + ' contains </' + name + ', which would end it early.');
    if (text.includes('<!--')) throw new Error('The ' + name + ' contains <!--, which confuses the HTML parser.');
  }
  if (/url\(\s*['"]?https?:/i.test(css) || /@import/i.test(css)) throw new Error('The stylesheet reaches out to another site.');

  const contentJson = JSON.stringify(content)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

  const csp = [
    "default-src 'none'",
    `script-src '${sha(js)}'`,
    `style-src '${sha(css)}'`,
    "img-src data:",
    "connect-src 'none'",
    "font-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');

  const favicon = 'data:image/svg+xml,' + encodeURIComponent(read('favicon.svg').trim());

  let html = read('index.html');
  const swap = (pattern, replacement) => {
    if (!pattern.test(html)) throw new Error('index.html no longer contains ' + pattern);
    html = html.replace(pattern, () => replacement);       // a function, so $ in the text is never treated specially
  };
  swap(/<meta http-equiv="Content-Security-Policy"[^>]*>/, `<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  swap(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${favicon}" type="image/svg+xml">`);
  swap(/<link rel="stylesheet" href="css\/app\.css">/, `<style>${css}</style>`);
  swap(/<script type="module" src="js\/app\.js"><\/script>/,
    `<script type="application/json" id="quietly-content">${contentJson}</script>\n  <script type="module">${js}</script>`);

  // the finished page must not point anywhere else
  const leftovers = html.match(/(?:src|href)="(?!#|data:)[^"]*"/g);
  if (leftovers) throw new Error('The built page still refers to other files: ' + leftovers.join(', '));

  return { html, csp };
}

function workerFor(html, csp) {
  return `// Quietly: Cloudflare Worker version of the site.
// Paste this whole file into your Worker (Edit code), replacing what is there, then Deploy.
// It serves the page at / with strict security headers. There is no server, no storage and no database behind it.

const PAGE = ${JSON.stringify(html)};

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': ${JSON.stringify(csp + "; frame-ancestors 'none'")},
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
};

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (pathname !== '/' && pathname !== '/index.html') {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    return new Response(request.method === 'HEAD' ? null : PAGE, { headers: HEADERS });
  },
};
`;
}

const { html, csp } = build();
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, 'worker.js'), workerFor(html, csp));
console.log('Built dist/index.html (' + Math.round(html.length / 1024) + ' KB) and dist/worker.js');
