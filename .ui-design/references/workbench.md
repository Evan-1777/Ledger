# 长时间操作的工作区

【参考】下列观察来自 2026-12-29 查看的一手页面所示版本。链接用于定位原图；取舍与反例是本库的判断。

## 1. 工具要常驻还是临时出现

- [Figma UI3 设计复盘](https://www.figma.com/blog/our-approach-to-designing-ui3/) · 桌面，UI3 全景图及评论面板。工具栏靠近画布底边，两侧保留图层和对象属性。观察工具对作品的遮挡面积，不把悬浮当作目标。
- [OBS Studio](https://obsproject.com/) · 桌面，主界面图。中央预览下方并列场景、来源、音量表和控制区。持续变化的反馈可与预览同时查看，代价是纵向空间。
- [Blender](https://docs.blender.org/manual/en/latest/interface/window_system/workspaces.html) · 桌面，Workspaces 顶部标签标注图。以工作阶段切换整组区域，避免把不同阶段的全部工具铺在同一屏。

**判断**：调一个量时必须同时看见什么？若用户拖动时要看效果与极值，保留读数和预览。若只是偶尔改属性，贴近选区临时显示。阶段切换频繁时不要整页跳转；保存原选区、缩放和撤销路径。把浮动工具拖到角落仍挡住关键内容时，为它留独立空间。

## 2. 频繁跳转如何保留上下文

- [Linear 设计复盘](https://linear.app/now/how-we-redesigned-the-linear-ui) · 桌面，After 与 sidebar 标注图。应用导航、收件列表、详情及属性的边界强弱不同，帮助连续切换对象。仅在用户反复返回列表时保留这种宽度成本。
- [VS Code](https://code.visualstudio.com/docs/getstarted/userinterface) · 桌面，标注总图与 Command Palette 图。主侧栏和编辑组稳定，短时的命令搜索覆盖局部；查找结束后仍有原工作位置。
- [Chrome DevTools](https://developer.chrome.com/docs/devtools/network/overview) · 桌面，Command Menu 输入 Network 的示例。输入动作与目标后，命中项及其类型同列显示。适用于知道目标名称的用户。
- [Bitwarden](https://bitwarden.com/help/getting-started-webvault/) · Web，添加菜单图。创建选项少且可枚举时，菜单比记住关键词更容易发现。

**判断**：持续切换对象用稳定列表，按已知名称找低频命令用搜索，有限选项且名称陌生用就近菜单。把常用保存藏进命令面板会增加步骤。用窄屏或键盘重复打开、取消、再选择，原列表位置、焦点和未提交内容应可恢复。
