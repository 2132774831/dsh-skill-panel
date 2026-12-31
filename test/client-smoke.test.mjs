// 浏览器半侧冒烟：在 Node 里用假的 window.__ModuleLoader__ / react 验证模块定义与槽位注册。
// 运行：node test/client-smoke.test.mjs
import assert from 'node:assert/strict'

let captured = null
globalThis.window = { __ModuleLoader__: { load(def) { captured = def } } }
Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true })

const fakeReact = {
  createElement(type, props, ...children) { return { type, props, children } },
  useState(v) { return [v, () => {}] },
  useEffect() {},
  useCallback(fn) { return fn },
}

await import('../client.js?smoke=' + Date.now())
assert.ok(captured, 'ModuleLoader.load called')
assert.equal(captured.id, '@qingson/dsh-skill-panel')
const mod = captured.factory((id) => { if (id === 'react') return fakeReact; throw new Error('unexpected require ' + id) })
assert.equal(typeof mod.apply, 'function')
assert.deepEqual(mod.inject, ['slots'])

const registrations = []
const fakeCtx = {
  slots: {
    inject(name, cb) {
      const out = cb()
      registrations.push({ name, out })
    },
    register(opts, comp) { return { opts, comp } },
  },
}
mod.apply(fakeCtx)
assert.equal(registrations.length, 3)
const settings = registrations.find(r => r.name === 'settings.section')
const header = registrations.find(r => r.name === 'conversation.session.header.utilities')
const overlay = registrations.find(r => r.name === 'shell.overlay')
assert.ok(settings && header && overlay)
assert.equal(settings.out.opts.id, 'skill-panel')
assert.equal(typeof settings.out.opts.label, 'function')
assert.equal(settings.out.opts.label(), 'Skill 管理')
assert.equal(typeof settings.out.comp, 'function')
assert.equal(header.out.opts.id, 'skill-panel-status')
assert.equal(header.out.opts.label(), 'Skill 使用状态')
assert.equal(typeof header.out.comp, 'function')
assert.equal(overlay.out.opts.id, 'skill-panel-quick')
assert.equal(typeof overlay.out.comp, 'function')
// 两个组件都能被 createElement 包装为元素（不实际渲染 hooks）
const el = fakeReact.createElement(settings.out.comp, {})
assert.equal(el.type, settings.out.comp)

// 英文环境
console.log('\nCLIENT SMOKE TESTS PASSED')
