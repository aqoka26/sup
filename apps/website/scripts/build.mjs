/**
 * Сборка публичного сайта: страницы из src/pages вставляются в общий шаблон src/layout.html.
 * Первая строка страницы — комментарий с метаданными:
 *   <!-- title: Заголовок | description: Описание | nav: Пункт меню -->
 * Адрес API берётся из VOLT_API_URL (по умолчанию — development).
 */
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const out = join(root, 'dist');
const api = process.env.VOLT_API_URL ?? 'https://volt-fit-api.aqoka26.workers.dev/api/v1';
const updated = '2026-12-01';

/** Порядок пунктов меню. */
const NAV = ['index', 'features', 'support', 'privacy', 'terms', 'contacts'];

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function parsePage(name, raw) {
  const m = /^<!--\s*(.+?)\s*-->\s*\n/.exec(raw);
  if (!m) throw new Error(`${name}: нет строки с метаданными`);
  const meta = Object.fromEntries(
    m[1].split('|').map((part) => {
      const i = part.indexOf(':');
      return [part.slice(0, i).trim(), part.slice(i + 1).trim()];
    }),
  );
  if (!meta.title || !meta.description) throw new Error(`${name}: нужны title и description`);
  return { name, meta, body: raw.slice(m[0].length) };
}

const href = (name) => (name === 'index' ? '/' : `/${name}`);

export function build() {
  const layout = readFileSync(join(src, 'layout.html'), 'utf8');
  const pages = readdirSync(join(src, 'pages'))
    .filter((f) => f.endsWith('.html'))
    .map((f) => parsePage(f.slice(0, -5), readFileSync(join(src, 'pages', f), 'utf8')));
  const byName = new Map(pages.map((p) => [p.name, p]));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, 'public'), out, { recursive: true });
  for (const f of ['site.css', 'site.js']) cpSync(join(src, f), join(out, f));
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src ${new URL(api).origin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
  writeFileSync(
    join(out, '_headers'),
    `/*\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Content-Security-Policy: ${csp}\n`,
  );
  for (const p of pages) {
    const nav = NAV.filter((n) => byName.has(n))
      .map((n) => {
        const label = byName.get(n).meta.nav ?? byName.get(n).meta.title;
        const current = n === p.name ? ' aria-current="page"' : '';
        return `<a href="${href(n)}"${current}>${esc(label)}</a>`;
      })
      .join('\n          ');
    const html = layout
      .replaceAll('{{title}}', esc(p.meta.title))
      .replaceAll('{{description}}', esc(p.meta.description))
      .replaceAll('{{api}}', esc(api))
      .replaceAll('{{updated}}', updated)
      .replace('{{nav}}', nav)
      .replace('{{content}}', p.body.replaceAll('{{updated}}', updated));
    writeFileSync(join(out, `${p.name}.html`), html);
  }
  return pages.map((p) => p.name);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const names = build();
  console.log(`site: ${names.length} страниц → dist (API ${api})`);
}
