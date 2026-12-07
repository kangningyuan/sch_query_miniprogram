# 叔蘋奖学金查询小程序

[![GitHub license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/yourname/scholarship-miniprogram/blob/main/LICENSE)
![WeChat Mini Program](https://img.shields.io/badge/Platform-WeChat_Mini_Program-green.svg)

本小程序是基于原 GitHub Pages 项目 ([scholarship-query](https://github.com/kangningyuan/scholarship-query)) 迁移而来的微信小程序版本。

![demo](./readme_file/screenshot.webp)



现已上线微信，扫描下面二维码即可使用：

![demo](./readme_file/mini_program_code.png)

## 技术亮点 ✨

### 🚀 多 CDN + manifest 驱动加载
- `data_v2/manifest.json` 描述分片，客户端不写死分片数量
- 8 个分片（约 149KB/片，gzip 后约 25KB/片）
- 小程序端 18 个数据域名：jsDelivr 边缘、国内镜像、raw 前缀代理、githack / statically
- Web 端同源优先，外部 12 个 CORS 可用域名兜底
- manifest 竞速只用 10 个 bootstrap 域名，其余域名按健康度做分片兜底
- 每片校验记录数、字节数、SHA-256，允许不同分片来自不同 CDN
- 并发 4 + 跨域名重试 + 慢请求对冲
- 分片级本地缓存，二次启动秒开

### ⚡ 核心功能
- 支持 1W+ 条记录的即时搜索
- 智能拼音匹配
- 防抖优化（400ms 延迟触发）
- 加载进度、失败重试、`onShow` / 网络恢复自愈

## 迁移改造 🛠

| 原方案                  | 小程序方案                |
|-------------------------|-------------------------|
| 浏览器 Fetch API        | 微信 wx.request         |
| CDN 分片加载            | CDN 分片加载           |
| DOM 操作更新结果        | setData 数据绑定       |



## 使用说明 📖

### 开发环境搭建
```bash
# 克隆仓库

# 微信开发者工具 -> 导入项目
```



## 数据更新机制 🔄

### 数据发布流程
```mermaid
graph LR
A[更新 data/chunk_*.json] --> B[PR 自动合并到 main]
B --> C[GitHub Action 生成 data_v2 + manifest + tag]
C --> D[purge jsDelivr manifest 缓存]
D --> E[小程序/Web 下次启动按新 tag 加载]
```

- 数据维护流程不变：只改 `data/`；
- 分片数量由构建脚本自动决定，客户端不感知；
- 发布失败时线上仍是旧 manifest，旧 tag 永远可用；
- 契约详见 [docs/data-contract.md](./docs/data-contract.md)。


## 注意事项 ⚠️

1. **域名白名单配置**
   - 在小程序后台把以下 18 个域名加入 request 合法域名：
     `fastly.jsdelivr.net`、`testingcf.jsdelivr.net`、`cdn.jsdmirror.com`、
     `gh-proxy.com`、`v6.gh-proxy.org`、`hk.gh-proxy.org`、
     `gcore.jsdelivr.net`、`raw.githubusercontent.com`、`cdn.jsdelivr.net`、
     `ghfast.top`、`ghproxy.net`、`gh.zwy.one`、`cors.isteed.cc`、
     `rawcdn.githack.com`、`cdn.statically.io`、`moeyy.cn`、
     `ghproxy.homeboyc.cn`、`ghfile.geekertao.top`
   - 发现兜底另需（可选）：`data.jsdelivr.com`、`api.github.com`
     （与上面合计 20 个，正好是微信每类上限）
   - Logo 已改为主包内 `/static/shuping_logo.png`，不需要 `downloadFile` 域名

2. **代码包优化**
   - 主包大小需控制在 2MB 以内
   - 建议开启微信开发者工具的 "压缩代码" 选项

3. **数据安全**
   - 敏感字段在前端进行脱敏处理
   - 建议添加访问频率限制


## 联系 📞

> 项目维护者：袁康宁(9141)--上海叔蘋同学会IT组  
> 📧: yuankangning@outlook.com  
