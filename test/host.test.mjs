// 宿主半侧离线测试：用假的 ctx / 假注册表 / 假 HTTP 把状态机、遮蔽 provider、工具和 API 跑一遍。
// 运行：node test/host.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-panel-test-'))
const DSH_HOME = path.join(tmp, 'dsh-home')
fs.mkdirSync(path.join(DSH_HOME, 'skills'), { recursive: true })
process.env.DSH_HOME = DSH_HOME

function writeSkill(dir, name, desc) {
  const d = path.join(dir, name)
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + desc + '\n---\n\n# ' + name + '\n\nbody\n', 'utf8')
}
writeSkill(path.join(DSH_HOME, 'skills'), 'alpha', 'Alpha skill')
writeSkill(path.join(DSH_HOME, 'skills'), 'beta', 'Beta skill')

const { apply } = await import('../index.js?test=' + Date.now())

/* ---------- 假 ctx ---------- */
const tools = new Map()
const listeners = new Map()
const cleanups = []
let routeHandler = null

const baseSkills = [
  { name: 'alpha', description: 'Alpha skill', invocation: { modelInvocable: true, userInvocable: true }, source: 'user-dsh', provider: 'filesystem' },
  { name: 'beta', description: 'Beta skill', invocation: { modelInvocable: true, userInvocable: true }, source: 'user-dsh', provider: 'filesystem' },
  { name: 'gamma', description: 'Gamma skill', invocation: { modelInvocable: true, userInvocable: true }, source: 'bundled', provider: 'filesystem' },
]
/** scope -> { provider, control, invalidations } */
const providers = new Map()
let invalidateCount = 0

const skillsService = {
  async snapshot(lookup = {}) {
    const list = baseSkills.map(s => ({ ...s, invocation: { ...s.invocation } }))
    const reg = providers.get(lookup.scope)
    if (reg) {
      const cands = await reg.provider.list()
      for (const c of cands) {
        const i = list.findIndex(x => x.name === c.name)
        if (i >= 0) list[i] = c
        else list.push(c)
      }
    }
    return { skills: list, complete: true }
  },
}

function makeAgent(id) {
  const scopedSkills = {
    registerProvider(create) {
      const control = {
        signal: new AbortController().signal,
        invalidate() { reg.invalidations += 1; invalidateCount += 1 },
      }
      const provider = create(control)
      const reg = { provider, control, invalidations: 0, disposed: false }
      providers.set(agent, reg)
      return () => { reg.disposed = true; providers.delete(agent) }
    },
  }
  const scopedPrompt = {
    section(def) { sections.set(def.name, def); return () => sections.delete(def.name) },
  }
  const agentCtx = {
    inject(deps, cb) {
      const scopedCtx = {}
      if (deps.includes('skills')) scopedCtx.skills = scopedSkills
      if (deps.includes('systemPrompt')) scopedCtx.systemPrompt = scopedPrompt
      cb(scopedCtx)
      return { dispose() {} }
    },
  }
  const agent = { id, ctx: agentCtx }
  return agent
}
const sections = new Map()
const agents = []

const ctx = {
  logger: { warn: (...a) => { /* console.warn('warn:', ...a) */ } },
  tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
  skills: skillsService,
  on(event, fn) {
    if (!listeners.has(event)) listeners.set(event, [])
    listeners.get(event).push(fn)
    return () => { const a = listeners.get(event); a.splice(a.indexOf(fn), 1) }
  },
  effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return () => {} },
  get(name) {
    if (name === 'webServer') return webServer
    if (name === 'agents') return { list: () => agents }
    return undefined
  },
  inject() {},
}
const webServer = {
  register(route) { routeHandler = route.handler; return () => { routeHandler = null } },
}

function emit(event, ...args) {
  for (const fn of [...(listeners.get(event) || [])]) fn(...args)
}

apply(ctx)
assert.ok(tools.has('skill_manager'), 'skill_manager tool registered')
assert.ok(routeHandler, 'http route registered')

/* ---------- 假 HTTP ---------- */
async function call(method, url, body) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  req.headers = { host: '127.0.0.1:64711' }
  let status = 0
  let raw = ''
  const res = {
    writeHead(code) { status = code },
    end(chunk) { raw += chunk ? String(chunk) : '' },
  }
  const done = routeHandler(req, res)
  setImmediate(() => {
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'))
    req.emit('end')
  })
  await done
  let json
  try { json = JSON.parse(raw) } catch { json = undefined }
  return { status, json, raw }
}

const tick = (ms = 30) => new Promise(r => setTimeout(r, ms))

/* ---------- 1. 初始状态 ---------- */
const agent = makeAgent('sess-1')
agents.push(agent)
emit('agent/created', { agent, source: 'startup' })
await tick(60)
assert.ok(providers.get(agent), 'provider registered in agent scope')
assert.equal(sections.has('skill-panel:guide'), true, 'guide section registered')
assert.match(sections.get('skill-panel:guide').text(), /目前还没有自定义模式/)

let snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.ok, true)
assert.deepEqual(snap.skills.map(s => s.name), ['alpha', 'beta', 'gamma'])
assert.equal(snap.skills.every(s => s.enabled), true)
assert.deepEqual(snap.resident, [])
assert.equal(snap.skills.every(s => s.resident === false), true)
assert.equal(snap.display.none, true)
assert.equal(snap.display.skills.length, 0)

let provider = providers.get(agent).provider
assert.deepEqual(await provider.list(), [], 'nothing hidden initially')

/* ---------- 2. 全局停用 alpha ---------- */
let r = await call('POST', '/dsh-skill-panel/skill', { name: 'alpha', enabled: false, sessionId: 'sess-1' })
assert.equal(r.status, 200)
assert.equal(r.json.saved, 'skill')
assert.deepEqual(r.json.disabled, ['alpha'])
let hidden = await provider.list()
assert.deepEqual(hidden.map(c => c.name), ['alpha'])
assert.equal(hidden[0].invocation.modelInvocable, false)
assert.equal(hidden[0].invocation.userInvocable, false)
assert.equal(hidden[0].provider, 'skill-panel')
const merged = await skillsService.snapshot({ scope: agent })
const modelVisible = merged.skills.filter(s => s.invocation.modelInvocable).map(s => s.name)
assert.deepEqual(modelVisible, ['beta', 'gamma'])
const def = await provider.get(hidden[0])
assert.equal(def.name, 'alpha')
assert.equal(def.invocation.modelInvocable, false)
// 查一下默认快照里 alpha 仍列为 enabled:false，且描述还是原来的
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.skills.find(s => s.name === 'alpha').enabled, false)
assert.equal(snap.skills.find(s => s.name === 'alpha').description, 'Alpha skill')

/* ---------- 3. 工具：单独启用 beta ---------- */
const exec = { agent }
let out = await tools.get('skill_manager').execute({ action: 'use_skill', name: 'beta' }, exec)
assert.match(out, /已单独启用「beta」/)
hidden = await provider.list()
assert.deepEqual(hidden.map(c => c.name).sort(), ['alpha', 'gamma'])
assert.deepEqual((await skillsService.snapshot({ scope: agent })).skills.filter(s => s.invocation.modelInvocable).map(s => s.name), ['beta'])
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.modeId, null)
assert.deepEqual(snap.session.active, ['beta'])
assert.deepEqual(snap.display.skills, ['beta'])
assert.equal(snap.display.none, false)
assert.equal(snap.display.filtered, true)
// 单挑时 gamma 也应当被遮蔽
const hiddenNames = hidden.map(c => c.name)
assert.ok(hiddenNames.includes('alpha'))

/* ---------- 4. 无模式默认下，只新增/加挂 skill ---------- */
out = await tools.get('skill_manager').execute({ action: 'clear' }, exec)
assert.match(out, /恢复默认/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.active, null)
assert.equal(snap.display.none, true) // clear 也会清空 invoked

/* ---------- 5. 模式 CRUD ---------- */
r = await call('POST', '/dsh-skill-panel/modes/save', { name: '写作', description: '写东西用', skills: ['beta', 'gamma'] })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.modes.length, 1)
const modeId = r.json.modes[0].id
assert.match(modeId, /^m-/)
r = await call('POST', '/dsh-skill-panel/modes/save', { name: '写作', skills: ['alpha'] })
assert.equal(r.status, 400)
assert.match(r.json.error.message, /同名模式/)
r = await call('POST', '/dsh-skill-panel/modes/save', { name: '空模式', skills: [] })
assert.equal(r.status, 400)

out = await tools.get('skill_manager').execute({ action: 'use_mode', name: '写作' }, exec)
assert.match(out, /已切换到模式「写作」/)
assert.match(out, /beta、gamma/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.modeId, modeId)
assert.deepEqual(snap.session.active, ['beta', 'gamma'])
assert.equal(snap.display.label, '写作')
assert.deepEqual(snap.display.skills, ['beta', 'gamma'])
assert.match(sections.get('skill-panel:guide').text(), /写作 — 写东西用：beta、gamma/)

/* ---------- 6. 模式内加挂 + 会话停用 + 全局停用 ---------- */
out = await tools.get('skill_manager').execute({ action: 'use_skill', name: 'alpha' }, exec)
assert.match(out, /全局停用/) // alpha 依然被全局停用
out = await tools.get('skill_manager').execute({ action: 'enable_skill', name: 'alpha' }, exec)
assert.match(out, /全局停用/) // enable_skill 也不绕过全局开关
r = await call('POST', '/dsh-skill-panel/skill', { name: 'alpha', enabled: true })
assert.equal(r.status, 200)
out = await tools.get('skill_manager').execute({ action: 'use_skill', name: 'alpha' }, exec)
assert.match(out, /加挂到当前模式/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.session.active, ['beta', 'gamma', 'alpha'])
assert.deepEqual(snap.session.extras, ['alpha'])
out = await tools.get('skill_manager').execute({ action: 'disable_skill', name: 'gamma' }, exec)
assert.match(out, /已在本会话停用「gamma」/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.display.skills, ['beta', 'alpha'])
assert.ok(snap.session.blocked.includes('gamma'))
hidden = await provider.list()
assert.deepEqual(hidden.map(c => c.name).sort(), ['gamma'])

/* ---------- 7. 模式编辑同步会话；编辑后 extras 保留 ---------- */
r = await call('POST', '/dsh-skill-panel/modes/save', { id: modeId, name: '写作2', description: '改', skills: ['gamma'] })
assert.equal(r.status, 200, r.raw)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.display.label, '写作2')
assert.deepEqual(snap.session.active, ['gamma', 'alpha'])
assert.deepEqual(snap.display.skills, ['alpha']) // gamma 被本会话停用，alpha 加挂保留

/* ---------- 8. 调用记录 / 指示器 ---------- */
emit('tools/result', { name: 'skill', agent, arguments: { name: 'alpha' } }, { isError: false, value: { name: 'alpha' } })
emit('tools/result', { name: 'skill', agent, arguments: { name: 'gamma' } }, { isError: true, value: {} })
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.session.invoked, ['alpha'])
// 用户手打 /gamma 和 /beta：gamma 被本会话停用、beta 不在当前模式 → 都不记
const decision = { kind: 'enter', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请用 /gamma 和 /beta 处理' }] }] }
await listeners.get('agent/pre-step')[0]({ agent, messages: decision.messages, signal: new AbortController().signal }, async () => decision)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.session.invoked, ['alpha'])

let d = (await call('GET', '/dsh-skill-panel/session?sessionId=sess-1')).json
assert.equal(d.display.label, '写作2')
assert.deepEqual(d.display.skills, ['alpha'])

out = await tools.get('skill_manager').execute({ action: 'clear' }, exec)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.active, null)
assert.equal(snap.display.none, true)
assert.equal(snap.display.label, '')

/* ---------- 9. 默认态：用户 /name 手势与模型 skill 工具调用都算「最近使用」 ---------- */
const decision2 = { kind: 'enter', messages: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '请用 /alpha /gamma 处理' }] }] }
await listeners.get('agent/pre-step')[0]({ agent, messages: decision2.messages, signal: new AbortController().signal }, async () => decision2)
d = (await call('GET', '/dsh-skill-panel/session?sessionId=sess-1')).json
assert.equal(d.display.label, '最近使用')
assert.deepEqual(d.display.skills, ['gamma', 'alpha'])
emit('tools/result', { name: 'skill', agent, arguments: { name: 'gamma' } }, { isError: false, value: { name: 'gamma' } })
d = (await call('GET', '/dsh-skill-panel/session?sessionId=sess-1')).json
assert.equal(d.display.label, '最近使用')
assert.deepEqual(d.display.skills, ['gamma', 'alpha'])

/* ---------- 10. 默认态下 disable_skill 只挡那一个 ---------- */
out = await tools.get('skill_manager').execute({ action: 'disable_skill', name: 'beta' }, exec)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.active, null)
assert.ok(snap.session.blocked.includes('beta'))
hidden = await provider.list()
assert.deepEqual(hidden.map(c => c.name), ['beta']) // active=null：只挡被 blocked 的 beta，gamma 仍允许
out = await tools.get('skill_manager').execute({ action: 'enable_skill', name: 'beta' }, exec)
assert.match(out, /已在本会话恢复「beta」/)

/* ---------- 11. 模式删除 → 会话回到默认 ---------- */
out = await tools.get('skill_manager').execute({ action: 'use_mode', name: '写作2' }, exec)
assert.match(out, /已切换到模式/)
r = await call('POST', '/dsh-skill-panel/modes/delete', { id: modeId })
assert.equal(r.status, 200)
assert.equal(r.json.modes.length, 0)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.modeId, null)
assert.equal(snap.session.active, null)

/* ---------- 12. 本机导入 ---------- */
const srcDir = path.join(tmp, 'downloaded', 'my-delta')
fs.mkdirSync(path.join(srcDir, 'scripts'), { recursive: true })
fs.writeFileSync(path.join(srcDir, 'SKILL.md'), '---\nname: delta\ndescription: "Delta: from local folder"\n---\n\n# Delta\n', 'utf8')
fs.writeFileSync(path.join(srcDir, 'scripts', 'run.js'), 'console.log(1)\n', 'utf8')
r = await call('POST', '/dsh-skill-panel/import', { path: srcDir })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.installed[0].name, 'delta')
assert.ok(fs.existsSync(path.join(DSH_HOME, 'skills', 'delta', 'scripts', 'run.js')))
assert.ok(r.json.skills.some(s => s.name === 'delta'), 'snapshot lists newly imported skill (disk fallback)')
// 重复安装 → 拒绝且不覆盖
r = await call('POST', '/dsh-skill-panel/import', { path: srcDir })
assert.equal(r.status, 400)
assert.match(r.json.error.message, /已存在同名/)
assert.match(fs.readFileSync(path.join(DSH_HOME, 'skills', 'delta', 'SKILL.md'), 'utf8'), /delta/)

/* ---------- 13. 从链接安装（用本机 HTTP 服务模拟 raw .md） ---------- */
import http from 'node:http'
const server = http.createServer((req, res) => {
  if (req.url === '/epsilon/SKILL.md') {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' })
    res.end('---\nname: epsilon\ndescription: >-\n  Epsilon\n  from http\n---\n\nbody\n')
  } else { res.writeHead(404); res.end('nope') }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const port = server.address().port
r = await call('POST', '/dsh-skill-panel/install', { url: 'http://127.0.0.1:' + port + '/epsilon/SKILL.md' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.installed[0].name, 'epsilon')
assert.match(r.json.installed[0].description, /Epsilon from http/)
assert.ok(fs.existsSync(path.join(DSH_HOME, 'skills', 'epsilon', 'SKILL.md')))
r = await call('POST', '/dsh-skill-panel/install', { url: 'http://127.0.0.1:' + port + '/missing/SKILL.md' })
assert.equal(r.status, 400)
assert.match(r.json.error.message, /HTTP 404/)
r = await call('POST', '/dsh-skill-panel/install', { url: 'file:///C:/Windows/win.ini' })
assert.equal(r.status, 400)
server.close()

/* ---------- 13a. 右上角显示开关（偏好持久化） ---------- */
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.ui.showHeaderStatus, true)
assert.equal(snap.plugin.version, '0.3.0')
assert.equal(snap.trashDir, path.join(DSH_HOME, 'skill-panel', 'trash'))
let sessResp = (await call('GET', '/dsh-skill-panel/session?sessionId=sess-1')).json
assert.equal(sessResp.showHeaderStatus, true)
r = await call('POST', '/dsh-skill-panel/preferences', { showHeaderStatus: false, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.ui.showHeaderStatus, false)
sessResp = (await call('GET', '/dsh-skill-panel/session?sessionId=sess-1')).json
assert.equal(sessResp.showHeaderStatus, false)
assert.equal(JSON.parse(fs.readFileSync(path.join(DSH_HOME, 'skill-panel', 'state.json'), 'utf8')).showHeaderStatus, false)
r = await call('POST', '/dsh-skill-panel/preferences', { showHeaderStatus: 'no' })
assert.equal(r.status, 400)
r = await call('POST', '/dsh-skill-panel/preferences', { showHeaderStatus: true })
assert.equal(r.status, 200)
assert.equal(r.json.ui.showHeaderStatus, true)

/* ---------- 13b. 点击面板的会话操作接口 ---------- */
r = await call('POST', '/dsh-skill-panel/modes/save', { name: '夜猫模式', description: '面板测试', skills: ['alpha', 'beta'] })
assert.equal(r.status, 200, r.raw)
const panelModeId = r.json.modes.find(m => m.name === '夜猫模式').id
r = await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'use_mode', name: '夜猫模式' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.saved, 'session-action')
assert.equal(r.json.display.label, '夜猫模式')
assert.deepEqual(r.json.display.skills, ['alpha', 'beta'])
assert.equal(r.json.session.modeId, panelModeId)
r = await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'clear' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.session.active, null)
assert.equal(r.json.display.none, true)
r = await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'no-such-session', action: 'clear' })
assert.equal(r.status, 409)
r = await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'rm -rf' })
assert.equal(r.status, 400)

/* ---------- 13c. 删除用户 skill：先弹确认是前端，这里验证后端只动用户目录、进回收站、清引用 ---------- */
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.skills.find(s => s.name === 'delta').deletable, true)
assert.equal(snap.skills.find(s => s.name === 'gamma').deletable, false) // 假注册表里的“内置”
r = await call('POST', '/dsh-skill-panel/skill/delete', { name: 'gamma' })
assert.equal(r.status, 403)
assert.match(r.json.error.message, /内置或由其他目录提供/)
r = await call('POST', '/dsh-skill-panel/skill/delete', { name: 'no-such-skill' })
assert.equal(r.status, 404)
r = await call('POST', '/dsh-skill-panel/skill/delete', { name: '../alpha' })
assert.equal(r.status, 400)

// 让 delta 同时出现在：全局停用、模式的 skills、会话的 active / blocked / extras / invoked
await call('POST', '/dsh-skill-panel/modes/save', { name: '清理测试', skills: ['delta', 'beta'] })
await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'use_mode', name: '清理测试' })
await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'use_skill', name: 'alpha' })
await call('POST', '/dsh-skill-panel/session/action', { sessionId: 'sess-1', action: 'disable_skill', name: 'delta' })
emit('tools/result', { name: 'skill', agent, arguments: { name: 'delta' } }, { isError: false, value: { name: 'delta' } })
r = await call('POST', '/dsh-skill-panel/skill', { name: 'delta', enabled: false })
assert.equal(r.status, 200, r.raw)
assert.ok(r.json.disabled.includes('delta'))

r = await call('POST', '/dsh-skill-panel/skill/delete', { name: 'delta', sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.saved, 'skill-deleted')
assert.equal(r.json.deleted.name, 'delta')
assert.ok(r.json.deleted.trashBox.startsWith(path.join(DSH_HOME, 'skill-panel', 'trash')))
assert.equal(fs.existsSync(path.join(DSH_HOME, 'skills', 'delta')), false, 'original user skill dir moved away')
assert.ok(fs.existsSync(path.join(r.json.deleted.trashBox, 'delta', 'SKILL.md')), 'skill kept in trash')
assert.ok(fs.existsSync(path.join(r.json.deleted.trashBox, 'delta', 'scripts', 'run.js')), 'whole bundle moved')
assert.ok(fs.existsSync(path.join(r.json.deleted.trashBox, 'where.json')), 'where.json written for manual restore')
assert.equal(r.json.skills.some(s => s.name === 'delta'), false, 'deleted skill is gone from snapshot')
assert.equal(r.json.disabled.includes('delta'), false)
assert.deepEqual(r.json.modes.find(m => m.name === '清理测试').skills, ['beta'])
assert.deepEqual(r.json.session.active, ['beta', 'alpha'])
assert.deepEqual(r.json.session.extras, ['alpha'])
assert.equal(r.json.session.blocked.includes('delta'), false)
assert.equal(r.json.session.invoked.includes('delta'), false)
await tick(40)
r = await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')
assert.equal(r.json.skills.some(s => s.name === 'delta'), false, 'watcher lag does not bring deleted skill back')

// 扁平 .md 用户 skill 也能删
fs.writeFileSync(path.join(DSH_HOME, 'skills', 'flat-test.md'), '---\nname: flat-test\ndescription: Flat file skill\n---\n\n# flat\n', 'utf8')
r = await call('GET', '/dsh-skill-panel/state')
assert.equal(r.json.skills.find(s => s.name === 'flat-test').deletable, true)
r = await call('POST', '/dsh-skill-panel/skill/delete', { name: 'flat-test' })
assert.equal(r.status, 200, r.raw)
assert.equal(fs.existsSync(path.join(DSH_HOME, 'skills', 'flat-test.md')), false)
assert.ok(fs.existsSync(path.join(r.json.deleted.trashBox, 'flat-test.md')))

// 清理测试模式
const cleanupMode = (await call('GET', '/dsh-skill-panel/state')).json.modes.find(m => m.name === '清理测试')
r = await call('POST', '/dsh-skill-panel/modes/delete', { id: cleanupMode.id })
assert.equal(r.status, 200)
const panelMode = (await call('GET', '/dsh-skill-panel/state')).json.modes.find(m => m.name === '夜猫模式')
r = await call('POST', '/dsh-skill-panel/modes/delete', { id: panelMode.id })
assert.equal(r.status, 200)

/* ---------- 13d. 常驻 skill：始终可用，但仍是按需调用；由用户显式开关 ---------- */
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.resident, [])
assert.equal(snap.disabled.includes('gamma'), false)

// 参数与存在性校验
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'no-such-skill', resident: true })
assert.equal(r.status, 404)
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: '../alpha', resident: true })
assert.equal(r.status, 400)
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'alpha', resident: 'yes' })
assert.equal(r.status, 400)

// 先全局停用 gamma（模拟已经被用户关掉的 skill），再把它设为常驻：应当自动恢复为启用并从隐藏名单消失。
r = await call('POST', '/dsh-skill-panel/skill', { name: 'gamma', enabled: false, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.deepEqual(r.json.disabled, ['gamma'])
assert.deepEqual((await provider.list()).map(c => c.name), ['gamma'])

r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'gamma', resident: true, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.equal(r.json.saved, 'resident')
assert.deepEqual(r.json.resident, ['gamma'])
assert.equal(r.json.disabled.includes('gamma'), false)
let gammaRow = r.json.skills.find(s => s.name === 'gamma')
assert.equal(gammaRow.resident, true)
assert.equal(gammaRow.enabled, true)
assert.deepEqual(await provider.list(), [], 'resident skill is never shadowed')
assert.deepEqual((await skillsService.snapshot({ scope: agent })).skills.filter(s => s.invocation.modelInvocable).map(s => s.name), ['alpha', 'beta', 'gamma'])

// 常驻不能被全局停用
r = await call('POST', '/dsh-skill-panel/skill', { name: 'gamma', enabled: false, sessionId: 'sess-1' })
assert.equal(r.status, 409)
assert.match(r.json.error.message, /常驻/)
// 也不能被会话级停用；use_skill / enable_skill 不会重复加挂
out = await tools.get('skill_manager').execute({ action: 'disable_skill', name: 'gamma' }, exec)
assert.match(out, /^Error: .*常驻/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.disabled.includes('gamma'), false)
assert.equal(snap.session.blocked.includes('gamma'), false)
assert.deepEqual(await provider.list(), [])
out = await tools.get('skill_manager').execute({ action: 'use_skill', name: 'gamma' }, exec)
assert.match(out, /是常驻 skill/)
assert.match(out, /其中常驻 1/)
out = await tools.get('skill_manager').execute({ action: 'enable_skill', name: 'gamma' }, exec)
assert.match(out, /是常驻 skill/)

// 模式里不包含 gamma，但常驻照样出现在目录/面板/给模型的说明里，且只是「可用」不是自动调用。
r = await call('POST', '/dsh-skill-panel/modes/save', { name: '只留alpha', description: '常驻测试', skills: ['alpha'] })
assert.equal(r.status, 200, r.raw)
const residentModeId = r.json.modes.find(m => m.name === '只留alpha').id
out = await tools.get('skill_manager').execute({ action: 'use_mode', name: '只留alpha' }, exec)
assert.match(out, /已切换到模式「只留alpha」/)
assert.match(out, /alpha、gamma/)
assert.match(out, /常驻 skill 始终可用：gamma/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.session.active, ['alpha'], 'resident is not forcibly injected into mode membership')
assert.equal(snap.display.label, '只留alpha')
assert.deepEqual(snap.display.skills, ['alpha', 'gamma'], 'mode + resident is the effective visible set')
assert.equal(snap.display.none, false)
assert.deepEqual((await provider.list()).map(c => c.name), ['beta'], 'ordinary non-mode skill is hidden, resident is not')
assert.deepEqual((await skillsService.snapshot({ scope: agent })).skills.filter(s => s.invocation.modelInvocable).map(s => s.name), ['alpha', 'gamma'])
assert.equal(snap.session.invoked.includes('gamma'), false, 'resident is available on demand, not marked invoked automatically')
assert.match(sections.get('skill-panel:guide').text(), /常驻 skill（任何模式下都可用/)
assert.match(sections.get('skill-panel:guide').text(), /只允许这些 skill：alpha、gamma/)

// 普通 skill 在该模式下仍可按原逻辑加挂 / 停用，常驻始终保留
out = await tools.get('skill_manager').execute({ action: 'use_skill', name: 'beta' }, exec)
assert.match(out, /加挂到当前模式/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.session.active, ['alpha', 'beta'])
assert.deepEqual(snap.display.skills, ['alpha', 'beta', 'gamma'])
out = await tools.get('skill_manager').execute({ action: 'disable_skill', name: 'beta' }, exec)
assert.match(out, /已在本会话停用「beta」/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.display.skills, ['alpha', 'gamma'])
assert.deepEqual((await provider.list()).map(c => c.name), ['beta'])
out = await tools.get('skill_manager').execute({ action: 'clear' }, exec)
assert.match(out, /常驻 skill 都可用/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.equal(snap.session.active, null)
assert.equal(snap.display.none, true, 'resident availability alone does not change the idle indicator')
assert.deepEqual(await provider.list(), [])

// 常驻用户 skill 不能删除；取消常驻后才重新可删
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'alpha', resident: true, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.deepEqual(r.json.resident, ['gamma', 'alpha'])
assert.equal(r.json.skills.find(s => s.name === 'alpha').resident, true)
r = await call('POST', '/dsh-skill-panel/skill/delete', { name: 'alpha', sessionId: 'sess-1' })
assert.equal(r.status, 409)
assert.match(r.json.error.message, /取消常驻/)
assert.ok(fs.existsSync(path.join(DSH_HOME, 'skills', 'alpha', 'SKILL.md')), 'resident skill file is not moved')
let rawState = JSON.parse(fs.readFileSync(path.join(DSH_HOME, 'skill-panel', 'state.json'), 'utf8'))
assert.equal(rawState.version, 2)
assert.deepEqual(rawState.resident, ['gamma', 'alpha'])
assert.equal(rawState.disabled.includes('gamma'), false)

// 取消 gamma 的常驻：恢复普通受控，模式里没选它时就被隐藏
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'gamma', resident: false, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.deepEqual(r.json.resident, ['alpha'])
assert.equal(r.json.skills.find(s => s.name === 'gamma').resident, false)
assert.equal(r.json.skills.find(s => s.name === 'gamma').enabled, true)
out = await tools.get('skill_manager').execute({ action: 'use_mode', name: '只留alpha' }, exec)
assert.match(out, /已切换到模式「只留alpha」/)
assert.match(out, /生效的 skill：alpha\n常驻 skill 始终可用：alpha\n/)
snap = (await call('GET', '/dsh-skill-panel/state?sessionId=sess-1')).json
assert.deepEqual(snap.display.skills, ['alpha'])
assert.deepEqual((await provider.list()).map(c => c.name).sort(), ['beta', 'gamma'], 'unpinned gamma is hidden again by the mode')
await tools.get('skill_manager').execute({ action: 'clear' }, exec)

// 取消剩下的常驻，恢复干净的默认状态
r = await call('POST', '/dsh-skill-panel/skill/resident', { name: 'alpha', resident: false, sessionId: 'sess-1' })
assert.equal(r.status, 200, r.raw)
assert.deepEqual(r.json.resident, [])
assert.equal(r.json.skills.every(s => s.resident === false), true)
r = await call('POST', '/dsh-skill-panel/modes/delete', { id: residentModeId })
assert.equal(r.status, 200)
out = await tools.get('skill_manager').execute({ action: 'status' }, exec)
assert.match(out, /常驻 skill（任何模式下都可用，不受停用影响）：（暂无）/)

/* ---------- 14. 卸载清理 ---------- */
emit('agent/disposed', { agent })
assert.equal(providers.has(agent), false, 'provider disposed with agent')
assert.equal(sections.has('skill-panel:guide'), false)
for (const d of cleanups) { try { d() } catch { /* ignore */ } }

/* ---------- 15. 状态持久化 ---------- */
const persisted = JSON.parse(fs.readFileSync(path.join(DSH_HOME, 'skill-panel', 'state.json'), 'utf8'))
assert.equal(persisted.version, 2)
assert.deepEqual(persisted.resident, [])
assert.equal(Array.isArray(persisted.modes), true)
assert.equal(persisted.modes.length, 0)
assert.ok(persisted.sessions['sess-1'])

fs.rmSync(tmp, { recursive: true, force: true })
console.log('\nALL HOST TESTS PASSED')
