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

  /**
   * 域名池（全部写死在源码里）
   *
   * type:
   *   jsdelivr  <base>@<ref>/<path>
   *   raw       <base>/<ref>/<path>          （raw.githubusercontent / githack / statically）
   *   rawproxy  <base>/<ref>/<path>          （前缀型 GitHub 代理，base 已含原始 raw 地址）
   *
   * wave: manifest 竞速波次，0 最先发，越大越晚。
   * bootstrap: 是否参与 manifest 竞速。false 的域名只作为分片兜底，
   *            避免一次启动向 18 个域名发请求、超过微信 10 个并发请求限制。
   *
   * 注意：微信后台 request 合法域名上限为 20 个。本列表 18 个，
   * 另留 data.jsdelivr.com / api.github.com 两个发现兜底域名。
   */
  HOSTS: [
    // 第 0 波：jsDelivr 主流边缘
    { id: 'fastly', type: 'jsdelivr', base: 'https://fastly.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 1, wave: 0, bootstrap: true, enabled: true },
    { id: 'testingcf', type: 'jsdelivr', base: 'https://testingcf.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 2, wave: 0, bootstrap: true, enabled: true },

    // 第 1 波：国内镜像 + 已实测可用的 raw 前缀代理
    { id: 'jsdmirror', type: 'jsdelivr', base: 'https://cdn.jsdmirror.com/gh/shuping1939/scholarship-query', priority: 3, wave: 1, bootstrap: true, enabled: true },
    { id: 'ghproxy', type: 'rawproxy', base: 'https://gh-proxy.com/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 4, wave: 1, bootstrap: true, enabled: true },
    { id: 'v6ghproxy', type: 'rawproxy', base: 'https://v6.gh-proxy.org/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 5, wave: 1, bootstrap: true, enabled: true },
    { id: 'hkghproxy', type: 'rawproxy', base: 'https://hk.gh-proxy.org/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 6, wave: 1, bootstrap: true, enabled: true },

    // 第 2 波：其它 jsDelivr 边缘 / 官方 raw / ghfast
    { id: 'gcore', type: 'jsdelivr', base: 'https://gcore.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 7, wave: 2, bootstrap: true, enabled: true },
    { id: 'raw', type: 'raw', base: 'https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 8, wave: 2, bootstrap: true, enabled: true },
    { id: 'cdnjsdelivr', type: 'jsdelivr', base: 'https://cdn.jsdelivr.net/gh/shuping1939/scholarship-query', priority: 9, wave: 2, bootstrap: true, enabled: true },
    { id: 'ghfast', type: 'rawproxy', base: 'https://ghfast.top/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 10, wave: 2, bootstrap: true, enabled: true },

    // 第 3 波：扩展代理 / CDN，仅分片兜底
    { id: 'ghproxynet', type: 'rawproxy', base: 'https://ghproxy.net/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 11, wave: 3, bootstrap: false, enabled: true },
    { id: 'ghzwy', type: 'rawproxy', base: 'https://gh.zwy.one/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 12, wave: 3, bootstrap: false, enabled: true },
    { id: 'corsisteed', type: 'rawproxy', base: 'https://cors.isteed.cc/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 13, wave: 3, bootstrap: false, enabled: true },
    { id: 'githack', type: 'raw', base: 'https://rawcdn.githack.com/shuping1939/scholarship-query', priority: 14, wave: 3, bootstrap: false, enabled: true },
    { id: 'statically', type: 'raw', base: 'https://cdn.statically.io/gh/shuping1939/scholarship-query', priority: 15, wave: 3, bootstrap: false, enabled: true },

    // 第 4 波：低频备用（可用性波动较大，只在前面的域名都失败时使用）
    { id: 'moeyy', type: 'rawproxy', base: 'https://moeyy.cn/gh-proxy/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 16, wave: 4, bootstrap: false, enabled: true },
    { id: 'homeboyc', type: 'rawproxy', base: 'https://ghproxy.homeboyc.cn/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 17, wave: 4, bootstrap: false, enabled: true },
    { id: 'ghfile', type: 'rawproxy', base: 'https://ghfile.geekertao.top/https://raw.githubusercontent.com/shuping1939/scholarship-query', priority: 18, wave: 4, bootstrap: false, enabled: true }
  ],

  DISCOVERY: {
    jsdelivrApi:
      'https://data.jsdelivr.com/v1/packages/gh/shuping1939/scholarship-query@main?structure=flat',
    githubApi:
      'https://api.github.com/repos/shuping1939/scholarship-query/contents/data_v2?ref=main'
  }
}

module.exports = config
