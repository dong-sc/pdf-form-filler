// 結構化資料（JSON-LD）與 llms.txt：確認可解析、型別正確，常見問題和頁面上看得到的文字一致。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const ORG = 'https://donglinphoto.com/#organization';
const URL = 'https://simple-pdf.donglinphoto.com/';
const read = (p) => fs.readFileSync(p, 'utf8');
const text = (s) => s
  .replace(/<span class="sr-only">[\s\S]*?<\/span>/g, '')
  .replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ')
  .trim();
const jsonLd = (html) => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1, '每頁只放一個 JSON-LD 區塊');
  return JSON.parse(blocks[0][1]);
};
const visibleFaq = (html) => {
  const guide = /<section class="tool-guide-content"[\s\S]*?<\/section>/.exec(html)[0];
  return [...guide.matchAll(/<details><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)]
    .map(([, q, a]) => ({ q: text(q), a: text(a) }));
};

function checkApp(data, html) {
  assert.equal(data['@context'], 'https://schema.org');
  const [app, org] = data['@graph'];
  assert.equal(app['@type'], 'WebApplication');
  assert.equal(app['@id'], `${URL}#app`);
  assert.equal(app.url, URL);
  assert.equal(app.description, /<meta name="description" content="([^"]*)">/.exec(html)[1]);
  assert.equal(app.applicationCategory, 'BusinessApplication');
  assert.equal(app.operatingSystem, 'Web');
  assert.equal(app.inLanguage, 'zh-Hant-TW');
  assert.equal(app.isAccessibleForFree, true);
  assert.deepEqual(app.offers, { '@type': 'Offer', price: '0', priceCurrency: 'TWD' });
  assert.deepEqual(app.author, { '@id': ORG });
  assert.deepEqual(app.publisher, { '@id': ORG });
  assert.deepEqual(app.isPartOf, { '@id': 'https://tools.donglinphoto.com/#website' });
  assert.deepEqual(org, {
    '@type': 'Organization', '@id': ORG, name: 'Dong Lin Photo',
    alternateName: '楊東霖攝影', url: 'https://donglinphoto.com',
  });
}

for (const file of ['index.html', '勞報單填寫工具.html']) {
  test(`${file}：WebApplication、Organization 與 FAQPage`, () => {
    const html = read(file);
    const data = jsonLd(html);
    checkApp(data, html);
    const faq = data['@graph'][2];
    assert.equal(data['@graph'].length, 3);
    assert.equal(faq['@type'], 'FAQPage');
    const onPage = visibleFaq(html);
    assert.ok(onPage.length > 0);
    assert.deepEqual(
      faq.mainEntity.map((e) => ({ q: e.name, a: e.acceptedAnswer.text, t: [e['@type'], e.acceptedAnswer['@type']] })),
      onPage.map(({ q, a }) => ({ q, a, t: ['Question', 'Answer'] })),
    );
    assert.equal(onPage.at(-1).q, '這個工具是誰做的？要付費嗎？');
    assert.match(html, /<a href="https:\/\/donglinphoto\.com" target="_blank" rel="noopener noreferrer">donglinphoto\.com<span class="sr-only">（另開新分頁）<\/span><\/a>/);
  });
}

test('m/index.html：WebApplication 與 Organization，常見問題也有作者一題', () => {
  const html = read('m/index.html');
  const data = jsonLd(html);
  checkApp(data, html);
  assert.equal(data['@graph'].length, 2);
  assert.equal(visibleFaq(html).at(-1).q, '這個工具是誰做的？要付費嗎？');
});

test('llms.txt 有標題、摘要與作者連結', () => {
  const txt = read('llms.txt');
  assert.match(txt, /^# 勞報單與 PDF 填寫工具\n\n> .+/);
  for (const link of ['https://tools.donglinphoto.com/', 'https://donglinphoto.com)', 'https://donglinphoto.com/works', 'https://donglinphoto.com/booking']) {
    assert.ok(txt.includes(link), link);
  }
});
