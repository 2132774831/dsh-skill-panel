/**
 * dsh-skill-panel — 浏览器半侧
 *
 * 1) 设置页「Skill 管理」：已安装 skill 的启用/停用开关、常驻（始终可用）开关、删除（弹窗确认后移入回收站）、
 *    右上角状态显示开关、模式的新建/编辑/删除、从链接或本机目录一键安装。
 * 2) 对话右上角（conversation.session.header.utilities）的指示器：显示当前模式/正在使用的 skill，
 *    没有就显示「暂无 skill 调用」；点击弹出快捷控制面板（shell.overlay），可切模式/恢复默认。
 *    设置里关掉「右上角 Skill 状态」后整个指示器不渲染。
 * 数据来自宿主半侧的 HTTP API（/dsh-skill-panel/*），轮询刷新。
 *
 * 手写 ModuleLoader bundle，无构建步骤。不使用任何 Harness Client 包，只用 react 基线与主题 token。
 */
window.__ModuleLoader__.load({
  // DSH 的浏览器模块 id 必须等于 npm 包名（发布名是公开作用域包 @qingson/dsh-skill-panel）。
  id: '@qingson/dsh-skill-panel',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var React = require('react')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect
    var useCallback = React.useCallback
    var useRef = React.useRef

    var API = '/dsh-skill-panel'
    var MONO = 'ui-monospace, SFMono-Regular, Consolas, "Courier New", monospace'

    var LANG = 'zh'
    try {
      var nav = (typeof navigator !== 'undefined' && navigator.language) || 'zh'
      LANG = /^zh/i.test(nav) ? 'zh' : 'en'
    } catch (_e) { LANG = 'zh' }

    var TEXT = {
      zh: {
        title: 'Skill 管理',
        subtitle: '管好本机装着的 skill：在这里开关它们、把几个组合成模式、把常用的设为常驻、删除不用的，或者一键安装新的。点对话右上角的 Skill 状态还能直接切模式。',
        refresh: '刷新', refreshing: '刷新中…', refreshed: '已是最新。',
        refreshFail: function (msg) { return '刷新失败：' + msg + '（当前显示上次结果）' },
        loading: '正在读取 skill 列表…', loadFail: '读取失败：', retry: '重试',
        actionFail: '操作失败：',
        skillsTitle: '已安装的 Skill',
        skillsHint: '停用只是不让模型和 /name 用它，不会动文件；删除才会把文件移走（先移入插件回收站）。全局开关对所有会话生效。「常驻」的 skill 始终可用：不受全局停用和模式过滤影响，仍然只在需要时按需调用；想停用或删除要先取消常驻。',
        enabledOf: function (a, b) { return '已启用 ' + a + ' / 共 ' + b + ' 个' },
        on: '启用中', off: '已停用', onlyManual: '仅手动 /name', tagMissing: '未找到',
        pendingTag: '处理中…',
        emptySkills: '没有发现任何 skill。',
        searchPh: '搜索 skill 名称或说明…', searchLabel: '搜索已安装的 skill', searchNone: '没有匹配的 skill。',
        jumpSkills: '已安装 Skill', jumpModes: 'Skill 模式', jumpInstall: '安装 Skill',
        modesTitle: 'Skill 模式',
        modesHint: '把几个 skill 打包成一个模式，比如「写作模式」。在对话里直接说「用 XX 模式」，助手就会切换过去；这时模型只能看到这个模式里的 skill（设为常驻的 skill 始终额外可用）。',
        noModes: '还没有模式。点下面的「新建模式」，把常用的 skill 组合起来。',
        newMode: '新建模式', edit: '编辑', del: '删除', confirmDel: '确认删除', delDone: '模式已删除，正在用它的会话已回到默认。',
        delWarn: function (name) { return '确定删除模式「' + name + '」？正在用它的会话会回到默认（所有已启用的 skill 都可用）。' },
        formNew: '新建模式', formEdit: '编辑模式',
        nameLabel: '模式名称', namePh: '例如：写作模式',
        descLabel: '一句说明（可选）', descPh: '例如：写稿、改稿时用',
        pickLabel: '这个模式包含哪些 skill', pickHint: '至少选一个；只能从已安装的 skill 里选。',
        pickedN: function (n) { return '已选 ' + n + ' 个' },
        save: '保存模式', saving: '保存中…', cancel: '取消',
        savedMode: function (name) { return '模式已保存。在对话里说「用' + name + '」即可切换。' },
        needName: '请先给模式起个名字。', needSkill: '模式至少要先选一个 skill。',
        installTitle: '安装 Skill',
        installHint: '把 skill 装到本机的 skill 目录。支持 GitHub 仓库 / 文件夹链接、GitHub 上 SKILL.md 的页面链接，或者任意直接返回 SKILL.md 的网址。装好即自动启用，可在上面的列表里停用。',
        urlLabel: '从链接安装', urlPh: 'https://github.com/owner/repo/tree/main/skills/my-skill',
        installBtn: '一键安装', installing: '正在安装…',
        installedOk: function (names) { return '已安装并启用：' + names.join('、') + '。现在就能在对话里使用；不想用可在上方列表停用。' },
        importLabel: '从本机文件夹导入', importPh: '例如：D:\\下载\\my-skill（含 SKILL.md 的文件夹）',
        importBtn: '导入', importing: '正在导入…',
        importHint: '适合已经下载到本机的 skill：整个文件夹会被复制到 skill 目录的 <name>/ 下，源文件夹不会被动。',
        needUrl: '请先填写 skill 的链接。', needPath: '请先填写本机文件夹或 SKILL.md 的路径。',
        footer: '数据目录：', skillsDir: 'skill 目录：',
        loadingShort: '读取中…',
        pillChecking: '检查中…', pillUnknown: 'Skill 状态未知', pillNoAvailable: '无可用 skill',
        pillRecent: '最近使用', pillSingle: '单独使用',
        pillTipUse: '正在使用的 skill：', pillTipRecent: '最近使用的 skill：',
        headerStatusTitle: '右上角 Skill 状态',
        headerStatusHint: '在对话右上角显示当前模式 / 正在使用的 skill。关掉后，右上角不再显示任何 Skill 状态，仍可在这里管理。',
        headerStatusOn: '已开启右上角 Skill 状态显示。', headerStatusOff: '已关闭右上角 Skill 状态显示。',
        deleteSkillTitle: function (name) { return '删除 skill「' + name + '」？' },
        deleteSkillDesc: '删除后，它会立刻从已安装列表、模型的 skill 目录，以及所有模式和会话的引用里移除。',
        deleteSkillTrash: function (dir) { return '文件不会直接销毁：会先移到插件的本地回收站（' + dir + '），需要时可手动移回。' },
        deleteSkillConfirm: '确认删除', deleteSkillBusy: '正在删除…',
        deleteSkillDone: function (name) { return '已删除 skill「' + name + '」，文件已移入插件回收站。' },
        builtinNoDelete: '内置或由其他目录提供的 skill，不能在这里删除',
        residentBtn: '常驻', residentTag: '📌 常驻',
        residentSetTitle: function (name) { return '把「' + name + '」设为常驻：任何模式下都可用，不受全局停用影响；仍然只在需要时调用' },
        residentUnsetTitle: function (name) { return '取消「' + name + '」的常驻：恢复受全局开关和模式过滤控制' },
        residentOnMsg: function (name) { return '已将「' + name + '」设为常驻：任何模式下都可用，全局停用不会影响它；正常仍按需调用。' },
        residentOffMsg: function (name) { return '已取消「' + name + '」的常驻：从现在起重新受全局开关和模式过滤控制。' },
        residentLockedOn: '常驻 skill 始终启用；先取消常驻才能关闭全局开关',
        residentNoDelete: '常驻 skill 不能删除；先取消常驻',
        residentCount: function (n) { return ' · 常驻 ' + n + ' 个' },
        panelTitle: 'Skill 控制面板',
        panelClose: '关闭',
        panelLoading: '正在读取当前会话…', panelError: '读取失败：',
        panelWorking: '正在切换…',
        panelDefault: '默认：所有已启用的 skill 与常驻 skill 都可用',
        panelResident: '常驻可用（按需调用）',
        panelMode: function (name) { return '模式：' + name },
        panelCurrent: '当前', panelModes: '切换模式', panelActions: '快捷操作',
        panelNoModes: '还没有模式。可在 设置 → Skill 管理 里创建。',
        panelReset: '恢复默认',
        panelNoAvailable: '模式已生效，但里面没有可用的 skill',
        panelFooter: '完整管理：设置 → Skill 管理',
        panelOpenHint: '点击打开 Skill 控制面板',
      },
      en: {
        title: 'Skill manager',
        subtitle: 'Manage the skills installed on this machine: switch them on or off, bundle them into modes, pin the ones you always want available, delete ones you no longer use, or install new ones. Click the skill status in the conversation header to switch modes.',
        refresh: 'Refresh', refreshing: 'Refreshing…', refreshed: 'Up to date.',
        refreshFail: function (msg) { return 'Refresh failed: ' + msg + ' (showing the last result)' },
        loading: 'Loading skills…', loadFail: 'Could not load: ', retry: 'Retry',
        actionFail: 'Action failed: ',
        skillsTitle: 'Installed skills',
        skillsHint: 'Turning a skill off only hides it from the model and from /name; it does not touch files. Deleting moves the files to the plugin’s local trash. The switch is global and applies to every session. A resident skill is always available: global off switches and mode filters do not hide it, but it is still loaded only when needed. Unpin it before switching it off or deleting it.',
        enabledOf: function (a, b) { return a + ' of ' + b + ' enabled' },
        on: 'On', off: 'Off', onlyManual: 'manual /name only', tagMissing: 'not found',
        pendingTag: 'Working…',
        emptySkills: 'No skills found.',
        searchPh: 'Search skills by name or description…', searchLabel: 'Search installed skills', searchNone: 'No matching skills.',
        jumpSkills: 'Installed', jumpModes: 'Skill modes', jumpInstall: 'Install',
        modesTitle: 'Skill modes',
        modesHint: 'Bundle several skills into a named mode. Tell the assistant “use the <name> mode” in a conversation and it switches; while a mode is active, the model only sees the skills in that bundle (resident skills remain available on top of it).',
        noModes: 'No modes yet. Use “New mode” below to bundle skills you often use together.',
        newMode: 'New mode', edit: 'Edit', del: 'Delete', confirmDel: 'Confirm delete', delDone: 'Mode deleted. Sessions using it went back to the default.',
        delWarn: function (name) { return 'Delete the mode “' + name + '”? Sessions using it return to the default (every enabled skill is available).' },
        formNew: 'New mode', formEdit: 'Edit mode',
        nameLabel: 'Mode name', namePh: 'e.g. Writing mode',
        descLabel: 'Short description (optional)', descPh: 'e.g. for drafting and editing',
        pickLabel: 'Skills in this mode', pickHint: 'Pick at least one installed skill.',
        pickedN: function (n) { return n + ' selected' },
        save: 'Save mode', saving: 'Saving…', cancel: 'Cancel',
        savedMode: function (name) { return 'Mode saved. Say “use ' + name + '” in a conversation to switch.' },
        needName: 'Give the mode a name first.', needSkill: 'Pick at least one skill for the mode.',
        installTitle: 'Install a skill',
        installHint: 'Installs into this machine’s skill folder. Supports GitHub repository or folder links, GitHub SKILL.md page links, or any URL that returns a SKILL.md. It is enabled as soon as it is installed; switch it off in the list above if you do not want it.',
        urlLabel: 'Install from URL', urlPh: 'https://github.com/owner/repo/tree/main/skills/my-skill',
        installBtn: 'Install', installing: 'Installing…',
        installedOk: function (names) { return 'Installed and enabled: ' + names.join(', ') + '. Ready to use in a conversation; switch it off in the list above if you do not want it.' },
        importLabel: 'Import a local folder', importPh: 'e.g. D:\\Downloads\\my-skill (a folder containing SKILL.md)',
        importBtn: 'Import', importing: 'Importing…',
        importHint: 'For skills you already downloaded: the whole folder is copied under the skill folder as <name>/; the source is left untouched.',
        needUrl: 'Enter the skill URL first.', needPath: 'Enter a local folder or SKILL.md path first.',
        footer: 'Data folder: ', skillsDir: 'Skills folder: ',
        loadingShort: 'Loading…',
        pillChecking: 'Checking…', pillUnknown: 'Skill status unknown', pillNoAvailable: 'no skill available',
        pillRecent: 'Recently used', pillSingle: 'Single use',
        pillTipUse: 'Skills in use: ', pillTipRecent: 'Recently used skills: ',
        headerStatusTitle: 'Header skill status',
        headerStatusHint: 'Show the active mode / skills in use in the conversation header. When off, no skill status is shown there; everything can still be managed here.',
        headerStatusOn: 'Header skill status turned on.', headerStatusOff: 'Header skill status turned off.',
        deleteSkillTitle: function (name) { return 'Delete skill “' + name + '”?' },
        deleteSkillDesc: 'It will be removed immediately from the installed list, the model’s skill catalog, and every mode and session reference.',
        deleteSkillTrash: function (dir) { return 'Files are not destroyed outright: they are moved to the plugin’s local trash (' + dir + ') and can be moved back manually if needed.' },
        deleteSkillConfirm: 'Delete skill', deleteSkillBusy: 'Deleting…',
        deleteSkillDone: function (name) { return 'Deleted skill “' + name + '”. Its files were moved to the plugin trash.' },
        builtinNoDelete: 'Built-in or externally provided skills cannot be deleted here',
        residentBtn: 'Resident', residentTag: '📌 resident',
        residentSetTitle: function (name) { return 'Make “' + name + '” resident: always available in every mode, regardless of the global off switch; still loaded only when needed' },
        residentUnsetTitle: function (name) { return 'Unpin “' + name + '”: it will follow the global switch and mode filters again' },
        residentOnMsg: function (name) { return '“' + name + '” is now resident: available in every mode and unaffected by the global off switch; it is still loaded only when needed.' },
        residentOffMsg: function (name) { return '“' + name + '” is no longer resident: it follows the global switch and mode filters again.' },
        residentLockedOn: 'A resident skill is always on; unpin it before using the global switch',
        residentNoDelete: 'A resident skill cannot be deleted; unpin it first',
        residentCount: function (n) { return ' · ' + n + ' resident' },
        panelTitle: 'Skill control panel',
        panelClose: 'Close',
        panelLoading: 'Reading this session…', panelError: 'Could not load: ',
        panelWorking: 'Switching…',
        panelDefault: 'Default: every enabled skill and resident skill is available',
        panelResident: 'Resident (loaded on demand)',
        panelMode: function (name) { return 'Mode: ' + name },
        panelCurrent: 'Current', panelModes: 'Switch mode', panelActions: 'Quick actions',
        panelNoModes: 'No modes yet. Create one in Settings → Skill manager.',
        panelReset: 'Back to default',
        panelNoAvailable: 'The mode is active, but none of its skills is available',
        panelFooter: 'Full management: Settings → Skill manager',
        panelOpenHint: 'Click to open the Skill control panel',
      },
    }
    function tx(key) {
      var dict = TEXT[LANG] || TEXT.zh
      var fn = dict[key]
      if (typeof fn === 'function') return fn.apply(null, Array.prototype.slice.call(arguments, 1))
      return fn === undefined ? key : fn
    }

    /* ─────────────────────────── 样式（只用主题 token） ─────────────────────────── */
    var styles = {
      page: { display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0 24px', maxWidth: '960px', color: 'var(--dsw-alias-label-primary)' },
      head: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      h1: { fontSize: '17px', fontWeight: 600 },
      badge: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '999px', padding: '1px 8px' },
      sub: { fontSize: '13px', lineHeight: 1.7, color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      card: { display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px 16px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1)' },
      cardTitle: { fontSize: '14px', fontWeight: 600, display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' },
      cardCount: { fontSize: '12px', fontWeight: 400, color: 'var(--dsw-alias-label-tertiary)' },
      hint: { fontSize: '12px', lineHeight: 1.65, color: 'var(--dsw-alias-label-secondary)', margin: 0 },
      label: { fontSize: '12px', fontWeight: 500, color: 'var(--dsw-alias-label-secondary)' },
      input: { font: 'inherit', fontSize: '13px', lineHeight: 1.6, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', padding: '7px 10px', width: '100%', boxSizing: 'border-box', resize: 'vertical' },
      row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      grow: { flex: 1, minWidth: '220px' },
      // brand-primary 在浅色主题是深色、深色主题是白色；和它配对的前景色用 bg-base 才能两边都够对比。
      btnPrimary: { padding: '6px 14px', borderRadius: '8px', border: '1px solid var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', cursor: 'pointer', fontSize: '13px', lineHeight: 1.6, whiteSpace: 'nowrap' },
      btnSecondary: { padding: '6px 14px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l2)', background: 'transparent', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer', fontSize: '13px', lineHeight: 1.6, whiteSpace: 'nowrap' },
      btnDanger: { padding: '6px 14px', borderRadius: '8px', border: '1px solid var(--dsw-alias-state-error-primary)', background: 'transparent', color: 'var(--dsw-alias-state-error-primary)', cursor: 'pointer', fontSize: '13px', lineHeight: 1.6, whiteSpace: 'nowrap' },
      btnSmall: { padding: '3px 10px', fontSize: '12px', lineHeight: 1.6 },
      noticeBox: { fontSize: '12.5px', lineHeight: 1.6, padding: '8px 10px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-2)' },
      errText: { fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary)' },
      quickBar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      searchInput: { font: 'inherit', fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', padding: '5px 10px', width: '100%', boxSizing: 'border-box' },
      rowActions: { display: 'flex', alignItems: 'center', gap: '8px', flex: 'none' },
      modalBackdrop: { position: 'fixed', inset: 0, zIndex: 2147483600, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' },
      modalCard: { width: 'min(480px, 100%)', maxHeight: '82vh', overflow: 'auto', boxSizing: 'border-box', borderRadius: '12px', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l2)', boxShadow: '0 12px 40px rgba(0,0,0,.35)', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '10px', color: 'var(--dsw-alias-label-primary)' },
      modalTitle: { fontSize: '15px', fontWeight: 600, lineHeight: 1.5 },
      modalText: { fontSize: '13px', lineHeight: 1.7, color: 'var(--dsw-alias-label-primary)', margin: 0 },
      panelCard: { position: 'fixed', zIndex: 2147483400, width: '330px', maxWidth: 'calc(100vw - 16px)', maxHeight: 'calc(100vh - 24px)', overflowY: 'auto', boxSizing: 'border-box', borderRadius: '12px', border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-overlay)', color: 'var(--dsw-alias-label-primary)', boxShadow: '0 12px 36px rgba(0,0,0,.28)', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '12.5px', lineHeight: 1.6 },
      panelHead: { display: 'flex', alignItems: 'center', gap: '8px' },
      panelTitle: { fontSize: '13.5px', fontWeight: 600, flex: 1, minWidth: 0 },
      panelSectionTitle: { fontSize: '11px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary)', letterSpacing: '.02em' },
      panelSummary: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', lineHeight: 1.55 },
      panelSkillChips: { display: 'flex', flexWrap: 'wrap', gap: '5px' },
      panelDivider: { height: '1px', background: 'var(--dsw-alias-border-l1)', margin: '0' },
      panelModeBtn: { display: 'flex', alignItems: 'center', gap: '6px', textAlign: 'left', width: '100%', boxSizing: 'border-box', font: 'inherit', fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '8px', padding: '6px 9px', cursor: 'pointer' },
      panelModeBtnActive: { borderColor: 'var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-bg-layer-2)' },
      skillRow: { display: 'flex', alignItems: 'center', gap: '12px', padding: '9px 2px', borderTop: '1px solid var(--dsw-alias-border-l1)' },
      skillRowFirst: { borderTop: 'none' },
      skillName: { fontFamily: MONO, fontSize: '12.5px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-2)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px', padding: '1px 6px', whiteSpace: 'nowrap' },
      skillDesc: { fontSize: '12px', lineHeight: 1.55, color: 'var(--dsw-alias-label-secondary)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word' },
      tag: { fontSize: '10.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '999px', padding: '0 6px', whiteSpace: 'nowrap' },
      tagWarn: { color: 'var(--dsw-alias-state-warn-primary)', borderColor: 'var(--dsw-alias-state-warn-primary)' },
      tagOff: { color: 'var(--dsw-alias-label-tertiary)', background: 'var(--dsw-alias-bg-layer-2)' },
      tagBrand: { color: 'var(--dsw-alias-brand-primary)', borderColor: 'var(--dsw-alias-brand-primary)' },
      modeRow: { display: 'flex', flexDirection: 'column', gap: '6px', padding: '10px 12px', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px', background: 'var(--dsw-alias-bg-base)' },
      chip: { display: 'inline-flex', alignItems: 'center', fontSize: '11px', lineHeight: 1.5, fontFamily: MONO, color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-layer-2)', border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '6px', padding: '1px 6px', whiteSpace: 'nowrap' },
      chipOff: { color: 'var(--dsw-alias-label-tertiary)', textDecoration: 'line-through' },
      chipMissing: { color: 'var(--dsw-alias-state-warn-primary)', borderColor: 'var(--dsw-alias-state-warn-primary)' },
      mono: { fontFamily: MONO, fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', wordBreak: 'break-all' },
      footer: { fontSize: '11.5px', lineHeight: 1.7, color: 'var(--dsw-alias-label-tertiary)' },
      field: { display: 'flex', flexDirection: 'column', gap: '4px' },
      pickGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '6px' },
      pickItem: function (checked) {
        return { display: 'flex', alignItems: 'center', gap: '7px', padding: '6px 8px', borderRadius: '8px', cursor: 'pointer', border: '1px solid ' + (checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'), background: checked ? 'var(--dsw-alias-bg-layer-2)' : 'transparent', minWidth: 0 }
      },
      pickDesc: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 },
    }

    /* ─────────────────────────── 小部件 ─────────────────────────── */
    function Button(props) {
      var base = props.variant === 'primary' ? styles.btnPrimary : props.variant === 'danger' ? styles.btnDanger : styles.btnSecondary
      if (props.small) base = Object.assign({}, base, styles.btnSmall)
      var st = Object.assign({}, base, props.disabled ? { opacity: 0.5, cursor: 'default' } : null, props.style || null)
      return h('button', {
        type: 'button', ref: props.buttonRef || undefined, disabled: props.disabled ? true : undefined, onClick: props.onClick, title: props.title,
        'aria-label': props.ariaLabel || undefined, 'aria-pressed': props.pressed === undefined ? undefined : (props.pressed ? 'true' : 'false'),
        style: st, 'data-action': props.action || undefined,
      }, props.children)
    }

    function ToggleSwitch(props) {
      var on = !!props.checked
      var dis = !!props.disabled
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': props.label, title: props.label,
        disabled: dis ? true : undefined, onClick: props.onChange,
        style: {
          position: 'relative', flex: 'none', width: '38px', height: '22px', borderRadius: '999px', padding: 0,
          border: '1px solid ' + (on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'),
          background: on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-2)',
          cursor: dis ? 'default' : 'pointer', opacity: dis ? 0.55 : 1, boxSizing: 'border-box', transition: 'background .15s',
        },
      }, h('span', {
        'aria-hidden': true,
        style: { position: 'absolute', top: '2px', left: on ? '18px' : '2px', width: '16px', height: '16px', borderRadius: '50%', background: on ? 'var(--dsw-alias-bg-base)' : 'var(--dsw-alias-state-idle-primary)', transition: 'left .15s' },
      }))
    }

    function Sparkle(props) {
      var s = props && props.size ? props.size : 14
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', 'aria-hidden': true, style: { flex: 'none', display: 'block' } },
        h('path', { d: 'M12 2.5l2.3 6.1 6.2 2.4-6.2 2.4L12 19.5l-2.3-6.1L3.5 11l6.2-2.4z', fill: props && props.muted ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-brand-primary)' }),
        h('path', { d: 'M19 16.5l.9 2.3 2.1.9-2.1.9L19 22.9l-.9-2.3-2.1-.9 2.1-.9z', fill: props && props.muted ? 'var(--dsw-alias-label-tertiary)' : 'var(--dsw-alias-brand-primary)', opacity: 0.7 }),
      )
    }

    function readError(payload, fallback) {
      try { if (payload && payload.error && payload.error.message) return String(payload.error.message) } catch (_e) { /* ignore */ }
      return fallback
    }

    function sourceLabel(src) {
      if (LANG === 'zh') {
        if (src === 'bundled') return '内置'
        if (src === 'user-dsh') return '用户安装'
        if (src === 'custom') return '自定义目录'
        if (src === 'project-dsh' || src === 'project-agents') return '项目'
        if (src === 'user-agents') return '用户 agent'
        if (src === 'runtime') return '运行时'
        return String(src || '其他')
      }
      if (src === 'user-dsh') return 'user'
      if (src === 'custom') return 'custom dir'
      if (src === 'project-dsh' || src === 'project-agents') return 'project'
      if (src === 'user-agents') return 'user agents'
      return String(src || 'other')
    }

    async function readJson(res) {
      var j = null
      try { j = await res.json() } catch (_e) { j = null }
      if (!res.ok || !j || j.ok === false) throw new Error(readError(j, 'HTTP ' + res.status))
      return j
    }

    /* ─────────────────────────── 右上角快捷面板：共享状态 ─────────────────────────── */
    // 指示器在会话头部槽位里，弹出的面板注册在 shell.overlay（浮在最上层、不会被头部裁切）。
    // 两个组件不在同一棵子树，用这个很小的外部 store 传“开没开 / 锚点在哪 / 状态显不显示”。
    var panelStore = { open: false, sid: '', anchor: null, vw: 1280, vh: 800, visible: true }
    var panelListeners = new Set()
    function emitPanel(patch) {
      var changed = false
      for (var k in patch) {
        if (panelStore[k] !== patch[k]) { panelStore[k] = patch[k]; changed = true }
      }
      if (!changed) return
      panelListeners.forEach(function (fn) { try { fn() } catch (_e) { /* ignore */ } })
    }
    function usePanelStore() {
      var p = useState(0)
      var bump = p[1]
      useEffect(function () {
        var fn = function () { bump(function (n) { return n + 1 }) }
        panelListeners.add(fn)
        return function () { panelListeners.delete(fn) }
      }, [])
      return panelStore
    }
    function closePanel(restoreFocus) {
      var wasOpen = panelStore.open
      emitPanel({ open: false })
      if (wasOpen && restoreFocus) {
        try {
          var el = document.querySelector('[data-dsh-skill-panel="pill"]')
          if (el && el.focus) el.focus({ preventScroll: true })
        } catch (_e) { /* ignore */ }
      }
    }
    function togglePanel(sid, rect) {
      if (panelStore.open && panelStore.sid === sid) { closePanel(false); return }
      var vw = (typeof window !== 'undefined' && window.innerWidth) || 1280
      var vh = (typeof window !== 'undefined' && window.innerHeight) || 800
      emitPanel({
        open: true, sid: sid, vw: vw, vh: vh,
        anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: rect.width, height: rect.height },
      })
    }
    function Chevron() {
      return h('svg', { width: 10, height: 10, viewBox: '0 0 24 24', 'aria-hidden': true, style: { flex: 'none', display: 'block' } },
        h('path', { d: 'M6 9l6 6 6-6', fill: 'none', stroke: 'var(--dsw-alias-label-tertiary)', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    /* ─────────────────────────── 右上角指示器 ─────────────────────────── */
    function SkillStatusPill(props) {
      var sid = props && props.sessionId ? String(props.sessionId) : ''
      var store = usePanelStore()
      var pillRef = useRef(null)
      // show 为 null 表示还没问到“要不要显示”的偏好：先不渲染，避免关闭后刷新页面时闪一下状态。
      var pair = useState({ phase: 'loading', display: null, show: null })
      var state = pair[0]
      var setState = pair[1]

      useEffect(function () {
        if (!sid) { setState({ phase: 'loading', display: null, show: null }); return undefined }
        var stopped = false
        var timer = null
        var alive = null
        setState({ phase: 'loading', display: null, show: null })
        function schedule() { if (!stopped) timer = setTimeout(load, 1600) }
        function load() {
          if (stopped) return
          alive = new AbortController()
          fetch(API + '/session?sessionId=' + encodeURIComponent(sid), { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: alive.signal })
            .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j } }) })
            .then(function (x) {
              if (stopped) return
              if (!x.ok || !x.j || x.j.ok !== true || !x.j.display) throw new Error('bad response')
              var show = x.j.showHeaderStatus !== false
              setState({ phase: 'ready', display: x.j.display, show: show })
              emitPanel({ visible: show })
              if (!show && panelStore.open) closePanel(false)
            })
            .catch(function (e) {
              if (stopped) return
              // 请求失败不冒充“暂无”：有上一次结果就保留它，没有就明确说状态未知；1.6 秒后自动重试。
              setState(function (prev) {
                if (prev.display) return { phase: 'ready', display: prev.display, show: prev.show, stale: true }
                return { phase: 'error', display: null, show: prev.show, error: String((e && e.message) || e) }
              })
            })
            .then(schedule)
        }
        load()
        return function () {
          stopped = true
          if (timer) clearTimeout(timer)
          try { alive && alive.abort() } catch (_e) { /* ignore */ }
          if (panelStore.open && panelStore.sid === sid) emitPanel({ open: false })
        }
      }, [sid])

      // 设置里关掉「右上角 Skill 状态」→ 整个指示器不渲染（连“检查中/未知”也不占位置）。
      if (state.show !== true) return null

      var phase = state.phase
      var display = state.display
      var panelOpen = !!(store.open && store.sid === sid)
      var skills = display && Array.isArray(display.skills) ? display.skills : []
      var ready = phase === 'ready' && !!display
      var empty = ready && (display.none === true || skills.length === 0)
      // 模式/单独启用还开着，但里面一个可用 skill 都没有：这是“空集合”而不是“没在用 skill”。
      var scoped = empty && !!(display.modeName || display.filtered)
      var none = !ready || (empty && !scoped)
      var prefix = ''
      if (display) {
        if (display.modeName) prefix = display.modeName
        else if (display.filtered) prefix = tx('pillSingle')
        else if (display.kind === 'recent' || display.label === '最近使用') prefix = tx('pillRecent')
      }
      var shown = skills.slice(0, 2)
      var more = skills.length - shown.length
      var tip
      if (phase === 'loading') tip = tx('pillChecking')
      else if (phase === 'error') tip = tx('pillUnknown') + (LANG === 'zh' ? '（正在重试）' : ' (retrying)')
      else if (scoped) tip = LANG === 'zh' ? ('「' + prefix + '」还开着，但其中的 skill 都没装或已被停用') : ('“' + prefix + '” is still active, but none of its skills is available')
      else if (none) tip = LANG === 'zh' ? '暂无 skill 调用' : 'No skill in use'
      else {
        var head = display.modeName ? (LANG === 'zh' ? '模式：' + display.modeName + '\n' : 'Mode: ' + display.modeName + '\n') : ''
        var useRecent = !display.filtered && (display.kind === 'recent' || display.label === '最近使用')
        tip = head + tx(useRecent ? 'pillTipRecent' : 'pillTipUse') + skills.join(LANG === 'zh' ? '、' : ', ')
      }
      var pillStyle = {
        display: 'inline-flex', alignItems: 'center', gap: '5px', height: '26px', padding: '0 9px', boxSizing: 'border-box',
        borderRadius: '999px', border: '1px solid ' + (panelOpen ? 'var(--dsw-alias-border-l2)' : 'var(--dsw-alias-border-l1)'),
        background: panelOpen ? 'var(--dsw-alias-bg-layer-2)' : 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)', fontSize: '12px', fontFamily: 'inherit', lineHeight: 1, whiteSpace: 'nowrap', maxWidth: '320px', overflow: 'hidden', flex: 'none',
        cursor: 'pointer', appearance: 'none', textAlign: 'left', verticalAlign: 'middle',
      }
      var chipStyle = { display: 'inline-block', padding: '2px 6px', borderRadius: '6px', background: 'var(--dsw-alias-bg-layer-2)', border: '1px solid var(--dsw-alias-border-l1)', fontFamily: MONO, fontSize: '11px', lineHeight: 1.35, maxWidth: '112px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
      var quiet = none || phase === 'loading' || phase === 'error' || scoped
      var kids = [h(Sparkle, { key: 'spark', size: 13, muted: quiet })]
      if (phase === 'loading') {
        kids.push(h('span', { key: 'loading', style: { color: 'var(--dsw-alias-label-secondary)' } }, tx('pillChecking')))
      } else if (phase === 'error') {
        kids.push(h('span', { key: 'unknown', style: { color: 'var(--dsw-alias-label-secondary)' } }, tx('pillUnknown')))
      } else if (scoped) {
        kids.push(h('span', { key: 'prefix', style: { fontWeight: 600, color: 'var(--dsw-alias-label-secondary)', maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis' } }, prefix))
        kids.push(h('span', { key: 'noavail', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, tx('pillNoAvailable')))
      } else if (none) {
        // 空态用 label-secondary（不是 tertiary）：12px 常规字在浅色下也达到 4.5:1。
        kids.push(h('span', { key: 'none', style: { color: 'var(--dsw-alias-label-secondary)' } }, LANG === 'zh' ? '暂无 skill 调用' : 'No skill in use'))
      } else {
        if (prefix) kids.push(h('span', { key: 'prefix', style: { fontWeight: 600, color: 'var(--dsw-alias-label-secondary)', maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis' } }, prefix))
        for (var i = 0; i < shown.length; i++) kids.push(h('span', { key: 'chip-' + shown[i], style: chipStyle }, shown[i]))
        if (more > 0) kids.push(h('span', { key: 'more', style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px' } }, '+' + more))
      }
      kids.push(h(Chevron, { key: 'chev' }))
      return h('button', {
        type: 'button', ref: pillRef, 'data-dsh-skill-panel': 'pill', 'data-phase': phase,
        title: tip + '\n' + tx('panelOpenHint'), 'aria-label': tip + ' — ' + tx('panelOpenHint'),
        'aria-haspopup': 'dialog', 'aria-expanded': panelOpen ? 'true' : 'false', 'aria-controls': panelOpen ? 'dsh-skill-panel-quickpanel' : undefined,
        onClick: function (e) {
          try {
            var r = e.currentTarget.getBoundingClientRect()
            togglePanel(sid, r)
          } catch (_e) { /* ignore */ }
        },
        style: pillStyle,
      }, kids)
    }

    /* ─────────────────────────── 右上角快捷面板（shell.overlay） ─────────────────────────── */
    function SkillQuickPanel() {
      var store = usePanelStore()
      var open = !!(store.open && store.visible !== false && store.sid)
      var sid = store.sid
      var dataP = useState(null); var data = dataP[0]; var setData = dataP[1]
      var errP = useState(''); var err = errP[0]; var setErr = errP[1]
      var busyP = useState(''); var busy = busyP[0]; var setBusy = busyP[1]
      var panelRef = useRef(null)

      // 打开时拉一次完整状态（模式列表 + 当前会话），之后每 2.2 秒静默刷新
      useEffect(function () {
        if (!open) { setData(null); setErr(''); setBusy(''); return undefined }
        var stopped = false
        var timer = null
        var alive = null
        function load(silent) {
          if (stopped) return
          alive = new AbortController()
          fetch(API + '/state?sessionId=' + encodeURIComponent(sid), { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: alive.signal })
            .then(function (r) { return r.json().catch(function () { return null }).then(function (j) { return { ok: r.ok, status: r.status, j: j } }) })
            .then(function (x) {
              if (stopped) return
              if (!x.ok || !x.j || x.j.ok !== true) throw new Error(readError(x.j, 'HTTP ' + x.status))
              setData(x.j); setErr('')
            })
            .catch(function (e) {
              if (stopped || (e && e.name === 'AbortError')) return
              if (!silent) setErr(String((e && e.message) || e))
            })
            .then(function () { if (!stopped) timer = setTimeout(function () { load(true) }, 2200) })
        }
        load(false)
        return function () { stopped = true; if (timer) clearTimeout(timer); try { alive && alive.abort() } catch (_e) { /* ignore */ } }
      }, [open, sid])

      // Esc 关闭并把焦点还给右上角按钮；Tab 在面板内循环；点外面或窗口改变大小也收起
      useEffect(function () {
        if (!open) return undefined
        function onKey(e) {
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePanel(true); return }
          if (e.key === 'Tab' && panelRef.current) {
            var all = panelRef.current.querySelectorAll('button:not([disabled])')
            if (!all.length) return
            var first = all[0]
            var last = all[all.length - 1]
            if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
          }
        }
        function onDown(e) {
          var t = e.target
          if (panelRef.current && t && panelRef.current.contains(t)) return
          if (t && t.closest && t.closest('[data-dsh-skill-panel="pill"]')) return
          closePanel(false)
        }
        function onResize() { closePanel(false) }
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('mousedown', onDown, true)
        window.addEventListener('resize', onResize)
        try { if (panelRef.current && panelRef.current.focus) panelRef.current.focus({ preventScroll: true }) } catch (_e) { /* ignore */ }
        return function () {
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('mousedown', onDown, true)
          window.removeEventListener('resize', onResize)
        }
      }, [open])

      if (!open) return null
      var rect = store.anchor
      if (!rect) return null
      var vw = store.vw || 1280
      var vh = store.vh || 800
      var width = Math.max(240, Math.min(330, vw - 16))
      var left = Math.round(Math.min(Math.max(rect.right - width, 8), Math.max(8, vw - 8 - width)))
      var top = Math.round(rect.bottom + 8)
      var maxH = Math.max(180, vh - top - 12)
      var panelStyle = Object.assign({}, styles.panelCard, { left: left + 'px', top: top + 'px', width: width + 'px', maxHeight: maxH + 'px' })

      function doAction(action, name) {
        if (busy) return
        setBusy(action + ':' + (name || '')); setErr('')
        fetch(API + '/session/action', {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, action: action, name: name || '' }),
        })
          .then(function (r) { return r.json().catch(function () { return null }).then(function (j) { return { ok: r.ok, status: r.status, j: j } }) })
          .then(function (x) {
            if (!x.ok || !x.j || x.j.ok !== true) throw new Error(readError(x.j, 'HTTP ' + x.status))
            setData(x.j); setBusy('')
          })
          .catch(function (e) { setBusy(''); setErr(tx('actionFail') + String((e && e.message) || e)) })
      }

      var headerKids = [
        h(Sparkle, { key: 'spark', size: 14, muted: !(data && data.display && data.display.filtered) }),
        h('span', { key: 'title', style: styles.panelTitle }, tx('panelTitle')),
        h('button', {
          key: 'close', type: 'button', 'aria-label': tx('panelClose'), title: tx('panelClose'), onClick: function () { closePanel(true) },
          style: { flex: 'none', width: '24px', height: '24px', borderRadius: '6px', border: '1px solid transparent', background: 'transparent', color: 'var(--dsw-alias-label-secondary)', cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: 0 },
        }, '×'),
      ]
      var body = []
      if (!data && !err) {
        body.push(h('div', { key: 'loading', style: { color: 'var(--dsw-alias-label-secondary)' } }, tx('panelLoading')))
      } else if (!data && err) {
        body.push(h('div', { key: 'err', role: 'alert', style: styles.errText }, tx('panelError') + err))
      } else if (data) {
        var display = data.display || { label: '', kind: 'none', skills: [], none: true, filtered: false, modeName: null, invoked: [] }
        var session = data.session || {}
        var modes = Array.isArray(data.modes) ? data.modes : []
        var chips = Array.isArray(display.skills) ? display.skills : []
        var residentNames = Array.isArray(data.resident) ? data.resident : []
        var emptyScoped = display.none === true && !!(display.modeName || display.filtered)
        var summaryTitle = display.filtered
          ? (display.modeName ? tx('panelMode', display.modeName) : tx('pillSingle'))
          : tx('panelDefault')
        var recentLabel = (!display.filtered && display.kind === 'recent' && chips.length) ? tx('pillRecent') : ''
        var showResident = !display.filtered && residentNames.length > 0

        body.push(h('div', { key: 'summary', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          h('div', { style: styles.panelSummary }, summaryTitle),
          emptyScoped ? h('div', { style: Object.assign({}, styles.errText, { color: 'var(--dsw-alias-state-warn-primary)' }) }, tx('panelNoAvailable')) : null,
          recentLabel ? h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, recentLabel) : null,
          chips.length ? h('div', { style: styles.panelSkillChips }, chips.map(function (n) { return h('span', { key: n, title: residentNames.indexOf(n) >= 0 ? tx('residentTag') : undefined, style: residentNames.indexOf(n) >= 0 ? Object.assign({}, styles.chip, { borderColor: 'var(--dsw-alias-brand-primary)' }) : styles.chip }, n) })) : null,
          showResident ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
            h('div', { style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)' } }, tx('panelResident')),
            h('div', { style: styles.panelSkillChips }, residentNames.map(function (n) { return h('span', { key: 'pin-' + n, style: Object.assign({}, styles.chip, { borderColor: 'var(--dsw-alias-brand-primary)' }) }, '📌 ' + n) })),
          ) : null,
        ))
        body.push(h('div', { key: 'div1', style: styles.panelDivider }))
        body.push(h('div', { key: 'mt', style: styles.panelSectionTitle }, tx('panelModes')))
        if (!modes.length) {
          body.push(h('div', { key: 'nomo', style: styles.hint }, tx('panelNoModes')))
        } else {
          for (var mi = 0; mi < modes.length; mi++) {
            (function (m) {
              var isCurrent = display.modeName === m.name
              var working = busy === 'use_mode:' + m.name
              body.push(h('button', {
                key: 'mode-' + m.id, type: 'button', disabled: busy ? true : undefined,
                'aria-pressed': isCurrent ? 'true' : 'false',
                onClick: function () { doAction('use_mode', m.name) },
                title: m.description || m.name,
                style: Object.assign({}, styles.panelModeBtn, isCurrent ? styles.panelModeBtnActive : null, busy && !working ? { opacity: 0.55, cursor: 'default' } : null),
              },
                h('span', { style: { fontWeight: 600, flex: 'none' } }, m.name),
                h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11.5px' } }, String(m.skills.length) + (LANG === 'zh' ? ' 个 skill' : ' skills')),
                h('span', { style: { marginLeft: 'auto', flex: 'none', fontSize: '11px', color: isCurrent ? 'var(--dsw-alias-label-primary)' : 'var(--dsw-alias-label-tertiary)' } }, working ? tx('panelWorking') : (isCurrent ? tx('panelCurrent') : '')),
              ))
            })(modes[mi])
          }
        }
        var canReset = !!(display.filtered || (session && Array.isArray(session.blocked) && session.blocked.length))
        if (canReset) {
          body.push(h('div', { key: 'div2', style: styles.panelDivider }))
          body.push(h('div', { key: 'at', style: styles.panelSectionTitle }, tx('panelActions')))
          var resetWorking = busy === 'clear:'
          body.push(h('button', {
            key: 'reset', type: 'button', disabled: busy ? true : undefined, onClick: function () { doAction('clear', '') },
            style: Object.assign({}, styles.panelModeBtn, { justifyContent: 'center', color: 'var(--dsw-alias-label-primary)' }, busy ? { opacity: resetWorking ? 0.75 : 0.55, cursor: 'default' } : null),
          }, resetWorking ? tx('panelWorking') : tx('panelReset')))
        }
        if (err) body.push(h('div', { key: 'aerr', role: 'alert', style: styles.errText }, err))
        if (busy) body.push(h('div', { key: 'busy', role: 'status', style: { fontSize: '11.5px', color: 'var(--dsw-alias-label-secondary)' } }, tx('panelWorking')))
        body.push(h('div', { key: 'div3', style: styles.panelDivider }))
        body.push(h('div', { key: 'foot', style: { fontSize: '11px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 } }, tx('panelFooter')))
      }
      return h('div', {
        id: 'dsh-skill-panel-quickpanel', ref: panelRef, role: 'dialog', 'aria-modal': 'false', 'aria-label': tx('panelTitle'), tabIndex: -1,
        'data-dsh-skill-panel': 'quickpanel', style: panelStyle,
      }, h('div', { style: styles.panelHead }, headerKids), body)
    }

    /* ─────────────────────────── 模式编辑器 ─────────────────────────── */
    function ModeEditor(props) {
      var draft = props.draft
      var setDraft = props.setDraft
      var skills = props.skills || []
      var busy = !!props.busy
      var errName = props.errName || ''
      var errSkills = props.errSkills || ''

      // 列表 = 已安装的 skill ∪ 草稿里已有但当前没找到的名字
      var installedNames = {}
      for (var i = 0; i < skills.length; i++) installedNames[skills[i].name] = true
      var rows = skills.map(function (s) { return { name: s.name, description: s.description || '', enabled: s.enabled, resident: !!s.resident, installed: true } })
      for (var j = 0; j < draft.skills.length; j++) {
        var n = draft.skills[j]
        if (!Object.prototype.hasOwnProperty.call(installedNames, n)) rows.push({ name: n, description: '', enabled: false, installed: false })
      }

      function toggle(name) {
        setDraft(function (prev) {
          if (!prev) return prev
          var has = prev.skills.indexOf(name) >= 0
          return Object.assign({}, prev, { skills: has ? prev.skills.filter(function (x) { return x !== name }) : prev.skills.concat([name]) })
        })
      }
      function field(key) {
        return function (e) {
          var v = e.target.value
          setDraft(function (prev) { if (!prev) return prev; return Object.assign({}, prev, { [key]: v }) })
        }
      }

      return h('div', { style: Object.assign({}, styles.modeRow, { borderColor: 'var(--dsw-alias-brand-primary)', gap: '10px' }), 'data-dsh-skill-panel': 'mode-editor' },
        h('div', { style: styles.cardTitle }, h('span', null, draft.id ? tx('formEdit') : tx('formNew'))),
        h('div', { style: styles.row },
          h('label', { style: Object.assign({}, styles.field, styles.grow) },
            h('span', { style: styles.label }, tx('nameLabel')),
            h('input', {
              id: 'dsh-skill-panel-mode-name', type: 'text', value: draft.name, maxLength: 40, placeholder: tx('namePh'), disabled: busy, onChange: field('name'),
              'aria-invalid': errName ? 'true' : undefined, 'aria-describedby': errName ? 'dsh-skill-panel-mode-name-err' : undefined,
              style: Object.assign({}, styles.input, errName ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : null),
            }),
          ),
        ),
        errName ? h('div', { id: 'dsh-skill-panel-mode-name-err', role: 'alert', style: styles.errText }, errName) : null,
        h('label', { style: styles.field },
          h('span', { style: styles.label }, tx('descLabel')),
          h('textarea', { value: draft.description, rows: 2, maxLength: 300, placeholder: tx('descPh'), disabled: busy, onChange: field('description'), style: styles.input }),
        ),
        h('div', { style: styles.row },
          h('span', { style: styles.label }, tx('pickLabel')),
          h('span', { style: Object.assign({}, styles.hint, { marginLeft: 'auto' }) }, tx('pickedN', draft.skills.length)),
        ),
        h('div', { style: styles.hint }, tx('pickHint')),
        errSkills ? h('div', { id: 'dsh-skill-panel-mode-skills-err', role: 'alert', style: styles.errText }, errSkills) : null,
        h('div', { style: Object.assign({}, styles.pickGrid, errSkills ? { outline: '1px solid var(--dsw-alias-state-error-primary)', outlineOffset: '4px', borderRadius: '8px' } : null), role: 'group', 'aria-label': tx('pickLabel'), 'aria-describedby': errSkills ? 'dsh-skill-panel-mode-skills-err' : undefined }, rows.map(function (r) {
          var checked = draft.skills.indexOf(r.name) >= 0
          return h('label', { key: r.name, style: styles.pickItem(checked), title: r.description || r.name },
            h('input', { type: 'checkbox', checked: checked, disabled: busy, onChange: function () { toggle(r.name) } }),
            h('span', { style: { fontFamily: MONO, fontSize: '12px', whiteSpace: 'nowrap' } }, r.name),
            h('span', { style: styles.pickDesc }, r.description || ''),
            !r.installed ? h('span', { style: Object.assign({}, styles.tag, styles.tagWarn) }, tx('tagMissing')) : (r.resident ? h('span', { style: Object.assign({}, styles.tag, styles.tagBrand) }, tx('residentTag')) : (!r.enabled ? h('span', { style: styles.tag }, tx('off')) : null)),
          )
        })),
        h('div', { style: styles.row },
          h(Button, { variant: 'primary', disabled: busy, onClick: props.onSave }, busy ? tx('saving') : tx('save')),
          h(Button, { disabled: busy, onClick: props.onCancel }, tx('cancel')),
        ),
      )
    }

    /* ─────────────────────────── 设置页 ─────────────────────────── */
    function SkillPanelPage() {
      var snapPair = useState(null); var snap = snapPair[0]; var setSnap = snapPair[1]
      var statusPair = useState('loading'); var status = statusPair[0]; var setStatus = statusPair[1]
      var errPair = useState(''); var error = errPair[0]; var setError = errPair[1]
      var noticePair = useState(null); var notice = noticePair[0]; var setNotice = noticePair[1]
      var busyPair = useState(false); var busy = busyPair[0]; var setBusy = busyPair[1]
      var draftPair = useState(null); var draft = draftPair[0]; var setDraft = draftPair[1]
      var delPair = useState(null); var pendingDelete = delPair[0]; var setPendingDelete = delPair[1]
      var urlPair = useState(''); var url = urlPair[0]; var setUrl = urlPair[1]
      var pathPair = useState(''); var localPath = pathPair[0]; var setLocalPath = pathPair[1]
      var installingPair = useState(''); var installing = installingPair[0]; var setInstalling = installingPair[1]
      var refreshingPair = useState(false); var refreshing = refreshingPair[0]; var setRefreshing = refreshingPair[1]
      var pendingSkillPair = useState(''); var pendingSkill = pendingSkillPair[0]; var setPendingSkill = pendingSkillPair[1]
      var queryPair = useState(''); var query = queryPair[0]; var setQuery = queryPair[1]
      var modeNameErrPair = useState(''); var modeNameErr = modeNameErrPair[0]; var setModeNameErr = modeNameErrPair[1]
      var modeSkillsErrPair = useState(''); var modeSkillsErr = modeSkillsErrPair[0]; var setModeSkillsErr = modeSkillsErrPair[1]
      var urlErrPair = useState(''); var urlErr = urlErrPair[0]; var setUrlErr = urlErrPair[1]
      var pathErrPair = useState(''); var pathErr = pathErrPair[0]; var setPathErr = pathErrPair[1]
      var deleteSkillPair = useState(null); var pendingDeleteSkill = deleteSkillPair[0]; var setPendingDeleteSkill = deleteSkillPair[1]
      var deleteBusyPair = useState(false); var deleteBusy = deleteBusyPair[0]; var setDeleteBusy = deleteBusyPair[1]
      var deleteErrPair = useState(''); var deleteErr = deleteErrPair[0]; var setDeleteErr = deleteErrPair[1]
      var cancelDeleteRef = useRef(null)
      var confirmDeleteRef = useRef(null)
      var deleteDialogRef = useRef(null)

      var load = useCallback(function (silent) {
        if (!silent) setStatus('loading')
        if (silent) setRefreshing(true)
        fetch(API + '/state', { method: 'GET', credentials: 'same-origin', cache: 'no-store' })
          .then(function (res) { return res.json().catch(function () { return null }).then(function (j) { return { res: res, j: j } }) })
          .then(function (x) {
            if (!x.res.ok || !x.j || x.j.ok === false) throw new Error(readError(x.j, 'HTTP ' + x.res.status))
            setSnap(x.j); setStatus('ready')
            if (silent) setNotice({ kind: 'ok', text: tx('refreshed') })
          })
          .catch(function (err) {
            var msg = String((err && err.message) || err)
            if (silent) setNotice({ kind: 'err', text: tx('refreshFail', msg) })
            else { setStatus('error'); setError(msg) }
          })
          .then(function () { if (silent) setRefreshing(false) })
      }, [])
      useEffect(function () { load() }, [load])
      // 用户一改草稿，就把它对应的就地校验提示撤掉
      useEffect(function () {
        if (!draft) return
        if (modeNameErr && String(draft.name || '').trim()) setModeNameErr('')
        if (modeSkillsErr && draft.skills && draft.skills.length) setModeSkillsErr('')
      }, [draft, modeNameErr, modeSkillsErr])
      // 删除确认弹窗：打开时焦点落在「取消」（破坏性操作默认不聚焦确认）；Esc 关闭；Tab 在两个按钮里循环。
      useEffect(function () {
        if (!pendingDeleteSkill) return undefined
        try { if (cancelDeleteRef.current && cancelDeleteRef.current.focus) cancelDeleteRef.current.focus() } catch (_e) { /* ignore */ }
        function onKey(e) {
          if (e.key === 'Escape') {
            e.preventDefault(); e.stopPropagation()
            if (!deleteBusy) { setPendingDeleteSkill(null); setDeleteErr('') }
            return
          }
          if (e.key === 'Tab') {
            var first = cancelDeleteRef.current
            var last = confirmDeleteRef.current
            if (!first || !last) return
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
            else if (document.activeElement !== first && document.activeElement !== last) { e.preventDefault(); first.focus() }
          }
        }
        document.addEventListener('keydown', onKey, true)
        return function () { document.removeEventListener('keydown', onKey, true) }
      }, [pendingDeleteSkill, deleteBusy])

      async function post(path, body) {
        setBusy(true); setNotice(null)
        try {
          var res = await fetch(API + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
          var j = await readJson(res)
          if (j && j.ok !== false) setSnap(j)
          return j
        } catch (e) {
          setNotice({ kind: 'err', text: tx('actionFail') + String((e && e.message) || e) })
          return null
        } finally {
          setBusy(false)
        }
      }

      if (status === 'loading' && !snap) {
        return h('div', { style: styles.page, 'data-dsh-skill-panel': 'page' }, h('div', { style: styles.sub }, tx('loading')))
      }
      if (status === 'error' && !snap) {
        return h('div', { style: styles.page, 'data-dsh-skill-panel': 'page' },
          h('div', { style: { fontSize: '13px', color: 'var(--dsw-alias-state-error-primary)' } }, tx('loadFail') + error),
          h(Button, { onClick: function () { setError(''); load() } }, tx('retry')),
        )
      }
      if (!snap) return null

      var allSkills = Array.isArray(snap.skills) ? snap.skills : []
      var modes = Array.isArray(snap.modes) ? snap.modes : []
      var skillByName = {}
      for (var i = 0; i < allSkills.length; i++) skillByName[allSkills[i].name] = allSkills[i]
      var enabledCount = 0
      for (var k = 0; k < allSkills.length; k++) if (allSkills[k].enabled) enabledCount++
      var residentCount = 0
      for (var rk = 0; rk < allSkills.length; rk++) if (allSkills[rk].resident) residentCount++
      var q = query.trim().toLowerCase()
      var visibleSkills = q ? allSkills.filter(function (s) {
        return String(s.name || '').toLowerCase().indexOf(q) >= 0 || String(s.description || '').toLowerCase().indexOf(q) >= 0
      }) : allSkills
      var showHeaderStatus = !(snap.ui && snap.ui.showHeaderStatus === false)
      var lock = busy || !!installing || deleteBusy
      var version = (snap.plugin && snap.plugin.version) || ''

      function toggleSkill(skill) {
        if (lock || pendingSkill || skill.resident) return
        var next = !skill.enabled
        setPendingSkill(skill.name)
        post('/skill', { name: skill.name, enabled: next }).then(function (j) {
          if (!j) return
          setNotice({ kind: 'ok', text: LANG === 'zh'
            ? (next ? '已启用「' + skill.name + '」，模型和 /name 可以再次使用它。' : '已停用「' + skill.name + '」，模型和 /name 都不会再调用它（文件没删）。')
            : (next ? 'Enabled “' + skill.name + '”.' : 'Disabled “' + skill.name + '”. Files on disk are untouched.') })
        }).then(function () { setPendingSkill('') })
      }

      function toggleResident(skill) {
        if (lock || pendingSkill) return
        var next = !skill.resident
        setPendingSkill(skill.name)
        post('/skill/resident', { name: skill.name, resident: next }).then(function (j) {
          if (!j) return
          setNotice({ kind: 'ok', text: next ? tx('residentOnMsg', skill.name) : tx('residentOffMsg', skill.name) })
        }).then(function () { setPendingSkill('') })
      }

      function toggleHeaderStatus() {
        if (lock) return
        var next = !showHeaderStatus
        post('/preferences', { showHeaderStatus: next }).then(function (j) {
          if (j) setNotice({ kind: 'ok', text: next ? tx('headerStatusOn') : tx('headerStatusOff') })
        })
      }

      function askDeleteSkill(skill) {
        if (lock || deleteBusy || !skill || !skill.deletable || skill.resident) return
        setNotice(null); setDeleteErr('')
        setPendingDeleteSkill(skill)
      }
      function closeDeleteDialog() {
        if (deleteBusy) return
        setPendingDeleteSkill(null); setDeleteErr('')
      }
      async function confirmDeleteSkill() {
        if (deleteBusy || !pendingDeleteSkill) return
        var target = pendingDeleteSkill
        setDeleteBusy(true); setDeleteErr(''); setNotice(null)
        try {
          var res = await fetch(API + '/skill/delete', {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: target.name }),
          })
          var j = await readJson(res)
          setSnap(j)
          setPendingDeleteSkill(null)
          setPendingSkill('')
          setDraft(function (prev) {
            if (!prev) return prev
            return Object.assign({}, prev, { skills: prev.skills.filter(function (n) { return n !== target.name }) })
          })
          setNotice({ kind: 'ok', text: tx('deleteSkillDone', target.name) })
        } catch (e) {
          setDeleteErr(String((e && e.message) || e))
        } finally {
          setDeleteBusy(false)
        }
      }

      function startNewMode() {
        setNotice(null); setPendingDelete(null)
        setModeNameErr(''); setModeSkillsErr('')
        setDraft({ id: null, name: '', description: '', skills: [] })
      }
      function startEditMode(mode) {
        setNotice(null); setPendingDelete(null)
        setModeNameErr(''); setModeSkillsErr('')
        setDraft({ id: mode.id, name: mode.name, description: mode.description || '', skills: mode.skills.slice() })
      }
      async function saveMode() {
        if (lock || !draft) return
        var name = String(draft.name || '').trim()
        var bad = false
        if (!name) { setModeNameErr(tx('needName')); bad = true } else setModeNameErr('')
        if (!draft.skills.length) { setModeSkillsErr(tx('needSkill')); bad = true } else setModeSkillsErr('')
        if (bad) { setNotice(null); return }
        var j = await post('/modes/save', { id: draft.id || undefined, name: name, description: draft.description || '', skills: draft.skills })
        if (j) { setDraft(null); setNotice({ kind: 'ok', text: tx('savedMode', (j.mode && j.mode.name) || name) }) }
      }
      async function confirmDelete() {
        if (lock || !pendingDelete) return
        var j = await post('/modes/delete', { id: pendingDelete.id })
        if (j) { setPendingDelete(null); if (draft && draft.id === pendingDelete.id) setDraft(null); setNotice({ kind: 'ok', text: tx('delDone') }) }
      }
      async function doInstall() {
        if (lock) return
        var v = url.trim()
        if (!v) { setUrlErr(tx('needUrl')); return }
        setUrlErr(''); setInstalling('url'); setNotice(null)
        try {
          var res = await fetch(API + '/install', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: v }) })
          var j = await readJson(res)
          setSnap(j); setUrl('')
          setNotice({ kind: 'ok', text: tx('installedOk', (j.installed || []).map(function (x) { return x.name })) })
        } catch (e) { setNotice({ kind: 'err', text: tx('actionFail') + String((e && e.message) || e) }) }
        finally { setInstalling('') }
      }
      async function doImport() {
        if (lock) return
        var v = localPath.trim()
        if (!v) { setPathErr(tx('needPath')); return }
        setPathErr(''); setInstalling('local'); setNotice(null)
        try {
          var res = await fetch(API + '/import', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: v }) })
          var j = await readJson(res)
          setSnap(j); setLocalPath('')
          setNotice({ kind: 'ok', text: tx('installedOk', (j.installed || []).map(function (x) { return x.name })) })
        } catch (e) { setNotice({ kind: 'err', text: tx('actionFail') + String((e && e.message) || e) }) }
        finally { setInstalling('') }
      }

      function jumpTo(id) {
        try {
          var el = document.getElementById(id)
          if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        } catch (_e) { /* 滚动失败不影响功能 */ }
      }
      function quickNewMode() {
        startNewMode()
        setTimeout(function () { jumpTo('dsh-skill-panel-modes') }, 30)
      }

      var children = []

      // 头部
      children.push(h('div', { style: styles.head, key: 'head' },
        h('div', { style: styles.h1 }, tx('title')),
        version ? h('span', { style: styles.badge }, 'dsh-skill-panel v' + version) : null,
        h('div', { style: { marginLeft: 'auto' } }, h(Button, { disabled: lock || refreshing, onClick: function () { if (!refreshing) load(true) } }, refreshing ? tx('refreshing') : tx('refresh'))),
      ))
      children.push(h('p', { style: styles.sub, key: 'sub' }, tx('subtitle')))
      // 三个入口放在首屏：已安装列表很长时，模式和安装也不必先滚过 20 多行才能看见。
      children.push(h('div', { key: 'quick', style: styles.quickBar, role: 'navigation', 'aria-label': LANG === 'zh' ? '快捷入口' : 'Quick links' },
        h(Button, { small: true, onClick: function () { jumpTo('dsh-skill-panel-skills') } }, tx('jumpSkills') + ' ' + allSkills.length),
        h(Button, { small: true, onClick: quickNewMode }, '＋ ' + tx('newMode')),
        h(Button, { small: true, action: 'jump-install', onClick: function () { setNotice(null); jumpTo('dsh-skill-panel-install') } }, '＋ ' + tx('jumpInstall')),
      ))
      if (notice) {
        // 页面很长（20+ 个 skill），保存/安装按钮往往在屏幕底部；提示条做成 sticky，滚到哪儿都看得见。
        children.push(h('div', { key: 'notice', role: notice.kind === 'err' ? 'alert' : 'status', style: Object.assign({}, styles.noticeBox, { position: 'sticky', top: 0, zIndex: 6, boxShadow: '0 4px 14px rgba(0,0,0,.14)', color: notice.kind === 'err' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-success-primary)', borderColor: notice.kind === 'err' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l1)' }) }, notice.text))
      }

      // 0) 右上角状态显示开关
      children.push(h('section', { key: 'header-status', style: Object.assign({}, styles.card, { gap: '8px', padding: '12px 16px' }), 'aria-label': tx('headerStatusTitle') },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: 1 } },
            h('div', { style: { fontSize: '13px', fontWeight: 600 } }, tx('headerStatusTitle')),
            h('div', { style: styles.hint }, tx('headerStatusHint')),
          ),
          h(ToggleSwitch, {
            checked: showHeaderStatus, disabled: lock,
            label: tx('headerStatusTitle') + (showHeaderStatus ? (LANG === 'zh' ? ' — 已开启' : ' — on') : (LANG === 'zh' ? ' — 已关闭' : ' — off')),
            onChange: toggleHeaderStatus,
          }),
        ),
      ))

      // 1) 已安装 skill
      children.push(h('section', { id: 'dsh-skill-panel-skills', style: styles.card, key: 'skills', 'aria-label': tx('skillsTitle') },
        h('div', { style: styles.cardTitle },
          h('span', null, tx('skillsTitle')),
          h('span', { style: styles.cardCount }, tx('enabledOf', enabledCount, allSkills.length) + (residentCount ? tx('residentCount', residentCount) : '')),
        ),
        h('p', { style: styles.hint }, tx('skillsHint')),
        allSkills.length === 0 ? null : h('input', {
          type: 'search', value: query, placeholder: tx('searchPh'), 'aria-label': tx('searchLabel'), spellCheck: false, autoComplete: 'off',
          onChange: function (e) { setQuery(e.target.value) }, style: styles.searchInput,
        }),
        allSkills.length === 0 ? h('div', { style: styles.hint }, tx('emptySkills')) : (visibleSkills.length === 0 ? h('div', { style: styles.hint }, tx('searchNone')) : h('div', { role: 'list' }, visibleSkills.map(function (s, idx) {
          var isOn = !!s.enabled
          var isResident = !!s.resident
          var isPending = pendingSkill === s.name
          return h('div', { key: s.name, role: 'listitem', style: Object.assign({}, styles.skillRow, idx === 0 ? styles.skillRowFirst : null, isOn ? null : { opacity: 0.68 }), 'data-skill': s.name },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
                h('code', { style: styles.skillName }, s.name),
                h('span', { style: Object.assign({}, styles.tag, !isOn ? styles.tagOff : null) }, isOn ? tx('on') : tx('off')),
                isResident ? h('span', { style: Object.assign({}, styles.tag, styles.tagBrand) }, tx('residentTag')) : null,
                h('span', { style: styles.tag }, sourceLabel(s.source)),
                s.modelInvocable ? null : h('span', { style: Object.assign({}, styles.tag, styles.tagWarn) }, tx('onlyManual')),
                isPending ? h('span', { style: Object.assign({}, styles.tag, styles.tagBrand) }, tx('pendingTag')) : null,
              ),
              h('div', { style: styles.skillDesc, title: s.description || '' }, s.description || ''),
            ),
            h('div', { style: styles.rowActions },
              h(Button, {
                small: true, action: 'toggle-resident', pressed: isResident, disabled: lock || !!pendingSkill,
                title: isResident ? tx('residentUnsetTitle', s.name) : tx('residentSetTitle', s.name),
                ariaLabel: (isResident ? tx('residentUnsetTitle', s.name) : tx('residentSetTitle', s.name)),
                style: isResident ? { borderColor: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)', fontWeight: 600 } : null,
                onClick: function () { toggleResident(s) },
              }, '📌 ' + tx('residentBtn')),
              h(ToggleSwitch, {
                checked: isOn, disabled: lock || !!pendingSkill || isResident,
                label: isResident ? s.name + ' — ' + tx('residentLockedOn') : (s.name + (isOn ? ' — ' + tx('on') : ' — ' + tx('off'))),
                onChange: function () { toggleSkill(s) },
              }),
              h(Button, {
                small: true, variant: 'danger', action: 'delete-skill', disabled: lock || !s.deletable || isResident || !!pendingSkill,
                title: isResident ? tx('residentNoDelete') : (s.deletable ? (tx('del') + ' ' + s.name) : tx('builtinNoDelete')),
                ariaLabel: isResident ? (tx('residentNoDelete') + '：' + s.name) : (s.deletable ? (tx('del') + ' ' + s.name) : (tx('builtinNoDelete') + '：' + s.name)),
                onClick: function () { askDeleteSkill(s) },
              }, tx('del')),
            ),
          )
        }))),
      ))

      // 2) 模式
      var modeKids = [
        h('div', { style: styles.cardTitle, key: 'mt' },
          h('span', null, tx('modesTitle')),
          h('span', { style: styles.cardCount }, String(modes.length)),
          h('div', { style: { marginLeft: 'auto' } }, h(Button, { small: true, disabled: lock, onClick: startNewMode }, tx('newMode'))),
        ),
        h('p', { style: styles.hint, key: 'mh' }, tx('modesHint')),
      ]
      if (modes.length === 0) modeKids.push(h('div', { style: styles.hint, key: 'mn' }, tx('noModes')))
      for (var mi = 0; mi < modes.length; mi++) {
        (function (mode) {
          var deleting = pendingDelete && pendingDelete.id === mode.id
          var chips = mode.skills.length ? mode.skills.map(function (n) {
            var s = skillByName[n]
            var cls = !s ? Object.assign({}, styles.chip, styles.chipMissing) : (!s.enabled ? Object.assign({}, styles.chip, styles.chipOff) : styles.chip)
            return h('span', { key: n, style: cls, title: s ? (s.description || '') : tx('tagMissing') }, n)
          }) : [h('span', { key: '__empty', style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, '—')]
          modeKids.push(h('div', { key: mode.id, style: styles.modeRow, 'data-mode': mode.id },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h('span', { style: { fontSize: '13px', fontWeight: 600 } }, mode.name),
              mode.description ? h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' } }, mode.description) : null,
              h('div', { style: { marginLeft: 'auto', display: 'flex', gap: '6px', flexWrap: 'wrap' } },
                h(Button, { small: true, disabled: lock, onClick: function () { startEditMode(mode) } }, tx('edit')),
                deleting ? null : h(Button, { small: true, variant: 'danger', disabled: lock, onClick: function () { setPendingDelete(mode); setNotice(null) } }, tx('del')),
              ),
            ),
            h('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap' } }, chips),
            deleting ? h('div', { style: Object.assign({}, styles.row, { marginTop: '2px' }) },
              h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-state-error-primary)', flex: '1 1 220px' } }, tx('delWarn', mode.name)),
              h(Button, { small: true, variant: 'danger', disabled: lock, onClick: confirmDelete }, tx('confirmDel')),
              h(Button, { small: true, disabled: lock, onClick: function () { setPendingDelete(null) } }, tx('cancel')),
            ) : null,
          ))
        })(modes[mi])
      }
      if (draft) {
        modeKids.push(h(ModeEditor, {
          key: 'editor', draft: draft, setDraft: setDraft, skills: allSkills, busy: lock,
          errName: modeNameErr, errSkills: modeSkillsErr,
          onSave: saveMode, onCancel: function () { setDraft(null); setModeNameErr(''); setModeSkillsErr('') },
        }))
      }
      children.push(h('section', { id: 'dsh-skill-panel-modes', style: styles.card, key: 'modes', 'aria-label': tx('modesTitle') }, modeKids))

      // 3) 安装
      children.push(h('section', { id: 'dsh-skill-panel-install', style: styles.card, key: 'install', 'aria-label': tx('installTitle') },
        h('div', { style: styles.cardTitle }, h('span', null, tx('installTitle'))),
        h('p', { style: styles.hint }, tx('installHint')),
        h('div', { style: styles.field },
          h('label', { style: styles.label, htmlFor: 'dsh-skill-panel-url' }, tx('urlLabel')),
          h('div', { style: styles.row },
            h('input', {
              id: 'dsh-skill-panel-url', type: 'url', value: url, placeholder: tx('urlPh'), disabled: lock, spellCheck: false, autoComplete: 'off',
              'aria-invalid': urlErr ? 'true' : undefined, 'aria-describedby': urlErr ? 'dsh-skill-panel-url-err' : undefined,
              onChange: function (e) { setUrl(e.target.value); if (urlErr) setUrlErr('') },
              style: Object.assign({}, styles.input, styles.grow, urlErr ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : null),
            }),
            h(Button, { variant: 'primary', action: 'install-url', disabled: lock, onClick: doInstall }, installing === 'url' ? tx('installing') : tx('installBtn')),
          ),
          urlErr ? h('div', { id: 'dsh-skill-panel-url-err', role: 'alert', style: styles.errText }, urlErr) : null,
        ),
        h('div', { style: Object.assign({}, styles.field, { borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: '10px' }) },
          h('label', { style: styles.label, htmlFor: 'dsh-skill-panel-path' }, tx('importLabel')),
          h('div', { style: styles.row },
            h('input', {
              id: 'dsh-skill-panel-path', type: 'text', value: localPath, placeholder: tx('importPh'), disabled: lock, spellCheck: false, autoComplete: 'off',
              'aria-invalid': pathErr ? 'true' : undefined, 'aria-describedby': pathErr ? 'dsh-skill-panel-path-err' : undefined,
              onChange: function (e) { setLocalPath(e.target.value); if (pathErr) setPathErr('') },
              style: Object.assign({}, styles.input, styles.grow, pathErr ? { borderColor: 'var(--dsw-alias-state-error-primary)' } : null),
            }),
            h(Button, { action: 'import-local', disabled: lock, onClick: doImport }, installing === 'local' ? tx('importing') : tx('importBtn')),
          ),
          pathErr ? h('div', { id: 'dsh-skill-panel-path-err', role: 'alert', style: styles.errText }, pathErr) : null,
          h('p', { style: styles.hint }, tx('importHint')),
        ),
      ))

      children.push(h('div', { key: 'footer', style: styles.footer },
        tx('footer') + (snap.dataDir || '') + ' · ' + tx('skillsDir') + (snap.skillsDir || ''),
      ))

      // 删除 skill 的确认弹窗（不直接删；点「确认删除」才调后端）
      if (pendingDeleteSkill) {
        children.push(h('div', {
          key: 'delete-skill-backdrop', style: styles.modalBackdrop, 'data-dsh-skill-panel': 'delete-backdrop',
          onClick: function (e) { if (e.target === e.currentTarget) closeDeleteDialog() },
        },
          h('div', {
            ref: deleteDialogRef, role: 'dialog', 'aria-modal': 'true', tabIndex: -1,
            'aria-labelledby': 'dsh-skill-panel-delete-skill-title', 'aria-describedby': 'dsh-skill-panel-delete-skill-desc dsh-skill-panel-delete-skill-trash',
            style: styles.modalCard, 'data-dsh-skill-panel': 'delete-dialog',
          },
            h('div', { id: 'dsh-skill-panel-delete-skill-title', style: styles.modalTitle }, tx('deleteSkillTitle', pendingDeleteSkill.name)),
            pendingDeleteSkill.description ? h('div', { style: Object.assign({}, styles.hint, { margin: 0 }) }, pendingDeleteSkill.description) : null,
            h('p', { id: 'dsh-skill-panel-delete-skill-desc', style: Object.assign({}, styles.modalText, { margin: 0 }) }, tx('deleteSkillDesc')),
            h('p', { id: 'dsh-skill-panel-delete-skill-trash', style: Object.assign({}, styles.modalText, { margin: 0, fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }) }, tx('deleteSkillTrash', snap.trashDir || '~/.dsh/skill-panel/trash')),
            deleteErr ? h('div', { role: 'alert', style: styles.errText }, deleteErr) : null,
            h('div', { style: Object.assign({}, styles.row, { justifyContent: 'flex-end', marginTop: '4px' }) },
              h(Button, { buttonRef: cancelDeleteRef, disabled: deleteBusy, onClick: closeDeleteDialog }, tx('cancel')),
              h(Button, { buttonRef: confirmDeleteRef, variant: 'danger', action: 'confirm-delete-skill', disabled: deleteBusy, onClick: confirmDeleteSkill }, deleteBusy ? tx('deleteSkillBusy') : tx('deleteSkillConfirm')),
            ),
          ),
        ))
      }

      return h('div', { style: styles.page, 'data-dsh-skill-panel': 'page' }, children)
    }

    /* ─────────────────────────── 注册 ─────────────────────────── */
    var inject = ['slots']

    function apply(ctx) {
      try {
        if (!ctx || !ctx.slots || typeof ctx.slots.inject !== 'function') return
        ctx.slots.inject('settings.section', function () {
          try {
            return ctx.slots.register({ name: 'settings.section', id: 'skill-panel', order: 37, label: function () { return LANG === 'zh' ? 'Skill 管理' : 'Skill manager' } }, SkillPanelPage)
          } catch (_e) { return undefined }
        })
      } catch (_e) { /* 没有设置槽位就安静跳过 */ }
      try {
        ctx.slots.inject('conversation.session.header.utilities', function () {
          try {
            return ctx.slots.register({ name: 'conversation.session.header.utilities', id: 'skill-panel-status', order: 20, label: function () { return LANG === 'zh' ? 'Skill 使用状态' : 'Skill status' } }, SkillStatusPill)
          } catch (_e) { return undefined }
        })
      } catch (_e) { /* 没有会话头部槽位就安静跳过 */ }
      try {
        // 右上角指示器点击后的快捷控制面板：注册在浮层槽位里，不受会话头部 overflow 裁切。
        ctx.slots.inject('shell.overlay', function () {
          try {
            return ctx.slots.register({ name: 'shell.overlay', id: 'skill-panel-quick', order: 950 }, SkillQuickPanel)
          } catch (_e) { return undefined }
        })
      } catch (_e) { /* 没有浮层槽位就退化成只有指示器 */ }
    }

    exports.name = 'dsh-skill-panel-client'
    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
})
