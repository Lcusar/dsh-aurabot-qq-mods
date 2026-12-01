import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeBackend, judgeResult, resolveBackend } from '../lib/backends.mjs'
import { imageSizeOf } from '../lib/dims.mjs'

test('本地接口在跑时，honorsSize 未知但不瞎猜', () => {
  const backend = resolveBackend({ config: { imageGen: { provider: 'custom' } }, localActive: true })
  assert.equal(backend.kind, 'local')
  assert.equal(backend.honorsSize, null)
  assert.match(backend.note, /lin/)
})

test('已知链路直接给结论', () => {
  const lin = resolveBackend({ localActive: true, engine: 'lin' })
  assert.equal(lin.honorsSize, false)
  assert.match(lin.note, /832x1216/)

  const k2 = resolveBackend({ localActive: true, engine: 'k2' })
  assert.equal(k2.honorsSize, true)
})

test('远端接法按 provider 判断', () => {
  assert.equal(resolveBackend({ config: { imageGen: { provider: 'minimax' } } }).honorsSize, true)
  assert.equal(resolveBackend({ config: { imageGen: { provider: 'openai' } } }).honorsSize, true)
  assert.equal(resolveBackend({ config: {} }).kind, 'unknown')
})

test('judgeResult 比例对上就算过', () => {
  const ok = judgeResult({ requested: { width: 2560, height: 1600 }, actual: { width: 2560, height: 1600 } })
  assert.equal(ok.ok, true)
  assert.equal(ok.note, '')

  const resized = judgeResult({ requested: { width: 2560, height: 1600 }, actual: { width: 1600, height: 1000 } })
  assert.equal(resized.ok, true, '缩小了但比例没变，算过')
  assert.match(resized.note, /实际 1600x1000/)
})

test('judgeResult 比例跑偏要报出来', () => {
  const bad = judgeResult({ requested: { width: 2560, height: 1600 }, actual: { width: 1024, height: 1024 } })
  assert.equal(bad.ok, false)
  assert.match(bad.note, /后端没照做/)
  assert.match(bad.note, /2560x1600/)
  assert.match(bad.note, /1024x1024/)
})

test('judgeResult 读不出尺寸时如实说', () => {
  const unknown = judgeResult({ requested: { width: 1024, height: 1024 }, actual: null })
  assert.equal(unknown.ok, false)
  assert.match(unknown.note, /读不出/)
})

test('describeBackend 三种状态都能说清', () => {
  assert.match(describeBackend(resolveBackend({ localActive: true, engine: 'lin' })), /不支持指定尺寸/)
  assert.match(describeBackend(resolveBackend({ localActive: true, engine: 'k2' })), /支持指定尺寸/)
  assert.match(describeBackend(resolveBackend({ config: {} })), /不确定/)
})

// 一张 4x2 的 PNG 头（只用来验尺寸解析，不用真解码）
function pngHeader(width, height) {
  const buf = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

test('imageSizeOf 读 PNG 宽高', () => {
  assert.deepEqual(imageSizeOf(pngHeader(2560, 1600)), { width: 2560, height: 1600, format: 'png' })
})

test('imageSizeOf 读 JPEG 宽高', () => {
  // SOI + APP0(长度 16 占位) + SOF0(高 1600 宽 2560)
  const buf = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x06, 0x40, 0x0a, 0x00, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]),
  ])
  assert.deepEqual(imageSizeOf(buf), { width: 2560, height: 1600, format: 'jpeg' })
})

test('imageSizeOf 认不出就给 null，不抛错', () => {
  assert.equal(imageSizeOf(Buffer.from('not an image at all')), null)
  assert.equal(imageSizeOf(Buffer.alloc(0)), null)
  assert.equal(imageSizeOf(null), null)
})
