import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';

const read = file => readFileSync(new URL('../' + file, import.meta.url));
const html = read('press.html').toString();
const source = JSON.parse(read('tools/press.json'));
const dir = 'assets/press/' + source.date + '/';
const assets = JSON.parse(read(dir + 'manifest.json'));
const archive = dir + 'quiet-sky-press-kit-' + source.date + '.zip';

test('press aliases lead to a single clean URL and sections work without script', () => {
  const redirects = read('_redirects').toString().split(/\r?\n/);
  for (const path of ['/Press', '/Press/', '/press/']) assert.ok(redirects.includes(path + ' /press 301'));
  assert.ok(!redirects.some(line => line.startsWith('/press ')));
  assert.ok(html.includes('rel="canonical" href="https://getquietsky.app/press"'));
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.split("<footer")[0].matchAll(/href="#([^"]+)"/g)) assert.ok(ids.includes(id), id);
  for (const id of ['facts','features','images','privacy','contact','about']) assert.ok(ids.includes(id));
  assert.ok(html.includes('mailto:support@getquietsky.app?subject=Quiet%20Sky%20press%20inquiry'));
  assert.equal(html.includes('noindex'), source.review);
});

test('no third-party loads, trackers, form or storage', () => {
  assert.doesNotMatch(html, /<(iframe|form|embed|object|video)\b|utm_|srcset=/i);
  for (const [, file] of html.matchAll(/(?:src|<link rel="(?:icon|stylesheet)" href)="([^"]+)"/g)) {
    assert.match(file, /^[\w./-]+$/);
    assert.ok(read(file).length > 0);
  }
  assert.doesNotMatch(read('press.js').toString(), /fetch\(|XMLHttpRequest|Beacon|Storage|cookie/i);
  assert.doesNotMatch(read('press.css').toString(), /@import|url\(['"]?(?:https?:|\/\/)/i);
});

// The generator writes a small, flat ZIP with deflated entries, known sizes and no descriptors.
function unpack(data) {
  const entries = new Map();
  let i = 0;
  while (data.readUInt32LE(i) === 0x04034b50) {
    assert.equal(data.readUInt16LE(i + 8), 8);
    const nameEnd = i + 30 + data.readUInt16LE(i + 26);
    const name = data.toString('utf8', i + 30, nameEnd);
    const start = nameEnd + data.readUInt16LE(i + 28);
    const end = start + data.readUInt32LE(i + 18);
    assert.match(name, /^[a-z0-9-]+\.(png|csv|txt)$/);
    assert.ok(!entries.has(name));
    entries.set(name, inflateRawSync(data.subarray(start,end)));
    i = end;
  }
  assert.equal(data.readUInt32LE(i), 0x02014b50);
  assert.equal(data.readUInt32LE(data.length-22), 0x06054b50);
  assert.equal(data.readUInt16LE(data.length-12), entries.size);
  return entries;
}

test('gallery, release directory, captions and ZIP agree on every original', () => {
  const zip = read(archive);
  assert.ok(zip.length < 25000000);
  assert.ok(html.includes((zip.length/1e6).toFixed(2) + ' MB'));
  const files = unpack(zip);
  assert.equal(files.size, assets.length + 4);
  for (const name of ['captions.csv','facts.txt','credits-and-usage.txt','contact.txt']) assert.ok(files.has(name));
  const captions = files.get('captions.csv').toString();
  assert.deepEqual(assets.map(a=>a.id), Object.keys(source.assets));
  assert.equal(readdirSync(new URL('../' + dir, import.meta.url)).length, 2 * assets.length + 2);
  for (const a of assets) {
    const original = read(a.source);
    assert.equal(a.source, dir + a.filename);
    assert.equal(a.bytes, original.length);
    assert.equal(original.readUInt32BE(16), a.width);
    assert.equal(original.readUInt32BE(20), a.height);
    assert.equal(createHash('sha256').update(original).digest('hex'), a.sha256);
    assert.equal(a.sha256, source.assets[a.id].sha256);
    assert.ok(files.get(a.filename).equals(original));
    assert.ok(captions.includes(a.sha256) && captions.includes(a.caption.replaceAll('"','""')));
    assert.ok(html.includes('download href="' + a.source + '"'));
    assert.ok(html.includes('src="' + a.preview + '"'));
    assert.ok(a.alt && a.credit && a.rights && a.captureDate);
  }
});

test('one shared facts table, with languages for both platforms', () => {
  assert.equal(html.match(/<table\b/g)?.length, 1);
  assert.ok(html.includes(source.facts.Languages));
  assert.match(source.facts.Languages, /Bengali.*Portuguese.*Simplified Chinese/);
});

test('company press contact is consistent in the page and downloads', () => {
  const files = unpack(read(archive));
  assert.equal(files.get('contact.txt').toString(), 'Quiet Sky LLC press inquiries\nsupport@getquietsky.app');
  for (const file of ['facts.txt', 'credits-and-usage.txt', 'contact.txt']) {
    assert.ok(files.get(file).toString().includes('Quiet Sky LLC'));
  }
  assert.ok(html.includes(source.copy.short));
  assert.ok(html.includes(source.copy.full));
});

test('Brand leads the gallery and only Brand starts expanded', () => {
  const sections = [...html.matchAll(/<details class="collection" id="([^"]+)"( open)?>/g)];
  assert.deepEqual(sections.map(m => m[1]), ['brand','android','iphone','store']);
  assert.deepEqual(sections.filter(m => m[2]).map(m => m[1]), ['brand']);
  assert.ok(html.includes('href="#widget-sunset"'));
  for (const id of ['widget-sunset', 'widget-rain']) {
    assert.ok(assets.some(a => a.id === id && a.width === a.height));
  }
});

test('press facts omit volatile release details', () => {
  assert.ok(!Object.hasOwn(source.facts, 'Release'));
  assert.doesNotMatch(html, /<th[^>]*>Release<|Google Play listing updated/i);
  assert.doesNotMatch(unpack(read(archive)).get('facts.txt').toString(), /^Release:/m);
});

test('brand downloads are finished marks and compositions only', () => {
  const brand = assets.filter(asset => asset.platform === 'Brand').map(asset => asset.id);
  assert.deepEqual(brand.sort(), ['icon', 'lead', 'social', 'wordmark-dark', 'wordmark-light']);
  assert.doesNotMatch(html, /download href="[^"]*(?:gradient|background|clear-day-vibrant|sunset-great-vibrant|rain-vibrant)/i);
});

test('the press footer matches Home with product links pointing back to Home', () => {
  const footer = page => page.match(/<footer[\s\S]*?<\/footer>/)[0];
  const home = read('index.html').toString();
  assert.equal(footer(html), footer(home).replaceAll('href="#', 'href="/#'));
  assert.match(footer(html), /No cookies\. No tracking\. Of course\./);
  for (const name of ['index.html','Story.html','Terms.html','Privacy.html','press.html']) {
    assert.equal(footer(read(name).toString()).split('href="/press"').length, 2, name);
  }
});
