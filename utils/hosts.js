/**
 * 域名池、URL 构造、健康度调度
 *
 * 域名列表来自 dataConfig.HOSTS（源码常量），不依赖任何远程配置。
 */

var config = require('./dataConfig')

var HEALTH_KEY = config.STORAGE_PREFIX + '_host_health'
var BLOCK_MS = 10 * 60 * 1000
var MAX_INFLIGHT_PER_HOST = 2

var inFlight = {}

function getEnabledHosts() {
  return (config.HOSTS || []).filter(function (host) {
    return host.enabled !== false
  })
}

/**
 * 参与 manifest 竞速的域名。
 * 其余域名只作为分片兜底，避免启动时并发请求数超过微信上限。
 */
function getBootstrapHosts() {
  return getEnabledHosts().filter(function (host) {
    return host.bootstrap !== false
  })
}

function buildManifestUrl(host) {
  var stamp = Date.now()
  if (host.type === 'origin') {
    return host.base + '/' + config.MANIFEST_PATH + '?t=' + stamp
  }
  if (host.type === 'jsdelivr') {
    return host.base + '@main/' + config.MANIFEST_PATH + '?t=' + stamp
  }
  return host.base + '/main/' + config.MANIFEST_PATH + '?t=' + stamp
}

/**
 * @param {string} ref git ref：正常为不可变 tag；弱兜底为 main
 * @param {string} [dir] 数据目录：默认 data_v2；legacy 兜底为 data
 */
function buildChunkUrl(host, ref, name, dir) {
  var path = (dir || config.DATA_DIR) + '/' + name
  if (host.type === 'origin') {
    return host.base + '/' + path + '?v=' + encodeURIComponent(ref)
  }
  if (host.type === 'jsdelivr') {
    return host.base + '@' + ref + '/' + path
  }
  return host.base + '/' + ref + '/' + path
}

function buildProbeUrl(host, dir, name) {
  var path = (dir || config.DATA_DIR) + '/' + name
  var stamp = Date.now()
  if (host.type === 'origin') return host.base + '/' + path + '?t=' + stamp
  if (host.type === 'jsdelivr') return host.base + '@main/' + path + '?t=' + stamp
  return host.base + '/main/' + path + '?t=' + stamp
}

function readHealth() {
  try {
    return wx.getStorageSync(HEALTH_KEY) || {}
  } catch (error) {
    return {}
  }
}

function writeHealth(health) {
  try {
    wx.setStorageSync(HEALTH_KEY, health)
  } catch (error) {
    // 健康度只是优化项，写不进去不影响功能
  }
}

function ensureEntry(health, id) {
  if (!health[id]) {
    health[id] = { ok: 0, fail: 0, streak: 0, ewmaMs: 0, lastFailAt: 0, blockedUntil: 0 }
  }
  return health[id]
}

function noteSuccess(hostId, ms) {
  var health = readHealth()
  var entry = ensureEntry(health, hostId)
  entry.ok += 1
  entry.streak = 0
  entry.blockedUntil = 0
  entry.ewmaMs = entry.ewmaMs ? entry.ewmaMs * 0.7 + ms * 0.3 : ms
  writeHealth(health)
}

function noteFailure(hostId) {
  var health = readHealth()
  var entry = ensureEntry(health, hostId)
  entry.fail += 1
  entry.streak += 1
  entry.lastFailAt = Date.now()
  if (entry.streak >= 3) entry.blockedUntil = Date.now() + BLOCK_MS
  writeHealth(health)
}

function resetHealth() {
  writeHealth({})
}

function successRate(entry) {
  var total = entry.ok + entry.fail
  return total ? (entry.ok + 1) / (total + 2) : 0.5
}

function rankHost(host) {
  var health = readHealth()
  var entry = health[host.id] || { ok: 0, fail: 0, streak: 0, ewmaMs: 0, blockedUntil: 0 }
  return {
    host: host,
    blocked: entry.blockedUntil > Date.now(),
    streak: entry.streak,
    rate: successRate(entry),
    ewmaMs: entry.ewmaMs || 999999,
    priority: host.priority || 99
  }
}

function orderHosts(hosts) {
  return (hosts || getEnabledHosts())
    .map(rankHost)
    .sort(function (a, b) {
      if (a.blocked !== b.blocked) return a.blocked ? 1 : -1
      if (a.streak !== b.streak) return a.streak - b.streak
      if (a.rate !== b.rate) return b.rate - a.rate
      if (a.ewmaMs !== b.ewmaMs) return a.ewmaMs - b.ewmaMs
      return a.priority - b.priority
    })
    .map(function (item) {
      return item.host
    })
}

function beginHost(hostId) {
  inFlight[hostId] = (inFlight[hostId] || 0) + 1
}

function endHost(hostId) {
  var next = (inFlight[hostId] || 1) - 1
  if (next <= 0) delete inFlight[hostId]
  else inFlight[hostId] = next
}

function pickHost(excludeIds, hosts) {
  var excluded = {}
  ;(excludeIds || []).forEach(function (id) {
    excluded[id] = true
  })

  var candidates = orderHosts(hosts).filter(function (host) {
    return !excluded[host.id]
  })
  if (!candidates.length) return null

  candidates.sort(function (a, b) {
    var ai = inFlight[a.id] || 0
    var bi = inFlight[b.id] || 0
    if (ai !== bi) return ai - bi
    return 0
  })

  // 每域名最多 2 个在途；超过时仍然返回最少的那一个
  if ((inFlight[candidates[0].id] || 0) >= MAX_INFLIGHT_PER_HOST && candidates.length > 1) {
    return candidates[1]
  }
  return candidates[0]
}

function resetInFlight() {
  inFlight = {}
}

module.exports = {
  getEnabledHosts: getEnabledHosts,
  getBootstrapHosts: getBootstrapHosts,
  buildManifestUrl: buildManifestUrl,
  buildChunkUrl: buildChunkUrl,
  buildProbeUrl: buildProbeUrl,
  noteSuccess: noteSuccess,
  noteFailure: noteFailure,
  orderHosts: orderHosts,
  pickHost: pickHost,
  beginHost: beginHost,
  endHost: endHost,
  resetHealth: resetHealth,
  resetInFlight: resetInFlight
}
