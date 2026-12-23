---
name: ui-design-warm
description: >-
  用于新建界面、给现有产品增加功能、迁移旧规范、调整或审查页面（偏暖温润，v0.2.2）。
  指导功能归属、渐进式披露、跨端布局、控件与文案一致性，提供 React Web 及原生平台接入规范。
---

# UI 设计规范包（偏暖温润 / `warm` · v0.2.2）

**已有项目升级**。先在旧目录和自动发现路径之外单独解压新版，直接读取新版 `spec/07-migration.md`。先盘点旧接入、备份和本地差异，再替换受管文件。禁止直接解压覆盖。

首次安装时，本规范包可解压至 `.agents/skills/ui-design-warm/` 作为 Agent Skill 自动加载，也可解压至项目 `.ui-spec/` 目录由项目规则文件显式引用。

## 1. 开始设计

- **新建**。先读 `spec/00-principles.md`，按 §6 确定共用控件与产品专属操作。按 01 §8 和 03 §1 选取共用控件与状态，再按 02 §1、§6–7 决定窗口密度、手机导航和任务去向。
- **局部修改**。先核对现有任务、对象、频率、同类控件和入口。遵守 00 的共用规则，按影响范围读取下表，说明布局例外的依据。
- **完整迁移**。按 07 从旧功能清单逐项核对所有适用页面和状态。移动端重组任务，未经确认不能裁剪功能。

按钮和菜单只用能说清动作的最短常用词。禁止生造词、生僻词和整句说明。歧义或风险动作保留对象，按平台规范提供可访问名称。

按任务读取下列规范，所有色彩、圆角和间距取自包内语义 Token。

| 涉及内容 | 读取 |
|---|---|
| 桌面窗口与密度、侧栏、手机悬浮底栏与动态顶栏、搜索、多选、编辑及底部面板 | `spec/02-layout.md` |
| 共用控件尺寸与排版、图标、材质与降级、动效和胶囊控件 | `spec/01-foundations.md` |
| 按钮前景与背景配对、状态反馈、短标签、校验与确认 | `spec/03-states-and-copy.md` |

## 2. 平台接入

- Flutter、React Native 与原生桌面端按 `spec/05-non-react-guide.md` 映射 `tokens/tokens.json`，不绑定 Web 组件库。
- React Web（含 Capacitor、WebView 桌面端）使用 `lucide-react`（备选 `@phosphor-icons/react`，单项目只选一套）。无第三方 UI 库的轻量原型或沙箱可直接用 `tokens/tokens.css`。

正式 React Web 交付按 `spec/04-react-radix.md` 接入 `@radix-ui/themes`，遵循以下导入顺序。

```tsx
import '@radix-ui/themes/styles.css';
import './path/to/tokens/tokens.css';
import './styles/app.css';
```

- 从 `tokens/radix-theme.json` 读取基线 `<Theme>` props（`warm`: gray=`sand` accent=`bronze`），并在根节点同步 `data-theme`、`data-appearance` 与 `.dark`。
- **单一 CSS 覆写入口**：仅允许通过 `--ui-override-font-*` 与 `--ui-override-accent*` 调整字体和可选强调色；不要并行修改 Radix `accentColor` prop。

## 3. 交付

按 `spec/06-checklist.md` 实测适用场景。核对包版本、覆写白名单和文件摘要时查 `manifest.json`。
