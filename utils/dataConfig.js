/**
 * 小程序端数据访问配置
 *
 * 域名列表写死在源码里，启动链路不依赖任何远程配置：
 *   内置域名 → manifest → 分片 → 本地缓存
 */

var config = {
  REPO: 'shuping1939/scholarship-query',
  DATA_DIR: 'data_v2',
  MANIFEST_PATH: 'data_v2/manifest.json',
  LEGACY_DIR: 'data',

  MANIFEST_TTL: 5 * 60 * 1000,
  REQUEST_TIMEOUT: 8000,
  TOTAL_BUDGET: 25000,
  CONCURRENCY: 4,
  HEDGE_DELAY: 400,
  MAX_ATTEMPTS: 3,
  MAX_RENDER_RESULTS: 50,
  RETRY_DELAY: [200, 600],

  PROBE_MAX_CHUNKS: 200,
  LEGACY_PROBE_MAX_CHUNKS: 30,

  STORAGE_PREFIX: 'sch3',

  HOSTS: [
    { id: 'fastly', type: 'jsdelivr', base: 'https://fastly.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 1, wave: 0, enabled: true },
    { id: 'testingcf', type: 'jsdelivr', base: 'https://testingcf.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 2, wave: 0, enabled: true },
    { id: 'jsdmirror', type: 'jsdelivr', base: 'https://cdn.jsdmirror.com/gh/shuping1939/scholarship-query', priority: 3, wave: 1, enabled: true },
    { id: 'ghproxy', type: 'rawproxy', base: 'https://gh-proxy.com/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 4, wave: 1, enabled: true },
    { id: 'gcore', type: 'jsdelivr', base: 'https://gcore.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 5, wave: 2, enabled: true },
    { id: 'raw', type: 'raw', base: 'https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 6, wave: 2, enabled: true },
    { id: 'cdnjsdelivr', type: 'jsdelivr', base: 'https://cdn.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 7, wave: 2, enabled: true }
  ],

  DISCOVERY: {
    jsdelivrApi:
      'https://data.jsdelivr.com/v1/packages/gh/shuping1939/scholarship-query@main?structure=flat',
    githubApi:
      'https://api.github.com/repos/shuping1939/scholarship-query/contents/data_v2?ref=main'
  }
}

module.exports = config
