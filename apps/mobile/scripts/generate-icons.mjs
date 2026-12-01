/**
 * Генерация иконок приложения из векторного знака (оригинальный рисунок: молния в круге).
 * Запуск: node scripts/generate-icons.mjs — нужен установленный Playwright с Chromium.
 * Результат — PNG в assets/: иконка, передний план и монохромный слой адаптивной иконки,
 * знак для заставки и иконка уведомлений.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
mkdirSync(out, { recursive: true });

const LIME = '#CCFF00';
const BG = '#0D0F12';
/** Молния в координатах 0..100. */
const BOLT = 'M57 8 L24 56 H46 L40 92 L76 40 H54 Z';

/** scale — доля размера холста, которую занимает знак (адаптивной иконке нужен запас 66%). */
const mark = (size, { scale, color = LIME, ring = true, bg = null }) => {
  const s = size * scale;
  const o = (size - s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}
    <g transform="translate(${o} ${o}) scale(${s / 100})">
      ${ring ? `<circle cx="50" cy="50" r="45" fill="none" stroke="${color}" stroke-width="6"/>` : ''}
      <path d="${BOLT}" fill="${color}" transform="translate(50 50) scale(${ring ? 0.72 : 1}) translate(-50 -50)"/>
    </g>
  </svg>`;
};

const FILES = [
  ['icon.png', 1024, { scale: 0.72, bg: BG }],
  ['adaptive-icon.png', 1024, { scale: 0.5 }],
  ['adaptive-monochrome.png', 1024, { scale: 0.5, color: '#FFFFFF' }],
  ['splash-icon.png', 512, { scale: 0.9 }],
  ['notification-icon.png', 96, { scale: 0.9, color: '#FFFFFF', ring: false }],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, opts] of FILES) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${mark(size, opts)}</body></html>`,
  );
  await page.locator('svg').screenshot({ path: join(out, name), omitBackground: true });
  console.log(`${name} ${size}×${size}`);
}
await browser.close();
