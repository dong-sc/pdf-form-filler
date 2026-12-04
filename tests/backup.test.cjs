// Backup export/import pure helpers, extracted from app.js and run without a DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const source = fs.readFileSync(process.env.APP_SOURCE || 'app.js', 'utf8');
const start = source.indexOf('const BACKUP_FORMAT');
const end = source.indexOf('/* ---- 備份純函式結束 ---- */');
assert.ok(start > 0 && end > start, 'backup helper section not found in app.js');
const ctx = vm.createContext({ TextEncoder, Uint8Array, crypto: globalThis.crypto });
vm.runInContext(
  `${source.slice(start, end)}
  globalThis.api = { BACKUP_FORMAT, BACKUP_VERSION, MAX_BACKUP_BYTES, backupFileName, filledFileName, buildBackup, validateBackup, planBackupImport, imageContentKey };`,
  ctx,
);
const api = ctx.api;
const plain = (v) => JSON.parse(JSON.stringify(v));

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==';

function backup(overrides = {}) {
  return {
    format: 'dong-tools-fill', version: 1, exportedAt: '2026-12-03T00:00:00.000Z',
    fields: [{ label: '姓名', value: '王小明' }],
    images: [{ name: '簽名', type: 'image/png', dataURL: PNG, w: 1, h: 1, lastWidth: 120 }],
    ...overrides,
  };
}

test('file name uses local date and the Chinese tool name', () => {
  assert.equal(api.backupFileName(new Date(2026, 0, 5, 23, 59)), 'PDF填寫_備份_2026-01-05.json');
});

test('buildBackup maps stored records to the documented format', () => {
  const out = api.buildBackup(
    [{ label: '帳號', value: '0123' }],
    [{ id: 'a1', name: '身分證', dataUrl: JPG, w: 800, h: 500, lastWidth: 150 }],
    new Date('2026-12-03T01:02:03Z'),
  );
  assert.deepEqual(plain(out), {
    format: 'dong-tools-fill', version: 1, exportedAt: '2026-12-03T01:02:03.000Z',
    fields: [{ label: '帳號', value: '0123' }],
    images: [{ name: '身分證', type: 'image/jpeg', dataURL: JPG, w: 800, h: 500, lastWidth: 150 }],
  });
  // The output of buildBackup must pass its own validator (round trip).
  assert.equal(api.validateBackup(plain(out)).ok, true);
});

test('validateBackup accepts a well-formed backup and normalises records', () => {
  const r = api.validateBackup(backup());
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.fields), [{ label: '姓名', value: '王小明' }]);
  assert.deepEqual(plain(r.images), [{ name: '簽名', dataUrl: PNG, w: 1, h: 1, lastWidth: 120 }]);
});

test('validateBackup rejects wrong format, version and types', () => {
  const bad = [
    null, [], 'x',
    backup({ format: 'dong-tools-quote' }),
    backup({ version: 2 }),
    backup({ version: '1' }),
    backup({ fields: 'nope' }),
    backup({ images: undefined }),
    backup({ fields: [{ label: '姓名' }] }),
    backup({ fields: [{ label: 1, value: 'x' }] }),
    backup({ fields: [null] }),
    backup({ fields: [{ label: 'x'.repeat(201), value: '' }] }),
    backup({ images: [{ name: 'a', dataURL: 'https://example.com/a.png' }] }),
    backup({ images: [{ name: 'a', dataURL: 'data:text/html;base64,PGI+' }] }),
    backup({ images: [{ name: 'a', dataURL: 'data:image/png,<svg>' }] }),
    backup({ images: [{ name: 'a', dataURL: `${PNG}"` }] }),
    backup({ images: [{ dataURL: PNG }] }),
    backup({ images: [{ name: 'a', dataURL: PNG, w: -1 }] }),
    backup({ images: [{ name: 'a', dataURL: PNG, h: 'big' }] }),
    backup({ images: [{ name: 'a', dataURL: PNG, lastWidth: Infinity }] }),
    backup({ images: [{ name: 'a', dataURL: PNG, type: 5 }] }),
    backup({ fields: Array.from({ length: 501 }, () => ({ label: 'a', value: 'b' })) }),
  ];
  for (const data of bad) {
    const r = api.validateBackup(data);
    assert.equal(r.ok, false, `should reject ${JSON.stringify(data)?.slice(0, 120)}`);
    assert.equal(typeof r.error, 'string');
  }
});

test('size limit constant is 10 MB', () => {
  assert.equal(api.MAX_BACKUP_BYTES, 10 * 1024 * 1024);
});

test('planBackupImport skips same-label fields (trimmed) but fills empty defaults', () => {
  const existing = [
    { label: '姓名', value: '' },          // empty default: gets filled
    { label: ' 帳號 ', value: '999' },     // has value: imported 帳號 skipped
    { label: '手機', value: '0912' },
  ];
  const incoming = { fields: [
    { label: '姓名 ', value: '王小明' },
    { label: '帳號', value: '0123' },
    { label: '手機', value: '' },
    { label: '統編', value: '12345678' },  // new
    { label: '統編', value: '87654321' },  // duplicate inside backup: skipped
    { label: '', value: '' },              // blank row: skipped
  ], images: [] };
  const snapshot = JSON.stringify(existing);
  const plan = api.planBackupImport({
    existingFields: existing, existingImageKeys: [], existingImageIds: [],
    incoming, incomingImageKeys: [], newId: () => 'x',
  });
  assert.deepEqual(plain(plan.fields), [
    { label: '姓名', value: '王小明' },
    { label: ' 帳號 ', value: '999' },
    { label: '手機', value: '0912' },
    { label: '統編', value: '12345678' },
  ]);
  assert.equal(plan.addedFields, 2);
  // 帳號 (has content, same label) and the duplicate 統編 count as skipped;
  // the empty 手機 and the blank row carry nothing, so they are not reported.
  assert.equal(plan.skippedFields, 2);
  assert.equal(JSON.stringify(existing), snapshot, 'existing array must not be mutated');
});

test('planBackupImport dedupes images by content key and avoids id collisions', () => {
  let n = 0;
  const ids = ['old', 'old', 'new1', 'new2'];
  const plan = api.planBackupImport({
    existingFields: [], existingImageKeys: ['k-existing'], existingImageIds: ['old'],
    incoming: { fields: [], images: [
      { name: 'same as existing', dataUrl: PNG },
      { name: 'a', dataUrl: JPG },
      { name: 'dup of a', dataUrl: JPG },
      { name: 'b', dataUrl: PNG + '' },
    ] },
    incomingImageKeys: ['k-existing', 'k-a', 'k-a', 'k-b'],
    newId: () => ids[n++],
  });
  assert.deepEqual(plain(plan.images.map((i) => [i.name, i.id])), [['a', 'new1'], ['b', 'new2']]);
  assert.equal(plan.skippedImages, 2);
});

test('imageContentKey is SHA-256 of the data URL bytes', async () => {
  const k1 = await api.imageContentKey(PNG);
  const k2 = await api.imageContentKey(PNG);
  const k3 = await api.imageContentKey(JPG);
  const expected = require('node:crypto').createHash('sha256').update(PNG, 'utf8').digest('hex');
  assert.equal(k1, `sha256:${expected}`);
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('export then import into a cleared browser restores everything; second import adds nothing', async () => {
  const fields = [{ label: '姓名', value: '王小明' }, { label: '自訂', value: 'abc' }];
  const images = [{ id: 'i1', name: '簽名', dataUrl: PNG, w: 1, h: 1, lastWidth: 130 }];
  const data = plain(api.buildBackup(fields, images, new Date()));
  const checked = api.validateBackup(data);
  const keys = await Promise.all(checked.images.map((i) => api.imageContentKey(i.dataUrl)));
  const cleared = [{ label: '姓名', value: '' }, { label: '帳號', value: '' }];
  const first = api.planBackupImport({ existingFields: cleared, existingImageKeys: [], existingImageIds: [], incoming: checked, incomingImageKeys: keys, newId: () => 'n1' });
  assert.equal(first.addedFields, 2);
  assert.equal(first.images.length, 1);
  const second = api.planBackupImport({ existingFields: first.fields, existingImageKeys: keys, existingImageIds: ['n1'], incoming: checked, incomingImageKeys: keys, newId: () => 'n2' });
  assert.equal(second.addedFields, 0);
  assert.equal(second.images.length, 0);
});

test('filled file keeps the original name and ends with _已填', () => {
  assert.equal(api.filledFileName('勞務報酬單_某某基金會_年會活動攝影_2026-12-04_待填'), '勞務報酬單_某某基金會_年會活動攝影_2026-12-04_已填.pdf');
  assert.equal(api.filledFileName('某某公司勞報單'), '某某公司勞報單_已填.pdf');
  assert.equal(api.filledFileName('勞報單-已填'), '勞報單_已填.pdf');
  assert.equal(api.filledFileName(''), '文件_已填.pdf');
});
