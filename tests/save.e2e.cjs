// 保存の失敗、読めない保存データ、別のタブ、消去。成功していないのに成功と言わないことと、元のデータを失わないことを見る
const assert = require('assert'), fs = require('fs'), path = require('path');
const { open, run, rows, FX } = require('./helper.cjs');
const V1 = fs.readFileSync(path.join(FX, 'state-v1.json'), 'utf8').trim();
const WIN = /保存しました|登録しました|更新しました|削除しました|追加しました|無効化しました|有効化しました|復元しました|戻しました|残しました|閉じました|作りました|消しました|しました\(営業日|リセットしました/;
const without = (k, v) => { const o = JSON.parse(V1); if (v === undefined) delete o[k]; else o[k] = v; return JSON.stringify(o); };
async function sheet(x, units) {
  await x.page.evaluate(() => { navigate('data-input'); pickSheetDate('2026-12-21'); });
  await x.page.fill('[data-r="0"][data-c="0"]', String(units));
  await x.page.click('#saveSheetBtn');
}
async function pickFile(x, file) {
  await x.page.evaluate(() => navigate('settings'));
  await x.page.setInputFiles('#importFile', file);
  await x.page.waitForSelector('#importDialog[open]');
}
const ACTS = {
  日々の入力: (x) => sheet(x, 17),
  休診日: (x) => x.page.evaluate(() => { sheetDirty = false; pickSheetDate('2026-12-28'); toggleClosedDay(); }),
  休診の期間: (x) => x.page.evaluate(() => closeRange('2026-12-29', '2027-01-03')),
  営業日の確認: (x) => x.page.evaluate(() => confirmCalendar()),
  患者の登録: (x) => x.page.evaluate(() => { navigate('patients'); addPatientDialog(); savePatientFromModal(); }),
  患者の削除: (x) => x.page.evaluate(() => deletePatient(patients[0].id)),
  目標: (x) => x.page.evaluate(() => { navigate('targets'); document.getElementById('dept-units').value = '1234'; saveTargets(); }),
  担当者の追加: (x) => { x.S.prompt = '新しい人'; return x.page.evaluate(() => addPtDialog()); },
  担当者の無効化: (x) => x.page.evaluate(() => togglePt(0)),
  見本を残す: (x) => x.page.evaluate(() => keepSampleNumbers()),
  振り返り: (x) => x.page.evaluate(() => { navigate('monthly-review'); document.getElementById('reviewGood').value = 'よい'; reviewChanged(); flushReview(); }),
  院長報告: (x) => x.page.evaluate(() => generateDirectorReport()),
  案内を閉じる: (x) => x.page.evaluate(() => closeFirstSteps()),
};
const failing = async (min) => {
  const x = await open({ state: V1 });
  await x.failWrites(min);
  for (const [name, act] of Object.entries(ACTS)) {
    await x.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await act(x);
    if (min && name === '案内を閉じる') continue; // 短い値は保存できている
    const t = await x.toast();
    assert(!WIN.test(t), `${name}: 保存できていないのに「${t}」`);
    assert(/保存できませんでした/.test(t), `${name}: 失敗を知らせていない「${t}」`);
    assert.match(await x.notices(), /保存できていません/, name);
    assert.equal(await x.raw(), V1, `${name}: 保存データが変わった`);
  }
  // 画面には残っていて、空きができたら、もう一度の保存ですべて入る
  await x.healWrites();
  await x.page.click('#notices >> text=もう一度保存する');
  assert.match(await x.toast(), /^保存しました/);
  const s = await x.stored();
  assert(rows(s).some((r) => r.startsWith('tanaka|2026-12-21|17|')), '入力が残っていない');
  assert.equal(s.deptTargets['2026-12'].units, 1234);
  assert(s.PTS.some((p) => p.name === '新しい人'));
  assert.deepEqual(x.S.errors, []);
  await x.close();
};

run({
  '初めから保存できない': () => failing(0),
  '途中から保存できない(長い値だけ失敗)': () => failing(500),
  '保存できないブラウザでは、入力の前に知らせる': async () => {
    const x = await open({ init: "Storage.prototype.setItem = function () { throw new DOMException('x', 'QuotaExceededError'); };" });
    assert.match(await x.notices(), /このブラウザに保存できません/);
    await x.close();
  },
  'localStorage に触れると例外でも、どの画面も開く': async () => {
    const x = await open({ init: "Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });" });
    for (const p of ['data-input', 'patients', 'targets', 'settings', 'monthly-review', 'briefing', 'pt-list', 'dashboard']) await x.page.evaluate((g) => navigate(g), p);
    assert.match(await x.notices(), /ブラウザの設定で禁止/);
    await sheet(x, 9);
    assert.match(await x.toast(), /保存できませんでした/);
    await x.page.evaluate(() => resetAllData());
    assert.match(await x.toast(), /消せませんでした/);
    assert.deepEqual(x.S.errors, []);
    await x.close();
  },
  '全データリセットが失敗したら、消えたと言わない': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { Storage.prototype.removeItem = function () { throw new DOMException('x', 'SecurityError'); }; resetAllData(); });
    assert.match(await x.toast(), /消せませんでした/);
    assert.equal(await x.raw(), V1);
    await x.close();
  },
  '復元と取り消しが保存できなければ、画面も元のまま': async () => {
    const x = await open({ state: V1 });
    await sheet(x, 17);
    const before = await x.raw();
    await pickFile(x, path.join(FX, 'export-v3.0.json'));
    await x.page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'rb_state_v1') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); }; });
    await x.page.click('#importOk');
    assert.match(await x.toast(), /入れ替えられませんでした/);
    assert.equal(await x.raw(), before);
    assert.deepEqual(rows(JSON.parse(await x.page.evaluate(() => JSON.stringify(currentState())))), rows(JSON.parse(before)), '画面だけ入れ替わった');
    await x.healWrites();
    await pickFile(x, path.join(FX, 'export-v3.0.json'));
    await x.page.click('#importOk');
    assert.match(await x.toast(), /^復元しました/);
    const mid = await x.raw();
    await x.page.evaluate(() => { Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; undoImport(); });
    assert(!WIN.test(await x.toast()), await x.toast());
    assert.equal(await x.raw(), mid);
    assert(await x.raw('rb_state_before_import'), '控えが消えた');
    await x.healWrites();
    await x.page.evaluate(() => { saveState(); undoImport(); });
    assert.deepEqual(rows(await x.stored()), rows(JSON.parse(before)));
    await x.close();
  },
  '壊れた保存データは控えに移り、見本の数字は混ざらない': async () => {
    const cases = { 途中で切れた: V1.slice(0, 900), null: 'null', 配列: '[]', 空: '{}', 実績がない: without('dailyData'), 実績の型違い: without('dailyData', 'x'), 名簿がない: without('PTS'), 名簿の型違い: without('PTS', 'x'), 月がない: without('MONTHS'), 患者がない: without('patients'), 目標がない: without('deptTargets') };
    for (const [name, state] of Object.entries(cases)) {
      const x = await open({ state });
      assert.match(await x.notices(), /読めませんでした|読めない記録/, name);
      assert.equal(await x.raw('rb_state_unreadable'), state, `${name}: 控えがない`);
      await x.page.evaluate(() => saveState());
      const s = await x.stored(), src = (() => { try { return JSON.parse(state) || {}; } catch (e) { return {}; } })();
      assert.equal(rows(s).length, typeof src.dailyData === 'object' ? rows(src).length : 0, `${name}: 実績の件数`);
      assert.equal(s.patients.length, (src.patients || []).length, `${name}: 見本の患者が残った`);
      if (!src.deptTargets) assert.equal(s.deptTargets['2026-04']?.units || 0, 0, `${name}: 見本の目標が残った`);
      for (const id of new Set(rows(s).map((r) => r.split('|')[0]))) assert(s.PTS.some((p) => p.id === id), `${name}: 実績のある ${id} が名簿にいない`);
      assert.deepEqual(x.S.errors, [], name);
      await x.close();
    }
  },
  '壊れたデータの控えを置く空きがなければ、書き出すまで保存を止める': async () => {
    const bad = V1.slice(0, 900);
    const x = await open({ state: bad, init: "const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('rb_state_unreadable')) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };" });
    await sheet(x, 5);
    assert.match(await x.toast(), /先に、読めなかった元のデータを/);
    assert.equal(await x.raw(), bad, '元のデータを上書きした');
    const [d] = await Promise.all([x.page.waitForEvent('download'), x.page.click('#notices button:has-text("元のデータを書き出す")')]);
    assert.equal(fs.readFileSync(await d.path(), 'utf8'), bad);
    await x.page.click('#saveSheetBtn');
    assert.equal(rows(await x.stored()).length, 1);
    await x.close();
  },
  '先の版で増えた項目を消さない': async () => {
    const o = JSON.parse(V1); o.newThing = { a: 1 }; o.PTS[0].color = 'x';
    const x = await open({ state: JSON.stringify(o) });
    await x.page.evaluate(() => confirmCalendar());
    const s = await x.stored();
    assert.deepEqual([s.newThing, s.PTS[0].color], [{ a: 1 }, 'x']);
    await x.close();
  },
  '2つのタブで、片方の入力が黙って消えない': async () => {
    const x = await open({ state: V1 }), b = await x.newPage();
    await b.goto(x.base); await b.waitForSelector('body.mode-product');
    await sheet(x, 17);
    await b.waitForFunction(() => document.getElementById('notices').innerText.includes('別のタブ'));
    await b.evaluate(() => { navigate('patients'); addPatientDialog(); savePatientFromModal(); });
    assert.match(await b.textContent('#toast'), /まだ保存していません/);
    assert(rows(await x.stored()).some((r) => r.startsWith('tanaka|2026-12-21|17|')));
    await x.close();
  },
  '同じ日に2件ある記録は、置き換わる前に知らせる': async () => {
    const o = JSON.parse(V1), l = o.dailyData['2026-12'].tanaka; l.push({ ...l[0], units: 3 });
    const x = await open({ state: JSON.stringify(o) });
    await x.page.evaluate((d) => { navigate('data-input'); pickSheetDate(d); if (sheetDate === d) renderSheet(); }, l[0].date);
    assert.match(await x.page.textContent('#sheetMsg'), /2件以上/);
    await x.close();
  },
  'デモは保存しないので、入力しても「保存しました」と言わない': async () => {
    const x = await open({ demo: true });
    await x.page.evaluate(() => { navigate('data-input'); renderSheet(); });
    await x.page.fill('[data-r="0"][data-c="0"]', '7'); await x.page.click('#saveSheetBtn');
    const t = await x.page.textContent('#sheetMsg');
    assert.match(t, /読み込み直すと消えます/); assert.doesNotMatch(t, /保存しました/);
    await x.close();
  },
  'デモの見本の振り返りに書いた数と期間が、曜日ごとの表と同じ': async () => {
    const x = await open({ demo: true });
    const all = await x.page.evaluate(() => Object.entries(window.reviews).map(([key, v]) => {
      currentMonthIdx = MONTHS.findIndex((m) => m.key === key); navigate('pt-list');
      return { key, num: v.blocks[0].num, period: document.getElementById('weekdayPeriod').textContent,
        rows: Object.fromEntries([...document.querySelectorAll('#weekdayTable tbody tr')].map((t) => [t.children[0].textContent, t.children[6].textContent])) };
    }));
    assert.equal(all.length, 2);
    for (const { key, num, period, rows } of all) {
      const [, day, rate, from, to] = num.match(/^(.)曜 ([\d.]+%) \/ 全体 [\d.]+%\((\d+)〜(\d+)月\)$/);
      assert.equal(rows[day], rate, `${key}: 見本は ${day}曜 ${rate}、表は ${rows[day]}`);
      const [a, b] = [...period.matchAll(/(\d+)月/g)].map((m) => m[1]); assert.deepEqual([from, to], [a, b], `${key}: 期間`);
    }
    await x.close();
  },
  '欄をすべて埋めた月の途中の院長報告が、A4 1枚に収まる': async () => {
    if ((process.env.BROWSER || 'chromium') !== 'chromium') { console.log('対象外(PDF にできるのは Chromium だけ)'); return; }
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { window.print = () => {}; navigate('monthly-review'); });
    const long = '前日の確認の連絡を担当者まかせにしていて、週の後半に連絡の漏れが出ている。';
    const ids = ['reviewGood', 'reviewBlock1', 'reviewBlockNum1', 'reviewBlockReason1', 'reviewBlock2', 'reviewBlockReason2', 'reviewBlock3', 'reviewAction', 'reviewActionOwner', 'reviewActionMetric', 'reviewConsult'];
    for (const [i, id] of ids.entries()) await x.page.fill('#' + id, i % 3 ? long.slice(0, 22) : long);
    await x.page.evaluate(() => generateDirectorReport());
    // 書体で字の幅が違うので、字を6%広げて折り返しが増えた状態でも確かめる
    for (const wide of ['', '.director-report * { letter-spacing: .06em; }']) {
      if (wide) await x.page.addStyleTag({ content: wide });
      await x.page.evaluate(() => printDirectorReport()); // 印刷が済むと中身は片付くので、毎回ここから
      const pdf = (await x.page.pdf({ preferCSSPageSize: true })).toString('latin1');
      assert.equal(pdf.match(/\/Type\s*\/Page\b(?!s)/g).length, 1, wide ? '字の幅が広い書体で2枚になる' : '2枚になる');
    }
    await x.close();
  },
  '院長報告の紙は、ふつうの長さならゆったり、長いときだけ詰める': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { window.print = () => {}; navigate('monthly-review'); });
    const dense = () => x.page.evaluate(() => { generateDirectorReport(); printDirectorReport(); const r = !!document.querySelector('#printRoot .r-dense'); window.dispatchEvent(new Event('afterprint')); return r; });
    await x.page.fill('#reviewGood', '前日の確認の連絡で、空いた枠を4件埋めた。');
    assert.equal(await dense(), false);
    for (const id of ['reviewGood', 'reviewBlock1', 'reviewBlock2', 'reviewBlock3', 'reviewBlockReason1', 'reviewBlockReason2', 'reviewAction', 'reviewConsult']) await x.page.fill('#' + id, '前日の確認の連絡を担当者まかせにしていて、週の後半に連絡の漏れが出ている。'.repeat(2));
    assert.equal(await dense(), true);
    await x.close();
  },
  '月の最後の営業日の夕方に作る報告が、暦の月が終わった後と同じ数になる(12か月)': async () => {
    // 1日1人10単位。前月は月ごとに1日だけ多く入れて、月全体と途中までで合計が変わるようにする
    const ids = JSON.parse(V1).PTS.filter((p) => p.active).map((p) => p.id), pad = (n) => String(n).padStart(2, '0');
    const x0 = await open({ state: V1 });
    const biz = await x0.page.evaluate(() => { const o = {}; for (let y = 2026, m = 1; y < 2028; m === 12 ? (y++, m = 1) : m++) { const k = `${y}-${String(m).padStart(2, '0')}`; o[k] = RBCalc.bizDates(k, { ...RBCalc.defaultCalendar(), dows: [1, 2, 3, 4, 5, 6], holidaysClosed: true }, {}); } return o; });
    await x0.close();
    let more = 0, less = 0;
    for (let i = 1; i <= 12; i++) {
      const keys = Object.keys(biz), cur = keys[i], prev = keys[i - 1], last = biz[cur].at(-1);
      const o = JSON.parse(V1), day = (k) => Object.fromEntries(ids.map((id) => [id, biz[k].map((date, n) => ({ date, units: 10 + n, patients: 4, newPatients: 0, plans: 0, cancel: 1, notes: '' }))]));
      o.MONTHS = [prev, cur].map((k) => ({ key: k, label: `${+k.slice(0, 4)}年${+k.slice(5)}月`, year: +k.slice(0, 4), month: +k.slice(5), bizDays: 0 }));
      o.dailyData = { [prev]: day(prev), [cur]: day(cur) };
      o.deptTargets = Object.fromEntries([prev, cur].map((k) => [k, { units: 1000, patients: 0, newPt: 0, plans: 0 }]));
      o.ptTargets = {}; o.ptDetailTargets = {}; o.reviews = {};
      o.calendar = { dows: [1, 2, 3, 4, 5, 6], holidaysClosed: true, closed: [], open: [], confirmed: true };
      const sum = (k) => ids.length * biz[k].reduce((a, _, n) => a + 10 + n, 0), diff = sum(cur) - sum(prev), want = (diff > 0 ? '+' : diff < 0 ? '−' : '±') + Math.abs(diff).toLocaleString('ja-JP');
      const make = async (now) => {
        const x = await open({ state: JSON.stringify(o), now });
        const html = await x.page.evaluate((k) => { setMonth(MONTHS.findIndex((m) => m.key === k)); navigate('monthly-review'); generateDirectorReport(); return document.querySelector('.director-report').innerText.replace(/作成日.*/, ''); }, cur);
        await x.close(); return html;
      };
      const eve = await make(`${last}T18:30:00+09:00`), [y, m] = cur.split('-').map(Number);
      const after = await make(`${m === 12 ? y + 1 : y}-${pad(m === 12 ? 1 : m + 1)}-05T09:00:00+09:00`);
      assert(eve.includes(`前月の月全体と比べて ${want}単位`), `${cur}: ${want} が出ない\n${eve.slice(0, 300)}`);
      assert.doesNotMatch(eve, /月の途中|算出不可|算出していません|見込み/, cur);
      assert.equal(eve, after, `${cur}: 翌月に作ると変わる`);
      if (biz[cur].length > biz[prev].length) more++; if (biz[cur].length < biz[prev].length) less++;
    }
    assert(more && less, '営業日が増える月と減る月の両方を通っていない');
  },
  '最後の営業日の入力がそろう前と、残りがある日は、月の途中のまま': async () => {
    const o = JSON.parse(V1); o.calendar = { dows: [1, 2, 3, 4, 5], holidaysClosed: true, closed: ['2026-12-29', '2026-12-30', '2026-12-31'], open: [], confirmed: true };
    const x = await open({ state: JSON.stringify(o), now: '2026-12-28T18:00:00+09:00' });
    const state = () => x.page.evaluate(() => { const s = statusOf('2026-12'); return [s.closed, s.remaining > 0]; });
    assert.deepEqual(await state(), [false, true]);
    await x.page.evaluate(() => { navigate('data-input'); pickSheetDate('2026-12-28'); });
    await x.page.fill('[data-r="0"][data-c="0"]', '9'); await x.page.click('#saveSheetBtn');
    assert.deepEqual(await state(), [false, true], '1人だけの入力で終わった月になった');
    await x.page.fill('[data-r="1"][data-c="0"]', '9'); await x.page.click('#saveSheetBtn');
    assert.deepEqual(await state(), [true, false]);
    await x.close();
  },
  '破棄して移ると、保存できなかった1日分が画面にも残らず、後から保存されない': async () => {
    const moves = {
      別の画面: (x) => x.page.evaluate(() => navigate('dashboard')),
      別の日: (x) => x.page.evaluate(() => pickSheetDate('2026-12-22')),
      別の月: (x) => x.page.evaluate(() => setMonth(MONTHS.findIndex((m) => m.key === '2026-11'))),
      休診日にする: (x) => x.page.evaluate(() => toggleClosedDay()),
    };
    const fills = {
      日々: async (x) => { await x.page.fill('[data-r="0"][data-c="0"]', '999'); },
      // 合成した paste イベントは、中身を渡さないブラウザがあるので、実際にコピーして貼り付ける
      まとめて貼り付け: async (x) => {
        await x.page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'clip'; t.value = '999\t9\n888\t8'; document.body.append(t); t.focus(); t.select(); });
        await x.page.keyboard.press('ControlOrMeta+C');
        await x.page.evaluate(() => document.getElementById('clip').remove());
        await x.page.focus('[data-r="0"][data-c="0"]');
        await x.page.keyboard.press('ControlOrMeta+V');
        await x.page.waitForFunction(() => /貼り付けました/.test(document.getElementById('sheetMsg').textContent), null, { timeout: 5000 });
        assert.deepEqual(await x.page.evaluate(() => [[0, 0], [0, 1], [1, 0], [1, 1]].map(([r, c]) => document.querySelector(`[data-r="${r}"][data-c="${c}"]`).value)), ['999', '9', '888', '8'], '貼り付けた数が欄に入っていない');
      },
    };
    for (const [f, fill] of Object.entries(fills)) for (const [name, move] of Object.entries(moves)) {
      const x = await open({ state: V1 });
      await x.page.evaluate(() => { saveState(); navigate('data-input'); pickSheetDate('2026-12-21'); });
      const before = rows(await x.stored());
      await x.failWrites(0);
      await fill(x); await x.page.click('#saveSheetBtn');
      assert.match(await x.toast(), /保存できませんでした/, `${f}/${name}: 失敗を知らせていない。表の知らせ「${await x.page.textContent('#sheetMsg')}」`);
      await move(x);
      assert(x.S.dialogs.some((d) => /破棄して移りますか/.test(d)), `${f}/${name}: 確かめていない`);
      assert.deepEqual(rows(JSON.parse(await x.page.evaluate(() => JSON.stringify(currentState())))), before, `${f}/${name}: 画面に残った`);
      await x.healWrites();
      await x.page.evaluate(() => togglePt(1));
      assert.deepEqual(rows(await x.stored()), before, `${f}/${name}: 後から保存された`);
      await x.close();
    }
  },
  '保存できなかった変更は、どの操作でも、破棄すると最後に保存できた内容に戻る': async () => {
    const all = { ...ACTS, 患者の編集: (x) => x.page.evaluate(() => { navigate('patients'); editPatient(patients[0].id); document.getElementById('pmCategory').value = '変えた'; savePatientFromModal(); }), 施設名: (x) => x.page.evaluate(() => { const f = document.getElementById('facilityName'); f.value = '別の名前'; f.onchange(); }) };
    delete all.見本を残す; delete all.案内を閉じる; // 記録の内容を変えない
    for (const [name, act] of Object.entries(all)) {
      const x = await open({ state: V1 });
      await x.page.evaluate(() => { confirmCalendar(); });
      const before = await x.raw();
      await x.failWrites(0);
      await act(x);
      if (name !== '営業日の確認') assert.notEqual(await x.page.evaluate(() => JSON.stringify(currentState())), before, `${name}: 変わっていない(検査が効いていない)`);
      await x.page.click('#notices button:has-text("保存できていない変更を破棄する")');
      assert.equal(await x.page.evaluate(() => JSON.stringify(currentState())), before, `${name}: 画面が戻っていない`);
      assert.doesNotMatch(await x.notices(), /いまの内容を保存できていません/, name);
      await x.healWrites();
      await x.page.evaluate(() => saveState());
      assert.equal(await x.raw(), before, `${name}: 後から保存された`);
      assert.deepEqual(x.S.errors, []);
      await x.close();
    }
  },
  '1日分を破棄しても、ほかの保存待ちの変更は消えない': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => saveState());
    await x.failWrites(0);
    await ACTS.患者の登録(x);
    const n = await x.page.evaluate(() => patients.length);
    await sheet(x, 999);
    await x.page.evaluate(() => navigate('dashboard'));
    assert.match(await x.notices(), /保存できていません/);
    await x.healWrites();
    await x.page.click('#notices >> text=もう一度保存する');
    const s = await x.stored();
    assert.equal(s.patients.length, n);
    assert(!rows(s).some((r) => r.includes('|999|')));
    await x.close();
  },
  '復元の直前の控えが、これからの入力の空きを使い切らない。設定から消せる': async () => {
    // 全体の上限を決めて、残りが「今のデータ+400字」の状態を作る
    const cap = (n) => `const o = Storage.prototype.setItem; window.__cap = ${n}; Storage.prototype.setItem = function (k, v) { let t = 0; for (let i = 0; i < this.length; i++) { const q = this.key(i); if (q !== k) t += this.getItem(q).length; } if (t + String(v).length > window.__cap) throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };`;
    const x = await open({ state: V1, init: cap(1e9) });
    await x.page.evaluate(() => { saveState(); Object.keys(localStorage).filter((k) => k.startsWith('rb_state_before_update')).forEach((k) => localStorage.removeItem(k)); });
    fs.mkdirSync(path.join(require('os').tmpdir(), 'rb-e2e'), { recursive: true });
    const file = path.join(require('os').tmpdir(), 'rb-e2e', 'import.json'); fs.writeFileSync(file, await x.raw());
    await x.page.evaluate(() => { let t = 0; for (const k of Object.keys(localStorage)) t += localStorage.getItem(k).length; window.__cap = t + localStorage.getItem('rb_state_v1').length + 400; });
    await pickFile(x, file);
    const [d] = await Promise.all([x.page.waitForEvent('download', { timeout: 5000 }), x.page.click('#importOk')]);
    assert.equal(rows(JSON.parse(fs.readFileSync(await d.path(), 'utf8'))).length, rows(await x.stored()).length);
    assert.equal(await x.raw('rb_state_before_import'), null);
    assert.match(await x.toast(), /書き出したファイルにあります/);
    await x.page.evaluate(() => { navigate('data-input'); });
    for (const day of ['2026-12-21', '2026-12-22', '2026-12-18']) { await x.page.evaluate((v) => pickSheetDate(v), day); await x.page.fill('[data-r="0"][data-c="0"]', '6'); await x.page.click('#saveSheetBtn'); assert.match(await x.toast(), /保存しました/, day); }
    // 空きがあれば控えを置き、一覧から消せる。消すと、保存できていなかった変更も入る
    await x.page.evaluate(() => { window.__cap = 1e9; });
    await pickFile(x, file); await x.page.click('#importOk');
    assert.match(await x.page.innerText('#copyList'), /復元の直前のデータの控え/);
    await x.page.evaluate(() => { let t = 0; for (const k of Object.keys(localStorage)) t += localStorage.getItem(k).length; window.__cap = t; });
    await sheet(x, 4567);
    assert.match(await x.notices(), /控えを消すと、空きができます/);
    await x.page.evaluate(() => { sheetDirty = false; navigate('settings'); });
    await x.page.click('#copyList button:has-text("消す")');
    assert.equal(await x.raw('rb_state_before_import'), null);
    assert(rows(await x.stored()).some((r) => r.includes('|4567|')));
    await x.close();
  },
  '患者の登録は起算日が空で始まり、空なら残りの日数を出さない。登録済みの患者は変えない': async () => {
    const x = await open({ state: V1 });
    const was = JSON.parse(V1).patients;
    await x.page.evaluate(() => { navigate('patients'); addPatientDialog(); });
    assert.equal(await x.page.inputValue('#pmStartDate'), '');
    assert.match(await x.page.innerText('#pmStartHint'), /発症、手術若しくは急性増悪又は最初に診断された日/);
    await x.page.fill('#pmId', 'P-空'); await x.page.evaluate(() => savePatientFromModal());
    assert.match(await x.toast(), /起算日が空なので、残りの日数は出しません/);
    const row = await x.page.innerText('tr[data-pid="P-空"]');
    assert.match(row, /起算日が空/); assert.doesNotMatch(row, /150日目は/);
    assert.match(await x.page.innerText('#patientNoStart'), /1人は起算日が空/);
    assert.deepEqual((await x.stored()).patients.slice(0, was.length), was);
    await x.close();
  },
  '患者の登録の途中で、欄の外で指を離しても、背景を押しても、Esc でも、書いた内容を確かめずに消さない': async () => {
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { navigate('patients'); addPatientDialog(); });
    await x.page.fill('#pmHvMain', '(架空の例)階段の下りで右膝が痛む');
    const box = await x.page.locator('#pmHvMain').boundingBox();
    // 文字を選ぶつもりで、欄の中から窓の外へ引いて離す
    await x.page.mouse.move(box.x + 120, box.y + 12); await x.page.mouse.down(); await x.page.mouse.move(60, box.y + 12, { steps: 5 }); await x.page.mouse.up();
    assert(await x.page.isVisible('#patientModalOverlay.show'), '欄の外で離しただけで閉じた');
    assert.deepEqual(x.S.dialogs, []);
    x.S.answer = false; // 「閉じますか」に、いいえ
    for (const act of [() => x.page.keyboard.press('Escape'), () => x.page.mouse.click(40, 40), () => x.page.click('#patientModalOverlay .patient-modal-close'), () => x.page.click('#patientModalOverlay .patient-modal-footer .btn-secondary')]) {
      const n = x.S.dialogs.length; await act();
      assert.match(x.S.dialogs[n] || '', /保存していません/, '確かめずに閉じた');
      assert.equal(await x.page.inputValue('#pmHvMain'), '(架空の例)階段の下りで右膝が痛む');
      assert(await x.page.isVisible('#patientModalOverlay.show'));
    }
    // 日本語の変換中の Esc は、変換の取り消し。窓には使わない
    const before = x.S.dialogs.length;
    await x.page.evaluate(() => document.getElementById('pmHvMain').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
    assert.equal(x.S.dialogs.length, before);
    x.S.answer = true; await x.page.keyboard.press('Escape');
    assert(!(await x.page.isVisible('#patientModalOverlay.show')));
    // 何も書いていなければ、確かめずに閉じる。保存した後も聞かない
    await x.page.evaluate(() => addPatientDialog()); const n = x.S.dialogs.length;
    await x.page.keyboard.press('Escape'); assert.equal(x.S.dialogs.length, n);
    await x.page.evaluate(() => addPatientDialog()); await x.page.fill('#pmCategory', '膝OA'); await x.page.click('#patientModalOverlay .btn-primary');
    assert.equal(x.S.dialogs.length, n); assert(!(await x.page.isVisible('#patientModalOverlay.show')));
    assert.deepEqual(x.S.errors, []);
    await x.close();
  },
  '窓を開いた直後に別の欄へ書き始めても、文字が患者IDの欄に入らない': async () => {
    const x = await open({ state: V1 });
    for (const [how, id] of [['addPatientDialog()', 'pmId'], ['editPatient(window.patients[0].id)', 'pmPtId']]) {
      await x.page.evaluate((f) => { navigate('patients'); (0, eval)(f); }, how);
      assert.equal(await x.page.evaluate(() => document.activeElement.id), id, '開いたときの場所が違う');
      const before = await x.page.inputValue('#pmId');
      await x.page.focus('#pmHvMain'); await x.page.waitForTimeout(120); // 遅れてフォーカスを動かす処理があれば、この間に動く
      await x.page.fill('#pmHvMain', ''); await x.page.focus('#pmHvMain'); await x.page.keyboard.insertText('(架空の例)右膝が痛む');
      assert.equal(await x.page.inputValue('#pmHvMain'), '(架空の例)右膝が痛む'); assert.equal(await x.page.inputValue('#pmId'), before);
      x.S.answer = true; await x.page.keyboard.press('Escape');
    }
    // 開いてから 50ms の間に触れた欄から、フォーカスを奪わない
    await x.page.evaluate(() => { addPatientDialog(); document.getElementById('pmHvMain').focus(); });
    await x.page.waitForTimeout(120); assert.equal(await x.page.evaluate(() => document.activeElement.id), 'pmHvMain', 'フォーカスを奪った');
    assert.deepEqual(x.S.errors, []);
    await x.close();
    // 触って使う端末の新規登録では、キーボードを開かせない
    const t = await open({ state: V1, touch: true, vp: { width: 390, height: 844 } });
    await t.page.evaluate(() => { navigate('patients'); addPatientDialog(); });
    if (await t.page.evaluate(() => matchMedia('(pointer: coarse)').matches)) assert.equal(await t.page.evaluate(() => document.activeElement.id), 'patientModalTitle');
    await t.close();
  },
  '初期設定で名前を5つとも空にしたら、見本の名前を残したまま進まない': async () => {
    const x = await open({ vp: { width: 390, height: 700 } });
    await x.page.waitForSelector('#wizardOverlay.show'); await x.page.fill('#wizFacility', '架空の医院'); await x.page.click('#wizNext');
    for (const i of await x.page.locator('[data-wiz-pt]').all()) await i.fill('');
    await x.page.click('#wizNext');
    assert.equal(await x.page.textContent('#wizardStepNum'), '2'); assert.match(await x.page.innerText('#wizPtMsg'), /1人以上/);
    const seen = await x.page.locator('#wizPtMsg').boundingBox(), body = await x.page.locator('#wizardOverlay .wizard-footer').boundingBox();
    assert(seen.y > 0 && seen.y + seen.height < body.y, '知らせが、見えている範囲にない');
    await x.page.fill('[data-wiz-pt="2"]', '架空 三郎');
    await x.page.click('#wizNext'); assert.equal(await x.page.textContent('#wizardStepNum'), '3'); assert.equal(await x.page.textContent('#wizPtMsg'), '');
    await x.page.click('#wizNext'); await x.page.click('#wizNext');
    assert.deepEqual((await x.stored()).PTS.map((p) => p.name), ['架空 三郎']);
    await x.load('new'); assert.deepEqual(await x.page.evaluate(() => PTS.map((p) => p.name)), ['架空 三郎']);
    assert.deepEqual(x.S.errors, []);
    await x.close();
  },
  '書体の幅が違う端末でも 320px に収まるよう、280px でも、どの画面も案内の中の表も横にはみ出さない': async () => {
    const o = JSON.parse(V1); // 大きな施設の数字にして、「12,600 → 14,600」が並ぶ形にする
    Object.values(o.dailyData).forEach((md) => Object.values(md).forEach((l) => l.forEach((e) => { e.units = (e.units || 0) * 20; e.patients = (e.patients || 0) * 20; })));
    const x = await open({ state: JSON.stringify(o), vp: { width: 280, height: 844 } });
    assert.match(await x.page.innerText('#notices'), /\d,\d{3} → /, '前と今の数の表が出ていない');
    const look = async (how, boxes) => {
      for (const g of ['dashboard', 'data-input', 'pt-list', 'patients', 'briefing', 'monthly-review', 'targets', 'settings']) {
        await x.page.evaluate((v) => navigate(v), g);
        assert(await x.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${how} ${g}: 横にはみ出した`);
        // 横に送れる表の中は、枠より広くてよい
        const out = await x.page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((n) => n.getClientRects().length).flatMap((n) => {
          const r = n.getBoundingClientRect().right, scrolls = (e) => { for (let p = e.parentElement; p && p !== n; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return true; return false; };
          return [...n.querySelectorAll('*')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > r + 0.5 && !scrolls(e)).map((e) => `${e.tagName} ${e.textContent.trim().slice(0, 20)}`);
        }), boxes);
        assert.deepEqual(out, [], `${how} ${g}: 枠からはみ出した`);
      }
    };
    await look('280', '.notice');
    // 書体の幅は端末で違い、WebKit では同じ画面が 280px を超えた。手元の Chromium でも気づけるよう、字間を1割広げてもう一度見る
    if ((process.env.BROWSER || 'chromium') === 'chromium') {
      await x.page.addStyleTag({ content: '* { letter-spacing: .1em !important; }' });
      await look('280(字の幅が広い書体)', '.notice, .card');
      await x.page.setViewportSize({ width: 320, height: 844 }); await look('320(字の幅が広い書体)', '.notice, .card');
    }
    await x.close();
  },
  '初期設定の画面から、書き出したファイルで始められる。復元した自分の実績を、見本と呼ばない': async () => {
    const file = path.join(require('os').tmpdir(), 'rb-e2e', 'mine.json'); fs.mkdirSync(path.dirname(file), { recursive: true });
    // 2026年4月にも実績がある、架空の施設の書き出し
    const mine = JSON.parse(V1); const days = ['01', '02', '03', '06', '07', '08', '09', '10'];
    mine.MONTHS = [{ key: '2026-04', label: '2026年4月', year: 2026, month: 4, bizDays: 21 }, ...mine.MONTHS.filter((m) => m.key > '2026-04')];
    mine.dailyData['2026-04'] = Object.fromEntries(mine.PTS.map((p, i) => [p.id, days.map((d) => ({ date: `2026-04-${d}`, units: 30 + i, patients: 11, newPatients: 0, plans: 0, cancel: 0, notes: '' }))]));
    fs.writeFileSync(file, JSON.stringify({ ...mine, exportDate: '2026-12-20T09:00:00.000Z', version: 'rb-v3.0' }));
    const x = await open({});
    await x.page.waitForSelector('#wizardOverlay.show');
    const [ch] = await Promise.all([x.page.waitForEvent('filechooser', { timeout: 5000 }), x.page.click('#wizardOverlay button:has-text("書き出したファイル")')]);
    await ch.setFiles(file); await x.page.waitForSelector('#importDialog[open]');
    assert.doesNotMatch(await x.page.innerText('#importBody'), /今のデータ/, '見本を「今のデータ」と呼んでいる');
    await x.page.click('#importDialog button:has-text("やめる")'); assert(await x.page.isVisible('#wizardOverlay.show'), 'やめたのに初期設定が閉じた');
    await x.page.setInputFiles('#importFile', file); await x.page.click('#importOk');
    assert.match(await x.toast(), /^復元しました/);
    assert(!(await x.page.isVisible('#wizardOverlay.show')));
    assert.deepEqual(rows(await x.stored()), rows(mine)); assert.equal((await x.stored()).facilityName, mine.facilityName);
    assert.equal(await x.raw('rb_state_before_import'), null, '見本を「復元の前のデータ」として残した');
    assert.doesNotMatch(await x.page.innerText('#page-dashboard'), /サンプル|見本/);
    // スキップしてから復元しても、自分の4月を見本と呼ばない
    await x.page.evaluate(() => { localStorage.setItem('rb_first_steps', 'show'); renderAll(); });
    assert.doesNotMatch(await x.page.innerText('#firstSteps'), /サンプル/);
    await x.load('new'); assert(!(await x.page.isVisible('#wizardOverlay.show')), '開き直すと初期設定が出た');
    assert.deepEqual(x.S.errors, []);
    await x.close();
  },
  'スマートフォンの幅: 欄に触れても画面が拡大しない大きさの文字で、担当患者の一覧が縦に潰れない': async () => {
    const o = JSON.parse(V1); o.patients.push({ ...o.patients[0], id: 'K-2026-1001', category: '大腿骨頸部骨折 術後(架空の例)', startDate: '2026-09-01', status: '通院中', ptId: 'tanaka' });
    for (const width of [320, 390]) {
      const x = await open({ state: JSON.stringify(o), vp: { width, height: 844 } });
      for (const g of ['data-input', 'patients', 'briefing', 'monthly-review', 'targets', 'settings']) {
        await x.page.evaluate((v) => navigate(v), g);
        const small = await x.page.evaluate(() => [...document.querySelectorAll('.page.active input:not([type=checkbox]):not([type=radio]):not([type=file]), .page.active select, .page.active textarea')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id || e.dataset.k || e.className));
        assert.deepEqual(small, [], `${width} ${g}: 16px 未満の欄`);
        assert(await x.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${g}: 横にはみ出した`);
      }
      await x.page.evaluate(() => { navigate('patients'); addPatientDialog(); });
      assert.deepEqual(await x.page.evaluate(() => [...document.querySelectorAll('#patientModalOverlay input, #patientModalOverlay select, #patientModalOverlay textarea')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length), 0);
      await x.page.evaluate(() => closePatientModal());
      const r = await x.page.locator('tr[data-pid="K-2026-1001"]').boundingBox();
      assert(r.width <= width, `${width}: 行の幅 ${r.width}`); assert(r.height < 190, `${width}: 1人の行の高さが ${r.height}px`);
      // 行を押すと申し送りが開き、もう一度で閉じる
      await x.page.click('tr[data-pid="K-2026-1001"]', { position: { x: 20, y: 12 } });
      assert.equal(await x.page.getAttribute('tr[data-pid="K-2026-1001"]', 'aria-expanded'), 'true');
      assert(await x.page.isVisible('tr[data-pid="K-2026-1001"] + tr.handover-detail'));
      const btn = await x.page.locator('tr[data-pid="K-2026-1001"] + tr.handover-detail [data-edit]').boundingBox();
      assert(btn && btn.x >= 0 && btn.x + btn.width <= width && btn.height >= 44, `${width}: 編集のボタンに届かない ${JSON.stringify(btn)}`);
      await x.page.click('tr[data-pid="K-2026-1001"]', { position: { x: 20, y: 12 } });
      assert(!(await x.page.isVisible('tr[data-pid="K-2026-1001"] + tr.handover-detail')));
      assert.deepEqual(x.S.errors, []);
      await x.close();
    }
  },
});
