// 端到端冒烟：用系统 Chrome（SwiftShader WebGL）打开 dev server，逐页点击并截图、收集错误
// 运行：node scripts/smoke.mjs
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = join(root, '.smoke');
mkdirSync(shotDir, { recursive: true });

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.SMOKE_URL ?? 'http://localhost:5173/';

const errors = [];
const consoleErrors = [];

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--window-size=1600,900',
  ],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message + '\n' + (e.stack ?? '')));
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push('CONSOLE: ' + m.text());
});

const shot = async (name) => {
  await page.screenshot({ path: join(shotDir, name + '.png') });
  console.log('shot:', name);
};
const clickNav = async (label) => {
  await page.locator('.nav-btn', { hasText: label }).first().click();
  await page.waitForTimeout(1800);
};

try {
  console.log('goto', URL);
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.nav-btn', { timeout: 30000 });
  // 等待启动屏消失（种子写入 IDB）
  await page.waitForSelector('#boot-overlay', { state: 'detached', timeout: 90000 });
  await page.waitForTimeout(2500);
  const canvasInfo = await page.evaluate(() => {
    const c = document.querySelector('#scene-container canvas');
    return c ? { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight } : null;
  });
  console.log('canvas:', JSON.stringify(canvasInfo));
  await shot('01-track');

  await clickNav('最优线');
  // 等待优化结果统计出现
  await page.waitForFunction(() => document.body.textContent.includes('走线收益'), { timeout: 30000 });
  await page.waitForTimeout(2500);
  const lineStats = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.stat .v')].map((e) => e.textContent.trim());
    const rows = document.querySelectorAll('table.data tbody tr').length;
    return { cards: cards.slice(0, 6), tableRows: rows };
  });
  console.log('line page:', JSON.stringify(lineStats));
  await shot('02-line');

  await clickNav('圈速回放');
  await page.waitForSelector('.player-bar', { timeout: 15000 });
  await page.waitForTimeout(4000);
  const replayHud = await page.evaluate(() => ({
    speed: document.querySelector('.vp-hud .v')?.textContent?.trim(),
    time: document.querySelectorAll('.vp-hud .v')[1]?.textContent?.trim(),
    source: document.querySelectorAll('.vp-hud .hud-item')[2]?.textContent?.trim(),
    timelineMax: document.querySelector('.timeline input')?.max,
  }));
  console.log('replay hud:', JSON.stringify(replayHud));
  await shot('03-replay');
  // 切车载视角
  await page.locator('.vp-btn', { hasText: '第三人称' }).first().click();
  await page.waitForTimeout(1500);
  await shot('04-cockpit');

  await clickNav('对比分析');
  await page.waitForFunction(() => document.body.textContent.includes('核心结论'), { timeout: 40000 });
  await page.waitForTimeout(3500);
  const compare = await page.evaluate(() => ({
    headline: document.querySelector('.card')?.textContent?.slice(0, 120),
    cornerRows: document.querySelectorAll('table.data tbody tr').length,
    canvases: document.querySelectorAll('.chart-box canvas').length,
  }));
  console.log('compare:', JSON.stringify(compare));
  await shot('05-compare');
  // 打开报告弹窗
  await page.locator('button', { hasText: '生成并导出训练建议' }).first().click();
  await page.waitForSelector('.modal', { timeout: 10000 });
  await page.waitForTimeout(800);
  await shot('06-report');
  const reportLen = await page.evaluate(() => document.querySelector('.report-md')?.textContent?.length ?? 0);
  console.log('report markdown length:', reportLen);
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.querySelector('.modal-backdrop')?.remove());

  await clickNav('学员档案');
  await page.waitForTimeout(1500);
  const students = await page.evaluate(() => document.querySelectorAll('.student-card').length);
  console.log('student cards:', students);
  await shot('07-students');

  await clickNav('车型');
  await page.waitForTimeout(1500);
  const vehicles = await page.evaluate(() => document.querySelectorAll('.vehicle-row').length);
  console.log('vehicle rows:', vehicles);
  await shot('08-vehicles');

  await clickNav('赛道');
  await page.waitForTimeout(1500);
  await shot('09-track-again');

  // 测试 GPS 示例导入（回放页）
  await clickNav('圈速回放');
  await page.waitForSelector('.player-bar');
  const beforeLaps = await page.evaluate(() => document.querySelectorAll('#page-panel select option').length);
  // 点击“示例 · 月影弯”
  await page.locator('button', { hasText: '示例 · 月影弯' }).first().click();
  await page.waitForTimeout(5000);
  const importOk = await page.evaluate(() => document.body.textContent.includes('导入成功') || document.querySelector('.toast.success')?.textContent?.includes('对齐'));
  console.log('example import toast:', importOk);
  await shot('10-gps-import');

  writeFileSync(join(shotDir, 'console-errors.txt'),
    `PAGE ERRORS (${errors.length}):\n${errors.join('\n\n')}\n\nCONSOLE ERRORS (${consoleErrors.length}):\n${consoleErrors.join('\n')}\n`, 'utf8');
  console.log(`\nPAGE_ERRORS=${errors.length} CONSOLE_ERRORS=${consoleErrors.length}`);
  if (errors.length) {
    console.log(errors.join('\n\n'));
    process.exitCode = 1;
  }
} catch (e) {
  console.error('SMOKE FAILED:', e);
  await shot('error').catch(() => {});
  writeFileSync(join(shotDir, 'fatal.txt'), String(e?.stack ?? e), 'utf8');
  process.exitCode = 1;
} finally {
  await browser.close();
}
