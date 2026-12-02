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
  // 不列 luke-jarvis / ponder-skill：公共能力由**根层**（bundle 的 cordis.patch.yml insert）提供，
  // 所有预设会话都能看到（实证：jarvis-captain 预设只列 15 行、无 luke-jarvis，其会话工具清单
  // 照样有 jarvis_* 38 个 + ponder_* 5 个）。
  // 说明（实证更正）：工具名冲突只发生在**同一个 scope** 内（NamedEntries.insert 见重名抛错）；
  // 不同 scope 各建一表，同名合法（根层 jarvis-core 出现两处仍正常运行即证）。
  // 因此岗位预设即便再列 luke-jarvis 也不会"炸"——这里不列是取舍：精简清单、避免重复声明漂移、
  // 让公共能力的升级统一跟随根层。
]

/**
 * 注册/更新一个岗位预设（幂等）：存在则先 unregister 再生效新配置；否则新建。
 * @param agentPresets ctx 的 agentPresets 服务（jarvis inject 得到的）
 * @param role 岗位名
 * @param extraPlugins 岗位专属插件包名数组（已装！未装会被 mount 拒绝）
 * @returns { ok, id, reason, disposition }
 */
export async function registerRolePreset(agentPresets, role, extraPlugins = [], explicitId) {
  const out = { ok: false, id: String(explicitId || '') || rolePresetId(role), reason: '', disposition: null }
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
  const fallback = String(process.env.JARVIS_MEMBER_PRESET || 'jarvis-org')
  const id = rolePresetId(role)
  try {
    if (typeof agentPresets.definitions === 'object' && agentPresets.definitions && agentPresets.definitions.has && agentPresets.definitions.has(id)) {
      // 存在也要确认没坏：activate 失败的预设在 resolve 时会报 broken；
      // 选中坏预设 = 成员创建失败（applyChildComposition→presets.mount 抛错），比回退更糟。
      const record = agentPresets.definitions.get(id)
      if (record && record.broken !== void 0) return fallback // 坏预设：直接回退，不能再走下面的 list 分支
      if (record) return id
      // 有 broken/diagnostic 信息时不选中（回退公共预设），避免派活失败且静默。
    }
  } catch { /* 无 definitions 暴露时回退 */ }
  try {
    if (typeof agentPresets.list === 'function') {
      const items = agentPresets.list()
      const ids = (Array.isArray(items) ? items : []).map((x) => (x && (x.id || x.config?.id)) || x).map(String)
      if (ids.includes(id)) return id
    }
  } catch { /* 回退 */ }
  return fallback
}

// ── v0.16.4：岗位预设持久化（进程内 register 在 dsh-web 重启即丢）──
// 存 <dshHome>/profiles/<profile>/jarvis-role-presets.json，形如：
//   { version: 1, presets: [{ id, role, extraPlugins: [...] }] }
// 不与 cordis.patch.yml 的 presets:auto 区混杂（那块由 build-preset-patches.mjs 生成，
// 手工插入会被 --check 判为漂移）。
/** 岗位预设持久化文件路径（找不到 profile 目录时返回 null）。 */
export function rolePresetsStorePath(dshHome, profile) {
  try {
    const path = _require('node:path')
    const fs = _require('node:fs')
    const home = String(dshHome || '').trim() || path.join(_require('node:os').homedir(), '.dsh')
    const name = String(profile || 'web').trim() || 'web'
    const dir = path.join(home, 'profiles', name)
    if (!fs.existsSync(dir)) return null
    return path.join(dir, 'jarvis-role-presets.json')
  } catch { return null }
}
/** 读回持久化的岗位预设（损坏/缺失返回空数组，绝不抛）。 */
export function loadRolePresets(storePath) {
  try {
    const fs = _require('node:fs')
    if (!storePath || !fs.existsSync(storePath)) return []
    const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'))
    const list = parsed && Array.isArray(parsed.presets) ? parsed.presets : []
    return list.filter((x) => x && typeof x.id === 'string' && x.id.trim()).map((x) => ({
      id: String(x.id),
      role: String(x.role || ''),
      extraPlugins: Array.isArray(x.extraPlugins) ? x.extraPlugins.map(String) : [],
    }))
  } catch { return [] }
}
/** 记住一个岗位预设（按 id 去重 upsert），原子写。 */
export function rememberRolePreset(storePath, entry) {
  try {
    const fs = _require('node:fs')
    const path = _require('node:path')
    if (!storePath) return false
    const existing = loadRolePresets(storePath)
    const idx = existing.findIndex((x) => x.id === entry.id)
    const row = { id: String(entry.id), role: String(entry.role || ''), extraPlugins: Array.isArray(entry.extraPlugins) ? entry.extraPlugins.map(String) : [] }
    if (idx >= 0) existing[idx] = row
    else existing.push(row)
    const payload = { version: 1, updatedAt: new Date().toISOString(), presets: existing }
    fs.mkdirSync(path.dirname(storePath), { recursive: true })
    const tmp = storePath + '.' + process.pid + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n')
    fs.renameSync(tmp, storePath)
    return true
  } catch { return false }
}
/** 启动时把持久化的岗位预设全部重新注册（幂等；失败的跳过并返回 reasons 供日志）。 */
export async function restoreRolePresets(agentPresets, storePath) {
  const out = { restored: [], failed: [] }
  const list = loadRolePresets(storePath)
  for (const row of list) {
    try {
      const r = await registerRolePreset(agentPresets, row.role, row.extraPlugins, row.id)
      if (r.ok) out.restored.push(r.id)
      else out.failed.push({ id: r.id, reason: r.reason })
    } catch (e) {
      out.failed.push({ id: row.id, reason: String((e && e.message) || e) })
    }
  }
  return out
}
