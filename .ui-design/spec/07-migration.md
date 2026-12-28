# 07 旧项目迁移指南（v0.x 至 v2.0.0）

适用于从 `v1.6.0` 或更早版本升级的已有项目。先在旧目录之外单独解压新版规范包，直接从新版读取本指南。所有包内路径均相对包根。

## 1. 写入前盘点与备份【必须】

1. 定位项目中的 `.agents/skills/ui-design-<theme>/`、`.ui-spec/`、规则引用与源码内复制的 Token / 原语文件，追踪样式导入、主题切换与覆写变量。
2. 核对旧版与新版 `manifest.json` 的版本、主题、字节数与 SHA-256。
3. 在项目外备份旧目录、自定义修改与关键页面截图，记录恢复位置后再替换。

## 2. 版本差异与替换映射

### v1.6.0 → v2.0.0

完全向后兼容 `v1.6.0` 的全部 Token 键、公开组件 API 与样式导入顺序。本次将 Kettu 移动端（`KettuAI/ios`、`KettuAI/android`）与 AppFlowy 移动端深度融合为三类通用移动架构，并全面统一了规范文档的约束强度标记与泛化表述：

| 受影响处 | v1.6.0 现状 | v2.0.0 新契约 | 迁移动作 |
|---|---|---|---|
| **移动端场景与范式** | 仅覆盖收件箱分诊单场景 | 扩展为三类通用移动信息架构：分诊清单、移动会话（去厚重气泡 + 同心圆角 `ComposerTray` 键盘可折叠）、移动审批与审阅（单开手风琴 `NeedsYouCard` + `0.5px` 内缩线 + 双行号紧凑 Diff + 条件 `RequestBar`） | 按业务场景对照 `spec/02-layout.md` §3 与新增 `references/mobile-*.webp` 调整移动页面结构 |
| **文档一致性与约束分级** | `spec/03`、`04`、`05` 层级标记不齐；`spec/04` 含 `kbd` / `⌘K` 措辞与缺失 Radix 陷阱提醒；`spec/01` 边界表含 `kbd` | 全部 `spec/00`–`07` 统一采用 **【必须】/【推荐】/【参考】** 三层标记；明确 `Menu` / `CommandPalette` 快捷键仅保留底层静默能力；补充 `Popover`/`Menu` 的 `asChild` 禁套 `Tooltip` 说明 | 全量替换 `spec/`、`SKILL.md` 与 `references/`，按新评审表复核 |
| **非 React 原生映射** | `spec/05-non-react-guide.md` 停留在 v1.5 映射 | 补齐 Flutter / SwiftUI / RN 的同心托盘、内容贴合底抽屉、手风琴、Diff、自适应时间与字号缩放安全钳位映射 | 原生项目按 `spec/05-non-react-guide.md` 核对键盘折叠与字体缩放行为 |
| **100 分评审量表** | 移动端权重 10 分，轻盈度 25 分 | 调整为架构 20 / 轻盈度与同心几何 20 / 配色 15 / 排版 15 / 高密度控制 15 / 移动端整体性 15（门槛仍 ≥ 88） | 按 `spec/06-checklist.md` 逐维评分 |

### 历史版本关键差异速查（v0.x → v1.6.0）

| 版本跃迁 | 关键变更（无需逐版安装，直接一次升级至 `v2.0.0`） |
|---|---|
| `v1.5.0 → v1.6.0` | 【必须】禁用汉字/字母头像（改矢量人像图标 + 稳定 `identity` 底色）与可见快捷键文案；创作页上下文改为紧凑圆环、次要工具收纳进统一 `+` 菜单；移动端引入 AppFlowy 舒展卡片分诊。 |
| `v1.4.1 → v1.5.0` | 引入【必须】/【推荐】/【参考】三层约束强度与高密度安静预算（`≤ 1 solid`、`≥ 80% ghost`），丰富四类参考界面功能密度。 |
| `v1.4.0 → v1.4.1` | 落实反厚重原则：移除顶栏底线，所有必须细线降为 `0.5px`（5%–8% 透明度），次要按钮/搜索框/胶囊/选中行/直方图改无框轻底色。 |
| `v1.3.0 → v1.4.0` | 采用平实命名与大厂标准配色（`mono` 中性灰与蓝、`warm` 暖灰与橙），收敛标题/未读字重为 `500`，工具栏归属列表栏、通高详情栏配 `44px` 独立头，滑块永久保留零点刻线，引入 100 分评审量表。 |
| `v1.2.0 → v1.3.0` | 新增 `typography` 八档字体角色与 `identity` 稳定身份色；`WorkspaceShell` 新增可选 `toolbar`；`ComposerCard` 拆分 `.ui-composer__editor` 与同级 `strip`；预览台完全隔离。 |
| `v1.1.0 → v1.2.0` | 严禁 `@media (any-pointer: coarse)`，统一替换为 `(hover: none) and (pointer: coarse), (max-width: 599px)`；新增 `Button[size="xs"]`（24px）与 `SegmentedControl[size="xs" shape="pill"]`；禁用实心按钮降阶为中性静默底。 |
| `v1.0.0 → v1.1.0` | 双轨文本对比度（`secondary` ≥ 4.5:1、`muted` ≥ 3.0:1 且 ΔL ≥ 0.35）与深色层深严格递增；`SegmentedControl` 改 DOM 实测滑块；`InlineTrigger` 默认 `surface="ghost"`；增加 `[data-theme-switching="true"]` 防闪烁与 `.ui-mobile-scroll-clearance`。 |
| `v0.4.0 → v1.0.0` | **破坏性升级**：移除 `@radix-ui/themes`、`tokens/radix-theme.json`、`--ui-control-switcher-outline`、`--ui-shadow-float` 与 `{{radixNote}}`；切换至无头 `radix-ui` + 随包 `primitives/`，导入顺序改为 `tokens/tokens.css` → `primitives/primitives.css` → 应用样式。 |

## 3. 推荐迁移顺序与回退【必须】

1. **替换受管资产**：备份旧版后同步更新 `SKILL.md`、`spec/`、`tokens/`、`primitives/`、`references/` 与 `manifest.json`（从 `v0.x` 升级时安装 `radix-ui` 并待全部视图迁完后卸载 `@radix-ui/themes`）。
2. **排查回归红线**：确认零 `@media (any-pointer: coarse)`、零汉字头像、零可见快捷键字符、零 `Popover`/`Menu` `trigger` 内嵌 `Tooltip`。
3. **验证与清退**：执行类型检查、单测、构建与桌面/移动多视口复核；`v0.x` 迁移额外核对零 `@radix-ui/themes`、零 `--ui-control-switcher-outline`、零 `--ui-shadow-float` 残留。
4. **回退方式**：遇阻断性回归时从项目外备份恢复旧包、锁文件与样式入口并重新验证。

## 4. 核销记录模板【参考】

| 平台与视图 | 旧实现与依赖 | 新去向（原语/规范） | 主题与状态覆盖 | 结果与待办 |
|---|---|---|---|---|
| 桌面导航与清单 | 固定栏宽、装饰线、身份色借用状态色 | layout 参数、identity 色、稳定操作位 | 两套主题 × 浅深 | 记录对齐与选中态 |
| 移动分诊 / 会话 / 审阅 | 桌面压缩列表、单层输入区、全展开卡片 | AppFlowy+Kettu 三类架构、同心托盘、单开手风琴 | 390 / 430、浅深、键盘折叠 | 记录末项间隙与返回恢复 |
| 表单与创作 | 混用字号、平铺工具、可见快捷键 | typography 角色、`+` 收纳菜单、圆环状态 | 长内容、错误、输入法 | 记录焦点与草稿保留 |
