# 04 React 接入与组件组合

使用 React DOM 的浏览器和嵌入式 WebView 可直接复用随包组件。先检查应用已有封装和主题，优先复用符合 [行为约定](03-states-and-copy.md) 的实现。新接入按本章配置。混合应用的系统返回、安全区与键盘见 [宿主边界](05-non-react-guide.md)。

## 1. 必选依赖与样式导入顺序【必须】

- **必选依赖**：`react`、`react-dom`、`radix-ui`、`lucide-react`（单一线性图标库，禁止混用）。
- **强制导入顺序**（语义 Token 先声明、原语样式次之、业务布局最后）：

```tsx
import './path/to/tokens/tokens.css';
import './path/to/primitives/primitives.css';
import './styles/app.css';
```

## 2. 无闪烁主题切换与 Portal 继承【必须】

在 `document.documentElement` 同步主题与明暗属性；切换瞬间挂载 `data-theme-switching="true"` 抑制全部 CSS transition，待一帧重排后移除：

```ts
export function applyTheme(theme: 'mono' | 'warm', appearance?: 'light' | 'dark') {
  const root = document.documentElement;
  root.dataset.themeSwitching = 'true';
  root.dataset.theme = theme;
  if (appearance) {
    root.dataset.appearance = appearance;
    root.classList.toggle('dark', appearance === 'dark');
  } else {
    delete root.dataset.appearance;
    root.classList.remove('dark');
  }
  void root.offsetHeight;
  requestAnimationFrame(() => {
    delete root.dataset.themeSwitching;
  });
}
```

- `Tooltip`、`Popover`、`Menu`、`Dialog` 与 `Sheet` 均通过 `radix-ui` Portal 渲染至 `document.body`。属性挂在 `document.documentElement` 后，所有 Portal 自动继承当前主题、显式外观优先级、强调色覆写与材质降级规则。
- 若仅在局部容器设置 `data-theme`，须同步传入对应 `container` 或在挂载节点同步主题属性。

## 3. 单一品牌覆写入口【必须】

仅允许在应用样式的 `:root`（或主题作用域）通过白名单钩子定制字体与强调色：

- 字体：`--ui-override-font-sans`、`--ui-override-font-display`、`--ui-override-font-mono`
- 强调色：`--ui-override-accent`、`--ui-override-accent-hover`、`--ui-override-accent-soft`、`--ui-override-accent-text`、`--ui-override-accent-contrast`

主题化浏览器表面由 `primitives/primitives.css` 统一设置（`::selection`、`caret-color` 与细薄透明轨道滚动条）。`primitives/primitives.css` 保持零硬编码色值，根节点覆写覆盖同一根下的 Portal。`--ui-override-accent-text` 只改变文字角色；未提供时文字兼容回退到 `--ui-override-accent`，后者还会改变按钮底色、光标和使用实色的标记。悬停、前景、浅底分别验证，不能假定联动。焦点色不在覆写名单内。

## 4. 三层随包组件 API 与使用边界

从 `primitives/react/index.ts` 导入，按下列职责选择：

### 层级一：基础控件

| 组件 | 核心职责 | 关键 Props 与精密尺寸约定 |
|---|---|---|
| `Button` | 全部操作按钮 | `variant`（`solid` / `subtle` / `ghost` / `danger`）、`size`（`xs` 24px / `sm` 28px / `md` 随主题为 36px 或 40px，标准图标按钮为 36px）、`iconOnly`、`loading`（锁宽 + `aria-busy`）；`solid` 禁用态自动降阶为中性静默填充 |
| `InlineTrigger` | 无框轻量内联参数触发器 | `icon`、`label`、`tone`、`surface`（默认 `'ghost'`；可选 `'tinted'`）、`chevron`；高度 24px |
| `Badge` | 语义状态与等宽微计数 | `tone`、`tabular`；高度 20px |
| `Input` | 单行文本与搜索输入 | `size`（`sm` 28px / `md` 40px）、前置图标、`clearable`、`invalid`；移动端自动升至 16px 防缩放 |
| `SegmentedControl` | DOM 实测精对齐分段切换器 | `options`、`value`、`onValueChange`、`size`（`sm` 28px / `xs` 24px）、`shape`（`rect` / `pill`）、`pageLevel`（移动端 3–5 项满宽等分）；内置 WAI-ARIA 方向键焦点漫游；过窄自动降级 `<select>` |
| `PrecisionSlider` | 精密数值调节滑块 | 10px 胶囊槽（6px 填充，无外凸圆钮）、22px 桌面热区 / 44px 触控热区。双向调节用 `origin` 指定基准，刻线随量程定位，靠近端点时省略。读数用 `data-modified` 区分修改状态，支持点击重置 |

### 层级二：浮层与焦点

| 组件 | 核心职责 | 关键行为 |
|---|---|---|
| `TooltipProvider` / `Tooltip` | 图标与缩写延迟提示 | 默认延迟 350ms，绑定 `--radix-tooltip-content-transform-origin` 从 `scale(0.95)` 入场；应用根包裹 `TooltipProvider` |
| `Popover` | 筛选、参数与统一 `+` 工具浮层 | 绑定 `--radix-popover-content-transform-origin`，统一 `--ui-shadow-popover` 与 `0.5px` 发丝边 |
| `Menu` | 上下文与更多操作菜单 | 触发源原点与同心圆角（`12px` / `8px`）、30px 桌面项高、图标列对齐、`danger` 项与分割线。底层虽保留可选 `shortcut` 字段，但**默认可见 UI 严禁展示快捷键字符**【必须】 |
| `Dialog` | 居中模态与破坏性确认 | 焦点陷阱、`Escape` 关闭、关闭后焦点归还触发器 |
| `Sheet` | 侧翼检查器与移动端底部面板 | `side="right"` 或 `"bottom"`；`bottom` 内置窗口级指针垂直拖拽关闭、抓手 `touch-action: none`、`pointercancel` 安全归位、内部滚动隔离与可见关闭按钮 |

> **Radix `asChild` 常见陷阱【必须】**：`Popover` 与 `Menu` 的 `trigger` 使用 `asChild` 转发事件与 `ref`。**严禁在 `trigger` 内用 `<Tooltip>` 包裹 `<Button>`**，否则会阻断点击与聚焦导致弹层无法打开；需要悬停说明时，直接在 `<Button>` 上设置 `title` 与 `aria-label`。

### 层级三：按任务选用的薄壳结构与能力组件【推荐】

以下组件仅封装视觉外壳、无障碍键盘与插槽，不内置路由、数据请求或复杂业务状态机，**按需选用**：

- `ComposerCard`：桌面单焦点创作/对话输入容器（`top` / `children` / `footerStart` / `footerEnd` / 可选 `strip`）。默认省略 `strip`，避免冗余信息条带。
- `PrecisionList` / `PrecisionListRow` / `SectionHeader`：36px 桌面高密度单行对象清单（支持等宽 `code` 编号列、桌面 `hover/focus-within` 显露 `actions` 槽）。
- `WorkspaceShell` / `Sidebar` / `SidebarNavItem` / `MobileBottomBar`：多区工作区与移动端悬浮毛玻璃底栏外壳；可选 `toolbar` 与侧栏首行共用 `44px` 高度。宽屏（≥ 840px）默认启用 `framed` 内框画布；搭配 `MobileBottomBar` 的滚动区必须附加 `.ui-mobile-scroll-clearance`【必须】。
- `CommandPalette`：全局命令面板（同心圆角 `16px` / `8px`）。键盘唤起热键在后台静默监听，**不要在导航栏、按钮或输入框提示语上印刷唤起快捷键**【必须】。

### 移动端高阶组合配方（直接基于现有原语拼装，无需膨胀原语库）【推荐】

- **同心圆角 `ComposerTray`**：外层玻璃壳（`border-radius: 25px; padding: 5px; box-shadow: 0 0 0 0.5px var(--ui-border-hairline)`）包裹内层编辑卡（`border-radius: 20px`）与底行作用域条（软键盘激活时折叠隐藏）；内层工具区直接复用 `Popover`（统一 `+` 菜单）、`Button` 与 `Input`/自增 `textarea`（字号 ≥ `16px`）。
- **单开手风琴 `NeedsYouCard`**：外层单张 `20–22px` 圆角柔面卡配 `0.5px` 外环；行间使用 `padding-left: 54px` 的 `0.5px` 内缩分隔线；仅 `openId` 匹配项展开上下文与操作按钮，处理完成后将 `openId` 推至下一待决项。
- **条件浮现 `RequestBar`**：仅在 `pendingCount > 0` 且未处于审批页签时，渲染在 `MobileBottomBar` 上方 `8–10px` 处的胶囊按钮（`min-height: 48px`、最多 3 枚 `-7px` 负距矢量头像 + 计数摘要）。
- **内容贴合 `FittedSheet`**：基于 `Sheet[side="bottom"]`，避免在短内容底抽屉中写死固定 `min-height: 50vh`，让内容自然撑开并在超出视口时由内部滚动接管。

## 5. 组合时的职责【必须】

- `Button loading` 在受控状态生效后设置禁用与 `aria-busy`。不同入口仍须走同一提交守卫。用 `aria-live` 通知重要结果，避免逐字朗读流式内容。
- `Input invalid` 只标记 `aria-invalid`。页面保持标签可见，用 `aria-describedby` 关联具体错误；清空受控输入时传入 `onClear`。浮层关闭后若原触发点已卸载，页面要选择相邻可用目标。非模态保留背景可达。
- 页面保存筛选、稳定对象 ID 和草稿；关闭详情或抽屉时恢复触发位置。禁止用可能随排序变化的数组下标作选中键。
- 行主按钮打开对象，行尾动作与主按钮保持同级，禁止按钮嵌套按钮。图标按钮必须提供 `aria-label`。
- 表单通过 `onSubmit` 统一处理回车与点击，中文输入法合成期间（`e.nativeEvent.isComposing`）不截获回车。
- 排列触控按钮时留足扩展热区位置，注意祖先 `overflow` 与绝对定位裁切。

### 对象行示例

```tsx
<PrecisionList aria-label="待评审">
  {items.map((item) => (
    <PrecisionListRow
      key={item.id}
      code={item.code}
      title={item.name}
      selected={item.id === activeId}
      onSelect={() => setActiveId(item.id)}
      meta={<time dateTime={item.updatedAt}>{item.relativeTime}</time>}
      actions={
        <Button size="xs" variant="ghost" iconOnly
          aria-label={`归档 ${item.code}`} onClick={() => requestArchive(item.id)}>
          <Archive size={14} aria-hidden="true" />
        </Button>
      }
    />
  ))}
</PrecisionList>
```

### 文字与容器

```css
.detail {
  min-inline-size: 0;
  padding-inline: var(--ui-layout-inset);
  color: var(--ui-text-primary);
  font: var(--ui-type-body);
  overflow-wrap: anywhere;
}
.detail h2 { margin: 0; font: var(--ui-type-title); text-wrap: balance; }
.detail p { margin-block: var(--ui-layout-reading-gap) 0; max-inline-size: var(--ui-layout-measure); }
```

## 6. 无外部原语的轻量原型【推荐】

极简静态原型可仅引入 `tokens/tokens.css` 与 `primitives/primitives.css` 复用 `.ui-*` 类名。正式交互优先复用满足行为约定的既有组件，缺少实现时使用 `primitives/react/`。按控件核对焦点管理、键盘漫游、分段尺寸与拖拽手势。
