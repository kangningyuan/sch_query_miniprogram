/**
 * 小程序端分片缓存
 *
 * 微信 Storage 限制：单 key 1MB、总量 10MB。
 * 分片按 140KB 左右切片，单 key 安全；写入失败时降级为"仅内存"。
 */

var config = require('./dataConfig')

var PREFIX = config.STORAGE_PREFIX
var CHUNK_PREFIX = PREFIX + '_chunk_'
var META_CURRENT = PREFIX + '_meta_current'
var META_PREV = PREFIX + '_meta_prev'

function chunkKey(version, name) {
  return CHUNK_PREFIX + version + '_' + name
}

function getChunk(version, name) {
  try {
    var value = wx.getStorageSync(chunkKey(version, name))
    return Array.isArray(value) && value.length ? value : null
  } catch (error) {
    console.warn('[cache] 读取分片失败', error)
    return null
  }
}

function putChunk(version, name, records) {
  try {
    wx.setStorageSync(chunkKey(version, name), records)
    return true
  } catch (error) {
    // 单 key 1MB / 总量 10MB；超限时本次仍可用，下次重新下载
    console.warn('[cache] 写入分片失败（可能超出配额）', error)
    return false
  }
}

function getCurrentMeta() {
  try {
    return wx.getStorageSync(META_CURRENT) || null
  } catch (error) {
    return null
  }
}

function getPreviousManifest() {
  try {
    var meta = wx.getStorageSync(META_PREV) || null
    return meta && meta.manifest ? meta.manifest : null
  } catch (error) {
    return null
  }
}

function putManifest(manifest, hostId) {
  var current = getCurrentMeta()
  try {
    if (current && current.manifest && current.manifest.version !== manifest.version) {
      wx.setStorageSync(META_PREV, current)
    }
    wx.setStorageSync(META_CURRENT, {
      manifest: manifest,
      hostId: hostId,
      savedAt: Date.now()
    })
    return true
  } catch (error) {
    console.warn('[cache] 写入 manifest 失败', error)
    return false
  }
}

function clearManifestCache() {
  try {
    wx.removeStorageSync(META_CURRENT)
    wx.removeStorageSync(META_PREV)
  } catch (error) {
    // ignore
  }
}

/**
 * 只保留指定版本的分片，避免 10MB 配额被历史版本占满。
 */
function pruneVersions(keepVersions) {
  var keep = {}
  ;(keepVersions || []).forEach(function (version) {
    if (version) keep[version] = true
  })

  try {
    var info = wx.getStorageInfoSync()
    ;(info.keys || []).forEach(function (key) {
      if (key.indexOf(CHUNK_PREFIX) !== 0) return
      var rest = key.slice(CHUNK_PREFIX.length)
      var version = rest.split('_')[0]
      if (!keep[version]) {
        wx.removeStorageSync(key)
      }
    })
  } catch (error) {
    console.warn('[cache] 清理旧版本失败', error)
  }
}

function clearAll() {
  try {
    var info = wx.getStorageInfoSync()
    ;(info.keys || []).forEach(function (key) {
      if (key.indexOf(PREFIX + '_') === 0) {
        wx.removeStorageSync(key)
      }
    })
  } catch (error) {
    console.warn('[cache] 清理缓存失败', error)
  }
}

module.exports = {
  getChunk: getChunk,
  putChunk: putChunk,
  getCurrentMeta: getCurrentMeta,
  getPreviousManifest: getPreviousManifest,
  putManifest: putManifest,
  clearManifestCache: clearManifestCache,
  pruneVersions: pruneVersions,
  clearAll: clearAll
}
