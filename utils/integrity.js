/**
 * 小程序端完整性校验
 *
 * 微信没有内置 crypto.subtle，这里用纯 JS 实现 SHA-256。
 * 这是"不同 CDN 返回的分片可以安全合并"的前提：
 * 每一片都必须匹配 manifest 里的 records / size / sha256。
 */

var K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function rotr(value, bits) {
  return (value >>> bits) | (value << (32 - bits))
}

function utf8Bytes(text) {
  var bytes = []
  for (var i = 0; i < text.length; i += 1) {
    var code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff) {
      var next = text.charCodeAt(i + 1)
      var codePoint = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f)
      )
      i += 1
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return bytes
}

function utf8Length(text) {
  var bytes = 0
  for (var i = 0; i < text.length; i += 1) {
    var code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4
      i += 1
    } else bytes += 3
  }
  return bytes
}

function sha256Bytes(bytes) {
  var H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]

  var length = bytes.length
  var bitLengthHi = Math.floor(length / 0x20000000)
  var bitLengthLo = (length << 3) >>> 0
  var withOne = length + 1
  var total = ((withOne + 8 + 63) >> 6) << 6

  var data = new Uint8Array(total)
  for (var i = 0; i < length; i += 1) data[i] = bytes[i]
  data[length] = 0x80

  data[total - 8] = (bitLengthHi >>> 24) & 0xff
  data[total - 7] = (bitLengthHi >>> 16) & 0xff
  data[total - 6] = (bitLengthHi >>> 8) & 0xff
  data[total - 5] = bitLengthHi & 0xff
  data[total - 4] = (bitLengthLo >>> 24) & 0xff
  data[total - 3] = (bitLengthLo >>> 16) & 0xff
  data[total - 2] = (bitLengthLo >>> 8) & 0xff
  data[total - 1] = bitLengthLo & 0xff

  var w = new Array(64)

  for (var offset = 0; offset < total; offset += 64) {
    for (i = 0; i < 16; i += 1) {
      var j = offset + i * 4
      w[i] = ((data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3]) | 0
    }
    for (i = 16; i < 64; i += 1) {
      var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
    }

    var a = H[0]
    var b = H[1]
    var c = H[2]
    var d = H[3]
    var e = H[4]
    var f = H[5]
    var g = H[6]
    var h = H[7]

    for (i = 0; i < 64; i += 1) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      var ch = (e & f) ^ (~e & g)
      var temp1 = (h + S1 + ch + K[i] + w[i]) | 0
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      var maj = (a & b) ^ (a & c) ^ (b & c)
      var temp2 = (S0 + maj) | 0

      h = g
      g = f
      f = e
      e = (d + temp1) | 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) | 0
    }

    H[0] = (H[0] + a) | 0
    H[1] = (H[1] + b) | 0
    H[2] = (H[2] + c) | 0
    H[3] = (H[3] + d) | 0
    H[4] = (H[4] + e) | 0
    H[5] = (H[5] + f) | 0
    H[6] = (H[6] + g) | 0
    H[7] = (H[7] + h) | 0
  }

  var out = new Uint8Array(32)
  for (i = 0; i < 8; i += 1) {
    out[i * 4] = (H[i] >>> 24) & 0xff
    out[i * 4 + 1] = (H[i] >>> 16) & 0xff
    out[i * 4 + 2] = (H[i] >>> 8) & 0xff
    out[i * 4 + 3] = H[i] & 0xff
  }
  return out
}

function base64(bytes) {
  var out = ''
  for (var i = 0; i < bytes.length; i += 3) {
    var b0 = bytes[i]
    var b1 = bytes[i + 1]
    var b2 = bytes[i + 2]

    out += B64[b0 >> 2]
    out += B64[((b0 & 3) << 4) | ((b1 || 0) >> 4)]
    out += i + 1 < bytes.length ? B64[((b1 & 15) << 2) | ((b2 || 0) >> 6)] : '='
    out += i + 2 < bytes.length ? B64[b2 & 63] : '='
  }
  return out
}

function sha256Base64(text) {
  return base64(sha256Bytes(utf8Bytes(text)))
}

/**
 * 校验单个分片。
 * @param {Array} records
 * @param {string} rawText
 * @param {{records?:number,size?:number,sha256?:string}} meta
 * @returns {{ok:boolean, reason?:string}}
 */
function verifyChunk(records, rawText, meta) {
  if (!Array.isArray(records)) return { ok: false, reason: '响应不是数组' }

  if (meta.records != null && records.length !== meta.records) {
    return { ok: false, reason: '记录数不符：期望 ' + meta.records + '，实际 ' + records.length }
  }

  if (meta.size != null) {
    var bytes = utf8Length(rawText)
    if (bytes !== meta.size) {
      return { ok: false, reason: '字节数不符：期望 ' + meta.size + '，实际 ' + bytes }
    }
  }

  if (meta.sha256) {
    var actual = sha256Base64(rawText)
    if (actual !== meta.sha256) {
      return { ok: false, reason: 'SHA-256 不符' }
    }
  }

  return { ok: true }
}

module.exports = {
  sha256Base64: sha256Base64,
  utf8Length: utf8Length,
  verifyChunk: verifyChunk
}
