/**
 * wx.request 的最小 Promise 封装，支持 abort。
 * 统一以 text 返回，由调用方决定是否 JSON.parse。
 */

function request(options) {
  var aborted = false
  var task = null

  var promise = new Promise(function (resolve, reject) {
    task = wx.request({
      url: options.url,
      method: options.method || 'GET',
      timeout: options.timeout || 8000,
      dataType: 'text',
      enableCache: options.enableCache !== false,
      header: options.header || {},
      success: function (res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          var error = new Error('HTTP ' + res.statusCode)
          error.status = res.statusCode
          reject(error)
          return
        }
        resolve({ data: res.data, statusCode: res.statusCode })
      },
      fail: function (err) {
        var error = new Error((err && err.errMsg) || '网络请求失败')
        error.network = true
        error.aborted = aborted
        reject(error)
      }
    })
  })

  return {
    promise: promise,
    abort: function () {
      aborted = true
      if (task && task.abort) task.abort()
    }
  }
}

function parseJSON(data) {
  if (data && typeof data === 'object') return data
  return JSON.parse(String(data))
}

module.exports = {
  request: request,
  parseJSON: parseJSON
}
