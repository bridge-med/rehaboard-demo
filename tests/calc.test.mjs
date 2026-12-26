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
    // 11月は土曜の実績が2日だけある。臨時とみて、土曜を診療日にはしない(実績のある日は営業日に数える)
    assert.deepEqual(C.inferCalendar(old.dailyData).dows, [1, 2, 3, 4, 5]);
    assert.ok(C.bizDates('2026-11', C.inferCalendar(old.dailyData), old.dailyData['2026-11']).includes('2026-11-07'));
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

const APR = C.bizDates('2026-04', cal, {});

test('先の日の「休み」は、見込み・前月比較・抜けに影響しない', () => {
  const md = fill(APR.slice(0, 10), 70), prevMd = fill(C.bizDates('2026-03', cal, {}), 65);
  const prev = C.monthStatus('2026-03', prevMd, cal, '2026-04-14', true);
  const st0 = C.monthStatus('2026-04', md, cal, '2026-04-14', false);
  const off = { a: md.a, b: [...md.a.map((e) => ({ ...e })), rec('2026-04-24', 0, 0, 0, { off: true })] };
  const st = C.monthStatus('2026-04', off, cal, '2026-04-14', false, ['a', 'b']);
  for (const k of ['asOf', 'n', 'enteredDays', 'workedDays', 'remaining', 'total']) assert.equal(st[k], st0[k], k);
  assert.deepEqual([st.gaps, st.missing, st.partial, st.future], [[], [], null, []]);
  assert.equal(C.samePoint(st, prev, prevMd).values.units, 650);
  // 先の日付に数字を入れたときも、来るまでは数えず、日付を返す
  const ahead = { a: [...md.a, rec('2026-04-24', 12, 4)] }, s2 = C.monthStatus('2026-04', ahead, cal, '2026-04-14', false);
  assert.deepEqual([s2.asOf, s2.n, s2.future, C.sumMonth(ahead, s2.upto).units], ['2026-04-14', 10, ['2026-04-24'], 700]);
});

test('全員「休み」の日は営業日に数えず、平均を下げない。0単位の日も平均の分母に入れない', () => {
  const md = { a: fill(APR.slice(0, 9), 70).a, b: fill(APR.slice(0, 9), 30).a };
  for (const id of ['a', 'b']) md[id] = [...md[id], rec('2026-04-14', 0, 0, 0, { off: true })];
  const st = C.monthStatus('2026-04', md, cal, '2026-04-14', false, ['a', 'b']);
  assert.deepEqual([st.allOff, st.asOf, st.n, st.total, st.gaps, st.missing], [['2026-04-14'], '2026-04-13', 9, 20, [], []]);
  assert.equal(C.forecast(st, 900).avg, 100);
  assert.equal(C.forecast(st, 900).value, 2000);
  const zero = { a: [...fill(APR.slice(0, 9), 70).a, rec('2026-04-14', 0, 0, 2)] }, z = C.monthStatus('2026-04', zero, cal, '2026-04-14', false, ['a']);
  assert.deepEqual([z.n, z.enteredDays, z.workedDays, C.forecast(z, 630).avg], [10, 10, 9, 70]);
  // 過ぎた日に1人だけ休みの印があり、ほかの人が未入力なら、抜けのまま
  const one = { a: [...fill(APR.slice(0, 5), 70).a, rec(APR[5], 0, 0, 0, { off: true })], b: fill(APR.slice(0, 5), 30).a };
  assert.deepEqual(C.monthStatus('2026-04', one, cal, APR[6], false, ['a', 'b']).missing, [APR[5]]);
  assert.equal(C.forecast({ ...st, workedDays: 0 }, 0).ok, false);
});

test('今日の入力は、全員分そろうまで前日までで数える', () => {
  const md = { a: fill(APR.slice(0, 10), 70).a, b: fill(APR.slice(0, 9), 30).a }, st = C.monthStatus('2026-04', md, cal, '2026-04-14', false, ['a', 'b']);
  assert.deepEqual([st.partial, st.asOf, st.n, C.sumMonth(md, st.upto).units], [{ date: '2026-04-14', done: 1, need: 2 }, '2026-04-13', 9, 900]);
  md.b.push(rec('2026-04-14', 0, 0, 0, { off: true }));
  const all = C.monthStatus('2026-04', md, cal, '2026-04-14', false, ['a', 'b']);
  assert.deepEqual([all.partial, all.asOf, C.sumMonth(md, all.upto).units], [null, '2026-04-14', 970]);
  assert.equal(C.monthStatus('2026-04', { a: [rec('2026-04-01', 5)] }, cal, '2026-04-01', false, ['a', 'b']).asOf, null);
});

test('診療の曜日: 記録のある週の半分以上に実績がある曜日。平日も同じ', () => {
  const days = [...C.bizDates('2026-10', cal, {}), ...C.bizDates('2026-11', cal, {})], by = (ds) => ({ x: { a: ds.map((d) => rec(d, 10, 3)) } });
  assert.deepEqual(C.inferCalendar(by(days)).dows, [1, 2, 3, 4, 5]);
  assert.deepEqual(C.inferCalendar(by([...days, '2026-11-07', '2026-11-14'])).dows, [1, 2, 3, 4, 5]);
  assert.deepEqual(C.inferCalendar(by(days.filter((d) => C.dowOf(d) !== 4))).dows, [1, 2, 3, 5]);
  const sats = ['03', '10', '17', '24', '31'].map((d) => `2026-10-${d}`).concat(['07', '14', '21', '28'].map((d) => `2026-11-${d}`));
  assert.deepEqual(C.inferCalendar(by([...days, ...sats])).dows, [1, 2, 3, 4, 5, 6]);
  const sat = C.weekdayEvidence(by([...days, '2026-11-07', '2026-11-14']))[6];
  assert.deepEqual([sat.label, sat.worked, sat.weeks], ['土', 2, 9]);
  assert.deepEqual(C.inferCalendar(by(['2026-12-01'])).dows, [1, 2, 3, 4, 5]); // 日が浅ければ推し量らない
  assert.deepEqual(C.inferCalendar({}).dows, [1, 2, 3, 4, 5]);
});

test('見本の数字: 値が全部同じ日だけを、5日以上そろったときに外す', () => {
  const list = APR.slice(0, 8).map((d, i) => rec(d, 10 + i, 4)), keys = new Set(list.map((e) => C.sampleKey('a', e)));
  const edited = list.map((e, i) => (i ? e : { ...e, units: 99 }));
  assert.equal(C.sampleEntries('a', edited, keys).length, 7);
  assert.deepEqual(C.dropSamples({ a: edited, b: list }, keys, ['a']), { a: [edited[0]], b: list });
  assert.equal(C.sampleEntries('a', [list[0], rec(APR[1], 50, 9)], keys).length, 0); // 偶然1日だけ同じ
  assert.equal(C.sampleEntries('b', list, keys).length, 0);
});

test('無効にした担当者の実績で、合計が変わる月だけを返す', () => {
  const old = JSON.parse(read('./fixtures/state-v1.json')), act = old.PTS.filter((p) => p.active).map((p) => p.id);
  const months = Object.keys(old.dailyData).map((ym) => ({ ym, md: old.dailyData[ym] })), rows = C.totalsChanged(months, act);
  const suzuki = C.sumEntries(old.dailyData['2026-11'].suzuki).units;
  assert.ok(suzuki > 0);
  assert.deepEqual(rows.map((r) => [r.ym, r.after.units - r.before.units]), [['2026-11', suzuki]]);
  assert.deepEqual(C.totalsChanged(months, old.PTS.map((p) => p.id)), []);
});

test('読み込む値の型をそろえる。月の表示名は作り直し、数の欄の文字は通さない', () => {
  const s = JSON.parse(read('./fixtures/export-v3.0.json')), x = '<img src=x onerror=alert(1)>', ym = '2026-12';
  s.MONTHS.at(-1).label = x; s.deptTargets[ym].cancelRate = x; s.deptTargets[ym].units = x; s.ptDetailTargets[ym].tanaka.capacity = x;
  s.PTS[0].active = x; s.patients[0].freq = { a: 1 }; s.reviews[ym] = null; s.reviews['2026-11'] = { good: 1, blocks: 'x', action: [x] };
  const r = C.readBackup(JSON.stringify(s));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.state.MONTHS.at(-1).label, '2026年12月');
  assert.deepEqual([r.state.deptTargets[ym].cancelRate, r.state.deptTargets[ym].units, r.state.ptDetailTargets[ym].tanaka.capacity, r.state.PTS[0].active, ym in r.state.reviews], [undefined, 0, undefined, true, false]);
  assert.deepEqual(r.state.reviews['2026-11'], { good: '1', blocks: [], action: {} });
  assert.ok(!JSON.stringify([r.state.MONTHS, r.state.deptTargets, r.state.ptTargets, r.state.ptDetailTargets]).includes('<'));
});

test('負の数は場所を示して断り、選べば0に直す。担当者0人は断る', () => {
  const s = JSON.parse(read('./fixtures/export-v3.0.json')), e = s.dailyData['2026-12'].tanaka[0];
  e.cancel = -1;
  const t = JSON.stringify(s), no = C.readBackup(t), yes = C.readBackup(t, true);
  assert.equal(no.ok, false);
  assert.deepEqual(no.negatives, [{ date: e.date, name: s.PTS[0].name, field: 'cancel', value: -1 }]);
  assert.equal(yes.ok, true);
  assert.equal(yes.state.dailyData['2026-12'].tanaka[0].cancel, 0);
  assert.match(C.readBackup(JSON.stringify({ PTS: [], MONTHS: [{ key: '2026-12' }], dailyData: {} })).reason, /担当者が1人も/);
});

test('途中で終わった日は、翌日も計算に入れたまま、欠けている人数を返す', () => {
  const md = { a: fill(APR.slice(0, 10), 70).a, b: fill(APR.slice(0, 9), 30).a }, at = (today, more = {}) => C.monthStatus('2026-04', { ...md, ...more }, cal, today, false, ['a', 'b']);
  const st = at('2026-04-15');
  assert.deepEqual([st.short, st.partial, st.asOf, st.n, st.workedDays], [{ date: '2026-04-14', done: 1, need: 2 }, null, '2026-04-14', 10, 10]);
  assert.equal(at('2026-04-14').short, null); // その日のうちは partial で知らせる
  assert.equal(at('2026-04-15', { b: [...md.b, rec('2026-04-14', 0, 0, 0, { off: true })] }).short, null);
  // 休みの曜日の臨時の診療は、全員分を求めない
  assert.equal(at('2026-04-20', { a: [...md.a, rec('2026-04-18', 5, 2)] }).short, null);
  // 終わった月は、後から入った人を数えない
  assert.equal(C.monthStatus('2026-04', { a: fill(APR, 70).a }, cal, '2026-05-01', true, ['a', 'new']).short, null);
  assert.deepEqual(C.monthStatus('2026-04', { a: fill(APR, 70).a, b: md.b }, cal, '2026-05-01', true, ['a', 'b']).short, { date: '2026-04-30', done: 1, need: 2 });
  // 過ぎた日を選んで見るときは、その日を前日までに戻さない
  const past = C.monthStatus('2026-04', md, cal, '2026-04-14', false, ['a', 'b'], true);
  assert.deepEqual([past.partial, past.asOf], [null, '2026-04-14']);
});

test('月の途中で退職した人がいても、全員休みの日は翌日も休みのまま', () => {
  const off = (d) => rec(d, 0, 0, 0, { off: true }), d = APR[9];
  const md = { a: [...fill(APR.slice(0, 9), 70).a, off(d)], gone: fill(APR.slice(0, 4), 30).a };
  for (const today of [d, APR[10]]) {
    const st = C.monthStatus('2026-04', md, cal, today, false, ['a']);
    assert.deepEqual([st.allOff, st.missing, st.gaps], [[d], [], []], today);
  }
  assert.deepEqual(C.monthStatus('2026-04', md, cal, '2026-05-01', true, ['a']).allOff, [d]);
  // 有効な人の記録がなければ、未入力のまま
  assert.deepEqual(C.monthStatus('2026-04', md, cal, APR[10], false, ['a', 'gone']).missing, [d]);
});

test('150日目: 起算日を1日目と数え、今日を含めて残りを返す。前の版の残日数と同じ数', () => {
  const at = (start, today) => C.dayLimit(start, today, 150);
  assert.deepEqual(at('2026-04-01', '2026-04-01'), { last: '2026-08-28', left: 150 });
  assert.deepEqual([at('2026-04-01', '2026-08-28').left, at('2026-04-01', '2026-08-29').left], [1, 0]);
  assert.equal(at('2027-10-15', '2027-12-31').last, '2028-03-12'); // 年末と2028年2月29日をまたぐ
  assert.equal(at('2028-02-29', '2028-03-01').left, 149);
  for (const bad of ['', null, undefined, '2026-02-30', 'x']) assert.equal(at(bad, '2026-04-01'), null);
  for (const [s, t] of [['2026-07-26', '2026-12-22'], ['2026-07-25', '2026-12-22'], ['2025-11-03', '2026-01-01']]) {
    const old = Math.round((Date.parse(s) + 150 * 864e5 - Date.parse(t)) / 864e5); // 前の版の式
    assert.equal(at(s, t).left, old);
  }
});

test('単位数の差は、人日の分と1人日あたりの分に分けて、足すと元の差になる', () => {
  const prev = { a: fill(APR.slice(0, 4), 10).a, b: fill(APR.slice(0, 4), 20).a }, cur = { a: fill(APR.slice(0, 4), 11).a, b: fill(APR.slice(0, 2), 20).a };
  const r = C.splitDiff(cur, prev);
  assert.deepEqual([r.diff, r.people, r.pace, r.days], [-36, -30, -6, [8, 6]]);
  assert.equal(C.splitDiff({}, prev), null);
  assert.equal(C.splitDiff(cur, prev, APR[1]).days[0], 4);
  assert.deepEqual([C.dayCapacity([18, 16]), C.dayCapacity([18, undefined]), C.dayCapacity([])], [34, null, null]);
});

test('保存データの型が違う項目は、受け取らない', () => {
  const s = C.cleanState({ PTS: 'x', MONTHS: 5, dailyData: 'x', deptTargets: [], ptTargets: null, ptDetailTargets: 1, newThing: 1 });
  assert.deepEqual(s, { newThing: 1 });
});
