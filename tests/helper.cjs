// ブラウザでの検査の共通部分。版の判定だけを差し替えて商品版として開く(購入者の専用リンクは使わない)。
// BROWSER=chromium|firefox|webkit。RB_HTML に別の index.html を渡すと、その版で検査する
const fs = require('fs'), path = require('path'), http = require('http'), zlib = require('zlib');
const pw = require('playwright');
const FX = path.join(__dirname, 'fixtures');
const asProduct = (html, product) => {
  const line = "const IS_PRODUCT = (MODE === 'product');";
  if (!html.includes(line)) throw new Error('版の判定の行が見つからない');
  return html.replace(line, `const IS_PRODUCT = ${product};`);
};
const read = {
  new: () => fs.readFileSync(process.env.RB_HTML || path.join(__dirname, '..', 'index.html'), 'utf8'),
  old: () => zlib.gunzipSync(fs.readFileSync(path.join(FX, 'index-2026-12-08.html.gz'))).toString('utf8'), // 2026-12-08 に公開した前の版
};
let browser, server, base, ver = 'new', demo = false;
async function start() {
  browser = await pw[process.env.BROWSER || 'chromium'].launch();
  server = http.createServer((q, r) => {
    r.setHeader('content-type', 'text/html; charset=utf-8'); r.setHeader('cache-control', 'no-store');
    r.end(q.url === '/' ? asProduct(read[ver](), !demo) : '<!doctype html><title>blank</title>');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}/`;
}
async function stop() { await browser.close(); await new Promise((ok) => server.close(ok)); }
// o.state: 開く前に置く保存データ(文字列)。o.init: ページのスクリプトより先に動かす文
async function open(o = {}) {
  ver = o.ver || 'new'; demo = !!o.demo;
  const ctx = await browser.newContext({ timezoneId: o.tz || 'Asia/Tokyo', locale: 'ja-JP', viewport: o.vp || { width: 1280, height: 900 }, hasTouch: !!o.touch, acceptDownloads: true });
  await ctx.route((u) => !u.href.startsWith(base) && u.protocol.startsWith('http'), (r) => r.abort());
  const S = { errors: [], dialogs: [], answer: true, prompt: '', now: o.now || '2026-12-22T09:30:00+09:00' };
  const newPage = async () => {
    const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(S.now));
    p.on('pageerror', (e) => S.errors.push(e.message));
    p.on('dialog', (d) => { S.dialogs.push(d.message()); (d.type() === 'prompt' ? d.accept(S.prompt) : S.answer || d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}); });
    return p;
  };
  const page = await newPage();
  const ready = () => page.waitForFunction(() => document.body.classList.contains('mode-product') || document.body.classList.contains('mode-demo') || (typeof cm === 'function' && !!document.querySelector('.month-selector option')));
  await page.goto(base + 'blank');
  if (o.state != null) await page.evaluate((s) => { localStorage.setItem('rb_state_v1', s); localStorage.setItem('rb_wizard_done', 'true'); }, o.state);
  if (o.init) await ctx.addInitScript({ content: `if (location.pathname === '/') { ${o.init} }` });
  await page.goto(base); await ready();
  // 同じ保存場所のまま、別の版で開き直す
  const load = async (v) => { ver = v; await page.goto(base + 'blank'); await page.goto(base); await ready(); };
  const raw = (k = 'rb_state_v1') => page.evaluate((x) => localStorage.getItem(x), k);
  const stored = async () => JSON.parse(await raw());
  // min 文字以上の値の保存だけを失敗させる。0 なら全部、大きくすると「途中から容量が足りない」状態
  const failWrites = (min = 0) => page.evaluate((m) => {
    if (!window.__set) window.__set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (String(v).length >= m) throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); };
  }, min);
  const healWrites = () => page.evaluate(() => { Storage.prototype.setItem = window.__set; });
  const toast = () => page.textContent('#toast');
  const notices = () => page.innerText('#notices');
  return { ctx, page, S, newPage, base, load, raw, stored, failWrites, healWrites, toast, notices, close: () => ctx.close() };
}
// 実績を1件ずつの並びにする(前後の比較用。休みの印と空の備考は区別しない)
const rows = (state) => Object.values(state.dailyData || {}).flatMap((md) => Object.entries(md).flatMap(([id, l]) => l.map((e) => [id, e.date, e.units || 0, e.patients || 0, e.newPatients || 0, e.plans || 0, e.cancel || 0, e.notes || ''].join('|')))).sort();
const minus = (a, b) => { const c = [...b]; return a.filter((x) => { const i = c.indexOf(x); if (i < 0) return true; c.splice(i, 1); return false; }); };
// 1件ずつ走らせ、落ちたものを最後にまとめて終了コード1にする
async function run(cases) {
  const only = process.argv[2]; let ng = 0;
  await start();
  for (const [name, fn] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue;
    try { await fn(); console.log('合格 ' + name); } catch (e) { ng++; console.log(`不合格 ${name}\n  ${String(e.message).split('\n').slice(0, 6).join('\n  ')}`); }
  }
  await stop();
  process.exit(ng ? 1 : 0);
}
module.exports = { open, start, stop, run, rows, minus, FX };
