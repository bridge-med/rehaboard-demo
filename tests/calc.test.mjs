// index.html の <script id="rb-calc"> だけを抜き出して検査する。 node --test tests/calc.test.mjs
// fixtures/ は、改修前の版(2026-12-08 配信)に架空の数字を入れて、その版自身に保存・書き出しをさせたもの
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const src = read('../index.html').match(/<script id="rb-calc">([\s\S]*?)<\/script>/)[1];
const C = new Function(src + ';return RBCalc;')();
const rec = (date, units, patients = 0, cancel = 0, more = {}) => ({ date, units, patients, newPatients: 0, plans: 0, cancel, notes: '', ...more });
const cal = C.defaultCalendar();
const fill = (dates, units) => ({ a: dates.map((d) => rec(d, units, 5, 1)) });

test('祝日: 内閣府の一覧(2026・2027年)と一致する', () => {
  const y26 = '01-01 01-12 02-11 02-23 03-20 04-29 05-03 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23';
  const y27 = '01-01 01-11 02-11 02-23 03-21 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23';
  assert.equal(Object.keys(C.holidays(2026)).sort().map((d) => d.slice(5)).join(' '), y26);
  assert.equal(Object.keys(C.holidays(2027)).sort().map((d) => d.slice(5)).join(' '), y27);
});

test('営業日: 曜日・祝日・日ごとの変更・休みの日の実績', () => {
  assert.equal(C.bizDates('2026-04', cal, {}).length, 21); // 平日22日 − 昭和の日
  assert.equal(C.bizDates('2026-04', { ...cal, holidaysClosed: false }, {}).length, 22);
  assert.equal(C.bizDates('2026-04', { ...cal, closed: ['2026-04-01'], open: ['2026-04-04'] }, {}).length, 21);
  assert.ok(C.bizDates('2026-04', cal, { a: [rec('2026-04-05', 3, 1)] }).includes('2026-04-05'));
  assert.ok(!C.bizDates('2026-04', cal, { a: [rec('2026-04-05', 0, 0)] }).includes('2026-04-05'));
});

test('営業日の経過は、先頭の担当者ではなく部門の誰かの入力で数える', () => {
  const md = { a: [rec('2026-04-01', 10)], b: [rec('2026-04-01', 10), rec('2026-04-02', 10)] };
  const st = C.monthStatus('2026-04', md, cal, '2026-04-02', false);
  assert.deepEqual([st.n, st.asOf, st.remaining, st.gaps.length], [2, '2026-04-02', 19, 0]);
});

test('前月の同じ営業日まで: 第N営業日でそろえ、月全体とは比べない', () => {
  const apr = C.bizDates('2026-04', cal, {}).slice(0, 10), mar = C.bizDates('2026-03', cal, {});
  const cur = C.monthStatus('2026-04', fill(apr, 70), cal, '2026-04-14', false);
  const prevMd = fill(mar, 65), prev = C.monthStatus('2026-03', prevMd, cal, '2026-04-14', true);
  const s = C.samePoint(cur, prev, prevMd);
  assert.deepEqual([s.ok, s.n, s.until, s.values.units], [true, 10, '2026-03-13', 650]);
});

test('前月の同じ営業日まで: 抜け・記録なし・営業日不足は算出不可と理由', () => {
  const apr = C.bizDates('2026-04', cal, {}), mar = C.bizDates('2026-03', cal, {});
  const st = (ym, md, closed) => C.monthStatus(ym, md, cal, '2026-04-30', closed);
  const full = fill(mar, 60), hole = fill(mar.filter((d) => d !== '2026-03-04'), 60);
  const c10 = st('2026-04', fill(apr.slice(0, 10), 70), false);
  assert.match(C.samePoint(c10, st('2026-03', hole, true), hole).reason, /前月に未入力の営業日があります\(3\/4\)/);
  assert.match(C.samePoint(c10, st('2026-03', {}, true), {}).reason, /前月の記録がありません/);
  assert.match(C.samePoint(st('2026-04', fill(['2026-04-01', '2026-04-03'], 70), false), st('2026-03', full, true), full).reason, /この月に未入力の営業日/);
  assert.match(C.samePoint(st('2026-04', {}, false), st('2026-03', full, true), full).reason, /この月の入力がありません/);
  const short = { ...cal, closed: mar.slice(5) }, sMd = fill(mar.slice(0, 5), 60);
  assert.match(C.samePoint(c10, C.monthStatus('2026-03', sMd, short, '2026-04-30', true), sMd).reason, /前月は全5営業日/);
});

test('着地見込みと必要な単位', () => {
  const st = C.monthStatus('2026-04', fill(C.bizDates('2026-04', cal, {}).slice(0, 10), 68.3), cal, '2026-04-14', false);
  const f = C.forecast(st, 683);
  assert.equal(f.value, 1434); // 683 + 68.3 × 11
  assert.deepEqual(C.required(1500, 683, 11), { ok: true, rest: 817, perDay: 75 });
  assert.equal(C.required(0, 683, 11).ok, false);
  assert.equal(C.required(700, 683, 0).ok, false);
  assert.equal(C.required(600, 683, 3).rest, 0);
  assert.equal(C.forecast({ ...st, asOf: null }, 0).ok, false);
  assert.equal(C.forecast({ ...st, closed: true }, 683).ok, false);
});

test('担当者: 入れていない項目から数字を作らない', () => {
  const t = C.therapist([rec('2026-04-01', 16, 5), rec('2026-04-02', 14, 0), rec('2026-04-03', 0, 0, 0, { off: true })]);
  assert.deepEqual([t.days, t.perDay, t.perVisit, t.utilization], [2, 15, 6, null]);
  assert.equal(C.therapist([]).perDay, null);
  assert.equal(C.therapist([rec('2026-04-01', 15, 5)], 20).utilization, 75);
  assert.match(C.deptUtilization([{ name: '甲', days: 1, units: 5, capacity: 10 }, { name: '乙', days: 1, units: 5, capacity: null }]).reason, /乙/);
  assert.equal(C.cancelRate(0, 0), null);
});

test('曜日ごと: 率は件数の合計から出す', () => {
  const [mon] = C.byWeekday([{ md: { a: [rec('2026-04-06', 10, 4, 1), rec('2026-04-13', 12, 5, 0)] }, caps: { a: 20 } }]);
  assert.deepEqual([mon.label, mon.days, mon.cancelRate, Math.round(mon.utilization), mon.booked], ['月', 2, 10, 55, 10]);
});

test('週は月曜はじまり', () => assert.deepEqual(C.weeks(['2026-04-01', '2026-04-03', '2026-04-06']).map((w) => w.length), [2, 1]));

test('入力の数: 全角を受け、読めないものは捨てない', () => {
  assert.equal(C.parseCount('１６'), 16);
  assert.equal(C.parseCount(''), null);
  for (const s of ['-1', '1.5', 'abc', '12345']) assert.ok(Number.isNaN(C.parseCount(s)), s);
});

test('旧版の保存データと書き出し(rb-v3.0)を、件数も中身も変えずに読む', () => {
  for (const f of ['state-v1.json', 'export-v3.0.json']) {
    const text = read(`./fixtures/${f}`), old = JSON.parse(text), r = C.readBackup(text);
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(r.state, old);
    assert.equal(r.state.calendar, undefined);
    // 11月は土曜の実績が2日ある。土曜も診療日とみなす
    assert.deepEqual(C.inferCalendar(old.dailyData).dows, [1, 2, 3, 4, 5, 6]);
    assert.equal(C.sumMonth(old.dailyData['2026-12']).units, old.dailyData['2026-12'].tanaka.length * 17 + old.dailyData['2026-12'].sato.length * 15);
  }
});

test('壊れた JSON・別アプリの JSON・途中が壊れたデータは、理由をつけて断る', () => {
  const ok = JSON.parse(read('./fixtures/export-v3.0.json')), broke = (fn) => { const s = structuredClone(ok); fn(s); return C.readBackup(JSON.stringify(s)); };
  assert.match(C.readBackup('{"PTS": [').reason, /JSON として読めません/);
  for (const t of ['[]', 'null', '1', '{}', '{"items":[],"version":2}']) assert.match(C.readBackup(t).reason, /RehaBoard で書き出したファイルではありません/);
  assert.match(broke((s) => { s.dailyData['2026-12'].tanaka[0].date = '2026-13-01'; }).reason, /1 件/);
  assert.match(broke((s) => { s.dailyData['2026-12'].tanaka[0].units = 'たくさん'; }).reason, /1 件/);
  assert.match(broke((s) => { s.dailyData['2026-12'].tanaka = {}; }).reason, /2026-12/);
  assert.match(broke((s) => { s.PTS = [1]; }).reason, /名簿/);
  assert.match(broke((s) => { s.MONTHS = []; }).reason, /月の一覧/);
  assert.equal(broke((s) => { delete s.patients; delete s.reviews; }).ok, true); // 担当患者・レビューができる前の書き出し
});
