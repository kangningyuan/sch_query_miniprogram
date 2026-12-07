const dataLoader = require('../../utils/dataLoader')
const debounce = require('../../utils/debounce')

const DEBOUNCE_TIME = 400
const MAX_RENDER_RESULTS = 50

Page({

  data: {
    isLoading: true,
    loadError: '',
    loadErrorDetail: '',
    progressText: '',
    searchResults: [],
    resultCount: 0,
    truncated: false,
    degradedTip: '',
    allDataLength: 0,
    dataUpdatedAt: ''
  },

  onLoad() {
    // 全量数据只放普通属性，不进入 data，不经过 setData
    this.allData = []
    this.lastKeyword = ''
    this.loading = false
    this.bindNetworkStatus()
    this.loadAllData({})
  },

  onShow() {
    // 加载中切后台/锁屏可能中断请求；回前台且没有数据时自动补一次
    if (!this.loading && this.allData.length === 0) {
      this.loadAllData({})
    }
  },

  onUnload() {
    if (this._networkHandler && wx.offNetworkStatusChange) {
      wx.offNetworkStatusChange(this._networkHandler)
    }
  },

  bindNetworkStatus() {
    if (this._networkBound || typeof wx.onNetworkStatusChange !== 'function') return
    this._networkBound = true
    const self = this
    this._networkHandler = function (res) {
      if (res && res.isConnected && self.data.loadError && !self.loading) {
        self.loadAllData({})
      }
    }
    wx.onNetworkStatusChange(this._networkHandler)
  },

  loadAllData(options) {
    if (this.loading) return
    this.loading = true
    const self = this

    this.setData({
      isLoading: true,
      loadError: '',
      loadErrorDetail: '',
      progressText: '数据加载中...'
    })

    dataLoader
      .load({
        forceRefresh: !!(options && options.forceRefresh),
        onProgress: function (progress) {
          self.setData({
            progressText: '数据加载中... ' + progress.loaded + '/' + progress.total
          })
        }
      })
      .then(function (result) {
        self.allData = result.records || []

        const manifest = result.manifest || {}
        const stamp = manifest.generatedAt || ''
        const match = /^(\d{4})-(\d{2})/.exec(stamp)

        self.setData({
          isLoading: false,
          progressText: '',
          allDataLength: self.allData.length,
          degradedTip: result.degraded ? '网络异常，已使用本地缓存数据' : '',
          dataUpdatedAt: match ? match[1] + '年' + match[2] + '月' : ''
        })

        if (result.degraded) {
          wx.showToast({ title: '已使用本地缓存数据', icon: 'none' })
        }

        self.refreshResults()
      })
      .catch(function (error) {
        console.error('[load] 数据加载失败', error)
        self.setData({
          isLoading: false,
          progressText: '',
          loadError: '数据加载失败',
          loadErrorDetail: (error && error.message) || String(error)
        })
      })
      .then(function () {
        self.loading = false
      })
  },

  handleRetry() {
    this.loadAllData({ forceRefresh: true })
  },

  handleInput: debounce(function (e) {
    if (this.data.isLoading || this.allData.length === 0) {
      wx.showToast({ title: '数据加载中，请稍候', icon: 'none' })
      return
    }
    this.refreshResults(e.detail.value)
  }, DEBOUNCE_TIME),

  /**
   * 重新计算并渲染结果（keyword 省略时沿用上一次输入）
   */
  refreshResults(rawKeyword) {
    const keyword = String(
      rawKeyword === undefined || rawKeyword === null ? this.lastKeyword : rawKeyword
    )
      .trim()
      .toLowerCase()

    this.lastKeyword = keyword

    const results = this.search(keyword)
    const visible = results.slice(0, MAX_RENDER_RESULTS)

    this.setData({
      searchResults: visible,
      resultCount: results.length,
      truncated: results.length > visible.length
    })
  },

  search(keyword) {
    if (!keyword || !this.allData.length) return []

    const results = []
    const list = this.allData

    for (let i = 0; i < list.length; i += 1) {
      const item = list[i]
      if (!item || typeof item !== 'object') continue

      const baseId = item.base_id == null ? '' : String(item.base_id)
      const name = item.name == null ? '' : String(item.name).toLowerCase()
      const pinyin = item.pinyin == null ? '' : String(item.pinyin)

      // 学号前缀匹配 / 姓名包含匹配 / 全拼包含匹配
      if (
        baseId.indexOf(keyword) === 0 ||
        name.indexOf(keyword) !== -1 ||
        pinyin.indexOf(keyword) !== -1
      ) {
        results.push(item)
      }
    }

    return results
  },

  handleLogoError(e) {
    // 本地图片加载失败时便于在 vConsole / 真机调试里定位
    console.warn('[logo] 加载失败', e && e.detail)
  },

  // 分享给朋友
  onShareAppMessage() {
    return {
      title: '叔蘋奖学金得奖信息查询系统',
      path: '/pages/index/index',
      imageUrl: '/static/shuping_logo.png'
    }
  },

  // 分享到朋友圈
  onShareTimeline() {
    return {
      title: '叔蘋奖学金得奖信息查询系统',
      path: '/pages/index/index',
      imageUrl: '/static/shuping_logo.png'
    }
  }

})
