import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { build } from '../scripts/build.mjs';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const REQUIRED = [
  'index',
  'features',
  'privacy',
  'terms',
  'support',
  'delete-account',
  'contacts',
  '404',
];
let pages = [];

beforeAll(() => {
  pages = build();
});

const read = (name) => readFileSync(join(dist, `${name}.html`), 'utf8');

describe('публичный сайт', () => {
  it('содержит все обязательные страницы спецификации', () => {
    for (const p of REQUIRED) expect(pages).toContain(p);
  });

  it('у каждой страницы есть заголовок, описание, адрес API и нет незаменённых шаблонов', () => {
    for (const p of pages) {
      const html = read(p);
      expect(html).toMatch(/<title>[^<]+ — VOLT FIT AI<\/title>/);
      expect(html).toMatch(/<meta name="description" content="[^"]{20,}"/);
      expect(html).toContain('<meta name="volt-api" content="https://');
      expect(html).not.toMatch(/\{\{\w+\}\}/);
      expect(html).toContain('<html lang="ru">');
    }
  });

  it('все внутренние ссылки ведут на существующие страницы и якоря', () => {
    const files = new Set(readdirSync(dist));
    for (const p of pages) {
      const html = read(p);
      for (const [, href] of html.matchAll(/href="(\/[^"]*)"/g)) {
        const [path, hash] = href.split('#');
        const name = path === '/' ? 'index' : path.slice(1);
        const exists = files.has(name) || files.has(`${name}.html`);
        expect(exists, `${p}: ${href}`).toBe(true);
        if (hash) expect(read(name), `${p}: ${href}`).toContain(`id="${hash}"`);
      }
    }
  });

  it('совместим с политикой CSP: нет встроенных стилей и скриптов', () => {
    for (const p of pages) {
      const html = read(p);
      expect(html, p).not.toMatch(/\sstyle="/);
      expect(html, p).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
      expect(html, p).not.toMatch(/\son[a-z]+="/);
    }
    const headers = readFileSync(join(dist, '_headers'), 'utf8');
    expect(headers).toContain("script-src 'self'");
    expect(headers).toContain('connect-src https://volt-fit-api.aqoka26.workers.dev');
  });

  it('формы поддержки и удаления аккаунта на месте', () => {
    const del = read('delete-account');
    expect(del).toContain('data-delete');
    expect(del).toContain('data-support="account_deletion"');
    expect(read('support')).toContain('data-support=');
    for (const p of ['support', 'delete-account']) expect(read(p)).toContain('name="website"');
    expect(existsSync(join(dist, 'site.js'))).toBe(true);
  });
});
