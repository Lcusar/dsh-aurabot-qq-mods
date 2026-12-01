// 尺寸和比例的解析、换算。不做 IO，不碰 api，纯函数，方便单测。

export const MIN_SIDE = 256
export const MAX_SIDE = 8192
export const DEFAULT_ALIGN = 64
// 4096×4096，和插件 SIZE_OPTIONS 里最大的那档对齐
export const DEFAULT_MAX_PIXELS = 16_777_216

// 聊天里说「竖图」「横幅」时的默认比例。跟插件的 shape 保持一致，免得同一个词算出两个尺寸。
const RATIO_WORDS = new Map([
  ['方', [1, 1]],
  ['方图', [1, 1]],
  ['正方形', [1, 1]],
  ['square', [1, 1]],
  ['竖', [3, 4]],
  ['竖图', [3, 4]],
  ['竖向', [3, 4]],
  ['portrait', [3, 4]],
  ['横', [4, 3]],
  ['横图', [4, 3]],
  ['landscape', [4, 3]],
  ['宽屏', [16, 9]],
  ['wide', [16, 9]],
  ['壁纸', [16, 9]],
])

/** 「2560x1600」「2560×1600」「2560 * 1600」→ { width, height }；不合法给 null。 */
export function parseSize(input) {
  const m = /^\s*(\d{3,4})\s*[x×*＊]\s*(\d{3,4})\s*$/u.exec(String(input ?? '').toLowerCase())
  if (!m) return null
  const width = Number(m[1])
  const height = Number(m[2])
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  if (width < MIN_SIDE || height < MIN_SIDE || width > MAX_SIDE || height > MAX_SIDE) return null
  return { width, height }
}

/** 「16:10」「16：10」「竖图」「wide」→ [宽比, 高比]；认不出给 null。 */
export function parseRatio(input) {
  const text = String(input ?? '').trim().toLowerCase().replace(/[：]/gu, ':')
  if (!text) return null
  if (RATIO_WORDS.has(text)) return RATIO_WORDS.get(text)
  const m = /^(\d{1,2}):(\d{1,2})$/u.exec(text)
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!w || !h || w > 32 || h > 32) return null
  return [w, h]
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a)

/** 2560x1600 → '8:5'；1600x2560 → '5:8'。 */
export function ratioOf({ width, height }) {
  const d = gcd(width, height) || 1
  return `${width / d}:${height / d}`
}

/** 边长吸到 align 的整数倍，至少 align。 */
export function snapSize({ width, height }, align = DEFAULT_ALIGN) {
  const step = Math.max(8, Math.round(align) || DEFAULT_ALIGN)
  const snap = (n) => Math.max(step, Math.round(n / step) * step)
  return { width: snap(width), height: snap(height) }
}

/** 超过像素预算就等比缩到预算以内（缩完仍然对齐）。 */
export function fitToBudget(size, maxPixels = DEFAULT_MAX_PIXELS, align = DEFAULT_ALIGN) {
  const budget = Number(maxPixels) > 0 ? Number(maxPixels) : DEFAULT_MAX_PIXELS
  if (size.width * size.height <= budget) return size
  const scale = Math.sqrt(budget / (size.width * size.height))
  return snapSize({ width: size.width * scale, height: size.height * scale }, align)
}

/**
 * 按比例算一个具体尺寸：先吃满像素预算，再对齐，再保证不超预算。
 * 16:10 + 4MP → 2560x1600 这一档。
 */
export function sizeForRatio(pair, { maxPixels = DEFAULT_MAX_PIXELS, align = DEFAULT_ALIGN } = {}) {
  const [rw, rh] = Array.isArray(pair) ? pair : [1, 1]
  const step = Math.max(8, Math.round(align) || DEFAULT_ALIGN)
  const budget = Number(maxPixels) > 0 ? Number(maxPixels) : DEFAULT_MAX_PIXELS
  // 面积 = w * h = w² * rh / rw，所以 w = √(budget * rw / rh)
  let width = Math.sqrt((budget * rw) / rh)
  width = Math.max(step, Math.floor(width / step) * step)
  let height = Math.max(step, Math.round(((width * rh) / rw) / step) * step)
  while (width * height > budget && width > step && height > step) {
    width -= step
    height = Math.max(step, Math.round(((width * rh) / rw) / step) * step)
  }
  const clamp = (n) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, n))
  return { width: clamp(width), height: clamp(height) }
}

/** 给人和模型看的一句话：2560x1600（8:5 · 4.1 MP）。 */
export function describeSize({ width, height }) {
  const mp = (width * height) / 1_000_000
  const rounded = mp >= 10 ? mp.toFixed(0) : mp.toFixed(1)
  return `${width}x${height}（${ratioOf({ width, height })} · ${rounded} MP）`
}

/** 比例差多少：返回两个比例的相对偏差，0 表示完全一致。 */
export function ratioDrift(requested, actual) {
  const a = requested.width / requested.height
  const b = actual.width / actual.height
  return Math.abs(a - b) / Math.max(a, b)
}
