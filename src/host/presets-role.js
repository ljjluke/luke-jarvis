/** 岗位级动态预设（v0.16.2）——CEO 用领域知识为岗位分配能力，注册成 ${JARVIS 预设}，派活时按岗位选。
 *
 * 背景（用户定调）：预设不是固定的，不同领域/岗位能力不同；工作过程中出现新岗位时也要能新增预设。
 * DSH 的 preset 由插件注册（agentPresets.register，Duplicate id 抛错、进程内有效）；jarvis 注入 agentPresets 后
 * 可在运行时注册岗位预设。plugins 必须引用**已装包**（未装的包 mount 时会失败），所以注册前先按 provision 探测。
 */
import { createRequire } from 'node:module'
const _require = createRequire(import.meta.url)

/** 岗位预设 id：jarvis-role-<safeRole>（避免非法字符）。 */
export function rolePresetId(role) {
  const safe = String(role || '').trim().replace(/[^A-Za-z0-9一-龥]/g, '_').replace(/_+/g, '_')
  return 'jarvis-role-' + (safe || 'member')
}

/** jarvis-org 的基础插件清单（每个岗位预设都继承这套公共能力 + 岗位专属）。
 *  从当前已装的 jarvis-org 预设里读取（保证与主预设一致）；读不到用内置最小集。 */
const BASE_PLUGIN_NAMES = [
  '@deepseek-ai/dsh-tool-bash',
  '@deepseek-ai/dsh-tool-fs',
  '@deepseek-ai/dsh-tool-fs-search',
  '@deepseek-ai/dsh-skill-filesystem',
  '@deepseek-ai/dsh-tool-skill',
  '@deepseek-ai/dsh-tool-subagent',
  '@deepseek-ai/dsh-tool-subagent-control',
  '@deepseek-ai/dsh-tool-web',
  '@deepseek-ai/dsh-tool-ask-user',
  '@deepseek-ai/dsh-tool-todo',
  'luke-jarvis',
]

/**
 * 注册/更新一个岗位预设（幂等）：存在则先 unregister 再生效新配置；否则新建。
 * @param agentPresets ctx 的 agentPresets 服务（jarvis inject 得到的）
 * @param role 岗位名
 * @param extraPlugins 岗位专属插件包名数组（已装！未装会被 mount 拒绝）
 * @returns { ok, id, reason, disposition }
 */
export async function registerRolePreset(agentPresets, role, extraPlugins = []) {
  const out = { ok: false, id: rolePresetId(role), reason: '', disposition: null }
  if (!agentPresets || typeof agentPresets.register !== 'function') {
    out.reason = 'agentPresets 服务不可用（插件未注入 agentPresets）——无法动态注册岗位预设'
    return out
  }
  const id = out.id
  const plugins = []
  for (const name of BASE_PLUGIN_NAMES) plugins.push({ id: 'p-' + name.replace(/[^A-Za-z0-9]/g, '_'), name })
  for (const name of (Array.isArray(extraPlugins) ? extraPlugins : [])) {
    if (typeof name !== 'string' || !name.trim()) continue
    plugins.push({ id: 'p-' + name.replace(/[^A-Za-z0-9]/g, '_'), name: name.trim() })
  }
  const definition = {
    id, name: '贾维斯岗位 · ' + String(role || '成员'),
    description: '岗位专属预设（动态注册）：公共能力 + 岗位专属插件；由 CEO 用领域知识在派活前分配。',
    order: 30,
    plugins,
  }
  try {
    // 幂等：已存在则先注销（register 对重复 id 抛错）
    try {
      if (typeof agentPresets.definitions === 'object' && agentPresets.definitions && agentPresets.definitions.has && agentPresets.definitions.has(id)) {
        // 内部 Map 暴露时直接删（registry 实现里 definitions 是 Map）
        agentPresets.definitions.delete(id)
      }
    } catch { /* 走 register 失败分支 */ }
    const disp = await agentPresets.register(definition)
    out.ok = true
    out.disposition = disp
  } catch (e) {
    out.reason = String((e && e.message) || e)
  }
  return out
}

/** 从角色卡/岗位名推断该用哪个预设：优先已注册的 jarvis-role-<id>，否则 jarvis-org。 */
export function pickMemberPreset(agentPresets, role, explicitPreset) {
  if (explicitPreset) return String(explicitPreset)
  const id = rolePresetId(role)
  try {
    if (typeof agentPresets.definitions === 'object' && agentPresets.definitions && agentPresets.definitions.has && agentPresets.definitions.has(id)) return id
  } catch { /* 无 definitions 暴露时回退 */ }
  try {
    if (typeof agentPresets.list === 'function') {
      const items = agentPresets.list()
      const ids = (Array.isArray(items) ? items : []).map((x) => (x && (x.id || x.config?.id)) || x).map(String)
      if (ids.includes(id)) return id
    }
  } catch { /* 回退 */ }
  return String(process.env.JARVIS_MEMBER_PRESET || 'jarvis-org')
}
