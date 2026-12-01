import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_MAX_CHARS,
  describePreset,
  ensureDir,
  listPresets,
  presetPath,
  readPreset,
  removePreset,
  renderContext,
  resolveDir,
  sanitizeName,
  truncate,
  writePreset,
} from '../lib/presets.mjs'

const temp = async (fn) => {
  const dir = await mkdtemp(join(tmpdir(), 'draw-presets-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('sanitizeName 去掉 .md 后缀', () => {
  assert.equal(sanitizeName('壁纸画法.md'), '壁纸画法')
  assert.equal(sanitizeName('  wall-style.md '), 'wall-style')
  assert.equal(sanitizeName('林_画法2'), '林_画法2')
})

test('sanitizeName 拒绝路径和怪名字', () => {
  assert.equal(sanitizeName(''), null)
  assert.equal(sanitizeName('..'), null)
  assert.equal(sanitizeName('../etc/passwd'), null)
  assert.equal(sanitizeName('a/b'), null)
  assert.equal(sanitizeName('a\\b'), null)
  assert.equal(sanitizeName('.hidden'), null)
  assert.equal(sanitizeName('x'.repeat(41)), null)
  assert.equal(sanitizeName('有 空格'), null)
})

test('presetPath 拼接并拦掉非法名', () => {
  assert.equal(presetPath('F:/x', '壁纸画法'), join('F:/x', '壁纸画法.md'))
  assert.equal(presetPath('F:/x', '../逃逸'), null)
})

test('resolveDir：留空走模块数据目录，填了就用填的', () => {
  assert.equal(resolveDir('F:/data'), join('F:/data', 'presets'))
  assert.equal(resolveDir('F:/data', 'D:/我的预设'), 'D:/我的预设')
  assert.equal(resolveDir('F:/data', '   '), join('F:/data', 'presets'))
})

test('存 → 列 → 读 → 删 走一圈', async () => {
  await temp(async (dir) => {
    const r = await writePreset(dir, '壁纸画法', '先定比例，再压前景。')
    assert.equal(r.ok, true)
    assert.ok(r.bytes > 0)

    const list = await listPresets(dir)
    assert.equal(list.length, 1)
    assert.equal(list[0].name, '壁纸画法')

    assert.equal(await readPreset(dir, '壁纸画法'), '先定比例，再压前景。\n')

    assert.equal(await removePreset(dir, '壁纸画法'), true)
    assert.equal((await listPresets(dir)).length, 0)
    assert.equal(await readPreset(dir, '壁纸画法'), null)
  })
})

test('写入会 trim 并统一换行', async () => {
  await temp(async (dir) => {
    await writePreset(dir, 'demo', '  第一行\r\n第二行  ')
    assert.equal(await readFile(join(dir, 'demo.md'), 'utf8'), '第一行\n第二行\n')
  })
})

test('空内容和超长内容被拒', async () => {
  await temp(async (dir) => {
    assert.equal((await writePreset(dir, 'x', '   ')).ok, false)
    const huge = 'a'.repeat(300 * 1024)
    const r = await writePreset(dir, 'x', huge)
    assert.equal(r.ok, false)
    assert.match(r.message, /上限/)
  })
})

test('列表忽略非 md 和非法文件名', async () => {
  await temp(async (dir) => {
    await ensureDir(dir)
    await writePreset(dir, 'good', 'ok')
    await writePreset(dir, 'a'.repeat(50) + '.md', 'ignored').catch(() => {})
    assert.deepEqual((await listPresets(dir)).map((x) => x.name), ['good'])
  })
})

test('目录不存在时列表给空数组，不抛错', async () => {
  assert.deepEqual(await listPresets(join(tmpdir(), 'definitely-not-here-' + Date.now())), [])
})

test('truncate 超长才截，并留一句说明', () => {
  assert.equal(truncate('短', 10), '短')
  const long = truncate('x'.repeat(100), 10)
  assert.ok(long.startsWith('x'.repeat(10)))
  assert.match(long, /预设太长/)
})

test('renderContext 带名字和约束，空内容给空串', () => {
  const text = renderContext({ name: '壁纸画法', text: '先定比例。', maxChars: 100 })
  assert.match(text, /【画风预设：壁纸画法】/)
  assert.match(text, /按它来/)
  assert.match(text, /先定比例。/)
  assert.equal(renderContext({ name: 'x', text: '   ' }), '')
})

test('renderContext 会按上限截断', () => {
  const text = renderContext({ name: 'x', text: 'y'.repeat(500), maxChars: 50 })
  assert.match(text, /预设太长/)
})

test('describePreset 给人看的体积', () => {
  assert.equal(describePreset({ name: 'a', size: 2048 }), 'a（2.0 KB）')
  assert.equal(describePreset({ name: 'b', size: 40 }), 'b（40 B）')
})

test('默认上限是 4000 字', () => {
  assert.equal(DEFAULT_MAX_CHARS, 4000)
})
