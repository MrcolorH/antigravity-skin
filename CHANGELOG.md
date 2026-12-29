# 变更日志 (Changelog)

本项目所有重要更新与发布说明均记录在此文件中。各版本的完整演进细节与技术架构解析可点击对应版本的发布说明查阅。

---

## 📌 版本记录索引

| 版本 | 发布重点 | 详细说明 |
| :--- | :--- | :--- |
| **v0.5.2** | 修复 macOS 辅助功能权限已勾选但面板仍显示「未授权」的 TCC 进程归属问题（改用 LaunchServices 独立校验/申请 `AntigravitySkinAgent`），新增启动器构建签名指纹复用防止后续普通更新导致辅助功能授权失效，并补全 `platform-host.mjs` 热重启监听 | [RELEASE_v0.5.2.md](docs/releases/RELEASE_v0.5.2.md) |
| **v0.5.1** | 修复宽屏下 Markdown 表格左右被裁切、展示不全的问题（移除对 `[data-markdown-root]` 的 `contain: layout paint` 误命中，恢复原生 `.md-table-bleed` 宽屏破栏与列宽测量，并适配气泡卡片模式内收敛横向滚动） | [RELEASE_v0.5.1.md](docs/releases/RELEASE_v0.5.1.md) |
| **v0.5.0** | 全仓架构模块化重构、彻底移除已不需要的宿主 DOM 汉化引擎（包体与注入载荷大幅瘦身）、macOS 开屏启动器三线并行（路线 A 原生 CDP 抢跑铺黑与拖拽代理、路线 B 可选辅助功能 0 秒直拖、路线 C 内核注入顶部拖拽条）及多项隐藏 Bug 与泄漏修复 | [RELEASE_v0.5.0.md](docs/releases/RELEASE_v0.5.0.md) |
| **v0.4.2** | 修复长文本用户提问气泡底部溢出与缺少折叠按钮问题，调优浅色/深色壁纸下侧边栏透明度，强化右键/弹出菜单实时汉化与 macOS 启动过渡窗交接稳定性 | [RELEASE_v0.4.2.md](docs/releases/RELEASE_v0.4.2.md) |
| **v0.4.1** | 修复展开侧边栏后左侧对话节点选择器消失、标题/表格等区域行内代码样式异常及侧边栏「项目列表」分组标题与条目重叠的问题 | [RELEASE_v0.4.1.md](docs/releases/RELEASE_v0.4.1.md) |
| **v0.4.0** | 全面重构原版极简 UI 秩序与全壁纸普适可读性：去除左侧栏多余气泡并修复滚动标题重叠，修复右侧 `Antigravity Skin` 插件面板浅色暗底撞色并实现全壁纸高对比度，统一对话区轻玻璃卡片材质与原生「图片/文件在气泡外上方」的用户提问气泡结构 | [RELEASE_v0.4.0.md](docs/releases/RELEASE_v0.4.0.md) |
| **v0.3.9** | 合并社区 PR #3：修复 Retina / HiDPI 屏下场景壁纸 `renderDpr` 被封顶导致模糊与 UI 超采样选项失效的问题，避免重复重建 WebGL 上下文并优先加载原生分辨率 `scene-poster` 海报 | [RELEASE_v0.3.9.md](docs/releases/RELEASE_v0.3.9.md) |
| **v0.3.8** | 优化跨平台原生启动器遮罩体验（修复隐藏/最小化滞留前台、被遮挡后点击抢 Z 序闪烁、3px 溢出黑边与就绪点击穿透跳闪，Windows 同步支持拖放联动，macOS 严守零敏感权限原则），并在用量统计面板新增多账号隔离归属与「总量 / 账号」切换视图 | [RELEASE_v0.3.8.md](docs/releases/RELEASE_v0.3.8.md) |
| **v0.3.7** | 适配新版 Antigravity（修复主页/会话区因模型图标切换为 `gstatic.com` 引发的整屏磨砂遮罩、完整保留官方下雪动画，并同步更新汉化词典与流式监听跳过防抖优化） | [RELEASE_v0.3.7.md](docs/releases/RELEASE_v0.3.7.md) |
| **v0.3.6** | 修复覆盖安装官方客户端后内核注入状态残留误判、优化 macOS `agent` 模式「一键修复快捷方式 / 启动器」自动重启闭环，并在侧边栏面板新增紧凑型三步进度条 | [RELEASE_v0.3.6.md](docs/releases/RELEASE_v0.3.6.md) |
| **v0.3.4** | 核心架构回归「100% 零改包 / 零重签纯净启动」：安装默认不再修改官方 `app.asar` 与 macOS 数字签名，提供 Windows 全路径快捷方式参数注入（含任务栏固定栏与只读目录兜底）及 macOS 轻量单入口启动器；侧边栏面板支持按需开启与一键无损还原可选内核注入，全面加固 OAuth 授权隔离与本地服务/热更新安全校验 | [RELEASE_v0.3.4.md](docs/releases/RELEASE_v0.3.4.md) |
| **v0.3.3** | 升级插件交互方式：全面收口至「Antigravity Skin」独立侧边栏配置面板，移除原生设置页侵入式注入，集成动态壁纸、场景属性实时调参、素材库与面板交互；同步修复暗色主题下插件展开子菜单外框变浅问题 | [RELEASE_v0.3.3.md](docs/releases/RELEASE_v0.3.3.md) |
| **v0.3.2** | 修复 Windows 版顶部菜单栏在新版客户端 DOM 结构下残留浅色实底与字色误翻问题，重构「Antigravity Skin」侧边栏配置面板并实现与核心外观配置的实时双向同步 | [RELEASE_v0.3.2.md](docs/releases/RELEASE_v0.3.2.md) |
| **v0.3.1** | 修复「模型与用量」页面反重力看板设置卡片错位、开关样式与蓝灰状态异常，以及刷新页面后设置项消失与冷启动注入竞态问题 | [RELEASE_v0.3.1.md](docs/releases/RELEASE_v0.3.1.md) |
| **v0.3.0** | 完整集成反重力看板（`antigrative-dashboard`）、存量 `antigravity-pulse` 无损平滑替换、「模型与用量」原生单开关控制、统一中英文联动、Antigravity 2.35+ 环境变量凭据适配与零命令行更新自愈 | [RELEASE_v0.3.0.md](docs/releases/RELEASE_v0.3.0.md) |
| **v0.2.17** | 修复侧边栏打开网页时主会话区壁纸黑屏遮挡、辅助侧边栏浏览器视口清晰穿透与免模糊、主窗口会话路由 CDP 守护加固 | [RELEASE_v0.2.17.md](docs/releases/RELEASE_v0.2.17.md) |
| **v0.2.16** | 新增 AI 对话双模样式自由切换（气泡卡片 / 模拟原版无外框排版）、正文与表格直透壁纸、独立代码块磨砂底衬与高对比度保护 | [RELEASE_v0.2.16.md](docs/releases/RELEASE_v0.2.16.md) |
| **v0.2.15** | 修复语言服务超时崩溃与重启后插件脱落隐患（精准隔离外部开发服务 CDP 劫持、阻断 AI 流式输出与 Monaco 编辑器 DOM 监听风暴、安装脚本进程优雅退出与配置写入防竞态、macOS 官方 App 默认注入调试端口实现 Dock 原生秒级启动） | [RELEASE_v0.2.15.md](docs/releases/RELEASE_v0.2.15.md) |
| **v0.2.14** | 适配 Antigravity v2.33.0+ 默认禁用 CDP 调试端口变更，安装脚本自动注入 remote-debugging-port 启动参数与快捷方式全量自愈 | [RELEASE_v0.2.14.md](docs/releases/RELEASE_v0.2.14.md) |
| **v0.2.13** | 彻底修复冷启动/首页黑屏卡死（本地回环媒体 Blob 极速加载、开机首帧门控、i18n/ContrastGuard/CDP 冷启动全链路优化） | [RELEASE_v0.2.13.md](docs/releases/RELEASE_v0.2.13.md) |
| **v0.2.12** | 统一 AI 回复正文与工具链毛玻璃气泡形态、全语言容器容错与闭环适配 | [RELEASE_v0.2.12.md](docs/releases/RELEASE_v0.2.12.md) |
| **v0.2.11** | 适配 Antigravity 新版消息容器与 AI 对话框毛玻璃背景多维容错修复 | [RELEASE_v0.2.11.md](docs/releases/RELEASE_v0.2.11.md) |
| **v0.2.10** | 用户消息气泡展开态 50vh 最大高度限制、自包含平滑滚动与防嵌套重叠 | [RELEASE_v0.2.10.md](docs/releases/RELEASE_v0.2.10.md) |
| **v0.2.9** | 在线热更新后版本状态实时自动同步与闭环核验、陈旧缓存防倒退机制修复 | [RELEASE_v0.2.9.md](docs/releases/RELEASE_v0.2.9.md) |
| **v0.2.8** | 全面适配 Antigravity 2.30+ 容器架构、动态壁纸毛玻璃穿透修复、过渡层守护重连优化 | [RELEASE_v0.2.8.md](docs/releases/RELEASE_v0.2.8.md) |
| **v0.2.7** | 纯图片消息默认收起塌陷修复、提问文字与时间戳精准隔离、气泡最小安全底线防护 | [RELEASE_v0.2.7.md](docs/releases/RELEASE_v0.2.7.md) |
| **v0.2.6** | 排队消息卡片右侧按钮图标常态隐形与灰色圆点遮挡修复、徽标选择器精准隔离 | [RELEASE_v0.2.6.md](docs/releases/RELEASE_v0.2.6.md) |
| **v0.2.5** | 彻底消除冷启动穿插黑屏与白闪、重型场景壁纸分段解耦杜绝主线程卡死、退场 Seek 黑帧与死锁修复 | [RELEASE_v0.2.5.md](docs/releases/RELEASE_v0.2.5.md) |
| **v0.2.4** | 冷启动零黑屏秒级开屏引导、macOS 原生过渡层智能接力、开机时序与气泡阅读深度优化 | [RELEASE_v0.2.4.md](docs/releases/RELEASE_v0.2.4.md) |
| **v0.2.3** | 官方新版对话框文件统一气泡包裹、智能两行截断收起、50vh 视窗保护与经典折叠胶囊恢复 | [RELEASE_v0.2.3.md](docs/releases/RELEASE_v0.2.3.md) |
| **v0.2.2** | 输入栏 Gemini Live 实时语音按钮晶莹毛玻璃深度适配、全局搜索框图标隔离与汉化补全 | [RELEASE_v0.2.2.md](docs/releases/RELEASE_v0.2.2.md) |
| **v0.2.1** | 反重力最新版布局深度适配、穿透穿帮修复与滚动接缝防闪优化（Layout Thrashing Loop 修复） | [RELEASE_v0.2.1.md](docs/releases/RELEASE_v0.2.1.md) |
| **v0.2.0** | 壁纸交互穿透与按键响应系统（Hold-to-Interact / Alt 穿透 / WebWallGL 双轨网桥） | [RELEASE_v0.2.1.md](docs/releases/RELEASE_v0.2.1.md) |
| **v0.1.9** | 冷启动开屏体验优化与跨进程原子交接专项修复（消灭冷启动二次开屏闪烁 BUG-024） | [RELEASE_v0.1.9.md](docs/releases/RELEASE_v0.1.9.md) |
| **v0.1.8** | 开机补丁自愈守护、顶部状态栏可读性优化与透明面文字对比度守护引擎 | [RELEASE_v0.1.8.md](docs/releases/RELEASE_v0.1.8.md) |
| **v0.1.7** | Windows 开机动画补丁持久化与自愈守护（防止更新覆盖 `app.asar`） | [RELEASE_v0.1.7.md](docs/releases/RELEASE_v0.1.7.md) |
| **v0.1.5** | macOS & Windows 跨平台冷启动防闪与开屏影院级平滑接力专项版 | [RELEASE_v0.1.5.md](docs/releases/RELEASE_v0.1.5.md) |
| **v0.1.4** | 跨平台开机与开屏过渡体验专项封版（解决菊花复现与白屏跳变） | [RELEASE_v0.1.4.md](docs/releases/RELEASE_v0.1.4.md) |
| **v0.1.3** | 外观配置面板与热更新版本比对紧急修复 | [RELEASE_v0.1.3.md](docs/releases/RELEASE_v0.1.3.md) |
| **v0.1.2** | macOS 平台稳定性与视觉体验专项优化（零改包、零黑屏启动） | [RELEASE_v0.1.2.md](docs/releases/RELEASE_v0.1.2.md) |
| **v0.1.1** | Wallpaper 素材库重磅集成（Wallpaper Engine 深度兼容、4K/60fps WebGL2 场景渲染、双缓冲原子换轨） | [RELEASE_v0.1.1.md](docs/releases/RELEASE_v0.1.1.md) |

---

> 💡 更多历史故障排查报告与专项技术方案，请参考 [docs/bugs/](docs/bugs/README.md) 与 [docs/plan/](docs/plan/Wallpaper素材库集成/README.md)。
