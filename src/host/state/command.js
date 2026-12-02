/** 能力台（UI → 35 个 jarvis 工具的真实执行通道）。

 *  为什么需要它：UI 之前只有只读快照，用户要求"能力全部接入"。
 *  设计原则（不绕过插件的硬闸）：
 *   ① UI 只能调 `jarvis_*` 这 34 个工具，别的（read/write/bash/agent_teams_*）一律拒绝；
 *   ② 执行走宿主真实的 `tools.execute`，因此 **captain 闸 / 阶段闸 / 流程闸照常生效** ——
 *      UI 点一下不能变成"绕过闸"的后门；被闸拦住时把拒绝原因如实返回给界面；
 *   ③ 必须绑定一个真实活动会话（agent）：工具要按该会话的 cwd 落盘，且闸按该会话判定；
 *   ④ 每次调用落一条 `command` 事件，界面/时间轴/审计都能看到"谁在什么时候点了什么"。
 */
import { TOOLS } from '../tools/index.js'
import { invokeNestedTool } from '../tools/contract.js'
import { createJarvisEngine } from '../engine.js'
import { recordProgress } from './progress.js'

/** 工具分组（纯展示用，方便界面归类；未知工具落到 other）。 */
export const TOOL_GROUPS = {
  '需求与规划': ['jarvis_project', 'jarvis_clarify', 'jarvis_taskgraph', 'jarvis_process', 'jarvis_collab'],
  '人才与角色': ['jarvis_distill_guide', 'jarvis_distill', 'jarvis_fidelity', 'jarvis_member_brief', 'jarvis_perf', 'jarvis_capability', 'jarvis_provision'],
  '记忆与知识': ['jarvis_store', 'jarvis_lesson', 'jarvis_snapshot', 'jarvis_board', 'jarvis_essence', 'jarvis_recall', 'jarvis_mind'],
  '流程与闸': ['jarvis_flowguard', 'jarvis_ticket', 'jarvis_escalate', 'jarvis_review'],
  '交付与验收': ['jarvis_baseline', 'jarvis_coverage', 'jarvis_fingerprint', 'jarvis_release', 'jarvis_dispatch_task'],
  '运行与协作': ['jarvis_meeting', 'jarvis_company', 'jarvis_update', 'jarvis_gc'],
  '深度思考': ['jarvis_think', 'jarvis_think_deep', 'jarvis_ponder_check', 'jarvis_session_audit'],
  '自进化闭环': ['jarvis_report_issue', 'jarvis_issue_sync', 'jarvis_release_check'],
}

/** 工具元数据（给界面渲染表单用）。派生自真实 TOOLS，不手抄。 */
export function toolSpecs() {
  const byName = new Map()
  for (const [group, names] of Object.entries(TOOL_GROUPS)) {
    for (const n of names) byName.set(n, group)
  }
  return TOOLS.map((t) => ({
    name: t.name,
    group: byName.get(t.name) || 'other',
    description: String(t.description || '').trim(),
    parameters: t.parameters || { type: 'object', properties: {} },
    required: Array.isArray((t.parameters || {}).required) ? t.parameters.required : [],
    invokable: true,
  }))
}

const INVOKABLE = /^jarvis_[a-z_]+$/

/** 轻量参数校验/规整：只挡"明显不可能执行"的调用，深校验交给工具自己（并如实回传错误）。 */
export function normalizeArgs(spec, rawArgs) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {}
  const props = (spec.parameters && spec.parameters.properties) || {}
  const errors = []
  for (const key of spec.required) {
    const v = args[key]
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0)) {
      errors.push(`缺少必填参数 ${key}`)
    }
  }
  for (const [key, schema] of Object.entries(props)) {
    if (!(key in args) || args[key] === undefined || args[key] === null) continue
    const v = args[key]
    const type = String((schema && schema.type) || '')
    if (type === 'number' || type === 'integer') {
      const n = typeof v === 'number' ? v : Number(String(v).trim())
      if (!Number.isFinite(n)) errors.push(`${key} 需要数字`)
      else args[key] = type === 'integer' ? Math.round(n) : n
    } else if (type === 'boolean') {
      if (typeof v === 'string') args[key] = /^(true|1|yes|是)$/i.test(v.trim())
    } else if (type === 'array') {
      if (typeof v === 'string') {
        const s = v.trim()
        if (s.startsWith('[')) {
          try { args[key] = JSON.parse(s) } catch { errors.push(`${key} 不是合法 JSON 数组`) }
        } else {
          args[key] = s ? s.split('\n').map((x) => x.trim()).filter(Boolean) : []
        }
      }
      const itemType = String((schema.items && schema.items.type) || '')
      if (Array.isArray(args[key]) && itemType === 'number') args[key] = args[key].map((x) => Number(x)).filter(Number.isFinite)
      if (Array.isArray(args[key]) && itemType === 'string') args[key] = args[key].map((x) => String(x))
    } else if (type === 'string') {
      if (typeof v !== 'string') args[key] = String(v)
    } else if (type === 'object' && typeof v === 'string') {
      try { args[key] = JSON.parse(v) } catch { errors.push(`${key} 不是合法 JSON 对象`) }
    }
  }
  return { args, errors }
}

/** 在活动会话里找与工作区匹配的 agent（含 jarvis 会话优先）。 */
export function pickAgent(agents, projectDir) {
  let list = []
  try { list = agents && typeof agents.list === 'function' ? agents.list() : [] } catch { list = [] }
  const withCwd = (Array.isArray(list) ? list : [])
    .map((a) => ({ agent: a, cwd: String((a && a.session && a.session.header && a.session.header.cwd) || '') }))
    .filter((x) => x.cwd)
  if (!withCwd.length) return null
  // v0.16.9：**禁止跨工作区回退**。原实现 `sameDir.length ? sameDir : withCwd` 会在目标工作区
  //   没有活跃会话时借用其它工作区的 agent，随后调用方把 projectDir 覆盖成该 agent 的 cwd，
  //   导致工具把文件写到错误的工作区（实证：dba 的调用落盘到了 /opt/work/other）。
  //   没有匹配就返回 null，由调用方明确报错——宁可让用户开一个会话，也不静默写错地方。
  const sameDir = withCwd.filter((x) => x.cwd === projectDir)
  if (!sameDir.length) return null
  return sameDir[sameDir.length - 1].agent
}

export function sessionFacts(agents) {
  let list = []
  try { list = agents && typeof agents.list === 'function' ? agents.list() : [] } catch { list = [] }
  return (Array.isArray(list) ? list : []).map((a) => ({
    id: String((a && a.session && a.session.id) || ''),
    cwd: String((a && a.session && a.session.header && a.session.header.cwd) || ''),
    status: String((a && a.status) || 'unknown'),
  })).filter((s) => s.id)
}

/**
 * 执行一个 UI 发起的工具调用。
 * @returns {{ok:boolean, tool:string, result?:string, value?:unknown, error?:string, denied?:boolean, elapsedMs?:number}}
 */
export async function runCommand({ ctx, projectDir, tool, args, agent, signal, allowNoAgent }) {
  const name = String(tool)
  if (!INVOKABLE.test(name)) return { ok: false, tool: name, error: `只允许调用 jarvis_* 工具（收到：${name}）` }
  const spec = TOOLS.find((t) => t.name === name)
  if (!spec) return { ok: false, tool: name, error: `未知工具：${name}（能力台只暴露 37 个 jarvis 工具）` }
  const specMeta = toolSpecs().find((t) => t.name === spec.name)
  const { args: norm, errors } = normalizeArgs(specMeta, args)
  if (errors.length) return { ok: false, tool: spec.name, error: errors.join('；') }
  if (norm.projectDir === undefined && (spec.parameters?.properties || {}).projectDir) norm.projectDir = projectDir
  // 层① 机器进度流水：界面/能力台调用同样要记（含被校验拒绝的情况）。
  // 否则「客户在界面上重试/验收」这类关键动作，压缩后无迹可查。
  // 放在校验与执行之间：无论后续成功/失败/被拒，都先留一条意图记录。
  try { recordProgress(projectDir, spec.name, norm, { ok: null }) } catch { /* 落盘失败不扩散 */ }
  const toolsSvc = ctx && typeof ctx.get === 'function' ? ctx.get('tools') : undefined
  if (!toolsSvc || typeof toolsSvc.execute !== 'function') {
    return { ok: false, tool: spec.name, error: '宿主没有 tools 服务，能力台不可用' }
  }
  // v0.16.10：初始化通道（jarvis_store scaffold）允许无会话——空工作区第一次必然没有 agent。
  //   其它工具一律仍要求活跃会话（工具执行依赖 agent 的 ctx）。
  if (!agent && !allowNoAgent) return {
    ok: false, tool: spec.name,
    error: `工作区 ${projectDir} 没有活跃会话（为避免把文件写到其它项目，本次调用已拒绝）——请先在该工作区打开一个会话，或带 ?agent=<该工作区的会话id>`,
  }
  const startedAt = Date.now()
  const callId = `jarvis-ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  // 架构变更（对齐 dsh-superagent）：执行与 command 事件审计统一走 core Engine
  // （Engine 是 command 事件的唯一写者；本函数只保留 glue 职责：校验/规整/找会话）。
  const engine = createJarvisEngine({ projectDir })
  const note = (ok, msg) => {
    try { recordProgress(projectDir, spec.name, norm, { ok, note: msg || '' }) } catch { /* 落盘失败不扩散 */ }
  }
  const out = await engine.runCommand({
    projectDir,
    tool: spec.name,
    args: norm,
    startedAt,
    // ⚠️ DSH 契约是 execute({calls:[ToolCallBlock], signal, agent}) → ToolBatchResult，
    //    旧写法 {callId, name, arguments} 会让 batch.ts 抛 TypeError（"Tool batch execution failed"）。
    //    invokeNestedTool 统一解构，并适配 engine.runCommand 期望的 {isError, value, content} 形态。
    execute: async () => {
      const r = await invokeNestedTool(toolsSvc, { name: spec.name, args: norm, agent, signal: signal || AbortSignal.timeout(120000), callId })
      return {
        isError: r.isError,
        value: r.value,
        // engine.runCommand 的 textOf 只读 content 里的 text block
        content: (r.content && r.content.length) ? r.content : [{ type: 'text', text: r.isError ? (r.error || '工具执行失败') : JSON.stringify(r.value ?? {}, null, 2) }],
        ...(r.isError ? { error: { message: r.error } } : {}),
      }
    },
  })
  note(!out || out.ok !== false, out && out.ok === false ? String(out.error || '') : '')
  return out
}
