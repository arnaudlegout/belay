// Archive zip minimale, sans compression : suffisant pour quelques fichiers.
const TABLE = Uint32Array.from({length: 256}, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
const crc32 = bytes => ~bytes.reduce((c, b) => TABLE[(c ^ b) & 255] ^ (c >>> 8), ~0) >>> 0

/** Nom de fichier accepté par Windows. */
export const fileSafe = name => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim() || 'Sans nom'
/** Ajoute « (2) » avant l'extension si le nom est déjà dans `used`. */
export function unique(used, name) {
  const [, base, extension = ''] = /^(.*?)(\.[^./]*)?$/.exec(name)
  for (let k = 2; used.has(name.toLowerCase()); k++) name = `${base} (${k})${extension}`
  used.add(name.toLowerCase())
  return name
}

/** files : [{name, text}] ou [{name, bytes}] */
export function zip(files, now = new Date()) {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const parts = [], directory = []
  let offset = 0
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), data = f.bytes ? new Uint8Array(f.bytes) : new TextEncoder().encode(f.text)
    const common = new DataView(new ArrayBuffer(26))
    // version, drapeau UTF-8, sans compression, heure, date, crc, tailles, longueur du nom, extra
    const fields = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]]
    let at = 0
    for (const [size, value] of fields) size === 2 ? common.setUint16(at, value, true) : common.setUint32(at, value, true), (at += size)
    const local = [Uint8Array.of(0x50, 0x4b, 3, 4), new Uint8Array(common.buffer), name, data]
    const tail = new DataView(new ArrayBuffer(14))
    tail.setUint32(10, offset, true)
    directory.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), new Uint8Array(common.buffer), new Uint8Array(tail.buffer), name)
    parts.push(...local)
    offset += local.reduce((n, p) => n + p.length, 0)
  }
  const size = directory.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...directory, end.buffer], {type: 'application/zip'})
}
