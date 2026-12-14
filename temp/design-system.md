# 跨应用统一外壳设计规范（顶栏 + 底栏）

> 版本 2.0 · 2026-12-14
> 原则：**外壳统一，内容自由**。顶栏与底栏是跨应用不变的框架层；主题色、内容组件与特色设计由各应用自行决定。
> 来源：frontend/src/components/AppShell.tsx、frontend/src/styles/app.css、frontend/src/styles/tokens.css（当前取值仅作示例）

## 0. 统一边界

| 层级 | 是否统一 | 说明 |
|---|---|---|
| 顶栏 | **强制统一** | 高度、材质、滚动行为、标题动效、操作位布局 |
| 底栏 Dock + 悬浮球 | **强制统一** | 几何、玻璃配方、指示器、动效、避让距离 |
| 外壳令牌 | **角色统一，取值可换** | 画布、表面、前景、强调色由各应用注入 |
| 主题色 | 应用自定 | 只需满足角色契约与对比度要求 |
| 内容区组件 | 应用自定 | 列表、卡片、图表、特色交互均不约束 |
| 品牌表达 | 应用自定 | 通过内容区标题、卡片、空态、图标造型表达 |

一句话：**统一骨架与材质，不统一配色与内容。** 换一个应用，颜色和功能可以完全不同，但顶栏和底栏应当像同一个产品的同一块模具。

## 1. 为什么只统一外壳

- 用户在不同应用间切换时，最先感知的是**框架位置**：标题在哪、返回/新建在哪、导航在哪、滚动时顶栏如何变化。这些一致，割裂感即消失。
- 主题色与内容形态是应用的个性来源，强制统一反而抹平差异。
- 因此本规范只约束「外壳层」的形状、材质、节奏与交互位置；颜色通过令牌注入，形状不随颜色改变。

### 1.1 三条不变式

1. **几何不变**：顶栏 54px、Dock 58px、FAB 48px，任何应用不得改动。
2. **材质不变**：液态玻璃配方、阴影层级、圆角阶梯保持一致。
3. **节奏不变**：外壳动效统一 140 / 190ms 与 ease-apple 曲线。

### 1.2 外壳视觉语言

同一套模具下，各应用通过以下变量形成家族感而非复制感：

- 相同的顶栏高度与滚动玻璃行为；
- 相同的 Dock 胶囊比例、内边距与指示器滑动；
- 相同的图标笔触（24 viewBox / 1.85 描边 / 21px）；
- 相同的安全区与触控目标策略；
- 不同的画布色温、强调色、内容排版与功能。

## 2. 外壳令牌契约

外壳只消费下列令牌。各应用必须提供同名变量，取值可完全自定义；未列出的令牌属于内容区，应用自由扩展。

| 令牌 | 要求 | 用途 | 当前示例（浅 / 深） |
|---|---|---|---|
| --bg-canvas | 必须 | 页面底色、玻璃着色基准 | #F5F4EE / #141413 |
| --bg-surface | 必须 | 卡片、列表、日期导航 | #FFFFFF / #1E1D1B |
| --bg-elevated | 建议 | Toast、抬升弹层 | #FFFFFF / #282724 |
| --fg-primary | 必须 | 主文本 | #141413 / #F5F4EE |
| --fg-secondary | 必须 | 次文本、未选中导航 | #53524D / #C4C2B8 |
| --fg-tertiary | 必须 | 元信息、弱化图标 | #66655E / #9E9C92 |
| --fg-on-accent | 必须 | 强调色上的文字与图标 | #FFFFFF / #141413 |
| --accent | 必须 | 品牌色、FAB、主操作 | #B84E2C / #D97757 |
| --accent-text | 必须 | 强调色文本/图标变体 | #A84424 / #E58E70 |
| --accent-soft | 必须 | 选中胶囊、浅色强调底 | rgba(184,78,44,.12) / rgba(217,119,87,.18) |
| --separator | 必须 | 发丝分隔线 | rgba(61,57,41,.10) / rgba(250,249,245,.10) |
| --separator-strong | 必须 | 抓手、强分隔 | rgba(61,57,41,.20) / rgba(250,249,245,.18) |
| --glass-bg | 必须 | Dock / 顶栏滚动态 | rgba(250,249,245,.84) / rgba(30,29,27,.82) |
| --glass-bg-dense | 必须 | 高密度玻璃 | rgba(250,249,245,.94) / rgba(30,29,27,.92) |
| --glass-border | 必须 | 玻璃 1px 描边 | rgba(255,255,255,.78) / rgba(250,249,245,.12) |
| --glass-ring | 必须 | 玻璃外环 | rgba(61,57,41,.08) / rgba(250,249,245,.06) |
| --glass-shadow | 必须 | 玻璃投影 | 见 2.2 |
| --glass-blur | 必须 | 模糊强度 | blur(28px) saturate(160%) |
| --r-sm / --r-md / --r-lg / --r-sheet / --r-pill | 必须 | 外壳圆角 | 10 / 14 / 18 / 24 / 9999px |
| --ease-apple | 必须 | 外壳曲线 | cubic-bezier(0.32,0.72,0,1) |
| --t-fast / --t-mid | 必须 | 外壳时长 | 140ms / 190ms |
| --safe-* | 必须 | 安全区 | env(safe-area-inset-*) |

### 2.1 强调色注入规则

- 应用只替换 --accent、--accent-text、--accent-soft 三件套，外壳形状保持不变。
- --accent-text 必须在 --bg-canvas 与 --bg-surface 上达到 **≥ 4.5:1**；不达标时向同色相加深/提亮，而不是降低透明度。
- --accent-soft 固定为 --accent 的 **12%（浅色）/ 18%（深色）** 透明版本，用于 Dock 指示器、选中态与浅底按钮。
- --fg-on-accent 必须与 --accent 达到 **≥ 4.5:1**（深色强调色配暖黑文字，浅色强调色配白字）。
- 外壳中所有强调色出现位置固定为：顶栏主操作胶囊、FAB、Dock 指示器与选中图标、焦点环、Sheet 主按钮。位置不变，只换颜色。

### 2.2 玻璃的推导公式

玻璃不是一组固定颜色，而是从应用的画布与表面推导出的材质。换色时按下列公式重算，外观才会保持一致：

```css
/* 浅色外壳：玻璃基色 = 画布提亮一档（当前 #F5F4EE → #FAF9F5） */
--glass-base:      #FAF9F5;
--glass-bg:        color-mix(in srgb, var(--glass-base) 84%, transparent);
--glass-bg-dense:  color-mix(in srgb, var(--glass-base) 94%, transparent);
--glass-border:    rgba(255, 255, 255, 0.78);
--glass-ring:      color-mix(in srgb, var(--fg-primary) 8%, transparent);
--glass-shadow:
  0 10px 28px rgba(20, 20, 19, 0.07),
  0 2px 6px rgba(20, 20, 19, 0.04),
  inset 0 1px 0 rgba(255, 255, 255, 0.85);
--glass-blur: blur(28px) saturate(160%);

/* 深色外壳：玻璃基色 = 表面色（当前 #1E1D1B） */
--glass-base:      var(--bg-surface);
--glass-bg:        color-mix(in srgb, var(--glass-base) 82%, transparent);
--glass-bg-dense:  color-mix(in srgb, var(--glass-base) 92%, transparent);
--glass-border:    color-mix(in srgb, var(--fg-primary) 12%, transparent);
--glass-ring:      color-mix(in srgb, var(--fg-primary) 6%, transparent);
--glass-shadow:    0 8px 24px rgba(0, 0, 0, 0.28);
```

- 浅色玻璃基色比画布亮一档，深色玻璃基色取表面色；这样在不同画布上都能保持同一“厚度”。
- 阴影使用**暖黑**（由画布最暗色推导的低透明度色），不使用纯黑冷灰。
- 不改变 blur 半径与饱和度；玻璃的“厚度感”来自 blur + saturate + 内描边三者组合。
- 画布为彩色时，玻璃会自动带同色温，这是允许的；不要额外叠加第二层色罩。

### 2.3 玻璃的唯一写法

```css
.liquid-glass {
  background: var(--glass-bg);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  box-shadow: var(--glass-shadow), 0 0 0 0.5px var(--glass-ring);
}
```

## 3. 顶栏（强制统一）

### 3.1 结构

```text
┌──────────────────────────────────────────────┐
│ 状态栏区域（画布同色，safe-top）                │
├──────────────────────────────────────────────┤ 54px
│ [滚动后淡入的页面标题]            [状态胶囊] [主操作] │
└──────────────────────────────────────────────┘
```

- 顶栏**不放大标题、不放 Logo、不放应用特色装饰**；页面身份由内容区 H1 承担。
- 左侧除可选返回按钮外不放置其他内容；返回按钮使用 18px、1.85 描边图标，命中区 44px。
- 移动端不设主操作按钮，新建入口统一为右下 FAB；≥1024px 才在顶栏右侧出现主操作胶囊。
- 状态胶囊（如离线提示）可替换为应用自己的状态提示，但必须沿用同一高度与胶囊形状。

### 3.2 规格

| 项 | 规格 |
|---|---|
| 高度 | calc(54px + --safe-top)，padding-top 为 --safe-top |
| 定位 | sticky top 0，z-index 25 |
| 内边距 | 左右 16px；≥1024px 左右 28px |
| 初始态 | 背景透明，下边框透明 |
| 滚动态 | --glass-bg + --glass-blur，下边框 --separator，过渡 190ms |
| 标题 | 17px / 600 / 字距 -0.015em，单行截断 |
| 标题动效 | 未滚动 opacity 0 + translateY(4px)；滚动后 opacity 1 + translateY(0)，140ms |
| 主操作胶囊 | 高 36px，左右 14px，圆角 full，--accent + --fg-on-accent，13.5px/600，图标 16px |
| 状态胶囊 | 高 36px（桌面 32px），12px/600，6px 圆点，颜色由应用语义决定 |

### 3.3 滚动态

- 主滚动容器 scrollTop > 36px 触发；切页时重新读取当前滚动位置。
- 玻璃只改变顶栏背景，不影响内容布局与滚动位置。
- 内容区顶部仅留 4px，使 H1 与顶栏保持紧凑的阅读起点。

### 3.4 状态栏

- theme-color 与状态栏背景同步 --bg-canvas。
- 原生端关闭 WebView 覆盖（overlay: false），图标深浅随主题切换。
- 首屏在 head 内联脚本预置 data-theme 与背景色，避免白闪。

## 4. 底栏 Dock 与悬浮球（强制统一）

### 4.1 几何

```text
                    ┌──────────────────────────┐
                    │  ●   ●   ●   ●   ●   ●   │  58px 高
                    └──────────────────────────┘  ← 距底 14 + safe
                                              (FAB 48px，距底 88 + safe)
```

| 项 | 规格 |
|---|---|
| 外层 | fixed，左右 0，底部 0，z-index 40，pointer-events: none |
| 外层内边距 | 上 24px，左右 16px + safe，下 14px + safe |
| 胶囊 | grid 等分，宽 100%，max-width 360px（≥768px 480px），高 58px，内边距 5px，圆角 full |
| 单项 | min-width / min-height 44px，图标 21px，无文字标签 |
| 指示器 | 距内边 5px，宽 calc((100% - 10px) / 项数)，圆角 full，--accent-soft |
| 指示器动效 | translateX 按索引位移，190ms ease-apple |
| 玻璃 | .liquid-glass（第 2.3 节） |

- 导航项 4–6 个；移植到 4–5 项时，网格列数与 --tab-count 同步修改；超过 6 项改用「更多」入口。
- 图标由各应用自绘，但必须遵守第 5 节的笔触与尺寸。

### 4.2 选中态

- 选中：图标 --accent-text，指示器 --accent-soft。
- 未选中：图标 --fg-secondary。
- 图标激活时内部形状以 currentColor 填充 0.16 透明度（可按图标复杂度微调至 0.18）。
- 切换页签触发 impactLight 轻触觉。

### 4.3 红点

- 6px 圆点，使用应用的危险色（当前应用为 --q1），定位于图标右上（top 10px / right 12px）。
- Dock 不显示数字计数；计数属于内容区表达。

### 4.4 悬浮球 FAB

| 项 | 规格 |
|---|---|
| 尺寸 | 48 × 48px，圆角 full |
| 位置 | right 16px + safe-right；bottom 88px + safe-bottom（Dock 上缘 72px 再留 16px） |
| 颜色 | --accent + --fg-on-accent，--accent-shadow |
| 图标 | Plus 20px，描边 2.3 |
| 交互 | active scale 0.92 |
| 显隐 | <1024px 显示；无主操作的页面不渲染 |

- FAB 与 Dock 的间距是固定关系，不随应用调整；这是外壳识别度的一部分。

### 4.5 内容避让与层级

- 页面底部留白 140px + safe-bottom，保证最后一行可滚出 Dock 与 FAB；桌面 48px。
- Toast 锚点 bottom 144px + safe-bottom，浮于 Dock 之上。
- 层级顺序：顶栏 25 < 侧栏 30 < Dock 40 < FAB 41 < Sheet 遮罩 60 < Sheet 61 < Toast 80。

### 4.6 桌面形态（≥1024px）

- Dock 与 FAB 隐藏，导航改为左侧浮动玻璃侧栏：展开 242px / 折叠 82px，圆角 22px，内边距 10px。
- 导航项高 44px，圆角 12px；选中 --accent-soft + --accent-text，未选中 --fg-secondary。
- 顶栏右侧出现主操作胶囊；内容 max-width 1120px、左右 28px。
- 侧栏与 Dock 使用同一玻璃配方与同一强调色位置，保证桌面/移动同源。

## 5. 外壳图标约定

- 24 × 24 viewBox，fill none，stroke currentColor，线宽 1.85，端点与拐角 round。
- Dock 图标 21px；顶栏操作图标 16–20px；状态圆点 6px。
- 激活态用同一路径的内部填充表达（0.16–0.18），不切换第二套图标。
- 品牌标记可使用更粗线宽（当前为 2.5），但只出现在内容区或桌面侧栏，不进入顶栏。
- 禁止 Emoji 与位图图标；图标造型由应用自定，笔触保持一致即可。

## 6. 外壳动效与触觉

| 场景 | 时长 | 曲线 |
|---|---|---|
| 顶栏玻璃切换 / 标题淡入 | 190 / 140ms | ease-apple |
| Dock 指示器、分段滑块 | 190ms | cubic-bezier(0.32, 0.72, 0, 1) |
| Sheet 上滑 / 遮罩 | 190 / 180ms | ease-apple / ease-out |
| 桌面弹窗 | 240ms | ease-apple |
| 按压反馈 | 140ms | 勾选 0.88、按钮 0.95、FAB 0.92 |

- 轻触觉 impactLight 用于：切页、勾选、开关、分段切换。
- prefers-reduced-motion: reduce → 动画与过渡降至 0.01ms，滚动改为 auto。
- 外壳不使用弹跳、旋转、视差等装饰性动效；动效只解释状态变化。

## 7. 应用特色如何保留

### 7.1 可以自由变化的

- 主题色与画布色温（浅色/深色各自一套）。
- 内容区排版、卡片形态、列表密度、图表与插画。
- 业务组件（任务行、想法卡、时间轴、日历、统计图等）。
- 图标造型、品牌标记、空态文案与插画。
- 页面 H1 的文案与副标题，以及内容区的分区方式。

### 7.2 不应变化的

- 顶栏高度、透明到玻璃的切换阈值与材质。
- Dock 高度、宽度上限、内边距、指示器几何与动效。
- FAB 尺寸、位置与色彩角色。
- 外壳圆角阶梯、玻璃配方、图标笔触、安全区策略。
- 底部 140px 避让与 Toast 锚点。

### 7.3 反割裂的做法

1. **换色不换形**：新应用只替换 --accent 三件套与画布/表面色，外壳组件代码原样复用。
2. **特色下沉**：独特交互放在内容区，不通过改造顶栏/底栏表达个性。
3. **同源材质**：即使画布是深绿或米黄，玻璃仍由画布推导，保持同一“厚度”。
4. **同一图标笔触**：图标造型可以不同，线宽、端点、尺寸必须一致。
5. **同一节奏**：所有外壳过渡使用 140/190ms 与 ease-apple，不因品牌调性改成弹跳或慢速。

### 7.4 示例：两个不同主题的应用

| 应用 | 画布 | 强调色 | 外壳 |
|---|---|---|---|
| A（当前） | #F5F4EE 暖纸 | #B84E2C 陶土红 | 54 / 58 / 48，玻璃，190ms |
| B | #F2F5F1 冷纸 | #2F6B4F 森林绿 | 54 / 58 / 48，玻璃，190ms |

两者的顶栏与底栏在形状、位置、材质、动效上完全一致，切换时只有色彩与内容变化，不产生框架跳变。

## 8. 无障碍与响应式

- 焦点环：2px --accent，offset 2px。
- 触控目标：移动端 ≥44 × 44px；桌面图标按钮可降至 32px。
- 语义属性：导航 aria-current=page；状态提示 role=status；图标按钮必须有 aria-label。
- 对比度：正文对 surface / canvas ≥4.5:1；强调色文本使用 --accent-text，不直接使用 --accent。
- 降级：prefers-reduced-transparency → 玻璃改为不透明画布色并关闭 blur；prefers-contrast: more → 分隔线与玻璃描边加深。
- 断点：
  - <768px：Dock 360px、页面左右 16px。
  - 768–1023px：Dock 480px、内容 720px。
  - ≥1024px：侧栏 242/82px、隐藏 Dock 与 FAB、内容 1120px、左右 28px。

## 9. 移植清单

1. 建立外壳令牌：复制第 2 节契约，填入本应用的画布、表面、前景与强调色。
2. 按 2.2 公式推导玻璃四件套（bg / border / ring / shadow）。
3. 实现顶栏：54px + safe，滚动 36px 触发玻璃，标题 17px 淡入。
4. 实现 Dock：58px 胶囊 + 44px 项 + 指示器；接入 FAB 48px。
5. 自绘导航图标，统一 24 viewBox / 1.85 描边 / 21px / 激活填充。
6. 接入安全区、轻触觉、状态栏同步（原生端）。
7. 用第 10 节红线走查，再对照第 0 节边界确认没有误改内容区。

## 10. 外壳红线

1. 顶栏 54px、Dock 58px、FAB 48px 不得改动；安全区必须叠加。
2. 顶栏与 Dock 只使用第 2 节令牌，不引入应用私有颜色变量。
3. 毛玻璃只出现在顶栏滚动态、Dock、桌面侧栏；内容卡片禁用 backdrop-filter。
4. Dock 指示器与选中态只换色，不改几何、不改动效时长。
5. Dock 项不显示文字标签；触控目标不小于 44px。
6. 页面底部留白 140px + safe，Toast 锚点 144px + safe。
7. 顶栏不放 Logo、大标题或应用特色装饰；品牌表达留在内容区。
8. 图标笔触统一 1.85 / 24 viewBox；不使用 Emoji 或位图。
9. 强调色文本必须走 --accent-text，并满足 4.5:1。
10. 外壳动效只用 140 / 190 / 180 / 240ms 与 ease-apple，不做品牌化改写。

## 附录 A：外壳令牌模板

将尖括号替换为本应用取值；注释标明了推导关系，不要直接改结构。

```css
:root {
  /* 1. 画布与表面（应用自定） */
  --bg-canvas: <应用主背景>;
  --bg-surface: <卡片/列表底色>;
  --bg-elevated: <Toast/抬升面>;

  /* 2. 前景（应用自定，保证对比度） */
  --fg-primary: <主文本>;
  --fg-secondary: <次文本>;
  --fg-tertiary: <弱化文本>;
  --fg-on-accent: <强调色上的文字>;

  /* 3. 强调色（应用自定，仅换这三项） */
  --accent: <品牌色>;
  --accent-text: <可读变体，≥4.5:1>;
  --accent-soft: <accent 12%（浅）/ 18%（深）>;

  /* 4. 分隔线 */
  --separator: <前景 10%>;
  --separator-strong: <前景 18%–20%>;

  /* 5. 玻璃（按 2.2 公式推导：基色 = 画布提亮一档 / 表面色） */
  --glass-base: <浅：纸白 #FAF9F5 类；深：var(--bg-surface)>;
  --glass-bg: <基色 84%（浅）/ 82%（深）>;
  --glass-bg-dense: <基色 94%（浅）/ 92%（深）>;
  --glass-border: <白 78%（浅）/ 前景 12%（深）>;
  --glass-ring: <前景 8%（浅）/ 6%（深）>;
  --glass-shadow: <暖黑低透明度投影>;
  --glass-blur: blur(28px) saturate(160%);

  /* 6. 外壳几何与节奏（固定，不改） */
  --r-sm: 10px;
  --r-md: 14px;
  --r-lg: 18px;
  --r-sheet: 24px;
  --r-pill: 9999px;
  --ease-apple: cubic-bezier(0.32, 0.72, 0, 1);
  --t-fast: 140ms;
  --t-mid: 190ms;

  /* 7. 安全区 */
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
}
```

color-mix 需要较新的 WebView；不支持时按同值预计算为 rgba() 写入，视觉等价。

## 附录 B：外壳层级顺序

| z-index | 元素 |
|---|---|
| 25 | 顶栏 |
| 30 | 桌面侧栏 |
| 40 | 移动端 Dock 层 |
| 41 | 悬浮球 FAB |
| 60 | Sheet 遮罩 |
| 61 | Sheet 内容 |
| 80 | Toast |

---

维护提示：本文件只约束外壳层。修改顶栏、底栏几何或玻璃配方时升级版本号；应用主题色与内容组件的变化无需更新本文件。
