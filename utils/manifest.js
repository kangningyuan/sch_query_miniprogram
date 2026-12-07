/**
 * manifest 获取、竞速与降级发现
 *
 * 正常路径：域名池波次竞速，第一个结构合法的 manifest 获胜。
 * 兜底顺序：jsDelivr Data API → GitHub Contents API → 顺序探测 data_v2 → 探测 legacy data/。
 */

var config = require('./dataConfig')
var net = require('./net')
var cache = require('./cache')
var hostsModule = require('./hosts')

var VERSION_PATTERN = /^[A-Za-z0-9._-]+$/
var CHUNK_PATTERN = /^chunk_\d{3}\.json$/
var SETTLE_MS = 2500
// 拿到第一个真实 tag 后，再等一小段时间收集其它域名，
// 选择 generatedAt 最新的版本，避免旧边缘缓存“抢答”成旧数据。
var TAG_SETTLE_MS = 1000

function isWeakVersion(version) {
  return !version || version === 'main' || version.indexOf('main-') === 0
}

function validateManifest(raw, allowWeak) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('manifest 不是对象')
  }
  if (raw.schema !== 1) throw new Error('manifest schema 不支持: ' + raw.schema)
  if (typeof raw.version !== 'string' || !VERSION_PATTERN.test(raw.version)) {
    throw new Error('manifest.version 非法')
  }
  if (!Array.isArray(raw.chunks) || !raw.chunks.length) {
    throw new Error('manifest.chunks 为空')
  }

  var names = {}
  var recordSum = 0

  raw.chunks.forEach(function (chunk) {
    if (!chunk || typeof chunk !== 'object') throw new Error('manifest.chunks 项非法')
    if (typeof chunk.name !== 'string' || !CHUNK_PATTERN.test(chunk.name)) {
      throw new Error('分片名称非法: ' + chunk.name)
    }
    if (names[chunk.name]) throw new Error('分片重复: ' + chunk.name)
    names[chunk.name] = true

    if (chunk.size == null) {
      if (!allowWeak) throw new Error(chunk.name + ' 缺少 size')
    } else if (!(chunk.size > 0)) {
      throw new Error(chunk.name + ' size 非法')
    }

    if (chunk.records == null) {
      if (!allowWeak) throw new Error(chunk.name + ' 缺少 records')
    } else {
      if (!(chunk.records >= 0)) throw new Error(chunk.name + ' records 非法')
      recordSum += chunk.records
    }

    if (chunk.sha256 == null || chunk.sha256 === '') {
      if (!allowWeak) throw new Error(chunk.name + ' 缺少 sha256')
    } else if (typeof chunk.sha256 !== 'string') {
      throw new Error(chunk.name + ' sha256 非法')
    }
  })

  if (allowWeak) return raw

  if (raw.totalRecords !== recordSum) {
    throw new Error('manifest.totalRecords 与分片记录数之和不一致')
  }

  return raw
}

function fetchManifestFromHost(host) {
  var started = Date.now()
  var task = net.request({
    url: hostsModule.buildManifestUrl(host),
    timeout: 6000,
    enableCache: false
  })

  return {
    hostId: host.id,
    abort: task.abort,
    promise: task.promise.then(
      function (res) {
        var raw
        try {
          raw = net.parseJSON(res.data)
        } catch (error) {
          throw new Error('manifest 不是合法 JSON')
        }
        validateManifest(raw, false)
        hostsModule.noteSuccess(host.id, Date.now() - started)
        return { manifest: raw, hostId: host.id }
      },
      function (error) {
        if (!error.aborted && error.status !== 404) hostsModule.noteFailure(host.id)
        throw error
      }
    )
  }
}

function raceManifest(options) {
  options = options || {}
  // 默认只让 bootstrap 域名参与竞速；扩展域名留给分片兜底，
  // 避免一次启动向全部 18 个域名发请求（微信并发上限 10）。
  var hosts = options.hosts || hostsModule.getBootstrapHosts()
  var waveDelay = options.waveDelay == null ? 300 : options.waveDelay
  var tagSettleMs = options.tagSettleMs == null ? TAG_SETTLE_MS : options.tagSettleMs

  return new Promise(function (resolve, reject) {
    if (!hosts.length) {
      reject(new Error('没有可用域名'))
      return
    }

    var waves = []
    hosts.forEach(function (host) {
      var index = host.wave || 0
      if (!waves[index]) waves[index] = []
      waves[index].push(host)
    })

    var groups = waves.filter(function (group) {
      return group && group.length
    })

    var tasks = []
    var timers = []
    var errors = []
    var started = 0
    var failed = 0
    var allStarted = false
    var settled = false
    var best = null
    var settleTimer = null
    var realSettleStarted = false

    function cleanup() {
      timers.forEach(function (timer) {
        clearTimeout(timer)
      })
      if (settleTimer) clearTimeout(settleTimer)
    }

    function finish(value) {
      if (settled) return
      settled = true
      cleanup()
      tasks.forEach(function (task) {
        if (task && task.abort) task.abort()
      })
      resolve(value)
    }

    function freshness(value) {
      var manifest = value && value.manifest
      if (!manifest || isWeakVersion(manifest.version)) return -1
      var parsed = Date.parse(manifest.generatedAt || '')
      return isNaN(parsed) ? 0 : parsed
    }

    function prefer(a, b) {
      if (!a) return b
      if (!b) return a
      var fa = freshness(a)
      var fb = freshness(b)
      if (fa !== fb) return fa > fb ? a : b
      return String(a.manifest.version) >= String(b.manifest.version) ? a : b
    }

    function accept(value) {
      if (settled) return
      best = prefer(best, value)

      var version = value.manifest && value.manifest.version
      if (!isWeakVersion(version)) {
        // 真实 tag：不要立刻采用，给其它域名一个短窗口，
        // 选 generatedAt 最新的版本，避免旧边缘缓存抢答。
        if (!realSettleStarted) {
          realSettleStarted = true
          if (settleTimer) {
            clearTimeout(settleTimer)
            settleTimer = null
          }
          settleTimer = setTimeout(function () {
            finish(best)
          }, tagSettleMs)
        }
        return
      }

      // 先拿到的是 seed/main：给其他域名一个较长窗口等真实 tag
      if (!settleTimer) {
        settleTimer = setTimeout(function () {
          finish(best)
        }, SETTLE_MS)
      }
    }

    function fail(error) {
      errors.push(error)
      failed += 1
      if (settled) return
      if (allStarted && failed >= started) {
        if (best) {
          finish(best)
          return
        }
        settled = true
        cleanup()
        tasks.forEach(function (task) {
          if (task && task.abort) task.abort()
        })
        reject(
          new Error(
            errors
              .map(function (item) {
                return item.message
              })
              .join('; ')
          )
        )
      }
    }

    function startGroup(group, isLast) {
      if (settled) return
      if (isLast) allStarted = true
      group.forEach(function (host) {
        started += 1
        var task = fetchManifestFromHost(host)
        tasks.push(task)
        task.promise.then(accept, fail)
      })
    }

    groups.forEach(function (group, index) {
      var isLast = index === groups.length - 1
      if (index === 0) {
        startGroup(group, isLast)
      } else {
        timers.push(
          setTimeout(function () {
            startGroup(group, isLast)
          }, index * waveDelay)
        )
      }
    })
  })
}

function discoverViaJsDelivrApi() {
  return net
    .request({
      url: config.DISCOVERY.jsdelivrApi,
      timeout: 6000,
      enableCache: false
    })
    .promise.then(function (res) {
      var data = net.parseJSON(res.data)
      var files = (data.files || [])
        .filter(function (file) {
          return /^\/data_v2\/chunk_\d{3}\.json$/.test(file.name)
        })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name)
        })

      if (!files.length) throw new Error('jsDelivr API 未找到 data_v2 分片')

      var manifest = {
        schema: 1,
        version: 'main',
        ref: 'main',
        dataDir: config.DATA_DIR,
        sourceCommit: '',
        generatedAt: '',
        totalRecords: null,
        weak: true,
        // Data API 提供了每片 SHA-256，跨域名合并仍是同一快照，无需固定单域名。
        strictHost: false,
        chunks: files.map(function (file) {
          return {
            name: file.name.split('/').pop(),
            size: file.size,
            records: null,
            sha256: file.hash
          }
        })
      }

      validateManifest(manifest, true)
      return { manifest: manifest, hostId: 'jsdelivr-api' }
    })
}

function discoverViaGitHubApi() {
  return net
    .request({
      url: config.DISCOVERY.githubApi,
      timeout: 6000,
      enableCache: false
    })
    .promise.then(function (res) {
      var data = net.parseJSON(res.data)
      if (!Array.isArray(data)) throw new Error('GitHub API 返回格式异常')

      var files = data
        .filter(function (file) {
          return CHUNK_PATTERN.test(file.name)
        })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name)
        })

      if (!files.length) throw new Error('GitHub API 未找到 data_v2 分片')

      var manifest = {
        schema: 1,
        version: 'main-github',
        ref: 'main',
        dataDir: config.DATA_DIR,
        sourceCommit: '',
        generatedAt: '',
        totalRecords: null,
        weak: true,
        // 只有 size，没有 SHA-256：必须把所有分片固定到同一域名，
        // 否则不同边缘的 main 快照可能被混在一起。
        strictHost: true,
        sourceHostId: 'raw',
        chunks: files.map(function (file) {
          return {
            name: file.name,
            size: file.size,
            records: null,
            sha256: null
          }
        })
      }

      validateManifest(manifest, true)
      return { manifest: manifest, hostId: 'github-api' }
    })
}

function requestHead(host, dir, name) {
  return net.request({
    url: hostsModule.buildProbeUrl(host, dir, name),
    method: 'HEAD',
    timeout: 4000,
    enableCache: false
  }).promise
}

function probeOne(dir, name) {
  var hosts = hostsModule.getEnabledHosts()
  var saw404 = false

  function tryAt(index) {
    if (index >= hosts.length) return Promise.resolve({ missing: true })
    var host = hosts[index]

    return requestHead(host, dir, name).then(
      function () {
        return { exists: true, hostId: host.id }
      },
      function (error) {
        if (error.status === 404) {
          if (saw404) return { missing: true }
          saw404 = true
          return tryAt(index + 1)
        }
        if (error.status === 405) {
          // 少数 CDN 不支持 HEAD，按存在处理（探测只是最后兜底）
          return { exists: true, hostId: host.id }
        }
        return tryAt(index + 1)
      }
    )
  }

  return tryAt(0)
}

function probeManifest(dir, maxChunks) {
  var chunks = []
  var index = 0
  var misses = 0
  var sourceHostId = null

  function next() {
    if (index >= maxChunks || misses >= 2) return Promise.resolve()
    var name = 'chunk_' + ('00' + index).slice(-3) + '.json'
    index += 1

    return probeOne(dir, name).then(function (result) {
      if (result.exists) {
        misses = 0
        if (!sourceHostId) sourceHostId = result.hostId
        chunks.push({ name: name, size: null, records: null, sha256: null })
      } else {
        misses += 1
      }
      return next()
    })
  }

  return next().then(function () {
    if (!chunks.length) throw new Error('探测不到分片: ' + dir)

    var manifest = {
      schema: 1,
      version: dir === config.LEGACY_DIR ? 'main-legacy' : 'main-probe',
      ref: 'main',
      dataDir: dir,
      sourceCommit: '',
      generatedAt: '',
      totalRecords: null,
      weak: true,
      // 没有 size / sha256，跨域名合并无法证明是同一份快照；
      // 固定到探测到的第一个域名，宁可少一个来源也不混版本。
      strictHost: true,
      sourceHostId: sourceHostId,
      chunks: chunks
    }

    validateManifest(manifest, true)
    return { manifest: manifest, hostId: 'probe:' + dir }
  })
}

function shouldSave(manifest, cached) {
  if (!cached) return true
  // 不要把强 manifest 覆盖成弱 manifest
  if (!cached.manifest || cached.manifest.weak) return true
  return false
}

function loadManifest(options) {
  options = options || {}
  var cached = cache.getCurrentMeta()

  if (
    !options.forceRefresh &&
    cached &&
    cached.manifest &&
    Date.now() - (cached.savedAt || 0) < config.MANIFEST_TTL
  ) {
    return Promise.resolve({
      manifest: cached.manifest,
      hostId: cached.hostId,
      fromCache: true
    })
  }

  return raceManifest({ hosts: options.hosts })
    .then(function (result) {
      cache.putManifest(result.manifest, result.hostId)
      return {
        manifest: result.manifest,
        hostId: result.hostId,
        fromCache: false
      }
    })
    .catch(function (raceError) {
      // 有本地 manifest 时优先保证可用：离线/弱网下不要先做耗时探测
      if (cached && cached.manifest) {
        return {
          manifest: cached.manifest,
          hostId: cached.hostId,
          fromCache: true,
          error: raceError
        }
      }

      function tryModernDiscovery() {
        return discoverViaJsDelivrApi()
          .catch(function () {
            return discoverViaGitHubApi()
          })
          .catch(function () {
            return probeManifest(config.DATA_DIR, config.PROBE_MAX_CHUNKS)
          })
          .then(function (result) {
            if (shouldSave(result.manifest, cached)) {
              cache.putManifest(result.manifest, result.hostId)
            }
            return {
              manifest: result.manifest,
              hostId: result.hostId,
              fromCache: false,
              discovered: true
            }
          })
      }

      return tryModernDiscovery()
        .catch(function () {
          return probeManifest(config.LEGACY_DIR, config.LEGACY_PROBE_MAX_CHUNKS).then(
            function (result) {
              return {
                manifest: result.manifest,
                hostId: result.hostId,
                fromCache: false,
                legacy: true
              }
            }
          )
        })
        .catch(function () {
          throw raceError
        })
    })
}

module.exports = {
  validateManifest: validateManifest,
  raceManifest: raceManifest,
  discoverViaJsDelivrApi: discoverViaJsDelivrApi,
  discoverViaGitHubApi: discoverViaGitHubApi,
  probeManifest: probeManifest,
  loadManifest: loadManifest
}
