# 05 渲染层、主题参数与宿主边界

## 1. 先找实际绘制和接收输入的一层

【必须】各端共享 [操作结果与状态恢复](03-states-and-copy.md)。先看项目已有组件和主题，再用平台能力弥补差异。保持同一应用中同类操作的位置、含义、尺寸与反馈一致；不同平台允许保留原生导航、触觉和菜单习惯。

| 渲染层 | 复用路径 | 需要自己处理 |
|---|---|---|
| React DOM（含承载它的 MyGo、Capacitor 等 WebView） | [Web 组件与样式](04-react-primitives.md) | 系统返回、视口与宿主桥接见下文 |
| 其他 DOM 界面 | 可复用 `tokens/tokens.css`，匹配结构时可选用原语样式 | CSS 不提供模态、键盘导航和状态逻辑 |
| 原生视图、Flutter 或自绘界面 | 集中读取 `tokens/tokens.json`，映射到平台主题 | 控件状态、语义树、焦点、手势、系统文字设置 |

【参考】React Native 的 [视图](https://reactnative.dev/docs/intro-react-native-components) 不直接消费 HTML 和 CSS。WASM 若只做计算，不改变界面路径；自绘画布则检查每个可操作区域的命中测试、读屏名称、值和可用动作。混合项目按区域判断一次，避免为同一按钮引入两个交互系统。

## 2. 参数换算与复用

【必须】平台主题集中转换，页面只取语义值。先用已选主题和外观，用户没有明确选择时跟随系统。切换后连同已打开的弹层一起核验。定向包只读取实际包含的主题。

| 源 | 落地与检查 |
|---|---|
| `themes.<id>.modes.<light或dark>` | 将 OKLCH 转入目标色域并保留透明度，叠加实际背景复查对比；暗色使用独立值。身份色跟对象键，状态另有文字或形状。品牌覆写按 [色彩职责](01-foundations.md) 和包内白名单。 |
| `base.typography.row` | 解析字体族、字重及带单位的字号与行高。当前 13px / 20px 在 [Flutter](https://api.flutter.dev/flutter/painting/TextStyle/height.html) 的 height 为 20/13，在 [React Native](https://reactnative.dev/docs/text-style-props) 的 fontSize 与 lineHeight 分别为 13 与 20。按平台逻辑单位表达，只让系统缩放一次；大字换行或撑高。 |
| `base.layout.measure` | 38em 随当前正文字号换算，受可用行宽限制。字号 16 时上限为 608 个逻辑单位，不能直接当 38。 |
| `base.motion.duration`、`base.radius` | 毫秒与长度分别换算，尊重减少动态效果。圆角按形状和平台裁切复核。无模糊材质时取主题 `glass.fallbackSurface`。 |
| `base.touch.minTarget` | 区分外观和点击范围。本库下限按 iOS 44×44 pt、Android 48×48 dp 核对。邻近控件的扩展区域不得重叠。 |
| `base.safeArea` | `top/right/bottom/left` 是浏览器 [env 表达式](https://developer.mozilla.org/en-US/docs/Web/CSS/env)，原生按窗口读取。`dockClearance` 是布局起点，不能当作系统遮挡高度。 |

## 3. 宿主、键盘与返回

【必须】先看宿主交给内容的可用矩形。每条边只处理剩余遮挡，区分系统栏、键盘和应用浮层。安全区与键盘重叠部分不能相加。对照 [Compose 窗口边距](https://developer.android.com/develop/ui/compose/system/insets-ui) 或 SwiftUI 的安全区布局，保留平台已做的避让。

- 宿主已经让内容止于键盘上方时，仅检查输入区能否滚入可见范围。若画面仍延伸到键盘后方，再补实际重叠量。打开、收起、旋转后各看一次当前字段与末项，避免关掉键盘后留下空白。
- 按平台顺序把返回交给当前输入法、最上层弹层或当前路由。一次已消费的事件不能继续回退宿主页。关闭后恢复草稿、选择与触发位置。抽屉内部仍可滚动时，不把普通滚动误判为关闭。滑动操作保留可点的替代入口。
- 【推荐】常用动作复用项目已有实现。若两个页面反复修补同一种错误恢复或抽屉手势，再提取共同部分。无需为不同的原生组件强造相同参数表。

按 [验收范围](06-checklist.md) 记录实际平台、输入方式、放大文字、键盘、返回与辅助技术结果。浏览器和参数测试不能证明原生手势、触觉、惯性及屏幕色域。
