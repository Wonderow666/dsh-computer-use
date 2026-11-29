# 第一次用：把 v0.14 换成现在这一版，然后按顺序走一遍

工具清单是**会话创建时**装配的，所以升级之后必须重启 DSH 并开一个新会话，旧的会话看不到
`session`、`ocr`、`paint`、`browser`、`assert` 这些新东西。

## 0. 换上新版（一次性）

```powershell
dsh plugin --profile desktop remove dsh-computer-use
dsh plugin --profile desktop add link:F:\Dharness\plugins\dsh-computer-use
```

然后重启 DSH，开一个新会话。判断是否生效：让模型调用 `computer` 的 `action: "session"`，
返回里应该有 `lockedEvidence` 与 `hints`。

## 0. 先确认宿主加载的是新版本

工具清单在会话创建时装配，所以升级插件后要重启 DSH 再开新会话。不用记版本号，一次 `session` 就能看出装的是不是新的：

| 字段/行为 | 说明 |
|---|---|
| `lockedEvidence` | v0.14.1 起有。只看到 `LockApp.exe` 常驻时会说"这不等于锁屏" |
| `profiles` 非空 | v0.12 起从文件读画像；返回空说明 `profilesFile` 没生效 |
| `screenshot` 的 hint 含 `imgx` | v0.23 起坐标只报一种 |
| 计划里的 `type` 行带 `verified` | v0.29 起读回是默认 |
| `wait title` / `wait window` 能用 | v0.30 起计划能跟着标题和对话框走 |
| `failures` 动作存在 | v0.18 起失败会留现场 |

实测（2026-11-29，Desktop 宿主）：`session` 回 `lockedEvidence:"lockapp"`、`profiles` 六份，`run profile="notepad" task="write"` 回 `1 type 27ch verified / 3 assert ... ok`，故意失败的计划回 `last ok / screen / forensics / next` 四行，`failures` 能列到该目录。

## 1. 开场只花一次调用

```
computer action=session
```

一次拿到：前台窗口、屏幕尺寸、DPI、锁屏证据、模态框数量、当前画像。桌面若是锁的，它会说
`lockedEvidence` 而不是吓唬人；仍不放心就 `action=inputcheck`（一次指针移动，看事件到没到屏幕）。

## 2. 先看，再点，坐标只报一种

```
computer action=screenshot            # 图里看中的点
computer action=click imgx=640 imgy=420
```

`imgx/imgy` 是**截图上的像素**，插件用截图记账（`artifacts/shots.json`）换算成屏幕坐标，
不需要你乘 DPI。要更高层的就用 `see` → 图上有 1..N → `clicknum N`；要按名字就 `click name="保存"`。

## 3. 网页别点像素

```
computer action=browser browser="open"
computer action=browser browser="goto https://example.com"
computer action=browser browser="text h1"
computer action=browser browser="fill input[name=q] | dsh"
computer action=browser browser="click button[type=submit]"
```

网页流程可以整段写进计划（`page goto …` / `page wait …` / `page click …`），失败的页面不用重来。

## 4. 计划、配方、验证

```
computer action=run profile="notepad" task="start"
computer action=run profile="notepad" task="write" vars={ "text": "hello dsh" }
computer action=run profile="edge-console" task="search" vars={ "q": "dsh" }
```

配方在 `profiles/recipes.json`（notepad / eclipse / wps / edge-console / packet-tracer），
每个都是真机跑过的。自己写的计划先 `dryRun: true` 看步骤与警告，再真跑：

```
computer action=run plan="type hello\nassert /hello/ 4000"
```

`assert` 不成立时，失败块自带 `last ok` / `screen` / `next` 三行，细节留在
`artifacts/failures/<时间>/`，用 `action="failures"` 翻历史。

## 5. 什么时候别用它

有 CLI / API 的事优先走命令行；`computer` 留给"只有界面"的那一步。这条比任何参数都省 token。


## 改代码不用再重启（v0.32.0 起）

装好之后，把 profile 的 `cordis.patch.yml` 里 `hmr.root` 指向插件源码目录，改 `lib/` 保存即生效（约 1–2 秒），`computer` 的参数与行为当场更新：

```yaml
- id: hmr
  config:
    root:
      - F:/Dharness/plugins
```

只有"第一次装进 profile"和"换一台机器"才需要重启 DSH 并开新会话；之后迭代插件不再需要。
