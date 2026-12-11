<p align="center">
  <img src="https://free.picui.cn/free/2025/11/23/69226264aca4e.png" width="100" height="100" alt="续火花助手">
</p>

<h1 align="center">续火花助手</h1>

<p align="center">
  <strong>抖音聊天自动续火油猴脚本</strong>
</p>

<p align="center">
  <a href="https://github.com/zk26/Douyin_FireHelper/releases"><img src="https://img.shields.io/github/v/release/zk26/Douyin_FireHelper?style=flat-square" alt="Version"></a>
  <a href="https://github.com/zk26/Douyin_FireHelper/blob/main/LICENSE"><img src="https://img.shields.io/github/license/zk26/Douyin_FireHelper?style=flat-square" alt="License"></a>
  <img src="https://img.shields.io/badge/Tampermonkey-✅-brightgreen?style=flat-square" alt="Tampermonkey">
  <img src="https://img.shields.io/badge/平台-抖音-blue?style=flat-square" alt="Platform">
</p>

---

## 功能特性

| 功能 | 说明 |
|------|------|
| 🔍 **自动搜索** | 自动搜索并进入聊天窗口 |
| 👥 **多用户支持** | 支持批量用户，顺序/随机发送 |
| 🔥 **火花识别** | 自动识别火花天数、重燃状态、即将消失状态 |
| 📝 **消息模板** | 自定义消息，支持占位符动态替换 |
| 🔄 **自动重试** | 失败自动重试，指数退避，用户不存在自动跳过 |
| ⏰ **定时发送** | 支持固定时间或随机时间范围 |
| 📊 **状态面板** | 实时显示发送进度、火花天数、倒计时 |
| 📋 **历史日志** | 完整操作记录，支持导出 |
| 🌙 **深色/浅色** | macOS 风格毛玻璃 UI，支持主题切换 |
| 🔔 **后端回调** | 支持通知外部程序（可选） |

## 安装

### 1. 安装油猴扩展（不会的参考其他帖子）

- [Tampermonkey](https://www.tampermonkey.net/) (推荐)
- [Violentmonkey](https://violentmonkey.github.io/)

### 2. 安装脚本

**方式一：Raw 链接一键安装（推荐）**

- jsDelivr 镜像（国内直连）：`https://gcore.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/DouyinFireHelper.user.js`
- GitHub Raw（需能访问 GitHub）：`https://raw.githubusercontent.com/zk26/Douyin_FireHelper/main/DouyinFireHelper.user.js`

打开链接后油猴会自动弹出安装页，点「安装」即可。

**方式二：手动复制代码**

1. 前往 [Code](https://github.com/zk26/Douyin_FireHelper) 下载最新 `DouyinFireHelper.user.js` 文件
2. 打开 Tampermonkey 管理面板
3. 点击 "+" 新建脚本
4. 粘贴代码并保存

## 使用方法

### 基本使用

1. 安装脚本后，打开 [抖音网页版私信](https://www.douyin.com/chat)
2. 页面右上角会出现 🔥 悬浮按钮，点击打开面板
3. 点击 **👥 用户** 选择要续火的好友
4. 设置发送时间（默认每天 00:01）
5. 等待自动执行，或点击 **立即发送**

### 面板说明

```
┌─────────────────────────────────────┐
│  ● ● ●  续火花助手                   │
│  ─────────────────────────────────── │
│  今日状态    │  用户状态              │
│  发送进度    │  重试次数              │
│  ─────────────────────────────────── │
│  下次发送    │  倒计时    │  火花天数  │
│  ─────────────────────────────────── │
│  [暂停] [定时] [重置]                 │
│  [设置] [日志] [用户] [天数]          │
│  ─────────────────────────────────── │
│  操作日志                            │
│  > 系统已就绪                        │
└─────────────────────────────────────┘

点击三个彩色圆点可最小化面板
最小化后火焰图标可拖拽移动
```

### 消息模板

支持三种状态的消息模板：

| 状态 | 默认模板 | 占位符 |
|------|----------|--------|
| 正常 | `续火 \| 火花已续 [天数] 天` | `[天数]` - 火花持续天数 |
| 重燃中 | `续火 \| 重燃中 [重燃进度]` | `[重燃进度]` `[重燃当前]` `[重燃总数]` |
| 即将消失 | `续火 \| 火花即将消失 [剩余天数]` | `[剩余天数]` - 剩余天数 |

### 设置说明

| 设置项 | 说明 |
|--------|------|
| 发送时间 | 固定时间或随机时间范围 |
| 随机时间 | 在指定范围内随机选择发送时间 |
| 启动延迟 | 页面加载后等待 N 秒再开始 |
| 最大重试 | 每个用户最多重试次数 |
| 后端回调 | 完成后通知本地服务（可选） |
| 发送模式 | 顺序发送 / 随机发送 |

## 架构设计

```
App (编排器)
├── Scheduler      - 定时调度
├── FSM            - 状态机
├── SearchService  - 用户搜索
├── ChatService    - 聊天控制
├── MessageService - 消息构建
├── SenderService  - 消息发送
├── RetryService   - 重试管理
├── StatsService   - 统计记录
├── HistoryService - 历史日志
├── CallbackService- 后端回调
└── UI             - 界面渲染
```

## 技术栈

- 原生 JavaScript (ES2022+)
- 油猴 API (GM_setValue, GM_xmlhttpRequest, etc.)
- Slate 编辑器交互
- CSS Backdrop Filter (毛玻璃效果)

## 浏览器兼容

| 浏览器 | 支持 |
|--------|------|
| Chrome + Tampermonkey | ✅ 完整支持 |
| Firefox + Tampermonkey | ✅ 完整支持 |
| Edge + Tampermonkey | ✅ 完整支持 |
| Safari + Userscripts | ⚠️ 部分支持 |

## 常见问题

**Q: 为什么搜索不到用户？**

A: 请确保：
- 用户名完全一致（包括大小写）
- 用户在你的私信列表中
- 页面已完全加载

**Q: 为什么发送失败？**

A: 常见原因：
- 网络不稳定（会自动重试）
- 聊天窗口加载超时
- 编辑器未就绪

**Q: 如何手动触发发送？**

A: 点击面板上的 **立即发送** 按钮，或使用油猴菜单

**Q: 火花天数显示不对？**

A: 火花天数从抖音页面读取，如果显示异常可以点击 **📅 天数** 手动设置

## 隐私说明

- 所有数据存储在本地浏览器 (GM_setValue)
- 不收集任何个人信息
- 更新检查仅读取公开的版本清单文件，不上传任何本地数据、不携带 Cookie
- 仅在启用「后端回调」时连接 localhost，不连接其他任何服务器

## 更新

电脑端（油猴脚本）采用**双保险**，两者的判断都基于同一个 `update/latest.json`：

1. **Tampermonkey 自动更新**：元数据里的 `@updateURL` 指向只有几百字节的
   `update/DouyinFireHelper.meta.js`，油猴按自己的节奏比对 `@version` 后自动升级。
2. **脚本内提示**：脚本每天最多自检一次（不发轮询定时器），发现新版本时在面板顶部
   显示「发现新版本 vX.X.X」横幅，点「去更新」跳转安装页，点「稍后」本次不再提示。
   也可以随时在「设置 → 更新 → 检查更新」里手动检查。

其他两端：

- 手机端（Android）：面板与电脑端同源，不再单独实现更新检查；安装包请到
  [GitHub Releases](https://github.com/zk26/Douyin_FireHelper/releases) 手动下载 APK 覆盖安装。
- Windows 便携版：启动时后台自检一次；有新版会弹出**最高优先级**的更新弹窗
  （显示更新内容 + 三个按钮：现在更新 / 休息时更新 / 取消）。
  - **现在更新**：应用内直接下载并自动完成替换，无需打开浏览器。安装包优先下载到
    本软件所在目录；sha256 校验通过后，等程序退出时替换为新版并自动重启。
  - **休息时更新**：5 分钟内没有开始续火就自动完成上述更新；若这期间开始了续火，
    则等本次任务跑完再更新。
  - **取消**：弹窗关闭，但更新信息保留在左下角的版本号上，点它随时可以重新打开。
  - 快捷方式：软件放在桌面时更新完直接可用；放在其他目录时，更新会顺带在桌面创建
    「抖音续火助手」快捷方式，方便再次找到程序。
  - 左下角版本号（如 `v5.2.20 · 检查更新`）本身就是手动检查入口：已是最新会提示
    「已是最新版本」，有新版则重新弹出上面的更新弹窗。

更新源是四个节点：Gitee 镜像仓库 + 三个 jsDelivr 镜像节点（gcore / testingcf / jsdmirror），
四个源并行竞速（三个 jsDelivr 节点单源 2.5 秒超时，Gitee 保底源放宽到 8 秒），取**版本最高**的那个：只要有源返回比本地更新的版本就立即采纳，
否则等其余源到齐或超时再比一次——避免 CDN 的旧缓存先到，把「其实有新版」误判成「已是最新」。
某个源连不上会自动降级到下一个，全部失败时沿用上次成功的缓存并静默跳过，
**不影响脚本原有功能**。

## 开发

```bash
# 克隆仓库
git clone https://github.com/zk26/Douyin_FireHelper.git

# 安装脚本
# 将 DouyinFireHelper.user.js 复制到 Tampermonkey

# 测试
# 打开 https://www.douyin.com/chat 查看效果

# 发版前：改根目录 VERSION，然后注入三端版本号并生成 update/ 产物
node scripts/build-version.mjs

# 验收更新机制（14 条断言，含竞速 / 降级模拟）
node scripts/verify-update.mjs
```

## 更新日志

### v5.3.12

- Android 端 UI 全量重做为液态玻璃风格：鲜亮渐变底 + 半透明玻璃卡片 + 1dp 高光描边，新增底部导航栏（概览/配置/日志），间距统一 4dp 刻度
- 修复 Android 登录页不出二维码的问题：改用与 Windows 端一致的抖音 passport 专用扫码登录页 + 桌面 UA，并拦截 bytedance:// 等外部唤起
- Android release 包改用正式 keystore 签名（密钥保存在仓库外），后续版本升级可正常覆盖安装

### v5.3.11

- Windows 端更新改为应用内直更：点「现在更新」不再打开浏览器，弹窗内直接显示下载进度
- 安装包优先下载到本软件所在目录，sha256 校验通过后自动替换程序文件并重启
- 软件不在桌面目录时，更新完成后自动在桌面创建「抖音续火助手」快捷方式
- 下载失败或校验失败时旧版本不受影响，弹窗内提示后可重试

### v5.3.10

- 版本号刷新发布：功能与 v5.3.9 一致，无功能性改动
- Windows 便携版产物固定命名为「抖音续火助手.exe」（无版本号），线上资产对应 `DouyinFireHelper.exe`

### v5.3.9

- 更新源把 Gitee（`ikee002/Douyin_FireHelper`）固定为保底源：单源超时放宽到 8 秒
- 其余 jsDelivr 节点失败或返回旧缓存时，会等 Gitee 返回后再定论，不再提前误判「已是最新」
- 每个主题的插画统一放在左侧边栏底部空白处，右上角不再放任何插画
- 可爱风少女立绘去底（移除棋盘格背景），并扩展到更多页面
- Windows 便携版产物固定命名为「抖音续火助手.exe」，不再带版本号

### v5.3.3

- 更新源新增 Gitee 镜像仓库（`@connect` 同步补上 `gitee.com` 与 `raw.giteeusercontent.com`）
- 更新检查改为取版本最高的结果：不再被 CDN 旧缓存抢先误判「已是最新」，比本地新时仍然立即返回
- 手机端与 Windows 内嵌页的适配层白名单同步放行 Gitee 两个域名（只读 GET、不带凭据）

### v5.3.2

- 修复登录窗口一直转圈打不开：补上缺失的 `BrowserView` 导入（此前点「登录」即抛 ReferenceError）
- 登录状态事件在预加载层缓存回放，页面脚本接管前不丢失 loading/ready 状态
- 登录卡片尺寸上报晚于页面就绪时也能立即展开视图，不再出现空白卡片
- 手机端注入资产与源同步：补齐更新自检与 5.2.20 之后的功能，并带上安全修复（`GM_xmlhttpRequest` 只放行 localhost 与三个更新源，不再携带 Cookie）
- 原生宿主（手机端 / Windows 内嵌页）现在能真正完成脚本内更新自检：适配层提供 `GM_info` 版本号，并放行三个更新源的只读 GET
- 清理历史构建产物

### v5.3.1

- 与 v5.3.0 内容一致，本次仅提升版本号并作为 Latest 发布，用于验证三端更新推送链路

### v5.3.0

- 登录窗口重做：内嵌抖音专用登录页（扫码 + 手机号），修复小窗口下显示残缺
- 登录窗口改用主进程 BrowserView 定位，拦截 `bytedance://` 唤起 App 的系统弹窗
- 侧边栏版本徽标文字垂直居中
- 更新源移除不可达的 jsdelivr.b-cdn.net，改为三源并行竞速

### v5.2.21

- 新增版本自检：四个 jsDelivr 镜像节点并行竞速，单源 2.5 秒超时
- 四个源全部连不上时静默降级（沿用上次成功的缓存），不影响脚本原有功能
- 面板新增「发现新版本」横幅：去更新 / 稍后；设置页新增「检查更新」按钮
- Windows 便携版新增启动更新弹窗（现在更新 / 休息时更新 / 取消），左下角版本号可点击检查
- 版本号统一由根目录 `VERSION` 注入三端，新增 `update/latest.json` 与 `meta.js` 发布产物
- 修复：README 的 Raw 安装链接指向不存在的脚本路径

### v5.2.20

- Windows 便携版统一版本号为 5.2.20
- 修复 `imapi.douyin.com` 接口 CORS 头重复导致会话列表刷新中断
- 补齐接口预检请求所需的 CORS 响应头
- 新增顺序 / 随机发送模式并可在设置中切换
- 按新版模板统一正常、重燃、即将消失消息
- 增强火花状态识别，面板显示实际识别到的最大天数
- 优化登录流程与好友列表自动获取
- 新增版本自检：面板横幅提示新版本，支持「去更新 / 稍后」
- 设置面板新增「检查更新」按钮，更新源四路并行竞速、2.5 秒超时
- 版本号统一由根目录 `VERSION` 注入，新增 `update/` 发布产物

### v5.2.1

- 修复多用户顺序发送卡住的问题
- 优化发送等待时间，加快多用户处理速度
- 简化界面按钮布局
- 优化天数逻辑：优先使用自动识别的天数
- 三个彩色圆点都可最小化面板
- 最小化图标支持拖拽移动

### v4.0.0

- 全新架构设计，模块化重构
- 新增火花"即将消失"状态识别
- 修复状态机事件不触发的问题
- 改进发送成功判断逻辑
- 严格聊天对象验证，防止误发
- 添加用户不存在检测，跳过无效重试
- 优化日志批量写入性能
- 随机模式改为队列制，体验更稳定

### v3.0.0

- 多用户支持
- 火花天数识别
- 重燃状态检测
- 自动重试机制
- 毛玻璃 UI 界面

## 许可证

[MIT License](LICENSE)

## 免责声明

本脚本仅供学习交流使用。使用本脚本产生的任何后果由用户自行承担。请遵守抖音平台相关规定。

## 支持

- [提交 Issue](https://github.com/zk26/Douyin_FireHelper/issues)
- [提交 PR](https://github.com/zk26/Douyin_FireHelper/pulls)

---

<p align="center">
  如果觉得有用，请给个 ⭐ Star 支持一下！
</p>
