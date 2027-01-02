import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { forget, parse, prompt, transcripts } from './point.mjs';

const module = {};
runInNewContext(readFileSync(new URL('gui/point.js', import.meta.url), 'utf8'), { module });
const { layout } = module.exports;
const size = { w: 1568, h: 1018 }, rect = { x: -1512, y: 100, w: 1512, h: 982 };

test('a reply becomes a box on the display it was asked about', () => {
  const k = 1512 / 1568;
  const { label, box } = parse('Here:\n```json\n{"box":[0,0,784,509],"label":" Click\\n Play "}\n```', size, rect);
  assert.equal(label, 'Click Play');
  assert.deepEqual([box.x, box.y, box.w, box.h].map(Math.round), [-1512, 100, 756, 491]);
  assert.ok(Math.abs(box.w - 784 * k) < 0.01);
  assert.deepEqual(parse('{"box":null,"label":"Open the File menu"}', size, rect), { label: 'Open the File menu', box: null });
  assert.match(prompt('mute Keys', size), /1568 by 1018[\s\S]*mute Keys/);
});

test('unusable replies are errors, never a wrong ring', () => {
  for (const box of ['[1,2,3]', '[5,5,5,9]', '[9,5,2,9]', '[0,0,1569,10]', '[-1,0,5,5]', '["1",2,3,4]']) {
    assert.throws(() => parse(`{"box":${box},"label":"x"}`, size, rect), /outside the screen/);
  }
  for (const text of ['', 'no json', '{"box":[1,2,3,4]}', '{"box":']) assert.throws(() => parse(text, size, rect), /did not answer/);
});

test('the pig and bubble stay on the display and never cover the control', () => {
  const area = { x: 0, y: 33, w: 1512, h: 870 }, pig = { w: 120, h: 154 };
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  let stood = 0, total = 0;
  for (const [w, h] of [[20, 16], [60, 22], [400, 30]]) {
    for (let x = 0; x <= 1512 - w; x += 84) for (let y = 0; y <= 982 - h; y += 46) {
      const box = { x, y, w, h }, m = layout(box, area, pig);
      total++;
      assert.ok(!hits(m.bubble, box), `bubble over ${JSON.stringify(box)}`);
      assert.ok(m.window.y >= area.y, 'macOS would move this window');
      assert.ok(m.arrow ? y + h / 2 < area.y && Math.abs(m.arrow.x + m.arrow.w / 2 - x - w / 2) <= 12 : m.ring.y + m.ring.h >= y + h);
      assert.ok(m.bubble.x >= 0 && m.bubble.x + m.bubble.w <= 1512 && m.bubble.y >= area.y && m.bubble.y + m.bubble.h <= area.y + area.h);
      if (!m.pig) continue;
      stood++;
      const p = { ...m.pig, ...pig };
      assert.ok(!hits(p, box) && !hits(p, m.bubble));
      assert.ok(p.x >= 0 && p.x + p.w <= 1512 && p.y >= area.y && p.y + p.h <= area.y + area.h);
    }
  }
  assert.ok(stood / total > 0.95, `${stood} of ${total}`);
});

test('forgetting a screenshot deletes only the transcripts of its own folder', async t => {
  const root = mkdtempSync(join(tmpdir(), 'pet-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mine = transcripts('/Users/a/.local/share/opencode/pet-point', root), other = transcripts('/Users/a/.local/share/opencode/pet', root);
  assert.ok(mine.endsWith('-Users-a--local-share-opencode-pet-point'));
  for (const dir of [mine, other]) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'x.jsonl'), 'image'); }
  await forget('/Users/a/.local/share/opencode/pet-point', root);
  assert.deepEqual([existsSync(mine), existsSync(other)], [false, true]);
});
