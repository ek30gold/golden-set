// Renders the portraits and the crowd sheet into public/players.
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { port: 0 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
await page.goto(new URL('art/players/stills.html', server.resolvedUrls.local[0]).href);
await page.waitForFunction(() => window.stills, null, { timeout: 100000 });
for (const [name, url] of Object.entries(await page.evaluate(() => window.stills))) {
  const data = Buffer.from(url.split(',')[1], 'base64');
  await writeFile(`public/players/${name}.webp`, data);
  console.log(name, data.length);
}
await browser.close();
await server.close();
