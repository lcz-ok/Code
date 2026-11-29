# Code · AI 编程助手

Code 是一个可自托管的 AI 编程助手，支持 **Web、桌面端（Electron）与安卓端（Capacitor / PWA）**。
默认使用「炫酷」动态极光主题，可在设置中切换为「简朴」浅色主题；账户、对话与模型配置可同步到 GitHub。

- 在线地址：<https://lcz-ok.github.io/Code/>
- 默认管理员：`lczdyx2026` / `20141230` （首次登录后请尽快修改密码）

## 功能

- 注册 / 登录，密码使用 PBKDF2-SHA256（15 万次迭代）加盐哈希，不保存明文。
- AI 编程对话：流式输出、Markdown 渲染、代码块一键复制、停止生成、会话历史。
- 积分计费：**1 积分 = 10 令牌**，普通用户每月默认 **500 积分**，每月 1 号自动刷新；管理员积分无上限。
- 管理后台：
  - 用户管理：调整积分、启用 / 禁用、重置密码、删除用户、新增用户。
  - 模型配置：为**所有用户**统一配置模型（DeepSeek / OpenAI / Moonshot / 自定义代理）。
  - 全局设置：开放 / 关闭注册、每月默认积分、立即刷新所有积分。
  - 数据同步：把数据托管到 GitHub 仓库。
- 双主题：炫酷（默认）/ 简朴，可随时切换。
- PWA：可安装到桌面和安卓主屏幕，支持离线打开。

## 快速开始（Web）

项目是纯静态应用，无需构建：

```bash
npm run serve
# 打开 http://localhost:4173
```

> 密码哈希依赖 Web Crypto，请通过 `https://` 或 `localhost` 访问；直接用 `file://` 打开无法登录。

使用默认管理员账号登录后，进入「管理后台 → 模型配置」填写 API 信息即可开始对话。

## 配置 AI 模型

支持任意 OpenAI 兼容的 Chat Completions 接口：

| 服务 | Base URL | 模型示例 |
| --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| Moonshot | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| 自定义 / 代理 | 你的地址 | 你的模型名 |

在管理后台填写 **API 地址、API Key、模型名称**，可先点「测试连接」，保存后对所有用户生效。

> 浏览器直连第三方 API 可能受 CORS 限制。若提示跨域，请把 Base URL 换成你自己的反向代理地址（例如 Cloudflare Worker）。

## 积分规则

- 1 积分 = 10 令牌；消耗令牌数优先取接口返回的 `usage.total_tokens`，缺省时按字符估算。
- 普通用户每月额度默认 500 积分（= 5000 令牌）。
- 每月 1 号首次打开应用时自动刷新为当月额度，并清零「本月消耗」。
- 管理员可在用户管理中直接修改任意用户积分；也可在全局设置中立即刷新全员积分。
- 管理员账户积分显示为 `∞`，不扣积分。

## 数据存储与 GitHub 同步

默认使用浏览器本地存储（`localStorage`），开箱即用。若希望**所有设备共享同一份数据并保存在 GitHub**：

1. 在 GitHub 创建 Fine-grained Token，权限只需目标仓库的 **Contents: Read and write**（以及 Metadata: Read）。
2. 以管理员登录 → 管理后台 → **数据同步**。
3. 填写仓库所有者、仓库名、数据分支（默认 `data`，不存在会自动创建）与令牌。
4. 可选开启「共享此同步配置」：会把配置写入数据分支根目录的 `sync.json`，其他设备打开本站后自动连接同一份数据。
5. 点击「连接并同步」，页面自动刷新。

数据文件（位于数据分支）：

```
users.json          # 用户、积分、密码哈希
config.json         # 模型配置、全局设置
chats/<userId>.json # 每个用户的对话
sync.json           # 可选：共享同步配置
```

> **安全提醒**：GitHub 是代码托管平台，不是安全的用户数据库。若数据仓库是公开仓库，「共享同步配置」会把令牌写入公开文件，任何访问者都能读取；API Key 也会保存在 `config.json` 中。请使用仅限该仓库、可随时吊销的细粒度令牌，或改为私有数据仓库 / 自建后端。生产级多用户场景建议使用服务端 + 数据库。

## 桌面端（Electron）

```bash
cd desktop
npm install
npm start        # 开发运行
npm run dist     # 打包安装包（输出在 desktop/release）
```

Electron 会在本机启动一个只监听 `127.0.0.1` 的静态服务器再加载页面，因此 Web Crypto 与 PWA 能力正常。
打包 macOS / Windows / Linux 安装包需要对应系统与构建工具。

## 安卓端

**方式一：PWA（最快）**

用安卓 Chrome 打开在线地址 → 菜单 → 「添加到主屏幕」，即可像 App 一样全屏使用。

**方式二：Capacitor 打包 APK**

前置要求：Node.js 18+、JDK 17、Android SDK（含 `ANDROID_HOME`）。

```bash
npm install
npm run android:add     # 首次：生成 android/ 工程
npm run android:build   # 构建 Debug APK
# 产物：android/app/build/outputs/apk/debug/app-debug.apk

npm run cap:open        # 或用 Android Studio 打开
```

`capacitor.config.json` 中的 `appId` 为 `com.lczok.code`，可按需修改。

## 目录结构

```
index.html               # 入口
css/styles.css           # 双主题与全部样式
js/
  app.js                 # 启动与路由
  db.js                  # 账户、积分、会话、GitHub 同步
  crypto.js              # PBKDF2 密码哈希
  github.js              # GitHub Contents API 封装
  ai.js                  # 流式模型调用与令牌估算
  markdown.js            # 轻量 Markdown 渲染
  theme.js               # 主题切换
  views/                 # 登录、聊天、设置、管理后台
desktop/                 # Electron 桌面端
scripts/                 # 本地预览 / 构建 www
manifest.webmanifest     # PWA 清单
sw.js                    # Service Worker
```

## 部署到 GitHub Pages

仓库已启用 GitHub Pages（`main` 分支根目录）。修改代码后推送到 `main` 即可自动更新；`.nojekyll` 用于关闭 Jekyll 处理。

## License

MIT
