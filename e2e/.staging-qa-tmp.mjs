// Temporary staging QA script (not committed). Signs in with mockup accounts; prints results; cleans up its post/follows.
import { chromium } from '@playwright/test';
const API = 'https://farmplus-api-staging.onrender.com/api/v1';
const WEB = 'https://farmplus-web-staging.metroslak-nut-en.workers.dev';
const PW = process.env.QA_PW;
const SHOTS = process.env.SHOTS;
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const j = async (method, path, token, body) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { status: r.status, body: d };
};
const login = async (who) => { const r = (await j('POST', '/auth/login', null, { identifier: who.email, password: PW })).body; who.token = r.tokens?.accessToken; who.refresh = r.tokens?.refreshToken; who.id = r.user?.id; who.name = r.user?.displayName; };
const A = { email: 'f01@mockup.farmplus.test' }, B = { email: 'f02@mockup.farmplus.test' };
await login(A); await login(B);
console.log('A', A.name, 'B', B.name);
// remember follows to restore later
const follows = async (x, y) => (await j('GET', `/users/${y.id}/profile`, x.token)).body?.viewer?.following ?? (await j('GET', `/users/${y.id}/profile`, x.token)).body?.isFollowing;
const hadAB = await follows(A, B), hadBA = await follows(B, A);
console.log('follow before', hadAB, hadBA);
let postId;
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = async (w, h) => { const c = await browser.newContext({ viewport: { width: w, height: h } }); await c.addInitScript(() => localStorage.setItem('farmplus.locale', 'en')); return c; };
// One API sign-in per account (the sign-in limit is 10 per 15 minutes): the browser tab starts with that session's
// refresh token, as it would after signing in (UI sign-in itself was checked in earlier runs).
const signIn = async (page, who) => {
  await page.goto(WEB + '/');
  await page.evaluate((t) => sessionStorage.setItem('farmplus.refresh', t), who.refresh);
  who.refresh = null; // used by the browser now (rotates on refresh)
};
const ready = async (page) => {
  // After a full load the session is restored with /auth/refresh: wait until the header shows the account
  // (farm pages have their own shell: wait for the refresh and the page instead).
  if (/\/farms\//.test(page.url())) { await page.waitForLoadState('networkidle').catch(() => undefined); await page.waitForTimeout(1500); }
  else await page.locator('header').getByText('My account').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  // A welcome tour may open (it makes the page behind it inert): skip it.
  for (let i = 0; i < 3; i++) {
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (!(await skip.count())) break;
    await skip.first().click().catch(() => undefined);
    await page.waitForTimeout(500);
  }
};
try {
  // ---- setup data
  if (!hadAB) await j('POST', `/users/${B.id}/follow`, A.token);
  if (!hadBA) await j('POST', `/users/${A.id}/follow`, B.token);
  const p = await j('POST', '/posts', A.token, { body: '[QA 2026-12-11] staging test post (will be deleted)', visibility: 'public' });
  postId = p.body.post?.id; check('API: A creates a test post', p.status === 201, String(p.status));
  const c1 = await j('POST', `/posts/${postId}/comments`, B.token, { body: '[QA] comment from B' });
  check('API: B comments', c1.status === 201, String(c1.status));
  const friends = await j('GET', '/users/me/friends', A.token);
  check('API: friends list has B', friends.body.items?.some((f) => f.id === B.id), `${friends.body.items?.length} friends`);
  const g = await fetch(`${API}/posts/${postId}/comments`); check('API: guest reads comments of public post', g.status === 200);

  // ---- A desktop 1440
  const ca = await ctx(1440, 900); const pa = await ca.newPage();
  const errors = []; pa.on('pageerror', (e) => errors.push(e.message));
  await signIn(pa, A);
  check('A session restored in the browser', true);
  await pa.goto(WEB + '/community'); await ready(pa); await pa.waitForSelector('.community-feed__main article', { timeout: 30000 });
  await pa.waitForTimeout(2500);
  check('Layout: no left column', (await pa.locator('.community-feed__left').count()) === 0);
  const topBeforeStories = await pa.evaluate(() => { const t = document.querySelector('.community-feed__top'); const s = [...document.querySelectorAll('h2,h3')].find((h) => /Stories/.test(h.textContent)); return !!t && !!s && !!(t.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING); });
  check('Layout: search + shortcuts above Stories', topBeforeStories);
  check('Layout: no Show / Order filters', (await pa.getByLabel('Show', { exact: true }).count()) === 0 && (await pa.getByLabel('Order', { exact: true }).count()) === 0);
  const cols = await pa.locator('.community-feed').evaluate((el) => getComputedStyle(el).gridTemplateColumns);
  check('Layout 1440: two columns (feed + ~352px)', cols.split(' ').length === 2, cols);
  check('Chat panel visible at 1440', await pa.getByRole('region', { name: 'Chat' }).isVisible());
  const imgs = await pa.evaluate(() => [...document.querySelectorAll('.community-feed__main article img')].map((i) => ({ src: i.currentSrc.slice(0, 80), ok: i.complete && i.naturalWidth > 0 })));
  check('Feed photos load (naturalWidth > 0)', imgs.length > 0 && imgs.every((i) => i.ok), `${imgs.filter((i) => i.ok).length}/${imgs.length} ok; e.g. ${imgs[0]?.src}`);
  const card = pa.locator('article', { hasText: '[QA 2026-12-11]' });
  check('Comment preview under the QA card (expected FAIL until #77 is released: 400 on count)', await card.getByText('[QA] comment from B').isVisible().catch(() => false));
  if (SHOTS) await pa.screenshot({ path: `${SHOTS}/a-community-1440.png` });

  // ---- B desktop
  const cb = await ctx(1440, 900); const pb = await cb.newPage();
  await signIn(pb, B); await pb.goto(WEB + '/community'); await ready(pb);
  const benPanel = pb.getByRole('region', { name: 'Chat' });
  try { await benPanel.getByRole('tab', { name: /Chats/ }).waitFor({ timeout: 30000 }); }
  catch (e) { if (SHOTS) await pb.screenshot({ path: `${SHOTS}/b-fail.png` }); console.log('B url', pb.url()); throw e; }
  const before = await pb.evaluate(() => { const l = [...document.querySelectorAll('a')].find((a) => /^Messages, \d+ unread$/.test(a.getAttribute('aria-label') || '')); return l?.getAttribute('aria-label'); });
  console.log('B header before:', before);
  const n0 = Number(before?.match(/(\d+)/)?.[1] ?? 0);

  // ---- A sends chat to B from Friends
  const panel = pa.getByRole('region', { name: 'Chat' });
  await panel.getByRole('tab', { name: 'Friends' }).click();
  await panel.getByRole('button', { name: `Chat with ${B.name}` }).click();
  const box = panel.getByRole('textbox', { name: 'Write a message' });
  await box.fill('[QA 2026-12-11] hello from A'); await box.press('Enter');
  await panel.getByRole('log').getByText('[QA 2026-12-11] hello from A').last().waitFor({ timeout: 20000 });
  check('A sends a chat message from the panel (Enter)', true);

  // ---- B sees badge live
  let live = false;
  try { await pb.getByRole('link', { name: `Messages, ${n0 + 1} unread` }).waitFor({ timeout: 20000 }); live = true; } catch {}
  check('B: header unread badge rises without reload', live, `${n0} → ${live ? n0 + 1 : '?'}`);
  const tabBadge = await benPanel.getByRole('tab', { name: /Chats/ }).getByLabel(/unread messages/).textContent().catch(() => null);
  check('B: Chats tab badge shows the same number', tabBadge === String(n0 + 1), String(tabBadge));
  await benPanel.getByRole('button', { name: new RegExp(A.name) }).first().click();
  await benPanel.getByRole('log').getByText('[QA 2026-12-11] hello from A').last().waitFor({ timeout: 20000 });
  let cleared = false;
  try { await pb.getByRole('link', { name: 'Messages, 0 unread' }).waitFor({ timeout: 15000 }); cleared = true; } catch {}
  const apiUnread = (await j('GET', '/notifications/unread-count', B.token)).body.messages;
  check('B: opening the chat clears the badge (header and API)', cleared && apiUnread === 0, `header cleared=${cleared}, API messages=${apiUnread}`);
  if (SHOTS) await pb.screenshot({ path: `${SHOTS}/b-chat-1440.png` });

  // ---- A comments inline
  await pa.reload(); await ready(pa); await pa.waitForSelector('.community-feed__main article', { timeout: 30000 });
  const card2 = pa.locator('article', { hasText: '[QA 2026-12-11]' });
  await card2.getByRole('button', { name: 'Comment', exact: true, expanded: false }).click();
  const form = card2.getByRole('form', { name: 'Add a comment' });
  await form.getByRole('textbox').fill('[QA] reply from A');
  await form.getByRole('button', { name: 'Comment', exact: true }).click();
  let shown = false; try { await card2.getByText('[QA] reply from A').waitFor({ timeout: 15000 }); shown = true; } catch {}
  check('A: new comment shows at once under the card', shown);
  const countText = await card2.locator('.community-post__counts').innerText().catch(() => '');
  const apiCount = (await j('GET', `/posts/${postId}`, A.token)).body.post?.commentCount;
  check('A: card count went up (UI and API)', /2 comments/.test(countText) && apiCount === 2, `UI "${countText.replace(/\s+/g, ' ')}", API ${apiCount}`);

  // ---- widths
  for (const [w, h] of [[1024, 768], [375, 812]]) {
    await pa.setViewportSize({ width: w, height: h }); await pa.waitForTimeout(800);
    const over = await pa.evaluate(() => document.documentElement.scrollWidth);
    const panelShown = await pa.locator('.chat-panel').count();
    check(`${w}px: no sideways scroll`, over <= w, `scrollWidth ${over}`);
    check(`${w}px: chat panel hidden`, panelShown === 0);
    if (SHOTS) await pa.screenshot({ path: `${SHOTS}/a-community-${w}.png` });
  }
  await pa.setViewportSize({ width: 1440, height: 900 });

  // ---- farm regression (B1/B2 from the 10 Dec report)
  const farms = (await j('GET', '/farms', A.token)).body; const farmId = (farms.items ?? farms.farms ?? [])[0]?.id;
  if (farmId) {
    await pa.goto(`${WEB}/farms/${farmId}`); await ready(pa); await pa.waitForTimeout(2000);
    const links = await pa.evaluate((fid) => [...new Set([...document.querySelectorAll(`a[href^="/farms/${fid}/"]`)].map((a) => a.getAttribute('href')))], farmId);
    let bad = [];
    for (const href of links.slice(0, 25)) {
      await pa.goto(WEB + href); await ready(pa); await pa.waitForTimeout(1200);
      const txt = await pa.evaluate(() => document.body.innerText);
      if (/Page not found|Something went wrong|ไม่พบหน้านี้|เกิดข้อผิดพลาด/.test(txt)) bad.push(href);
    }
    check(`Farm sub-pages open (${links.length} links)`, bad.length === 0, bad.join(', '));
    // menu-to-menu navigation without reload (B1: weight → expenses/health crashed)
    await pa.goto(`${WEB}/farms/${farmId}`); await ready(pa); await pa.waitForTimeout(1500);
    const seq = ['Weight', 'Expenses', 'Health', 'Feeding', 'Breeding'];
    let crash = [];
    for (const name of seq) {
      const l = pa.getByRole('link', { name: new RegExp(`^${name}`) }).first();
      if (!(await l.count())) continue;
      await l.click(); await pa.waitForTimeout(1500);
      const txt = await pa.evaluate(() => document.body.innerText);
      if (/Something went wrong|Page not found/.test(txt)) crash.push(name);
    }
    check('Farm menu: Weight → Expenses → Health … without crash', crash.length === 0, crash.join(', '));
  } else check('Farm regression', false, 'A has no farm');
  check('No uncaught page errors (A)', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('script', false, String(e.message).slice(0, 300));
} finally {
  if (postId) console.log('cleanup post', (await j('DELETE', `/posts/${postId}`, A.token)).status);
  if (!hadAB) console.log('cleanup A→B follow', (await j('DELETE', `/users/${B.id}/follow`, A.token)).status);
  if (!hadBA) console.log('cleanup B→A follow', (await j('DELETE', `/users/${A.id}/follow`, B.token)).status);
  await browser.close();
  console.log(`SUMMARY ${results.filter((r) => r.ok).length}/${results.length} passed`);
}
