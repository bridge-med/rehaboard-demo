// 前の版(2026-12-08 公開)で作ったデータを新しい版で開き、直し、前の版へ戻し、また新しい版で開く。
// 実績が1件も増減・変化しないこと(足した分と直した分だけが違うこと)を、件数と中身で確かめる
const assert = require('assert'), fs = require('fs'), path = require('path');
const { open, run, rows, minus, FX } = require('./helper.cjs');
const V1 = fs.readFileSync(path.join(FX, 'state-v1.json'), 'utf8').trim();
const copy = (o) => JSON.parse(JSON.stringify(o));
const base = JSON.parse(V1);
// 架空の大量データ: 12人 × 2022年1月〜2026年12月の平日
function large() {
  const o = copy(base); o.MONTHS = []; o.PTS = []; o.dailyData = {}; o.deptTargets = {}; o.ptTargets = {}; o.ptDetailTargets = {}; o.reviews = {};
  for (let i = 0; i < 12; i++) o.PTS.push({ id: 'pt_' + i, name: `担当${i + 1}`, active: i < 9 });
  for (let y = 2022; y <= 2026; y++) for (let m = 1; m <= 12; m++) {
    const key = `${y}-${String(m).padStart(2, '0')}`; o.MONTHS.push({ key, label: `${y}年${m}月`, year: y, month: m, bizDays: 20 });
    o.deptTargets[key] = { units: 2000, patients: 900, newPt: 20, plans: 20 }; o.ptTargets[key] = {}; o.ptDetailTargets[key] = {}; o.dailyData[key] = {};
    const n = new Date(Date.UTC(y, m, 0)).getUTCDate(), end = key === '2026-12' ? 18 : n;
    o.PTS.forEach((p, i) => { const l = o.dailyData[key][p.id] = []; for (let d = 1; d <= end; d++) { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (w % 6) l.push({ date: `${key}-${String(d).padStart(2, '0')}`, units: 8 + (d * 7 + i * 3 + m) % 13, patients: 3 + (d + i) % 6, newPatients: d % 9 === i ? 1 : 0, plans: d % 11 === i ? 1 : 0, cancel: (d + i) % 7 ? 0 : 1, notes: '' }); } });
  }
  o.patients = Array.from({ length: 300 }, (_, i) => ({ ...base.patients[0], id: `患者${i + 1}`, ptId: 'pt_' + (i % 12) }));
  return o;
}
const holes = copy(base); // 項目の欠けた記録・古い形の患者
Object.values(holes.dailyData).forEach((md) => Object.values(md).forEach((l) => l.forEach((e, i) => { if (i % 3 === 0) { delete e.notes; delete e.plans; } if (i % 4 === 0) delete e.cancel; })));
holes.patients.forEach((p) => { delete p.handover; delete p.freq; });
delete holes.reviews;
const byHand = copy(base); // 人の手で直したファイル: 数が文字、小数、長い備考、記号と絵文字
{ const l = byHand.dailyData['2026-12'].tanaka; l[0].units = '12'; l[1].units = 16.5; l[2].notes = '<b>太字</b>\n"=1+1"😀' + '長い備考。'.repeat(400); }
const few = copy(base); // 使い始め: 1件だけ
Object.values(few.dailyData).forEach((md) => Object.keys(md).forEach((id) => { md[id] = []; })); few.dailyData['2026-12'].tanaka = [{ date: '2026-12-01', units: 10, patients: 4, newPatients: 0, plans: 0, cancel: 0, notes: '' }];

// 前の版の控えがあるか。ないときは、2つ目を置く空きが本当になく、書き出しを頼む知らせが見えていること
// (保存できる量はブラウザで違い、WebKit では5年・12人分の2つ目が入らない)
async function oldCopy(x, raw) {
  const got = await x.raw('rb_state_before_update');
  if (got === raw) return true;
  assert.equal(got, null, '控えの中身が違う');
  const fits = await x.page.evaluate((t) => { try { localStorage.setItem('zz_test', t + 'x'.repeat(Math.ceil(t.length / 4) + 1000)); return true; } catch (e) { return false; } finally { localStorage.removeItem('zz_test'); } }, raw);
  assert(!fits, '空きがあるのに、前の版の控えがない');
  assert(await x.page.isVisible('#notices button:has-text("書き出す")'), '控えも、書き出しを頼む知らせもない');
  assert.match(await x.notices(), /新しい版で保存する前に、書き出しておいてください/);
  return false;
}
const trip = (state) => async () => {
  const o = copy(state), raw = JSON.stringify(o), id = o.PTS.find((p) => p.active).id, before = rows(o);
  const x = await open({ state: raw });
  assert.equal(await x.raw(), raw, '開いただけで保存データが変わった');
  const kept = await oldCopy(x, raw);
  // 画面の部門の合計 = 保存データの足し算(どの月も)
  const sums = await x.page.evaluate(() => MONTHS.map((m) => [m.key, monthCtx(m.key).sum.units]));
  for (const [k, v] of sums) { const want = Object.values(o.dailyData[k] || {}).flat().reduce((t, e) => t + (Number(e.units) || 0), 0); assert.equal(v, want, `${k} の合計`); }
  // 新しい版で1件足す
  await x.page.evaluate(() => { navigate('data-input'); pickSheetDate('2026-12-21'); });
  await x.page.fill(`#sheetBody tr[data-pt="${id}"] [data-k="units"]`, '19');
  await x.page.click('#saveSheetBtn');
  const a = await x.stored();
  assert.deepEqual([minus(before, rows(a)), minus(rows(a), before)], [[], [`${id}|2026-12-21|19|0|0|0|0|`]], '1件の入力で、ほかの記録が変わった');
  await x.page.evaluate(() => closeRange('2026-12-29', '2027-01-03'));
  for (const g of ['pt-list', 'dashboard']) await x.page.evaluate((v) => navigate(v), g);
  // 前の版へ戻す。読めて、同じ件数で、前の版で1件足せる
  await x.load('old');
  assert.deepEqual(rows(JSON.parse(await x.page.evaluate(() => JSON.stringify({ dailyData })))), rows(a), '前の版で開くと実績が違う');
  await x.page.evaluate((id) => { navigate('data-input'); const set = (k, v) => { document.getElementById(k).value = v; }; set('inputPt', id); set('inputDate', '2026-12-22'); set('inputUnits', '7'); set('inputPatients', '3'); set('inputNotes', ''); saveInput(); }, id);
  const b = await x.stored();
  assert.deepEqual([minus(rows(a), rows(b)), minus(rows(b), rows(a))], [[], [`${id}|2026-12-22|7|3|0|0|0|`]], '前の版の保存で、ほかの記録が変わった');
  // もう一度、新しい版へ
  await x.load('new');
  assert.deepEqual(rows(JSON.parse(await x.page.evaluate(() => JSON.stringify(currentState())))), rows(b), '新しい版へ戻ると実績が違う');
  await x.page.evaluate(() => confirmCalendar());
  const c = await x.stored();
  assert.deepEqual(rows(c), rows(b));
  assert.deepEqual([c.patients.length, c.PTS.map((p) => [p.id, p.name, p.active])], [o.patients.length, o.PTS.map((p) => [p.id, p.name, p.active])]);
  if (kept) assert.equal(await x.raw('rb_state_before_update'), raw, '最初の控えが変わった');
  assert.deepEqual(x.S.errors, []);
  console.log(`  ${before.length}件 → 新で+1 → 旧で+1 → 新 ${rows(c).length}件${kept ? '' : '(空きがなく、控えの代わりに書き出しを頼んだ)'}`);
  await x.close();
};
const doImport = async (x, file, ver) => {
  await x.page.evaluate(() => navigate('settings'));
  if (ver === 'old') { await x.page.setInputFiles('input[type=file]', file); await x.page.waitForFunction(() => /インポート/.test(document.getElementById('toast').textContent)); return; }
  await x.page.setInputFiles('#importFile', file); await x.page.waitForSelector('#importDialog[open]'); await x.page.click('#importOk');
  assert.match(await x.toast(), /^復元しました/);
};
const exported = async (x) => { const [d] = await Promise.all([x.page.waitForEvent('download'), x.page.evaluate(() => exportData())]); return d.path(); };

run({
  '往復 ふつうのデータ(無効の担当者あり)': trip(base),
  '往復 使い始め(1件)': trip(few),
  '往復 項目の欠けた記録': trip(holes),
  '往復 手で直した値・長文・記号': trip(byHand),
  '往復 大量(5年・12人)': trip(large()),
  '大量のデータで2つ目を置けないブラウザでは、書き出しを頼み、書き出した中身は前の版と同じ': async () => {
    const o = large(), raw = JSON.stringify(o); // 全体で、今のデータの1.2倍まで
    const x = await open({ state: raw, init: `const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { let t = 0; for (let i = 0; i < this.length; i++) { const q = this.key(i); if (q !== k) t += this.getItem(q).length; } if (t + String(v).length > ${Math.round(raw.length * 1.2)}) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };` });
    assert.equal(await oldCopy(x, raw), false);
    const [d] = await Promise.all([x.page.waitForEvent('download'), x.page.click('#notices button:has-text("書き出す")')]);
    assert.deepEqual(rows(JSON.parse(fs.readFileSync(await d.path(), 'utf8'))), rows(o));
    assert.equal(await x.raw(), raw);
    await x.close();
  },
  '書き出しと読み込み 旧→新→旧': async () => {
    const want = rows(base);
    let x = await open({ state: V1, ver: 'old' }); const f1 = await exported(x);
    assert.deepEqual(rows(JSON.parse(fs.readFileSync(f1, 'utf8'))), want);
    const y = await open({ state: JSON.stringify(few) }); await doImport(y, f1); assert.deepEqual(rows(await y.stored()), want, '旧→新');
    const f2 = await exported(y); assert.deepEqual(rows(JSON.parse(fs.readFileSync(f2, 'utf8'))), want);
    const z = await open({ state: JSON.stringify(few), ver: 'old' }); await doImport(z, f2, 'old'); assert.deepEqual(rows(await z.stored()), want, '新→旧');
    await x.close(); await y.close(); await z.close();
  },
  '書き出し → 全データリセット → 復元': async () => {
    const x = await open({ state: V1 }), f = await exported(x);
    await x.page.evaluate(() => resetAllData());
    assert.deepEqual(await x.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('rb_') && k !== 'rb_license')), []);
    await x.load('new'); await x.page.waitForSelector('#wizardOverlay.show'); await x.page.evaluate(() => wizardSkip());
    assert.equal(rows(await x.stored()).length, 0);
    await doImport(x, f); assert.deepEqual(rows(await x.stored()), rows(base));
    await x.close();
  },
  '前の版のデータの控えを、書き出して読み込み直せる': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { dailyData['2026-12'].tanaka = []; saveState(); navigate('settings'); });
    const [d] = await Promise.all([x.page.waitForEvent('download'), x.page.click('#copyList button:has-text("書き出す")')]);
    await doImport(x, await d.path()); assert.deepEqual(rows(await x.stored()), rows(base));
    await x.page.click('#copyList li:first-child button:has-text("消す")');
    assert.equal(await x.raw('rb_state_before_update'), null);
    await x.close();
  },
  '備考・名前・患者に書いたスクリプトは動かない': async () => {
    const o = copy(base), bad = '<img src=x onerror=alert(1)>'; o.PTS[0].name += bad; o.patients[0].id += bad; o.patients[0].handover = { main: bad }; o.dailyData['2026-12'].tanaka[0].notes = bad; o.reviews = { '2026-12': { good: bad, directorReport: `<div class="director-report">${bad}<svg onload=alert(1)></svg></div>` } };
    const x = await open({ state: JSON.stringify(o) });
    for (const g of ['pt-list', 'patients', 'data-input', 'briefing', 'monthly-review', 'targets', 'settings', 'dashboard']) await x.page.evaluate((v) => navigate(v), g);
    await x.page.evaluate(() => new Promise((ok) => setTimeout(ok, 200)));
    assert.deepEqual([x.S.dialogs, x.S.errors], [[], []]);
    await x.close();
  },
  '控えで容量を使い切りそうなときは、書き出しを頼む': async () => {
    const x = await open({ state: V1, init: "const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'rb_probe' && v.length > 1) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };" });
    assert.match(await x.notices(), /書き出しておいてください/); assert.equal(await x.raw('rb_state_before_update'), null);
    await x.close();
  },
  '前の版で保存しても、新しい版で決めた診療の曜日と休診日が残る': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { confirmTotals(); calendar = { ...calendar, dows: [1, 2, 3, 5, 6], confirmed: true }; closeRange('2026-12-29', '2027-01-03'); });
    const want = (await x.stored()).calendar, total = () => x.page.evaluate(() => monthCtx('2026-12').st.total), before = await total();
    const inOld = () => x.page.evaluate((id) => { navigate('data-input'); const set = (k, v) => { document.getElementById(k).value = v; }; set('inputPt', id); set('inputDate', '2026-12-22'); set('inputUnits', '7'); set('inputPatients', '3'); set('inputNotes', ''); saveInput(); }, base.PTS.find((p) => p.active).id);
    await x.load('old'); await inOld();
    assert.equal((await x.stored()).calendar, undefined, '前の版が営業日の設定を残すようになった(この検査を見直す)');
    await x.load('new');
    assert.deepEqual(await x.page.evaluate(() => JSON.parse(JSON.stringify(calendar))), want, '営業日の設定が消えた');
    assert.equal(await total(), before);
    assert.doesNotMatch(await x.notices(), /営業日の数え方を確かめてください|これまでの実績を合計に入れました/);
    await x.page.evaluate(() => { navigate('data-input'); saveState(); }); assert.deepEqual((await x.stored()).calendar, want);
    // 前の版で別の施設のファイルを読み込んだときは、写しを使わず、推し量って確かめてもらう
    await x.load('old'); await x.page.evaluate(() => { document.getElementById('facilityName').value = '架空の別の施設'; saveState(); });
    await x.load('new'); assert.equal(await x.page.evaluate(() => calendar.confirmed), false);
    // 全データリセットで、写しも消える
    await x.page.evaluate(() => resetAllData());
    assert.deepEqual(await x.page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('rb_') && k !== 'rb_license')), []);
    assert.deepEqual(x.S.errors, []);
    await x.close();
  },
});
