# 操作协议（PLAYBOOK）

> 一句话：**动手前五分钟，把三件事确认清楚——输入是否真的生效、界面有哪些现成的语义入口、交付物到底是哪一份。**
>
> 这份文档不是能力清单，是踩坑记录。每一条都对应一次真实的时间浪费。

---

### 2.5 先读文本，再考虑截图

`readtext` 是一次调用读完窗口文字（终端、控制台、编辑器、WinForms、多数 Qt 控件），`waittext --regex` 是“等到某段文字出现”而不是“睡两秒再赌它出现了”。

- **状态判断一律先用 `readtext`/`waittext`**。截图 + 视觉是最后手段：慢、贵，而且我容易把“看不清”当成“没发生”。
- 等提示符、等编译结束、等对话框出现 → `waittext`，别 `wait` 一个拍脑袋的毫秒数。
- 打完字要确认落地 → `type` 加 `verify`：文本没出现就报错，而不是假装成功（输入法组合、密码框、焦点丢失都会被抓住）。返回 `verified: "unavailable"` 说明该窗口没有文本通道，这时才回退到截图核对。
- 出图给人看/进文档 → `screenshot` 加 `trim`，把空白边裁掉（实测同一张控制台截图 678 KB → 12 KB）。**证据图再加 `minBytes`**：屏幕熄灭时 PNG 只有 5 KB，`screenshot` 会以 `the screenshot is only 5708 bytes …` 直接报错，而不是让你把白图插进报告。
- 读不到文本是**正常结论**，不是失败：Chromium 默认不暴露渲染内容，`readtext` 会返回 `strategy: "none"` 和一句 hint，此时按 2 里的语义入口走，再退到截图。

### 2.6 CLI 优先，GUI 只负责取证

- 目标程序只要能用命令行/脚本驱动（服务、shell、编译、网络配置），就**走 CLI**：一次 `readtext` 就能读回结果，不用截图、不用坐标、不受窗口遮挡与锁屏影响。
- GUI 只在两件事上不可替代：**必须点才行的界面**，以及**报告要的过程截图**。
- 把"验证功能"和"拍证据"分开：功能先跑通一遍（记录真实输出），再针对报告需要的画面单独补拍。混在一起做，一次失败就要重拍整条链。

### 2.7 先写计划，再一次执行

一旦你知道"要做什么"（前面几步已经确认过界面、控件、路径），就把剩下几步写成一份 `run` 计划，**一次调用跑完**，而不是一次一个动作、每步截一张图确认。

- 写计划前先 `state`（351–547 字节）：`locked`/`lockAppRunning`/`privileged`/前台/目标几何/该应用的模态框，一次看清。
- 找控件先 `ui`，不要 `snapshot`：同一窗口 3946 字节 vs 26390 字节，而且 `ui` 只列能点的东西。需要父级结构或全树时才 `snapshot`。
- 每一步都要自带"什么算成功"：`wait /提示符/ 8000`、`read`、`invoke`。**不要用 `sleep` 当同步手段**——那是把不确定性换成固定浪费。
- `type` 带上 `verify`，`screenshot` 带上 `minBytes`；计划里默认不 `shot`，只有进报告的画面才拍。
- 计划失败时先读那行报错：它带着窗口当时的尾部文本（`| last text: "…"`）。多数时候这一行就够定位，不用再截一张图。

### 2.8 不确定控件时，请人点一下

遇到"这个图标到底是什么"（工具条、自绘 UI、没暴露文本的控件），不要靠点一下看像素变化来猜，也不要为此连续截十张图。开浏览器面板（`panelPort`）让人点一下那个位置：`/api/hit` 直接返回该点窗口 + 控件（`role` / `name` / `automationId` / `id` 路径），再把这套稳定选择器写进计划或 `profile` 文件。**人的一次点击，换模型后面几十步的确定性。**

### 2.9 先找可执行通道，再考虑界面

Window 客户机别忘写 `shell: windows`：这样 `exec` 会走 `cmd.exe /c` + `.cmd` 包装（`put`/`get` 走 PowerShell 的 stdin/stdout），退出码才是客户机的真实退出码。

任务落在**另一台机器**（虚拟机、远程主机）时，第一件事不是截图，是问“能不能直接跑命令”：

- `targets` 看有没有配好的目标（VMware 虚拟机走 Tools，Linux 主机走 ssh）。
- 有目标就 `exec`：一次调用换回 stdout 尾部 + 真实退出码。`put`/`get` 传脚本与文件。
- 典型场景：服务/网络/包管理/编译/日志——这些根本没有“必须点”的界面，走像素是纯浪费。本项目那次 CentOS 7 上部署 OpenStack，30 分钟 `packstack` 全程只在 5 个必须进报告的画面拍了图，其余都是文本往返。
- 只有三种情况退回 GUI：guest 没有 Tools 也不通 ssh、操作只存在于图形界面、以及**报告要的过程截图**。
- 别把跨机 `exec` 和本机 `blockedProcesses` 混为一谈：后者是给本机注入输入用的护栏。

---

### 2.10 同一套操作做第二遍，就存成 profile

判断标准很简单：**这套步骤你写过两次，或者打算明天再写一次**，就该进 `profiles` 配置，而不是再写一个一次性脚本。

- `profiles` 里放四样东西：`match`（怎么认窗口）、`aliases`（控件叫什么）、`plans`（已经验证过的步骤）、`notes`（给人看的坑）。
- 存好之后：`state` 会告诉你前台应用命中哪个画像；`run { profile, task }` 一次重放，**窗口由 `match` 自动定位**，计划里不写 hwnd——窗口挪了、缩放了、重开都不影响。
- 别名用 `{{name}}`，只在参数部分展开：`invoke {{saveButton}}` 比 `invoke 0.2.1` 更能扛住界面改版。
- 计划正文不要打印进对话（`profiles` 只回名字）；要看某一份就用 `run` 直接跑，跑挂了再读那份计划。
- 反面案例：本项目早期在 `lab5/`、`lab-linux/` 下堆了几十个一次性 `.mjs`，坐标全写死，面板拖一下就全废。那些文件里**唯一值得留下的就是"这套步骤怎么走"**——正好是 profile 该装的东西。

---

## 3. 状态安全

- **辅助脚本禁止隐式改窗口状态。** 不要写 `ShowWindow(h, SW_RESTORE)`、不要“顺手”最大化一下。一次隐式还原会让之后所有坐标静默错位。
- 需要前置窗口 → `focus`（四级升级），失败就让它失败并读错误——不要用别的 API 绕过前台锁，那只会换来更难查的问题。
- 游戏、会议、全屏独占：`blockedProcesses` 默认已经挡住 PUBG（`TslGame.exe` / `UnrealWindow`）。
- `dryRun: true` 是免费的：先看它打算发什么 argv、要抢谁的焦点。

---

## 4. 失败三问（“点了没反应”时按顺序排查）

1. **有模态框吗？** `modals` —— 保存询问、确认删除这类对话框会吞掉之后所有输入。这是第一嫌疑人，不是“应用坏了”。
2. **输入通道还活着吗？** `inputcheck` —— 锁屏 / 低完整性 / UIPI 三种静默失败都会让 `SendInput` 返回成功却什么也不发生。锁屏时**别只看 `locked`**：加看 `lockAppRunning`；如果两个证人互相矛盾，用 `Get-Process LockApp` 直接确认。
3. **几何还对吗？** `geom` + 新截图 —— 窗口被还原过？分隔条被拖过？

拿到结论再换方案。**不要**从一次现象推断“这个功能永久不可用”。

---

## 5. 交付与报告

- 报告只写**做了什么、测到什么**。不写“因为环境限制所以我换了做法”——临时绕过不是事实。
- 没做到的步骤单列“未覆盖”，并说明原因；**不要用“与 XX 对称”带过**（那是实证缺口，不是省略号）。
- 每步留证据：回读到的文件内容、截图路径、命令退出码。
- **证据图必须体检**：`screenshot` 带 `minBytes`（例如 15000）。屏幕熄灭、窗口被挡、整帧全黑时 PNG 只有几 KB，看起来“拍成功”了，插进报告才发现是白图。生成文档后再核对一遍每张图的大小与文档里的图片页分布。
- 结论与证据分开写：先给结果，再给验证方式。

---

## 6. 长任务工程化

- 三层小工具，坐标从几何断言里取，不要散落在每个脚本里：
  - **预检**：窗口枚举、模态检查、几何断言、输入自检
  - **语义层**：tooltip/列表导出、控件树查询
  - **操作层**：点击、输入、截图、读回
- 一次性脚本用完即弃，不进仓库；能复用的落成 `computer` 的 action 或 `test/` 里的用例。
- 单次动作一次进程调用，卡住可杀，超时默认 30s。

---

## 7. 沟通节奏

- 连续几步没有进展就同步：**卡在哪、下一步试什么、需要什么信息**。不要闷头自查几十步。
- 工具自身出问题（视觉不可用、注入失效）**立刻说**，别让用户从结果里猜。
- 用户一句纠正往往顶一小时试错，听到就停下来改方向。

### 2.11 不给文本就 OCR，证据图先过体检

- `readtext` 拿到 0 字时，不要立刻去截图花的眼睛：先 `ocr`（一次调用换回文本，几十倍便宜）。
- 自绘 UI（Packet Tracer 终端、Qt 控件、游戏 HUD）几乎都只有 `ocr` 这条路。
- 抓完图先看 `mean`/`contrast`：给证据图一律带 `minBrightness: 20, minStddev: 5`；屏幕可能睡着，加 `wake: 2`。
- 报告里出现"图是黑的"= 交付事故，比多花一秒重拍严重得多。
- 输入前不必自己切输入法：`type`/`key`/`run` 会自动 `ime --disable`；除非你要中文输入。
- 计划里不确定的等待和读数写成可选步骤（`wait?`），别让整份计划因为一行提示符不存在而全停。

### 2.12 等状态时读像素，不要截图猜

- 需要等某个提示符出现、而应用不给文本：`waittext {regex, ocr: true}`（计划里写 `wait /…/ 20000 ocr`），一次调用等到位。
- 读一次状态用 `readtext {ocr: true}`，不要先截图再让模型看图。
- 开场先 `session`：能不能输入、前面是谁、有没有现成的 profile/target，一句话就能决定走 GUI 还是走 `exec`。

### 2.13 第二次做同一件事之前，先看有没有 profile

- 同一套操作做过一次，就用 `run { save: "<id>/<task>" }` 存成数据，下次一行调用。
- profile 的 `match` 只看 `process` + `class`：标题变了、窗口重开了也能命中。
- 存下来的 JSON 在 `<artifacts>/profiles/<id>.json`，抄进 `cordis.patch.yml` 就永久生效。

### 2.14 画像用文件，不用记忆

第二次做同一件事、或者要把它交给别人时，别把步骤写在消息里：写成 `profiles/*.json`（`match` 只留 process/class，title 会变），跑通一次就用 `run { save: "<id>/<task>" }` 落盘。内联配置只留给临时试验。

### 2.18 点名字，把循环交给引擎

- 能 `click name=…` 就不要算坐标：窗口一动坐标就废，名字通常还在。
- 计划里写 `until /re/ [ms] 步骤`，比"发一次然后祈祷"稳；`repeat N` 只用于"点了可能没跟上"。
- `vars` 让同一份计划跑不同数据，比复制十份计划省事，也比"录制"更像一份计划。

### 2.19 集成脚本必须走 stageEngine 的路径

低完整性进程的 UIA 客户端读到的是空树（`count: 0`、`scanned` 却不为 0）。生产路径
总是把引擎复制到 `%LOCALAPPDATA%\dsh-computer-use\engine\` 再跑；测试若图省事直接
指向工作目录里的 `bin/cu.exe`，就会得到"所有应用都没有控件"的假象。

### 2.20 等事件，不要轮询

`watch` 是一次调用换掉一个轮询循环：`watch window-created 8000` 在窗口出现的那一刻返回，静默桌面则等到超时并给出 `appeared` 列表。
- 顺序别写反：`launch` 已经返回窗口，**不要**再用 `window-created` 等它；要等就用 `wait /标题/`。
- `fired: false` 不是错误，是结论；先看 `appeared`，那里往往已经有你要的窗口，只是事件含义没选对。
- `title` 事件才需要 hwnd；`window-created`/`window-closed` 是全局的。

### 2.21 MCP 只是一层翻译

`mcp/server.mjs` 不重新实现任何能力：它 `apply()` 出同一个工具，再把 `tools/call` 交给 `execute()`。改 schema、加 action、修护栏都只在 `lib/index.js` 一处发生。
- 测试走线：`test/mcp.mjs` 起子进程、一行一条 JSON-RPC，断言的是线上的行为而不是函数返回值。
- 工具失败用 `isError: true` 的结果回，协议错误才用 `error`；混用会让客户端把"点了没反应"当成连接故障。

### 2.17 失败要留现场，不要只说"没成功"

计划失败时工具会写 `artifacts/failures/<时间>/`（plan/transcript/where/shot/tree）。
- transcript 只有一行字，**回看顺序是 tree.json → shot.png → transcript**：先看控件树有没有目标，再看像素上目标在不在，最后才信文字。
- 同一个失败重复出现两次，就不是环境问题，是计划写错了：改 `plan.txt` 再跑。
- 用 `failures` 列最近几次；目录是磁盘上的真相，会话重开也还在。

### 2.16a 计划自己启动程序，别把开机留给"人"

`launch PATH [| args]` 是计划步骤，不只是 `action=launch` 的专利。看到画像第一步是"打开软件"，就写成 `start` 计划：`launch` 拉起进程、`wait /标题/ 5000` 等窗口就绪。别用 `sleep` 赌加载时间——加载慢的时候计划会假失败，加载快的时候白等。

### 2.16 模态框要按应用算，不要按桌面算

统计全桌面的 `#32770` 只会得到常驻程序的幽灵弹窗（WeGame 的 `no_active_wnd` 就是一例）。只认属于前台应用的对话框：前台窗口本身、前台进程的对话框、owner 指向前台的弹窗。否则每次开场都会报一个关不掉的"对话框"。

### 2.15b 加参数前先算 schema 成本

工具 schema 每次请求都重发：`node tools/schema-cost.mjs` 量一下。描述写"什么时候用"，别复述 README；一个参数先付 ~60 字符骨架。

### 2.15a 锁屏只信“事件到没到”

`session` 报 `locked: true` 时先看 `lockedEvidence`：`input-desktop` 才是真锁屏；`lockapp` 只是 `LockApp.exe` 常驻（Windows 11 常态），必须用一次 `inputcheck` 的 `landed` 定论。判据是事件，不是进程。

### 2.15 先 dry-run，再真跑；画像写完先 `check`

计划是数据，所以不该用真机去验证语法。写完一份计划，先 `run { ..., dryRun: true }` 看它解析出的窗口和步骤；写完一份画像，先 `profiles { check: true }` 看 match、计划语法和 `{{alias}}` 引用是否都成立。两边都干净了再花真实的那一次。

判据：**一次 dry-run 的代价是一次 `windows` 调用**，一次真跑的代价是几分钟、几次截图、以及一个可能已经点错的面板。

### 2.24 网页用选择器，不用坐标

看到什么问题：网页控制台里按钮有名字，屏幕上是像素；窗口一变、滚动一下，坐标全废。上一轮实训在腾讯云 COS 开通页上浪费的点击，全是这个原因。

怎么做：

1. 先 `browser="open"`（必要时加 `headless`），再用 `browser="tabs"` 确认连到了哪个页面；
2. 定位一律用 CSS 选择器：`click SELECTOR` / `fill SELECTOR | 值` / `text [SELECTOR]`；
3. 需要确认状态就 `eval` 一句 JS（`location.href`、`document.title`、某个元素的文本），别去截图猜；
4. 文件上传用 `upload SELECTOR | PATH`（走 `DOM.setFileInputFiles`，没有系统对话框）；
5. 需要下载时先 `downloads DIR`，文件就落在你指定的目录，而不是 profile 深处。

边界：只在"浏览器里的页面"有效。原生弹窗、安装器、桌面软件仍然用 `computer` 的其余动作。

### 2.25 下载：允许命名，并且别关会话

`allow` 在 Edge 158 是空操作；要用 `allowAndName`，并且把浏览器级 CDP 会话留住——它一关，规则就没了，文件回到用户的 Downloads。名字是 guid，靠 `downloadWillBegin` 的 `suggestedFilename` 在完成时改回来。


### 2.26 网页流程写进计划，别写成一串调用

`page goto / wait / click / fill / text / eval / shot / upload` 是计划动词，不是又一层 API：能套 `retry`、`until`、`{{vars}}`，错了会留失败现场。选择器比坐标长寿，流程比一次点击值钱。


### 2.23 坐标只报一种

看到什么问题：截图 1600 宽、屏幕 2560 宽、`relx/rely` 又是客户区坐标，三个数都像坐标，差 1.6 倍，点偏了才发现。

怎么做：

1. 先 `screenshot`（或 `see`），图里带着 `scale` 与原点，同时记进 `artifacts/shots.json`；
2. 点击用图上的像素：`click imgx=… imgy=…`，不要自己乘；
3. 要点的东西有名字就更好：`click name="保存"` > `clicknum 3` > `click imgx/imgy` > `click relx/rely`；
4. 需要往文件选择框里放文件时用 `upload path=…`，它会确认框真的关了，而不是假定回车有效。

### 2.22 编号截图：把定位变成"第 3 个"

没有控件树的地方（画布、自绘面板、一部分 Electron）别让模型算坐标：`see` 出一张带编号的图和一张编号表，`clicknum N` 直接点。编号只给能点的控件，默认最多 12 个；`how` 说清是走了 invoke 还是点了中心。图上看不清就退回 `find --name`——编号是为了省 token，不是为了精确到像素。


### 2.27 换了地方，不是点错了

网页流程断掉时先问三句：现在在哪个标签（`tabs`）、是不是被弹窗按住（`dialog`）、是不是该往回走（`back`）。这三件事都有名字之后，补救是一条命令，而不是重新来一遍。

- `tab 1` / `tab 对象存储`：按序号或标题/URL 子串切换，选完就粘住。
- `newtab URL`：开一个并设为当前；关掉用 `close`。
- `dialog accept | dismiss`：`confirm`/`alert`/`prompt` 都要回答，否则页面永远停在那一刻。
- 页面 socket 按 tab 复用，`Page` 域必须**在对话框弹出之前**就打开——所以别指望"临时连一下再回答"。

### 2.28 读到 click-center，就不要再相信返回值

`invoke` 在没有 UIA pattern 的控件上会点中心，这是兜底，不是 Invoke。返回里现在有 `degraded: "click-center"` 和一句 `why`，计划里也会写 `(no invoke pattern: clicked the centre)`。看到它，下一步必须是"看结果"（`readtext`、`state`、局部截图），而不是"再 invoke 一次"。

同理：`screenshot { clientRegion }` 把客户区坐标的换算收进插件；视觉模型不可用时先试 `ocr`（本机 tesseract），不要自己拼命令行。

### 2.29 弹出来的框，要先问是谁的

桌面上可能同时有好几个 `#32770`。`upload` 现在只认前台应用的框，并在一个可用框都没有时报出候选与进程名。真机上的反例是 wegame 的 `no_active_wnd`：可见、enabled、标题没有意义，路径打进去就消失——遇到"上传成功但文件没开"，先看返回的 `dialogPid` 是不是你要的那个应用。

### 2.30 空结果、过期句柄、点不动的菜单

三件事各有各的说法，别再猜：

- `wait` 返回 `{ok,sleptMs}`；它只是睡，不是等。要等状态用 `wait /文字/` 或 `watch`。
- hwnd 过期会回 `staleHwnd` 与"重新列窗口"的提示。应用重启后不要复用旧 hwnd，按标题用 `run {window:"..."}`。
- `readtext` 为空会回 `hint`：要么 `readtext {ocr:true}`，要么 `ctrl+a`/`ctrl+c` 后 `clipboard get`。
- 菜单栏与标题栏在客户区之外：`clickrel` 点不到它们，截图后用 `click { imgx, imgy }`。

### 2.31 验证是默认的：assert、读回、失败摘要

- 计划只要动了屏幕（`type`/`key`/`click`/`press`/`invoke`/`upload`/`launch`），结尾就写 `assert /re/` 或 `read`。
  没写时计划会在结尾自己 `hint:` 一句，别忽略它。
- `type` 已经默认读回：看到 `verified` 才算落地，看到 `(unverified: no text channel)` 就换 `readtext {ocr:true}` 或剪贴板，
  不要假定字符已经在里面。
- 失败先读三行：`last ok`（前面哪步是好的）、`screen`（停下时窗口上的字）、`next`（下一步该干什么）；
  细节在 `forensics` 目录里，用 `action="failures"` 列出历史。
- `dryRun` 返回 `warnings`：窗口没开会提示（`profileMissing`），计划从不校验也会提示。先 dry-run 再真跑。

### 2.32 标题和对话框：两条文本通道之外的事实

- 文本读不到，不代表这个窗口没有信息：先看标题。`wait title /re/ [ms]` 轮询窗口列表，
  不碰文本通道，冷启动 25–30s 的 WPS 也能等到。
- 对话框是**新顶层窗口**，不是子控件。`wait window /re/ [ms]` 会等到它出现并把计划切过去；
  之后的 `type`/`key` 打在对话框上。对话框关掉后，下一步自动退回原来的窗口。
- 别往主窗打字指望它进对话框：owned modal 打开期间 owner 是 disabled，按键会被丢弃。

### 2.33 先问"能不能动手"，再问"屏幕上有什么"

`session` 现在自带输入探测（一次指针移动），一次调用同时回答三件事：屏幕多大、前台是谁、事件到不到。`locked:true` 只在探测真的没落地时出现——`LockApp.exe` 常驻不算证据。

计划跑完（成功也算）会写一行 `artifacts/runs.jsonl`：`ops` 是动作序列，`ms` 是耗时，失败还带 `stoppedAt`/`why`/`dump`。复盘时先读它，再决定改配方还是改工具。


## 0. 五分钟预检（开新任务前无条件执行）

| # | 做什么 | 怎么判断“可以开工” |
| --- | --- | --- |
| 1 | `computer` `inputcheck` | `landed: true`。否则按 `verdict` 处理：锁屏 → 解锁（判据是输入桌面不是 `Default` **或** `lockAppRunning: true`——锁屏时截图与控件树都正常，只有注入被丢弃，别被“看起来没锁”骗了）；`integrity: LOW` → 引擎不在正常完整性位置；`pointerDrifting` → 有人正在动鼠标，重测 |
| 2 | `windows` → 选定目标 `hwnd`；`geom` | 拿到窗口矩形 + **客户区原点** + dpi + scale |
| 3 | `modals` | 没有待处理的对话框/被禁用窗口 |
| 4 | `screenshot` | 拿到 PNG 路径与 `scale`（屏幕像素 = 图像像素 × scale） |
| 5 | **确认交付物** | 文件名、格式、验收标准由用户确认，**不从文件名推断** |

第 5 条最容易被跳过，也最容易全盘作废：把“指导书”当成“要填的模板”，排版、插图、导 PDF 全是白工。

---

## 1. 坐标：只允许一个空间

- 唯一真值是**截图的物理像素**。图像上量的坐标乘以 `scale` 再使用。
- 能相对就相对：`relx`/`rely` 是目标窗口**客户区**偏移，窗口被移动/最大化/还原后依然有效。绝对屏幕坐标只在一次性操作里用。
- 不要在同一个脚本里混用两套来源。`pwsh` 是 DPI-unaware 的：`GetWindowRect` 在 150% 缩放下给的是**逻辑坐标**（= 物理 ÷ 1.5），拿它当物理像素用，每个点击都会偏。
- 窗口几何会被动改变（还原、拖分隔条、切布局）。**每次动作前重新 `geom`，不要缓存坐标**。

---

## 2. 语义优先，像素兜底

按这个顺序选手段，越靠前越稳：

1. **`invoke`** —— UIA 的 Invoke/Toggle/Select/SetValue。不动鼠标、不抢焦点、不受坐标影响。能用就用。
2. **`find` + `invoke`** —— 按名字找控件，拿到的 `id` 与 `snapshot` 同一套编号，直接喂给 `invoke`。
3. **`hover`** —— 图标式界面（工具栏、设备栏、图纸符号）先悬停读 tooltip。**tooltip 里有权威名称，经常还带快捷键**（例如 `Switches Ctrl+Alt+S`、`Connections Ctrl+Alt+O`）。悬停两秒胜过像素 diff 十分钟。
4. **坐标点击** —— 前三样都不支持时的兜底。点之前先 `hit` 确认那一点下面是什么。

快捷键能替代鼠标的就别用鼠标：菜单项本身把答案写在右边了。

### 2.34 动手前先问一句

`assert` 在动作之后检查结果，`expect` 在动作之前检查前提：屏幕不对就停在原地，一个字符也不输入。往错的窗口打字是**静默**的——字确实落下了，计划继续走，直到下一次读才露馅。

    expect /Open Resource|打开资源/ 6000
    type Hello.java
    key return

超时信息会带上当时屏幕的尾段（`screen says "…"`），所以失败本身就是证据：不用再截一张图才知道当时在哪。

### 2.35 改插件不用重启（HMR root）

DSH 的 HMR 默认只看配置（`root: []`）。在 profile 的 `cordis.patch.yml` 里把 `root` 指向插件源码目录，保存 `lib/` 下的文件就会在约 1–2 秒内重新 apply，工具定义一起更新：

    - id: hmr
      config:
        root:
          - F:/Dharness/plugins

引擎不需要这一步：每个动作都会重新启动 `bin/cu.exe`。新装一台机器仍然要 `dsh plugin add` + 重启一次。

- `via: corner` 表示那个关闭键没有名字，是按位置认出来的：只发生在遮罩内部，不会误点主界面的按钮。

## 2.39 失败记录要能给下一步（v0.38.0）

`failures` 的每条现在带 `next`。`expect` 超时不是页面慢，是正则的措辞页面没用过；`click` 失败不是鼠标坏，是坐标过期或被遮罩盖住。`state` 命中画像时直接给 `run {profile, task}` 的调用形状——"知道了"和"下一步调用什么"是两件事。

## 2.38 报错要能回答"那我该怎么办"

- 看到 `ElementNotAvailableException`：不要重试同一个 id，先 `ui`/`find`。
- 看到 `covers its centre`：先 `dismiss`，再看 `modals`。
- 看到 `is disabled`/`is read-only`：状态问题，不是定位问题。
- 报错里带 iframe / shadow root 计数：说明普通选择器到不了那里，换通道或走坐标。

## 2.37 图会过期：平移可以，缩放不行

- 只挪位置 → 插件按 `geom` 的窗口位移自动平移，返回 `shift`；看到非零就说明"你看到的是旧位置"。
- 尺寸变了 → 必须重拍。别拿旧图硬点。
- `clicknum` 同理：编号图带窗口几何，挪了会跟着挪，缩了会要求 `see` 重来。
- OCR 的缓存键是帧的 sha1：静态画面第二次几乎免费，有光标闪烁的编辑框基本不命中。
- 遮罩在 shadow DOM / iframe 里也要找：`browser="dismiss"` 已经会走进去，返回的 `frames` 是证据。

### 2.37 把一台 VMware 客户机接进来

客户机里要的往往只是一行输出。target 配好之后：

```yaml
targets:
  rhel8:
    type: vmware
    vmrun: 'D:\LINUX666\vmrun.exe'
    vmx: 'D:\LINUX666\LIN666\Red Hat Enterprise Linux 8 64 位.vmx'
    user: root
    password: '123456'
    shell: posix
```

```
exec { target: "rhel8", command: "uname -r" }        → 4.18.0-80.el8.x86_64
exec { target: "rhel8", command: "systemctl is-active sshd" }
put  { target: "rhel8", local: "x.txt", remote: "/tmp/x.txt" }
```

要点：`vmrun` 会话串行、别中途 kill；客户机没登录图形会话时 `runProgramInGuest` 会报"必须以交互方式登录"，命令行任务不受影响；Windows 客户机把 `shell: windows`。ssh 目标更简单：`{ type: ssh, host, user, key }`。

### 2.36 遮罩不是对话框，它有自己的开关

页面变暗、点哪都没反应、`modals` 又是 0：这是引导层，不是对话框。

1. 网页上的：`browser="dismiss"`（先 `dismiss dry` 看它要关什么）。
2. 桌面弹层：`action=dismiss`（`dryRun:true` 只列出候选）。
3. 判断按钮能不能点：`ui` 的 `enabled`；判断勾没勾：`checked`。
4. 两个 `dismiss` 都只认"关闭/我知道了/跳过/Got it"这类名字，不会替你按"确定"。

清不掉时再截图：遮罩可能只是一个 div，桌面 UIA 看不见它，而浏览器通道看得见。
