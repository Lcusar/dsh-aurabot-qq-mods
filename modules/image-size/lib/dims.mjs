// 从图片字节里读真实宽高。后端到底有没有照请求出图，只能看这个，不能看它回的话。

const png = (buf) =>
  buf.length > 24 &&
  buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
    ? { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' }
    : null

const jpeg = (buf) => {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) { offset += 1; continue }
    const marker = buf[offset + 1]
    // SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15 里带尺寸；C4/C8/CC 不带
    const isSof = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
    const length = buf.readUInt16BE(offset + 2)
    if (isSof) return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7), format: 'jpeg' }
    if (!length) break
    offset += 2 + length
  }
  return null
}

const webp = (buf) => {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return null
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1, format: 'webp' }
  if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: 'webp' }
  }
  return null
}

const gif = (buf) =>
  buf.length > 10 && buf.toString('ascii', 0, 3) === 'GIF'
    ? { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), format: 'gif' }
    : null

/** 认得出给 { width, height, format }，认不出给 null。 */
export function imageSizeOf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  for (const read of [png, jpeg, webp, gif]) {
    try {
      const size = read(buffer)
      if (size && size.width > 0 && size.height > 0) return size
    } catch (error) {
      // 头被截断就当认不出，别让一张坏图把整轮画图打断
    }
  }
  return null
}
