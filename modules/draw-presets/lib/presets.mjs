// 画风预设的读写。除了 fs 的读写函数，其余都是纯函数，方便单测。

import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const DEFAULT_MAX_CHARS = 4000
export const MAX_FILE_BYTES = 256 * 1024
export const EXT = '.md'

// 允许中文、字母、数字、下划线、连字符；不许路径分隔符、不许点开头
const NAME_RE = /^[\p{L}\p{N}_-]{1,40}$/u

/** 「壁纸画法.md」→「壁纸画法」；不合法给 null。 */
export function sanitizeName(raw) {
  const text = String(raw ?? '').trim().replace(/\.md$/i, '').trim()
  if (!text) return null
  if (!NAME_RE.test(text)) return null
  return text
}

/** 预设文件路径。名字先过 sanitizeName，过不了就不给路径。 */
export function presetPath(dir, name) {
  const clean = sanitizeName(name)
  if (!clean) return null
  return join(dir, `${clean}${EXT}`)
}

export function resolveDir(baseDir, custom) {
  const custom2 = String(custom ?? '').trim()
  if (custom2) return custom2
  return join(baseDir, 'presets')
}

export async function ensureDir(dir) {
  await mkdir(dir, { recursive: true })
  return dir
}

/** 目录里的预设列表，按名字排序。目录不存在就当空的。 */
export async function listPresets(dir) {
  let names = []
  try {
    names = await readdir(dir)
  } catch (error) {
    return []
  }
  const out = []
  for (const file of names) {
    if (!file.toLowerCase().endsWith(EXT)) continue
    const name = file.slice(0, -EXT.length)
    if (!sanitizeName(name)) continue
    try {
      const info = await stat(join(dir, file))
      if (!info.isFile()) continue
      out.push({ name, size: info.size, updatedAt: info.mtimeMs })
    } catch (error) {
      // 读不到就跳过，别让一个坏文件把列表整个弄挂
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
}

export async function readPreset(dir, name) {
  const path = presetPath(dir, name)
  if (!path) return null
  try {
    const text = await readFile(path, 'utf8')
    return text
  } catch (error) {
    return null
  }
}

/** 写预设。超过 MAX_FILE_BYTES 拒绝，免得一次误操作塞进一大坨。 */
export async function writePreset(dir, name, text) {
  const path = presetPath(dir, name)
  if (!path) return { ok: false, message: '预设名只能用中文、字母、数字、下划线和连字符，最长 40 个字' }
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!body) return { ok: false, message: '预设内容是空的' }
  if (Buffer.byteLength(body, 'utf8') > MAX_FILE_BYTES) return { ok: false, message: `预设太长（上限 ${Math.round(MAX_FILE_BYTES / 1024)} KB）` }
  await ensureDir(dir)
  await writeFile(path, body + '\n', 'utf8')
  return { ok: true, path, bytes: Buffer.byteLength(body, 'utf8') }
}

export async function removePreset(dir, name) {
  const path = presetPath(dir, name)
  if (!path) return false
  try {
    await rm(path)
    return true
  } catch (error) {
    return false
  }
}

/** 截断到 maxChars，末尾留一句说明，别让她以为预设就这么短。 */
export function truncate(text, maxChars = DEFAULT_MAX_CHARS) {
  const limit = Number(maxChars) > 0 ? Number(maxChars) : DEFAULT_MAX_CHARS
  const body = String(text ?? '')
  if (body.length <= limit) return body
  return body.slice(0, limit).trimEnd() + `\n……（预设太长，后面 ${body.length - limit} 字没放进来；要全的用 preset_show 看）`
}

/** 每轮塞进她上下文的那段话。没有预设就返回空串。 */
export function renderContext({ name, text, maxChars = DEFAULT_MAX_CHARS }) {
  const body = truncate(text, maxChars)
  if (!body.trim()) return ''
  return [
    `【画风预设：${name}】`,
    '这一份是主人固定下来的画法，画图时按它来，别再自己另起一套。',
    body,
    '（预设只管画法；这次画什么，看当前这句话。）',
  ].join('\n')
}

/** 控制台 / 命令里显示的一行。 */
export function describePreset({ name, size }) {
  const kb = (Number(size) || 0) / 1024
  return `${name}（${kb >= 1 ? kb.toFixed(1) + ' KB' : Math.max(1, Math.round(Number(size) || 0)) + ' B'}）`
}
