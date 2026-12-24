# Collector

Collector 是一个支持离线使用的跨平台个人收集应用。通过 Web、桌面快捷键或移动端收集文字、链接、截图和文件，在收集箱中分类、检索、设置提醒，并跟踪任务进度。

[打开 Web 应用](https://collector.instantdb.pro) · [下载客户端](https://collector.instantdb.pro/#/download)

## 源码范围

| 目录 | 内容 |
| --- | --- |
| `web/` | React 界面、浏览器端数据访问、共享组件与客户端状态管理 |
| `desktop/` | Tauri 桌面与移动端应用、系统集成、离线缓存和通知 |
| `packages/i18n/` | 跨端本地化支持 |

本仓库仅发布 Collector 应用客户端。RealtimeDB 服务、数据库定义、网关、服务端自动化和运维配置均保留在私有环境中。客户端通过外部 SDK 和服务接口访问数据。Android 公开版本使用应用自带的轮询通知，未包含私有推送协议模块。

## 本地构建

准备 Node.js 24 和 pnpm。构建原生应用还需 Rust、Tauri v2 系统依赖和目标平台工具链。

开发者需先取得客户端依赖 `@unified-service/realtime` 和 `@unified-service/realtimedb-sdk` 的访问权限，原生构建还需能获取 `unified-realtime` crate。请在本机配置包源凭据。仅克隆本仓库无法独立搭建完整服务。

```sh
pnpm install
pnpm dev
```

本地开发的 Web 请求通过 Vite 代理到本机 8788 端口。请使用已获授权的兼容网关。构建前按需配置 `VITE_TICKET_URL`，发布自有客户端时请另行配置应用标识、更新地址和签名。

```sh
pnpm build
pnpm desktop
```

## 许可

Collector 客户端源码使用 [MIT 许可](LICENSE)。第三方组件和资源保留各自的许可。
