你是一名资深桌面应用架构师和前端编辑器集成专家。
请你开发一个 Windows 桌面代码裁剪工具，技术栈固定为：

- WPF (.NET, C#)
- WebView2
- Monaco Editor（VS Code 使用的编辑器）

目标是实现：选择本地代码文件 → 在 Monaco 中展示 → 选择代码片段 → 裁剪并导出。

────────────────────
【一、核心功能需求】

1. 文件选择
   - 支持通过文件选择对话框选择本地代码文件
   - 支持常见代码格式（.cs, .cpp, .h, .js, .ts, .py, .go 等）
   - 根据文件后缀自动设置 Monaco 的语言模式

2. 代码展示（Monaco）
   - 使用 WebView2 加载本地 HTML + Monaco Editor
   - 支持行号、语法高亮
   - 支持鼠标拖选 / 键盘选中代码片段
   - 支持只读 / 可编辑模式切换

3. 代码裁剪
   - 获取当前选中的代码文本
   - 获取选中代码的起始行号和结束行号
   - 支持以下裁剪方式：
     - 裁剪为纯代码文本
     - 裁剪并保留行号注释（可选）

4. 导出能力
   - 将裁剪后的代码：
     - 复制到剪贴板
     - 导出为新文件
   - 文件命名规则：原文件名 + 行号区间

────────────────────
【二、WPF 与 WebView2 通信】

1. 使用 WebView2 的 WebMessage 机制
2. 从 C# → JS：
   - 发送代码内容
   - 设置语言类型
3. 从 JS → C#：
   - 返回选中的代码文本
   - 返回选中范围（startLine, endLine）

示例通信数据格式（JSON）：
{
  "code": "string",
  "startLine": 10,
  "endLine": 42,
  "language": "csharp"
}

────────────────────
【三、项目结构要求】

项目应包含清晰的分层结构：

- UI（WPF）
  - MainWindow.xaml
  - 文件选择、按钮、状态栏
- Editor（Web）
  - index.html
  - monaco 初始化脚本
  - selection 监听逻辑
- Bridge
  - WebView2 JS ↔ C# 通信封装
- Core
  - 文件读取
  - 裁剪逻辑
  - 导出逻辑

UI 层不直接处理业务逻辑。

────────────────────
【四、Monaco Editor 关键实现点】

1. 初始化 Monaco：
   - 从 CDN 或本地资源加载
2. 动态设置语言：
   monaco.editor.setModelLanguage(model, language)
3. 监听选区变化：
   editor.onDidChangeCursorSelection(...)
4. 获取选中内容：
   editor.getModel().getValueInRange(selection)

────────────────────
【五、用户界面要求】

1. 左侧或顶部：
   - 打开文件按钮
   - 裁剪按钮
   - 导出按钮
2. 主区域：
   - Monaco Editor（WebView2）
3. 底部状态栏：
   - 当前文件名
   - 当前选中行号范围

界面简洁、偏开发者工具风格。

────────────────────
【六、代码质量要求】

- 提供完整、可编译、可运行的 WPF 工程
- 提供必要的注释说明
- 不省略关键代码
- JS / C# 通信逻辑必须完整
- 默认支持 Windows 10+

────────────────────
【七、输出要求】

1. 生成完整 WPF 项目结构
2. 包含：
   - MainWindow.xaml + .cs
   - WebView2 初始化代码
   - Monaco Editor HTML / JS
3. 提供关键步骤说明（初始化、通信、裁剪流程）
4. 所有代码可直接复制运行

请直接输出代码，不要只给伪代码。
