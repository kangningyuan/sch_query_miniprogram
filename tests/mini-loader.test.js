/**
 * 小程序数据层本地验证
 *
 * 用 Node mock 掉 wx.request / wx.storage，直接跑 utils/dataLoader.js。
 * 运行：node tests/mini-loader.test.js
 */

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { URL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const REAL_DATA_ROOT = path.join(ROOT, 'dev_docs', 'scholarship-query')
const REAL_MANIFEST = path.join(REAL_DATA_ROOT, 'data_v2', 'manifest.json')
const EXPECTED_RECORDS = 10554

const storage = new Map()
const state = {
  root: REAL_DATA_ROOT,
  mutate: {},
  failHosts: new Set(),
  offline: false,
  delayMs: 0,
  failManifests: false
}

function resetState() {
  storage.clear()
  state.root = REAL_DATA_ROOT
  state.mutate = {}
  state.failHosts = new Set()
  state.offline = false
  state.delayMs = 0
  state.failManifests = false
}

function fileForUrl(rawUrl) {
  const url = new URL(rawUrl)
  const pathname = decodeURIComponent(url.pathname)

  const modernIndex = pathname.indexOf('/data_v2/')
  if (modernIndex !== -1) {
    return {
      host: url.hostname,
      relative: pathname.slice(modernIndex + 1),
      filePath: path.join(state.root, pathname.slice(modernIndex + 1))
    }
  }

  const legacyIndex = pathname.indexOf('/data/')
  if (legacyIndex !== -1) {
    return {
      host: url.hostname,
      relative: pathname.slice(legacyIndex + 1),
      filePath: path.join(state.root, pathname.slice(legacyIndex + 1))
    }
  }

  return null
}

function respond(request, response) {
  if (state.offline) {
    response.fail({ errMsg: 'request:fail offline' })
    return
  }

  const target = fileForUrl(request.url)
  if (!target) {
    response.success({ statusCode: 404, data: 'not found' })
    return
  }

  if (state.failHosts.has(target.host)) {
    response.success({ statusCode: 503, data: 'unavailable' })
    return
  }

  if (state.failManifests && target.relative.endsWith('manifest.json')) {
    response.success({ statusCode: 404, data: 'not found' })
    return
  }

  if (!fs.existsSync(target.filePath)) {
    response.success({ statusCode: 404, data: 'not found' })
    return
  }

  if ((request.method || 'GET') === 'HEAD') {
    response.success({ statusCode: 200, data: '' })
    return
  }

  let buffer = fs.readFileSync(target.filePath)
  const fileName = path.basename(target.relative)
  if (state.mutate[target.host] === fileName) {
    // 保持 JSON 合法，但内容/长度/哈希都变化
    buffer = Buffer.from(buffer.toString('utf8').replace('"name":"', '"name":"X'), 'utf8')
  }

  response.success({ statusCode: 200, data: buffer.toString('utf8') })
}

global.wx = {
  request(options) {
    let finished = false
    const timer = setTimeout(() => {
      if (finished) return
      finished = true
      respond(options, {
        success(result) {
          options.success(result)
        },
        fail(error) {
          options.fail(error)
        }
      })
    }, state.delayMs)

    return {
      abort() {
        if (finished) return
        finished = true
        clearTimeout(timer)
        options.fail({ errMsg: 'request:fail abort' })
      }
    }
  },

  getStorageSync(key) {
    return storage.has(key) ? storage.get(key) : ''
  },

  setStorageSync(key, value) {
    storage.set(key, value)
  },

  removeStorageSync(key) {
    storage.delete(key)
  },

  getStorageInfoSync() {
    return { keys: Array.from(storage.keys()) }
  }
}

const config = require('../utils/dataConfig')
const dataLoader = require('../utils/dataLoader')
const integrity = require('../utils/integrity')

function setHosts(list) {
  config.HOSTS = list
}

function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 10000)
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer)
        resolve()
      } else if (Date.now() > deadline) {
        clearInterval(timer)
        reject(new Error('waitFor timeout'))
      }
    }, 25)
  })
}

function twoLocalHosts() {
  return [
    { id: 'a', type: 'origin', base: 'https://a.test', priority: 0, wave: 0, enabled: true },
    { id: 'b', type: 'origin', base: 'https://b.test', priority: 1, wave: 1, enabled: true }
  ]
}

test('纯 JS SHA-256 与 Node 官方实现一致', () => {
  const cases = ['', 'abc', '叔蘋奖学金', JSON.stringify([{ name: '李杭', full_id: '1/1' }])]
  for (const value of cases) {
    const expected = crypto.createHash('sha256').update(Buffer.from(value, 'utf8')).digest('base64')
    assert.equal(integrity.sha256Base64(value), expected)
    assert.equal(integrity.utf8Length(value), Buffer.byteLength(value, 'utf8'))
  }
})

test(
  '真实数据：manifest 驱动加载，分片来自不同域名并合并',
  { skip: !fs.existsSync(REAL_MANIFEST) },
  async () => {
    resetState()
    state.delayMs = 5
    setHosts(twoLocalHosts())
    await dataLoader.clearAllCaches()

    const result = await dataLoader.load({})

    assert.equal(result.records.length, EXPECTED_RECORDS)
    assert.equal(Object.keys(result.sources).length, 8)
    assert.equal(new Set(Object.values(result.sources)).size, 2, '应当同时使用两个域名')
  }
)

test(
  '缓存：manifest 与分片命中后不再发网络请求',
  { skip: !fs.existsSync(REAL_MANIFEST) },
  async () => {
    resetState()
    setHosts(twoLocalHosts())
    await dataLoader.clearAllCaches()

    const first = await dataLoader.load({})
    assert.equal(first.records.length, EXPECTED_RECORDS)
    assert.equal(first.fromCache, false)

    state.offline = true
    const second = await dataLoader.load({})
    assert.equal(second.fromCache, true)
    assert.equal(second.records.length, EXPECTED_RECORDS)
  }
)

test(
  '篡改分片被拒绝：坏源单独加载失败，加入正确源后成功',
  { skip: !fs.existsSync(REAL_MANIFEST) },
  async () => {
    resetState()
    state.mutate = { 'a.test': 'chunk_000.json' }
    await dataLoader.clearAllCaches()

    setHosts([{ id: 'a', type: 'origin', base: 'https://a.test', priority: 0, wave: 0, enabled: true }])

    await assert.rejects(dataLoader.load({ forceRefresh: true }), /完整性校验失败|分片加载失败|没有可用域名/)

    setHosts(twoLocalHosts())
    const result = await dataLoader.load({ forceRefresh: true })
    assert.equal(result.records.length, EXPECTED_RECORDS)
  }
)

test(
  'manifest 全部不可用：通过 HEAD 探测分片完成加载',
  { skip: !fs.existsSync(REAL_MANIFEST) },
  async () => {
    resetState()
    state.failManifests = true
    setHosts(twoLocalHosts())
    await dataLoader.clearAllCaches()

    const result = await dataLoader.load({ forceRefresh: true })
    assert.equal(result.records.length, EXPECTED_RECORDS)
    assert.equal(result.version, 'main-probe')
    assert.equal(Object.keys(result.sources).length, 8)
  }
)

test(
  '页面逻辑：加载完成后可按姓名搜索，结果只渲染前 50 条',
  { skip: !fs.existsSync(REAL_MANIFEST) },
  async () => {
    resetState()
    setHosts(twoLocalHosts())
    await dataLoader.clearAllCaches()

    let definition = null
    global.Page = function (def) {
      definition = def
    }
    global.wx.showToast = function () {}
    global.wx.onNetworkStatusChange = function () {}
    global.wx.offNetworkStatusChange = function () {}

    require('../pages/index/index.js')
    assert.ok(definition, 'Page() 应当被调用')

    const page = Object.assign({}, definition, {
      data: JSON.parse(JSON.stringify(definition.data)),
      setData(update) {
        Object.assign(this.data, update)
      }
    })

    page.onLoad()
    await waitFor(() => page.data.isLoading === false && page.allData.length > 0)

    assert.equal(page.data.loadError, '')
    assert.equal(page.data.allDataLength, EXPECTED_RECORDS)

    page.refreshResults('李杭')
    assert.ok(page.data.resultCount >= 1, '应当能搜到李杭')
    assert.ok(
      page.data.searchResults.some((item) => item.name.indexOf('李杭') !== -1),
      '搜索结果应当包含李杭'
    )
    assert.ok(page.data.searchResults.length <= 50)

    page.refreshResults('不存在的名字xyz')
    assert.equal(page.data.resultCount, 0)
  }
)

test('动态分片数量：manifest 写 3 片就加载 3 片', async () => {
  const fixtureRoot = path.join(ROOT, 'tests', 'tmp-mini')
  const dataDir = path.join(fixtureRoot, 'data_v2')
  fs.rmSync(fixtureRoot, { recursive: true, force: true })
  fs.mkdirSync(dataDir, { recursive: true })

  const chunkRecords = [
    [{ name: '甲', full_id: '1/1', base_id: '1', period: '1', year: '2000', pinyin: 'jia' }],
    [{ name: '乙', full_id: '2/1', base_id: '2', period: '1', year: '2001', pinyin: 'yi' }],
    [{ name: '丙', full_id: '3/1', base_id: '3', period: '1', year: '2002', pinyin: 'bing' }]
  ]

  const chunks = chunkRecords.map((records, index) => {
    const name = 'chunk_' + String(index).padStart(3, '0') + '.json'
    const buffer = Buffer.from(JSON.stringify(records), 'utf8')
    fs.writeFileSync(path.join(dataDir, name), buffer)
    return {
      name,
      size: buffer.length,
      records: records.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('base64')
    }
  })

  const totalRecords = chunkRecords.reduce((sum, records) => sum + records.length, 0)
  fs.writeFileSync(
    path.join(dataDir, 'manifest.json'),
    JSON.stringify(
      {
        schema: 1,
        version: 'mini-fixture-1',
        sourceCommit: 'fixture',
        generatedAt: '2026-12-07T00:00:00.000Z',
        totalRecords,
        chunks
      },
      null,
      2
    )
  )

  try {
    resetState()
    state.root = fixtureRoot
    setHosts([{ id: 'fixture', type: 'origin', base: 'https://fixture.test', priority: 0, wave: 0, enabled: true }])
    await dataLoader.clearAllCaches()

    const result = await dataLoader.load({ forceRefresh: true })
    assert.equal(result.records.length, 3)
    assert.equal(Object.keys(result.sources).length, 3)
    assert.deepEqual(
      result.records.map((item) => item.name),
      ['甲', '乙', '丙']
    )
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true })
  }
})
