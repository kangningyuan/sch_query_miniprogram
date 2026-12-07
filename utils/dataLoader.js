/**
 * 小程序端数据加载编排
 *
 * 关键能力：
 *   - manifest 驱动，客户端不写死分片数量
 *   - 并发 4 + 跨域名重试 + 慢请求对冲
 *   - 每片校验 records / size / sha256，允许不同分片来自不同 CDN
 *   - 命中断点缓存；失败时整体回退上一版本
 */

var config = require('./dataConfig')
var net = require('./net')
var cache = require('./cache')
var hostsModule = require('./hosts')
var manifestModule = require('./manifest')
var integrity = require('./integrity')
var async = require('./async')

var inflight = {}

function startChunk(host, manifest, chunk) {
  var ref = manifest.ref || manifest.version
  var dir = manifest.dataDir || config.DATA_DIR
  var url = hostsModule.buildChunkUrl(host, ref, chunk.name, dir)
  var startedAt = Date.now()

  hostsModule.beginHost(host.id)

  var task = net.request({
    url: url,
    timeout: config.REQUEST_TIMEOUT,
    // 不可变 tag 可以走客户端缓存；weak/main 版本必须绕开
    enableCache: !manifest.weak
  })

  var promise = task.promise.then(
    function (res) {
      var rawText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
      var records
      try {
        records = net.parseJSON(res.data)
      } catch (error) {
        throw new Error('响应不是合法 JSON（可能是 CDN 错误页）')
      }

      var check = integrity.verifyChunk(records, rawText, chunk)
      if (!check.ok) {
        var integrityError = new Error('完整性校验失败: ' + check.reason)
        integrityError.integrity = true
        throw integrityError
      }

      var ms = Date.now() - startedAt
      hostsModule.noteSuccess(host.id, ms)
      return { records: records, hostId: host.id, ms: ms }
    },
    function (error) {
      // 404 多半是版本传播延迟，不惩罚域名
      if (!error.aborted && error.status !== 404) hostsModule.noteFailure(host.id)
      throw error
    }
  ).then(
    function (value) {
      hostsModule.endHost(host.id)
      return value
    },
    function (error) {
      hostsModule.endHost(host.id)
      throw error
    }
  )

  return {
    promise: promise,
    hostId: host.id,
    abort: task.abort
  }
}

function raceWithHedge(startPrimary, startHedge, hedgeDelay) {
  var tasks = []
  var settled = false
  var pending = 0
  var hedgeStarted = false
  var lastError = null
  var timer = null

  var promise = new Promise(function (resolve, reject) {
    function finish(value) {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(value)
    }

    function fail(error) {
      if (settled) return
      lastError = error
      pending -= 1
      if (pending > 0) return

      if (!hedgeStarted && startHedge) {
        startHedgeNow()
        return
      }

      settled = true
      if (timer) clearTimeout(timer)
      reject(lastError)
    }

    function startHedgeNow() {
      if (settled || hedgeStarted) return
      hedgeStarted = true

      var task = startHedge ? startHedge() : null
      if (!task) {
        if (pending === 0) {
          settled = true
          if (timer) clearTimeout(timer)
          reject(lastError)
        }
        return
      }

      tasks.push(task)
      pending += 1
      task.promise.then(finish, fail)
    }

    var primary = startPrimary()
    tasks.push(primary)
    pending += 1
    primary.promise.then(finish, fail)
    timer = setTimeout(startHedgeNow, hedgeDelay)
  })

  return {
    promise: promise,
    abort: function () {
      if (timer) clearTimeout(timer)
      tasks.forEach(function (task) {
        if (task && task.abort) task.abort()
      })
    }
  }
}

function fetchChunkWithHedge(chunk, manifest, deadline) {
  var key = manifest.version + '|' + chunk.name
  if (inflight[key]) return inflight[key]

  var promise = (function () {
    var excluded = []
    var lastError = null
    var allowedHosts = null

    // 弱 manifest 没有 SHA-256 时，不同 CDN 的 main 快照可能不一致。
    // 固定到 manifest 来源域名，宁可慢一点，也不能把不同版本拼在一起。
    if (manifest.strictHost) {
      allowedHosts = hostsModule.getEnabledHosts().filter(function (host) {
        return host.id === manifest.sourceHostId
      })
      if (!allowedHosts.length) {
        return Promise.reject(new Error('弱 manifest 缺少可固定的数据源: ' + manifest.sourceHostId))
      }
    }

    function attempt(index) {
      if (index >= config.MAX_ATTEMPTS) {
        return Promise.reject(lastError || new Error('分片加载失败: ' + chunk.name))
      }
      if (Date.now() > deadline) {
        return Promise.reject(new Error('整体加载超时'))
      }

      var first = hostsModule.pickHost(excluded, allowedHosts)
      if (!first) {
        return Promise.reject(lastError || new Error('没有可用域名'))
      }

      // strictHost 只有一个允许域名：不要把它排除，否则后续 attempt 会直接失败
      if (!manifest.strictHost) excluded = excluded.concat([first.id])
      var second = manifest.strictHost ? null : hostsModule.pickHost(excluded, allowedHosts)
      if (second) excluded = excluded.concat([second.id])

      var race = raceWithHedge(
        function () {
          return startChunk(first, manifest, chunk)
        },
        second
          ? function () {
              return startChunk(second, manifest, chunk)
            }
          : null,
        config.HEDGE_DELAY
      )

      return race.promise.then(
        function (result) {
          race.abort()
          cache.putChunk(manifest.version, chunk.name, result.records)
          return result
        },
        function (error) {
          lastError = error
          race.abort()
          return attempt(index + 1)
        }
      )
    }

    return attempt(0)
  })()

  inflight[key] = promise
  promise.then(
    function () {
      delete inflight[key]
    },
    function () {
      delete inflight[key]
    }
  )
  return promise
}

function readCachedRecords(manifest) {
  // weak manifest 没有可靠的版本身份，直接重新拉，避免串版本
  if (manifest.weak) return null

  var records = []
  for (var i = 0; i < manifest.chunks.length; i += 1) {
    var chunk = cache.getChunk(manifest.version, manifest.chunks[i].name)
    if (!chunk) return null
    for (var j = 0; j < chunk.length; j += 1) records.push(chunk[j])
  }
  return records
}

function fetchAllChunks(manifest, options) {
  var total = manifest.chunks.length
  var loaded = 0
  var sources = {}
  var deadline = Date.now() + (options.budget || config.TOTAL_BUDGET)

  return async
    .mapLimit(manifest.chunks, config.CONCURRENCY, function (chunk) {
      return fetchChunkWithHedge(chunk, manifest, deadline).then(function (result) {
        loaded += 1
        sources[chunk.name] = result.hostId
        if (typeof options.onProgress === 'function') {
          try {
            options.onProgress({ loaded: loaded, total: total })
          } catch (error) {
            // UI 回调异常不能影响加载
          }
        }
        return result
      })
    })
    .then(function (entries) {
      var records = []
      entries.forEach(function (entry) {
        for (var i = 0; i < entry.records.length; i += 1) records.push(entry.records[i])
      })

      if (manifest.totalRecords != null && records.length !== manifest.totalRecords) {
        throw new Error(
          '合并后记录数不符：期望 ' + manifest.totalRecords + '，实际 ' + records.length
        )
      }

      return { records: records, sources: sources }
    })
}

/**
 * @param {{forceRefresh?:boolean,onProgress?:Function,budget?:number}} [options]
 */
function load(options) {
  options = options || {}

  return manifestModule.loadManifest({ forceRefresh: options.forceRefresh }).then(function (info) {
    var manifest = info.manifest

    if (!options.forceRefresh) {
      var cached = readCachedRecords(manifest)
      if (cached) {
        return {
          records: cached,
          fromCache: true,
          degraded: false,
          version: manifest.version,
          manifest: manifest,
          sources: {}
        }
      }
    }

    return fetchAllChunks(manifest, options)
      .then(function (result) {
        var previous = cache.getPreviousManifest()
        cache.pruneVersions([
          manifest.version,
          previous && previous.version
        ])
        return {
          records: result.records,
          fromCache: false,
          degraded: false,
          version: manifest.version,
          manifest: manifest,
          sources: result.sources
        }
      })
      .catch(function (error) {
        // 不混版本：整体回退上一版本完整缓存
        var previous = cache.getPreviousManifest()
        if (previous && previous.version !== manifest.version) {
          var previousRecords = readCachedRecords(previous)
          if (previousRecords) {
            return {
              records: previousRecords,
              fromCache: true,
              degraded: true,
              version: previous.version,
              manifest: previous,
              sources: {},
              error: error
            }
          }
        }
        throw error
      })
  })
}

function clearAllCaches() {
  cache.clearAll()
  cache.clearManifestCache()
  hostsModule.resetHealth()
  hostsModule.resetInFlight()
  inflight = {}
}

module.exports = {
  load: load,
  clearAllCaches: clearAllCaches
}
