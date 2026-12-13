import { chromium } from '@playwright/test';
const API = 'https://farmplus-api-staging.onrender.com/api/v1', WEB = 'https://farmplus-web-staging.metroslak-nut-en.workers.dev';
const j = async (m, p, t, b) => { const r = await fetch(API + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); try { return { s: r.status, b: JSON.parse(x) }; } catch { return { s: r.status, b: x }; } };
const A = (await j('POST', '/auth/login', null, { identifier: 'f01@mockup.farmplus.test', password: process.env.QA_PW })).b.tokens.accessToken;
const post = (await j('POST', '/posts', A, { body: '[QA 2026-12-11] ui comment check (will be deleted)', visibility: 'public' })).b.post;
const B = (await j('POST', '/auth/login', null, { identifier: 'f02@mockup.farmplus.test', password: process.env.QA_PW })).b.tokens.accessToken;
console.log('B comment', (await j('POST', `/posts/${post.id}/comments`, B, { body: '[QA] from B first' })).s);
const br = await chromium.launch({ channel: 'chrome' });
try {
  const c = await br.newContext({ viewport: { width: 1440, height: 900 } }); await c.addInitScript(() => localStorage.setItem('farmplus.locale', 'en'));
  const p = await c.newPage();
  p.on('response', async (r) => { if (/\/comments/.test(r.url())) console.log('RESP', r.request().method(), r.status(), (await r.text()).slice(0, 160)); });
  await p.goto(WEB + '/farms/sign-in'); await p.getByLabel(/Email or phone/).fill('f01@mockup.farmplus.test'); await p.getByLabel(/^Password/).fill(process.env.QA_PW);
  await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.waitForURL(/\/farms/); await p.waitForFunction(() => !!sessionStorage.getItem('farmplus.refresh')); await p.waitForTimeout(1500);
  await p.goto(WEB + '/community'); await p.locator('header').getByText('My account').first().waitFor({ timeout: 30000 }); await p.waitForTimeout(1500);
  const skip = p.getByRole('button', { name: 'Skip', exact: true }); if (await skip.count()) await skip.first().click();
  const card = p.locator('article', { hasText: 'ui comment check' });
  await card.getByRole('button', { name: 'Comment', exact: true, expanded: false }).click();
  const form = card.getByRole('form', { name: 'Add a comment' });
  await form.getByRole('textbox').fill('[QA] ui comment');
  await form.getByRole('button', { name: 'Comment', exact: true }).click();
  await p.waitForTimeout(4000);
  console.log('UI counts:', (await card.locator('.community-post__counts').innerText()).replace(/\s+/g, ' '));
  console.log('UI has comment <p>:', await card.locator('p', { hasText: '[QA] ui comment' }).count(), '| textarea value:', await form.getByRole('textbox').inputValue().catch(() => 'n/a'));
  console.log('alerts:', await card.getByRole('alert').allInnerTexts().catch(() => []));
  console.log('API count:', (await j('GET', `/posts/${post.id}`, A)).b.post.commentCount);
  await p.screenshot({ path: process.env.SHOTS + '/debug-comment.png' });
} finally { console.log('cleanup', (await j('DELETE', `/posts/${post.id}`, A)).s); await br.close(); }
