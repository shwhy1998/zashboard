# zashboard (sing-box Edition)

<p align="center">
  <img src="./readme/pc.png" height="300">
  <img src="./readme/mobile.png" height="300">
</p>

面向 `sing-box` 本地管理接口的轻量级静态 Web 控制面板分支，基于 [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) `v3.30.0`（上游已归档）拆离并重新聚焦，同时支持 **混合模式（Clash API + 原生 gRPC）**、**单 Clash API** 与 **单原生 gRPC** 三种连接模式。

> **重要说明（使用前必读）**
> - **三项目配套联动**：本项目与 `luci-app-proxylab`、`luci-app-dnslab`（自用配套插件，目前为私有仓库）存在配套联动设计，建议搭配使用；单独部署时需自行保证后端接口与配置兼容，独立拆分场景不在维护与 Issue 受理范围内。
> - **专一聚焦**：本仓库仅面向 `sing-box`，已移除 Mihomo / Honk / dae / FakeIP / DNS 诊断 / Clash Provider 等无关功能与按钮，完整保留原项目 MIT 许可证与原作者署名。

## 适用人群与劝退说明（不是所有人都适合）

本分支是针对 `sing-box` 做了大量减法的专用面板，以下情况请直接选用其他面板：

- **仅支持 `sing-box` 内核**：Mihomo / Clash Meta / Honk / dae 等内核的相关接口、外部策略集合（Provider）、FakeIP 与 DNS 查询页已全部删除，非 `sing-box` 用户完全不可用。
- **仅保留简体中文与英文**：其他多语言包已移除。
- **混合模式需要双接口配合**：推荐的混合模式（双状态点实时同步）要求 `sing-box` 同时开启 Clash API（默认 `9090`）与原生 gRPC API（默认 `9091`）并放行跨端口 CORS；搭配 `luci-app-proxylab` 可开箱即用，自建配置需自行补齐。

## 三种后端模式对比

| 对比项 | 混合模式（`hybrid`，推荐） | Clash API (`experimental.clash_api`) | 原生 sing-box API (`services: [{ type: "api" }]`, gRPC) |
| :--- | :--- | :--- | :--- |
| 通信方式 | Clash API（命令与完整显示）+ gRPC 实时流（策略组同步） | HTTP REST + WebSocket | gRPC-Web 流式推送 |
| 策略组与节点 | 完整展示、切换、自定义测速 URL + 实时推送同步 | 支持拉取、切换（仅 Selector）、测速、自定义测速 URL | 支持流式推送、切换、测速（不支持自定义测速 URL） |
| 路由规则页 | 完整显示规则列表 | 完整显示规则列表 | 不支持（返回空列表） |
| 清空 DNS 缓存 | 支持（`POST /cache/dns/flush`） | 支持（`POST /cache/dns/flush`） | 不支持 |
| 状态指示点 | 双状态点（左 Clash、右 gRPC，悬停显示各自状态） | 单状态点 | 单状态点 |
| 连接管理 | 实时列表与断开连接 | 实时列表与断开连接 | 服务端增量事件流（`NEW / UPDATE / CLOSED`）与关闭连接 |

日常配合 `luci-app-proxylab` 使用时，默认以 **混合模式（`hybrid`）** 一键直连。

## 已做的 sing-box 专项适配

- **混合驱动与双状态点**：支持 `hybrid` 模式，由 Clash API 负责完整展示与操作，原生 `SubscribeGroups` 流实时同步策略组变更；全站后端状态指示统一为混合模式双点、单模式单点。
- **日志类型解析**：跳过 `sing-box` 日志开头的 `[连接ID 耗时ms]` 前缀，按 `inbound`、`outbound/vless`、`dns` 等真实模块归类，筛选改为精确匹配类型。
- **日志级别兼容与 URL 参数消费**：默认级别为 `warning`，监听后端 `GET /configs` 返回的 `log-level` 自动同步；统一将 `warn` 规范化为 `warning` 以保证排序、筛选与高亮颜色正常。支持从 URL 消费 `logLevel` 与 `protocol=http|https` 参数并自动清理地址栏参数。
- **规则页默认隐藏内部入站**：默认隐藏 `inbound=dns-pin-in` 等内部规则，保持规则列表清晰可读。
- **策略组防误触**：对 `sing-box` 上非 `Selector` 的组（如 `URLTEST` 自动测速组）禁用手动切换点击并提示仅支持测速。
- **PWA 缓存刷新防重入**：设置页 PWA 刷新按钮增加防重入保护，避免重复触发缓存清理导致竞态。
- **驱动精简**：移除 `/providers/proxies`、`/providers/rules`、`/stats`、`/group/weights`、`/cache/smart/flush`、`/rules/disable` 等非 `sing-box` 接口调用，界面语言精简为简体中文与英文。

## 浏览器要求与使用提示

- **浏览器要求**：Chrome 111+ / Firefox 128+ / Safari 16.4+。
- **获取静态产物**：本仓库 **`gh-pages`** 分支已公开，可直接拉取其归档包（`https://github.com/shwhy1998/zashboard/archive/refs/heads/gh-pages.zip`）解压到 `sing-box` 的 `external_ui` 目录使用（`luci-app-proxylab` 已内置在线一键更新）。
- **更新后缓存刷新**：面板自带 PWA 缓存，更新后如仍看到旧页面请按 `Ctrl + F5` 强制刷新或点击设置页 PWA 刷新按钮。

## URL 自动连接参数

```text
http://<host>:9090/ui/#/?type=hybrid&protocol=http&hostname=<host>&port=9090&grpcPort=9091&logLevel=warning&secret=<secret>&grpcSecret=<secret>
```

ProxyLab 从面板根路径打开已保存的混合后端。使用 HTTPS 时，将上例中的 `http://` 和 `protocol=http` 分别替换为 `https://` 和 `protocol=https`。未设置密钥时可省略两个密钥参数。消费 `logLevel`、`protocol` 等参数后会自动清理地址栏。手动拼接链接时请对参数值做 URL 编码，勿分享含密钥的链接。

常用参数：

- `type`: `hybrid`（混合模式）、`clash`（默认）或 `singbox`（原生 gRPC）
- `protocol`: `http` 或 `https`（兼容旧版 `http=true` / `https=true`）
- `hostname`: 后端地址（IP 或域名）
- `port`: API 端口（混合模式下为 Clash API 端口）
- `grpcPort`: 原生 gRPC API 端口（仅 `hybrid` 模式，默认 `9091`）
- `logLevel`: 日志级别（如 `warning`，自动将 `warn` 规范化为 `warning`）
- `secondaryPath`: 可选二级路径（仅 `clash` / `hybrid` 模式）
- `secret`: 访问密钥，混合模式下用于 Clash API
- `grpcSecret`: 混合模式的原生 gRPC API 密钥，ProxyLab 默认与 `secret` 一致
- `label`: 可选后端备注标签

## 合规与免责声明

- 本项目仅为纯静态前端监控与控制界面，**不包含任何网络后端内核、服务器节点、订阅链接或访问教程**。
- 仅限家庭局域网本地管理、前端技术学习与合法授权网络环境测试，使用者须严格遵守中华人民共和国及所在国家/地区法律法规，严禁用于任何违法违规用途，一切责任由使用者自行承担。

## 鸣谢

- [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) — 本项目基于 `v3.30.0` 分支定制（MIT），完整保留原作者 `Zephyruso` 版权与许可证，衷心感谢原作者及所有上游贡献者
- [SagerNet/sing-box](https://github.com/SagerNet/sing-box) — 本地网络服务核心（GNU GPL-3.0-or-later），提供本地 gRPC / Clash API 协议定义
- 前端开源生态：Vue 3、Vite、Tailwind CSS、daisyUI、Heroicons、TanStack Table/Virtual、Three.js（MIT），以及 ConnectRPC / `@bufbuild/protobuf`、ECharts（Apache-2.0）

> **上游协议文件说明与非隶属声明**
> - `vendor/sing-box/daemon/started_service.proto` 源自 [SagerNet/sing-box](https://github.com/SagerNet/sing-box)（`Copyright (C) 2022 by nekohasekai`，GNU GPL-3.0-or-later），仅作 gRPC-Web 协议接口定义参考，继续受其原始上游许可证与版权条款约束。
> - 本项目为独立衍生前端，与 Zephyruso、SagerNet / sing-box 等上游项目或组织无任何官方隶属、合作或背书关系。

## 许可证

[MIT](./LICENSE) — Forked from `Zephyruso/zashboard` (`v3.30.0`).
