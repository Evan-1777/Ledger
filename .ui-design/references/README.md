# 参考产品、开源标杆与实机对照（v2.0.0）

本规范吸收了成熟大厂公开设计系统与 GitHub 高审美开源项目的真实工程源码，覆盖桌面高密度工具与三类移动端核心架构。包内 11 张 2× WebP 均为本仓库基于随包 `tokens/` 与 `primitives/` 实机渲染（隐藏预览台）。

## 1. 调研来源与吸收清单

主题色、按钮、输入和卡片参考 [shadcn.io](https://www.shadcn.io/design/) 的 OpenAI 和 Claude 设计文件。暗色扩展和紧凑控件见 `spec/01-foundations.md`。

| 原始来源 | 重点研究内容 | 本规范直接落地的规则 |
|---|---|---|
| [Kettu iOS / Android](https://github.com/KettuAI/ios) · [Android](https://github.com/KettuAI/android)（实读 `TabTopBar.swift`、`MainView.swift`、`AboveTabBar.swift`、`NeedsYouCard.swift`、`RequestBar.swift`、`ComposerTray.swift`、`MenuCard.swift`、`FittedSheet.swift`、`InboxView.swift`、`InboxDetailPage.swift`、`DiffPage.swift`、`DecisionCards.swift`、`Palette.kt`、`KettuTheme.kt`） | 移动端多场景一体设计：同心圆角悬浮输入托盘（`R_out = R_in + 5`）、键盘弹出折叠作用域条、单开手风琴决策卡片（`0.5px` 左缩进细线）、底栏上方条件 `RequestBar`、内容贴合 `FittedSheet`、双图标成对胶囊、双行号紧凑统一 Diff、自适应时间与字号缩放钳位 | 移动端会话型与审批审阅型架构（`spec/02-layout.md` §3B/C）、同心几何公式（`spec/01-foundations.md` §3）、自适应时间（`spec/03-states-and-copy.md` §5）、原生字号钳位（`spec/05-non-react-guide.md`） |
| [AppFlowy](https://github.com/AppFlowy-IO/AppFlowy)（实读 `mobile/presentation/`：`mobile_home_page.dart`、`mobile_home_page_header.dart`、`mobile_bottom_navigation_bar.dart`、`notifications/widgets/*`） | 移动端非桌面压缩思路：宽松 `56px` 顶栏（仅 1 个尾钮）、清晰分段节奏、大内距卡片行与底抽屉承载操作 | 移动端分诊清单型架构（`spec/02-layout.md` §3A）：`58px` 简头 ≤ 1 尾钮、时间分组柔底卡片、零行尾双按钮堆积 |
| [Kettu 桌面端](https://github.com/KettuAI/Kettu)（实读 `tokens.css`、`theme.css`、`scrollbars.css`、`docs/themes.md` 与双主题截图） | 「美就是一种生产力」、平实颜色命名、`0.5px` 细边、中文固定字重 | `0.5px` 单一边界原则、主题化滚动条与 `spec/01-foundations.md` |
| [Linear 设计系统](https://linear.app/now/how-we-redesigned-the-linear-ui) · [2026 改版实拍](https://linear.app/now/behind-the-latest-design-refresh) | LCH 感知阶梯、弱化非激活侧栏文字、高密度列表与通高详情分权 | 非激活侧栏退至 `secondary`、集合工具栏归列表栏、通高详情栏配 `44px` 独立头与 `0.5px` 接缝 |
| [Vercel Geist](https://vercel.com/geist/typography) · [Raycast](https://manual.raycast.com/action-panel) · [Claude](https://github.com/VoltAgent/awesome-design-md/tree/main/design-md/claude) | 半透明轮廓、递增暗色层深、暖灰纸面与安静的 `400/500` 显示字重 | 暗阶严格递增、Claude 风格主题、克制起点胶囊与安静度预算 |
| [Impeccable Craft Floor](https://github.com/pbakaus/impeccable) · [Emil Kowalski](https://github.com/emilkowalski/skills) · [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale) | 反廉价默认规则、评审量表、强 `ease-out` 动效闸门、12 阶色彩分工 | `spec/06-checklist.md` 100 分评审表、动效曲线与 `culori` 自动对比度测试 |

## 2. 本包实机视觉锚点（11 张 2× WebP）

| 视图 | 实机图 | 重点对照细节 |
|---|---|---|
| 议题工作区 · 1280×800 | [浅色](workspace-mono-light.webp) · [深色](workspace-mono-dark.webp) | 矢量人像图标头像（零汉字）；零快捷键文案；无底线工具栏 + 行内软色标签与微计数；通高详情栏仅 `0.5px` 左接缝 |
| 研究创作页 · 1280×800 | [ChatGPT 风格](focus-mono-light.webp) · [Claude 风格](focus-warm-light.webp) | 克制侧栏与无底线顶栏；顶行模式页签 + 右侧圆环上下文指示器；底行统一 `+` 菜单收纳次要工具 + 高频联网 + 模型与唯一发送钮 |
| 调色工具台 · 1280×800 | [深色](studio-mono-dark.webp) | 四段模式、撤销/重做/软打样/导出；左栏页签；画布悬浮 `0.5px` 工具胶囊；右栏直方图、曲线与分组零点刻线滑块 |
| 移动收件箱 · 390×844 | [浅色](mobile-inbox-mono-light.webp) · [Claude 深色](mobile-inbox-warm-dark.webp) | AppFlowy 式舒展分诊：`58px` 简头、宽松分段、「今天/更早」分组柔底卡、`38px` 矢量头像、零行尾按钮堆积、点入底抽屉、渐隐遮罩与隐藏滚动条 |
| 移动会话与任务流 · 390×844 | [浅色](mobile-session-mono-light.webp) · [Claude 深色](mobile-session-warm-dark.webp) | Kettu 式随身工作台：去厚重气泡（长回复平铺画布）、可折叠步骤执行行、顶部进度圆环、内联决策卡片、**同心圆角玻璃 `ComposerTray`（支持键盘折叠作用域条）** |
| 移动变更审阅台 · 390×844 | [浅色](mobile-review-mono-light.webp) · [Claude 深色](mobile-review-warm-dark.webp) | Kettu 式审批与审阅：**单开手风琴 `NeedsYouCard`（`0.5px` 左缩进细线对齐文字轴）**、双行号紧凑统一 Diff 与行内变更词高亮、底栏上方条件 `RequestBar` 胶囊 |

对照原则：**学的是信息归属、主次分层、同心几何、安静预算（`≤ 1` 主按钮 / `≥ 80%` 幽灵图标）与跨端双范式思维**，禁止照抄业务名称或硬套具体控件组合。
