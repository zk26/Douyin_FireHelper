# 项目上下文（AI 必读，不得自行修改本文件）

## 这是什么
抖音网页版「续火花」油猴脚本 + 多端配套工具。MIT，单人维护，主语言 JavaScript。
仓库：https://github.com/zk26/Douyin_FireHelper
主分支：main

## 三端形态
- 电脑端主交付物：油猴脚本 `.user.js`（Tampermonkey / Violentmonkey，Chrome/Firefox/Edge）
- 手机端：Android/ 目录，Kotlin（可能是原生或 WebView 套壳，需先侦察确认）
- Windows/：便携版 / headless，无安装器，JS 为主
- core/：共享逻辑；猴管/：管理端
- 现有模块（必须保留，不得重写）：App 编排器、Scheduler、FSM、SearchService、
  ChatService、MessageService、SenderService、RetryService、StatsService、
  HistoryService、CallbackService、UI（macOS 风格毛玻璃面板）

## 冻结契约（AI 不得协商、不得"优化"）
1. 版本号唯一真源 = 仓库根目录 `VERSION` 文件（纯文本，如 `5.2.20`）。
   三端版本号全部由构建脚本从它注入，禁止在任何源码里手写版本号常量。
2. `update/latest.json` 的字段结构冻结如下，不得增删改名：
   {
     "version": "字符串，必须等于 VERSION",
     "changelog": "字符串",
     "userscript": { "meta": "URL", "install": "URL" },
     "android":    { "url": "URL", "sha256": "字符串" },
     "windows":    { "url": "URL", "sha256": "字符串" }
   }
3. 更新源数组冻结为（顺序即优先级，可并行竞速，不得改成串行）：
   - Gitee 镜像仓库 update/latest.json
   - registry.npmmirror.com/douyin-firehelper-update/latest
   - raw.githubusercontent.com/zk26/Douyin_FireHelper/main/update/latest.json
   - cdn.jsdelivr.net/gh/zk26/Douyin_FireHelper@main/update/latest.json
   单源超时 2500ms；谁先返回「HTTP 200 + JSON 可解析 + version 合法」谁胜出；
   全失败读 GM_setValue / 本地缓存里的上次成功结果，静默返回，绝不弹错误框。
4. `@updateURL` 必须指向 `update/DouyinFireHelper.meta.js`（仅元数据头的小文件），
   `@downloadURL` 指向完整 `.user.js`。二者不可混用。
5. `@connect` 必须覆盖上述每个源的 host，以及 Gitee raw 重定向后的
   `raw.giteeusercontent.com`。漏一个域名 = 静默失败。
6. 隐私承诺：更新检查只发 GET 读取公开 JSON，不 POST、不上传任何本地数据、
   不带 Cookie、不携带任何 token。README 的隐私说明必须精确包含这句话：
   「仅读取公开的版本清单文件，不上传任何本地数据、不携带 Cookie」。

## 绝对禁止（违反即视为任务失败）
- 不引入任何新的 npm / Gradle 依赖（油猴端零依赖，Android 用现有网络栈）
- 不改动现有的发送、重试、状态机、搜索、聊天交互逻辑
- 不在客户端源码、配置、注释、示例里写入任何 token / 私钥
- 不做 Android 静默安装、不申请 REQUEST_INSTALL_PACKAGES
- 不自动覆盖 Windows 便携版自身文件
- 不把版本号比较写成字符串比较；必须 SemVer 数值比较，忽略 v 前缀
- 不新增轮询定时器；每天最多检查一次 + 面板提供「手动检查」按钮
- 不修改 LICENSE 和免责声明
- 不"顺便"重构、格式化、重命名与本任务无关的文件

## 验收方式
改完必须自己运行 `node scripts/verify-update.mjs`，全部断言通过才算完成。

---

# S1 侦察结论（已由人工确认，等效上下文）

## 1. 主 `.user.js` 真实路径
- 唯一真源（git 跟踪）：`猴管/DouyinFireHelper.user.js`
- 根目录 `DouyinFireHelper.user.js` 是 `scripts/build-version.mjs` 生成的副本，
  仅为了让 README / `@downloadURL` 有一个干净的根路径 URL；**不要手改**。
- `release/` 下的是未跟踪产物，不是真源。

## 2. Android 形态判定：WebView 套壳（走 S4 分支 B）
依据：`Android/app/src/main/java/top/ikee002/douyinfirehelper/Engine.kt`
用离屏 `WebView` 加载 `assets/user.js`（由 `core/injector.js` 剥离元数据头后
拼 `gm-shim.js` + `user.js` + `hookup.js`）。
→ **手机端无需独立更新实现，复用脚本内自检。**
注意 `core/gm-shim.js` 未实现 `GM_info` / `GM_openInTab`，脚本内必须有兜底。

## 3. 版本号注入点（4 处，全部由 build-version.mjs 写）
| 端 | 文件 | 锚点 |
|---|---|---|
| 油猴 | 猴管/DouyinFireHelper.user.js | `// @version` |
| 根副本 | DouyinFireHelper.user.js | 生成物，与上面逐字节一致 |
| Android | Android/app/build.gradle.kts | `versionName` / `versionCode` |
| Windows | Windows/package.json + Windows/main.js | `"version"` / 标题、托盘提示 |

`versionCode = major*10000 + minor*100 + patch`（5.2.20 → 50220）。

## 4. UI 插入点
- 面板容器：`#dfh-panel.dfh-win`（380px 宽），横幅插槽 `#dfh-update-slot`
- 手动检查按钮：设置弹层「高级」tab 内 `#dfh-upd-chk`
- CallbackService 事件格式：`POST http://localhost:${callbackPort||7788}/done`，
  body = `{ ...payload, ts: Date.now() }`，仅 `enableCallback` 为真时发送

## 5. 更新核心复用方式
`core/update-check.js` 是唯一算法实现（双模式：Node require / 浏览器 `DFHUpdateCore`），
由 `scripts/build-version.mjs` 内联进 `猴管/DouyinFireHelper.user.js` 的
`/* <<<DFH_UPDATE_CORE>>> */` … `/* <<<END_DFH_UPDATE_CORE>>> */` 标记之间。
Windows 端 `require` 同一份文件，不复制算法。

## 6. Windows 端更新提示（后续追加需求，优先级高于原「headless 不弹 UI」）
- 左下角 `#versionFoot` 显示 `v<版本> · 检查更新`，点击触发手动检查：
  已是最新 → toast「已是最新版本」；有新版 → 弹出更新弹窗。
- 启动时若有待处理更新，弹出 `#updateModal`（`z-index:150`，高于其它弹窗），
  内容为 changelog 列表，三个按钮：现在更新 / 休息时更新 / 取消。
- 现在更新 → 主进程 `shell.openExternal(latest.windows.url)`，**绝不覆盖自身文件**。
- 休息时更新 → 5 分钟空闲后执行；期间若开始续火（engineTaskRunning）则挂起到
  `done` 事件后执行。
- 取消 → 只关弹窗，`pendingUpdate` 存在 secureStore，重启后仍从底栏可以打开。
