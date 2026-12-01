/** @type {import('../aurabot').AurabotModule} */
// 画风预设：把「壁纸画法.md」这种固定画法存成文件，下次一句「按壁纸的画法画」就能复用。
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_MAX_CHARS,
  describePreset,
  ensureDir,
  listPresets,
  readPreset,
  removePreset,
  renderContext,
  resolveDir,
  sanitizeName,
  writePreset,
} from './lib/presets.mjs'

const USAGE = [
  '用法：',
  '/预设            看有哪些预设',
  '/预设 看 <名字>   看内容',
  '/预设 存 <名字> <正文>   存或覆盖（正文也能从引用消息里取）',
  '/预设 用 <名字>   设为当前画风，之后每轮都会带上',
  '/预设 停         取消当前画风',
  '/预设 删 <名字>   删掉',
].join('\n')

export default {
  id: 'draw-presets',
  name: '画风预设',
  version: '1.0.0',
  api: 1,
  description: '把固定画法（壁纸画法、角色画法这类）存成文件复用：设成当前预设后每轮自动带上，不用反复交代。',
  defaults: {
    enabled: true,
    dir: '',
    active: '',
    maxChars: DEFAULT_MAX_CHARS,
  },
  settings: [
    { key: 'enabled', label: '启用', type: 'switch', hint: '关掉就不往上下文里塞预设，命令和工具仍然可用。' },
    { key: 'dir', label: '预设目录', type: 'text', placeholder: '留空 = modules-data/draw-presets/presets', hint: '存 .md 的目录。填绝对路径可以复用别处的目录；留空用模块自己的数据目录。' },
    { key: 'active', label: '当前预设', type: 'text', hint: '一般不用手改，用 /预设 用 <名字> 设置。' },
    { key: 'maxChars', label: '注入上限', type: 'number', min: 500, max: 20000, step: 100, hint: '每轮最多带多少个字，超了会截断。默认 4000。' },
  ],
  tab: 'imagegen',

  setup(api) {
    const settings = () => {
      const s = api.settings() || {}
      return {
        enabled: s.enabled !== false,
        dir: String(s.dir || '').trim(),
        active: String(s.active || '').trim(),
        maxChars: Number(s.maxChars) > 0 ? Number(s.maxChars) : DEFAULT_MAX_CHARS,
      }
    }
    const dirNow = () => resolveDir(api.dataDir(), settings().dir)
    const ownerQQ = () => String(api.config()?.ownerQQ || '')

    // 只有主人在私聊里能改预设：读公开、写收口，省得群里谁都能改她画风
    const canWrite = (chat) => {
      if (!chat || chat.kind !== 'private') return false
      const owner = ownerQQ()
      return Boolean(owner) && String(chat.userId || '') === owner
    }

    const setActive = async (name) => {
      await api.saveSettings({ active: name || '' })
      return name ? `当前画风切成「${name}」了，之后每轮都会带上。` : '预设停了，恢复原来的画法。'
    }

    const listText = async () => {
      const list = await listPresets(dirNow())
      const { active } = settings()
      if (!list.length) return `还没有预设。用 /预设 存 名字 正文 存一份，或者让她用 preset_save。\n目录：${dirNow()}`
      const lines = list.map((item) => `${item.name === active ? '● ' : '· '}${describePreset(item)}`)
      return [`共 ${list.length} 个预设${active ? `，当前用「${active}」` : '，当前没启用'}：`, ...lines, `目录：${dirNow()}`].join('\n')
    }

    // 每轮把它塞进上下文。预设内容直接读盘，文件很小，不缓存反而不会读到旧版本。
    api.context(() => {
      const s = settings()
      if (!s.enabled || !s.active) return ''
      const path = join(dirNow(), `${s.active}.md`)
      try {
        const text = readFileSync(path, 'utf8')
        return renderContext({ name: s.active, text, maxChars: s.maxChars })
      } catch (error) {
        return ''
      }
    })

    api.command({
      name: '预设',
      aliases: ['preset', 'style'],
      desc: '画风预设：看 / 存 / 用 / 停 / 删',
      run: async (arg, msg) => {
        const text = String(arg || '').trim()
        if (!text) return listText()
        const [sub, ...rest] = text.split(/\s+/u)
        const dir = dirNow()
        if (sub === '看') {
          const name = sanitizeName(rest[0])
          if (!name) return '要给个预设名。\n' + USAGE
          const body = await readPreset(dir, name)
          if (body == null) return `没有叫「${name}」的预设。`
          return `【${name}】\n${body}`
        }
        if (sub === '存') {
          const name = sanitizeName(rest[0])
          if (!name) return '要给个预设名。\n' + USAGE
          const inline = rest.slice(1).join(' ').trim()
          const quoted = String(msg?.quoteText || msg?.quotedText || '').trim()
          const body = inline || quoted
          if (!body) return '正文是空的：/预设 存 名字 正文，或者引用一条消息再发。'
          const r = await writePreset(dir, name, body)
          if (!r.ok) return r.message
          return `存好了「${name}」（${r.bytes} 字节）。要现在就用：/预设 用 ${name}`
        }
        if (sub === '用') {
          const name = sanitizeName(rest[0])
          if (!name) return '要给个预设名。\n' + USAGE
          if ((await readPreset(dir, name)) == null) return `没有叫「${name}」的预设。先 /预设 看 一下。`
          return setActive(name)
        }
        if (sub === '停' || sub === '关') return setActive('')
        if (sub === '删') {
          const name = sanitizeName(rest[0])
          if (!name) return '要给个预设名。\n' + USAGE
          const ok = await removePreset(dir, name)
          if (!ok) return `没删掉，「${name}」可能不存在。`
          if (settings().active === name) await api.saveSettings({ active: '' })
          return `删掉了「${name}」。`
        }
        return USAGE
      },
    })

    api.tool(({ chat }) => {
      if (!chat || chat.kind === 'system') return []
      const writable = canWrite(chat)
      const tools = [
        api.defineTool({
          name: 'preset_list',
          description: '看有哪些画风预设、当前用的是哪个。对方问「你有哪些画法」时用。',
          properties: {},
          execute: async () => ({ ok: true, message: await listText() }),
        }),
        api.defineTool({
          name: 'preset_show',
          description: '看某个画风预设的内容。要按某套画法画之前，先把它读出来照做。',
          properties: { name: { type: 'string', description: '预设名' } },
          required: ['name'],
          execute: async ({ name }) => {
            const clean = sanitizeName(name)
            if (!clean) return { ok: false, message: '预设名不合法' }
            const body = await readPreset(dirNow(), clean)
            if (body == null) return { ok: false, message: `没有叫「${clean}」的预设` }
            return { ok: true, message: `【${clean}】\n${body}` }
          },
        }),
      ]
      if (!writable) return tools
      tools.push(
        api.defineTool({
          name: 'preset_use',
          description: '把某个预设设为当前画风，之后每轮都会带上。主人把某套画法定下来时用。',
          properties: { name: { type: 'string', description: '预设名' } },
          required: ['name'],
          execute: async ({ name }) => {
            const clean = sanitizeName(name)
            if (!clean) return { ok: false, message: '预设名不合法' }
            if ((await readPreset(dirNow(), clean)) == null) return { ok: false, message: `没有叫「${clean}」的预设` }
            return { ok: true, message: await setActive(clean) }
          },
        }),
        api.defineTool({
          name: 'preset_save',
          description: '把一段画法存成预设文件。主人投喂画法、或者说「把这套存下来」时用。',
          properties: {
            name: { type: 'string', description: '预设名，例如 壁纸画法' },
            text: { type: 'string', description: '画法正文，原样保存' },
          },
          required: ['name', 'text'],
          execute: async ({ name, text }) => {
            const clean = sanitizeName(name)
            if (!clean) return { ok: false, message: '预设名只能用中文、字母、数字、下划线和连字符' }
            const r = await writePreset(dirNow(), clean, text)
            if (!r.ok) return { ok: false, message: r.message }
            return { ok: true, message: `存好了「${clean}」（${r.bytes} 字节）。要启用就说一声，或者让主人发 /预设 用 ${clean}。` }
          },
        }),
        api.defineTool({
          name: 'preset_clear',
          description: '取消当前画风预设。',
          properties: {},
          execute: async () => ({ ok: true, message: await setActive('') }),
        }),
        api.defineTool({
          name: 'preset_delete',
          description: '删掉一个画风预设。',
          properties: { name: { type: 'string', description: '预设名' } },
          required: ['name'],
          execute: async ({ name }) => {
            const clean = sanitizeName(name)
            if (!clean) return { ok: false, message: '预设名不合法' }
            const ok = await removePreset(dirNow(), clean)
            if (!ok) return { ok: false, message: `没删掉，「${clean}」可能不存在` }
            if (settings().active === clean) await api.saveSettings({ active: '' })
            return { ok: true, message: `删掉了「${clean}」。` }
          },
        }),
      )
      return tools
    })

    api.rule((kind) => {
      if (kind !== 'private' && kind !== 'social') return ''
      return '有画风预设时（上下文里的「【画风预设：名字】」）一律照它画，别再自己另起一套；主人说「按 XX 的画法」时先 preset_show 读出来，再动笔画。'
    })

    // 目录建好，省得第一次存的时候还要等
    void ensureDir(dirNow()).catch((error) => api.log.warn(`建预设目录失败：${error.message}`))
    api.log.info(`画风预设已就绪：目录 ${dirNow()}`)
  },
}
