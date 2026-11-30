# Code · AI 编程助手

Code 是一款 AI 编程助手，提供 **安卓 APK** 与 **电脑端应用**。界面使用邮箱账号体系，内置 12 个预设人机头像，默认「炫酷」极光主题，可切换「简朴」浅色主题。

- 下载应用：<https://github.com/lcz-ok/Code/releases/latest>
- 默认管理员账号仅首次初始化时在应用内创建，请登录后立即在「设置 → 账户」中修改默认密码。

## 应用下载

在 [Releases](https://github.com/lcz-ok/Code/releases/latest) 下载：

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| 安卓 | `Code-Android.apk` | 直接安装；需允许「安装未知来源应用」 |
| Windows | `Code-Windows-x64.zip` | 解压后运行 `Code.exe`，免安装 |
| Linux | `Code-Linux-x64.tar.gz` | 解压后运行 `Code`（如提供） |

安卓端与桌面端都是本地打包应用，不依赖浏览器打开网页。数据默认保存在本机；管理员可在后台把数据同步到 GitHub。

## 自动检测更新

- 应用每次启动时会自动检测 GitHub 上的最新 Release（至少间隔 6 小时），发现新版本会弹出提示，可查看更新说明并一键调起浏览器下载对应平台的安装包。
- 也可在「设置 → 关于 → 软件更新」中手动点击「检查更新」。
- 不希望接收某个版本的提示时，可在更新弹窗中选择「跳过此版本」。
- 下载新版 APK / Windows 包后直接安装覆盖即可完成升级，本地账号数据保留。

## 账号与头像

- 登录、注册均使用 **邮箱账号**，例如 `name@example.com`。
- **邮箱账号注册后不可修改**；管理员也不能改动账号名。
- 头像为 12 个预设「人机头像」，注册时选择，登录后可在「设置 → 账户」中更换；**只能从预设中选择，不能上传自定义图片**。
- 密码使用 PBKDF2-SHA256（15 万次迭代）加盐哈希保存。

## 模型配置（管理员）

管理员登录后打开 **管理后台 → 模型配置**，填写：

- **API 地址**（OpenAI 兼容接口，例如 `https://api.deepseek.com/v1`）
- **API Key**
- **模型名称**（例如 `deepseek-chat`）

保存后作为 **所有账号的默认模型** 生效。可先点「测试连接」。支持 DeepSeek、OpenAI、Moonshot 或自定义兼容接口；若接口未开放浏览器跨域（CORS），请改用支持 CORS 的代理地址。

普通用户默认直接使用管理员配置的模型，无需任何设置；也可以在「设置 → 模型」中填写自己的接口地址、API Key 和模型名称进行自定义（仅对本人生效，API Key 只保存在本设备）。自定义时留空的字段会自动沿用管理员配置，点「恢复管理员默认」即可清除自定义。

## 积分规则

- **1 积分 = 10 令牌**。
- 普通账号每月默认 **500 积分**（5000 令牌），每月 1 号首次打开应用时自动刷新，并清零「本月消耗」。
- 管理员可随时修改任意账号的积分，也可在全局设置中立即刷新全员积分。
- 管理员账号积分无上限，显示为 `∞`。

## 管理后台

管理员积分无上限，并拥有全部管理权限：

- **用户管理**：查看所有注册用户（含云端注册时间、本月 / 累计用量），调整积分、启用 / 停用、重置密码、删除账号、新增邮箱账号。
- **查看用户对话**：点击用户行的「对话」，可查看该用户上传到 GitHub 的全部聊天数据（只读）；「刷新云端数据」可拉取最新注册用户。
- **模型配置**：统一配置所有账号使用的模型。
- **全局设置**：开放 / 关闭注册、每月默认积分、立即刷新积分。
- **数据同步**：将用户、配置、对话同步到 GitHub。

## 数据同步到 GitHub

所有注册用户的账号与对话数据都会上传到 GitHub，管理员可在用户管理中查看。首次需要管理员配置一次：

1. 准备一个具有目标仓库 **Contents: Read and write** 权限的令牌（建议细粒度令牌）。
2. 管理员登录 → **管理后台 → 数据同步**，填写仓库所有者、仓库名、分支（默认 `data`，自动创建）与令牌。
3. 保持「共享此同步配置」开启（默认开启），让所有设备自动连接同一份云端数据（令牌会写入公开的 `sync.json`，请自行评估风险）。
4. 点击「连接并同步」。之后每台设备打开应用都会自动连接云端：注册即写入 `users.json`，聊天实时写入 `chats/<用户ID>.json`。

数据文件位于数据分支：

```
users.json          # 用户、积分、密码哈希、头像
config.json         # 模型配置、全局设置
chats/<userId>.json # 每个账号的对话
sync.json           # 可选：共享同步配置
```

> GitHub 是代码托管平台，不是安全的用户数据库。公开仓库中的密码哈希、API Key 与同步令牌均可被读取；生产级多用户场景请使用服务端数据库。

## 从源码构建

### 环境

- Node.js 18+
- 安卓：JDK 17 + Android SDK（`ANDROID_HOME` 指向 SDK，安装 `platforms;android-34`、`build-tools;34.0.0`）
- 桌面：Windows / macOS / Linux

### 安卓 APK

```bash
npm install
npm run build:www
npx cap add android        # 仓库已包含 android/ 时可跳过
cd android && ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

或使用：

```bash
npm run android:build
```

### 电脑端（Electron）

```bash
cd desktop
npm install
npm start                  # 开发运行
npm run dist               # 使用 electron-builder 打包安装包
```

也可以使用 `@electron/packager` 生成免安装版本：

```bash
cd desktop
node ../scripts/build-www.mjs ./www
npx @electron/packager . Code --platform=win32 --arch=x64 --electron-version=33.2.1
```

### 本地预览（开发）

```bash
npm run serve
# http://localhost:4173
```

## 目录结构

```
index.html                 # 应用入口（Electron / Capacitor 共用）
css/styles.css             # 双主题与全部样式
js/
  app.js                   # 启动与路由
  db.js                    # 邮箱账号、积分、会话、GitHub 同步
  avatars.js               # 12 个预设人机头像（内联 SVG）
  crypto.js                # PBKDF2 密码哈希
  github.js                # GitHub Contents API
  ai.js                    # 流式模型调用与令牌估算
  update.js                # 自动检测更新（GitHub Releases）
  markdown.js              # Markdown 渲染
  views/                   # 登录、聊天、设置、管理后台
android/                   # Capacitor 安卓工程
desktop/                   # Electron 桌面端
scripts/                   # 本地预览 / 构建 www
```

## License

MIT
