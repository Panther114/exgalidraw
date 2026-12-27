# Exgalidraw

[English](./README.md)

在 Windows 上，桌面应用会使用 Microsoft Edge 的 Default 配置文件，在独立窗口中打开[网页版](https://panther114.github.io/exgalidraw/)。联网时，应用会自动检查并在后台下载更新。重新打开或刷新工作区即可使用新版本。使用同一配置文件访问网站即可共享画板、字体和素材库。清除网站数据会同时影响两个窗口。保存后，其他窗口会自动显示更新。如果两个窗口同时编辑同一画板，请选择 **Save a copy** 保留冲突的修改。

如需找回旧版桌面应用中的画板，请运行 `exgalidraw-desktop.exe --legacy-local` 并导出工作区备份。导入前，旧画板会单独保留。

- 通过右上角的按钮、三横线菜单或欢迎页打开 **Boards** 侧边栏。侧边栏以缩略图列出所有画板，支持分组，并可固定在画布旁。画板可按编辑时间、创建时间或名称排序。将画板拖到其他位置后，列表会切换为手动排序（**Manual order**）；也可使用 `Alt+Up`、`Alt+Down` 或画板菜单移动画板。置顶画板始终位于顶部，将画板拖入其中即可置顶。搜索涵盖画板名称和内容，并显示匹配的文字。画板菜单（**•••**）提供置顶（**Pin to top**）、上移（**Move up**）、下移（**Move down**）、重命名、复制、分组设置和删除。点击 **Select** 可批量设置分组或删除画板，按住 `Shift` 点击可选择连续的画板。
- 点击左上角的画板名称，或在侧边栏中双击名称，即可重命名画板。按 `Ctrl+Alt+Left` 或 `Ctrl+Alt+Right` 切换近期打开的画板。macOS 可使用 `Control+Option` 或 `Command+Option`。
- 在独立文本框的右键菜单中选择 **Enable changes** 可开启修订。取消选中后，画布上仍以红色删除线标记删除内容，以绿色下划线标记新增内容。用修改后的段落覆盖选中文本时，仅标出有变化的词语和字符。**Accept all changes** 保留修订，**Reject all changes** 恢复原文，**Disable changes** 保留修订并停止跟踪。未处理的修订（包括删除的文本）会保存在绘图中。
- 通过工具栏中的代码工具、`Alt+C`、画布右键菜单或命令面板插入代码块。以 Markdown 代码围栏（如 ` ```python `）开头的文本框会自动转换为代码块；右键菜单中的 **Convert to code block** 可转换任意单独的文本框。
- 编辑代码时，选中文字或拖动行号，点击 **Annotate** 即可添加注释。输入说明，或留空仅显示高亮或边框。注释居中显示在所选代码下方，不会在源码中增加行。再次选中标记的代码即可编辑或删除注释。
- 拖动左右边缘可调整宽度，拖动上下边缘可增加空白行。文字大小保持不变，复制代码时不会包含额外空白。拖动四角可等比缩放整个代码块。
- 双击代码块即可在画布中编辑。编辑器会在 `:` 和左括号后自动缩进，`Tab` 与 `Shift+Tab` 可缩进或取消缩进所选行，`Ctrl+/` 可切换注释。`Ctrl+F` 在代码块中查找，`Ctrl+H` 进行替换。按 `Escape`、`Ctrl+Enter` 或点击外部区域结束编辑。在选中对象的属性面板中可以设置语言（37 种语言及纯文本）、代码样式（跟随画布主题、始终浅色或始终深色）和行号。
- 选中形状、线条、箭头或手绘笔迹后，拖动 **Stroke width** 滑块或输入精确的像素线宽。在 **Custom fonts…** 中上传自定义字体（TTF、OTF、WOFF 或 WOFF2）后，重新加载即可应用。
- 创建框架作为幻灯片，点击 **Edit Slides** 调整顺序并编写演讲者备注，点击 **Present** 后可用方向键、`Page Up`、`Page Down`、`Space`、`Home` 或 `End` 切换。演示时，`N` 显示备注，`O` 打开幻灯片总览，**Presenter window** 在单独的窗口中显示备注和计时器。退出演示后会恢复之前的视图。主菜单中的 **Preferences** 可选择浅色、深色或跟随系统主题。
- **Export…**（`Ctrl+Shift+E`）可导出 PNG、SVG、幻灯片 PDF 或 Excalidraw 绘图，并可设置主题、缩放、背景以及是否仅导出选中内容。`.excalidraw` 文件中的代码块在 Exgalidraw 中仍可编辑。如需在上游 Excalidraw 中编辑，请勾选 **Convert code blocks to plain text**。
- **Storage and backups…** 显示每个画板占用的空间，在空间不足时发出提醒，并可防止浏览器自动清除数据。**Download backup** 下载包含所有画板、分组、字体和素材库的 ZIP，用于迁移到其他浏览器。在 Chrome 和 Edge 中，**Back up to a folder automatically** 会在应用打开期间按计划将备份写入所选文件夹，并删除最旧的备份。

## 上游项目 Excali Local

> 一款本地优先、完全离线的 Excalidraw 应用，整个运行在你的浏览器里。

<p align="center">
  <img src="./.assets/new-banner.png" alt="Excali Local banner">
</p>

Excali Local 是一个浏览器扩展，让 **Excalidraw 完全离线可用**：截图标注、完整的本地编辑器、私有图库和演示模式——没有后端、没有账号、没有上传。每张绘图都留在你的浏览器里。

## v1.8.0 新特性

- **实时协作** — 无宿主、端到端加密的房间，跑在你自行部署的中继之上（约 150 行的 partyserver 参考实现，Cloudflare Workers；没有 Excali Local 后端——中继只转发密文）。团队房间对组织端到端加密，私有房间按房间端到端加密；包含文件同步。→ [协作指南](docs/COLLAB.zh-CN.md) · [ADR 0003](docs/adr/0003-byo-relay-realtime-collab.md)

## v1.7.0 新特性

- **从 ZIP 导入图库** — 把之前导出的压缩包（即使在应用之外编辑过）重新导入图库。
- **智能体驱动编辑** — 通过 `excali-local` 技能和 `excali-bridge` 守护进程，经仅限本地的 WebSocket，从 CLI 或 AI 智能体驱动当前画布。→ [Agent Bridge 指南](docs/AGENT_BRIDGE.zh-CN.md)

> 快速上手（约 1 分钟、无声、双语字幕）：
>
> [![Agent Drive 快速上手 — 1 分钟、无声、带双语字幕](https://img.youtube.com/vi/0ceYcxnoB9M/maxresdefault.jpg)](https://youtu.be/0ceYcxnoB9M)

## 功能

- **截图标注** — 截取整页或框选区域，然后在 Excalidraw 中标注。
- **离线编辑器** — 完整的 Excalidraw 体验，无需联网。
- **图库与集合** — 在本地保存、整理、搜索和管理绘图；可将绘图与集合导出或导入为 ZIP 压缩包。
- **演示模式** — 把任何绘图变成基于幻灯片的演示。
- **自定义字体** — 上传 `.ttf`、`.woff` 或 `.woff2` 字体，或使用系统字体；编辑器基于完全离线的 Excalidraw 0.18 分支构建。
- **直接打开 `.excalidraw` 文件** — 从任意网站或本地文件夹在编辑器中打开文件。
- **快捷键与深色模式** — 处处快速访问，夜间护眼。

## 安装

- [Chrome 网上应用店](https://chromewebstore.google.com/detail/excali-local/ebmgbhnihcbgpbcjnjeamnkkplnppddd)
- [Firefox 附加组件](https://addons.mozilla.org/addon/excali-local)
- [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/excali-local/kflccadkimelkkjcmedhhfbnnlbdggol)

演示：[YouTube](https://youtu.be/_aHWUz9Og-I) | [哔哩哔哩](https://www.bilibili.com/video/BV1gJqnY3EAP)

## 工作原理

1. **截图并标注** — 截取整页或框选区域，直接在 Excalidraw 中标注。

| 整页截图 | 框选区域 |
|:-:|:-:|
| <img src="./.assets/capture-tab.png" width="480px" /> | <img src="./.assets/select-area.png" width="480px" /> |

2. **本地编辑与整理** — 每张绘图都存在浏览器里（IndexedDB）。把绘图归入集合、搜索它们，并将绘图与集合导出或导入为 ZIP 压缩包。

| 空图库侧栏 | 带绘图的图库 |
|:-:|:-:|
| <img src="./.assets/gallery-sidebar-empty.png" width="480px" /> | <img src="./.assets/gallery-with-drawing.png" width="480px" /> |

3. **演示** — 用简单的导航把绘图变成幻灯片演示。

<img src="./.assets/presentation-mode.png" />

4. **个性化** — 上传自己的字体，或使用系统字体系列（`.ttf`、`.woff`、`.woff2`）。

<img src="./.assets/FontFamily-Customization.png" />

5. **打开 `.excalidraw` 文件** — 被识别的文件会得到"用 Excali Local 打开"按钮，一键导入。

<video src="https://github.com/user-attachments/assets/3be7b273-cac4-4fc8-ab03-5bb50eab8cd4" autoplay loop muted></video>

6. **从智能体或 CLI 驱动画布** — 在扩展中开启智能体访问，安装技能（`npx skills add azzgo/excali-local --skill excali-local -y`），然后通过本地 WebSocket 桥接以编程方式绘图。完整指南：[Agent Bridge 指南](docs/AGENT_BRIDGE.zh-CN.md)。

## 参见

构建智能体驱动功能时参考过的实现：

- [smart-excalidraw-next](https://github.com/liujuntao123/smart-excalidraw-next) — 一个支持智能体驱动画布控制的 Next.js Excalidraw 应用。
- [excalidraw-diagram-skill](https://github.com/coleam00/excalidraw-diagram-skill) — 一个用于绘制 Excalidraw 图表的智能体技能。

## 开发

基于 pnpm 的 monorepo。

```bash
pnpm install        # 安装依赖
pnpm page:dev       # 启动编辑器 webapp
pnpm page:build     # 构建编辑器 webapp
pnpm local:build    # 构建扩展（然后以解压方式加载 .output/chrome-mv3）
pnpm local:tar      # 归档构建产物
```

---

*截图来自 [unDraw](https://undraw.co/) — 面向所有人的免费插图。*
