/** @type {import('../aurabot').AurabotModule} */
// 指定尺寸出图：把「我要 2560x1600 / 16:10」翻译成后端认的尺寸，
// 后端不认就当场说清楚，不再悄悄按它自己的 4:3 出图。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describeSize, fitToBudget, parseRatio, parseSize, sizeForRatio, snapSize, DEFAULT_ALIGN, DEFAULT_MAX_PIXELS } from './lib/sizes.mjs'
import { imageSizeOf } from './lib/dims.mjs'
import { describeBackend, judgeResult, resolveBackend } from './lib/backends.mjs'

const SIZE_HELP = '尺寸写 2560x1600 这种；比例写 16:10、3:4、竖图、wide 这种。两个都不写就按面板里的默认比例。'

export default {
  id: 'image-size',
  name: '指定尺寸出图',
  version: '1.0.0',
  api: 1,
  description: '按指定分辨率和比例出图：先报告当前生图后端支持的尺寸范围，后端不认就直说，不再把图悄悄压成别的比例。',
  defaults: {
    ratio: 'auto',
    maxPixels: DEFAULT_MAX_PIXELS,
    align: DEFAULT_ALIGN,
    overflow: 'shrink',
  },
  settings: [
    { key: 'ratio', label: '默认比例', type: 'select', options: [
      { value: 'auto', label: '不指定（交给插件原本的构图设置）' },
      { value: '1:1', label: '1:1 方图' },
      { value: '3:4', label: '3:4 竖图' },
      { value: '4:3', label: '4:3 横图' },
      { value: '16:9', label: '16:9 宽屏' },
      { value: '16:10', label: '16:10 横幅' },
      { value: '9:16', label: '9:16 手机竖屏' },
    ], hint: '只写「画张图」、没提尺寸时按这个比例算。auto 就不改插件的默认构图。' },
    { key: 'maxPixels', label: '像素上限', type: 'number', min: 262144, max: 67108864, step: 65536, hint: '超过就按下面的策略处理。默认 16777216（4096×4096）。' },
    { key: 'align', label: '边长对齐', type: 'number', min: 8, max: 256, step: 8, hint: '宽高都取这个数的整数倍，多数后端要 8 或 64 的倍数。' },
    { key: 'overflow', label: '超上限时', type: 'select', options: [
      { value: 'shrink', label: '等比缩小到上限以内' },
      { value: 'reject', label: '直接拒绝，让她说明原因' },
    ], hint: 'shrink 会保住比例但变小；reject 不画，只回一句为什么。' },
  ],
  tab: 'imagegen',

  setup(api) {
    const settings = () => {
      const s = api.settings() || {}
      return {
        ratio: String(s.ratio || 'auto'),
        maxPixels: Number(s.maxPixels) > 0 ? Number(s.maxPixels) : DEFAULT_MAX_PIXELS,
        align: Number(s.align) >= 8 ? Number(s.align) : DEFAULT_ALIGN,
        overflow: s.overflow === 'reject' ? 'reject' : 'shrink',
      }
    }

    // 后端判断只看配置和本地接口状态，不发请求
    const backendNow = () => {
      let localActive = false
      try {
        localActive = Boolean(api.core?.local?.active?.('image'))
      } catch (error) {
        localActive = false
      }
      return resolveBackend({ config: api.config(), localActive })
    }

    const lastPath = () => join(api.dataDir(), 'last.json')
    const readLast = () => {
      try {
        return JSON.parse(readFileSync(lastPath(), 'utf8'))
      } catch (error) {
        return null
      }
    }
    const saveLast = (record) => {
      try {
        mkdirSync(api.dataDir(), { recursive: true })
        writeFileSync(lastPath(), JSON.stringify(record, null, 2))
      } catch (error) {
        api.log.warn(`记录实测尺寸失败：${error.message}`)
      }
    }

    /** 把一次请求变成要传给后端的 size。返回 { ok, size, label, message }。 */
    const prepare = ({ size, ratio }) => {
      const s = settings()
      const direct = parseSize(size)
      if (size && !direct && !parseRatio(size) && !parseRatio(ratio)) {
        return { ok: false, message: `没看懂这个尺寸：${size}。${SIZE_HELP}` }
      }
      if (direct) {
        const over = direct.width * direct.height > s.maxPixels
        if (over && s.overflow === 'reject') {
          return { ok: false, message: `${direct.width}x${direct.height} 超过像素上限 ${s.maxPixels}，按设置不画。要画就把上限调高，或者给个小一点的尺寸。` }
        }
        return { ok: true, size: fitToBudget(snapSize(direct, s.align), s.maxPixels, s.align), label: `${direct.width}x${direct.height}` }
      }
      const pair =
        parseRatio(size) ||
        parseRatio(ratio) ||
        (s.ratio !== 'auto' ? parseRatio(s.ratio) : null)
      if (!pair) return { ok: true, size: null, label: '' }
      return { ok: true, size: sizeForRatio(pair, { maxPixels: s.maxPixels, align: s.align }), label: `${pair[0]}:${pair[1]}` }
    }

    const capabilitiesText = () => {
      const backend = backendNow()
      const last = readLast()
      const lines = [describeBackend(backend)]
      if (last?.actual) {
        const when = new Date(last.at || Date.now()).toLocaleString('zh-CN', { hour12: false })
        lines.push(`最近一次实测：要 ${last.requested?.width}x${last.requested?.height}，实得 ${last.actual.width}x${last.actual.height}（${when}）`)
      } else {
        lines.push('还没有实测过：画一张就知道它到底照不照做。')
      }
      return lines.join('\n')
    }

    /** 真正画一张。 */
    const draw = async ({ chat, prompt, size, ratio }) => {
      const text = String(prompt || '').trim()
      if (!text) return { ok: false, message: '没给画面描述，不知道画什么。' }
      const plan = prepare({ size, ratio })
      if (!plan.ok) return { ok: false, message: plan.message }

      const backend = backendNow()
      if (backend.honorsSize === false) {
        return { ok: false, message: `${backend.label} 不支持指定尺寸：${backend.note}。要按尺寸出图，得换一条按传入尺寸起稿的链路，或者用本机脚本改起稿尺寸。` }
      }

      const gen = api.lazy('imagegen')
      if (!gen?.generate) return { ok: false, message: '生图模块没在跑，画不了。' }
      if (typeof gen.enabled === 'function' && !gen.enabled()) {
        return { ok: false, message: gen.notReadyReason?.() || '生图还没配置好。' }
      }

      const target = plan.size
      let buf
      try {
        buf = await gen.generate(text, target ? { size: `${target.width}x${target.height}` } : {})
      } catch (error) {
        return { ok: false, message: `画失败了：${error?.message || error}` }
      }
      if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, message: '生图接口没有返回图片。' }

      const actual = imageSizeOf(buf)
      const verdict = target ? judgeResult({ requested: target, actual }) : { ok: true, note: '' }

      let file = ''
      try {
        const dir = api.dataDir('draws')
        mkdirSync(dir, { recursive: true })
        file = join(dir, `sized-${Date.now()}.${actual?.format || 'png'}`)
        writeFileSync(file, buf)
        await api.sendImage(chat.chatId, file)
      } catch (error) {
        return { ok: false, message: `图出来了但没发出去：${error?.message || error}` }
      }

      if (target && actual) {
        saveLast({ requested: target, actual, backend: backend.label, at: Date.now(), file })
      }

      const lines = []
      lines.push(actual ? `画好了，${describeSize(actual)}。` : '画好了。')
      if (target && plan.label) lines.push(`按 ${plan.label} 算成了 ${target.width}x${target.height}。`)
      if (!verdict.ok && verdict.note) lines.push(verdict.note)
      if (verdict.ok && verdict.note) lines.push(verdict.note)
      return { ok: true, message: lines.join('\n') }
    }

    // 面板之外的入口：主人查一次能力，或者直接下令画一张指定尺寸的
    api.command({
      name: '尺寸',
      aliases: ['capabilities', 'image-size'],
      desc: '看当前生图后端支持哪些尺寸和比例，以及上次实测结果',
      run: async () => capabilitiesText(),
    })

    api.command({
      name: '画',
      aliases: ['draw-at'],
      desc: '按指定尺寸画一张：/画 2560x1600 画面描述（不写尺寸就用面板默认比例）',
      run: async (arg, msg) => {
        const text = String(arg || '').trim()
        if (!text) return `用法：/画 <尺寸或比例> <画面描述>。${SIZE_HELP}`
        const [head, ...rest] = text.split(/\s+/u)
        const looksLikeSize = Boolean(parseSize(head) || parseRatio(head))
        const prompt = looksLikeSize ? rest.join(' ') : text
        if (!prompt) return `光有尺寸没有画面。${SIZE_HELP}`
        const result = await draw({
          chat: { chatId: msg.chatId, kind: msg.chatId.startsWith('group:') ? 'group' : 'private' },
          prompt,
          size: looksLikeSize ? head : '',
        })
        return result.message
      },
    })

    // 她自己在聊天里决定要不要画的时候用这两个工具
    api.tool(({ chat }) => {
      if (!chat || chat.kind === 'system') return []
      return [
        api.defineTool({
          name: 'image_size_capabilities',
          description: '看当前生图后端支不支持指定分辨率和比例、范围是多少。对方问「能不能出 2560x1600」「支持什么尺寸」时用。',
          properties: {},
          execute: async () => ({ ok: true, message: capabilitiesText() }),
        }),
        api.defineTool({
          name: 'draw_sized',
          description: '按指定分辨率和比例画一张图发到当前聊天。对方给了明确尺寸或比例（2560x1600、16:10、竖图）时用这个，别用普通的画图工具。',
          properties: {
            prompt: { type: 'string', description: '画面描述，越具体越好' },
            size: { type: 'string', description: '分辨率，例如 2560x1600；不传就按 ratio 或面板默认比例' },
            ratio: { type: 'string', description: '比例，例如 16:10、3:4、竖图、wide；size 也认比例词' },
          },
          required: ['prompt'],
          execute: async ({ prompt, size, ratio }) => draw({ chat, prompt, size, ratio }),
        }),
      ]
    })

    api.rule((kind) => {
      if (kind !== 'private' && kind !== 'social') return ''
      return '对方明确要了分辨率或比例（2560x1600、16:10、竖图、横幅）时用 draw_sized，别用普通画图工具；拿不准后端支不支持就先调 image_size_capabilities。'
    })

    api.log.info('指定尺寸出图已就绪：/尺寸 看范围，/画 2560x1600 描述 直接画')
  },
}
