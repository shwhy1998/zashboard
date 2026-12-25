# zashboard (sing-box Edition)

面向 `sing-box` 的精简 Web 面板分支，基于 [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) `v3.30.0`（上游已归档），支持 `hybrid`（Clash API `9090` + 原生 gRPC `9091`）、单 Clash API 与单原生 gRPC，与 [luci-app-proxylab](https://github.com/shwhy1998/luci-app-proxylab) 配套使用。

## 快速参考

- **静态产物**：位于本仓库 `gh-pages` 分支，`luci-app-proxylab` 构建时通过只读 Deploy Key 自动内置打包。
- **缓存刷新**：面板含 PWA 缓存，更新后如见旧界面按 `Ctrl + F5` 或点设置页刷新。
- **URL 自动连接参数**：

```text
http://<host>:9090/ui/#/?type=hybrid&protocol=http&hostname=<host>&port=9090&grpcPort=9091&secret=<secret>&grpcSecret=<secret>
```

## 许可证

[MIT](./LICENSE) — Forked from [Zephyruso/zashboard](https://github.com/Zephyruso/zashboard) (`v3.30.0`).
