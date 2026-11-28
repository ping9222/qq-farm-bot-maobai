# 猫白 QQ 农场助手

本仓库包含助手核心、网页界面和微信取码服务源码，不包含 NapCat 程序或 NapCat Worker。QQ 扫码取码通过独立部署的外部网关连接；助手 NAS 部署配置位于仓库根目录的 `docker-compose.yml`。

## 本地开发

需要 Node.js、pnpm 和 Go。安装依赖后运行：

```sh
pnpm install -r
pnpm dev:all
```

## NAS 部署

Docker Compose 使用外部 `qq-farm-napcat` 网络连接单独部署的网关。先配置外部网关并创建该 Docker 网络，再复制 `.env.example` 为 `.env`，复制 `assistant.runtime.env.example` 为 `assistant.runtime.env`，填写网关地址和配对令牌后运行：

```sh
docker compose up -d --build
```

不要把 `.env` 或 `assistant.runtime.env` 中的真实凭据提交到 GitHub。NAS 发布包与公开源码包分开保存。
