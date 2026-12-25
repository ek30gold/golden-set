// Draws every icon and the launch image from art/icon.svg. Run after changing the artwork.
import { mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright';

const svg = await readFile('art/icon.svg', 'utf8');
const assets = 'ios/App/App/Assets.xcassets';
const browser = await chromium.launch();

async function draw(path, size, body) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}body{width:100vw;height:100vh;overflow:hidden}svg{display:block}</style>${body}`);
  await page.screenshot({ path });
  await page.close();
}
const icon = (size) => `<style>svg{width:${size}px;height:${size}px}</style>${svg}`;

await mkdir('public', { recursive: true });
for (const size of [180, 192, 512]) await draw(`public/icon-${size}.png`, size, icon(size));

if (existsSync(assets)) {
  await draw(`${assets}/AppIcon.appiconset/AppIcon-512@2x.png`, 1024, icon(1024));
  const launch = `<style>body{background:#0d1038;display:grid;place-items:center}svg{width:420px;height:420px;border-radius:94px}</style>${svg}`;
  for (const n of ['', '-1', '-2']) await draw(`${assets}/Splash.imageset/splash-2732x2732${n}.png`, 2732, launch);
}
await browser.close();
