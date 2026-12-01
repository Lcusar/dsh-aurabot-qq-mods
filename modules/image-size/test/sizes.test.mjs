import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_MAX_PIXELS,
  MIN_SIDE,
  describeSize,
  fitToBudget,
  parseRatio,
  parseSize,
  ratioDrift,
  ratioOf,
  sizeForRatio,
  snapSize,
} from '../lib/sizes.mjs'

test('parseSize 认常见写法', () => {
  assert.deepEqual(parseSize('2560x1600'), { width: 2560, height: 1600 })
  assert.deepEqual(parseSize('2560×1600'), { width: 2560, height: 1600 })
  assert.deepEqual(parseSize(' 2560 * 1600 '), { width: 2560, height: 1600 })
  assert.deepEqual(parseSize('832X1216'), { width: 832, height: 1216 })
})

test('parseSize 拒绝不靠谱的值', () => {
  assert.equal(parseSize('2560x'), null)
  assert.equal(parseSize('axb'), null)
  assert.equal(parseSize(''), null)
  assert.equal(parseSize(null), null)
  assert.equal(parseSize('100x100'), null, '小于短边下限')
  assert.equal(parseSize('99999x100'), null, '超过长边上限')
})

test('parseRatio 认比例词和比例式', () => {
  assert.deepEqual(parseRatio('16:10'), [16, 10])
  assert.deepEqual(parseRatio('16：10'), [16, 10])
  assert.deepEqual(parseRatio('竖图'), [3, 4])
  assert.deepEqual(parseRatio('wide'), [16, 9])
  assert.deepEqual(parseRatio('壁纸'), [16, 9])
  assert.equal(parseRatio('2560x1600'), null, '尺寸不归它管')
  assert.equal(parseRatio(''), null)
})

test('ratioOf 化简比例', () => {
  assert.equal(ratioOf({ width: 2560, height: 1600 }), '8:5')
  assert.equal(ratioOf({ width: 1024, height: 1024 }), '1:1')
  assert.equal(ratioOf({ width: 1216, height: 832 }), '19:13')
})

test('snapSize 吸到对齐步长', () => {
  assert.deepEqual(snapSize({ width: 2559, height: 1599 }, 64), { width: 2560, height: 1600 })
  assert.deepEqual(snapSize({ width: 2500, height: 1500 }, 64), { width: 2496, height: 1472 })
  const tiny = snapSize({ width: 100, height: 100 }, 64)
  assert.equal(tiny.width % 64, 0)
  assert.equal(tiny.height % 64, 0)
  assert.ok(tiny.width >= 64 && tiny.width <= 128)
})

test('fitToBudget 超预算等比缩，不超就原样', () => {
  const small = { width: 1024, height: 1024 }
  assert.deepEqual(fitToBudget(small, DEFAULT_MAX_PIXELS, 64), small)
  const big = fitToBudget({ width: 8192, height: 4096 }, 8_000_000, 64)
  assert.ok(big.width * big.height <= 8_000_000)
  assert.ok(Math.abs(big.width / big.height - 2) < 0.05, '比例不能缩歪')
  assert.equal(big.width % 64, 0)
  assert.equal(big.height % 64, 0)
})

test('sizeForRatio 按比例给出对齐后的尺寸', () => {
  const wide = sizeForRatio([16, 10], { maxPixels: 4_194_304, align: 64 })
  assert.equal(wide.width % 64, 0)
  assert.equal(wide.height % 64, 0)
  assert.ok(wide.width * wide.height <= 4_194_304)
  assert.ok(Math.abs(wide.width / wide.height - 1.6) < 0.02, `16:10 出来的比例是 ${wide.width}x${wide.height}`)

  const tall = sizeForRatio([3, 4], { maxPixels: 4_194_304, align: 64 })
  assert.ok(tall.height > tall.width)
  assert.ok(Math.abs(tall.width / tall.height - 0.75) < 0.02)
})

test('sizeForRatio 不会掉到短边下限以下', () => {
  const tiny = sizeForRatio([1, 1], { maxPixels: 1000, align: 64 })
  assert.ok(tiny.width >= MIN_SIDE && tiny.height >= MIN_SIDE)
})

test('describeSize 是人话', () => {
  assert.equal(describeSize({ width: 2560, height: 1600 }), '2560x1600（8:5 · 4.1 MP）')
  assert.equal(describeSize({ width: 1024, height: 1024 }), '1024x1024（1:1 · 1.0 MP）')
})

test('ratioDrift 判断跑没跑偏', () => {
  assert.equal(ratioDrift({ width: 2560, height: 1600 }, { width: 2560, height: 1600 }), 0)
  assert.ok(ratioDrift({ width: 2560, height: 1600 }, { width: 1024, height: 1024 }) > 0.2)
  assert.ok(ratioDrift({ width: 1024, height: 1536 }, { width: 1024, height: 1536 }) === 0)
})
