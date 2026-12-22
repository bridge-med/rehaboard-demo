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
  '欄をすべて埋めた月の途中の院長報告が、A4 1枚に収まる': async () => {
    if ((process.env.BROWSER || 'chromium') !== 'chromium') { console.log('対象外(PDF にできるのは Chromium だけ)'); return; }
    const x = await open({ state: V1 });
    await x.page.evaluate(() => { window.print = () => {}; navigate('monthly-review'); });
    const long = '前日の確認の連絡を担当者まかせにしていて、週の後半に連絡の漏れが出ている。';
    const ids = ['reviewGood', 'reviewBlock1', 'reviewBlockNum1', 'reviewBlockReason1', 'reviewBlock2', 'reviewBlockReason2', 'reviewBlock3', 'reviewAction', 'reviewActionOwner', 'reviewActionMetric', 'reviewConsult'];
    for (const [i, id] of ids.entries()) await x.page.fill('#' + id, i % 3 ? long.slice(0, 22) : long);
    await x.page.evaluate(() => { generateDirectorReport(); printDirectorReport(); });
    const pdf = (await x.page.pdf({ preferCSSPageSize: true })).toString('latin1');
    assert.equal(pdf.match(/\/Type\s*\/Page\b(?!s)/g).length, 1);
    await x.close();
  },
});
