// 生图后端到底认不认「指定尺寸」。这里只做判断，不发请求。
//
// 判断依据（按优先级）：
//   1. 本地接口在跑 → 尺寸由本机画图脚本决定，插件的 size 只是透传
//   2. 否则看配置里的 provider：MiniMax / OpenAI / 自定义都有 size 字段
//   3. 都判断不了就老实说「未知」，让实测结果说话

import { DEFAULT_ALIGN, DEFAULT_MAX_PIXELS, MAX_SIDE, MIN_SIDE, ratioDrift } from './sizes.mjs'

// 本机画图脚本的几条链路。只列会影响尺寸判断的，别的按「未知」处理。
export const LOCAL_ENGINES = {
  lin: { honorsSize: false, fixed: '832x1216', note: 'lin 链路起稿尺寸写死在脚本里（LIN_BASE_W/H），传进来的 size 会被忽略' },
  lin2: { honorsSize: false, fixed: '832x1216', note: 'lin2 是 lin 的冻结快照，尺寸同样写在脚本里' },
  moss1080: { honorsSize: false, fixed: '1080x1920', note: 'moss1080 走固定画幅' },
  pro1080: { honorsSize: false, fixed: '1080x1920', note: 'pro1080 走固定画幅' },
  k2: { honorsSize: true, note: 'Krea2 链路按传入尺寸起稿' },
  qwen: { honorsSize: true, note: '千问链路按传入尺寸起稿' },
  ny: { honorsSize: true, note: '按传入尺寸起稿' },
  yn: { honorsSize: true, note: '按传入尺寸起稿' },
}

/** 比例容差：超过 2% 就算后端没照做。 */
export const DRIFT_TOLERANCE = 0.02

/**
 * @param {{ config?: object, localActive?: boolean, engine?: string }} input
 * @returns {{ kind: string, label: string, honorsSize: boolean | null, note: string, limits: object }}
 */
export function resolveBackend({ config = {}, localActive = false, engine = '' } = {}) {
  const imageGen = config?.imageGen || {}
  const limits = { minSide: MIN_SIDE, maxSide: MAX_SIDE, align: DEFAULT_ALIGN, maxPixels: DEFAULT_MAX_PIXELS }
  if (localActive) {
    const known = LOCAL_ENGINES[String(engine || '').trim()]
    if (known) {
      return {
        kind: 'local',
        label: `本地接口（${engine}）`,
        honorsSize: known.honorsSize,
        note: known.note + (known.fixed ? `，实际固定 ${known.fixed}` : ''),
        limits: { ...limits, ...(known.honorsSize ? {} : { fixed: known.fixed }) },
      }
    }
    return {
      kind: 'local',
      label: '本地接口',
      honorsSize: null,
      note: '本地接口接管了出图：尺寸由本机画图脚本决定。lin / lin2 / moss1080 / pro1080 这几条链路会忽略传入尺寸，k2 / qwen / ny / yn 会照做；拿不准就跑一次实测。',
      limits,
    }
  }
  const provider = String(imageGen.provider || '').trim()
  if (provider === 'minimax') {
    return {
      kind: 'remote',
      label: 'MiniMax H3',
      honorsSize: true,
      note: '接受 WxH 或比例，面积档 1K / 2K / 4K；一次最多 10 张',
      limits: { ...limits, align: 8 },
    }
  }
  if (provider === 'openai' || provider === 'custom' || provider === 'codex') {
    return {
      kind: 'remote',
      label: provider === 'codex' ? 'Codex 生图' : provider === 'openai' ? 'OpenAI 格式接口' : '自定义接口',
      honorsSize: true,
      note: '请求里带 size 字段；具体上限看对方接口，被拒时它会去掉 size 再发一次',
      limits: { ...limits, align: 8 },
    }
  }
  return {
    kind: 'unknown',
    label: '生图后端',
    honorsSize: null,
    note: '判断不出当前接法支不支持指定尺寸，跑一次实测最快',
    limits,
  }
}

/**
 * 拿请求尺寸和实际出图尺寸比一比。
 * @returns {{ ok: boolean, drift: number, note: string }}
 */
export function judgeResult({ requested, actual }) {
  if (!requested) return { ok: false, drift: 1, note: '没有请求尺寸' }
  if (!actual) return { ok: false, drift: 1, note: '读不出返回图的宽高，没法判断后端有没有照做' }
  const drift = ratioDrift(requested, actual)
  if (drift <= DRIFT_TOLERANCE) {
    const same = requested.width === actual.width && requested.height === actual.height
    return { ok: true, drift, note: same ? '' : `比例对上了，实际 ${actual.width}x${actual.height}` }
  }
  return {
    ok: false,
    drift,
    note: `后端没照做：要的是 ${requested.width}x${requested.height}，出来是 ${actual.width}x${actual.height}（比例差 ${Math.round(drift * 100)}%）`,
  }
}

/** 一条能直接发给人的能力说明。 */
export function describeBackend(backend) {
  const support =
    backend.honorsSize === true
      ? '支持指定尺寸，会按传入的 WxH 出图'
      : backend.honorsSize === false
        ? '不支持指定尺寸，会按它自己的固定画幅出图'
        : '不确定支不支持指定尺寸，用实测确认'
  return [
    `当前接法：${backend.label}`,
    support,
    `可用范围：短边 ≥ ${backend.limits.minSide}、长边 ≤ ${backend.limits.maxSide}、边长按 ${backend.limits.align} 对齐、总像素 ≤ ${(backend.limits.maxPixels / 1_000_000).toFixed(1)} MP`,
    backend.note,
  ].filter(Boolean).join('\n')
}
