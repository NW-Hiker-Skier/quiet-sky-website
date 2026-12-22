import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

test('Direct discovery uses the common download page and independent signer reference', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const direct = [...html.matchAll(/href="(https:\/\/downloads\.getquietsky\.app[^"]*)"/g)];
  assert.deepEqual(direct.map(m => m[1]), Array(3).fill('https://downloads.getquietsky.app/'));
  assert.ok(html.includes('href="/direct-signing.txt"'));
  assert.ok(!html.includes('licenses.getquietsky.app/buy'));
  const pin = readFileSync(new URL('../direct-signing.txt', import.meta.url), 'utf8').trim().split(/\r?\n/);
  assert.equal(pin[0], 'app.getquietsky.android.direct');
  assert.equal(pin.length, 2);
  assert.match(pin[1], /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/);
});

test('all product footers lead to Direct after Features and Privacy', () => {
  for (const name of ['index.html','press.html','Story.html','Terms.html','Privacy.html']) {
    const html = readFileSync(new URL('../'+name, import.meta.url), 'utf8');
    const product = html.split('<footer').at(-1).split('<h5>Product</h5>')[1].split('</div>')[0];
    const links = [...product.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map(m => m[1]);
    assert.deepEqual(links, ['Features', name === 'index.html' || name === 'press.html' ? 'Privacy' : 'Privacy proof', 'Direct for GrapheneOS'],name);
    assert.ok(product.includes('href="https://downloads.getquietsky.app/" rel="noreferrer"'),name);
  }
});
