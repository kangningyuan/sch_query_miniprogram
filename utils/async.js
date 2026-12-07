function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms)
  })
}

/**
 * 带并发上限的 map；任一 worker 失败则整体 reject。
 */
function mapLimit(items, limit, worker) {
  var list = Array.prototype.slice.call(items || [])
  var concurrency = Math.max(1, limit || 1)

  return new Promise(function (resolve, reject) {
    var results = new Array(list.length)
    var cursor = 0
    var active = 0
    var finished = 0
    var failed = false

    if (!list.length) {
      resolve(results)
      return
    }

    function launch() {
      if (failed) return
      while (active < concurrency && cursor < list.length) {
        (function (index) {
          cursor += 1
          active += 1
          Promise.resolve()
            .then(function () {
              return worker(list[index], index)
            })
            .then(
              function (value) {
                results[index] = value
              },
              function (error) {
                failed = true
                reject(error)
              }
            )
            .then(function () {
              active -= 1
              finished += 1
              if (!failed) {
                if (finished === list.length) resolve(results)
                else launch()
              }
            })
        })(cursor)
      }
    }

    launch()
  })
}

module.exports = {
  delay: delay,
  mapLimit: mapLimit
}
