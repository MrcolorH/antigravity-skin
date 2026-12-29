import { percent, rate, count, elapsed, countdown, resetDate } from './format.mjs';
import { createI18n } from './i18n.js';
import { createTheme } from './theme.js';

const $ = id => (typeof document !== 'undefined' ? document.getElementById?.(id) : null);
const host = typeof window !== 'undefined' ? (window.antigravity || window.sidecar) : null;
const inFrame = typeof window !== 'undefined' && window.parent && window.parent !== window;
const standalone = !host && !inFrame;
if (standalone && typeof document !== 'undefined' && document.body?.classList) {
  document.body.classList.add('standalone');
}

const TEXTS = {
  'zh-CN': {
    repairTitle: '插件通道状态',
    versionLabel: '当前版本',
    checkUpdate: '检查更新',
    checkingUpdate: '检查中…',
    applyUpdate: '立即更新',
    applyingUpdate: '更新中…',
    upToDate: '已是最新版本',
    updateFound: '发现新版本',
    updateSuccess: '已更新至 v{v}，正在重启引擎…',
    updateFail: '更新失败：',
    checkFail: '检查失败：',
    forceRepair: '重新修复',
    repairShortcutsShort: '修复快捷方式',
    kernelInjectionTitle: '内核级前置注入 (可选高级模式)',
    kernelInjectionDesc: '默认使用 100% 零改包 / 零重签纯净启动；开启将修改官方 app.asar 以解锁开机首帧视频。',
    macSignWarning: '⚠️ macOS 注意：一旦开启内核级前置注入，将修改 app.asar 并执行 ad-hoc 重签名，破坏 Apple/Google 原厂数字签名，且不保证账号安全；仅还原 app.asar.bak 无法恢复原厂签名，唯有卸载并从官方重新下载安装 Antigravity.app 才能恢复。',
    clientSignatureLabel: '客户端签名',
    recheckSignature: '检测签名',
    checkingSignature: '检测中…',
    sigOfficialValid: '官方原厂签名',
    sigOfficialInvalid: '原厂签名受损',
    sigAdhocValid: '本地重签 (ad-hoc)',
    sigAdhocInvalid: '签名校验失效',
    sigNotFound: '未找到本体',
    sigUnknown: '待检测',
    macLauncherModeLabel: 'macOS 启动模式',
    macModeAgent: '无感守护原版入口 (推荐·单图标)',
    macModeKeep: '保留独立启动器 (Antigravity Skin)',
    pinDockLabel: '程序坞快捷入口',
    pinDockBtn: '一键固定到程序坞',
    pinningDock: '固定中…',
    pinDockDone: '已将 Antigravity 固定到程序坞 (Dock)！',
    pinDockFail: '固定失败：',
    macSeamlessDragTitle: '开屏 0 秒丝滑直拖 (辅助功能)',
    macSeamlessDragDesc: '默认零权限模式 (路线 A)；开启并授权一次辅助功能后支持 0 秒直拖并实时对齐主窗 (路线 B)',
    macAxLabel: '辅助功能权限',
    macAxAuthBtn: '授权辅助功能',
    macAxRecheckBtn: '刷新',
    macAxTrusted: '已授权 · 路线 B 生效',
    macAxUntrusted: '未授权 · 当前回退路线 A',
    macAxPrompted: '已打开系统辅助功能设置，勾选 AntigravitySkinAgent 后点击「刷新」；若列表中已勾选旧条目仍未生效，请先点底部「-」删除旧条目再重新授权。',
    macAxFail: '辅助功能检测失败：',
    cancelAction: '取消',
    confirmAction: '确认执行',
    confirmEnableKernel: '确认开启「内核级前置注入」吗？插件将备份官方 app.asar 并注入前置开屏与调试参数，随后自动重启 Antigravity 生效。',
    confirmEnableKernelMac: '确认在 macOS 开启「内核级前置注入」吗？开启将修改官方 app.asar 并执行 ad-hoc 重签名（破坏官方原版签名），随后重启生效。',
    confirmDisableKernel: '确认关闭内核注入并切回「100% 零改包纯净启动」吗？插件将从 app.asar.bak 恢复官方原版文件并配置无感启动，随后重启生效。',
    confirmMacModeAgent: '确认切换为「无感守护原版入口」吗？将保持官方 /Applications/Antigravity.app 原位完整（Dock 仅保留单图标），并通过轻量后台守护接管开机加载与调试参数。',
    confirmMacModeKeep: '确认切换为「独立启动器」吗？将停用后台守护，并生成独立入口 ~/Applications/Antigravity Skin.app。',
    generalTitle: '界面与交互',
    syncHint: '与「外观」菜单同步',
    chineseLoc: '插件与看板语言 (中文)',
    chineseLocDesc: '切换控制面板与内嵌看板显示语言',
    chatStyle: '对话气泡样式',
    chatBubble: '气泡卡片 (Bubble)',
    chatNative: '原生透底 (Native)',
    inlineDash: '对话栏内嵌看板',
    inlineDashDesc: '在输入框旁显示轻量指标条',
    wallpaperTitle: '动态壁纸',
    useWallpaperLib: '使用 Wallpaper 素材库',
    useWallpaperLibDesc: '零拷贝引用本地场景/视频/网页壁纸',
    selectVideo: '选择壁纸视频',
    uploadVideoTip: '支持 MP4 / WebM',
    uploadVideo: '载入新视频',
    currentWallpaper: '当前壁纸',
    browseLibrary: '浏览素材库',
    scenePropsTitle: '场景属性配置',
    resetAuthorDefault: '恢复默认',
    audioEnable: '背景音频',
    audioEnableDesc: '播放场景内嵌氛围音',
    fitMode: '画面适配',
    fitCover: '填充裁切 (Cover)',
    fitAuto: '按素材自动 (Auto)',
    fitBlur: '模糊铺满 (Blur)',
    fitContain: '完整适应 (Contain)',
    fitFill: '拉伸铺满 (Fill)',
    fitPosition: '对齐位置',
    posCenter: '居中 (Center)',
    posTop: '顶部 (Top)',
    posBottom: '底部 (Bottom)',
    posLeft: '左侧 (Left)',
    posRight: '右侧 (Right)',
    posTopLeft: '左上角',
    posTopRight: '右上角',
    posBottomLeft: '左下角',
    posBottomRight: '右下角',
    brightness: '亮度',
    contrast: '对比度',
    dwAdvancedTitle: '渲染性能与交互设置',
    fpsLimit: '渲染帧率 (FPS)',
    fpsUnlimited: '无限制 (0)',
    renderDpr: '渲染精度 (DPR)',
    scenePipeline: '场景渲染模式',
    pipelineDynamic: '实时动态 (WebGL2)',
    pipelineStatic: '静态海报 (省电)',
    interactionEnable: '按键穿透与视差交互',
    modifierKey: '触发修饰键',
    wheelEnable: '穿透时响应滚轮',
    hudEnable: '显示交互状态 HUD',
    resetDisplayDefault: '恢复默认设置',
    bootTitle: '开机动画',
    previewBoot: '预览',
    bootType: '动效类型',
    bootVideo: '短视频 (Video)',
    bootCode: '代码动效 (Script)',
    useBootLib: '使用 Wallpaper 素材库',
    useBootLibDesc: '从素材库选择视频类开屏',
    selectBootVideo: '启动视频',
    currentBoot: '当前开屏',
    selectBootScript: '动效脚本',
    uploadScriptTip: '支持 JS 动效脚本',
    uploadScript: '载入脚本',
    bootDelay: '自动进入延迟 (0s=纯手动)',
    bootAdvancedTitle: '开屏显示与渲染设置',
    bootBrightness: '开屏亮度',
    bootContrast: '开屏对比度',
    libraryTitle: '外部壁纸库',
    detectDir: '检测',
    pickDir: '选择目录',
    openBrowser: '浏览素材',
    filterAll: '全部',
    filterScene: '场景',
    filterVideo: '视频',
    filterWeb: '网页',
    ratingLabel: '分级:',
    ratingG: '所有人',
    ratingPG: '辅导级',
    ratingR18: '限制级',
    prevPage: '上一页',
    nextPage: '下一页',
    jumpGo: '跳转',
    pageInfo: (cur, total, count) => `共 ${count} 款 · ${cur}/${total}`,
    patchMissing: '检测到内核补丁在客户端更新后丢失（当前处于可选内核注入模式）',
    patchMissingSub: '点击下方按钮重新合入补丁并重启客户端即可恢复，也可在下方切换为零改包纯净启动。',
    cdpInactive: '检测到当前未使用纯净启动器 / 快捷方式启动（调试端口未激活）',
    cdpInactiveSub: '点击下方按钮可自动修复快捷方式/启动器参数，随后从桌面/启动台重新打开客户端即可生效。',
    repairBtn: '立即修复并重启',
    repairShortcutsBtn: '一键修复快捷方式 / 启动器',
    repairing: '正在执行并准备生效…',
    step1Short: '1. 检测',
    step2Short: '2. 修复',
    step3Short: '3. 生效',
    stepDetecting: '1/3 检测环境与入口…',
    stepFixingLauncher: '2/3 配置 / 编译启动器…',
    stepFixingPatch: '2/3 正在处理内核文件…',
    stepRelaunching: '3/3 正在重启客户端生效…',
    stepCompleted: '3/3 修复完成',
    stepFailed: '执行中断，请查看下方提示',
    repairDone: '指令已执行，请等待客户端重启生效',
    restoreDone: '已切换回零改包纯净启动，正在重启客户端…',
    shortcutsRepairDone: '快捷方式 / 启动器入口已修复并加上调试参数，下次通过快捷方式启动生效。',
    modeSwitchDone: 'macOS 启动器模式已切换！',
    repairFail: '操作失败：',
    stateOk: '已激活',
    stateZeroPatchOk: '零改包运行中',
    stateKernelOk: '内核注入运行中',
    stateCdpInactive: '调试端口未激活',
    stateMissing: '内核补丁丢失',
    stateNotInstalled: '未检测到安装',
    stateUnknown: '未知',
    ready: '配置已就绪',
    saved: '已保存并同步到窗口',
    saveError: '保存失败：',
    noDir: '未配置目录（点击右上角选择或检测）',
    defaultOption: '默认内置',
    notSelected: '尚未选择',
    uploading: '正在上传…',
    uploaded: '上传成功',
    deleted: '已删除',
    previewSent: '已发送预览指令到主窗口',
    libModalWall: '选择动态壁纸',
    libModalBoot: '选择开屏视频',
    libEmpty: '暂无匹配素材',
    libNoCover: '无封面',
    libInUse: '使用中',
    libSearchPlaceholder: '搜索标题 / ID…',
    libSummary: (n, s, v, w) => `已索引 ${n} 款 (场景 ${s} / 视频 ${v} / 网页 ${w})`,
    libNotScanned: '尚未扫描素材库'
  },
  en: {
    repairTitle: 'Plugin Channel',
    versionLabel: 'Version',
    checkUpdate: 'Check Updates',
    checkingUpdate: 'Checking…',
    applyUpdate: 'Update Now',
    applyingUpdate: 'Updating…',
    upToDate: 'Up to date',
    updateFound: 'Update available',
    updateSuccess: 'Updated to v{v}, restarting engine…',
    updateFail: 'Update failed: ',
    checkFail: 'Check failed: ',
    forceRepair: 'Re-patch',
    repairShortcutsShort: 'Repair Shortcuts',
    kernelInjectionTitle: 'Kernel Boot Injection (Optional)',
    kernelInjectionDesc: '100% Zero-Patch / Zero Re-signing launch by default; enabling modifies official app.asar for first-frame boot videos.',
    macSignWarning: '⚠️ macOS Notice: Enabling kernel injection modifies app.asar and performs ad-hoc re-signing, breaking the official Apple/Google signature with no guarantee of account safety. Restoring app.asar.bak alone cannot restore factory signing—you must uninstall and reinstall official Antigravity.app.',
    clientSignatureLabel: 'App Signature',
    recheckSignature: 'Verify',
    checkingSignature: 'Checking…',
    sigOfficialValid: 'Official Signed',
    sigOfficialInvalid: 'Signature Tampered',
    sigAdhocValid: 'Ad-hoc Signed',
    sigAdhocInvalid: 'Signature Invalid',
    sigNotFound: 'App Not Found',
    sigUnknown: 'Unknown',
    macLauncherModeLabel: 'macOS Launch Mode',
    macModeAgent: 'Seamless Native Guardian (Single Dock Icon)',
    macModeKeep: 'Separate Launcher (Antigravity Skin)',
    pinDockLabel: 'Dock Shortcut',
    pinDockBtn: 'Pin to Dock',
    pinningDock: 'Pinning…',
    pinDockDone: 'Antigravity pinned to Dock!',
    pinDockFail: 'Pin failed: ',
    macSeamlessDragTitle: '0s Native Splash Drag (Accessibility)',
    macSeamlessDragDesc: 'Zero-permission Route A by default; enable & grant Accessibility once for instant 0s direct drag (Route B).',
    macAxLabel: 'Accessibility',
    macAxAuthBtn: 'Grant Access',
    macAxRecheckBtn: 'Refresh',
    macAxTrusted: 'Granted · Route B Active',
    macAxUntrusted: 'Not Granted · Using Route A',
    macAxPrompted: 'Opened System Settings > Accessibility. Enable AntigravitySkinAgent and click Refresh; if a stale checked entry does not take effect, remove it with "-" first and re-grant.',
    macAxFail: 'Accessibility check failed: ',
    cancelAction: 'Cancel',
    confirmAction: 'Confirm',
    confirmEnableKernel: 'Enable Kernel Boot Injection? Official app.asar will be backed up and patched, then Antigravity will restart.',
    confirmEnableKernelMac: 'Enable Kernel Boot Injection on macOS? Official app.asar will be modified and ad-hoc re-signed (breaking official signature), then Antigravity will restart.',
    confirmDisableKernel: 'Disable Kernel Injection and return to 100% Zero-Patch mode? Official app.asar.bak will be restored and shortcuts repaired before restart.',
    confirmMacModeAgent: 'Switch to Native Guardian mode? Keeps /Applications/Antigravity.app official and in-place (single Dock icon) with a lightweight LaunchAgent for boot splash & CDP.',
    confirmMacModeKeep: 'Switch to Separate Launcher mode? Unloads background LaunchAgent and creates ~/Applications/Antigravity Skin.app instead.',
    generalTitle: 'UI & Interaction',
    syncHint: 'Synced with Appearance',
    chineseLoc: 'Plugin & Dashboard Language (ZH)',
    chineseLocDesc: 'Switch control panel & inline dashboard language',
    chatStyle: 'Chat Bubble Style',
    chatBubble: 'Bubble',
    chatNative: 'Native Transparent',
    inlineDash: 'Inline Status Bar',
    inlineDashDesc: 'Show compact metrics beside composer',
    wallpaperTitle: 'Dynamic Wallpaper',
    useWallpaperLib: 'Use Wallpaper Library',
    useWallpaperLibDesc: 'Zero-copy local scene/video/web wallpapers',
    selectVideo: 'Wallpaper Video',
    uploadVideoTip: 'Supports MP4 / WebM',
    uploadVideo: 'Load Video',
    currentWallpaper: 'Current Wallpaper',
    browseLibrary: 'Browse Library',
    scenePropsTitle: 'Scene Properties',
    resetAuthorDefault: 'Reset Defaults',
    audioEnable: 'Background Audio',
    audioEnableDesc: 'Play embedded scene ambient audio',
    fitMode: 'Fit Mode',
    fitCover: 'Cover',
    fitAuto: 'Auto',
    fitBlur: 'Blur Fill',
    fitContain: 'Contain',
    fitFill: 'Fill',
    fitPosition: 'Position',
    posCenter: 'Center',
    posTop: 'Top',
    posBottom: 'Bottom',
    posLeft: 'Left',
    posRight: 'Right',
    posTopLeft: 'Top Left',
    posTopRight: 'Top Right',
    posBottomLeft: 'Bottom Left',
    posBottomRight: 'Bottom Right',
    brightness: 'Brightness',
    contrast: 'Contrast',
    dwAdvancedTitle: 'Performance & Interaction',
    fpsLimit: 'FPS Limit',
    fpsUnlimited: 'Unlimited (0)',
    renderDpr: 'Render Scale (DPR)',
    scenePipeline: 'Scene Pipeline',
    pipelineDynamic: 'Dynamic (WebGL2)',
    pipelineStatic: 'Static Poster',
    interactionEnable: 'Parallax & Key Interaction',
    modifierKey: 'Modifier Key',
    wheelEnable: 'Mouse Wheel on Hold',
    hudEnable: 'Show Interaction HUD',
    resetDisplayDefault: 'Reset Defaults',
    bootTitle: 'Boot Animation',
    previewBoot: 'Preview',
    bootType: 'Animation Type',
    bootVideo: 'Video',
    bootCode: 'Code Script',
    useBootLib: 'Use Wallpaper Library',
    useBootLibDesc: 'Pick a video from Wallpaper Library',
    selectBootVideo: 'Boot Video',
    currentBoot: 'Current Boot',
    selectBootScript: 'Boot Script',
    uploadScriptTip: 'Supports JS scripts',
    uploadScript: 'Load Script',
    bootDelay: 'Auto-enter Delay (0s=Manual)',
    bootAdvancedTitle: 'Boot Display & Rendering',
    bootBrightness: 'Boot Brightness',
    bootContrast: 'Boot Contrast',
    libraryTitle: 'External Wallpaper Library',
    detectDir: 'Detect',
    pickDir: 'Choose Folder',
    openBrowser: 'Browse',
    filterAll: 'All',
    filterScene: 'Scene',
    filterVideo: 'Video',
    filterWeb: 'Web',
    ratingLabel: 'Rating:',
    ratingG: 'Everyone',
    ratingPG: 'PG',
    ratingR18: 'Mature',
    prevPage: 'Prev',
    nextPage: 'Next',
    jumpGo: 'Go',
    pageInfo: (cur, total, count) => `${count} items · ${cur}/${total}`,
    patchMissing: 'Kernel boot patch missing after client update',
    patchMissingSub: 'Click below to re-patch and restart, or switch back to Zero-Patch mode below.',
    cdpInactive: 'CDP debugging port is inactive (direct launch or shortcut args reset)',
    cdpInactiveSub: 'Click below to repair shortcuts/launcher arguments automatically, then relaunch from your shortcut.',
    repairBtn: 'Repair & Restart',
    repairShortcutsBtn: 'Repair Shortcuts / Launcher',
    repairing: 'Working…',
    step1Short: '1. Check',
    step2Short: '2. Repair',
    step3Short: '3. Apply',
    stepDetecting: '1/3 Checking environment…',
    stepFixingLauncher: '2/3 Configuring / building launcher…',
    stepFixingPatch: '2/3 Processing kernel files…',
    stepRelaunching: '3/3 Restarting client…',
    stepCompleted: '3/3 Done',
    stepFailed: 'Interrupted, see message below',
    repairDone: 'Action triggered, waiting for restart…',
    restoreDone: 'Restored official package & switched to Zero-Patch mode, restarting…',
    shortcutsRepairDone: 'Shortcuts / launcher arguments repaired.',
    modeSwitchDone: 'macOS launcher mode updated!',
    repairFail: 'Failed: ',
    stateOk: 'Active',
    stateZeroPatchOk: 'Zero-Patch Active',
    stateKernelOk: 'Kernel Patch Active',
    stateCdpInactive: 'CDP Inactive',
    stateMissing: 'Patch Missing',
    stateNotInstalled: 'Not Installed',
    stateUnknown: 'Unknown',
    ready: 'Ready',
    saved: 'Saved & synced',
    saveError: 'Save failed: ',
    noDir: 'No folder configured',
    defaultOption: 'Default',
    notSelected: 'Not selected',
    uploading: 'Uploading…',
    uploaded: 'Uploaded',
    deleted: 'Deleted',
    previewSent: 'Boot preview triggered',
    libModalWall: 'Select Dynamic Wallpaper',
    libModalBoot: 'Select Boot Video',
    libEmpty: 'No matching items',
    libNoCover: 'No Preview',
    libInUse: 'In Use',
    libSearchPlaceholder: 'Search title / ID…',
    libSummary: (n, s, v, w) => `${n} items (${s} scene / ${v} video / ${w} web)`,
    libNotScanned: 'Not scanned yet'
  }
};

let lang = 'zh-CN';
let config = {};
let hasLoadedConfig = false;
let assets = { wallpapers: [], bootVideos: [], bootScripts: [], libraryItems: [] };
let saveTimer = null;
let lastLocalSaveAt = 0;
let lastStateSig = '';
let latestUpdateInfo = null;
let latestPatchStatus = null;
let pendingModeConfirm = null;

// Scene Inspector state
let scenePropsState = { dir: '', wpId: '', meta: null };
let propSaveTimer = null;

// Library Browser state
let libModalState = {
  open: false,
  target: 'wallpaper', // 'wallpaper' | 'boot'
  typeFilter: 'all',
  ratings: new Set(['everyone', 'questionable']),
  query: '',
  page: 1,
  pageSize: 12,
  totalPages: 1,
  candidates: []
};

const t = key => (TEXTS[lang] || TEXTS['zh-CN'])[key] || key;

const transport = (path, init) => {
  if (typeof window !== 'undefined' && window.antigravity?.fetch) return window.antigravity.fetch(path, init);
  return fetch(path, init);
};

async function apiJson(path, method = 'GET', body) {
  const init = { method };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await transport(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function setNote(msg) {
  const el = $('status-note');
  if (el) el.textContent = msg;
}

function platformName(p) {
  if (p === 'darwin') return 'macOS';
  if (p === 'win32') return 'Windows';
  if (p === 'linux') return 'Linux';
  return p || '—';
}

function localize() {
  if (typeof document === 'undefined') return;
  for (const el of document.querySelectorAll('[data-t]')) {
    el.textContent = t(el.dataset.t);
  }
  const search = $('lib-search-input');
  if (search) search.placeholder = t('libSearchPlaceholder');
  if (latestPatchStatus) {
    renderPatchStatus(latestPatchStatus);
  } else {
    const repairText = $('patch-repair-text');
    const repairSub = $('patch-repair-sub');
    const repairBtn = $('patch-repair-btn');
    if (repairText) repairText.textContent = t('patchMissing');
    if (repairSub) repairSub.textContent = t('patchMissingSub');
    if (repairBtn && !repairBtn.disabled) repairBtn.textContent = t('repairBtn');
  }
}

function fillSelect(selectEl, items, currentVal, getVal, getLabel, includeDefault = true) {
  if (!selectEl) return;
  const list = Array.isArray(items) ? items : [];
  selectEl.innerHTML = '';
  if (includeDefault) {
    const def = document.createElement('option');
    def.value = '';
    def.textContent = t('defaultOption');
    selectEl.appendChild(def);
  }
  for (const item of list) {
    const val = getVal(item);
    if (!val) continue;
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = getLabel(item) || val;
    selectEl.appendChild(opt);
  }
  if (currentVal && !Array.from(selectEl.options).some(o => o.value === currentVal)) {
    const extra = document.createElement('option');
    extra.value = currentVal;
    extra.textContent = currentVal.split(/[/\\]/).pop() || currentVal;
    selectEl.appendChild(extra);
  }
  selectEl.value = currentVal || '';
}

function renderPatchStatus(patch, pluginVersion) {
  if (patch) latestPatchStatus = patch;
  const info = patch || latestPatchStatus || {};
  const state = info?.state || 'unknown';
  const kernelOn = typeof info?.kernelInjection === 'boolean' ? info.kernelInjection : (config?.features?.kernelInjection === true);
  const macMode = info?.macLauncherMode === 'keep_original' || config?.features?.macLauncherMode === 'keep_original' ? 'keep_original' : 'agent';
  const platform = info?.platform;

  const pill = $('patch-state-pill');
  const banner = $('patch-repair-banner');
  const repairText = $('patch-repair-text');
  const repairSub = $('patch-repair-sub');
  const repairBtn = $('patch-repair-btn');
  const forceBtn = $('force-repair-btn');
  const badge = $('platform-badge');
  if (badge && platform) badge.textContent = platformName(platform);
  const verPill = $('plugin-version-pill');
  if (verPill && pluginVersion) verPill.textContent = `v${pluginVersion}`;

  if (pill) {
    const isOk = state === 'ok';
    const isWarn = state === 'patch_missing' || state === 'cdp_inactive';
    pill.className = 'status-pill ' + (isOk ? 'ok' : isWarn ? 'warn' : '');
    if (isOk) {
      pill.textContent = kernelOn ? t('stateKernelOk') : t('stateZeroPatchOk');
    } else if (state === 'cdp_inactive') {
      pill.textContent = t('stateCdpInactive');
    } else if (state === 'patch_missing') {
      pill.textContent = t('stateMissing');
    } else if (state === 'not_installed') {
      pill.textContent = t('stateNotInstalled');
    } else {
      pill.textContent = t('stateUnknown');
    }
  }

  if (banner) {
    if (state === 'ok') {
      banner.hidden = true;
    } else if (state === 'cdp_inactive') {
      banner.hidden = false;
      banner.dataset.action = 'shortcuts';
      if (repairText) repairText.textContent = t('cdpInactive');
      if (repairSub) repairSub.textContent = t('cdpInactiveSub');
      if (repairBtn && !repairBtn.disabled) repairBtn.textContent = t('repairShortcutsBtn');
    } else if (state === 'patch_missing') {
      banner.hidden = false;
      banner.dataset.action = 'patch';
      if (repairText) repairText.textContent = t('patchMissing');
      if (repairSub) repairSub.textContent = t('patchMissingSub');
      if (repairBtn && !repairBtn.disabled) repairBtn.textContent = t('repairBtn');
    } else {
      banner.hidden = true;
    }
  }

  if (forceBtn && !forceBtn.disabled) {
    forceBtn.dataset.action = kernelOn ? 'patch' : 'shortcuts';
    forceBtn.textContent = kernelOn ? t('forceRepair') : t('repairShortcutsShort');
  }

  const macWarn = $('mac-sign-warning');
  if (macWarn && platform !== undefined) macWarn.hidden = platform !== 'darwin';

  const sigRow = $('mac-signature-row');
  const sigPill = $('mac-signature-pill');
  const sigDetail = $('mac-signature-detail');
  const sig = info?.clientSignature;
  const showSig = platform === 'darwin' && (!sig || sig.supported !== false);
  if (sigRow) sigRow.hidden = !showSig;
  if (sigDetail) sigDetail.hidden = !showSig;
  if (showSig && sigPill) {
    const sigStatus = sig?.status || 'unknown';
    const isEn = lang === 'en';
    const isSigOk = sigStatus === 'official_valid';
    const isSigWarn = sigStatus === 'official_invalid' || sigStatus === 'adhoc_valid' || sigStatus === 'adhoc_invalid' || sigStatus === 'unsigned';
    sigPill.className = 'status-pill ' + (isSigOk ? 'ok' : isSigWarn ? 'warn' : '');
    const pillTextMap = {
      official_valid: t('sigOfficialValid'),
      official_invalid: t('sigOfficialInvalid'),
      adhoc_valid: t('sigAdhocValid'),
      adhoc_invalid: t('sigAdhocInvalid'),
      not_found: t('sigNotFound'),
      unsigned: t('sigAdhocInvalid')
    };
    sigPill.textContent = pillTextMap[sigStatus] || t('sigUnknown');

    if (sigDetail) {
      let detail = '';
      if (sigStatus === 'official_valid') {
        const signerPart = sig?.signer || 'Google LLC';
        const teamPart = sig?.teamId ? ` (${sig.teamId})` : '';
        const notarizedPart = sig?.notarized ? (isEn ? ' · Notarized' : ' · 已公证') : '';
        detail = `${signerPart}${teamPart}${notarizedPart}${isEn ? ' · Verified' : ' · 校验通过'}`;
      } else if (sigStatus === 'adhoc_valid') {
        detail = isEn
          ? 'Non-official ad-hoc signature · Currently passes local verification'
          : '非官方原厂签名（ad-hoc 重签）· 当前本地校验通过';
      } else if (sigStatus === 'adhoc_invalid') {
        detail = isEn
          ? 'Ad-hoc signature seal invalid (app.asar modified); reinstall official app to restore factory signing'
          : '本地重签封签已失效（app.asar 与签名不一致），建议用官方包覆盖恢复原厂签名';
      } else if (sigStatus === 'official_invalid') {
        detail = isEn
          ? 'Official signature verification failed (bundle resources modified)'
          : '官方签名校验未通过（包内文件已被修改）';
      } else if (sigStatus === 'not_found') {
        detail = isEn ? 'Antigravity.app bundle not located' : '未定位到 Antigravity.app 本体';
      } else {
        detail = isEn ? 'Click Verify to inspect code signature' : '点击「检测签名」检查客户端数字签名状态';
      }
      if (sig?.launcherPath && sig?.launcherVerifyOk === false) {
        detail += isEn ? ' · Launcher signature invalid' : ' · 启动器签名异常';
      }
      sigDetail.textContent = detail;
      sigDetail.className = 'signature-detail-line' + (isSigOk ? ' ok' : isSigWarn ? ' warn' : '');
    }
  }

  const macRow = $('mac-launcher-mode-row');
  if (macRow && platform !== undefined) macRow.hidden = !(platform === 'darwin' && !kernelOn);

  const dragRow = $('mac-seamless-drag-row');
  if (dragRow && platform !== undefined) dragRow.hidden = !(platform === 'darwin' && !kernelOn);

  const axRow = $('mac-ax-row');
  const seamlessOn = config?.features?.macSplashSeamlessDrag === true;
  if (axRow && platform !== undefined) {
    axRow.hidden = !(platform === 'darwin' && !kernelOn && seamlessOn);
  }

  const dockRow = $('mac-dock-pin-row');
  if (dockRow && platform !== undefined) dockRow.hidden = !(platform === 'darwin' && !kernelOn);

  if (!pendingModeConfirm) {
    const kChk = $('cfg-kernelInjection');
    if (kChk) kChk.checked = kernelOn;
    const mSel = $('cfg-macLauncherMode');
    if (mSel) mSel.value = macMode;
  }
}

function rgbStrToHex(str) {
  if (typeof str !== 'string') return '#ffffff';
  if (str.startsWith('#') && (str.length === 7 || str.length === 4)) return str;
  const parts = str.trim().split(/[\s,]+/).map(Number);
  if (parts.length < 3 || parts.some(n => !Number.isFinite(n))) return '#ffffff';
  const scale = parts.slice(0, 3).some(n => n > 1) ? 1 : 255;
  const toHex = n => Math.max(0, Math.min(255, Math.round(n * scale))).toString(16).padStart(2, '0');
  return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`;
}

function hexToRgbStr(hex) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (![r, g, b].every(Number.isFinite)) return '1 1 1';
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

function scheduleSaveProperty(wpId, key, val) {
  if (!wpId) return;
  config.features = config.features || {};
  config.features.dynamicWallpaper = config.features.dynamicWallpaper || {};
  const dw = config.features.dynamicWallpaper;
  dw.wallpaperUserProperties = dw.wallpaperUserProperties || {};
  dw.wallpaperUserProperties[wpId] = dw.wallpaperUserProperties[wpId] || {};
  dw.wallpaperUserProperties[wpId][key] = val;
  lastLocalSaveAt = Date.now();
  clearTimeout(propSaveTimer);
  propSaveTimer = setTimeout(async () => {
    try {
      await apiJson('/api/skin-config', 'POST', config);
      setNote(t('saved'));
    } catch (err) {
      setNote(`${t('saveError')}${err.message}`);
    }
  }, 180);
}

function renderSceneInspector() {
  const section = $('scene-inspector-section');
  const listEl = $('scene-prop-list');
  const countEl = $('scene-prop-count');
  if (!section || !listEl) return;

  const dw = config?.features?.dynamicWallpaper || {};
  const isScene = dw.enabled === true && (dw.sourceType === 'scene' || (!dw.sourceType && dw.wallpaperDir));
  if (!isScene || !dw.wallpaperDir || !scenePropsState.meta || Object.keys(scenePropsState.meta).length === 0) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  const entries = Object.entries(scenePropsState.meta).sort((a, b) => (Number(a[1].order) || 0) - (Number(b[1].order) || 0));
  if (countEl) countEl.textContent = String(entries.length);

  const wpId = scenePropsState.wpId;
  const userProps = dw.wallpaperUserProperties?.[wpId] || {};
  listEl.innerHTML = '';

  for (const [key, meta] of entries) {
    const val = userProps[key] !== undefined ? userProps[key] : meta.value;
    const labelText = meta.text || key;

    if (meta.type === 'bool') {
      const row = document.createElement('label');
      row.className = 'toggle-row';
      const span = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = labelText;
      span.appendChild(strong);
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(val);
      input.addEventListener('change', () => scheduleSaveProperty(wpId, key, input.checked));
      row.append(span, input);
      listEl.appendChild(row);
    } else if (meta.type === 'slider') {
      const min = Number.isFinite(meta.min) ? meta.min : 0;
      const max = Number.isFinite(meta.max) ? meta.max : 100;
      const step = Number.isFinite(meta.step) ? meta.step : 1;
      const prec = Number.isFinite(meta.precision) ? meta.precision : (step < 1 ? 2 : 0);
      const curNum = Number.isFinite(Number(val)) ? Number(val) : min;

      const wrap = document.createElement('div');
      wrap.className = 'slider-row';
      const head = document.createElement('div');
      head.className = 'slider-head';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = labelText;
      const valStrong = document.createElement('strong');
      valStrong.textContent = curNum.toFixed(prec);
      head.append(nameSpan, valStrong);

      const range = document.createElement('input');
      range.type = 'range';
      range.min = String(min);
      range.max = String(max);
      range.step = String(step);
      range.value = String(curNum);
      range.addEventListener('input', () => {
        const nextVal = Number(range.value);
        valStrong.textContent = nextVal.toFixed(prec);
        scheduleSaveProperty(wpId, key, nextVal);
      });
      wrap.append(head, range);
      listEl.appendChild(wrap);
    } else if (meta.type === 'color') {
      const hex = rgbStrToHex(val);
      const row = document.createElement('div');
      row.className = 'inspector-color-row';
      const label = document.createElement('span');
      label.style.fontSize = '11px';
      label.textContent = labelText;
      const right = document.createElement('div');
      right.className = 'inspector-color-wrap';
      const hexSpan = document.createElement('span');
      hexSpan.className = 'inspector-color-hex';
      hexSpan.textContent = hex.toUpperCase();
      const input = document.createElement('input');
      input.type = 'color';
      input.className = 'inspector-color-input';
      input.value = hex;
      input.addEventListener('input', () => {
        hexSpan.textContent = input.value.toUpperCase();
        scheduleSaveProperty(wpId, key, hexToRgbStr(input.value));
      });
      right.append(hexSpan, input);
      row.append(label, right);
      listEl.appendChild(row);
    } else if (meta.type === 'combo') {
      const row = document.createElement('div');
      row.className = 'field-row';
      const label = document.createElement('label');
      label.textContent = labelText;
      const select = document.createElement('select');
      const opts = Array.isArray(meta.options) ? meta.options : [];
      for (const o of opts) {
        const opt = document.createElement('option');
        opt.value = o.value;
        opt.textContent = o.label || o.value;
        select.appendChild(opt);
      }
      select.value = String(val ?? '');
      select.addEventListener('change', () => scheduleSaveProperty(wpId, key, select.value));
      row.append(label, select);
      listEl.appendChild(row);
    } else if (meta.type === 'text') {
      const row = document.createElement('div');
      row.className = 'inspector-text-row';
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = 'text';
      input.value = String(val ?? '');
      input.addEventListener('input', () => scheduleSaveProperty(wpId, key, input.value));
      row.append(label, input);
      listEl.appendChild(row);
    }
  }
}

async function syncSceneInspector() {
  const dw = config?.features?.dynamicWallpaper || {};
  const isScene = dw.enabled === true && (dw.sourceType === 'scene' || (!dw.sourceType && dw.wallpaperDir));
  const dir = dw.wallpaperDir || '';
  if (!isScene || !dir) {
    scenePropsState = { dir: '', wpId: '', meta: null };
    renderSceneInspector();
    return;
  }
  const wpId = dw.wallpaperId || String(dir).split(/[/\\]/).filter(Boolean).pop() || '';
  if (scenePropsState.dir === dir && scenePropsState.meta) {
    renderSceneInspector();
    return;
  }
  try {
    const res = await apiJson(`/api/skin-lib-properties?folder=${encodeURIComponent(dir)}`);
    if (res?.ok && res.hasProperties && res.properties && Object.keys(res.properties).length > 0) {
      scenePropsState = { dir, wpId: res.id || wpId, meta: res.properties };
    } else {
      scenePropsState = { dir, wpId, meta: null };
    }
  } catch {
    scenePropsState = { dir, wpId, meta: null };
  }
  renderSceneInspector();
}

function renderLibrarySummary() {
  const sumEl = $('lib-summary-text');
  if (!sumEl) return;
  const items = Array.isArray(assets.libraryItems) ? assets.libraryItems : [];
  if (items.length === 0) {
    sumEl.textContent = t('libNotScanned');
    return;
  }
  let s = 0, v = 0, w = 0;
  for (const it of items) {
    if (it.type === 'scene') s++;
    else if (it.type === 'video') v++;
    else if (it.type === 'web') w++;
  }
  sumEl.textContent = t('libSummary')(items.length, s, v, w);
}

function formatDprOption(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return '1.0';
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

function parseFiniteNum(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function computeStateSig(cfg, patch, hostLang) {
  return JSON.stringify({ config: cfg, patch, lang: hostLang });
}

function joinAssetPath(dir, file) {
  if (!dir || !file) return '';
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${String(file).replace(/^[\\/]+/, '')}`;
}

function renderConfig() {
  const f = config.features || {};
  const dw = f.dynamicWallpaper || {};
  const wi = dw.wallpaperInteraction || {};
  const boot = f.bootAnimationConfig || {};
  const lib = f.externalWallpaperLibrary || {};
  const dash = f.dashboard || {};

  if ($('cfg-chineseLocalization')) $('cfg-chineseLocalization').checked = f.chineseLocalization !== false;
  if ($('cfg-macSplashSeamlessDrag')) $('cfg-macSplashSeamlessDrag').checked = f.macSplashSeamlessDrag === true;
  const axRowCfg = $('mac-ax-row');
  if (axRowCfg) {
    const isMacZeroPatch = latestPatchStatus?.platform === 'darwin' && latestPatchStatus?.kernelInjection !== true;
    axRowCfg.hidden = !(isMacZeroPatch && f.macSplashSeamlessDrag === true);
  }
  if ($('cfg-chatStyleMode')) $('cfg-chatStyleMode').value = f.chatStyleMode === 'native' ? 'native' : 'bubble';
  if ($('cfg-dashboardInline')) $('cfg-dashboardInline').checked = dash.enabled !== false && dash.inlineEnabled !== false;

  const dwOn = dw.enabled === true;
  if ($('cfg-dw-enabled')) $('cfg-dw-enabled').checked = dwOn;
  if ($('wallpaper-options')) $('wallpaper-options').hidden = !dwOn;

  const dwUseLib = lib.wallpaperEnabled === true || (lib.wallpaperEnabled === undefined && !!dw.wallpaperDir);
  if ($('cfg-dw-useLibrary')) $('cfg-dw-useLibrary').checked = dwUseLib;
  if ($('dw-builtin-section')) $('dw-builtin-section').hidden = dwUseLib;
  if ($('dw-library-section')) $('dw-library-section').hidden = !dwUseLib;

  const assetVal = i => (typeof i === 'string' ? i : i.relPath || i.path || i.name);
  const assetLabel = i => (typeof i === 'string' ? i : i.displayName || i.name || i.file);

  fillSelect($('cfg-dw-videoPath'), assets.wallpapers, dw.videoPath, assetVal, assetLabel);
  const delWallBtn = $('dw-delete-video-btn');
  if (delWallBtn) delWallBtn.disabled = !dw.videoPath || dw.videoPath.startsWith('agy-lib:');

  const dwTitleEl = $('dw-active-title');
  const dwBadgeEl = $('dw-active-type-badge');
  if (dwTitleEl) {
    dwTitleEl.textContent = dw.title || (dw.wallpaperDir ? String(dw.wallpaperDir).split(/[/\\]/).filter(Boolean).pop() : t('notSelected'));
  }
  if (dwBadgeEl) {
    if (dw.wallpaperDir && dw.sourceType) {
      dwBadgeEl.textContent = dw.sourceType;
      dwBadgeEl.hidden = false;
    } else {
      dwBadgeEl.hidden = true;
    }
  }

  const audioRow = $('dw-audio-row');
  if (audioRow) audioRow.hidden = !(dwUseLib && (dw.sourceType === 'scene' || dw.audioFile));
  if ($('cfg-dw-audioEnabled')) $('cfg-dw-audioEnabled').checked = dw.audioEnabled === true;

  if ($('cfg-dw-fit')) $('cfg-dw-fit').value = dw.fit || 'cover';
  if ($('cfg-dw-fitPosition')) $('cfg-dw-fitPosition').value = dw.fitPosition || 'center';
  const br = parseFiniteNum(dw.brightness, 0.85);
  const ct = parseFiniteNum(dw.contrast, 1.05);
  if ($('cfg-dw-brightness')) $('cfg-dw-brightness').value = String(br);
  if ($('val-dw-brightness')) $('val-dw-brightness').textContent = br.toFixed(2);
  if ($('cfg-dw-contrast')) $('cfg-dw-contrast').value = String(ct);
  if ($('val-dw-contrast')) $('val-dw-contrast').textContent = ct.toFixed(2);

  if ($('cfg-dw-fps')) $('cfg-dw-fps').value = String(parseFiniteNum(dw.fps, 60));
  if ($('cfg-dw-renderDpr')) $('cfg-dw-renderDpr').value = formatDprOption(dw.renderDpr ?? 1.0);
  if ($('cfg-dw-sceneRenderer')) $('cfg-dw-sceneRenderer').value = dw.sceneRenderer === 'static' ? 'static' : 'dynamic';
  if ($('cfg-dw-interaction')) $('cfg-dw-interaction').checked = wi.enabled !== false;
  if ($('cfg-dw-modifierKey')) $('cfg-dw-modifierKey').value = wi.modifierKey || 'alt';
  if ($('cfg-dw-enableWheel')) $('cfg-dw-enableWheel').checked = wi.enableWheel !== false;
  if ($('cfg-dw-showHud')) $('cfg-dw-showHud').checked = wi.showHud !== false;

  const bootOn = f.bootAnimation === true;
  if ($('cfg-boot-enabled')) $('cfg-boot-enabled').checked = bootOn;
  if ($('boot-options')) $('boot-options').hidden = !bootOn;

  const bootType = boot.type === 'code' ? 'code' : 'video';
  if ($('cfg-boot-type')) $('cfg-boot-type').value = bootType;
  if ($('boot-video-row')) $('boot-video-row').hidden = bootType !== 'video';
  if ($('boot-script-row')) $('boot-script-row').hidden = bootType !== 'code';

  const bootUseLib = lib.bootEnabled === true;
  if ($('cfg-boot-useLibrary')) $('cfg-boot-useLibrary').checked = bootUseLib;
  if ($('boot-builtin-section')) $('boot-builtin-section').hidden = bootUseLib;
  if ($('boot-library-section')) $('boot-library-section').hidden = !bootUseLib;

  fillSelect($('cfg-boot-videoPath'), assets.bootVideos, boot.videoPath, assetVal, assetLabel);
  const delBootVidBtn = $('boot-delete-video-btn');
  if (delBootVidBtn) delBootVidBtn.disabled = !boot.videoPath || boot.videoPath.startsWith('agy-lib:');

  if ($('boot-active-title')) {
    $('boot-active-title').textContent = boot.wallpaperTitle || boot.title || (boot.wallpaperDir ? String(boot.wallpaperDir).split(/[/\\]/).filter(Boolean).pop() : t('notSelected'));
  }

  fillSelect($('cfg-boot-scriptPath'), assets.bootScripts, boot.customCodePath || 'assets/scripts/default-boot.js', assetVal, assetLabel, false);
  const delScriptBtn = $('boot-delete-script-btn');
  if (delScriptBtn) {
    const sVal = $('cfg-boot-scriptPath')?.value || '';
    delScriptBtn.disabled = !sVal || sVal === 'assets/scripts/default-boot.js' || sVal.endsWith('/default-boot.js');
  }

  const delay = parseFiniteNum(boot.autoEnterDelay, 3);
  if ($('cfg-boot-delay')) $('cfg-boot-delay').value = String(delay);
  if ($('val-boot-delay')) $('val-boot-delay').textContent = delay === 0 ? '0s' : `${delay}s`;

  if ($('cfg-boot-fit')) $('cfg-boot-fit').value = boot.fit || 'cover';
  if ($('cfg-boot-fitPosition')) $('cfg-boot-fitPosition').value = boot.fitPosition || 'center';
  const bBr = parseFiniteNum(boot.brightness, 1.0);
  const bCt = parseFiniteNum(boot.contrast, 1.0);
  if ($('cfg-boot-brightness')) $('cfg-boot-brightness').value = String(bBr);
  if ($('val-boot-brightness')) $('val-boot-brightness').textContent = bBr.toFixed(2);
  if ($('cfg-boot-contrast')) $('cfg-boot-contrast').value = String(bCt);
  if ($('val-boot-contrast')) $('val-boot-contrast').textContent = bCt.toFixed(2);
  if ($('cfg-boot-fps')) $('cfg-boot-fps').value = String(parseFiniteNum(boot.fps, 60));
  if ($('cfg-boot-renderDpr')) $('cfg-boot-renderDpr').value = formatDprOption(boot.renderDpr ?? 1.0);

  const libBox = $('cfg-lib-path');
  if (libBox) {
    libBox.textContent = lib.libraryPath || t('noDir');
    libBox.title = lib.libraryPath || '';
  }

  renderLibrarySummary();
  syncSceneInspector();
}

function collectConfig() {
  const next = JSON.parse(JSON.stringify(config || {}));
  next.enabled = true;
  next.features = next.features || {};
  const f = next.features;
  const dwEnabled = $('cfg-dw-enabled')?.checked === true;
  const bootEnabled = $('cfg-boot-enabled')?.checked === true;
  f.themeStyles = dwEnabled || bootEnabled;
  f.macSplashSeamlessDrag = $('cfg-macSplashSeamlessDrag')?.checked === true;
  f.chineseLocalization = $('cfg-chineseLocalization')?.checked !== false;
  f.language = f.chineseLocalization ? 'zh-CN' : 'en';
  f.chatStyleMode = $('cfg-chatStyleMode')?.value === 'native' ? 'native' : 'bubble';
  f.dashboard = { ...(f.dashboard || {}), enabled: $('cfg-dashboardInline')?.checked !== false, inlineEnabled: $('cfg-dashboardInline')?.checked !== false };

  f.externalWallpaperLibrary = f.externalWallpaperLibrary || {};
  const dwUseLib = $('cfg-dw-useLibrary')?.checked === true;
  const bootUseLib = $('cfg-boot-useLibrary')?.checked === true;
  f.externalWallpaperLibrary.wallpaperEnabled = dwUseLib;
  f.externalWallpaperLibrary.bootEnabled = bootUseLib;

  f.dynamicWallpaper = f.dynamicWallpaper || {};
  f.dynamicWallpaper.enabled = dwEnabled;
  if (!dwUseLib) {
    f.dynamicWallpaper.sourceType = 'video';
    f.dynamicWallpaper.videoPath = $('cfg-dw-videoPath')?.value || '';
  } else if (!f.dynamicWallpaper.sourceType) {
    f.dynamicWallpaper.sourceType = f.dynamicWallpaper.wallpaperDir ? 'scene' : 'video';
  }
  f.dynamicWallpaper.fit = $('cfg-dw-fit')?.value || 'cover';
  f.dynamicWallpaper.fitPosition = $('cfg-dw-fitPosition')?.value || 'center';
  f.dynamicWallpaper.brightness = parseFiniteNum($('cfg-dw-brightness')?.value, f.dynamicWallpaper.brightness ?? 0.85);
  f.dynamicWallpaper.contrast = parseFiniteNum($('cfg-dw-contrast')?.value, f.dynamicWallpaper.contrast ?? 1.05);
  f.dynamicWallpaper.fps = parseFiniteNum($('cfg-dw-fps')?.value, f.dynamicWallpaper.fps ?? 60);
  f.dynamicWallpaper.renderDpr = parseFiniteNum($('cfg-dw-renderDpr')?.value, f.dynamicWallpaper.renderDpr ?? 1.0);
  f.dynamicWallpaper.sceneRenderer = $('cfg-dw-sceneRenderer')?.value === 'static' ? 'static' : 'dynamic';
  f.dynamicWallpaper.audioEnabled = $('cfg-dw-audioEnabled')?.checked === true;
  f.dynamicWallpaper.wallpaperInteraction = {
    ...(f.dynamicWallpaper.wallpaperInteraction || {}),
    enabled: $('cfg-dw-interaction')?.checked !== false,
    modifierKey: $('cfg-dw-modifierKey')?.value || 'alt',
    enableWheel: $('cfg-dw-enableWheel')?.checked !== false,
    showHud: $('cfg-dw-showHud')?.checked !== false
  };

  f.bootAnimation = bootEnabled;
  f.bootAnimationConfig = f.bootAnimationConfig || {};
  f.bootAnimationConfig.type = $('cfg-boot-type')?.value === 'code' ? 'code' : 'video';
  if (!bootUseLib) {
    f.bootAnimationConfig.videoPath = $('cfg-boot-videoPath')?.value || '';
  }
  f.bootAnimationConfig.customCodePath = $('cfg-boot-scriptPath')?.value || 'assets/scripts/default-boot.js';
  f.bootAnimationConfig.autoEnterDelay = parseFiniteNum($('cfg-boot-delay')?.value, f.bootAnimationConfig.autoEnterDelay ?? 3);
  f.bootAnimationConfig.fit = $('cfg-boot-fit')?.value || 'cover';
  f.bootAnimationConfig.fitPosition = $('cfg-boot-fitPosition')?.value || 'center';
  f.bootAnimationConfig.brightness = parseFiniteNum($('cfg-boot-brightness')?.value, f.bootAnimationConfig.brightness ?? 1.0);
  f.bootAnimationConfig.contrast = parseFiniteNum($('cfg-boot-contrast')?.value, f.bootAnimationConfig.contrast ?? 1.0);
  f.bootAnimationConfig.fps = parseFiniteNum($('cfg-boot-fps')?.value, f.bootAnimationConfig.fps ?? 60);
  f.bootAnimationConfig.renderDpr = parseFiniteNum($('cfg-boot-renderDpr')?.value, f.bootAnimationConfig.renderDpr ?? 1.0);

  return next;
}

async function persistConfig(immediate = false) {
  if (!hasLoadedConfig) return;
  config = collectConfig();
  lastLocalSaveAt = Date.now();
  lang = config?.features?.chineseLocalization === false ? 'en' : 'zh-CN';
  localize();
  renderConfig();

  const runSave = async () => {
    saveTimer = null;
    lastLocalSaveAt = Date.now();
    try {
      await apiJson('/api/skin-config', 'POST', config);
      lastStateSig = computeStateSig(config, latestPatchStatus, lang);
      setNote(t('saved'));
    } catch (err) {
      setNote(`${t('saveError')}${err.message}`);
    }
  };

  clearTimeout(saveTimer);
  if (immediate) return runSave();
  saveTimer = setTimeout(runSave, 180);
}

async function refreshMacAxStatus() {
  const pill = $('mac-ax-pill');
  const authBtn = $('mac-ax-auth-btn');
  if (!pill) return;
  try {
    const res = await apiJson('/api/mac-accessibility');
    const trusted = res?.trusted === true;
    pill.className = 'status-pill ' + (trusted ? 'ok' : 'warn');
    pill.textContent = trusted ? t('macAxTrusted') : t('macAxUntrusted');
    if (authBtn) authBtn.hidden = trusted;
  } catch {
    pill.className = 'status-pill';
    pill.textContent = t('stateUnknown');
  }
}

async function refreshAll(silent = false) {
  if (silent && (saveTimer || propSaveTimer || Date.now() - lastLocalSaveAt < 1400)) return;
  const btn = $('refresh-button');
  if (!silent) btn?.setAttribute('aria-busy', 'true');
  try {
    const [value, assetData] = await Promise.all([
      apiJson(silent ? '/api/skin-state' : '/api/skin-state?force=1'),
      silent ? Promise.resolve(assets) : apiJson('/api/skin-assets').catch(() => assets)
    ]);
    if (silent && (saveTimer || propSaveTimer || Date.now() - lastLocalSaveAt < 1400)) return;
    const nextSig = computeStateSig(value.config, value.patchStatus, value.hostLanguage);
    if (silent && nextSig === lastStateSig) return;
    lastStateSig = nextSig;

    if (value.hostLanguage) lang = value.hostLanguage;
    config = value.config || {};
    assets = assetData || assets;
    const dot = $('connection-dot');
    if (dot) dot.className = 'connection-dot ' + (value.engineOnline ? 'live' : 'stale');
    localize();
    renderPatchStatus(value.patchStatus, value.pluginVersion);
    renderConfig();
    hasLoadedConfig = true;
    if (!silent && value.patchStatus?.platform === 'darwin' && value.patchStatus?.kernelInjection !== true && config?.features?.macSplashSeamlessDrag === true) {
      void refreshMacAxStatus();
    }
    if (libModalState.open) renderLibGrid();
    if (!silent) setNote(t('ready'));
  } catch (err) {
    const dot = $('connection-dot');
    if (dot) dot.className = 'connection-dot stale';
    if (!silent) setNote(err.message);
  } finally {
    if (!silent) btn?.removeAttribute('aria-busy');
  }
}

let __repairProgressTimers = [];
let __repairProgressPct = 0;

function clearRepairProgressTimers() {
  for (const id of __repairProgressTimers) {
    clearTimeout(id);
    clearInterval(id);
  }
  __repairProgressTimers = [];
}

function setRepairProgressUI({ visible = true, step = 1, pct = 15, label = '', status = '' } = {}) {
  const box = $('repair-progress');
  if (!box) return;
  box.hidden = !visible;
  box.className = 'repair-progress' + (status ? ` ${status}` : '');
  const lbl = $('repair-progress-label');
  const pctEl = $('repair-progress-pct');
  const fill = $('repair-progress-fill');
  if (lbl && label) lbl.textContent = label;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  __repairProgressPct = clamped;
  if (pctEl) pctEl.textContent = `${clamped}%`;
  if (fill) fill.style.width = `${clamped}%`;

  const stepTexts = [t('step1Short'), t('step2Short'), t('step3Short')];
  for (let i = 1; i <= 3; i++) {
    const el = $(`repair-step-${i}`);
    if (!el) continue;
    el.textContent = stepTexts[i - 1];
    el.className = 'repair-step' + (status === 'done' || i < step ? ' done' : (i === step ? ' active' : ''));
  }
}

function startRepairProgress(kind = 'shortcuts') {
  clearRepairProgressTimers();
  const step2Label = kind === 'shortcuts' ? t('stepFixingLauncher') : t('stepFixingPatch');
  setRepairProgressUI({ visible: true, step: 1, pct: 15, label: t('stepDetecting') });
  __repairProgressTimers.push(setTimeout(() => {
    setRepairProgressUI({ visible: true, step: 2, pct: 45, label: step2Label });
    const iv = setInterval(() => {
      if (__repairProgressPct < 78) {
        setRepairProgressUI({ visible: true, step: 2, pct: __repairProgressPct + 4, label: step2Label });
      }
    }, 450);
    __repairProgressTimers.push(iv);
  }, 320));
}

function finishRepairProgress({ relaunching = false } = {}) {
  clearRepairProgressTimers();
  if (relaunching) {
    setRepairProgressUI({ visible: true, step: 3, pct: 92, label: t('stepRelaunching') });
    __repairProgressTimers.push(setTimeout(() => {
      setRepairProgressUI({ visible: true, step: 3, pct: 100, label: t('stepRelaunching'), status: 'done' });
    }, 700));
  } else {
    setRepairProgressUI({ visible: true, step: 3, pct: 100, label: t('stepCompleted'), status: 'done' });
    __repairProgressTimers.push(setTimeout(() => {
      setRepairProgressUI({ visible: false });
    }, 2000));
  }
}

function failRepairProgress() {
  clearRepairProgressTimers();
  setRepairProgressUI({ visible: true, step: 2, pct: Math.max(20, __repairProgressPct), label: t('stepFailed'), status: 'error' });
  __repairProgressTimers.push(setTimeout(() => {
    setRepairProgressUI({ visible: false });
  }, 3500));
}

async function triggerRepair(btn, explicitAction) {
  if (!btn) return;
  const action = explicitAction || btn.dataset?.action || ($('patch-repair-banner')?.dataset?.action) || (latestPatchStatus?.kernelInjection ? 'patch' : 'shortcuts');
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = t('repairing');
  const fb = $('repair-feedback');
  if (fb) { fb.hidden = false; fb.textContent = ''; }
  startRepairProgress(action);
  try {
    if (action === 'shortcuts') {
      const res = await apiJson('/api/shortcuts-repair', 'POST');
      if (fb) fb.textContent = res?.relaunching ? t('repairDone') : t('shortcutsRepairDone');
      finishRepairProgress({ relaunching: !!res?.relaunching });
      if (!res?.relaunching) {
        btn.disabled = false;
        btn.textContent = orig;
        refreshAll(false).catch(() => {});
      }
    } else if (action === 'restore') {
      const res = await apiJson('/api/patch-restore', 'POST');
      if (fb) fb.textContent = t('restoreDone');
      finishRepairProgress({ relaunching: res?.autoRestart !== false });
    } else {
      const res = await apiJson('/api/patch-repair', 'POST');
      if (fb) fb.textContent = t('repairDone');
      finishRepairProgress({ relaunching: res?.autoRestart !== false });
    }
  } catch (err) {
    if (fb) fb.textContent = `${t('repairFail')}${err.message}`;
    failRepairProgress();
    btn.disabled = false;
    btn.textContent = orig;
  }
}

function showModeConfirm(req) {
  pendingModeConfirm = req;
  const box = $('kernel-confirm-box');
  const txt = $('kernel-confirm-text');
  if (txt) txt.textContent = req.message;
  if (box) box.hidden = false;
}

function cancelModeConfirm() {
  pendingModeConfirm = null;
  const box = $('kernel-confirm-box');
  if (box) box.hidden = true;
  renderPatchStatus(latestPatchStatus);
}

async function executeModeConfirm() {
  if (!pendingModeConfirm) return;
  const req = pendingModeConfirm;
  const okBtn = $('kernel-confirm-ok');
  const cancelBtn = $('kernel-confirm-cancel');
  const fb = $('repair-feedback');
  if (okBtn) okBtn.disabled = true;
  if (cancelBtn) cancelBtn.disabled = true;
  if (fb) { fb.hidden = false; fb.textContent = t('repairing'); }
  startRepairProgress(req.kind === 'mac_launcher_mode' ? 'shortcuts' : 'patch');
  try {
    if (req.kind === 'enable_kernel') {
      const res = await apiJson('/api/patch-repair', 'POST');
      if (fb) fb.textContent = t('repairDone');
      finishRepairProgress({ relaunching: res?.autoRestart !== false });
    } else if (req.kind === 'disable_kernel') {
      const res = await apiJson('/api/patch-restore', 'POST');
      if (fb) fb.textContent = t('restoreDone');
      finishRepairProgress({ relaunching: res?.autoRestart !== false });
    } else if (req.kind === 'mac_launcher_mode') {
      const modeRes = await apiJson('/api/mac-launcher-mode', 'POST', { mode: req.value });
      config.features = config.features || {};
      config.features.macLauncherMode = modeRes?.macLauncherMode || req.value;
      if (fb) fb.textContent = modeRes?.relaunching ? t('repairDone') : t('modeSwitchDone');
      finishRepairProgress({ relaunching: !!modeRes?.relaunching });
      await refreshAll(false).catch(() => {});
    }
    pendingModeConfirm = null;
    const box = $('kernel-confirm-box');
    if (box) box.hidden = true;
  } catch (err) {
    if (fb) fb.textContent = `${t('repairFail')}${err.message}`;
    failRepairProgress();
    cancelModeConfirm();
  } finally {
    if (okBtn) okBtn.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
  }
}

async function handleFileUpload(file, target) {
  if (!file) return;
  setNote(t('uploading'));
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const dataBase64 = btoa(binary);
    const res = await apiJson('/api/skin-upload', 'POST', { target, name: file.name, dataBase64 });
    if (res?.relPath) {
      config.features = config.features || {};
      config.features.themeStyles = true;
      if (target === 'wallpaper') {
        config.features.dynamicWallpaper = { ...(config.features.dynamicWallpaper || {}), enabled: true, sourceType: 'video', videoPath: res.relPath };
      } else if (target === 'boot-video') {
        config.features.bootAnimation = true;
        config.features.bootAnimationConfig = { ...(config.features.bootAnimationConfig || {}), type: 'video', videoPath: res.relPath };
      } else if (target === 'boot-script') {
        config.features.bootAnimation = true;
        config.features.bootAnimationConfig = { ...(config.features.bootAnimationConfig || {}), type: 'code', customCodePath: res.relPath };
      }
      await apiJson('/api/skin-config', 'POST', config);
      await refreshAll(false);
      setNote(t('uploaded'));
    }
  } catch (err) {
    setNote(`${t('saveError')}${err.message}`);
  }
}

async function handleDeleteAsset(target, pathVal) {
  if (!pathVal) return;
  try {
    await apiJson('/api/skin-delete-asset', 'POST', { target, path: pathVal });
    config.features = config.features || {};
    if (target === 'wallpaper' && config.features.dynamicWallpaper?.videoPath === pathVal) {
      config.features.dynamicWallpaper.videoPath = '';
    } else if (target === 'boot-video' && config.features.bootAnimationConfig?.videoPath === pathVal) {
      config.features.bootAnimationConfig.videoPath = '';
    } else if (target === 'boot-script' && config.features.bootAnimationConfig?.customCodePath === pathVal) {
      config.features.bootAnimationConfig.customCodePath = 'assets/scripts/default-boot.js';
    }
    await apiJson('/api/skin-config', 'POST', config);
    await refreshAll(false);
    setNote(t('deleted'));
  } catch (err) {
    setNote(`${t('saveError')}${err.message}`);
  }
}

function renderDetectCandidates() {
  const box = $('lib-detect-box');
  if (!box) return;
  const list = libModalState.candidates || [];
  if (list.length === 0) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.innerHTML = '';
  for (const c of list) {
    const p = typeof c === 'string' ? c : c.path;
    if (!p) continue;
    const row = document.createElement('div');
    row.className = 'lib-detect-item';
    const pathSpan = document.createElement('span');
    pathSpan.className = 'lib-detect-path';
    pathSpan.textContent = p;
    pathSpan.title = p;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-xs btn-primary-soft';
    btn.textContent = t('pickDir');
    btn.addEventListener('click', async () => {
      await scanAndMountLibrary(p);
    });
    row.append(pathSpan, btn);
    box.appendChild(row);
  }
}

async function scanAndMountLibrary(dirPath, force = false) {
  try {
    const qs = new URLSearchParams();
    if (dirPath) {
      qs.set('path', dirPath);
      qs.set('mount', '1');
    }
    if (force) qs.set('force', '1');
    const res = await apiJson(`/api/skin-lib-scan?${qs.toString()}`);
    if (res?.wallpapers) {
      assets.libraryItems = res.wallpapers;
      if (res.libraryPath) {
        config.features = config.features || {};
        config.features.externalWallpaperLibrary = { ...(config.features.externalWallpaperLibrary || {}), libraryPath: res.libraryPath };
      }
      libModalState.candidates = [];
      renderDetectCandidates();
      renderConfig();
      renderLibGrid();
    }
  } catch (err) {
    setNote(err.message);
  }
}

function renderLibGrid() {
  const grid = $('lib-grid');
  const empty = $('lib-empty');
  const pag = $('lib-pagination');
  const pageInfo = $('lib-page-info');
  if (!grid) return;

  const isBoot = libModalState.target === 'boot';
  const items = Array.isArray(assets.libraryItems) ? assets.libraryItems : [];
  const q = libModalState.query.trim().toLowerCase();

  const filtered = items.filter(item => {
    const type = item.type || 'unknown';
    if (isBoot && type !== 'video') return false;
    if (!isBoot && libModalState.typeFilter !== 'all' && type !== libModalState.typeFilter) return false;
    const rating = item.rating || 'everyone';
    if (!libModalState.ratings.has(rating)) return false;
    if (q) {
      const hay = `${item.title || ''} ${item.id || ''} ${item.folderName || item.folder || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / libModalState.pageSize));
  libModalState.totalPages = totalPages;
  if (libModalState.page > totalPages) libModalState.page = totalPages;
  if (libModalState.page < 1) libModalState.page = 1;
  const start = (libModalState.page - 1) * libModalState.pageSize;
  const pageItems = filtered.slice(start, start + libModalState.pageSize);

  grid.innerHTML = '';
  if (pageItems.length === 0) {
    if (empty) {
      empty.textContent = t('libEmpty');
      empty.hidden = false;
    }
    if (pag) pag.hidden = true;
    return;
  }
  if (empty) empty.hidden = true;
  if (pag) pag.hidden = false;
  if (pageInfo) pageInfo.textContent = t('pageInfo')(libModalState.page, totalPages, filtered.length);
  if ($('lib-jump-input')) {
    $('lib-jump-input').max = String(totalPages);
    $('lib-jump-input').value = String(libModalState.page);
  }
  if ($('lib-first-btn')) $('lib-first-btn').disabled = libModalState.page <= 1;
  if ($('lib-prev-btn')) $('lib-prev-btn').disabled = libModalState.page <= 1;
  if ($('lib-next-btn')) $('lib-next-btn').disabled = libModalState.page >= totalPages;
  if ($('lib-last-btn')) $('lib-last-btn').disabled = libModalState.page >= totalPages;

  const activeDir = isBoot
    ? config?.features?.bootAnimationConfig?.wallpaperDir
    : config?.features?.dynamicWallpaper?.wallpaperDir;

  for (const item of pageItems) {
    const itemDir = item.folderPath || item.dir || '';
    const itemPreview = item.previewFile || item.preview || '';
    const itemFolder = item.folderName || item.folder || '';
    const card = document.createElement('button');
    card.type = 'button';
    const isActive = Boolean(activeDir && itemDir === activeDir);
    card.className = 'lib-card' + (isActive ? ' is-active' : '');

    const thumb = document.createElement('div');
    thumb.className = 'lib-thumb';
    if (itemPreview && itemDir) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = `/api/skin-lib-preview?folder=${encodeURIComponent(itemDir)}&file=${encodeURIComponent(itemPreview)}`;
      img.alt = item.title || '';
      thumb.appendChild(img);
    } else {
      const ph = document.createElement('span');
      ph.className = 'lib-thumb-placeholder';
      ph.textContent = t('libNoCover');
      thumb.appendChild(ph);
    }

    const badge = document.createElement('span');
    badge.className = 'lib-card-badge';
    badge.textContent = item.type || 'file';
    thumb.appendChild(badge);

    if (isActive) {
      const activeTag = document.createElement('span');
      activeTag.className = 'lib-card-active-tag';
      activeTag.textContent = t('libInUse');
      thumb.appendChild(activeTag);
    }

    const body = document.createElement('div');
    body.className = 'lib-card-body';
    const title = document.createElement('span');
    title.className = 'lib-card-title';
    title.textContent = item.title || item.id || itemFolder || 'Untitled';
    title.title = title.textContent;
    const meta = document.createElement('span');
    meta.className = 'lib-card-meta';
    meta.textContent = item.id || itemFolder || '';
    body.append(title, meta);

    card.append(thumb, body);
    card.addEventListener('click', () => applyLibraryItem(item));
    grid.appendChild(card);
  }
}

async function applyLibraryItem(item) {
  config.features = config.features || {};
  config.features.externalWallpaperLibrary = config.features.externalWallpaperLibrary || {};
  const itemDir = item.folderPath || item.dir || '';
  const itemEntry = item.entryFile || item.entry || '';
  const itemPreview = item.previewFile || item.preview || '';
  const itemAudio = item.audioFile || item.audio || '';

  if (libModalState.target === 'boot') {
    config.features.themeStyles = true;
    config.features.bootAnimation = true;
    config.features.externalWallpaperLibrary.bootEnabled = true;
    config.features.bootAnimationConfig = {
      ...(config.features.bootAnimationConfig || {}),
      type: 'video',
      videoPath: itemEntry ? joinAssetPath(itemDir, itemEntry) : '',
      wallpaperDir: itemDir,
      wallpaperTitle: item.title || '',
      previewFile: itemPreview
    };
  } else {
    config.features.themeStyles = true;
    config.features.externalWallpaperLibrary.wallpaperEnabled = true;
    config.features.dynamicWallpaper = {
      ...(config.features.dynamicWallpaper || {}),
      enabled: true,
      sourceType: item.type || 'scene',
      wallpaperDir: itemDir,
      wallpaperId: item.id || '',
      entryFile: itemEntry,
      previewFile: itemPreview,
      audioFile: itemAudio,
      title: item.title || '',
      videoPath: (item.type === 'video' && itemEntry) ? joinAssetPath(itemDir, itemEntry) : ''
    };
  }

  lastLocalSaveAt = Date.now();
  renderConfig();
  closeLibModal();
  try {
    await apiJson('/api/skin-config', 'POST', config);
    setNote(t('saved'));
  } catch (err) {
    setNote(`${t('saveError')}${err.message}`);
  }
}

async function openLibModal(target = 'wallpaper') {
  libModalState.open = true;
  libModalState.target = target;
  libModalState.page = 1;
  libModalState.typeFilter = target === 'boot' ? 'video' : 'all';

  const modal = $('lib-modal');
  const titleEl = $('lib-modal-title');
  const typeRow = $('lib-type-filters');
  if (titleEl) titleEl.textContent = target === 'boot' ? t('libModalBoot') : t('libModalWall');
  if (typeRow) {
    typeRow.hidden = target === 'boot';
    for (const chip of typeRow.querySelectorAll('.filter-chip')) {
      chip.classList.toggle('active', chip.dataset.type === libModalState.typeFilter);
    }
  }
  if (modal) modal.hidden = false;

  if (!assets.libraryItems?.length) {
    const libPath = config?.features?.externalWallpaperLibrary?.libraryPath;
    if (libPath) {
      await scanAndMountLibrary(libPath);
    } else {
      try {
        const res = await apiJson('/api/skin-lib-detect');
        libModalState.candidates = res?.candidates || [];
        renderDetectCandidates();
      } catch {}
    }
  }
  renderLibGrid();
}

function closeLibModal() {
  libModalState.open = false;
  const modal = $('lib-modal');
  if (modal) modal.hidden = true;
}

function bindEvents() {
  $('refresh-button')?.addEventListener('click', () => refreshAll(false));
  $('recheck-signature-btn')?.addEventListener('click', async () => {
    const btn = $('recheck-signature-btn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = t('checkingSignature');
    }
    try {
      await refreshAll(false);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = t('recheckSignature');
      }
    }
  });
  $('patch-repair-btn')?.addEventListener('click', () => triggerRepair($('patch-repair-btn'), $('patch-repair-banner')?.dataset?.action));
  $('force-repair-btn')?.addEventListener('click', () => triggerRepair($('force-repair-btn'), $('force-repair-btn')?.dataset?.action));

  $('cfg-kernelInjection')?.addEventListener('change', e => {
    const nextVal = e.target.checked === true;
    const prevVal = typeof latestPatchStatus?.kernelInjection === 'boolean'
      ? latestPatchStatus.kernelInjection
      : (config?.features?.kernelInjection === true);
    if (nextVal === prevVal) return;
    if (nextVal) {
      const isMac = latestPatchStatus?.platform === 'darwin';
      showModeConfirm({
        kind: 'enable_kernel',
        value: true,
        message: isMac ? t('confirmEnableKernelMac') : t('confirmEnableKernel')
      });
    } else {
      showModeConfirm({
        kind: 'disable_kernel',
        value: false,
        message: t('confirmDisableKernel')
      });
    }
  });

  $('cfg-macLauncherMode')?.addEventListener('change', e => {
    const nextMode = e.target.value === 'keep_original' ? 'keep_original' : 'agent';
    const prevMode = latestPatchStatus?.macLauncherMode === 'keep_original' || config?.features?.macLauncherMode === 'keep_original'
      ? 'keep_original'
      : 'agent';
    if (nextMode === prevMode) return;
    showModeConfirm({
      kind: 'mac_launcher_mode',
      value: nextMode,
      message: nextMode === 'keep_original' ? t('confirmMacModeKeep') : t('confirmMacModeAgent')
    });
  });

  $('cfg-macSplashSeamlessDrag')?.addEventListener('change', async () => {
    await persistConfig(true);
    if ($('cfg-macSplashSeamlessDrag')?.checked === true) {
      void refreshMacAxStatus();
    }
  });

  $('mac-ax-auth-btn')?.addEventListener('click', async () => {
    const fb = $('repair-feedback');
    if (fb) { fb.hidden = false; fb.textContent = ''; }
    try {
      const res = await apiJson('/api/mac-request-accessibility', 'POST');
      if (res?.trusted) {
        await refreshMacAxStatus();
      } else {
        if (fb) fb.textContent = t('macAxPrompted');
        setTimeout(() => { void refreshMacAxStatus(); }, 800);
      }
    } catch (err) {
      if (fb) fb.textContent = `${t('macAxFail')}${err.message}`;
    }
  });

  $('mac-ax-recheck-btn')?.addEventListener('click', () => { void refreshMacAxStatus(); });

  $('pin-dock-btn')?.addEventListener('click', async () => {
    const btn = $('pin-dock-btn');
    const fb = $('repair-feedback');
    if (btn) { btn.disabled = true; btn.textContent = t('pinningDock'); }
    if (fb) { fb.hidden = false; fb.textContent = ''; }
    try {
      await apiJson('/api/mac-pin-dock', 'POST');
      if (fb) fb.textContent = t('pinDockDone');
    } catch (err) {
      if (fb) fb.textContent = `${t('pinDockFail')}${err.message}`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = t('pinDockBtn'); }
    }
  });

  $('kernel-confirm-ok')?.addEventListener('click', () => executeModeConfirm());
  $('kernel-confirm-cancel')?.addEventListener('click', () => cancelModeConfirm());

  $('check-update-btn')?.addEventListener('click', async () => {
    const btn = $('check-update-btn');
    const line = $('update-status-line');
    const pill = $('update-available-pill');
    const applyBtn = $('apply-update-btn');
    if (btn) { btn.disabled = true; btn.textContent = t('checkingUpdate'); }
    try {
      const res = await apiJson('/api/update-check');
      latestUpdateInfo = res;
      if (res?.hasUpdate && res?.latestVersion) {
        if (pill) { pill.textContent = `v${res.latestVersion}`; pill.hidden = false; }
        if (applyBtn) applyBtn.hidden = false;
        if (line) { line.textContent = `${t('updateFound')}: v${res.latestVersion}`; line.className = 'update-status-line ok'; line.hidden = false; }
      } else {
        if (pill) pill.hidden = true;
        if (applyBtn) applyBtn.hidden = true;
        if (line) { line.textContent = t('upToDate'); line.className = 'update-status-line'; line.hidden = false; }
      }
    } catch (err) {
      if (line) { line.textContent = `${t('checkFail')}${err.message}`; line.className = 'update-status-line warn'; line.hidden = false; }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = t('checkUpdate'); }
    }
  });

  $('apply-update-btn')?.addEventListener('click', async () => {
    const ver = latestUpdateInfo?.latestVersion || '';
    const btn = $('apply-update-btn');
    const pill = $('update-available-pill');
    const line = $('update-status-line');
    if (btn) { btn.disabled = true; btn.textContent = t('applyingUpdate'); }
    if (line) { line.textContent = t('applyingUpdate'); line.className = 'update-status-line'; line.hidden = false; }
    try {
      const res = await apiJson('/api/update-apply', 'POST', latestUpdateInfo || {});
      const appliedVer = res?.version || ver;
      if (pill) pill.hidden = true;
      if (btn) { btn.hidden = true; btn.disabled = false; btn.textContent = t('applyUpdate'); }
      if (line) { line.textContent = t('updateSuccess').replace('{v}', appliedVer); line.className = 'update-status-line ok'; line.hidden = false; }
      latestUpdateInfo = null;
      refreshAll(false).catch(() => {});
    } catch (err) {
      if (line) { line.textContent = `${t('updateFail')}${err.message}`; line.className = 'update-status-line warn'; line.hidden = false; }
      if (btn) { btn.disabled = false; btn.textContent = t('applyUpdate'); }
    }
  });

  const immediateIds = [
    'cfg-chineseLocalization', 'cfg-chatStyleMode', 'cfg-dashboardInline',
    'cfg-dw-enabled', 'cfg-dw-useLibrary', 'cfg-dw-videoPath', 'cfg-dw-fit', 'cfg-dw-fitPosition',
    'cfg-dw-audioEnabled', 'cfg-dw-fps', 'cfg-dw-renderDpr', 'cfg-dw-sceneRenderer',
    'cfg-dw-interaction', 'cfg-dw-modifierKey', 'cfg-dw-enableWheel', 'cfg-dw-showHud',
    'cfg-boot-enabled', 'cfg-boot-type', 'cfg-boot-useLibrary', 'cfg-boot-videoPath', 'cfg-boot-scriptPath',
    'cfg-boot-fit', 'cfg-boot-fitPosition', 'cfg-boot-fps', 'cfg-boot-renderDpr'
  ];
  for (const id of immediateIds) {
    $(id)?.addEventListener('change', () => persistConfig(true));
  }

  const sliderBindings = [
    ['cfg-dw-brightness', 'val-dw-brightness', v => Number(v).toFixed(2)],
    ['cfg-dw-contrast', 'val-dw-contrast', v => Number(v).toFixed(2)],
    ['cfg-boot-delay', 'val-boot-delay', v => (Number(v) === 0 ? '0s' : `${Number(v)}s`)],
    ['cfg-boot-brightness', 'val-boot-brightness', v => Number(v).toFixed(2)],
    ['cfg-boot-contrast', 'val-boot-contrast', v => Number(v).toFixed(2)]
  ];
  for (const [inputId, valId, fmt] of sliderBindings) {
    $(inputId)?.addEventListener('input', e => {
      if ($(valId)) $(valId).textContent = fmt(e.target.value);
      persistConfig(false);
    });
  }

  // Upload & Delete built-in assets
  for (const [uploadBtnId, fileInputId, deleteBtnId, selectId, target] of [
    ['dw-upload-video-btn', 'dw-upload-video-file', 'dw-delete-video-btn', 'cfg-dw-videoPath', 'wallpaper'],
    ['boot-upload-video-btn', 'boot-upload-video-file', 'boot-delete-video-btn', 'cfg-boot-videoPath', 'boot-video'],
    ['boot-upload-script-btn', 'boot-upload-script-file', 'boot-delete-script-btn', 'cfg-boot-scriptPath', 'boot-script']
  ]) {
    $(uploadBtnId)?.addEventListener('click', () => $(fileInputId)?.click());
    $(fileInputId)?.addEventListener('change', e => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) handleFileUpload(f, target);
    });
    $(deleteBtnId)?.addEventListener('click', () => handleDeleteAsset(target, $(selectId)?.value));
  }

  // Boot preview
  $('boot-preview-btn')?.addEventListener('click', async () => {
    try {
      await apiJson('/api/skin-boot-preview', 'POST');
      setNote(t('previewSent'));
    } catch (err) {
      setNote(err.message);
    }
  });

  // Reset display & scene properties defaults
  $('dw-display-reset-btn')?.addEventListener('click', () => {
    config.features = config.features || {};
    const dw = config.features.dynamicWallpaper || {};
    Object.assign(dw, {
      fit: 'cover', fitPosition: 'center', brightness: 0.85, contrast: 1.05,
      fps: 60, renderDpr: 1.0, sceneRenderer: 'dynamic',
      wallpaperInteraction: { enabled: true, modifierKey: 'alt', enableWheel: true, showHud: true }
    });
    config.features.dynamicWallpaper = dw;
    renderConfig();
    persistConfig(true);
  });

  $('boot-display-reset-btn')?.addEventListener('click', () => {
    config.features = config.features || {};
    const boot = config.features.bootAnimationConfig || {};
    Object.assign(boot, {
      fit: 'cover', fitPosition: 'center', brightness: 1.0, contrast: 1.0,
      fps: 60, renderDpr: 1.0, autoEnterDelay: 3
    });
    config.features.bootAnimationConfig = boot;
    renderConfig();
    persistConfig(true);
  });

  $('scene-prop-reset-btn')?.addEventListener('click', async () => {
    const wpId = scenePropsState.wpId;
    if (!wpId || !config?.features?.dynamicWallpaper?.wallpaperUserProperties?.[wpId]) return;
    delete config.features.dynamicWallpaper.wallpaperUserProperties[wpId];
    renderSceneInspector();
    try {
      await apiJson('/api/skin-config', 'POST', config);
      setNote(t('saved'));
    } catch (err) {
      setNote(`${t('saveError')}${err.message}`);
    }
  });

  // Library directory & browser triggers
  $('pick-library-btn')?.addEventListener('click', async () => {
    try {
      const res = await apiJson('/api/skin-pick-library', 'POST');
      if (res?.path) {
        await scanAndMountLibrary(res.path, true);
        await persistConfig(true);
      }
    } catch (err) {
      setNote(err.message);
    }
  });

  $('detect-library-btn')?.addEventListener('click', async () => {
    await openLibModal('wallpaper');
    try {
      const res = await apiJson('/api/skin-lib-detect');
      libModalState.candidates = res?.candidates || [];
      renderDetectCandidates();
    } catch {}
  });

  $('open-wall-lib-btn')?.addEventListener('click', () => openLibModal('wallpaper'));
  $('open-boot-lib-btn')?.addEventListener('click', () => openLibModal('boot'));
  $('open-lib-browser-btn')?.addEventListener('click', () => openLibModal('wallpaper'));
  $('lib-close-btn')?.addEventListener('click', closeLibModal);
  $('lib-refresh-btn')?.addEventListener('click', () => {
    const libPath = config?.features?.externalWallpaperLibrary?.libraryPath;
    if (libPath) scanAndMountLibrary(libPath, true);
  });

  $('lib-search-input')?.addEventListener('input', e => {
    libModalState.query = e.target.value || '';
    libModalState.page = 1;
    renderLibGrid();
  });

  $('lib-type-filters')?.addEventListener('click', e => {
    const btn = e.target.closest?.('.filter-chip');
    if (!btn || !btn.dataset.type) return;
    libModalState.typeFilter = btn.dataset.type;
    libModalState.page = 1;
    for (const c of $('lib-type-filters').querySelectorAll('.filter-chip')) {
      c.classList.toggle('active', c === btn);
    }
    renderLibGrid();
  });

  $('lib-rating-filters')?.addEventListener('click', e => {
    const btn = e.target.closest?.('.filter-chip');
    if (!btn || !btn.dataset.rating) return;
    const r = btn.dataset.rating;
    if (libModalState.ratings.has(r)) libModalState.ratings.delete(r);
    else libModalState.ratings.add(r);
    btn.classList.toggle('active', libModalState.ratings.has(r));
    libModalState.page = 1;
    renderLibGrid();
  });

  const goToPage = (p) => {
    const next = Math.max(1, Math.min(libModalState.totalPages || 1, Number(p) || 1));
    if (next === libModalState.page) return;
    libModalState.page = next;
    renderLibGrid();
    const scroller = typeof document !== 'undefined' ? document.querySelector?.('.lib-grid-scroll') : null;
    if (scroller) scroller.scrollTop = 0;
  };
  $('lib-first-btn')?.addEventListener('click', () => goToPage(1));
  $('lib-prev-btn')?.addEventListener('click', () => goToPage(libModalState.page - 1));
  $('lib-next-btn')?.addEventListener('click', () => goToPage(libModalState.page + 1));
  $('lib-last-btn')?.addEventListener('click', () => goToPage(libModalState.totalPages || 1));
  $('lib-jump-btn')?.addEventListener('click', () => goToPage($('lib-jump-input')?.value));
  $('lib-jump-input')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') goToPage(e.target.value);
  });

  if (typeof document !== 'undefined') {
    document.addEventListener?.('visibilitychange', () => {
      if (!document.hidden) refreshAll(false);
    });
  }
  if (typeof window !== 'undefined') {
    window.addEventListener?.('focus', () => refreshAll(false));
  }
  if (typeof setInterval === 'function') {
    setInterval(() => {
      if (typeof document !== 'undefined' && !document.hidden) refreshAll(true);
    }, 1500);
  }
}

function initPanel() {
  try { createTheme?.()?.attach?.(document.documentElement); } catch {}
  bindEvents();
  if (typeof fetch === 'function' || host?.fetch) refreshAll();
}

if (typeof document !== 'undefined' && document.readyState !== 'complete' && document.readyState !== 'interactive') {
  document.addEventListener?.('DOMContentLoaded', initPanel, { once: true });
} else {
  initPanel();
}
