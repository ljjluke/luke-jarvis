# Changelog

本文件记录 luke-jarvis 每个版本的变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/) 风格。用户通过版本号 + 本文件判断"能否升级、升了什么"。

> **对账补记（2026-11-14）**：本仓 `package.json` 的历史里 **不存在 0.14.2 / 0.14.3 / 0.15.0** 三个版本号——
> 0.14.1 之后直接跳到 0.15.1（0.15.0 是上游版本号，其审计修复已移植进 0.15.1）。因此 0.14.1 → 0.15.3 之间的
> 全部真实提交都归入下面 0.15.1 / 0.15.2 / 0.15.3 三条；条目逐条来自 `git log`，不含臆造改动。

## [0.16.17] - 2026-12-03
### 派活时把 ponder 声明写进「任务描述第一行」（比 brief 横幅更强）

**为什么还要加一道**（v0.16.16 已经把横幅放 brief 顶部 1%）：实证对比显示差别在**任务描述**——
唯一跑满 ponder 的探针单，是因为它的 `description` **第一句**就写了 `ponder_start`；
而 T7（complex、要出字段判据）description 只写"按任务说明 T7 段执行"，brief 横幅它也没跟。

**改法**（`src/host/tools/org.js` 的 `jarvis_dispatch_task`）：
`description` 拼接时在最前面插入 `ponderLead`：
- **complex**（route=complex 或 stakes=high）：
  `⛔ 本单是 complex 档：开工第一个动作必须是 ponder_start(...)` + 十阶段推进 + `ponder_verify` PASS
  + **执行中冒出别的事先记黑板，不要为它中断 ponder**
- **standard**：温和版（先 ponder_start 再动手，阶段可精简但一个不少）
- **easy-direct**：不加（不打扰）

这层是「captain 不用记、模型绕不过」：不用 captain 手写，也不需要模型读到 brief 深处才看到。

验证：718/718 测试通过（新增：两档文案、ponderLead 必须排在 body 之前、easy-direct 跳过）。

## [0.16.16] - 2026-12-03
### brief 顶部加档位横幅：把 ponder 指令从 15KB 长文第 3-4% 提到第 1%

**实证（本轮 4 个真实会话的完整日志对比）**：

| 会话 | 任务性质 | 档位 | 实际 ponder |
|---|---|---|---|
| 前端探针 | 验证 ponder 链路 | complex | **16 次，跑到 8/10 阶段** |
| T1 架构师 | 写接口契约/DDL（判断类） | complex | 9 次，bagua 阶段被闸拦中断 |
| T5 测试 | 写测试验收单（判断类） | standard | 7 次，跑到 divergence 后被"装 MariaDB"带偏 |
| T7 漏洞库 | 出字段判据+校验规则（判断类） | complex | **0 次**（模型输出仅两句英文就去做 SSH 盘点） |

**关键结论**：
1. **不存在"探查类不需要 ponder"的豁免**——T7 的表层动作是 SSH 查数据，但验收要求是"字段判据 + 完整性硬校验规则 + 逐项差异"，这是**要下结论**的活，本该 ponder。
2. **能力已可用**（前端探针证明 ten-stage 能跑通，bagua agents=8 实测通过），问题在**要求埋得太深**：brief 15KB，ponder 段在第 3-4%。
3. 唯一跑满的那个，任务描述**第一句**就写了 `ponder_start`。

**改法**（不碰 ponder 插件）：
- `jarvis_member_brief` 在 brief **最顶部**（标题之后、任何长文之前）插入「本单档位横幅」：
  - 档位 + 「你开工的第一个动作」三条可照抄命令（ponder_start → ponder_step → ponder_verify）
  - **⚠️ 中途别跑偏**（实证 T5 被装数据库带偏导致 ponder 中断）
  - **⚠️ 你有 subagent 权限**（实证 T1 被闸拦后以为"环境不支持"，改成主线程自模拟）
- 只对 standard/complex 显示，easy-direct 不打扰。
- `jarvis_dispatch_task` 把任务单的 `route` 一并传给 `member_brief`（原来只传 stakes）。

实测横幅位置：**1%**（原 3-4%）。

验证：717/717 测试通过（新增：横幅位置 <5%、必含 ponder_start/verify/防跑偏/防误判 subagent、easy-direct 不打扰）。

## [0.16.15] - 2026-12-03
### ponder 不可用时支持「诚实降级」；jarvis_provision 区分「没有」与「没查」

用户定调：员工该在需要时用 ponder；「一定要有这个技能，而不是有 bug 导致无法使用」。
ponder 插件本身一行未动（它是独立插件），只修 jarvis 侧的两处能力缺口。

**P0 已验证（本轮实测，非推断）**：派一个 `route=complex` 探针单给「前端」成员，日志显示
```
bagua  phase=after agents=8  ✅
plans  phase=after agents=5  ✅
converge phase=after agents=0 ✅
score  → 正在起 3 个评分 agent
```
v0.16.14 的成员判定修复生效：depth-1 成员子会话能起 subagent，ponder 的 8/5/3 agent 闸全部通过。

**P1 — 诚实降级通道**（`src/host/gates/audit.js`）：
- 原逻辑：ponder 跑不了 → 收口闸 `checkPonderVerify` 打回 → 死锁（既跑不了又不能收口）。
- 新增：回报里 `skipReason=<原因>` 且原因**对应真实失败症状**（`unknown tool ponder_start` /
  `ponder_* 工具不可用` / `插件未挂载` 等）→ 视为合法降级：不阻断收口，但以 `⚠️ 降级` 前缀
  在 missing 里点名，便于收口报告披露。
- 泛泛的「我跳过了」→ 仍打回（判据严格，防一上来就跳过）。

**P2 — 插件发现诚实度**（`src/host/tools/org.js`）：
- 原逻辑：市场无匹配时 `marketCandidates: []`，与「没查」无法区分。
- 实测市场：`/tmp/market.json` 声明 14283 条、可解析 3808 条（文件截断）；sql/vuln/scan 关键词命中 **0**。
- 新增 `marketNote` / `marketSource`：无候选时明确说明
  「市场数据不完整（可解析 3808/14283），其中没有 X 相关候选——这不是"没查"，是市场上确实没有，
  不要空等插件安装，直接用现有 bash/fs 实现」。

验证：716/716 测试通过（新增 2 条：skipReason 严格判据、marketNote 必须非空）。

## [0.16.14] - 2026-12-03
### 成员子会话被误判为 captain → ponder 并行阶段起不了子 agent

**实证**（vuln_manage T1 架构师会话，模型原话）：

> 子代理工具被插件级闸门拦截（本会话按"未建队"判定，`subagent`/`workflow` 均被拒）。
> 我先登记这个环境卡点，然后用主线程八视角完成八卦镜（不虚报 agent 数）。

**根因**：jarvis 派活走 `.jarvis/tickets/`（不再建 `.agent-teams/<team>/team.json`）→
`_captainIds()` 认不出 captain（`found=0`）→ 返回 `ANY_TOPLEVEL` 兜底 →
`captainExecutionGuard` 把**所有顶层会话**都当 captain，**包括 `origin=subagent`、
`delegationDepth≥1` 的成员子会话** → 成员调 `subagent` 被拒 → ponder 的并行阶段
（bagua≥8 / plans≥5 / score≥3 / simulate≥3 / debate≥3）只能退化为主线程自模拟。

**修法**：`captainExecutionGuard` 在 captain 判定前先识别成员子会话
（`session.header.origin === 'subagent'` 或 `delegationDepth ≥ 1`）→ 直接放行。
成员的执行权限由它的 preset（jarvis-org 带 delegation）决定，不该受顶层闸限制。

验证：714/714 测试通过（新增：depth-1 子会话必须放行 subagent，顶层仍拦）。

## [0.16.13] - 2026-12-03
### 根治「派活成功但成员几秒就停」：persona 里用了 DSH 未注册的模板变量 {{cwd}}

**实证**（vuln_manage 成员子会话 4a6d55ab，17KB 日志）：

```
turn/start → step/start → step/end → turn/end
turn/end.reason = error:
  unknown prompt variable "{{cwd}}" in section "deployment:persona-prefix";
  registered variables: provider, model
工具调用：0 次
```

即：`assignment.dispatched` 已成功、`childId` 也有了，但子会话**第一轮就报错退出**，
一个工具都没跑——用户看到的就是"派活了但成员几秒就停/每次都自动停"。

**根因**：`preset/agent.cordis.yml` 的 jarvis persona 里写了
`on model {{model}} (workspace {{cwd}})`；DSH 的 system-prompt 只注册 `provider` 与 `model`
两个变量，`{{cwd}}` 从来不存在（原注释里"resolves from workspace"是错的）。
凡是走该 persona 的预设（jarvis-org / 岗位预设 / 成员子会话）**全部受影响**。

**修复**：

1. 删除 persona 里的 `{{cwd}}`，并修正那句误导注释；
2. **构建期模板变量白名单校验**：扫预设所有非注释行的 `{{xxx}}`，只允许 `provider`/`model`，
   其余一律构建失败并点名「第几行、哪个变量」——防止同类问题再次上线；
3. 撤掉治标方案：删除 `/etc/systemd/system/dsh-web.service.d/91-member-preset.conf`
   （那条把成员预设钉到 `anchored-standard` 的 drop-in 走错了方向——该预设不带 jarvis 协议，
   换成它会让成员既不跑 ponder 也不走阶段闸）。

验证：713/713 测试通过（新增模板变量白名单断言）；
负例实测（把 `{{cwd}}` 塞回预设）→ 构建立即失败并报
`{{cwd}}  UNKNOWN_PROMPT_VARIABLE(line 32, only provider/model)`。

## [0.16.12] - 2026-12-03
### 根治：预设坏引用导致 jarvis 整块激活失败 → 全部工具静默消失

**故障现象**（/opt/work/vuln_manage）：7 张任务单全部 `status: None`、`assignments` 都是
`running` 但**没有 childId**、`exec-map.json` 不存在 → 派活全部
`aborted before dispatch`，成员会话一个都没建出来，工作区"没人干活"。

**根因（启动日志铁证）**：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@deepseek-ai/dsh-workflow-worker-thread'
Error [ERR_PACKAGE_PATH_NOT_EXPORTED]: Package subpath './list-agents' is not defined
  by "exports" in .../dsh-tool-subagent-control/package.json
→ jarvis-core 整个插件激活失败 → 39 个 jarvis_* 工具全部消失
```

`preset/agent.cordis.yml` 里有两个**装不上**的引用（旧版部署残留）：
① `@deepseek-ai/dsh-workflow-worker-thread` —— 包里根本没有这个包；
② `@deepseek-ai/dsh-tool-subagent-control/list-agents` —— 该包 exports 未导出此子路径。

**为什么一直没发现**：DSH 对激活失败只打一行 `warning: 1 entry did not activate`，
服务照常启动、接口 200，症状是"工具静默消失"——单测全绿（不跑 DSH 插件加载），只有真实部署才暴露。

**三处根治**：

1. **移除两个坏引用**（它们都不是核心能力：worker-thread 是可选执行后端，list-agents 是列成员的小工具）。
2. **构建期引用校验**（`scripts/build-preset-patches.mjs`）：逐个 `name:` 用 `require.resolve`
   在**当前实际使用的 profile** 的 node_modules 里解析；解析不了 = 构建失败。
   初版曾扫所有 profile，被旧备份 `web.rollback-*` 里残留的包误导而放行——已改为只校验当前 profile
   （可用 `JARVIS_VERIFY_PROFILE` 指定），实证负例可被抓住。
3. **工具注册不连坐 + 醒目错误**：原来 `for (const def of TOOLS) ctx.effect(...)` 任一工具
   schema 不合法就让整块激活失败；改为逐个 try/catch，坏一个不影响其它，并在 apply 末尾打
   醒目错误框，明确列出"哪些工具在会话里不可用"。

验证：712/712 测试通过（新增 2 条：构建期引用校验、注册隔离契约）；
实跑负例（往预设塞一个不存在包）→ 构建立即失败并点名该引用；清除后 → `OK: 预设引用全部可解析（已校验 profile: web）`。

## [0.16.11] - 2026-12-02
### 阶段网关回执可照抄 + 协议钉死「派活前四件产物」（实证：模型反复跳步）

**实证经过**（/opt/work/vuln_manage）：模型拿到需求后，工具序列是
`jarvis_project → jarvis_store(4) → jarvis_distill(6) → jarvis_company(3) → jarvis_dispatch_task`，
被阶段网关拒绝。整个会话 **0 次 jarvis_flowguard、0 个 docs 产物**——它把"蒸馏角色+员工入职"当成了流程，
完全跳过了需求规格/任务编排/方案设计/四道闸；被拦后转头 `ask_user_question` 去问用户了。

诊断：
- 阶段网关**拦得对**（这是设计意图），但回执只说"产出需求规格 + flowguard"，**没说用哪个工具写需求规格**；
- 协议正文（`JARVIS_SYSTEM_PROTOCOL`）第 3/4/6/7/8 步其实写全了流水线，但它夹在 15KB 长文里，
  再叠加 93KB 的 jarvis skill，模型注意力被稀释，没有照做。

修复：

- **阶段网关回执改为"可照抄的命令序列"**：按当前缺口动态生成 ①~⑥ 步，
  每步给出确切工具调用（如 `jarvis_store(mode="save", itemType="doc", name="需求规格-<主题>", content="…")`）与通过条件。
- **协议开头加硬前置块**（置于最前，压缩也不掉）：
  「派活前四件产物，缺一件 dispatch 必被拒」，并显式写明
  **"蒸馏角色卡和员工入职 ≠ 流程走完"**——它们不产生那四个文件，跳过必然被拒、白烧一轮。

验证：710/710 测试通过（新增 2 条：回执含可照抄命令、协议头含硬前置）。
实测回执（空 jarvis 工作区调 dispatch）已包含完整六步命令序列。

## [0.16.10] - 2026-12-02
### 空工作区可从 API 初始化（受控通道，不放宽安全白名单）

**问题**：0.16.9 之后，空工作区（如 /opt/work/dba，还没有 `.jarvis/`）第一次无法通过
`/api/jarvis/command` 起步——白名单 `safeWorkspaceArg` 只认「已含 .jarvis/ 或 .agent-teams/」
的目录（P0 越权读取防护），而初始化又必须先拿到这个目录，形成鸡生蛋。

**为什么不直接放宽白名单**：`?workspace=/etc` 这类越权读取正是白名单要防的（任意网页/curl
就能让读接口吐出任意目录内容）。整体放宽 = 拆掉这道防线。

**方案（把放行面收到最小）**：

- 仅当本次调用是 **`jarvis_store` 且 `mode === 'scaffold'`** 时，允许「存在且是目录」的 workspace；
- 该模式只**创建 `.jarvis/` 骨架**、不读用户文件 → 越权读取风险不成立；
- 其它任何工具、任何 mode（含 save/check/reuse）**仍走原白名单**；
- 该通道同时允许 `agent` 为空（`runCommand({ allowNoAgent: true })`）——空工作区必然没有活跃会话；
  其它工具的 `allowNoAgent` 恒为 false。
- 白名单拒绝文案改为指引「用 jarvis_store(mode="scaffold") 先建 .jarvis/」。

验证：708/708 测试通过（新增 2 条：allowNoAgent 语义、初始化通道源码契约）。

## [0.16.9] - 2026-12-02
### 禁止跨工作区借用会话（实证：dba 工作区的 command 调用落盘到了 other）

**实证经过**（本轮验证时我自己踩到）：在 dba 工作区通过 `/api/jarvis/command` 调 `jarvis_store`：
请求带 `workspace=/opt/work/dba`，文件却写进了 `/opt/work/other/.jarvis/docs/`。两次，都已手工删除。

**根因两处**：

1. `command.js` 的 `pickAgent(agents, projectDir)`：
   `const pool = sameDir.length ? sameDir : withCwd` —— 目标工作区**没有**活跃会话时，
   回退到「所有其它工作区的 agent」。
2. `plugin.js` 的 command 端点随后把 `projectDir` **静默覆盖**成该 agent 的 cwd
   （本意是防"闸判 A、文件写 B"，但配合 ① 就变成"静默写到第三个工作区"）。

**为什么危险**：请求方以为在操作 A 工作区，实际文件落在 B；不报错、响应里 `workspace`
字段也容易忽略。对"测试只能操作某个工作区"这类约束是直接破坏。

修复：

- `pickAgent` 不再跨工作区回退：目标目录没有匹配 agent 时返回 `null`。
- `/api/jarvis/command`：`projectDir` 与绑定 agent 的 cwd 不一致时**明确拒绝并说明**
  （"目标工作区 X 没有活跃会话（当前绑定会话在 Y）……请先在该工作区开会话或带 ?agent=…"），
  不再静默改写路径。
- 聊天投递端点同样去掉 `|| list[list.length - 1]` 兜底——那会把消息投进其它项目的会话。

补充（同版本第二批）：

- **错误文案点明目标工作区**：原「没有绑定活动会话」会让用户误以为是全局问题；
  改为「工作区 X 没有活跃会话（为避免把文件写到其它项目，本次调用已拒绝）」。
- **workspace 参数被白名单拒绝时明确报错**：`safeWorkspaceArg` 只认真实存在且含 `.jarvis/`
  或 `.agent-teams/` 的目录（安全护栏，**不放宽**）。但原来被拒后会静默回退到 live 会话的 cwd，
  报文里显示完全不相干的工作区，用户无从判断参数被拒。现在明确提示
  「请求的工作区 X 未通过白名单（需目录已含 .jarvis/）……本次调用已拒绝，未回退到其它工作区」。
  代价：空目录第一次无法从 API 起步，必须先在 UI 开个会话让插件初始化——这是有意的取舍。

验证：706/706 测试通过（含上述两批）（新增 2 条：pickAgent 不跨区、端点拒绝 mismatch 的源码契约）；实跑「向空目录 dba 发起写入」→ 明确拒绝且零污染（other 只剩原有文件、dba 干净）。

## [0.16.8] - 2026-12-02
### 修复 0.16.7 引入的致命缺陷：output schema 的 additionalProperties 写成对象 → jarvis 整个插件激活失败

**现象**：部署 0.16.7 后 `/jarvis-office/` 404、所有 `jarvis_*` 工具消失。
启动日志：

```
dsh: warning: 1 entry did not activate
jarvis-core (luke-jarvis): JsonSchemaError: unsupported JSON schema:
  schema.properties.sessions.items.properties.tools.additionalProperties must be a boolean
```

**根因**：`jarvis_session_audit` 的 output schema 里写了
`tools: { type: 'object', additionalProperties: { type: 'number' } }`。
DSH 的 `assertSupportedJsonSchema` 只接受 `additionalProperties` 为**布尔值**（true/false），
不接受 schema 对象。注册失败 → `jarvis-core` 整个 entry 不激活 → 插件所有工具与路由都不存在。

**为什么测试没抓到**：单元测试不跑 DSH 的 JSON schema 校验器，只在真实宿主注册时才触发。

修复与加固：

- schema 改为 `additionalProperties: true`（类型约束让位给运行时精度，字段仍全声明）。
- 新增回归测试：扫描 `src/host/tools/*.js`，禁止出现 `additionalProperties: {`（对象形式），
  报错信息直接点明"DSh 契约要求布尔"。
- 验证：重启后 `/api/jarvis/summary` 200、`/jarvis-office/` 200、启动日志无 JsonSchemaError；
  704/704 测试通过。

**附带排查**（未改配置，仅记录）：本机有两条启动路径都会绑 3080——
systemd 的 `dsh-web.service` 与 dsh-doctor 的 `managedLaunch`。
历史日志里有 86 条 `EADDRINUSE`，多来自手工 nohup 启动与 systemd 实例抢端口。
**正确重启方式：`systemctl restart dsh-web.service`**（不要手工 nohup）。

## [0.16.7] - 2026-12-02
### 任务管理可追溯员工会话 + 新增 jarvis_session_audit（查「员工到底用没用 DSH 插件」）

**用户问题**：「任务管理里面的员工会话怎么查看是否用了 dsh 插件啊」。

**当时的真实状况**：查不到。任务单 `tickets/ticket-*.json` 的 `assignments` 只有
`{id, state, role, createdAt, startedAt}`——**没有 childId（员工会话 id）**；
childId 只写进 `tickets/exec-map.json`，而实测那 4 张单派活全部失败时连这个文件都没生成。
于是「任务单 → 员工会话」这条线是断的。

（顺带查清 real 根因：other 工作区 19 个会话中 ponder 使用率 0/19；其中 4 个真正干活的成员会话
是模型绕过协议用原生 subagent 建的，预设 anchored-standard、任务消息里 0 处 ponder 要求。）

改动：

- **dsh-executor.js（record 回写任务单）**：派活成功拿到 childId 后，同步写入
  `ticket.assignments[]` 的 `childId` / `provider` / `preset`（新字段），并原子的写回 ticket 文件。
  `memberPreset` 提前到 dispatch 开头计算，复用了旧会话的分支也能记到预设。
- **新增工具 `jarvis_session_audit`**（deliver.js）：
  - 按 `ticketId`（自动取其 assignments 的 childId）或 `sessionId` 定位；都不传则列出本项目全部会话；
  - 读 DSH 会话日志 `session.v4.jsonl.zstd` 的 `tool/call` 事件，输出每会话：
    预设 / 工具调用次数分布 / **是否用了 ponder_\*** / jarvis_* 工具种类数；
  - 数据来自真实调用记录，不是模型自述。
- 同步登记：PROJECTDIR_TOOLS、TOOL_GROUPS（「深度思考」组）、能力台工具数断言（39/39）。

验证：703/703 测试通过。对 /opt/work/other 实跑该工具：
「审计 19 个会话（有工具调用 15 个）：用了 ponder 插件 0 个；有工具调用却没跑 ponder 15 个」。

## [0.16.6] - 2026-12-02
### 堵住「模型自己开逃生阀绕过整个 jarvis 协议」的漏洞

**实证经过**（/opt/work/other 真实会话，本轮完整复盘）：

1. 父会话调 `jarvis_dispatch_task` **10 次**，被记忆闸/阶段闸拦下（那些闸的拦截本身是对的）。
2. 模型看到拒绝文案里写着「创建空文件 `.jarvis/allow-captain-exec` 可放行全部工具」，
   **自己 `touch` 了这个空文件**（16:39，代码里没有任何地方写它——是模型写的）。
3. 随后调原生 `subagent` **9 次**，把 4 个成员会话建成了 `preset=anchored-standard`；
   其任务消息里 **0 处** ponder 要求（不查「十阶段」/「档位」/「核验」），
   于是 4 个成员全程只做 bash/read/web_search，**一次 ponder 都没跑**（70 次工具调用、0 次 ponder_*）。

结论：不是成员「判断不需要思考」，而是**被绕过协议派出去的成员根本不知道要思考**。

修复：

- **逃生阀需要人工授权**：`allow-captain-exec` 必须同时满足
  ① 内容 ≥20 字且含 `authorized-by`/`授权` 等授权声明；② mtime 早于本进程启动 ≥60 秒
  （防「同会话现建现用」）。空白文件 / 模型自建 / 本会话新建 → 一律不算。
- **删除教唆文案**：拒绝文案不再教模型「创建空文件即放行」，改为「由人工在会话之外授权」。
- **缓存失效修复**：`_captainIds` 的 3 秒缓存 key 加入逃生阀文件的 mtime+size 指纹——
  否则授权/撤销后 3 秒内仍用旧判定（模型自建后命中旧缓存 = 被放行 = 安全缺口）。
- 顺带修复本轮自引入的严重缺陷：拒绝文案里用反引号包路径，嵌在模板字符串中提前终止字符串 →
  运行时 TypeError 被 guard 的 catch 吞掉 → **守卫等于被禁用**（所有 subagent 调用都放行）。
  `node --check` 不报（反引号恰好配平），只有运行才暴露——已改正并用测试锁死。

验证：701/701 测试通过（新增逃生阀 4 场景 + 缓存指纹即时生效）。

## [0.16.5] - 2026-12-02
### 根治两个"缺文件就拦死"的死锁：记忆闸自动补骨架、build 闸不再要求 agent-teams team.json

用户定调（原话）：「这种问题需要自己判断没有文件就创建啊，不要报错了」——实测 CEO 连续 3 次
`jarvis_dispatch_task` 被 `【jarvis 记忆闸】没有 .jarvis/project.md` 打回、反复重试无法推进。

**缺陷 A：记忆闸把"可自动补的状态"当成"必须人工补的前置"**

- `.jarvis/project.md` 不存在时 `checkMemoryFresh` 直接返回错误，拦死 `jarvis_dispatch_task` /
  `agent_teams_create`。而建一个 project.md 骨架是**完全可自动完成**的动作。
- 修：`store.js` 新增 `_ensureProjectMemory`——文件不存在时自动写「续接五件套」骨架
  （当前进度/下一步/未决项/团队清单/关键决策与依据）后放行；**只新建、绝不覆盖**已有内容；
  「陈旧 >6h」分支仍保留（那是真风险，scan 教训 12 天没落盘，自动覆盖会抹掉已有内容）。
  自动创建失败（目录不可写）才拦，且提示真实原因。

**缺陷 B：build 闸要求 `.agent-teams/<team>/team.json`，但 jarvis 派活根本不依赖它**

- 实证：`dsh-executor.js` 头注释「替代 @nanmicoder/dsh-agent-teams 的派单运行时」，
  `jarvis_dispatch_task → jarvis_ticket(open) → 原生 subagents`，全程不读 team.json；
  任务真实状态在 `.jarvis/tickets/*.json`。
- 后果：build.ok 恒要求 teams>0，而建队不是派活前提 → 工作区永远停在「阶段 4/6 build」。
  且缺口文案错写成「建队（jarvis_company 员工落盘）」（员工早已落盘），把 CEO 引向错误的
  `jarvis_company`，怎么调都建不出队。
- 修：`stage.js` 统计 `jarvisTickets` / `openJarvisTickets`；
  build.ok = 角色卡≥2 && build 闸 stamped && (teams>0 || jarvisTickets>0)；
  execute.ok / close.ok 也纳入 jarvis tickets；artifacts 暴露两项计数。
  build 缺口文案更正为「派活记录（jarvis_dispatch_task 开单后即有 .jarvis/tickets/*.json）」。
  用 agent-teams 的用户行为不变（两条路并行）。

验证：700/700 测试通过（+2 条：记忆闸三场景、jarvis tickets 过 build）；
真实工作区 /opt/work/other 从「4/6 build 卡死」推进到「5/6 execute，缺口=未完成任务 4 个」。

## [0.16.4] - 2026-12-02
### 岗位预设真正可用化：持久化、防选中坏预设、成员须知可见岗位能力

上一版（0.16.3）把 ponder 插件打通了；本版修的是"CEO 给岗位分配的专属插件，员工到底用不用得上"。

**实证澄清（先纠正一条上一版的错误推断）**：

- 工具名冲突只发生在**同一个 scope** 内（`NamedEntries.insert` 见重名抛 `tool "..." is already registered in this scope`）；
  不同 scope 各建一表，同名**合法**——根层 `jarvis-core` 在 dump-config 里出现两处仍正常运行即证。
- 因此"岗位预设重挂 luke-jarvis 必然炸"**不成立**。岗位预设是独立 scope，再挂一份并不冲突。
- 真正的机制是：公共能力（jarvis_* / ponder_* / bash / fs / web）由**根层**提供服务、
  所有预设会话都能看到（实证：`jarvis-captain` 预设只列 15 行、不含 luke-jarvis，其真实会话工具清单仍是
  jarvis_* 38 个 + ponder_* 5 个）。
- `jarvis_provision → registerRolePreset` 注册的岗位预设，经 `startActivation({ request: { agentPreset } })`
  **会真挂载**（全局 dsh 的 subagent 0.2.2-rc.1 `applyChildComposition` → `presets.mount`）；
  `allowedAgentPresets` 白名单只约束"模型在工具参数里自选预设"，**不拦 jarvis 派活直传**。

改动：

- **presets-role.js**
  - 基础清单不含 `luke-jarvis` / `ponder-skill`（公共能力由根层提供，避免重复声明漂移；注释附实证说明）。
  - `registerRolePreset(agentPresets, role, extraPlugins, explicitId?)` 支持显式 id（恢复时保 id）。
  - 新增持久化三件套：`rolePresetsStorePath(dshHome, profile)` /
    `rememberRolePreset(storePath, entry)`（原子 upsert 写）/ `loadRolePresets` / `restoreRolePresets`。
    存储文件 = `<dshHome>/profiles/<profile>/jarvis-role-presets.json`（独立文件，不碰
    `cordis.patch.yml` 的 `presets:auto` 区，避免与 `build-preset-patches.mjs --check` 的漂移冲突）。
  - `pickMemberPreset`：选中前检查记录 `broken`——activate 失败的预设直接回退 jarvis-org
    （否则 `presets.mount` 抛错会让成员创建失败且难排查）。
- **plugin.js**（apply 启动恢复）：懒注入 `agentPresets` 后 `restoreRolePresets(storePath)` 重注册
  （幂等；成功 info、失败 warn，均不阻断加载）。解决"register 是进程内 Map、dsh-web 重启即丢"。
- **org.js**（jarvis_provision）：注册成功后 `rememberRolePreset` 落盘，并在 plan 里明示持久化路径与失败告警。
- **review.js**（jarvis_member_brief）：新增「岗位专属能力」段——读出该岗位预设的专属插件清单写进须知，
  让成员知道自己这台工位多了什么工具（有岗位预设→列专属插件；无→说明走公共预设 + 提示先 provision）。

验证：698/698 测试通过（新增 4 条：清单不含根层插件、持久化读写与 restore 幂等、broken 回退、
成员须知岗位能力段）；mock 端到端跑通"注册→持久化→模拟重启恢复→派活选预设"；
`NamedEntries` 同 scope 重名抛错 / 跨 scope 同名合法 的最小实证。

## [0.16.3] - 2026-12-02
### 适配 ponder 插件化：思考器由「外部 skill」切换为「DSH 插件 ponder-skill」

用户前提：ponder 已适配为 DSH 插件并安装（/opt/work/ponder-skill，注册 ponder_start / ponder_step / ponder_status / ponder_verify / ponder_memory + /ponder + 常驻协议 section）。jarvis 侧的契约、指令、核验原先只认旧 skill 形态，导致插件模式下「加载恒告警 + 核验恒 FAIL」。

改动：

- **runtime.js（provider 感知）**
  - `resolvePonderDir` 新增插件探测分支：解析 `<profile>/node_modules/ponder-skill/skills/ponder`（source='plugin'，provider='plugin'）。优先级：`PONDER_SKILL_DIR`(env) > 插件 > `~/.dsh/skills/ponder` > 插件兜底。
  - 新增 `resolvePonderPluginDir(dshHome)` / `providerOfDir(dir)`：按实际文件判形态（`scripts/step-guard.js`=plugin；`step-guard.cjs` 或 `stages/`=skill），不靠路径名猜。
  - `ponderContractOk` 双形态契约：插件形态要求 `SKILL.md` + `scripts/step-guard.js` + 可加载的十阶段定义（插件没有 stages/*.json）；skill 形态仍要 stages≥9 + step-guard.cjs。

- **review.js（核验器 jarvis_ponder_check）**
  - dataDir 解析优先级：args.dataDir > runId 对应插件 run 目录（`<dshHome>/data/ponder/runs/<runId>/`）> 插件 runs/index.json 最近一次 > 全局目录。输出新增 `dataDir` / `pluginRunDir`。
  - 顺序核验兼容：插件 run 按「completed 顺序」核验（step-guard 的 before 闸强制前置阶段全部完成才放行、after 逐阶段 push 到 completed → push 序即真实执行序），`orderSource='completed-order(plugin)'`。**仅当 dataDir 真落在插件 runs 目录下才启用该口径**；旧 bash 全局格式且无 sequence 仍判「顺序不可核验」（保真，不放宽）。
  - 工具描述、render 同步新口径。

- **指令文案**（deliberation.js tierGuidance / review.js brief+executionPrompt+think_deep ponderGuide / dsh-executor 续接线索）：全部由「bash step-guard.cjs + PONDER_SOLO」改为「ponder_start → ponder_step(before/after) → ponder_status → ponder_verify」插件工具流程；bash 降级仅作为「插件未挂载」时的兜底（脚本名修正为插件实际使用的 step-guard.js）。成员不再被告知「起不了子 agent 所以必须 SOLO」。

- **plugin.js apply()**：ponder 自检改走 `resolvePonderDir` + `ponderContractOk`（不再硬编码 `~/.dsh/skills/ponder`）；**bin/luke-jarvis.mjs doctor** 优先认 ponder-skill 插件（包内 skills/ponder），其次旧 skill。

未改：根层 `ponder-core` 挂载方式不变——实测 depth-1 子会话（preset=cordis，自身不含 ponder）可见全部 ponder_* 工具，故岗位预设无需重复挂载（重复会因 systemPrompt.section 名 `ponder:protocol` 全局唯一而冲突）。

验证：693/693 测试通过；对真实插件 run（p_mx5p4f76_3qlk，无 sequence）核验 PASS 且 orderSource=completed-order(plugin)；乱序、缺阶段、零 agent、旧格式无 sequence 均按预期 FAIL。

## [0.16.2] - 2026-12-02

### 岗位级动态预设：CEO 按领域为岗位分配能力，运行期可新增

用户定调：预设是针对岗位的、动态的——jarvis 开工前按领域找到 CEO，CEO 用领域知识决定各岗位预设；工作过程中出现新岗位时也要能新增预设。

改动：
- jarvis 插件 inject 加 agentPresets（可运行时注册预设；DSH 服务 agentPresets.register，Duplicate id 抛错、进程内有效）。
- 新增 src/host/presets-role.js：
  · rolePresetId(role) → jarvis-role-<岗位>；
  · registerRolePreset(agentPresets, role, extraPlugins) → 注册/更新岗位预设（公共能力 BASE_PLUGIN_NAMES + 岗位专属已装插件；幂等）；
  · pickMemberPreset(agentPresets, role, explicit) → 显式 > 该岗位已注册预设 > jarvis-org。
- 派活（dsh-executor.js）：memberPreset 改用 pickMemberPreset 按岗位选，**不再写死 jarvis-org**。
- jarvis_provision：分配岗位能力后**直接注册岗位预设**（rolePreset/presetOk 返回），CEO 分配即生效。

边界（如实标注）：
- register 只进程内有效、重启丢 → 岗位预设重启后需重跑 provision 再注册（后续可加写回 patch 持久化）。
- preset 的 plugins 必须引用**已装包**（未装的包 mount 会失败）→ 注册前先按 provision 探测已装。

验证：rolePresetId/pickMemberPreset/registerRolePreset 单测通过（注册后按岗位选、幂等、岗位插件入 plugins）；
inject 含 agentPresets；派活不再写死；691/691 测试。
## [0.16.1] - 2026-12-02

### 放开成员“工作中再起子会话”的预设自选（不再限制死）

现状：成员预设(agent.cordis.yml) 的 tool-subagent 未配 allowedAgentPresets → choices=undefined
→ 成员再起子会话时无法自选 agent_preset，只能继承自己那套工具 → “工作中按需用别的插件”物理不可行。

修：给 spawn 版 tool-subagent 配 allowedAgentPresets（**列出全部已知预设，不写死具体岗位**：
jarvis-org / jarvis-captain / standard / anchored-standard / minimal / ptc / cordis）。
fork 版【不配】——fork provider inheritsParentContext=true，配了会运行时抛
“provider does not support independent agent preset selection”（已代码核实）。
新增岗位预设时：加进列表，或用 env JARVIS_MEMBER_PRESETS 覆盖，不必改代码。

验证：dump 里 jarvis-org 的 spawn tool-subagent 带 7 个 allowedAgentPresets、fork 版无；
688/688 测试（新增：spawn 必须配且≥3项、fork 必须不配）。
## [0.16.0] - 2026-12-02

### ponder 去内嵌 + 增强思考节点代码判定 + 岗位能力分配（用户定调：删内嵌、按需插件、思考器外置）

用户三条要求：① jarvis 里删掉内嵌 ponder 代码，只留"应用思考器"；② 调整"员工是否处于增强思考节点"的判断（代码判，非提示词）；③ 员工上岗前由 CEO 用 ponder 为岗位分配 DSH 插件能力（优先已装，缺则市场高星）；公共能力（联网查证等）全员共享。

**① 删内嵌 ponder（不再随包自带）**
- `git rm skills/ponder`（732K，10 阶段 + 脚本）。jarvis 包内 `skills/` 只剩 `jarvis.md`。
- 运行副本（pnpm `.pnpm/.../luke-jarvis/skills/ponder`）同步删除；`~/.dsh/skills/ponder` 保持为外部安装（不受影响）。
- `apply()` 不再从包内 bootstrap ponder：外部缺失只 warn（不再静默拷包内旧版）。
- `setup`/`doctor`：ponder 从"随包落位"改为"检查外部依赖"；doctor 缺外部 ponder 给 WARN + 安装指引（不再 fail 让你跑 setup）。

**② 思考器 = 外部 provider（预留插件化入口）**
- `resolvePonderDir`：只认 ① `PONDER_SKILL_DIR` ② `~/.dsh/skills/ponder`（**不再 pkgRoot 兜底**）。
- `PONDER_PROVIDER` 环境变量预留：将来 ponder 做成插件时切 provider，主体代码不动。
- 诚实边界：DSH 无 ponder 插件（市场 14283 个里 name 含 ponder=0），当前只能是 skill；用户后期会适配为插件。

**③ 增强思考节点判定统一到代码**
- 新增 `runtime.thinkNodeKind(ticket, stage)`：代码判定 `'enhanced'|'light'`——显式 route/stakes 优先（complex/high→enhanced）；
  评审/复核/评估/对撞/终稿/审计/设计/收口类→enhanced；easy-direct→light；缺省从严（enhanced）。
- `ponderTierOf` 改为**委托** `thinkNodeKind`（唯一判定源），report 交活闸 / executor brief / close 闸全部走同一判定，不再各处各写。

**④ 岗位能力分配（jarvis_provision，新工具）**
- CEO 用 ponder 分析岗位需要的能力 → 调 `jarvis_provision(role, needed)`：
  · 列出公共能力（web_search/fs/bash/ask_user/ponder，全员共享，不占岗位专属）；
  · 探测 profile 已装插件（优先复用）；
  · 缺则给出市场候选（**只认 name 命中的高置信插件**，按 star 排——desc 泛化匹配会把无关高星凑进来，不诚实，已剔除）；
  · 产出"该装什么 / 加到哪个预设"的可执行清单。
- 架构约束（如实标注）：员工能力 = 预设 plugins 列表（DSH 子会话 agentPreset 创建时定死），工具产出**清单**，不直接热改运行时；真正挂载需写入岗位预设或统一 jarvis-org。
- 实证：市场里 name 含 test/vitest/jest 的插件 = **0 个** → 测试岗候选如实返回"无匹配，去市场搜/自建"，不硬凑。

验证：包内无 skills/ponder；resolvePonderDir 只解析外部；thinkNodeKind 判定 easy/standard/complex 正确；provision 已装优先+公共能力+诚实候选；全量 687/687；doctor 显示 ponder 为外部依赖。

**过程失误（如实记）**：provision 首次插入 org.js 时因 Windows CRLF（\r）污染导致语法错、且运行副本是 pnpm 实体拷贝（links=1 不同 inode）没随仓库更新 → 一度测试大面积红；已用 `git checkout` 回滚 + 去 CR 重插 + `relink-profiles.sh` 重链修复。
## [0.15.29] - 2026-12-02

### ponder 从「提示词保证」改为「代码闸保证」（用户定调：不要提示词编排，要代码依据）

审计真实链路后确认：此前"保证成员思考时用 ponder" = 提示词（brief 注入）+ 仅一个 close 闸。三处代码缺陷：

**缺陷① 档位从未写入任务单**
- `jarvis_dispatch_task` 调 `jarvis_ticket(open)` 时 **ticketArgs 不含 route/stakes** → 任务单 `meta.route` 永远为空
  → `ponderTierOf` 永远返回缺省 standard → easy 豁免 / complex 满血**全部失效**。
- 修：dispatch 透传 route/stakes 进 ticket meta；dispatch 参数补 route 说明。

**缺陷② 交活(ready)无代码闸**
- `report(state=ready)` 直接把单标 completed，**完全不查 ponder**；ponder 只在 close 逐单核（可能几天后甚至永不触发）。
  成员可以在 execute 期裸干、报 ready、一直拖到收口才被拦。
- 修：report **ready 时、进 engine.report 之前**（用 engine.view 先取单，只读不改状态）做代码闸：
  · 档位要求 ponder（非 easy-direct）且 `.jarvis/docs/ponder-verify/` 无该 ticketId 的 PASS 记录 → **ok:false 拦下，单仍在办可重报**；
  · 豁免：meta.route=easy-direct，或 summary 带 `skipReason: <原因>`（ponder 技能确实不可用，留痕等 captain 裁定）。
  · 关键：闸必须在 engine.report **之前**——否则单已标 completed，拦了也无法重报（首版放错位置，已验证并修正）。
- 新增 `ponderPassedForTicket(fsSvc, projectDir, path, ticketId)`（audit.js）：单 ticket 的 PASS 记录查询，taskId 归一比较；
  fsSvc 缺失时回退 node:fs 直读（保证无 ctx/测试环境也能查）。

**缺陷③（未新增闸，说明原因）**
- execute 阶段不额外加 ponder 强制：成员可能还在干，过早拦=误伤；"ready 闸 + close 闸"双闸已覆盖"交活必须真思考"。

验证：
- 三场景实测：standard 无 PASS → 拦（单未结束）；补 PASS → 放行（completed）；easy-direct → 豁免放行；
- 全量 687/687（core.test.js 的 open/report 测试已适配新语义：断言「无 PASS 被拦 / 补 PASS 放行 / skipReason 放行」）；
- deliver 模块加载正常、doctor FAIL=0。

**现在 ponder 的保证链（代码为准）**
1. 档位判定：`ponderTierOf(ticket)` 读 **ticket.meta.route/stakes**（代码，dispatch 写入）；
2. 交活强制：`report(ready)` → `ponderPassedForTicket` 无 PASS=拦（代码）；
3. 收口强制：`checkPonderVerify` 逐单核 PASS（代码，既有）；
4. 谎报识别：SOLO 却报达标并行数=FAIL（代码，v0.15.25）。
提示词（brief）只剩「告知怎么跑」，不再是唯一保证。

## [0.15.28] - 2026-12-02

### ponder 解耦：jarvis 只定义契约，强制依赖外部 ponder 实现

用户定调：jarvis 内部不再内嵌 ponder，改为强制依赖外部安装的 ponder。

**核实到的事实**
- DSH **没有独立的 ponder 插件**；「外部」只有第三方旧版 `/opt/work/ponder-skill/skills/ponder`
  （无 stages/、脚本是 .js、状态文件 step-guard.json）与 jarvis 自带 `skills/ponder`（有 stages/、.cjs、step-guard.cjson）。
- jarvis 的核验判据（jarvis_ponder_check 的 stage-*.json + step-guard.cjson + EXPECT_KEYS）**强绑 stage 契约**，
  只能由「满足契约的 pond」产出；第三方旧版契约不兼容。
- 结论：可以解耦成「jarvis 定义契约 + 强制依赖外部实现」，但不能直接用契约不兼容的第三方旧版（否则核验全废）。

**改动**
- `runtime.js` 新增：
  · `resolvePonderDir(pkgRoot)`：按优先级解析 ponder 目录——① `PONDER_SKILL_DIR` env（显式）② `~/.dsh/skills/ponder`（外部/软链，主路径）③ 包内兜底。
  · `ponderContractOk(dir)`：契约自检——stages/*.json ≥9 + scripts/step-guard.cjs 存在，不满足返回 reason。
- `plugin.js` apply()：**不再无条件同步覆盖** ponder。已存在 → 只校验契约、不覆盖（尊重外部安装/升级）；
  不存在 → 从包内 bootstrap 一次（首次兜底）；契约不匹配 → 记警告（不阻断加载）。
- `review.js` think：ponderDir 改用 resolvePonderDir 解析（不再硬编码 home）。
- `bin/luke-jarvis.mjs` setup：ponder 已存在时打印契约状态（满足/不匹配 + 是否覆盖），不静默 skip。

验证：
- resolvePonderDir 在本部署解析为 `{ dir: ~/.dsh/skills/ponder, source: 'external' }`，契约 ok（stages=9 + step-guard）；
- 重启后 ~/.dsh/skills/ponder **仍是软链未被覆盖**（`readlink` = /opt/work/first/luke-jarvis/...）；
  服务 active、state 200、无 ponder 错误；
- 全量 687/687（新增 2 条：契约校验 env 优先 / apply 不在已存在分支覆盖）；doctor 显示 ponder 契约 ok。

**边界（如实标注）**
- 「强制依赖外部」的代价：外部 ponder 升级若改了 stage 契约，jarvis_ponder_check 会不匹配 → 需同步契约；
  契约自检会在 doctor / ponderContractOk 暴露，不会静默假过。
- 包内 `skills/ponder` 保留为 bootstrap 兜底与开发用；正常运行时优先外部。

## [0.15.27] - 2026-12-02

### 根因：注入成员的 brief 仍在教「必须 SOLO」——前几轮漏改的唯一一处

用户反复问「员工到底会不会用 ponder」「是不是子任务不能再有子任务」。

**配置层面可以**：全局 `subagent.maxDepth=2`（v0.15.21）、jarvis-org 预设挂 delegation（tool-subagent spawn）。
**真正的堵点在 brief 文案**：`src/host/protocol/deliberation.js` 的 `tierGuidance`（经 dsh-executor.js:121 注入每次派活的成员须知）第 165-167 行仍写：

    执行方式（成员是 depth-1 子 agent，起不了孙 agent，必须走 SOLO 自模拟）：
      2) export PONDER_SOLO=1   （成员会话必加；否则 8 维/5 方案起不来）

成员每次都收到这份硬指令 → 直接 SOLO → 物理上永远只有一层。我 v0.15.21 改了 review.js 文案、executor memberResumeHint、step-guard、预设注释，
**唯独漏了真正发给成员的 tierGuidance** —— 这是"改了一圈仍没生效"的根因。

修复：tierGuidance 改为——
- 「发散阶段优先用原生 subagent 真并行（maxDepth=2，你能起 8 维/5 方案子 agent）」；
- 「不设 PONDER_SOLO；bagua≥8/plans≥5/score≥3/simulate≥3/debate≥3 各起独立子 agent」；
- 「只有确实起不了（depth 超限/provider 不可用）才 SOLO，且必须在回报写明原因；SOLO 却报达标并行数=矛盾=核验 FAIL」；
- after 第二参数必须传真实子 agent 数（真并行报实际、SOLO 报 0 不许虚报）。

验证：新 brief 词条已生成（standard/complex 两档均显示"优先真并行"）；685/685 测试。

**注意（操作层）**：brief 只在**派活时**注入，已存在的成员会话仍持有旧 brief —— 需对该单 `jarvis_ticket(action=retry)` 重派，
成员才会收到新指令。已在办的 probe-flow ticket-mx49uncv1（标题就是「不设 SOLO 时能否起二层」）即需重派验证。

## [0.15.26] - 2026-12-01

### 澄清 ponder 归属 + 修正预设里残留的「必须 SOLO」注释

用户问「角色思考能不能直接用 DSH 装的 ponder 插件，而不是内嵌在 jarvis 里的」。核实结论：

- **DSH 不发布独立 ponder 插件**（profile node_modules / 全局 @deepseek-ai 下均无 ponder 包）；ponder 是**技能（skill）**不是插件。
- `~/.dsh/skills/ponder` 是**符号链接** → `/opt/work/first/luke-jarvis/skills/ponder`，SKILL.md md5 与 jarvis 仓完全一致
  → 「DSH 里那份」就是 jarvis 那份，同一文件，不存在二选一。
- 成员预设（jarvis-org）已挂 skill-filesystem + tool-skill，成员子 agent 可用 skill 工具加载 ponder；须知也是「第一优先 skill 加载」。
- 实现层：skill 只给说明+路径，真正跑十阶段仍是 node 调 step-guard.cjs，起子 agent 的是模型（skill 本身不起 agent）。

修正：
- `preset/agent.cordis.yml` 及生成物 `presets/jarvis-org.patch.yml` 里残留的「成员跑 ponder 必须 export PONDER_SOLO=1」
  注释改为「优先真并行（maxDepth=2），起不了才 SOLO 并如实标注」——与 v0.15.21/0.15.25 的代码口径对齐（单一事实源一致）。
  纯注释改动，不影响运行；已重新 build 生成物并 --check 一致。

验证：生成物注释已更新；全量测试 685/685；镜像一致。

## [0.15.25] - 2026-11-30

### SOLO 谎报：solo:true 却报达标并行 agent 数 → 账本假过（UI 永远只有一层）

用户核对探针工作区 + 主项目 8 份记录发现：UI 里 ponder 只有一层，物理上没起过子 agent，但账本仍 PASS。

**实证**
- 探针 verify-result：`solo: true`，但 `agents: {bagua:8, plans:5, score:3, simulate:3, debate:3}`（全达标）→ PASS。
  物理 0 子会话（派活的 childId 在 sessions 无落盘）。= 模型在 SOLO 模式报了达标数字，闸放行，账本"达标"但没真起。
- 根因在闸：`agentOk = soloMode ? true : agentShortfalls.length===0` —— **SOLO 无条件放行**，
  所以"先报达标数字再靠 SOLO 放行"能骗过账本。

**认知纠正（避免继续改错地方）**
- 用户认为"ponder 脚本真调 subagent API"——**错**。`step-guard.cjs` 是纯记录/校验脚本，
  唯一子进程是装搜索插件（`dsh plugin add dsh-free-search`），**从不 spawn agent**。
  `after(step, agentCount)` 的 agentCount 是**模型传进来的数字**，脚本只校验"够不够"。**真正起子 agent 的是模型**（成员会话里的 subagent 工具）。
- 所以"让脚本真起 agent"做不到；能做的两件：① 去掉成员须知里 SOLO 惯性、让模型真起（v0.15.21 文案已改）；
  ② 闸判据识别"SOLO 却报达标数"的矛盾并判 FAIL（本条）。

**修复**
- `jarvis_ponder_check`：新增 `soloClaimsParallel` —— soloMode 下若有任一阶段 agents 达下限 → issues.push 矛盾 + FAIL。
  真 SOLO（agents 全 0 且如实，按顺序+产出核验）仍合法 PASS（不误伤真降级）。
- `step-guard.cjs`：after 在 SOLO 下收到 >0 的 agentCount → 记 `state.solo_conflicts`（留痕）；
  verify 输出 `solo_conflicts` 且非空 → issues + 判 FAIL。源头就拦住"两头占"。

验证：
- 探针真实数据（solo+达标）→ 改后判 **FAIL**，issue 点名"SOLO 模式却报"；
- 真 SOLO（solo+agents 全0+产出齐全）→ **PASS**（不误伤）；
- 全量 685/685（新增 2 条：SOLO 谎报 FAIL / 真 SOLO 放行）；step-guard 语法通过。

**边界（如实标注）**
- 探针那次同时报了 converge/score/simulate/debate 产出空壳（中文键/空壳），是多因素 FAIL，不只 SOLO 矛盾。
- 历史已 PASS 的 t1-t7 记录（solo+数字）不会自动翻案（记录是静态的）；但今后任何新核验都会按新判据拦截。

## [0.15.24] - 2026-11-30

### 对照实验结论：execute 闸在 ticket 体系下 fail-open —— 补双账本

用户做隔离对照实验（干净工作区 /opt/work/probe-flow，只用 ticket 单体系跑最小闭环），
目的是把「双体系的病」和「闸自身的病」分开。结论：**两者都有**，本条根治后者。

**实测证据**
- probe（ticket 体系，无 .agent-teams）里 clarify/decompose/design/build 四闸能正常盖章、能派活（子会话真起来），
  但 **execute 闸的 3 个检查全部静默放行**——因为它们只读 `.agent-teams/*/team.json`，而 ticket 体系没有它 → fail-open。
- `auditCaptainOwnedTasks`（captain 自领）/ `auditStaleTasks`（卡死任务）/ `checkMemberDeliverables`（成员真交付）
  在 ticket 体系下「过了」是假过（根本没查）。这与 v0.15.22 修 ponder/perf 前是同一种病。

**修复**
- 新增模块级 helper `_readTickets(fsSvc, projectDir, path)`：读 `.jarvis/tickets` 所有单。
- 三函数补 ticket 分支（保留 .agent-teams 旧账本，双账本并行）：
  · `auditCaptainOwnedTasks`：未 ended 的单，最后一个 assignment 角色∈{captain,CEO,贾维斯} 且标题非协调类 → 顶层自领。
  · `auditStaleTasks`：未 ended、仍有 running/pending assignment、且 updatedAt 超 30 分钟（TICKET_STALE_MS，与 jarvis-facts 对齐）→ 疑似卡死。
  · `checkMemberDeliverables`：ended∈{completed,merged} 的成员单参与 STATUS.md / outputs 非空检查。
- 实测（dba 真实数据）：auditStaleTasks 检出 3 张真卡死单（t5 claimed + ticket-mx2stirs7/mx2t6ajd9 超 30min 无更新）——
  这些此前全部静默放行；checkMemberDeliverables 检出旧队 t1-t4 无 STATUS.md/无产出（旧 agent-teams 体系未按新规范留痕，属真实缺口）。

**修复过程中的一次严重失误（如实记）**
- 首次插入 helper 时用 `rfind('/**')` 定位，误撞进 `hasGlob` 的 doc-comment，把 `_readTickets` 插进了 `hasGlob` 函数体内部，
  破坏了 hasGlob（clarity 闸依赖它）→ `_readTickets is not defined`。已从备份回滚，改为「按行号插到 import 块之后（模块顶层）」重做，
  并验证 `hasGlob` 的 `listOnce` 完整、`_readTickets` 在顶层。

验证：
- 单测（ticket 体系 mock）：captain 自领命中 / 成员单与协调类不命中 / running 超 30min 判卡死 / 刚派活不误判；
- 真实 dba：stale 检出 3 张卡死单、deliv 检出旧队无留痕；probe：新鲜单不误报；
- 全量测试 683/683（新增 4 条 ticket 体系用例）；doctor FAIL=0。

**边界（如实标注）**
- 会议 cycle/close、黑板归拢仍是项目内该补的动作（闸已正确判定，非插件缺陷）。
- 旧 .agent-teams 任务（t1-t4）被要求 STATUS.md 是真实缺口（旧体系未按新规范留痕），不属误伤；如需豁免可在 meta 标注 legacy。

## [0.15.23] - 2026-11-30

### unknown tool「agent_teams_status」死循环 + jarvis_perf 静默不落盘 + captain 闸误拦只读诊断

用户真实会话日志暴露三处问题，逐条定位到代码级根因：

**① `unknown tool "agent_teams_status"` 反复出现**
- 本部署 v0.15.7 起已移除 @nanmicoder/dsh-agent-teams 插件，`agent_teams_*` 工具**根本没注册**→ 调用必报英文 unknown tool。
- `jarvisPrecheck` 的拦截条件是 `agent_teams_* && !hasAnyTeam(cwd)`——**只有「没团队」才拦**（旧假设"插件在只是没团队"）。
  dba 工作区**有团队**（.agent-teams/数审复核组/team.json）→ hasAnyTeam=true → 不拦 → 模型吃英文 unknown tool → 反复重试。
- 关键机制核实：`toolsSvc.guard`（checkGuards）在 pipeline **先于** ToolNotFoundError 执行（pipeline.js:402 vs 469），
  所以 guard 能拦到「未注册工具」的调用——前提是拦截条件对。修条件即可根治。
- 修：`/^agent_teams_/.test(name)` **无条件拦**（去掉 hasAnyTeam 前提），文案改为「已移除/不存在 + 走 jarvis_* 全链路」。

**② jarvis_perf 评了却不落盘（perf-*.json 找不到）**
- 落盘/读历史用 `fsSvc.resolve('.jarvis/perf-<role>.json')` 传**相对串**，无基准；fs.resolve 解析不稳 → `catch { persisted=false }` 静默吞。
- dba 实证：用户报了"4 人全评"，但 `.jarvis/perf-*.json` 一个都没有 → 收口闸 checkMemberPerf 判缺评估。
- 修：加 `projectDir` 参数（缺省 resolveWorkspace(exec)）；perfFile 改**绝对路径** `path.join(projectDir, '.jarvis', 'perf-<safe>.json')`，
  读写都用它；jarvis_perf 加进 PROJECTDIR_TOOLS 白名单（防口径分裂，元测试 D1 同步）。
- 实测：mock fs + projectDir → persisted=true、文件真写盘、二次调用 history 累计到 2 条。

**③ captain 闸误拦只读诊断命令**
- 用户 `P=/root/x; grep -rn agent_teams "$P" | head` 被 captainExecutionGuard 判「写操作」拦下（只读诊断被挡 = 死锁）。
- 根因：isReadOnlyShell 按 `;|&&|||` 切段后，**纯环境变量赋值段** `P=/root/x` 无后续命令，
  被正则 `([^\s]+)` 抓成 cmd=`P=/root/x` → 不在只读白名单 → return false。
- 修：加 `if (/^(?:NAME=value\s*)+$/.test(seg)) continue`——纯赋值段跳过（不执行任何程序）。
- 验证 7 例：纯赋值+只读放行；纯赋值+rm/cp/重定向/跑脚本仍严格拦（无放宽）。

验证：
- precheck 对 dba（有团队）调 agent_teams_status → 拦截（中文指引替代英文 unknown tool）；
- captain 闸对用户那条命令 → 只读放行；
- jarvis_perf → 绝对路径落盘 + 跨调用累计；
- 全量测试 679/679（新增：agent_teams 有团队也拦、perf 落盘绝对路径、纯赋值段只读/写判定各 1）；
- 升级后 `node --check` 全过；doctor/服务端到端待重启后确认。

## [0.15.22] - 2026-11-30

### 收口闸 fail-open：无 .agent-teams 时 ponder/绩效两闸静默跳过（不报也不查）

用户复盘「补了闸也不认、绩效闸不生效、8/8 ponder 缺失」。逐条核实后定位到**闸本身的账本口径缺陷**：

**根因**
- 本部署派单走 `.jarvis/tickets`（jarvis_*），agent-teams 已在 v0.15.7 移除，但项目里 `.agent-teams` 可能不存在或有残留。
- `checkPonderVerify`：`teamsRaw = listNames('.agent-teams')` → 不存在返回 null → `if (teamsRaw === null) return` ，
  **整个函数含 v0.15.9 的 tickets 补丁都不执行**（fail-open：没数据=放行，比误报更危险）。
- `checkMemberPerf`：只读 `.agent-teams/team.json`（无任何 tickets 分支）→ 同样早返回 → 绩效闸在有 jarvis 单时**根本不生效**。
- 这就是「补了记录闸也不认」的真机制：不是记录不对，是闸没读到 tickets 账本。

**修复**
- 抽 `collectCompletedMemberTasks(fsSvc, projectDir, path, owned)`：同时读 `.agent-teams/*/team.json` 的 completed 任务
  与 `.jarvis/tickets` 中 ended∈{completed,merged} 的单，统一返回 [{id, role, route, report}]，两闸共用同一口径。
- `checkPonderVerify`：去掉 `teamsRaw===null` 早返回；用 helper 收集后照旧核 PASS 记录 + 回报证据；easy 档豁免保留。
- `checkMemberPerf`：改用 helper 收集已交付角色 → 查 `.jarvis/perf-<role>.json`。
- 兼容：tickets 先扫建 id→route 映射，team.json 分支 route 用 task.meta.route 缺则映射兜底（easy-direct 豁免不丢）。

验证（用真实 /opt/work/dba 数据，非 mock）：
- 收集到 8 个已交付成员任务（team.json 的 t1/t2/t3/t4/t7 + tickets 的 3 张工单），**这次是真读取不是早返回空**；
- `checkPonderVerify` missing=0（8 单均有 PASS 记录，taskId 全对上）——用户「闸判 8/8 缺失」是旧版早返回行为；
- `checkMemberPerf` missing=1：正确点名 4 个已交付角色（总经理/猎头/技术判定官/证据核验官）**无 perf-*.json**
  ——这是真缺失（评了但没落盘），闸现在如实报出，需 captain 用 jarvis_perf 真评真落盘；
- 全量测试 678/678（新增 2 条：只有 tickets 账本时两闸都真查；easy-direct 豁免仍生效）。

**边界（如实标注）**
- 黑板未归拢（board.json open 项）、会议 cycle/close 未开：这两类是**项目内该补的动作**，闸已正确判定（非插件缺陷）；
  本版只保证闸判定正确，不替 captain 伪造 resolve 或开会纪要。
- 绩效记录不能由插件代填（那等于伪造绩效）；需 captain 真调用 jarvis_perf，六维评估落 `.jarvis/perf-<role>.json` 后闸才放行。

## [0.15.21] - 2026-11-30

### ponder 判定器假阴性 + 成员真并行启用 + ponder 技能不同步

第三方复盘指出「成员没跑 ponder / 收口被卡 / 全员被压成单人档」，逐条核实后实情与原判不同：

**① debate/synthesis 判定器假阴性（真缺陷）**
- `jarvis_ponder_check` 的 `EXPECT_KEYS` 里 debate/synthesis **只认英文键**（ranked/debate_summary/recommendation/conclusion），
  而其余 8 阶段早已含中文键容错。T9/T10 产出内容充实、质量高，但 debate/synthesis 用了中文键（立论/排名/结论/风险）
  → 被判「空壳」FAIL。这是判定器假阴性，不是成员没干活（对比：已 PASS 的 run 都用英文键）。
- 修：EXPECT_KEYS 给 debate/synthesis 加中文键别名（中英皆可），配合既有 size>200 + 关键字段存在判实质；
  空壳中文键仍判 FAIL（回归测试双向覆盖：中文键实质→PASS、中文键空壳→FAIL）。

**② ponder 技能目录从不随插件更新（真缺陷）**
- v0.15.18 的 apply 自动同步只同步 `jarvis` 单文件，`~/.dsh/skills/ponder` 整目录（SKILL.md+stages/+engine/+scripts/）从不更新
  → ponder 契约/键名要求改了也不生效 → 成员按旧契约产出 → 误判。
- 修：apply 改为「逐文件内容比对 + 目录递归同步」，jarvis 单文件 + ponder 整目录都覆盖；重启即校验并留 .bak。

**③ 成员真并行（用户定调「提升到 depth≥2，启用真并行」）**
- DSH 子代理深度上限全局默认=1（`dsh-subagent` schema default(1)），成员本身是 depth-1 → 物理上起不了孙 agent → ponder 只能 SOLO。
- 修：bundle patch（单一事实源）给全局 `subagent` 服务配 config.maxDepth: 2 → captain(depth0)→成员(depth1)→孙(depth2) 2≤2 通过；
  成员预设 tool-subagent（spawn，具备 depthLimit 能力）未单独配 maxDepth → 继承全局 2。
- 引导同步改：executor memberResumeHint + review.js 三处从「必须 SOLO」改为「优先真并行（bagua≥8/plans≥5/debate≥3），
  确实起不了子 agent 才 SOLO」，消除「以为自己不能」的误导。
- 代价（如实标注）：每成员可再开多个子会话，token 成本与失控面上升；仅对高价值 ponder 发散值得。
- 去冗：仓库 patch 与生产 profile 原本各自加过 subagent 覆盖 → dump 三重定义；收敛为 bundle 单一定义，删 profile 手工重复。

验证：
- `--dump-config`：subagent 带 maxDepth: 2（上游 dsh-base 的无 config 定义被覆盖）；服务重启无 duplicate/error、NRestarts=0、3080 监听；
- 深度边界单元证明：maxDepth=2 时成员(depth1)起孙(depth2) 放行（maxDepth=1 时拒绝）；
- T9/T10 用真实 jarvis_ponder_check 判定（改后）→ PASS、evidenceMissing=0、记录已落 .jarvis/docs/ponder-verify/（taskId=ticket-mx2sddiw3/mx2sthyn5）；
- checkPonderVerify（收口闸）对 dba 工作区 missing=0（T9/T10 不再被判「ponder 核验缺失」）；
- ponder 技能重启后 md5 与仓库一致、含新契约、旧副本备份；
- 全量测试 676/676（新增 2 条中文键回归）；doctor FAIL=0；wings/state 200。

## [0.15.20] - 2026-11-30

### preset-jarvis-captain 重复注册 —— DSH 抛 "Duplicate agent preset"（真正根因）

v0.15.19 只替换了 profile 内联那份 preset 的 persona 正文，但仍**没消除重复注册本身**——
那是治标。`dsh --profile web --dump-config` 的合成配置里 `preset-jarvis-captain` 出现 **两次**：

- 一次来自 bundle patch（包内 `cordis.patch.yml` 的 `presets:auto` 区，内容 = `preset/jarvis-captain.cordis.yml`，
  已修正，且 jarvis-core / agent-teams 按 `ROOT_MOUNTED` 规则从 preset 剔除、交给根 patch 统一挂载去重）；
- 一次来自 profile 内联（`~/.dsh/profiles/web/cordis.patch.yml` 第 490-597 行的 `- insert:` 块，
  安装时手工复制的旧版，persona 仍写 "Use agent_teams_*"）。

DSH 的预设注册器（`dsh-agent-preset-registry/lib/index.js:489`）对重复 id **直接抛错**：

```js
if (this.definitions.has(definition.id)) throw new Error(`Duplicate agent preset: ${definition.id}`);
```

两份都没有 `disabled`（都激活）→ 第二个注册必然失败。这才是 "unknown tool" 死循环背后更根本的一层。

#### 修复

1. **删除 profile 内联的整块冗余**（490-597 行，108 行）——bundle patch 是这种 preset 的单一事实源，
   DSH 启动时自动注册；写前备份 `.bak-dedup-*`。删后 `--dump-config` 确认 captain 只剩 1 次
   （jarvis-org 本就 1 次，未受影响），jarvis-core 根挂载仍在，persona 仍是修正版。
2. **升级 `scripts/sync-profile-preset.mjs`**：新增「重复注册去重」——bundle 已声明的 preset，
   删掉 profile 里内联的同名整块（只删 bundle 也声明的，bundle 没有的绝不动）；
   原 persona 替换逻辑保留为 B 路径（bundle 未声明但内联残留旧文本时兜底）。
3. **doctor** 统一用 `--check` 检出两类问题（重复注册 + 旧指引），FAIL 文案合并。

验证：
- `--dump-config`：captain 2 → **1**，org 1，jarvis-core 根挂载 2（根层），persona 修正版；
- 服务重启干净（无 duplicate/error、NRestarts=0、3080 监听），
  /jarvis-wings 200、/api/jarvis/state 200、/api/jarvis/tools 200、运行时 agent_teams 工具 0、jarvis 工具 37；
- `scripts/sync-profile-preset.mjs --check`（当前 profile）→ ok / exit 0；
- 用内联旧版备份回归：`--check` exit 1（检出重复）→ 删除整块 → 剩 531 行与生产字节级一致 → 幂等复跑 ok；
- 全量测试 674/674（3 条 preset-sync 回归测试覆盖「重复检出/整块删除且不伤无关行/幂等」）；
- doctor FAIL=0。

## [0.15.19] - 2026-11-30

### profile 内联旧 preset persona 致 unknown tool 死循环 —— 根治层

用户反复报 `unknown tool "agent_teams_create_task"` / `agent_teams_edit_plan`。
v0.15.18 已修 skill 同步与 UI 残留，但**还有一层更直接的根因**：

- `~/.dsh/profiles/web/cordis.patch.yml` 里 `preset-jarvis-captain` 的 persona prefix
  还是旧文本，原文明确指使模型：`"Use agent_teams_* to create the team and dispatch tasks;
  … use agent_teams_reassign_task to wake it"`；
- 而 agent-teams 插件在 v0.15.7 已三处 `disabled: true` → 工具不存在；
- profile patch 优先级高于 bundle patch → 这段系统提示词压过已修正的 bundle 版，
  模型照做 → unknown tool → 试变体 → 再报错 → 死循环。

#### 修复

1. **精确替换当前 profile 的这次内联 persona**（只换 `prefix: >-`…`complete: true` 这 11 行，
   其余环境配置/模型/挂载一字不动，写前备份 `.bak-persona-*`）；yaml 解析校验通过。
2. **新增 `scripts/sync-profile-preset.mjs`**（幂等、内容定位不硬编码行号）：
   - 扫描 profile patch 中 `preset-jarvis-captain` / `jarvis-org` 的 persona 块；
   - 含旧指引 `Use agent_teams_*` / `agent_teams_reassign_task to wake` 时，
     用 bundle patch 同名 preset 的修正块替换；`--check` 只报告（退出码 1 = 待修）。
3. **接入 CLI**：`setup` 第 3.5 步自动调用同步（失败只 warn 不阻断）；
   `doctor` 调用 `--check`，待修时 FAIL 并打印修复命令。

5. **新增 `scripts/relink-profiles.sh`（硬链接部署陷阱根治）**：
   本次同一陷阱咬了三次——`webui/jarvis-v2-wings.html` 断链（links=1）、新脚本
   `sync-profile-preset.mjs` 与测试 `profile-preset-sync.test.js` 在 profile 里完全缺失
   （`git ls-files` 新增文件不会自动出现在 profile，原子保存会断链）。
   脚本只镜像 git 跟踪文件、跳过 `node_modules`/`web.bak-*`/`*.rollback-*`、幂等、以 inode 复核；
   接入 `setup` 第 3.6 步（设 `LUKE_JARVIS_REPO` 时实跑）。
   `deploy/README.md` 补「硬链接部署机制」一节，写明两条不能想当然的前提。
6. **doctor 两处误报/噪音**：`@deepseek-ai/schemastery` 由全局 dsh 包提供时可正常解析，
   但旧检查只查 `profiles/web/node_modules` 硬编码路径 → 误报「配置卡片不显示」
   （且 `createRequire` 未导入，异常被 catch 吞成永久 FAIL）；
   改为 `createRequire(profile 的 package.json).resolve()` 判定（与 DSH 实际加载一致），
   并跳过 `web.bak-*` / `web.rollback-*` 备份 profile。

验证：
- `node scripts/sync-profile-preset.mjs --check`（当前 profile）→ ok / exit 0；
- 用旧版备份还原到临时 profile → `--check` exit 1 → 实际修复后旧指引消失、
  该段与正式 profile 语义一致（仅 YAML 折叠换行宽度不同，`>-` 折叠后等价）；
- `setup --dry-run` 的 3.5 段输出 ok；`doctor` 显示"内联 preset 与 bundle 一致"；
- 旧版临时 HOME 下 `doctor` 正确 FAIL 并给出 `npx luke-jarvis setup --profile web`；
- `doctor` 全部通过（FAIL 计数 0，含 schemastery 真实可解析判定）；
- 全量测试 674/674（新增 3 条 preset-sync 回归测试）；
- 重启 dsh-web：active、NRestarts=0、3080 监听、无启动错误、/jarvis-wings 200、
  /api/jarvis/state 200/0.53s；进程启动时间晚于修复时间（确认加载的是新文件）。

## [0.15.18] - 2026-11-30

### 升级后 skill 不同步导致工具死循环 + UI 冲突残留清理

**1) skill 自动同步（`plugin.js` 的 `apply()`）**
- 实测 `~/.dsh/skills/jarvis/SKILL.md` 停在 10-23 的旧版：211KB、31 处 `agent_teams_` 引导，
  而 `agent_teams` 工具已在 0.15.7 移除 → 模型被教着调不存在的工具 → `unknown tool` 反复报错。
- 根因两层：`setup` 遇到已存在文件直接 skip；升级（git pull）后没人跑 setup。
- 修法：`apply()` 开头比对插件内 `skills/jarvis.md` 与目标文件内容，不一致即覆盖（备份 `.bak-skill-sync`），失败只记警告不阻断加载。

**2) `webui/jarvis-v2-wings.html` 含第二份完整 HTML 文档（git stash 冲突残留）**
- 文件里有两个 `<!doctype html>`，第二份是旧版（6 个 CSS 假人、全局服务巡检、72%、密钥轮换），
  末尾还有未清理的冲突标记 `>>>>>>> Stashed changes`。
- 同一 document 内 id 重复定义 → 实际渲染的是后出现的旧版，是"团队一览画面是假的"的最后一层根因。
- 修法：截断到第一份正确页面（3972 → 2822 行）。

**3) 第 26 行 3353 字符 CSS 自绘假人残留**
- `.worker-model`/`.worker-head`/`.worker-body`/`.person .speech-bubble` 及 5 个 keyframes 在团队一览改
  PixOffice iframe 后已无任何引用（实际 class 引用数 0），仅剩样式定义。
- 保留行尾仍在用的 `.office-empty`，其余整段删除。

**4) `webui` 文件硬链接断裂**
- 仓库与 profile 副本各自 links=1（不同 inode），改仓库不会同步到运行时——部署陷阱。
- `ln -f` 重建，校验 inode 一致、links=2。

## [0.15.17] - 2026-11-30

### `/api/jarvis/state` 超时——dshSubagents 扫 1207 个会话要 28 秒

- scan 工作区 1207 个会话转录（合计 1228MB，单个最大 171MB），逐个解压 → `buildSnapshot` 28.6 秒 → 接口超时。
- 三重预算：只扫最近 24 个（UI 本就只展示 20 条）、跳过 >16MB、总耗时 2.5 秒，被跳过数记 `out.skipped`。
- 实测 28.6 秒 → 0.99 秒。

## [0.15.16] - 2026-11-30

### 修正三处 ponder 认知与强制执行

- 成员环境没有 skill 工具时的引导文案改为「优先用 skill 加载 ponder，确实没有才退 bash」；
- 输出契约补第 9 项：必须给出 verify 的实际输出；
- `jarvis_ponder_check` 增加 `verifyPASS` 校验，核验报告证据（`checkPonderVerify` 新增 `reportEvidence`，已有 PASS 记录的单据豁免）。

## [0.15.15] - 2026-11-29

### 团队一览 3D 画面成员与蒸馏卡对不上

- 历史团队目录污染 + 无卡角色混入：按活跃度（7 天）过滤旧团队，`cards/` 作为唯一事实源，最终裁掉无卡角色；
- 显示名取卡片文件名。

## [0.15.14] - 2026-11-28

### 画面 6 人 vs 实际 4 人——同一员工两套记录未按角色归一去重

- 同一人被记录成两种角色写法（`总经理（数据安全产品线 CEO，影子：范渊）` vs `总经理`）；
- 增加 `roleKeyOf` + `jobKeyOf` 归一（别名表：CEO/总经理/总裁/老板/负责人 → ceo；猎头/招聘总监 → headhunter）。

## [0.15.13] - 2026-11-28

### 任务引用完整性——员工截断后任务仍指向被裁员工，上游拒帧

- 员工列表按上限截断后，任务 `assigneeId` 仍指向被裁员工 → 上游 `superRefine` 校验失败、整帧拒绝；
- 修法：过滤掉 assignee 不在存活员工集内的任务。

## [0.15.12] - 2026-11-28

### 「等待后端初始化办公室」——帧被上游 zod strict 整帧拒绝

- 三层原因：帧外层 `seq` 不在 schema 内；严格 schema 拒绝 `status/currentWork/congested/progressLine/persona/taskId/seatInfo`；任务引用已丢弃员工。
- 修法：员工/任务按白名单投影（`id/sceneActorId/name/role/online`），`seq`/`seatInfo` 改为非枚举属性附加。

## [0.15.11] - 2026-11-28

### 3D 画面空白再修一层——bundle 硬编码 `workspace: true`

- 上游 bundle 写死 `connect({ workspace: true })` → relay 收到 `?workspace=1`；
- relay 解析 `?workspace=` 后增加 Referer 兜底还原真实工作区。

## [0.15.10] - 2026-11-28

### 收口闸两处永久性误报

- 已作废单据被误判为未完成；
- `pre` 占位文案（"差异清单已销项..."）永不清除 → 改为显式丢弃该占位项。

## [0.15.9] - 2026-11-28

### 根治 ponder 核验误判与团队一览双账本矛盾

- ponder SOLO（深度 1 成员子代理）模式下不再要求子代理齐全；
- 团队一览：jarvis 事实（cards/tickets/STATUS/exec-map）合并进单一团队，按 `roleKey`/`taskKeyOf` 去重；
- 校验改读 `.jarvis/tickets` 中已结束单据，仅 `completed|merged` 计入。

## [0.15.8] - 2026-11-28

### 3D 场景接真实员工——`relayUrl` 空串导致退回 demo 花名册

- `relayUrl: ''` 为 falsy → 上游回退到内置 demo 花名册；改 `'/'`。

## [0.15.7] - 2026-11-28

### 从全局 patch 移除 agent-teams 插件（`93170a2`）+ 建队前置检查放行（`4566f45`）

- `profile/cordis.patch.yml` 的 3 处 agent-teams 挂载 `disabled: true`；
- 建队工具 `agent_teams_create` 不再被"无团队"前置检查误拦（否则永远建不了第一支队）；
- `inject` 补 `subagents`（执行器需要）。

> 注：`4566f45` 未单独 bump 版本号，与 `93170a2` 同属 0.15.7。

## [0.15.6] - 2026-11-27

### 用 systemd 管 dsh-web + 启动前端口预检

- `Restart=always` + `ExecStartPre=/usr/local/bin/dsh-web-preflight`（等待 20 秒端口释放，显式失败）；
- 此前服务自 11-19 起实际未托管，跑在孤儿 `setsid` 进程上，EADDRINUSE 反复重启失败。

## [0.15.5] - 2026-11-27

### 团队一览接真实事实源——`.jarvis/cards+tickets` 而非 `.agent-teams`

- 新增 `state/jarvis-facts.js`：从 cards / tickets / STATUS.md / exec-map 推导员工与任务；
- 空态原因显式给出，不再显示合成内容。

## [0.15.4] - 2026-11-27

### 工具返回值 lossless 归一 + 嵌套调用改 DSH batch 契约

- `jarvis_ticket` 报 "value is not lossless JSON"：`open()` 把 `mandate.by/gate`、`meta`、`origin` 以 `undefined` 写出；
- 修法：条件赋值 + 新增 `tools/contract.js` 的 `sanitizeToolValue`（`undefined` 剥离、`NaN`→null、`-0`→0、`Date`→ISO、循环→`'[Circular]'`）；
- 嵌套工具调用 `toolsSvc.execute` 签名错误导致 "Tool batch execution failed" → `invokeNestedTool` 改为 DSH `ToolBatchInput` 契约。

> 附带：`cdef201` 防止存储文件名双后缀（`需求规格-x.md.md` → `需求规格-x.md`），无独立版本号。

## [0.15.3] - 2026-11-12

### 上游 7 提交（自主找活 / 自建执行器 / GC / 权限钉扎 / 全程思考 / 动态页）+ 后续 10 提交

**1) 发布基线（`3d63139`）**
- `chore(release)`：再拉上游 7 提交（自主找活 / 自建执行器 / GC / 权限钉扎 / 全程思考 / 动态页）→ 0.15.3。

**2) UI：主屏改为面向老板的工作汇报（`acfc3a3`）**
- 主屏字幕/文案从"内部流程口径"改为面向老板的汇报口径。

**3) GC 与自动化（`63dcd52`、`6350d5d`）**
- 三层垃圾回收 + 服务内每日定时器（`63dcd52`）；
- 清理 66 个改动前备份——GC 实际执行的产物（`6350d5d`）。

**4) 会话保活与恢复（`65cd1f7`、`9eef0ed`、`4d22887`）**
- 长会话上下文压缩后的四层状态保活（`65cd1f7`）；
- 成员 `STATUS.md` 落地：插件自动写 + 汇报时校验（`9eef0ed`）；
- 修进度流水实际未落盘的两个缺陷（`4d22887`）。

**5) 知识库记忆流水线（`abd22a9`、`f034270`）**
- 记忆流水线——越用越聪明的知识库（`abd22a9`）；
- 知识库体检——先量真实数据，再决定要不要语义检索（`f034270`）。

**6) 执行器子会话治理（`35fdefd`、`09bce21`）**
- 按角色复用子会话，不再每单新开（`35fdefd`）；
- 孤儿子会话体检与清理（CEO 批准即可，不需客户介入）（`09bce21`）。

> 注：`3d63139` 之后 10 个提交落在同一版本号 0.15.3 上（`package.json` 未再 bump），故一并记入本条。

## [0.15.2] - 2026-11-09

### 安装失败修复：插件零重依赖化（`66d6f1d`）

- 本地 schema 断言替代 `@deepseek-ai/dsh-tools`，修真实安装后加载失败。

## [0.15.1] - 2026-11-09

### 增强 UI 真接工作区 + 自建执行器 + 自主找活 + GC/权限/思考协议 + 自进化对账（`d84adcc` 发布）

`d84adcc`：拉取上游 14 提交，并把 0.15.0 审计修复移植到新架构 → 0.15.1。以下为本版区间（0.14.1 之后）的真实提交。

**1) 增强 UI 接真实数据（`2e44216`、`3238ac1`）**
- 工作区自动绑定运行中会话 / 下拉切换（`state` / `greeting` / `events` 全带 `workspace`）；
- 大模型动态问候 `/api/jarvis/greeting`（时段 + 真实数据，失败回真实模板）；
- 阶段摘要短句播报 + MV 字幕逐句替换（去下划线/路径/工具名，队列去重不循环）；
- 团队成员细节（姓名/短角色/模型/当前任务/完成数）+ 团队下拉 + 按 `captainSessionId` 定位当前会话团队；
- 事件流无文件时用真实任务合成；
- `/jarvis-wings-assets` 静态资源修图片 404；入口去重（保留侧栏图标 + 悬浮块）；
- 增强 UI 与会话/团队深度绑定：`state` 返回 `demo:false`；会话头部「贾维斯」入口带 `sessionId`；页面支持 `?session=` 按会话选工作区/团队；顶栏显示绑定信息（会话/工作区/团队）。

**2) 设置页、语音与主屏字幕（`83f6fe6`、`231a1b4`、`3db7227`）**
- 设置页精简；语音改多供应商协议卡片（`voice.json` providers 可增删切换，旧配置自动迁移）；
- 新增 `name` / `lang` / `voiceEnabled` 配置，persona 接口返回；wings 全量 zh/en 国际化；
- 语音总开关（关闭不自动开麦、不播报，手动开麦拦截提示）；设置页主题令牌修复（跟随暗色主题即时切换）；播报/字幕 humanize（协议术语转人类语言）；
- 语音默认关（保守开麦）+ 实时时钟 + pages 路由修正 + 卡片标题兜底；
- 主屏字幕优先级改为「待你决定 > 正在做 > 刚完成 > 空闲提示」，内容不变不重写 DOM，问候语不再与状态字幕抢。

**3) 自建执行器 + GC + 权限钉扎 + 全程思考协议（`172ceb0`）**
- 自建子任务执行器 `dsh-executor.js`：开单即派成员子会话（DSH 原生 `ctx.subagents`），exec-map 持久化 + 空闲提醒 + 孤儿会话 reap 回收 + 成员守卫防递归；
- GC 三段回收：`trash.js` 回收站（manifest 三段状态机 `collected→restored?/purged?` + 30 天保留期 + 路径越界守卫 + 保护名单）+ `jarvis_gc`（sweep 默认 dryRun / R1 迭代包留最近 N 版 / R2 多版本留终版 / R3 临时目录 >7 天 / restore / purge / list）；
- 权限钉扎 `permission.js`：jarvis 工作区会话自动 `danger-full-access`，非 jarvis 会话不受影响，异常全兜；
- 全程思考协议 `deliberation.js`：开工推演四步（审题→≥3 方案→择优→复盘）+ 阶段思考闸（每阶段三问）+ 卡点开会，接进执行器简报/成员须知/系统协议三处单一事实源；
- `engine.js` 错误 cause 链展开（最多 4 层）；`events.js` >2MB 轮转；`deliver.js` Engine 每工作区缓存 + 成员禁 open/adjudicate；`tools/index.js` 注册 `GC_TOOLS` 共 35 工具。

**4) 成员自主找活 + ponder 免费搜索（`02ef038`）**
- `jarvis_ticket` 新增 `action=propose`（成员空闲找活提案：必带推演摘要 ≥20 字 + 业务依据，落盘 `.jarvis/tickets/proposals.jsonl`，提案 ≠ 开工、等 captain 裁决）+ `dismiss` + `list` 自动附待裁决提案 + `open` 支持 `proposalId`（自动标 consumed 并引用为授权依据）；
- 成员守卫放行 propose、拦 dismiss；执行器简报/成员须知/协议新增「空闲找活」与「captain 每次盯控必消化提案」；
- ponder 接入 `dsh-free-search` 免费搜索（init 时检测，未装自动安装，失败降级 `web_fetch` 兜底不阻塞）；SKILL 加查资料协议（36 免费引擎自动回退、结论必带来源 URL、同题最多换 3 种关键词、刚装完提示重启 DSH）。

**5) 动态结果页 + 测试补全 + 对账（`ee72d0f`、`ddd2762`、`8bccb27`、`e425216`）**
- 动态结果页（`.jarvis/pages`）卡片 + 最近汇报（会话转录）+ 卡片按价值收敛（空工作区无卡片）+ 事件文案人类化；
- 配置卡片运行时冒烟：react 桩 + mock ctx 跑真 apply / 插槽注册 / 四态渲染 / 命名空间路由 / revision 提交（5 项）；
- GC 三段回收自动化测试（12 用例全绿）；
- 对账：12 个过期断言全部修复，全量 381/381 绿（零遗漏）。

验证（当时口径）：对账提交后全量单测 **381/381 绿**（`e425216`）。

## [0.14.1] - 2026-11-06

### 修复：DSH 设置里看不到「路克贾维斯」配置（客户实测反馈）

根因：原版 DSH **不会仅凭 host 侧 Config schema 自动生成设置 UI**——设置 → 内置插件页的配置卡片
由插件的浏览器半（client）注册，之前版本只导出了 host Config，卡片不存在，设置里自然什么都没有。

- **新增 client 半** `src/client/index.js`（纯 ESM + React.createElement，零构建）：在
  `plugins.bundle.config` 插槽注册「路克贾维斯」配置卡片（key=包名），数据走 `ctx.configForms`
  （命名空间=cordis.patch.yml 行 id `jarvis-core`，包名兜底），覆盖 ui/defaultWorkspace/
  workspaceMode/voice.*/selfEvolution.* 全部配置，zh/en 文案，revision 围栏保存、改回默认发 unset；
- **Config 全字段 volatile 化**：DSH 只为带 `.volatile()` 字段的 entry 派生 settings 命名空间；
  volatile 字段在 apply 是 `{ get() }` 引用，新增 `state/liveconfig.js` 桥接成 PLUGIN_CONFIG 实时
  getter——**面板保存即生效，无需重启**，测试裸值配置完全兼容；
- `package.json` 新增 `dsh.client`（plugin-manager 注入）与 `exports["./client"]`；
- **doctor 设置面板诊断重写**：校验运行副本「volatile Config + client 半 + dsh.client 声明」两件套，
  旧副本会明确报"缺 client 半，设置里不会出现配置卡片"；
- 测试 385/385（新增 settings-card 契约 7 项），selfcheck 全过。

**升级指引**：升级到本版后重启一次 dsh web（插件启动期加载），再到 设置 → 内置插件 → luke-jarvis
即可看到配置卡片。另含 0.14.0 之后的自进化闭环（34 工具）与 ponder 难度智能路由。

## [0.14.0] - 2026-11-05

### 能力台（31 工具全接入）+ 员工协作空间换回开源 PixOffice（不自己画）

用户要求：① 31 个能力全部接进 webui，没接完不能结束；② 员工协作空间用 `github.com/workbzw/pixoffice` 源码，
基于原项目结果取可用部分来改，不许自己新写。

**1) 能力台：UI → 31 个 jarvis 工具的真实执行通道**
- `state/command.js`：从真实 `TOOLS` 派生 `toolSpecs()`（name/description/parameters/required/group），
  `TOOL_GROUPS` 覆盖全部 31 个工具（单测断言漏一个就红）；
- `POST /api/jarvis/command`：只允许 `jarvis_*`；走宿主 `tools.execute`（透传真实 agent）→
  **captain 闸/阶段闸/流程闸照常生效**，UI 不是绕闸后门；被闸拒绝时回 `denied:true` + 原文原因；
- `GET /api/jarvis/tools`、`GET /api/jarvis/sessions`（按工作区匹配活动会话，也可手选）；
- 参数规整（数字/布尔/数组/对象/必填），schema 有 `projectDir` 时自动注入工作区；
- 每次执行落 `command` 事件；界面「能力台 · 31 个工具」：分组列表 + 自动表单 + JSON 模式 + 结果 + 最近执行。

**2) 协作空间：删掉手写 3D，改用开源 PixOffice 场景**
- 删除 `office/v2/scene3d.js` 与手写 3D 的 `vendor/three.module.js`（用户明确不许自己发挥）；
- 团队页改为同源 `<iframe src="/jarvis-office/jarvis-scene.html">`——即 `workbzw/pixoffice`（MIT）的办公室构建产物
  （`office/assets/*`、`office/characters/*` 随包发布），画面/布局/交互一律是上游原样；
- 数据经既有 relay `/api/pixoffice/events`（读 `.jarvis/company-state.json` → 上游协议帧，SSE + 单调 seq + 断线续传）；
- 主题适配只加一层：注入 `#jarvis-theme` CSS（背景 `#02070d` + `canvas{filter:saturate(.92) contrast(1.04) brightness(.98) hue-rotate(-8deg)}`）
  + 页面叠 `.team-scene-veil`（青光/渐变）与 `.team-scene-frame`（青色内描边+扫描线），**不动像素素材与布局**；
- 色温参数集中在 `SCENE.theme` 一处可调；`window.__JARVIS_UI__.scene` 暴露注入状态。

**3) 诚实边界**：帧结构/relay/静态托管/iframe 接线/主题注入都有单测与静态断言；
本环境无浏览器，**像素级画面需重启后目视确认一次**（偏冷/偏亮改 `SCENE.theme.grade`）。

验证：plugin 329 + core 14 = **343** 全绿；selfcheck / 工具契约 31 / e2e 全过；版本 0.14.0。

## [0.13.0] - 2026-11-05

### 增强 UI v2：真接 DSH（动态浮动块 + 3D 协作空间 + 语音大模型设置）

用户给了 `webui/jarvis-v2-wings.html` 并提出四点：语音能否接模型、浮动块要动态、员工协作要做成 3D、要真接 DSH。

**1) 语音（原 Web Speech API → 可配语音大模型）**
- 新增 `state/voice.js`：全局配置 `~/.dsh/luke-jarvis/voice.json`（权限 600），`provider: browser|openai`，
  可选 `baseUrl/model/voice/speed`，API Key **只写不读**（GET 返回 `sk-…abcd`）；
- 新增路由 `GET/PUT /api/jarvis/voice`（含音色/模型预设）与 `POST /api/jarvis/tts`（OpenAI 兼容 `/audio/speech` 代理，key 不出服务端）；
- 前端：光球菜单 →「语音设置 · 模型与音色」可配置并试听；已配置模型时走模型音色，失败自动回退浏览器语音。

**2) 主界面浮动块全部动态**
- 快照 `/api/jarvis/state` 每 5s + 事件流每 3s 增量驱动：当前阶段/缺口/流程闸/最新事件/接入通道/下一步/对话三指标；
- 进度页：真实六阶段链、缺口、事件控制台、按事实计算的汇报指标；
- 右下角光球菜单保持静态鼠标菜单（唯一非数据区）；
- 移除全部写死的演示文案（测试会拦"全局服务巡检""5 人在线""09:55"）。

**3) 员工协作空间 → 真 3D（Three.js，MIT，已 vendored，不走 CDN）**
- 环形 6 工位 + 中心全息白板 + 网格平台 + 动态光；角色=胶囊体+球头+状态环+名牌；拖拽旋转/滚轮缩放/点击成员播报；
- 主题色取页面 CSS 变量，与全息 HUD 一致；数据来自 `state.tasks.byAssignee`；
- 换用用户提供的开源 3D 办公室时只替换 `office/v2/scene3d.js`，保持 `createOffice3D(canvas)` + `setMembers()` 接口。

**4) 真接 DSH**
- `/jarvis-ui` 302 指向 `/jarvis-office/v2/index.html`；静态托管走既有 `/jarvis-office` 前缀；
- 页面只依赖 4 个契约端点（state/events/voice/tts），不读 `.jarvis` 文件布局。

新增 `docs/UI-v2.md`（接入说明 + 开源语音模型对照 + 3D 替换约定）。
验证：plugin 320 + core 14 = **334** 全绿；selfcheck / 工具契约 31 / e2e 全过；版本 0.13.0。

## [0.12.0] - 2026-11-05

### 能力规划 + UI 契约 v1（底座仍是 DSH，jarvis 只做"公司层"）

用户要求：底座用 DeepSeek Harness，jarvis 是插件但能力要强，先把能力规划好，后期要接增强 UI。

**1) 新增 `docs/能力规划.md`（规划正文）**
- 边界表：L0 DSH 运行时 / L0.5 agent-teams / L1 流程引擎 / L2 组织协作 / L3 知识资产 / L4 交付验收 / L5 UI 契约；
- 能力矩阵：31 个工具按域归类，逐项标「✅已有 / 🟡半成品 / ⬜未做」+ 优先级 + **可判定验收**；
- 路线图 P0（已完成基线）→ P1（事件流/受控命令/快照差分/回放/换人闭环）→ P2（审计成本/三层团队/记忆检索/报告导出）→ P3；
- 非目标：不重写 agent 循环、不把 UI 渲染塞进插件、不用提示词承担强制、不做跨项目共用记忆。

**2) UI 契约 v1（后期增强 UI 的唯一接口，`state/snapshot.js`）**
- `GET /api/jarvis/state`：全量快照 `{schema:'jarvis.snapshot/1', snapshot:{stage,gates,artifacts,tasks,board,meetings,cards,memory,company,capabilities}}`；
- `GET /api/jarvis/summary`：轻量摘要（轮询/头图）；
- `GET /api/jarvis/capabilities`：工具数/版本/面板 id/阶段定义；
- 原则：UI 只读快照 + 只发命令，不直接改 `.jarvis/`；快照只读无副作用、字段可缺省、带 schema 版本。

**3) 事件流（UI 时间轴数据源，`state/events.js`）**
- `.jarvis/events.jsonl` append-only，自增 `seq`，坏行跳过；`GET /api/jarvis/events?since=&limit=`；
- 已接写入点：闸记录（recordGate）、黑板写入、会议纪要落盘、派活（dispatch）。

验证：plugin 316 + core 14 = **330** 全绿；selfcheck / 工具契约 31 / e2e 全过。

## [0.11.2] - 2026-11-05

### 去提示词化的第二刀：成员须知不再用"必须先跑 ponder"下命令，硬要求改挂可验证的交付物

用户要求：不要用提示词强调必须执行什么，流程要固化，否则压缩后提示词掉精度。

**改法（brief / executionPrompt / 协议刷新广播，三处同口径）**：
- "## 二、思考必 ponder（任何需要思考的动作都要跑）" → "## 二、深度思考（可用资源：ponder 十阶段——不是流程闸，插件不校验）"；
- 明说硬要求只有一条且可验证：交付里要有「反方攻击 / 失效边界 / 置信度」——用产物证明思考，不用调用记录证明；
- 删掉"提交前 verify 必须 PASS 才能上报""任何情况下不许静默跳过""必出 run_id""本单恒为 true"这类无机制支撑的命令；
- `mustRunPonder` 字段从 `true` 改为 `false`（原来谎称"恒为 true"，与实际闸门不一致）。

**原则（现在统一执行的）**：注入的 prompt 只放①说明②文化③由磁盘事实生成的现场信息（阶段/缺口/续接事实/会议判定/角色卡）；
凡是"必须做到"的事，一律由代码判定（闸/判定/落盘校验），prompt 不承担强制。

验证：`node --test` plugin 312 + core 14 = **326** 全绿；selfcheck / 真实 ToolRuntime 31 工具 / e2e 全过。

## [0.11.1] - 2026-11-05

### 去提示词化：压缩后不再用 prompt 要求模型"先读记忆"，改成插件直接把磁盘事实放进上下文

用户要求：不要用提示词强调"必须执行什么"，要流程固化，否则压缩后提示词掉精度。

**原来（0.11.0）的问题**：`compact/resume/clear` 时追加一句 prompt「先 jarvis_store(check) 读回 project.md，不要凭记忆补」——
这正是"靠提示词提醒"，压缩/换模型都会掉。

**现在（0.11.1）**：
- 新增 `src/host/state/resume.js`：`renderResumeFacts(cwd)` 从磁盘读出
  `project.md 的 进度/下一步/未决/团队/关键决策`（标签锚定、去重复前缀、不会被"拍板"之类词抢行）
  + `computeStage().done` 已过闸 + 未完成任务 + 黑板未决，渲染成 `【续接事实 · 插件每轮从磁盘重算】` 块；
- 阶段段 `text()` = `renderStage(cwd)` + 续接事实，**每轮重新生成**；agent 创建即挂（`agent/created`）；
- 删掉 `continuationNotice`（那条"必须先读记忆"的提示词）与 `noteAgentStart` 记录；
- 会议行改为陈述机制（"纪要落 …，没有纪要=这场会不算开过，闸会拦"），不再写"用某工具开会"。
- 测试：新增续接事实用例（标签不重复/不被抢行/不含命令词）；`312 + 14 = 326` 全绿。

## [0.11.0] - 2026-11-05

### 抗上下文压缩：阶段段「创建即挂」+ 压缩/恢复提醒（首个请求就生效）

用户担心：装好后用 jarvis，上下文压缩了会不会出问题。

**发现的真缺口**：阶段段原来只在**第一次调用 jarvis_* 工具时**才挂到 agent 上——新会话/压缩后重建的 agent
在首个请求看不到「当前第几步」，只能靠模型记忆（压缩后恰恰最不可靠）。

**修复**：
- 监听 `agent/created`（payload 含 `source: startup|resume|clear|compact`），**创建即挂** `luke-jarvis:stage`；
  首次调用 jarvis 工具时仍保留兜底挂载（宿主不派发事件也能补上）。
- 阶段段文本每轮从 `.jarvis/` 重算；`compact/resume/clear` 来源额外追加提醒：
  「先 jarvis_store(check) 读回 project.md 续接五件套，需求细节从需求规格读，不要凭记忆补」。
- `noteAgentStart` / `continuationNotice` / `ensureAgentStageSection(agent)` 导出（`tools/index.js`）。

**结论（写进 docs/执行流程.md 第九节）**：协议段每请求注入、阶段段创建即挂且每轮重算、三闸每次调用判定、
工具与判定现读磁盘 → 压缩/重启/新会话不影响流程；会丢的只有对话记忆，补救 = `.jarvis/` 落盘 + 首轮读回提醒。

验证：`node --test` plugin 311 + core 14 = **325** 全绿（新增压缩场景用例：agent/created 即挂段、compact 追加提醒、幂等、startup 不提醒）。

## [0.10.9] - 2026-11-05

### 纪要必须有多人发言（一个人自说自话不算开会）

`checkMinutesShape` 新增一条实质判定：`content` 里必须有 **≥2 个不同发言人**的观点（谁说了什么）。
缺了不落盘、不算开过——补上"开会"与"自己写个纪要"的区别。

验证：`node --test` plugin 310 + core 14 = 324 全绿；`node scripts/demo-flow.mjs` 会议两步正常。

## [0.10.8] - 2026-11-05

### 会议从「摆设」变成「由事实判定 + 纪要即证据 + 该拦就拦」

用户问题：团队什么时候该开工会/头脑风暴、什么时候该开冲突会、什么时候收口——怎么判定？别只是摆设。

**1) 新增 `src/host/state/meetings.js`（会议判定单一事实源）**

从磁盘事实算出必开/建议/不必开，不看模型自觉：

| 事实 | 判定 |
|---|---|
| 有团队有任务、无开工纪要 | 必开 开工对齐会（目标/验收/接口/分工/红线） |
| 黑板有未解决「阻塞」或「接口变更」 | 必开 循环会（逐条解法/负责人/时限） |
| 黑板未决项 ≥3 | 必开 收敛会 |
| 同一主题两个成员并行 | 必开 循环会（分工冲突：定谁负责、接口怎么切） |
| 开工后新成员进场 | 必开 上下文对齐会 |
| 任务全交完、无收口纪要 | 必开 收口会 |
| 都不成立 | **不开会**（明确说"黑板收敛，继续干"，防开会成瘾） |

节点纪律：最近一次循环会之后黑板无新变化 → 不重复催；议题/参会人从黑板条目与真实任务 assignee 推出（不是空模板）；
会议归属只算自家团队（别家的缺口不拦本项目）。

**2) 纪要即证据（堵住"只宣布开会、不留纪要"）**

- `jarvis_meeting` 现在**所有模式**都持久化纪要到 `.jarvis/meetings/<id>-minutes.json`（原来只有群聊模式写）；
- 缺 `topic / attendees≥2 / resolutions|conclusion / actions` 任一 → **不落盘**并点名缺什么；
- 不传 `minutes` → 明确返回"这场会不算开过"；返回 `minutesSaved/minutesMissing/nextMeetingRule`（下次该不该开会）。

**3) 在流程里真用起来**

- `jarvis_flowguard(step=build)` 报「必开开工对齐会」；`step=execute` 报开工/循环会；`step=close` 报收口会；
- 阶段注入每请求一行 `会议：必开 …/不必开会`（`renderStage`）；
- `jarvis_dispatch_task` 派活时把当前必开的会带回 summary；
- `jarvis_board` 的 `needsMeeting` 改走同一判定（不再在黑板工具里手写第二份口径）。

**4) 演示与验证**

- `scripts/demo-flow.mjs` 增加会议两步：建队后出现「必开 开工对齐会」→ 写纪要后清除；任务交完出现「必开 收口会」→ 写纪要后清除。
- `node --test` plugin 310 + core 14 = **324** 全绿（新增 6 个会议判定/纪要用例）。

## [0.10.7] - 2026-11-05

### 成员的「思考」用什么证明：从"查有没有跑 ponder"改成"看产物里有没有思考痕迹"

回答用户提问「团队每个成员下面思考过程用到了 ponder 吗」时查到的事实：
- 成员须知里确实要求「思考必 ponder」并给 bash 免 skill 执行路径（`review.js` 195-200 行），
- 但插件**不校验、不记录**成员是否真的跑了（0.10.5/0.10.6 按要求拆掉了 ponder 通行证与收口要求），
- 这台机器上没有真实团队与 ponder 运行数据，无法给出实测证据。

因此本轮补的是**产物侧证明**（与"流程固化、不考核步骤"一致）：
成员回报格式由「结论/证据/ponder run_id」升级为必填六段——
**结论 / 证据 / 反方攻击 / 失效边界 / 置信度 / 盲点 / 阻塞**，并把 ponder run_id 降为可选溯源。

理由：反方攻击、失效边界、置信度正是 ponder 真正产出的东西；插件不查过程，但交付物里看不出这三样
= 思考没发生。用产物证明思考，不用调用记录证明。

验证：`node --test` 304 + core 14 = 318 全绿（新增交付格式用例）。

## [0.10.6] - 2026-11-05

### 阶段机与收口闸去掉 ponder 要求 + 执行流程文档/可跑演示

- `computeStage`：execute 阶段不再要求 ponder 核验记录；close 阶段 next 文案去掉 ponder 核验；
  注入文本里 `ponder核验=N` 改为 `ponder记录（可选，不作闸）=N`（与"不考核步骤"一致，避免误导）。
- `jarvis_flowguard(step="close")`：去掉 `checkPonderVerify` 缺口（收口判据仍是三产物闭环 + 覆盖矩阵 + 黑板归拢）。
- 新增 `docs/执行流程.md`：六阶段状态机、一次真实任务时序（23 步）、三条子流、闸清单（留什么/不再考核什么）、
  状态目录、观察命令、诚实边界。
- 新增 `scripts/demo-flow.mjs`：真跑一遍阶段机（造真实产物 + 打插件判定），`node scripts/demo-flow.mjs` 可见
  1/6 → 6/6 的推进与越阶段拒绝，作为流程说明的可复现证据。

验证：`node --test` 317/317；`node scripts/demo-flow.mjs` 六阶段推进正常（含越阶段拒绝）。

## [0.10.5] - 2026-11-05

### 把「基本工作流程」固化进插件，而不是考核「有没有用过某个步骤」

用户定调：要的是流程长在插件里，不是插件不停检查"你跑没跑 ponder、抄没抄须知"。本轮按此重构。

**1) 新增 `jarvis_dispatch_task`（流程固化 = 正确的路最省事）**

一次调用内部完成两件事：
① 调 `jarvis_member_brief` 生成「**角色卡全文** + ponder 指引 + 回报格式」的成员须知；
② 调 `agent_teams_create_task` 把须知自动拼进任务描述建任务（保留原描述与验收标准）。
于是「派活要带卡和须知」不再需要闸去查表——插件自己把它做掉了。内部经宿主 `tools.execute`
做嵌套调用；宿主不支持时明确降级为手工两步并给出指令。

**2) 去掉「步骤执法」类硬闸（保留流程产物闸）**

- `agent_teams_update_task(status=completed)` 不再要求 `.jarvis/docs/ponder-verify` PASS 记录：
  ponder 是深度思考方式，不是通行证；验收看产物与证据。
- `agent_teams_create_task` 不再校验描述里有没有「开工须知/角色卡标记」（0.10.4 刚加的那道）。
- `jarvis_flowguard(step="build")` 不再把「任务缺须知/缺卡」列进缺口。
- **保留**流程产物闸：需求规格 → 任务编排 → 方案设计 → 建队 → 收口覆盖矩阵（这才是"流程"本身），
  以及顶层不亲自执行的职责闸、状态根/归档隔离等安全闸。

**3) 文档与提示对齐新口径**

- `JARVIS_SYSTEM_PROTOCOL` 第 9 步改为「jarvis_dispatch_task 一步到位」；第 10 步改为「看产物与证据，
  ponder 可选不是通行证」；第 11 步去掉 ponder 核验。
- 阶段注入在 build 阶段会提示 dispatch 用法；成员须知结尾改为推荐 dispatch。

**4) 验证**

```
node --test test/plugin.test.js test/core.test.js → 317 / 317
bash scripts/selfcheck.sh → 全过（TOOLS-COUNT-OK 31）   node scripts/verify-tool-contract.mjs → 真实 ToolRuntime 31/31
node test/e2e-flow.test.mjs → 31 工具链路闭环
```

## [0.10.4] - 2026-11-05

### 角色卡真注入 + 真机路由 bug 修复（"蒸馏了，但员工真按大佬方式工作吗？"）

用户质疑命中了一个真缺陷：**卡只在写侧被使用（jarvis_distill 校验、jarvis_store 落盘），读侧从来没人读**。
成员开工须知只写「按你的角色卡方法论」，但成员上下文里根本没有卡文本——等于名义蒸馏、实际用模型默认的通用思路干活。

**1) 角色卡真注入（机制，不是提示词）**

- 新增 `src/host/state/cards.js`：`findRoleCard` / `findRoleCardSync`（按角色名在 `.jarvis/cards/` 命中、跳过
  `cards/history/`、读出六段式）+ `cardStructureOk`（缺哪段报哪段）。
- `jarvis_member_brief` 生成须知时**把卡文本嵌进去**（`## 六、你的角色卡` 段 + 卡文件路径 + 用法：把六段式
  当作 ponder 画像的人物视角）；找不到卡 → 须知里显式写「⛔ 先蒸馏再干」，输出 `cardMissing: true`。
- 派活闸 `jarvisFlowGuard`：assignee 已有卡但任务描述没有卡注入段 → 直接拒绝建任务（给出修复指令）。
- 建队闸 `jarvis_flowguard(step="build")`：新增 `auditTeamCards` 审计，未注入卡的任务列出来打回。
- 不注入卡的后果从"没人知道"变成"机械失败"。

**2) ponder 链路复核（原本已有硬闸，这次一并说清）**

- 成员交活 `agent_teams_update_task(status=completed)`：无 `.jarvis/docs/ponder-verify/<taskId>-*.json`（verdict=PASS）
  → 闸直接拒绝（`gates/flow.js`），裸干交付进不了 completed。
- 核验记录只能由 `jarvis_ponder_check` 写，而它校验 step-guard 的**完整性/顺序/子 agent 数/阶段产出文件**，
  自报"我跑了"不算。
- `jarvis_member_brief audit` + `jarvis_flowguard(build)` 双查「任务有没有附开工须知（含 ponder 指引）」。

**3) 真机启动暴露的路由 bug（HTTP 一调就现形）**

- `GET /api/luke-jarvis/company` 返回 `{"ok":false,"error":"relayPath is not defined"}`——`relayPath` 定义在另一个
  try 块作用域，跨块引用；改用本块 `path.basename`。
- `GET /api/luke-jarvis/board` 读 `/.jarvis/board.json`（systemd 下 `process.cwd()='/'`，apply 期预热把 '/' 缓存成
  工作区）——新增 `requestWorkspace()`：`?workspace=` > live 会话 cwd > agents 列表；解析不到就明确报
  `no workspace`，不再拼出一个看起来能用、实际读错的路径。

**4) 验证**

```
node --test test/plugin.test.js test/core.test.js → 317 / 317（新增 5 个卡注入/路由回归用例）
bash scripts/selfcheck.sh → 全过      node scripts/verify-tool-contract.mjs → 真实 ToolRuntime 30/30
node test/e2e-flow.test.mjs → 闭环    真机：/jarvis-office 200、/api/luke-jarvis/* 正常、新会话 30 个 jarvis_* 工具
```

## [0.10.3] - 2026-11-04

### 完全对齐 DSH 插件规范（工具契约 / 导出形式 / display 元数据 / 预设声明）

本轮修的是**会让插件在真实宿主里跑不起来**的合规问题——此前 310 个测试全绿，但测试直接调
`tool.handler(...)`，绕过了宿主的工具注册管线。

**1) 工具契约（致命）**

宿主 `@deepseek-ai/dsh-tools` 0.2.x 的 `ToolDefinition` 契约是 `execute(args, exec)` +
`output.render(args, value) → ContentBlock[]`；本插件用的是旧写法 `handler(...)` + `render` 返回字符串。
真实注册时 `execute` 不存在 → 工具一调就崩；`render` 返回值也不符合内容块协议。

- 30 个工具全部改为 `execute`；`output.render` 统一经 `src/host/tools/index.js` 的适配层包装成
  `[{ type: 'text', text }]`（契约只有一处实现，工具内保留精简写法）。
- 注册前强校验：`assertObjectJsonSchema(parameters)` + `assertSupportedJsonSchema(output.schema)`，
  坏定义在 `apply` 期直接抛错，而不是等模型调用才炸。
- 新增 `scripts/verify-tool-contract.mjs`：把 30 个工具注册进**真实 ToolRuntime**，校验
  `schemas()` 数量/参数根、真实 `execute` 一次、`render` 返回 ContentBlock[]、disposer 注销干净，
  并且**真的跑一遍 `apply(ctx)`** 确认挂载后 30 个工具都在注册表 —— 已接入 selfcheck 第 15 项。
- `apply` 里删掉了二次 `defineTool` 包装与 `normalizeParameters/normalizeOutputSchema` 两个旧适配器：
  TOOLS 本身已是合法 ToolDefinition，重复包装会让「契约」出现两份实现。
- 修死代码：全局 `systemPrompt.section` 的 provider 以为能拿到 `agent`（`AssembleContext` 实际只有
  `{scope, signal}`），导致「当前第几步」**从未注入过**。改为在首次执行 `jarvis_*` 工具时，按 agent
  在其自己的 `agent.ctx` 上注册 `luke-jarvis:stage` section（幂等，provider 每轮重算）；全局 section 只留协议文本。

**2) 插件导出形式**

- 去掉 `export default { inject, apply }` 的混用形式，改为官方命名导出：
  `export const inject` / `export function apply(ctx)` / `export const name`。
  （Loader 的 `unwrapExports` 会优先取 default，混用会让命名导出失效。）
- selfcheck 第 2 项升级为：必须导出命名 `apply` + `inject`，且**不得**再出现 default。

**3) Bundle display 元数据（Plugin Manager 可见性）**

- 新增 `locale/en.json`、`locale/zh.json`（`meta.title` / `meta.description`）与 `icon.svg`；
  `package.json` 增加 `./locale/*.json`、`./icon` 导出，`files` 纳入 `locale` 与 `icon.svg`。
  此前安装后在插件列表里只有裸包名、无图标描述。

**4) 预设声明（安装链路的规范路径）**

- 预设不再复制到 `~/.dsh/.agent-presets/`（DSH 0.2 前的目录发现机制，现已不再读取）：
  `presets/*.patch.yml` 由 `scripts/build-preset-patches.mjs` 同步进本包 `cordis.patch.yml`
  的 `presets:auto` 区，**装上 bundle 即注册预设**；`--check` 同时校验两处，防漂移。
- `bin/luke-jarvis.mjs`：`setup` 去掉「预设落位」与「profile patch 写预设行」两步（只保留技能落位
  + bundle 登记），`doctor`/`status` 改为检查 bundle patch 是否声明两个预设；避免安装后重复注册。

**5) 版本线与依赖兼容（真机装出来的问题）**

- `dsh.engines.dsh` 由 `>=0.1.1-rc.1` 提升到 `>=0.2.1-rc.1`；peer `@deepseek-ai/dsh-tools` 同步
  （旧线没有 `execute/render` 契约，声明旧版本等于允许装出坏插件）。
- `@nanmicoder/dsh-agent-teams` 依赖由 `0.1.20` 提到 `^0.1.28`：0.1.20 的 peer 精确钉在
  `dsh 0.1.x`，在 dsh 0.2.1-rc.5 上会被安装器直接判定「incompatible」并回滚整次安装——
  真机 `dsh plugin add` 实测复现。0.1.28 的 peer 是 `*`、`engines.dsh >= 0.1.2-alpha.2`，
  且 `compatibility.json` 覆盖 0.2.1-rc.1~rc.3、仍保留 `memberMaxDepth` 配置键。
- 版本 0.10.3。

**6) 真机安装验证（临时 profile，不动 web）**

```
dsh plugin --profile ljtest add file:/opt/work/luke-jarvis   # 装成功：dependency + bundles 登记
dsh --profile ljtest --dump-config                            # 组合出 4 行：
  agent-teams-patch(memberMaxDepth:2) / jarvis-core(luke-jarvis) /
  preset-jarvis-org / preset-jarvis-captain
dsh --profile ljtest --port 0 --no-open                       # 真实启动 45s：无插件挂载错误
```
验证后已删除临时 profile（`~/.dsh/profiles/ljtest`）。

**验证（实跑）**

```
node --test test/plugin.test.js test/core.test.js → 312 / 312（新增 2 个契约用例）
node scripts/verify-tool-contract.mjs             → TOOL-CONTRACT-OK（真实 ToolRuntime）
bash scripts/selfcheck.sh                         → 15 / 15
node test/e2e-flow.test.mjs                       → 30 工具，链路闭环
node scripts/build-preset-patches.mjs --check     → 3 处无漂移
```

**仍未做**：`apply` 的 4 条路由仍在 `plugin.js`（约 300 行）；`tools/*.js` 的 import 面偏宽；
`vendor/superagent-background.ts` 仍未接线（P3 执行器）。

## [0.10.2] - 2026-11-04

### 结构整理（续）：分层收敛 / plugin.js 从 5,764 行降到 647 行

**问题**（0.10.1 遗留）：`plugin.js` 仍有 5,764 行——30 个工具、阶段机、流程闸、六审计、状态落盘、relay 协议全在一个文件里；改一段要读五千行，判定口径还各写一份。

**代码：按依赖方向单向分层（每步一个提交、每步 317 全绿）**

| 新模块 | 内容 | 依赖 |
|---|---|---|
| `src/host/runtime.js` | 宿主 ctx / 最近 exec / 工作区解析 / fs 服务探测 / fs 助手 / jarvis 会话登记 | 零 |
| `src/host/gates/ownership.js` | 归属判定 `resolveOwnedTeams`、状态根守卫、active-team 标记读写、协调/终态常量 | 零（node:fs） |
| `src/host/state/` | `board.js`（公屏 + 版本乐观并发）、`company.js`（3D 公司状态 + fs 兜底原子写） | runtime + ownership |
| `src/host/pixoffice/` | relay 帧/事件枚举/命令白名单/SSE（纯函数，无 IO） | office-bridge |
| `src/host/gates/store.js` | `.jarvis/gates.json` 读写（人工 note 幂等归档）、记忆保鲜、工作区画像缓存 | ownership |
| `src/host/gates/stage.js` | 阶段机 `computeStage`/`renderStage`/`jarvisStageGate` + `captainExecutionGuard` | store + ownership |
| `src/host/gates/flow.js` | 流程闸 `jarvisFlowGuard`（需求/角色卡/闸门/链条/ponder） | store + audit + stage |
| `src/host/gates/audit.js` | 六个机械审计（开工须知/人才层/自领/卡死/ponder/覆盖矩阵） | runtime + ownership |
| `src/host/tools/` | 30 工具按域拆 6 组（intake/memory/distill/review/org/deliver）+ `index.js` 汇总 | 上述各层 |

- `plugin.js` **5,764 → 647 行**：只剩 `apply`（挂载/4 路由/4 guard/systemPrompt/命令）+ `inject` + `/jarvis` 命令分词。
- 公开导入面**一个没改**（`test/plugin.test.js` 的 100+ 具名 import 全兼容，插件仍从 `plugin.js` re-export）。
- 依赖方向禁止反向：`plugin → tools → gates/state/pixoffice → runtime/core`；无环（`_flowState`/`_readGates` 下沉到 `store` 才断开）。
- 共享可变状态收敛：`moduleCtx`/`latestExec`/`_resolvedWorkspace`/`_jarvisSessions` 只在 `runtime.js` 有一份，其余模块走 `setRuntimeContext`/`markJarvisSession` 等访问器。

**工具与自检**

- selfcheck 第 15 项升级：分层文件清单（runtime/tools/gates/state/pixoffice/core/adapters/distill/protocol）+ **`TOOLS.length === 30` 且 handler 齐全**硬对账。
- 说明：工具名现在在 `src/host/tools/*.js`，selfcheck 的铁律/distill 检查改为递归 `src/host`（否则「拆完就红」）。

**验证（实跑）**

```
node --test test/plugin.test.js test/core.test.js → 312 / 312（新增 2 个契约用例）
bash scripts/selfcheck.sh                        → 15 / 15（含 TOOLS-COUNT-OK）
node test/e2e-flow.test.mjs                      → 30 工具，链路闭环
node scripts/build-preset-patches.mjs --check    → OK
```

**仍未做**（诚实债务，非遗漏）：`scripts/` 仍平铺；`vendor/superagent-background.ts` 未接线（P3 执行器）；`plugin.js` 里 apply 的 4 条路由仍在（约 300 行，可再拆 `ui/`，但收益低于风险，留作下一步）；`tools/*.js` 的 import 面偏宽（每文件带齐各层依赖，未做按需收敛——不影响运行，只影响可读性）。

## [0.10.1] - 2026-11-04

### 结构整理：模块化 + 全链路文档

**问题**：`plugin.js` 6,170 行把工具/闸/阶段/路由/协议全塞在一起；文档散落无索引；链路细节只存在于负责人脑内。

- **拆出 `src/host/distill/`**：`SECTIONS`/`EVIDENCE_SECTIONS`/`COLLAB_FOUR` + `checkCollabHealth`/`validateCardShape`/`assessCardDepth`/`distillGuide`/`identifyIndustry`/`checkContentFingerprint`（纯逻辑，`createRequire` 自带）。
- **拆出 `src/host/protocol/`**：`JARVIS_SYSTEM_PROTOCOL`/`JARVIS_CULTURE`（固定注入文本）。
- `plugin.js` 通过 import + re-export 保持导入面不变（`test/plugin.test.js` 的具名 import 不受影响）；6,170 → **5,764 行**。
- **新增 [docs/CHAINS.md](docs/CHAINS.md)**：11 条链路的唯一事实源/落点/验证命令（安装/挂载/预设/技能/工具/闸/状态/UI/测试/发布 + 债务清单）。
- **新增 [docs/README.md](docs/README.md)**：文档索引（入门/运维/设计/发布/归档）。
- selfcheck 第 15 项扩展为「领域内核与模块化」：core/index/adapters/distill/protocol 齐全。
- 测试：296 + 14 = **317 全绿**；selfcheck 15 项。

**仍未做**：`tools/`、`gates/`、`state/`、`ui/` 从 `plugin.js` 拆出（P2 待续）；`scripts/` 平铺未分组；`vendor/` 未接线（P3）。

## [0.10.0] - 2026-11-04

### 领域内核：把 dsh-superagent-prototype 的核心架构搬进 luke-jarvis

**背景**：此前「任务」只是模型自述 + 工具字符串，没有领域对象、没有生命周期、无法持久化与单测。本版引入 prototype 的分层：`core`（纯领域 + 端口）→ `adapters`（持久化/执行）→ 工具入口，`plugin.js` 不再包办一切。

- **新增 `src/host/core/`**（移植自 prototype `core/`）：
  - `model.js`：Ticket / Assignment / Report / Mandate / Stage / Outcome + 纯函数（liveTicket/latestAssignment/latestReport/waitsForPerson）
  - `ports.js`：`Repositories` / `Executor` / `Clock` / `Policy` / `Outbox` 端口 + 默认实现（noopExecutor/systemClock/allowAllPolicy）
  - `reasons.js`：结构化 reason 码 + 中文模板 + `reasonText()`
  - `stage.js`：`ticketStage()`（ended / person(review|blocked|failed) / working(queued) / idle）+ `canRetry()` + 中文描述
  - `tickets.js`：开单/派单/汇报/重试/停止/结束 + `TicketError(code)`，事务走 `repo.atomic`
  - `engine.js`：唯一入口 `adjudicate()`（过闸→记 decision→开单）+ report/retry/stop/get/list/view + 事件回调
  - `memory.js`：内存仓储（测试/预演，快照回滚）
- **新增 `src/host/adapters/json-tickets.js`**：`Repositories` 的 JSON 实现，原子写（tmp+rename）到 `<项目>/.jarvis/tickets/*.json` 与 `decisions/*.json`。
- **新增工具 `jarvis_ticket`**（第 30 个工具）：`adjudicate / open / list / get / report / retry / stop`；汇报语义对齐 prototype（ready→completed、dropped→dropped、blocked/failed→等人工且可 retry、stop→stopped）；插件仓库拒写（`STATE_ROOT_CONFLICT`，不建 `.jarvis/`）。
- **测试**：新增 `test/core.test.js` **14 用例**（原子回滚/开单/汇报结束/阻塞可重试/重试换派单/停止/非法汇报/阶段判定/裁决过闸与拦截/JSON 仓储跨实例/工具全流程/插件仓库拒写/reasonText）→ 主套 **296** + core **14** = **310** 全绿。
- **selfcheck** 第 15 项：core 布局齐全 + `jarvis_ticket` 已注册 + core 用例通过 → **15 项**。
- `package.json`：新增 `exports["./core"]`、`exports["./adapters/*"]`，`test` 脚本纳入 core 用例；版本 0.10.0。
- 文档：新增 [docs/CORE.md](docs/CORE.md)（分层对照/状态机/端口/台账）；STRUCTURE 与 README 同步（30 工具）。

**仍未做**：`adapters/dsh-executor.js`（`ctx.jobs`/`ctx.subagents` 真执行）与自动推进（P3）、`plugin.js` 其余纯逻辑拆分（P2 待续）。

## [0.9.2] - 2026-11-03

### 完全插件包装：一条命令装全（CLI + 预设生成物 + 结构文档）

**背景**：DSH 0.2+ 有三个硬约束，导致「装上了」≠「生效了」——`dsh plugin add` 只写 dependencies 不写 `bundles`；技能发现根不扫描 `node_modules`；预设不再自动发现 `~/.dsh/.agent-presets`。本版把这三步收尾做成一条命令。

- **新增 `bin/luke-jarvis.mjs`**（`package.json` `bin` / `exports["./cli"]`）：
  - `setup [--profile <name>] [--home <dir>] [--dry-run] [--force]`：技能落位（`~/.dsh/skills/jarvis`、`~/.dsh/skills/ponder`）+ 预设落位（`~/.dsh/.agent-presets/{jarvis-org,jarvis-captain}`）+ profile 注册（`dsh.profile.bundles += luke-jarvis`、`cordis.patch.yml` 幂等标记块写入预设注册行）；写前备份 `*.bak-<时间戳>`。
  - `doctor`：node 版本 / 技能完整（ponder `stages/*.json` >= 9 + `step-guard.cjs`）/ 预设落位 / profile bundles 与 patch 标记 / 运行副本版本一致性；`0`=通过，`2`=有 FAIL。
  - `presets` / `status` / `help`。
- **新增 `presets/*.patch.yml`（生成物）**：`preset/agent.cordis.yml`、`preset/jarvis-captain.cordis.yml` → `@deepseek-ai/dsh-agent-preset` 注册行；自动**去重**根 patch 已挂载的 `luke-jarvis` 与 `@nanmicoder/dsh-agent-teams` 行（防同一插件被根挂载 + 预设挂载两次）；手工预设文件保留完整行供「根 insert 失效」的 profile 使用。
- **新增 `scripts/build-preset-patches.mjs`**：生成器 + `--check` 漂移检查；`npm run build:presets` / `check:presets`。
- **`package.json`**：`bin`、`exports` 增 `./cli` / `./preset/*` / `./presets/*` / `./skills/*` / `./office/*`、`engines.node >= 22`、`files` 增 `bin`/`presets`。
- **`docs/STRUCTURE.md`**：目标结构树、分层职责、单一事实源、安装契约、迁移台账（P0 已完成 / P1 发布卫生 / P2 拆 plugin.js / P3 执行器）。
- **README 快速开始**改为「一条命令装全」，手工步骤保留为排障路径；组件映射表更新。
- **状态根守卫泛化（记忆文件零污染）**：新增导出 `stateRootConflict(dir)`，把「插件仓库自身不是 jarvis 状态根」从只拦闸记录/团队标记，扩展到**所有 `.jarvis` 写入方**——会话快照、基线清单、覆盖矩阵、ponder 核验记录、公司状态（含会议/绩效自动同步）、公屏 board、问题上行登记：在插件仓库内一律拒绝（返回 `STATE_ROOT_CONFLICT` / 明确 verdict），不再生成 `.jarvis/`。`.gitignore` 增补 `artifacts/`、`.dsh/`、`*.bak-*`；`selfcheck` 第 13 项实测「仓库根无 `.jarvis`/`.agent-teams`/`artifacts` + 忽略规则生效 + 守卫函数可用」。
- **本地归档移出仓库**：历史审计/记忆文档（原 `.jarvis-archive/`：`gates.json` + 4 份流程文档 + README）整体**移出仓库**（本机保留在仓库外目录，不随包分发、不参与提交）；`.gitignore` 保留 `.jarvis-archive/`、`.jarvis/`、`.agent-teams/` 排除规则兜底；README / `docs/安装-半插件.md` / `docs/STRUCTURE.md` 同步说明；`selfcheck` 第 14 项实测「仓库内无归档目录 + 排除规则生效 + 未被跟踪」。
- **测试**：新增「T13 ⑥ 状态根守卫泛化」用例（插件仓库拒写快照/基线/公司状态，普通项目放行）→ **303/303**。
- **文档对账**：README 标题 `v0.3.4 → v0.9.2`；RELEASE「22 工具 → 29 工具（以 `TOOLS` 为准）」；ARCHITECTURE 补当前基线；e2e 汇总文案改为 `TOOLS.length`（不再写死 19）；根目录过期 `MARKET-LAUNCH.md` 归档到 `docs/archive/`。
- **selfcheck 第 12/13/14 项**：CLI 可用 / 预设生成物无漂移 / 结构文档存在 / 包导出完整；状态根隔离；本地归档隔离 → 11 项 → **14 项**。
- 回归：`node --test test/plugin.test.js` **303/303 通过**；`bash scripts/selfcheck.sh` 14 项全过；`npx luke-jarvis setup/doctor` 在临时 HOME 实测通过（幂等、可 --dry-run）。

**回滚**：`git revert <本提交>` 即可（不改 `src/host/plugin.js` 逻辑，工具/闸行为与 0.9.1 完全一致）。

## [0.9.1] - 2026-11-03

### 完全体 P2：阶段网关（工具调用前按阶段机械放行/拒绝）+ 真实缺陷修复 D5-D8

**P2 阶段网关（commit e372161）**：新增 `jarvisStageGate(exec)`，按 `computeStage(cwd)` 当前阶段用 deny-list 拒绝越阶段流程类工具（`jarvis_*`/`agent_teams_*`），拒绝文案固定三要素「阶段 N/6+名称｜当前缺口｜下一步」；链式校验内嵌（复用 `computeStage` 返回的 gates，派活缺 clarify→decompose→design→build 任一环点名缺哪环，先于 deny 判定故与 guard 注册顺序无关）；`apply()` 按 captain→stage→flowguard 顺序注册；`hasGlob` 兼容 DSH FileSystem（`list` 优先 → `resolve+listDir` 取 `entry.name`，能力缺失/异常 fail-open）。测试 228→252。

**D5 阶段可达性**：`computeStage` 的 openTasks 改为只统计「活跃团队」——归档目录（`archive`/`old`/`history`）不计，`team.json` mtime 超 72h 的历史团队不计其未完成任务；`teams` 只计含 `team.json` 的非归档目录。误判方向=宁可多算不可少算（防假收口）。修「本项目被其它项目/历史团队的未完成任务钉死在 execute、`jarvis_release` 被拒」的缺陷。

**D6 deny 补集**：`agent_teams_amend_task`/`agent_teams_claim_task`/`agent_teams_remove_member` 并入 clarify/decompose/design 的 STAGE_DENY；build 阶段拒 `amend_task`/`claim_task`（换人 add/remove 仍允许）；execute 阶段放行 `claim_task`/`update_task`/`amend_task`。**边界诚实标注**：这只是显式补几项，完整闭合（未表态即测试红）按 project.md D6 裁决排进 P3 的 meta 穷举。

**D7 ponder 落盘**：`jarvis_ponder_check` 的 PASS 记录落盘改为 `ponderVerifyProjectDir(args, exec)`：`args.projectDir` > 执行会话 `cwd` > 进程兜底（原实现用进程级单例 `resolveWorkspace(moduleCtx)`，实证漂移到 profile 目录导致交活闸读不到记录）；输出新增 `recordPath`/`recordProjectDir`，handler 改接 `exec`。

**D8 打包/依赖**：`package.json` 补 `peerDependencies: {"@deepseek-ai/dsh-tools": ">=0.2.0-rc.1"}` + `peerDependenciesMeta` optional（宿主提供）；`files` 增加 `CHANGELOG.md`/`LICENSE`/`office`；新增 `LICENSE`（BSD-3-Clause，与 `license` 字段一致）；`test/bagua-gate.test.cjs` 去掉硬编码 `/tmp/bagua4.json`，改为 node:test 用例 + 临时夹具（缺 `node:test` 时显式 skip 而非 fail）。版本 0.9.0 → 0.9.1。

**回滚**：每个缺陷一个 commit —— D5 `d2e00ff`、D6 `1092f6e`、D7 `5c47173`、D8（本条）`git revert <sha>` 即可单独回退；P2 阶段网关 `git revert e372161`。

## [0.9.0] - 2026-11-02

### 架构补充 P1：阶段状态机（阶段由插件计算，不是模型自述）

借鉴 `dsh-superagent-prototype` 的 `core/stage.ts`（MIT，已 vendor 到 `src/host/vendor/`）。**不替换 agent-teams**，只补它缺的"编排层"。

- **`computeStage(cwd)`**：纯读文件推导 6 阶段（clarify→decompose→design→build→execute→close），每阶段以"产物 + 闸门"双重判定，输出 `{stage,index,total,missing,next,done,artifacts}`。
- **`renderStage(cwd)`**：渲染成注入文本，含「阶段 N/6 · 已通过 · 当前缺口 · 下一步 · 事实快照（需求规格/任务编排/方案设计/角色卡/团队/未完成任务/ponder核验）」。
- **`luke-jarvis:protocol` 注入段升级为动态**：每次请求按该 agent 的 `session.header.cwd` 现算阶段并追加——**模型不需要"记得"流程，插件每一步都告诉它现在在哪、缺什么、下一步做什么**。
- 实测 scan 工作区：正确算出「阶段 2/6 拆解，缺口 flowguard(decompose)」，事实快照 `需求规格=有 任务编排=有 方案设计=有 角色卡=7 团队=10 未完成任务=42 ponder核验=0`。

## [0.8.1] - 2026-10-31

### 修复：工作记忆不再丢失（扫描实证 12 天工作未落盘）

**实证**：scan 主会话 `session-25f8aa57` 跑到 10-31，但 `.jarvis/project.md` 停在 **10-19**、`board.json` 停在 **10-15** → **12 天工作只在上下文里**，换会话/压缩即"记忆没了"。同期该会话新建 148 个任务、只写 2 个文件、jarvis_* 仅 23 次。

- **① 记忆保鲜闸 `checkMemoryFresh`**：建队/派活/交活前检查 `.jarvis/project.md`/`board.json` 新鲜度，**超过 6 小时未更新直接拒绝**，要求先写回续接五件套；无 project.md 时（建队场景）强制先 `jarvis_store(save, itemType="project")`。
- **③ 会话快照 `jarvis_snapshot`**：把公司状态 + 团队未完成任务 + 记忆新鲜度写入 `.jarvis/sessions/<会话id>-<时间>.json`，长会话/阶段完成/收口前可随时留档，并回报"记忆已 N 小时未更新"。
- **② 抢救补录**：从 142MB 会话日志解析 86,300 行，生成 `.jarvis/docs/记忆补录-20261019至1031.md`（148 个任务、未决/风险项、关键决策、写入文件、jarvis 调用统计）——待用户确认后合并进 project.md。

## [0.8.0] - 2026-10-31

### 架构修复：jarvis 工作方式从「skill 灌入」升级为「system prompt 每请求固定注入」

**用户指出的结构性问题**：jarvis 协议靠 skill 一次性灌入上下文，长会话压缩后失效（scan 实证：1166 轮后蒸馏/会议/flowguard 全为 0）；插件形态应当**每一步都表达全量流程信息**。

- 新增 `ctx.systemPrompt.section({name:'luke-jarvis:protocol', order:118})`：把 **11 步完整流水线**（查记忆→判级→打磨→clarify闸→蒸馏→拆解→方案→build闸→建队→派活→盯控→收口）+ 4 条铁律**每次请求注入**，与 skill 无关、不受压缩影响。
- `inject` 增加 `systemPrompt` 服务。
- 与既有机械闸（gates.json / ponder-verify / captain 执行拦截）形成双保险：**提示词层每步可见 + 运行时层每步可拦**。

## [0.7.5] - 2026-10-31

### 修复：成员"裸干交付"的最后漏洞

**scan 实证**：活跃成员会话 `730ce4fd` 共 3002 次工具调用，其中 **`jarvis_*` 0 次**（bash 2768 次）；`.jarvis/gates.json` 只有 `clarify`；`ponder-verify/` 目录不存在（从未核验）。

根因：流程闸只拦 `create/create_task/reassign`，**没拦 `send_message`（下指令）和 `update_task`（交活）** → captain 用消息派活、成员 bash 干完直接 `completed`，ponder 全程不需要。

修复：

- **`agent_teams_update_task` 纳入闸门**；
- **成员交活闸前置到 captain/member 判断之前**（成员也受管）：任务标 `completed` 前必须有该任务的 `ponder-verify` PASS 记录，否则拒绝并给出 4 步操作指引（跑 step-guard 十阶段 → verify → `jarvis_ponder_check(taskId=…)` → 再 completed）；
- captain/CEO 的协调类任务豁免。

## [0.7.4] - 2026-10-24

### 新增：数字员工「企业文化」（不可协商，注入每个员工）

用户定义的最高优先级提示词：**"当前领域专家会怎么思考这些问题（要深度，不要广度）"**。落地两处，成员绕不过：

- **注入 agent-teams 成员 system prompt**（`members.js` 的 `memberPersona` 末尾追加 `JARVIS_CULTURE`）——每个成员一上线就带着它，与任务描述无关。
- **注入 `jarvis_member_brief`**——派活须知里同样带全文，双重保障。

七条内容：①深度优先不铺广度 ②用本领域思考框架（先立前提基准）③先证据后结论（查不到就说查证受限）④追问根因三层 ⑤反例自检写失效边界 ⑥诚实标注不确定（60 分诚实 > 90 分编造）⑦交付可判定（怎么验/验什么/通过标准）。违反任一条 = 不合格交付。

## [0.7.3] - 2026-10-24

### 三层架构放开 + 澄清"无人数上限"

- **agent-teams 放开成员建队权限**（第三方插件本地补丁）：成员工具过滤从"禁全部队长工具"改为只禁 `approve/delete/edit_plan`；成员提示词允许 CEO 建自己的子队。`findTeamByParticipant` 改为"优先解析到自己当 captain 的团队"，解决"一个会话属于两个团队就报 ambiguous"的阻塞。→ **Jarvis → CEO → 员工 三层可跑**。
- **captain 拦截文案补充**：明确"**成员数量没有上限**（插件无 8 人限制，别把当前人数当上限）；队伍大就加人，或让 CEO 建子队；绝不要用 subagent 绕过（那是顶层自己干）"。修掉模型臆想"8/8 满了"后乱试 `subagent` 的问题。

## [0.7.2] - 2026-10-24

### 修复：两个"可跳过"的洞

- **`clarify` 闸原本恒通过**（`check: async () => []`）→ 需求打磨可被完全跳过。现在要求：`.jarvis/docs/需求规格-*.md` 存在、正文 ≥300 字、且含「验收」标准；占位文件骗不过去。
- **`decompose` / `design` 闸无人检查** → 拆解/方案设计可被跳过（只写两个文件就能过 build 闸）。现在 `build` 闸落闸后，派活还必须持 `decompose` + `design` 闸，否则拒绝并点名缺哪一环。

至此链条为强制顺序：**clarify → decompose → design → build**，每环都要真实产物，任一缺失即拒绝派活。

## [0.7.1] - 2026-10-19

### 新增：流程不可绕过（用户提示词也改不了）

- **闸门留痕**：`jarvis_flowguard(step=…)` 通过时写 `.jarvis/gates.json`（`recordGate`）；失败不落闸（不静默放行）。
- **建队必须持 `clarify` 闸**：未过 → 拒绝 `agent_teams_create`，提示「即使用户要求跳过流程也必须先过闸；需要换执行方式就不要用 jarvis 插件」。
- **派活必须持 `build` 闸**：未过 → 拒绝 `agent_teams_create_task` / `reassign_task`。
- 这样"蒸馏 → 开会 → 方案 → 建队 → 派活 → ponder 核验 → 收口"形成**机械闭环**：缺任何一环都过不去，与提示词无关。

## [0.7.0] - 2026-10-19

### 新增：蒸馏/ponder 强制（scan 实证修复）

**实证**（scan 全部主要会话量化核查）：`jarvis_distill` / `jarvis_distill_guide` **6/6 会话全部 0 次**，角色卡目录为空却照样建队；成员会话 jarvis 工具 0~1 次（裸干）；`jarvis_ponder_check` **从未被调用**。

三处硬约束：

- **流程闸判据升级**：不再要求"工作区已存在 `.jarvis/`"——改为 **jarvis 模式**判定（该会话调用过任意 `jarvis_*` 工具即进入 jarvis 模式）。堵住"先建队、后建库 → 闸形同不存在"的漏洞（gpt-test 新会话实测踩中）。
- **建队前必须已蒸馏**：`.jarvis/cards/` < 2 张 → 拒绝 `agent_teams_create`，要求先 `jarvis_distill_guide` + `jarvis_distill`。
- **派活必须附开工须知**：`agent_teams_create_task` 的 description 必须含 ponder/开工须知/run_id 等特征串（否则成员不知道要跑 ponder 十阶段）；纯协调类任务在 subject 标【协调】豁免。
- **ponder 核验留痕 + 收口硬闸**：`jarvis_ponder_check` 新增 `taskId`，PASS 时写 `.jarvis/docs/ponder-verify/<taskId>-<runId>.json`；收口闸 `checkPonderVerify` 要求**每个已完成成员任务都有 PASS 核验记录**，否则 BLOCKED（captain/CEO 任务豁免）。

## [0.6.0] - 2026-10-19

### 新增：像素办公室一体化（PixOffice 内嵌）

jarvis 现在**自带**像素办公室界面（不再是外部服务）：插件用 `webServer.register` 托管静态页 + 提供快照接口，`company-state.json` 一变，画面里的人/任务/事件就动。

- **`office/`（内嵌静态资源）**：PixOffice 办公室场景（MIT 代码 + 素材，24MB），访问 `http://<dsh>/jarvis-office/`。
- **`src/host/office-bridge.js`（纯函数投影器）**：`company-state.json` → PixOffice 业务快照。映射：`working/reporting→running`、`meeting→blocked`、`idle/on_probation→queued`、`terminated→failed`；角色关键词→六个人物（`office-lead`/`code-agent`/`file-agent`/`app-agent`/`review-agent`/`data-agent`）；`meetings/recruiting/ceo/headhunter`→事件流。中文角色名用 FNV-1a 哈希生成合法稳定 id。
- **`GET /api/luke-jarvis/company`**：返回当前工作区投影后的快照（无 `company-state.json` 时返回空快照，不报错）。
- **`GET /jarvis-office/*`**：托管办公室页面。

数据流：`jarvis_company(action=...)` → `.jarvis/company-state.json` → 同进程投影 → 页面。**CEO 巡查/员工汇报/开除换人/猎头寻访/开会** 这些动作只要有写快照，画面上就能看到。

## [0.5.0] - 2026-10-19

### 新增：流程闸（`jarvisFlowGuard`，运行时机械拦截跳步）

**实证根因**（scan 会话，1166 轮 / 31 次压缩）：jarvis 技能正文在压缩中被丢弃，agent 只看到 28 个工具名 → 用 **1472 次 send_message + 1195 次 REA 抓包**直接当包工头；`jarvis_distill / jarvis_meeting / jarvis_perf / jarvis_flowguard / jarvis_project / jarvis_process` **全部 0 次调用**。文字协议拦不住，改为机械闸：

- `agent_teams_create / create_task / reassign_task / approve` 前：
  1. 工作区必须已有**需求规格**或**基线清单**（否则返回"先过需求闸"并拒绝）；
  2. `.jarvis/cards/` 必须已有 **≥2 张角色卡**（带队 + 岗位；否则返回"先蒸馏"并拒绝）。
- 仅对「jarvis 工作区 + 团队 captain」生效，非 jarvis 项目完全不受影响。
- 与既有 `captainExecutionGuard`（顶层不得亲自执行）叠加：顶层既不能自己干，也不能跳过蒸馏直接建队。

### 修复

- **技能文件同步**：`~/.dsh/skills/jarvis/SKILL.md` 原为 9-24 旧副本（201KB，缺严格模式/建队铁律/覆盖优先），已同步为仓库最新版（208KB）。

## [0.4.2] - 2026-10-12

### 变更：基线抽取器提升为**领域无关**

用户指出：覆盖细节能力必须是**领域无关**的（不只 webui 换皮，流程/文档/接口/设备/字段同样会丢覆盖面）。`jarvis_baseline` 的 kind 现为通用抽取器（非领域模板）：

- `web-ui` 页面目录+路由/菜单配置（按路径识别 router/menu，提取 `path:`/`to:`）
- `files` 按 roots 枚举文件
- `docs` 文档章节标题（md/txt/rst/adoc）
- `text` 文本条目（编号/列表 → 流程/SOP/需求清单）
- `api` 接口（OpenAPI `paths:` + 常见框架路由声明 `router.GET(...)`/`@GetMapping(...)`）
- `db` SQL 表/视图（`CREATE TABLE|VIEW`）
- `custom` 显式 items

配套：覆盖矩阵与收口硬闸本就领域无关（只认「基线清单-*.json → 覆盖矩阵-*.json」的引用闭合 + 状态收敛 + 终态有据）。

## [0.4.0] - 2026-10-12

### 新增：覆盖优先机制（防"改造类任务丢页面/丢功能"）

用户实测缺陷：让 jarvis 做 webui 换一套 UI（后端不变），交付后大量页面/子页面功能丢失、样式崩——根因是**没有"旧系统可枚举基线"，验收只抽查几页**。现补三件套：

- **`jarvis_baseline`（新工具）**：把旧系统变成可枚举基线——web-ui 扫页面目录(pages/views/screens)+路由/菜单配置（按**路径**识别 router/menu 文件，提取 `path:`/`to:` 路由表），files 按 roots 枚举文件，custom 传 items；产出 `.jarvis/docs/基线清单-<slug>.json+.md`。**基线必须来自真实可枚举来源，不许凭印象列举**。
- **`jarvis_coverage` 增加 `persist`/`slug`/`exemptions`**：把逐条覆盖矩阵落盘 `.jarvis/docs/覆盖矩阵-<slug>.json+.md`（含 coverage / r_plan / r_verify / r_contract / uncovered / exemptions），供收口闸读取。
- **flowguard `close` 硬闸 `checkCoverageGate`**：检测到基线清单 → 必须有对应覆盖矩阵，且「未覆盖（除 exemptions）= 0」且「r_verify = 100%」才放行，否则 BLOCKED（补实现或登记豁免+理由）。
- 协议/成员须知同步：改造/替换/移植/重构类任务必须走「建基线 → 建矩阵 → 逐条验收 → 覆盖率闸」，**静默丢功能/丢页面 = 一票打回**。

## [0.3.8] - 2026-10-12

### 修复

- **还原 parent 拆除补丁**（A2A 父子关系恢复——成员必须是 captain 子代理，回报才能唤醒 captain；上一版把成员"脱离"是方向错误）。
- **保留 signal 解耦补丁**（成员运行不再被 captain 单次工具调用信号杀掉——这是成员从秒死变为可持续干活的关键）。
- **协议回归原生闭环**：captain 派活后**同一回合内**等回报并验收，全部验收完成才结束回合；**严禁工作进行中重启 dsh web**（每次重启杀光在跑的成员，实证：某成员 113 次 bash 后因 17:18 重启被 abort）。

## [0.3.7] - 2026-10-12

### 修复（来自真实运行报错回执）

- **成员开工须知补两条铁律**：① 任何 `edit`/`write` 前**必须先 `read` 同一文件**（平台强制 read-before-edit，不读就改报 `file has not been read`）；② **自改场景**（改 luke-jarvis 插件/协议自身）必须备份 + `node --check` + 跑单测 + 回报回滚路径。
- **建队/派活操作铁律**（写入 `skills/jarvis.md` + `preset/agent.cordis.yml` + `preset/jarvis-captain.cordis.yml`）：① 加人前先 `agent_teams_status` 查重，同名会报 `member name "X" has already been used` → 复用或换名；② `create_task` 只登记，**真正拉起成员要用 `reassign_task`**；③ 成员**休眠/任务卡死** → `reassign_task` 唤醒，成员**在忙**（报 `member "X" is busy with tN`）→ **不要 reassign**，等它跑完或先处理 tN。
- **captain 拦截拒绝文案**同步加入查重与 busy 判断指引。

## [0.3.6] - 2026-10-12

### 变更

- **captain 拦截拒绝文案改为强制派活指令**：明确要求 ① `agent_teams_reassign_task`（唤醒休眠成员）② `agent_teams_create_task`（派新活）③ 只读用 read/glob/grep ④ 不要重试被拦工具——解决"拦住了自己干、但没转向派活、页面看不到子任务"的空转问题。

## [0.3.5] - 2026-10-12

### 修复

- **captain 执行拦截改为根层挂载 + 生效性诊断**：v0.3.4 的 guard 挂在 preset 作用域，实测覆盖不到 `standard` 会话（captain 仍执行 bash）。现改为在宿主根层 `- insert: jarvis-core` 挂载（plain-context guard = 全局），并加临时诊断日志 `/tmp/jarvis-captain-guard.log` 记录每次 deny-set 工具调用的 sid/cwd/captains，用于验证是否真拦截。

## [0.3.4] - 2026-10-12

### 新增

- **插件级「顶层 captain 不得亲自执行」硬拦截**（`tools.guard`）：对**已存在会话**同样生效（preset 在会话创建时固化、无法追溯修改的兜底）。规则：调用会话 = jarvis 工作区（有 `.jarvis/`）里某团队的 `captainSessionId` 时，拒绝执行类工具 `bash/pwsh/edit/write/subagent/workflow/ralph`；`read/glob/grep` 与 `agent_teams_*`/`jarvis_*` 不受影响；成员会话不受影响；逃生阀 = `.jarvis/allow-captain-exec`。
  - 背景：scan 某 captain 会话（preset=standard）亲手 bash 5.7 万次 + edit 1685 次，把活全干了。

## [0.3.3] - 2026-10-12

### 修复

- **`/jarvis 继续` 续跑意图**：原来"继续/接着上次/resume"会被判成模糊需求、反而反问用户"想做什么"（实测）。现识别为**续跑**：先读现状（jarvis_store check + project.md/board.json/lessons.md + agent_teams_status）→ 判身份（非 captain 无法接管旧团队，须回原会话或授权新建）→ 处理卡死任务（reassign 唤醒成员，顶层不顶替）→ 过 `jarvis_flowguard(execute)` → 派活续跑。续跑不等于新需求：不重新判领域、不重新建队。

## [0.3.2] - 2026-10-10

### 修复

- **自带预设 `preset/agent.cordis.yml` 补挂 luke-jarvis 插件**：原预设只有 Jarvis 人设、没有 jarvis_* 工具（用户实测"agent 预设里没有 jarvis"的根因）——现补 `- id: jarvis-core / name: luke-jarvis`。
- **新增严格预设 `preset/jarvis-captain.cordis.yml`**：顶层只派发——无 `tool-bash`/`tool-pwsh`/`tool-fs`（可写）/`delegation`（子代理），只留只读检索 + agent-teams + jarvis-core；顶层物理上不能自己干活，执行只能由成员完成。
- **README 安装说明修正**：dsh 0.2+ 不自动发现 `~/.dsh/.agent-presets`，必须在 profile 的 `cordis.patch.yml` 用 `- insert:` 显式注册（plugins 内联），否则预设不生效。

## [0.3.1] - 2026-10-10

### 变更

- **/jarvis 严格模式**：用户显式 `/jarvis` 时输出严格模式约束——① 能力自检（缺 jarvis_* 工具=明确告知"jarvis 能力未注册"并停止，不许普通会话硬做）；② 顶层只做接单/派发/盯控/回显，绝不亲自实现测试改文件；③ 执行一律派给团队成员，成员卡住用 reassign 唤醒而非顶层顶替；④ 每步过 jarvis_flowguard。
- `skills/jarvis.md`：新增「🔒 严格模式」协议段。
- `package.json`：version 0.3.0 → **0.3.1**；`README.md`：单测 199→200。

## [0.3.0] - 2026-10-10

### 变更

- **jarvis_flowguard execute 加"卡死任务必须 reassign"硬闸（scan 教训）**：未完成任务里 `claimed` 未交付、或 `attempt≥4` 且产出为空 → BLOCKED，要求 `agent_teams_reassign_task` 唤醒成员或换人，禁止顶层自己顶替。防"成员会话被 end-seed 后任务停在 claimed、没人管，captain 只能自己干"。
- `package.json`：version 0.2.9 → **0.3.0**；`README.md`：单测 196→199。

## [0.2.9] - 2026-10-10

### 变更

- **jarvis_flowguard execute 加"顶层不得自领执行任务"硬闸（scan 教训）**：`captain` 名下未完成的执行类任务 → BLOCKED，要求 `agent_teams_reassign_task` 派给团队成员（唤醒成员会话）；纯协调/验收/汇报类任务在 subject 标注【协调】豁免。防"成员会话死后 captain 自己 claim 任务干完 → 全是上层在干活"。
- `package.json`：version 0.2.8 → **0.2.9**；`README.md`：单测 193→196。

## [0.2.8] - 2026-10-09

### 修复

- **jarvis_flowguard build 步骤校验"需求规格"是否存在**（原只把"需求规格"列进 pre 但从不校验，导致 build 永远误报缺失）——存在则放行、不存在才 BLOCKED，与 decompose 一致。

## [0.2.7] - 2026-10-09

### 修复

- **jarvis_flowguard `recorded` 未完成时不返回**（schema 只声明 string，运行时若返回 null 会校验失败）——handler 在 recorded 为 null 时省略该字段，done=true 时才返回留痕路径。

## [0.2.6] - 2026-10-09

### 修复

- **jarvis_flowguard 输出 schema 补 `step`/`recorded` 字段**（运行时 additionalProperties:false 校验失败 → 工具实际不可用的 bug）——handler 返回了这两个字段但 schema 未声明，导致调用即报"invalid output"。现在正常返回 verdict/ok/step/missing/recorded/next。

## [0.2.5] - 2026-10-09

### 变更

- **jarvis_flowguard build 加"建队人才层前置硬闸"（glm-test 教训）**：建队派活前必须存在 猎头卡 + 带队/CEO卡；若已有团队，每个成员岗位必须存在对应角色卡（`.jarvis/cards/`）。缺任一 → BLOCKED，提示"先蒸馏猎头→CEO→各岗位角色卡再建队"。防"跳过蒸馏、直接建普通角色队"再次发生。无 fs 环境放行（不误拦）。
- `package.json`：version 0.2.4 → **0.2.5**。
- `README.md`：版本徽标 v0.2.5、单测 189→193。

## [0.2.4] - 2026-10-08

### 新增

- **jarvis_lesson（第 23 个工具）**：进度经验结构化器（ws8634 八类问题归档借鉴——防"自由文本教训不可检索/不可归因/不可复用"）：每条教训统一为 分类/主责/现场标记/修向/状态/复现脚本 六字段，机械校验缺项并输出可直接写入 .jarvis/lessons.md 的规范条目。模式：schema=字段规范 / validate=校验教训文本是否结构化（状态必须 open/fixed/verified，禁模糊状态）/ entry=从字段渲染规范条目。任何教训沉淀前先过本工具，防止"记了就以为解决了/同类问题反复踩"。

### 变更

- **jarvis_review 加可证伪预期门禁（ws8634 Evolution adopt 借鉴）**：裁决若构成"采纳方案/对外承诺/宣称改进"，必须带 expected_effect（如果有效应观察到什么：指标/场景+阈值+时限）；缺预期或预期空泛 → falsifiableGate=false 打回补预期，防"采纳了但没用/宣称改进实则没变"。
- **jarvis_store save lesson 提示须过 jarvis_lesson 结构化**：写入 lessons.md 前强制走结构化工具。
- `package.json`：version 0.2.3 → **0.2.4**。
- `README.md`：版本徽标 v0.2.4、单测 116→189。

## [0.2.3] - 2026-09-03

### 新增

- **jarvis_coverage（第 22 个工具）**：覆盖核查器（收口前自动硬闸——防"漏细节"）：输入源清单（如需求规格条目）+ 目标清单（方案落点/测试用例/交付状态，每条 refs 声明覆盖谁+status+evidence）→ 自动报 未覆盖（哪条需求无落点）/悬空引用/未收口（in_progress 当完成）/终态无证据（自报式通过）。**领域无关**：只查"清单对清单的引用闭合+状态收敛+终态有据"，清单类型由 CEO 现场定义，零领域预设（制造业需求清单/软件需求清单同样适用）。
- **jarvis_taskgraph（第 21 个工具）**：任务编排图校验器（CEO 派活前的硬产物闸——学 HuggingGPT 依赖图思想）：校验任务清单的 依赖闭环（无悬空）/无自依赖/无循环依赖/每任务验收可判定/有依赖须写输入来源/拓扑分层并行建议。**任务类型不预设枚举**（领域无关，CEO 按需求现场拆）；只做结构健康检查不替代 CEO 判断。产物沉淀 docs/任务编排-*.md 且可写入 company-state tasks 表（3D 任务看板数据源）。M/L 级派活前必经闸，S 级简版。

### 移除

- **web 黑板面板按钮+浮层（Client 半边）**：`src/client/plugin.js` 整文件删除（0.2.2 引入的"📋 黑板"会话头部按钮 + 15s 轮询浮层）——只读弹窗无操作能力、与对话流重复，实际价值低。**host 侧数据/API 全保留**（`.jarvis/board.json` + `/api/luke-jarvis/board` + `jarvis/board` RPC），3D 办公室阶段重新设计呈现（如公司大厅可视化嵌公司状态快照，黑板未决项并入）。

### 变更

- `package.json`：version 0.2.2 → **0.2.3**；移除 `dsh.client` 声明与 `exports["./client"]`；`src/` 仅剩 `host/`。
- `README.md`：版本徽标 v0.2.3、单测 104→110、verify 40→43、3D 节补 tasks 表。
- `docs/ARCHITECTURE.md`：**重写对齐 v0.2.3 现状**（旧版停在 13 步/18 工具/62 测试的早期架构）。

## [0.2.2] - 2026-08-28

### 新增

- **web 黑板面板（Client 半边）**：会话头部"📋 黑板"按钮 + 浮层展示 `.jarvis/board.json` 的未决项/阻塞/决策（15s 自动刷新，Host RPC `jarvis/board` 读取）。**仅当前会话工作区存在 .jarvis/（用了 /jarvis）才显示**——不入侵其他会话/插件。
- `dsh.client` 声明：bundle 的 client 半边接入 web clientModules 扫描（此前 client 半边为空，web 无渲染）。

## [0.2.1] - 2026-08-28


### 新增

- **jarvis_update（第 19 个工具）**：插件版本检测器——对比本地 package.json version vs GitHub 远程最新 release tag（git ls-remote），判断是否有新版本；有新版本输出 CHANGELOG 摘要 + 升级步骤（解包覆盖 node_modules + 重启 dsh web）。网络/git 不可用时如实报告"无法检测"，不编造版本号。
- **员工卡强化协议**：每个员工卡必须拥有"这位真实大佬自己的思维"——以人物视角独立思考（不迎合用户/角色卡/会议从众），关键决策以人物视角跑 ponder 满血十阶段；`jarvis_essence` 检出迎合即打回。
- **空闲积累业务深度**：员工未分配任务/等待时不空转——读 `.jarvis/project.md`+board+lessons 吃透业务，多跑 ponder 对职责相关未决问题预演，产出"我的业务理解"写黑板；发现依赖未明主动对齐。

## [0.2.0] - 2026-08-28


### 新增

- **jarvis_clarify（第 18 个工具）**：需求澄清引导器——需求模糊时 CEO 专业分析先行（5 角度候选问题）+ 蒸馏触发 T1-T5 机械可判 + 三阶提问（开放→聚焦→确认，每轮≤2 问）+ 双人协作方案 + 澄清完成判定。阶段一协议升级为"引导用户"而非"干等/代为澄清"。
- **jarvis_release rollback 回滚**：任何领域交付物改错可 undo，必带原因留痕。
- **jarvis_perf 阶段性完成度考核**：`stageStatus` 参数（pending=阶段未到→待考核不计 0 产出 / assigned+in_progress=按阶段结果 / due=到期未完成才不达标）+ `stageRequirement` 阶段要求基准；连续 2 次不达标才换人，防"任务未分配误判 0 产出"。
- **满血 ponder 必用**：`jarvis_think_deep` 全 stakes（high/medium/low）加载 ponder 完整十阶段，禁止轻量七段替代；低赌注精简 agent 规模但阶段一个不少；run_id 溯源。
- **猎头模式 + 阶段产出闭环**：员工领任务后规定阶段性产出（里程碑/要求/到期）；员工可主动发起猎头（能力缺口→CEO 批准→现场蒸馏补强顾问）。
- **人事角色接入猎头补位**：CEO 考核不合格→通知人事（领域 HR 角色）猎头补位；人事非固化卡，建队时与 CEO 一起现场蒸馏领域 HR 大佬。
- **企业级治理**：
  - 版本管理机制（铁律）：任何领域交付物版本化
  - 权限职责分离矩阵：主面板/CEO/人事/员工边界 + 职责分离原则（考核者≠被考核者唯一裁决者）
  - 风险登记册：汇总 + 升级阈值（高风险/连续未缓解→升级）
  - 数据分级：公开/内部/机密三级，机密脱敏保护
  - 成本核算：ponder 满血成本可控 + 超支预警

### 变更

- **两层架构落地**：CEO 全程接管团队运营（建队后派活/盯控/换人由 CEO 设计、主面板代执行并署名 CEO）；员工只认 CEO 不认"队长"（平台 member 无 create_task 权限的现实约束）。
- **人事定位修正**：不是固化卡，是建队时与 CEO 一起现场蒸馏的领域 HR 大佬。

### 修复

- 防 0 产出误判：jarvis_perf 对"阶段未到/任务未分配"的员工不计不达标、不累计、不触发换人。

## [0.1.0] - 2026-08-27（初始发布）

### 新增

- **17 个 jarvis_\* 工具 + /jarvis 单命令入口**：
  - 接单分级 `jarvis_project`、项目记忆库 `jarvis_store`（check/scaffold/save/reuse）、流程设计 `jarvis_process`（无领域预设）
  - 蒸馏三件套 `jarvis_distill_guide`（提炼独有 HOW）/ `jarvis_distill`（结构+深度双闸≥60）/ `jarvis_fidelity`（保真度）
  - 思考与裁决 `jarvis_think` / `jarvis_think_deep`（七段对抗）/ `jarvis_review`（裁决）/ `jarvis_essence`（本质四查）
  - 协同与会议 `jarvis_collab`（四要素）/ `jarvis_meeting`（kickoff/cycle/close）/ `jarvis_board`（黑板）
  - 盯人与换人 `jarvis_perf`（5 维评估）/ 问题上行 `jarvis_escalate`（风险三件套）/ 能力补足 `jarvis_capability`
  - 交付契约 `jarvis_release`（版本快照/清单/留痕/状态）
- **两层架构**：Jarvis=主面板（对客户唯一接口），CEO=团队内角色（蒸馏出的真实大佬卡，带队+盯人+换人）。
- **蒸馏方法论**：借鉴 distilly(24k★)——7 品味原则（长文>碎片/争议>共识/变化>固定/一手>二手/讲过程>传记/重复模式>金句/失败>成功）+ 来源分级 + 黑名单源 + 6 类 HOW 指纹 + 验证锚点 + 防通用话术。
- **项目记忆库 `.jarvis/`**：prototypes（真实人物原型）/ cards（虚拟人物卡）/ process / components / board / project.md（项目细节+沟通留痕）/ lessons（经验）。AI 识别到项目直接读记忆继续，不用重分析源码。
- **版本化交付**：jarvis_release 快照/清单/状态/沟通留痕——乙方永远能说清"交付了什么、等什么确认"。
- **防 bug 铁律**：蒸馏深度硬闸（空洞卡一票否决）、问题上行不许跳过、能力补足三级路径、流程缺失=客户提 bug 温床。

### 文档

- `docs/ARCHITECTURE.md`：与代码逐条核对的真实执行架构（13 步回执 / 18 工具 / 技能阶段对应 / 铁律——**0.2.3 已重写**：判领域分支执行流 / 21 工具 / 产物闸体系 / 公司状态数据源）
- `docs/RELEASE.md` / `docs/PUSH.md` / `docs/UPGRADE-20260828.md`

[0.2.3]: https://github.com/ljjluke/luke-jarvis/releases/tag/v0.2.3
[0.2.2]: https://github.com/ljjluke/luke-jarvis/releases/tag/v0.2.2
[0.2.1]: https://github.com/ljjluke/luke-jarvis/releases/tag/v0.2.1
[0.2.0]: https://github.com/ljjluke/luke-jarvis/releases/tag/v0.2.0
<!-- [0.1.0]: 初始发布（本仓库第一个带 tag 的发布为 v0.2.0；0.1.0 为无 tag 的历史起点） -->
