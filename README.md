# @qingson/dsh-skill-panel · Skill 管理

给 DeepSeek Harness（DSH）用的本机 skill 管理插件：**开关已安装的 skill、把常用 skill 设为「📌 常驻」、确认后删除用户安装的 skill、把几个 skill 组合成“模式”、在对话里切换模式/单挑 skill、右上角看状态并点开快捷控制面板、一键安装新 skill。**

- npm 包：`@qingson/dsh-skill-panel`（公开）
- 源码仓库：<https://github.com/2132774831/dsh-skill-panel>
- 设置入口：**设置 → Skill 管理**（列表在「鲸澜」「官方人设」下方）
- 对话指示器：会话标题栏右侧（工具图标区），没有 skill 在用时显示 **「暂无 skill 调用」**；**点它弹出快捷控制面板**
- 助手工具：`skill_manager`

> 版本 0.3.0 · 在 DSH 0.3.0-rc.5 / 0.4.0-rc.2 桌面端实测。

---

## 安装

从 npm 安装到 DSH 的 desktop profile（需要本机已有 `dsh` 命令；等价操作是用桌面端「插件 → 添加插件」填包名）：

```powershell
dsh plugin --profile desktop add @qingson/dsh-skill-panel
```

装完重启/重载 DSH 即生效。卸载：`dsh plugin --profile desktop remove @qingson/dsh-skill-panel`。

> npm 上未带作用域的 `dsh-skill-panel` 是别人的同名包，不是这个项目；请认准 `@qingson/dsh-skill-panel`。

---

## 能做什么

### 1. 启用 / 停用一个 skill（全局）

设置页「已安装的 Skill」逐个列出：名字、来源（内置 / 用户安装 / 自定义目录 / 项目 / 运行时）、说明、开关。

- 关掉后：该 skill **立刻从模型的 skill 目录里消失**，`skill` 工具调它会报不可用，用户手打 `/name` 也不会注入。
- 再打开：自动恢复，原本的说明和正文照旧。
- **只影响使用，不删磁盘文件。**
- 开关是全局的，对所有会话生效。

### 1.2 常驻 skill（始终可用，但仍按需调用）

每个 skill 行首都有 **「📌 常驻」** 按钮。它表示“**永不被过滤掉**”，不是“每轮自动加载全文”：

- 常驻后：不受**全局停用**、**本会话停用（`disable_skill`）** 和**模式过滤**影响，任何模式下都出现在模型的 skill 目录里；普通停用和模式照旧只影响其他 skill。
- 仍然按需：正常状态不会调用、也不会把 `SKILL.md` 全文塞进上下文；模型仍然只在任务需要时自己挑它调用。右上角不会因为“常驻”就把它当成“正在使用”。
- **常驻优先于开关**：把已停用的 skill 设为常驻会同时把它恢复为启用；常驻期间它的全局开关和删除按钮锁定（后端也会拒绝：停用 `409`、删除 `409`／“先取消常驻”）。想关掉或删除，先在设置里点一下取消常驻；取消后它回到普通受控状态（保持启用，继续受全局开关、模式和会话停用约束）。
- 设置页计数会显示 `· 常驻 N 个`，该行带「📌 常驻」标签且按钮高亮；常驻列表也会出现在右上角快捷面板的「常驻可用（按需调用）」区和模型说明段里。模式编辑器里常驻 skill 标有常驻标签，但**不需要**选进模式也始终可用。

### 1.5 删除用户安装的 skill（弹窗确认）

设置页每个 skill 行末都有「删除」按钮：

- 点击后**不会直接删**，而是弹出模态确认框，写清后果和回收站位置；默认焦点在「取消」，`Esc` 关闭，点遮罩也取消。
- 只有**用户自己装在 `~/.dsh/skills` 下的 skill**（目录 bundle 或扁平 `.md`）可以删；内置 / 运行时 / 其他目录提供的 skill 删除按钮为禁用态（悬停有原因）。
- 点「确认删除」后：整目录（或那个 `.md`）被**移到** `~/.dsh/skill-panel/trash/<时间>-<name>/`，并附 `where.json` 记录原路径方便手动恢复；不会直接销毁。
- 同时清掉全局停用名单、所有模式的 `skills`、各会话的 `active/extras/blocked/invoked` 引用；watcher 很快让模型目录同步消失。

### 2. 模式：把几个 skill 打包使用

设置页「Skill 模式」可以 **新建 / 编辑 / 删除** 模式：填名字（必填）、一句说明（可选），从已安装的 skill 里勾选至少一个。带二次确认的删除会保留提示：正在用该模式的会话回到默认。

在对话里直接用自然语言跟助手说，例如：

- 「用写作模式」→ 助手调用 `skill_manager({action:"use_mode", name:"写作模式"})`
- 「单独用 office skill」→ `skill_manager({action:"use_skill", name:"office"})`
- 「本会话先别用 xxx」→ `skill_manager({action:"disable_skill", name:"xxx"})`
- 「恢复用 xxx」→ `skill_manager({action:"enable_skill", name:"xxx"})`
- 「退出模式 / 恢复默认」→ `skill_manager({action:"clear"})`
- 「现在是什么状态」→ `skill_manager({action:"status"})`

**生效规则（按会话）**

| 会话状态 | 模型能看到的 skill |
|---|---|
| 默认（`clear` 之后） | 所有全局启用的 skill ∪ 常驻 skill；实际加载过的会记成「最近使用」显示在右上角 |
| 切换到某个模式 | 该模式里的 skill（∩ 全局启用）∪ 常驻 skill |
| 模式中再「单独用 / 加挂」某 skill | 该模式的 skill ∪ 加挂的 skill ∪ 常驻 skill |
| 「单独使用」某 skill（默认状态下 `use_skill`） | 只有这一个（以及始终可用的常驻 skill） |
| `disable_skill` | 从以上集合里扣掉普通 skill（只对本会话）；常驻 skill 拒绝停用 |

- 全局开关是所有会话共享的；模式和“当前生效集合”是 **每个会话各自记住** 的（按 session id 存盘，恢复会话仍在）。
- 在设置里编辑某个模式后，正在用该模式的会话会同步成新的组合（单独加挂的 skill 保留）；删除模式会让这些会话回到默认。
- 用户 `/name` 手势、模型调用 `skill` 工具成功，都会记入「最近使用」。
- 内建说明段会列出可用模式、常驻 skill 和当前会话实际可见的集合，让助手知道常驻在任何模式里都能按需挑。

### 3. 对话右上角指示器

| 状态 | 显示 |
|---|---|
| 模式生效 | `✦ 写作模式  dsh-doc  office  +1`（最多露两个 chip，其余 +N；悬停看全部；常驻的也在生效集合里） |
| 默认状态下模型加载过 skill | `✦ office …`（最近 4 个，悬停看全部） |
| 单独使用 / 加挂 | `✦ 单独使用  office` |
| 什么都没用 | `✦ 暂无 skill 调用` |

轮询宿主接口（约 1.6 秒）刷新。**点击状态**（键盘 Enter/Space 同样可用）弹出「Skill 控制面板」：

- 显示当前会话状态：默认全部可用 / 当前模式与生效 skill / 单独使用 / 最近使用。
- 默认状态没有调用记录时，若存在常驻 skill，会额外显示「常驻可用（按需调用）」名单；模式状态下的生效 chips 包含常驻 skill。
- 「切换模式」列出所有模式，点一下直接切；当前模式带 `当前` 标记；「恢复默认」清掉当前模式、挂载和会话级停用。
- `Esc`、右上角 ×、点外面都能关闭；打开时焦点进面板，`Tab` 在面板内循环，`Esc` 后焦点回到指示器。
- 面板注册在 `shell.overlay` 浮层槽位，不会被会话头部裁切；只有打开时才拉 `/state` 并每 2.2 秒刷新。

设置页顶部的 **「右上角 Skill 状态」** 开关控制整个指示器显不显示：关掉后右上角不再渲染任何 Skill 状态（连占位都没有），面板也无法打开；偏好存在 `state.json`，下次启动仍生效。

### 4. 安装 skill

设置页「安装 Skill」两行：

1. **从链接安装（一键安装）**
   - GitHub 仓库 / 文件夹链接：`https://github.com/owner/repo/tree/main/skills/my-skill`
   - GitHub 上 `SKILL.md` 页面链接（`.../blob/.../SKILL.md`）
   - GitHub 仓库根链接：会扫顶层目录里带 `SKILL.md` 的 skill 并逐个安装（最多 12 个目录 / 仓库）
   - 任意直接返回 `SKILL.md` 文本的 http(s) 链接（raw 链接等）
2. **从本机文件夹导入**：填一个含 `SKILL.md` 的文件夹（或单个 `.md` 文件）路径，整个文件夹复制到 `~/.dsh/skills/<name>/`。

规则与限制：

- 必须有合法 YAML frontmatter：`name`（小写字母、数字、连字符，≤80 字符）+ 非空 `description`。
- 装到 `$DSH_HOME/skills/<name>/SKILL.md`（默认 `C:\Users\Administrator\.dsh\skills\`，即 user-dsh 根，filesystem provider 会自动发现，无需重启）。
- **不覆盖同名已存在目录**，会报错并保留原文件。
- **装好即启用**（不在全局停用名单里，模型下一次目录刷新就能看到）；不想用可在上方列表关掉。
- 单文件下载 ≤ 2 MB、25 秒超时；本机文件夹导入 ≤ 300 个文件、≤ 5 MB，跳过符号链接 / `.git` / `node_modules`。
- GitHub API 未登录有限流（约 60 次/小时）；限流时提示改用 raw 链接。
- 没有“更新 skill 文件”的功能；不想用的用户 skill 用上面的删除按钮（先移进回收站）。删除后想恢复：把 `trash/<时间>-<name>/<原目录或文件>` 移回 `where.json` 里的 `originalPath` 即可。

---

## 工作原理（给维护者）

- 宿主半侧在每个 agent 自己的作用域里注册一个同名遮蔽 skill provider：对本会话“不该可见”的 skill 返回 `invocation.modelInvocable=false & userInvocable=false` 的同名候选。skill 注册表的“最近层同名覆盖”让内置 `@deepseek-ai/dsh-tool-skill` 的快照把它滤掉；放开时不返回候选，自动落回原来的 filesystem / bundled 候选。
- 状态变化后调用 provider 的 `invalidate()` 清注册表缓存，内置目录会在下一个 `agent/pre-step` 自动追加/替换目录消息；不需要重启、不改用户预设或 `cordis.patch.yml`。
- 在 agent 作用域注册了一个动态系统提示段 `skill-panel:guide`：列出模式、当前会话状态与调用方式，让助手知道何时调用 `skill_manager`。文本随状态变化时由 `system-prompt` 服务按自己的更新机制送达。
- 调用记录：监听 `tools/result`（`skill` 工具成功返回的 `value.name`）与 `agent/pre-step`（用户 `/name` 手势）。

## 数据与文件

| 路径 | 内容 |
|---|---|
| `~/.dsh/skill-panel/state.json` | 状态文件 `version: 2`：`showHeaderStatus`（右上角状态显示偏好，默认 true）、`resident[]`（常驻 skill 名单）、`disabled[]`（全局停用，与常驻互斥）、`modes[]`（id/name/description/skills）、`sessions{id: {modeId, active, extras, blocked, invoked}}`（常驻不在 `blocked` 里）；最多留 400 个会话记录，原子写入。旧版 `version:1` 文件读入时自动补 `resident:[]` 并归一化。 |
| `~/.dsh/skill-panel/trash/<时间>-<name>/` | 删除的用户 skill（整目录或扁平 `.md`）+ `where.json`（原路径、删除时间、恢复提示）；确认删除前不会创建 |
| `~/.dsh/skill-panel/error.log` | 仅在出错时追加的诊断信息（不含聊天/凭据） |
| `~/.dsh/skills/<name>/` | 安装的 skill 文件 |

## HTTP 接口（仅本机回环 `127.0.0.1`）

`/dsh-skill-panel` 下，webServer 只监听本机回环。浏览器跨站请求会被 `Origin` / `Sec-Fetch-Site` 校验挡掉；没有 `Origin` 的本机进程请求按 `dsh-whale-self` 设置 API 的惯例放行（不校验登录令牌，方便本机脚本/测试）：

- `GET /state?sessionId=` 全部状态 + 已安装列表 + 该会话显示信息
- `GET /session?sessionId=` 右上角指示器用的轻量显示信息（约 1.6 秒轮询）
- `POST /skill {name, enabled}` 全局启用/停用
- `POST /skill/resident {name, resident}` 设/取消常驻；设常驻会自动清掉同名 `disabled` 与会话级 `blocked`；常驻期间 `POST /skill {enabled:false}` 返回 409
- `POST /skill/delete {name}` 删除用户安装的 skill（校验目标在 `~/.dsh/skills` 直属层；内置一律 403；移到回收站并清引用）
- `POST /preferences {showHeaderStatus}` 右上角状态显示开关
- `POST /session/action {sessionId, action, name?}` 快捷面板用：`use_mode` / `use_skill` / `enable_skill` / `disable_skill` / `clear` / `status`，和 `skill_manager` 工具共用 `runTool`
- `POST /modes/save {id?, name, description?, skills[]}` 新建或编辑模式
- `POST /modes/delete {id}`
- `POST /install {url}`、`POST /import {path}`

设置页与指示器都走这里；`skill_manager` 工具和界面共用同一套状态与保存函数。没有另开对外端口，也不上传任何数据（只有你点安装时会去下载你填的链接）。

## 界面上的小设计

- 副标题下方的快捷入口：`已安装 Skill N` / `＋ 新建模式` / `＋ 安装 Skill`，首屏直达，不用先滚过 23 行。
- 已安装列表带名称/说明搜索框；每行右侧是「📌 常驻」按钮 + 全局开关 + 删除按钮；常驻行有品牌色标签和按钮高亮，开关/删除置灰；模式编辑器与安装区的必填校验就地显示在字段下方（红字 + `aria-invalid`）。
- 右上角指示器有明确状态：`检查中…` → `暂无 skill 调用` / 模式与 chips / `最近使用 …`；请求失败且无缓存时显示 `Skill 状态未知`，不会把“不知道”冒充成“没有”；模式生效但里面没有可用 skill 时显示 `模式名 无可用 skill`。
- 全局通知条 sticky 在顶部，保存/安装发生在页面底部也看得见；错误用 `role="alert"`。

## 测试

```powershell
cd C:\Users\Administrator\Documents\deepseek-harness\default-workspace\dsh-skill-panel
node test/host.test.mjs          # 宿主半侧离线测试（假 ctx/假注册表/假 HTTP，覆盖状态机、遮蔽、模式、安装、偏好、会话操作、删除/回收站/引用清理、常驻的放行/覆盖/拒绝/持久化）
node test/client-smoke.test.mjs  # 浏览器半侧冒烟（ModuleLoader 定义 + 三个槽位注册）
```

真实桌面端验证记录（0.3.0-rc.5）：设置入口可见并渲染；全局停用/恢复 `lighting` 时内置目录即时增删；UI 新建「写作模式」(dsh-doc/office/xiaohongshu-skills) → `use_mode` 后模型目录只剩这 3 个、右上角显示模式与 chips；`clear` → 「暂无 skill 调用」并恢复完整目录；`use_skill office` → 「单独使用 office」且目录只剩 office；删除模式有确认并同步回默认；URL 一键安装后新 skill 立即进入目录（测试数据随后删除，目录自动恢复）；浅色/深色主题均检查。

0.2.0 追加实测：点右上角状态弹出「Skill 控制面板」（显示当前默认/最近使用、模式区、页脚），点外面关闭；设置页顶部出现「右上角 Skill 状态」开关，关掉后设置页顶部提示「已关闭…」且右上角指示器整块消失，再打开恢复；用临时 skill `ui-delete-test` 实测：行末红色「删除」→ 弹出居中模态确认框（标题/后果/回收站位置/取消/确认删除）→ 点取消后原目录仍在、回收站未创建 → 再点删除并「确认删除」→ 绿色提示「已删除 skill…已移入插件回收站」、列表从 24 变 23、模型目录即时移除该项、原目录消失、`trash/<时间>-ui-delete-test/` 里保留 `SKILL.md` + `extra.txt` + `where.json`。另建临时「测试模式」(metaphysics-steward、office)：在面板里点它后模型目录立刻只剩这两个 skill、面板显示「模式：测试模式 / 当前 / 快捷操作·恢复默认」；点「恢复默认」后完整目录恢复。测试用 skill、模式与回收站测试目录随后已清理，最终状态恢复为 23 个已启用、无模式、显示开关打开。

0.3.0 追加实测（DSH 0.4.0-rc.2，桌面端真实界面）：已安装 25 个 skill、无模式、常驻 0 的干净状态起步；在设置里把 `scrapling-official` 点成「📌 常驻」→ 行内出现「📌 常驻」标签、按钮高亮、全局开关/删除置灰，绿色提示「已将…设为常驻」，计数变 `已启用 25 / 共 25 个 · 常驻 1 个`，`skill_manager.status` 显示 `启用 25（其中常驻 1）` 并列出常驻项。建临时模式「验收模式」(office、metaphysics-steward) 后在右上角快捷面板点选：面板变 `模式：验收模式`，chips 为 office、metaphysics-steward、scrapling-official（常驻），头部 pill 显示 `验收模式 office metaphysics-stewa… +1`，模型实际可用目录只剩这 3 个（常驻被带进模式）。此时调用 `skill_manager({action:"disable_skill", name:"scrapling-official"})` 被拒绝并提示常驻不受会话停用影响。点「恢复默认」完整目录恢复；回设置点掉 scrapling-official 的常驻 → 提示已取消、计数回 25/25 无「常驻」；再切到只含 office、metaphysics-steward 的「验收模式」时，模型目录只剩这两个，scrapling-official 已被模式正常隐藏。最后 `clear` 并删除临时「验收模式」；最终状态 `version:2, resident:0, disabled:0, modes:0, showHeaderStatus:true`，`error.log` 不存在。
