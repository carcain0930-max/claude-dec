'use strict';
const {
  app, BrowserWindow, ipcMain, screen, shell, dialog, Menu, Tray,
  globalShortcut, nativeImage
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const store = require('./store');

const IS_WIN = process.platform === 'win32';
const RENDERER = path.join(__dirname, '..', 'renderer');
const PRELOAD = path.join(__dirname, '..', 'preload', 'preload.js');
const ASSETS = path.join(__dirname, '..', '..', 'assets');

// 패널 레이아웃 상수 (렌더러에도 전달해 CSS와 일치시킴)
const LAYOUT = { gap: 8, pad: 12, header: 38, labelH: 30, tileExtraW: 28, minWidth: 240 };
const HANDLE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const HANDLE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon' };
let handleImageCache = { file: null, src: null }; // 사용자 이미지 data URL 캐시
const ANIM_MS = 160;

let panelWin = null;
let handleWin = null;
let settingsWin = null;
let tray = null;
let panelVisible = false;
let blurGuard = 0; // 파일 대화상자 등으로 포커스를 잃어도 숨기지 않도록
let hideTimer = null;
let registeredShortcut = null;

// ───────────────────────── 단일 인스턴스 ─────────────────────────
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showPanel());
}

if (IS_WIN) app.setAppUserModelId('com.quickdeck.launcher');

// ───────────────────────── 지오메트리 ─────────────────────────
function cfg() { return store.get(); }

function getDisplay() {
  const id = cfg().displayId;
  return screen.getAllDisplays().find((d) => d.id === id) || screen.getPrimaryDisplay();
}

function isVertical(edge) { return edge === 'left' || edge === 'right'; }

function clamp(v, min, max) { return Math.min(Math.max(v, min), Math.max(min, max)); }

function handleBounds() {
  const { edge, offset } = cfg();
  const wa = getDisplay().workArea;
  const w = cfg().handleSize; // 정사각형
  const h = w;
  let x; let y;
  if (isVertical(edge)) {
    x = edge === 'left' ? wa.x : wa.x + wa.width - w;
    y = wa.y + Math.round((wa.height - h) * offset);
  } else {
    y = edge === 'top' ? wa.y : wa.y + wa.height - h;
    x = wa.x + Math.round((wa.width - w) * offset);
  }
  return { x, y, width: w, height: h };
}

function tileSize() {
  const s = cfg().iconSize;
  return { w: s + LAYOUT.tileExtraW, h: s + LAYOUT.labelH + 10 };
}

function panelBounds() {
  const c = cfg();
  const wa = getDisplay().workArea;
  const t = tileSize();
  const n = c.items.length + 1; // +1 = 추가 타일
  const cols = Math.max(1, Math.min(c.columns, n));
  const rows = Math.ceil(n / cols);
  let width = LAYOUT.pad * 2 + cols * t.w + (cols - 1) * LAYOUT.gap;
  let height = LAYOUT.header + LAYOUT.pad * 2 + rows * t.h + (rows - 1) * LAYOUT.gap;
  width = Math.min(Math.max(width, LAYOUT.minWidth), wa.width);
  height = Math.min(height, wa.height); // 넘치면 렌더러에서 스크롤

  const hb = handleBounds();
  const cx = hb.x + hb.width / 2;
  const cy = hb.y + hb.height / 2;
  let x; let y;
  switch (c.edge) {
    case 'left': x = wa.x; y = cy - height / 2; break;
    case 'right': x = wa.x + wa.width - width; y = cy - height / 2; break;
    case 'top': y = wa.y; x = cx - width / 2; break;
    default: y = wa.y + wa.height - height; x = cx - width / 2; break;
  }
  x = clamp(Math.round(x), wa.x, wa.x + wa.width - width);
  y = clamp(Math.round(y), wa.y, wa.y + wa.height - height);
  return { x, y, width: Math.round(width), height: Math.round(height) };
}

// ───────────────────────── 접었을 때 아이콘(핸들) 이미지 ─────────────────────────
function handleSrc() {
  const c = cfg();
  if (c.handleImage === 'logo') return '../../assets/icon.png';
  if (c.handleImage === 'custom' && c.handleImageFile) {
    if (handleImageCache.file !== c.handleImageFile) {
      handleImageCache = { file: c.handleImageFile, src: null };
      try {
        const ext = path.extname(c.handleImageFile).slice(1).toLowerCase();
        const buf = fs.readFileSync(path.join(app.getPath('userData'), c.handleImageFile));
        handleImageCache.src = `data:${HANDLE_MIME[ext] || 'image/png'};base64,${buf.toString('base64')}`;
      } catch (_) { /* 파일이 사라짐 → 기본 이미지 */ }
    }
    if (handleImageCache.src) return handleImageCache.src;
  }
  return '../../assets/handle-default.png';
}

async function pickHandleImage() {
  const parent = settingsWin && !settingsWin.isDestroyed() ? settingsWin : undefined;
  const res = await guarded(() => dialog.showOpenDialog(parent, {
    title: '접었을 때 표시할 이미지 선택',
    properties: ['openFile'],
    filters: [{ name: '이미지', extensions: Object.keys(HANDLE_MIME) }]
  }));
  if (res.canceled || !res.filePaths[0]) return { ok: false };
  const src = res.filePaths[0];
  const ext = path.extname(src).slice(1).toLowerCase();
  if (!HANDLE_MIME[ext]) return { ok: false, error: '지원하지 않는 이미지 형식입니다.' };
  let size;
  try { size = fs.statSync(src).size; } catch (e) { return { ok: false, error: String(e.message) }; }
  if (size > HANDLE_IMAGE_MAX_BYTES) return { ok: false, error: '5MB 이하의 이미지를 선택하세요.' };
  // 원본을 userData 로 복사해 두어 원본 파일이 지워져도 유지되게 한다 (GIF/WebP 애니메이션도 그대로 유지)
  const fileName = `handle-image-${Date.now()}.${ext}`;
  const dest = path.join(app.getPath('userData'), fileName);
  try { fs.copyFileSync(src, dest); } catch (e) { return { ok: false, error: String(e.message) }; }
  const old = cfg().handleImageFile;
  store.update({ handleImage: 'custom', handleImageFile: fileName });
  if (old && old !== fileName) fs.rm(path.join(app.getPath('userData'), old), { force: true }, () => {});
  relayout();
  return { ok: true };
}

// ───────────────────────── 렌더러 상태 ─────────────────────────
function publicState() {
  const c = cfg();
  return {
    edge: c.edge,
    offset: c.offset,
    columns: c.columns,
    iconSize: c.iconSize,
    hideOnBlur: c.hideOnBlur,
    hideAfterLaunch: c.hideAfterLaunch,
    shortcut: c.shortcut,
    launchAtLogin: c.launchAtLogin,
    displayId: c.displayId,
    items: c.items,
    handle: { mode: c.handleImage, size: c.handleSize, src: handleSrc() },
    layout: { ...LAYOUT, tileW: tileSize().w, tileH: tileSize().h }
  };
}

function broadcast() {
  const st = publicState();
  for (const w of [panelWin, handleWin, settingsWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('state', st);
  }
}

function relayout() {
  if (handleWin && !handleWin.isDestroyed()) handleWin.setBounds(handleBounds());
  if (panelWin && !panelWin.isDestroyed() && panelVisible) panelWin.setBounds(panelBounds());
  broadcast();
}

// ───────────────────────── 창 생성 ─────────────────────────
function baseWebPrefs() {
  return { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false };
}

function createHandle() {
  handleWin = new BrowserWindow({
    ...handleBounds(),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    show: false,
    webPreferences: baseWebPrefs()
  });
  handleWin.setAlwaysOnTop(true, 'floating');
  handleWin.setVisibleOnAllWorkspaces(true);
  handleWin.loadFile(path.join(RENDERER, 'handle.html'));
  handleWin.once('ready-to-show', () => { if (!panelVisible) handleWin.showInactive(); });
}

function createPanel() {
  panelWin = new BrowserWindow({
    ...panelBounds(),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: baseWebPrefs()
  });
  panelWin.setAlwaysOnTop(true, 'floating');
  panelWin.loadFile(path.join(RENDERER, 'panel.html'));
  panelWin.on('blur', () => {
    if (panelVisible && cfg().hideOnBlur && blurGuard === 0) hidePanel();
  });
  panelWin.on('close', (e) => {
    if (!app.isQuitting) { e.preventDefault(); hidePanel(); }
  });
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  hidePanel();
  settingsWin = new BrowserWindow({
    width: 520,
    height: 680,
    minWidth: 440,
    minHeight: 480,
    title: 'QuickDeck 설정',
    icon: path.join(ASSETS, 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#1b1d23',
    show: false,
    webPreferences: baseWebPrefs()
  });
  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(RENDERER, 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => { settingsWin = null; });
}

function createTray() {
  const img = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(img);
  tray.setToolTip('QuickDeck');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '패널 열기', click: () => showPanel() },
    { label: '설정', click: () => openSettings() },
    { type: 'separator' },
    { label: '종료', click: () => quit() }
  ]));
  tray.on('click', () => togglePanel());
}

// ───────────────────────── 표시/숨김 ─────────────────────────
// inactive: 바탕화면에서 파일을 끌고 오는 중에 펼칠 때. 포커스를 빼앗으면 드래그가 끊길 수 있어 활성화하지 않는다.
function showPanel({ inactive = false } = {}) {
  if (!panelWin || panelWin.isDestroyed()) return;
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  const wasVisible = panelVisible;
  panelVisible = true;
  panelWin.setBounds(panelBounds());
  panelWin.webContents.send('state', publicState());
  if (inactive) {
    if (!panelWin.isVisible()) panelWin.showInactive();
  } else {
    panelWin.show();
    panelWin.focus();
  }
  if (!wasVisible) panelWin.webContents.send('animate', { dir: 'in', edge: cfg().edge, ms: ANIM_MS, byDrag: inactive });
  if (handleWin && !handleWin.isDestroyed()) handleWin.hide();
}

function hidePanel() {
  if (!panelVisible || !panelWin || panelWin.isDestroyed()) return;
  panelVisible = false;
  panelWin.webContents.send('animate', { dir: 'out', edge: cfg().edge, ms: ANIM_MS });
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (panelVisible) return;
    panelWin.hide();
    if (handleWin && !handleWin.isDestroyed()) {
      handleWin.setBounds(handleBounds());
      handleWin.showInactive();
    }
  }, ANIM_MS);
}

function togglePanel() {
  if (panelVisible) hidePanel(); else showPanel();
}

// 대화상자가 떠 있는 동안 blur 숨김을 막는다.
async function guarded(fn) {
  blurGuard += 1;
  try { return await fn(); } finally {
    blurGuard -= 1;
    if (panelVisible && panelWin && !panelWin.isDestroyed()) panelWin.focus();
  }
}

// ───────────────────────── 아이템 ─────────────────────────
function newId() { return crypto.randomBytes(8).toString('hex'); }

function expandEnv(p) {
  return p.replace(/%([^%]+)%/g, (m, k) => {
    const key = Object.keys(process.env).find((e) => e.toLowerCase() === k.toLowerCase());
    return key ? process.env[key] : m;
  });
}

async function iconFor(p) {
  const candidates = [];
  if (IS_WIN && p.toLowerCase().endsWith('.lnk')) {
    try {
      const link = shell.readShortcutLink(p);
      if (link.icon && link.icon.toLowerCase().endsWith('.ico')) candidates.push({ ico: expandEnv(link.icon) });
      if (link.target) candidates.push({ file: expandEnv(link.target) });
    } catch (_) { /* 깨진 바로가기 */ }
  }
  candidates.push({ file: p });

  for (const c of candidates) {
    try {
      if (c.ico) {
        if (!fs.existsSync(c.ico)) continue;
        const img = nativeImage.createFromPath(c.ico);
        if (!img.isEmpty()) return img.resize({ width: 128, height: 128, quality: 'best' }).toDataURL();
      } else {
        if (!fs.existsSync(c.file)) continue;
        const img = await app.getFileIcon(c.file, { size: 'large' });
        if (!img.isEmpty()) return img.toDataURL();
      }
    } catch (_) { /* 다음 후보 */ }
  }
  return null;
}

async function makeItem(p) {
  let st;
  try { st = fs.statSync(p); } catch (_) { return null; }
  const isDir = st.isDirectory();
  const name = isDir ? path.basename(p) || p : path.basename(p, path.extname(p));
  return { id: newId(), name, type: isDir ? 'folder' : 'file', target: p, icon: await iconFor(p) };
}

async function addPaths(paths) {
  const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p);
  if (!list.length) return 0;
  const existing = new Set(cfg().items.map((i) => i.target.toLowerCase()));
  const added = [];
  for (const p of list) {
    if (existing.has(p.toLowerCase())) continue;
    const it = await makeItem(p);
    if (it) { added.push(it); existing.add(p.toLowerCase()); }
  }
  if (added.length) {
    store.update({ items: [...cfg().items, ...added] });
    relayout();
  }
  return added.length;
}

function findItem(id) { return cfg().items.find((i) => i.id === id); }

function patchItem(id, patch) {
  store.update({ items: cfg().items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  relayout();
}

function removeItem(id) {
  store.update({ items: cfg().items.filter((i) => i.id !== id) });
  relayout();
}

function psQuote(s) { return `'${String(s).replace(/'/g, "''")}'`; }

async function launch(id, { admin = false } = {}) {
  const it = findItem(id);
  if (!it) return;
  try {
    if (it.type === 'url') {
      await shell.openExternal(it.target);
    } else {
      if (!fs.existsSync(it.target)) {
        await guarded(() => dialog.showMessageBox(panelWin, {
          type: 'warning',
          title: 'QuickDeck',
          message: `"${it.name}" 을(를) 찾을 수 없습니다.`,
          detail: `${it.target}\n\n파일이 이동되었거나 삭제되었습니다. 우클릭 메뉴에서 삭제하거나 다시 추가하세요.`
        }));
        return;
      }
      if (admin && IS_WIN) {
        const child = spawn('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
          `Start-Process -FilePath ${psQuote(it.target)} -Verb RunAs`
        ], { detached: true, stdio: 'ignore', windowsHide: true });
        child.on('error', (e) => console.error('runas failed', e));
        child.unref();
      } else {
        const err = await shell.openPath(it.target);
        if (err) throw new Error(err);
      }
    }
    if (cfg().hideAfterLaunch) hidePanel();
  } catch (e) {
    await guarded(() => dialog.showMessageBox(panelWin, {
      type: 'error', title: 'QuickDeck', message: `"${it.name}" 실행 실패`, detail: String(e.message || e)
    }));
  }
}

async function pickCustomIcon(id) {
  const res = await guarded(() => dialog.showOpenDialog(panelWin, {
    title: '아이콘 이미지 선택',
    properties: ['openFile'],
    filters: [{ name: '이미지', extensions: ['png', 'ico', 'jpg', 'jpeg', 'bmp'] }]
  }));
  if (res.canceled || !res.filePaths[0]) return;
  const img = nativeImage.createFromPath(res.filePaths[0]);
  if (img.isEmpty()) return;
  patchItem(id, { icon: img.resize({ width: 128, height: 128, quality: 'best' }).toDataURL() });
}

async function pickFiles() {
  const res = await guarded(() => dialog.showOpenDialog(panelWin, {
    title: '추가할 앱/파일 선택',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '프로그램 및 바로가기', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd'] },
      { name: '모든 파일', extensions: ['*'] }
    ]
  }));
  return res.canceled ? 0 : addPaths(res.filePaths);
}

async function pickFolder() {
  const res = await guarded(() => dialog.showOpenDialog(panelWin, {
    title: '추가할 폴더 선택', properties: ['openDirectory', 'multiSelections']
  }));
  return res.canceled ? 0 : addPaths(res.filePaths);
}

// ───────────────────────── 단축키/자동 실행 ─────────────────────────
function applyShortcut(accel) {
  if (registeredShortcut) { globalShortcut.unregister(registeredShortcut); registeredShortcut = null; }
  if (!accel) return true;
  let ok = false;
  try { ok = globalShortcut.register(accel, togglePanel); } catch (_) { ok = false; }
  if (ok) registeredShortcut = accel;
  return ok;
}

// 시작 시 단축키 등록. 다른 프로그램이 이미 쓰고 있으면 대체 조합을 차례로 시도한다.
const SHORTCUT_FALLBACKS = ['Control+Alt+Space', 'Control+Shift+Space', 'Control+Alt+D', 'Control+Shift+F12', 'Alt+F12'];

function initShortcut() {
  const wanted = cfg().shortcut;
  if (!wanted || applyShortcut(wanted)) return;
  const alt = SHORTCUT_FALLBACKS.find((a) => a !== wanted && applyShortcut(a));
  const msg = alt
    ? `단축키 ${wanted} 는 다른 프로그램이 사용 중이라 ${alt} 로 바꿨습니다. 설정에서 변경할 수 있습니다.`
    : `단축키 ${wanted} 를 등록하지 못했습니다. 설정에서 다른 조합을 지정하세요.`;
  if (alt) store.update({ shortcut: alt });
  console.warn(msg);
  if (tray && IS_WIN) tray.displayBalloon({ title: 'QuickDeck', content: msg, iconType: 'info' });
}

function applyLoginItem(enabled) {
  if (!IS_WIN && process.platform !== 'darwin') return;
  app.setLoginItemSettings({ openAtLogin: !!enabled, path: process.execPath, args: app.isPackaged ? [] : [path.resolve(app.getAppPath())] });
}

// ───────────────────────── 핸들 드래그 (가장자리 스냅) ─────────────────────────
function snapToNearestEdge(px, py) {
  const display = screen.getDisplayNearestPoint({ x: Math.round(px), y: Math.round(py) });
  const wa = display.workArea;
  const dist = {
    left: Math.abs(px - wa.x),
    right: Math.abs(wa.x + wa.width - px),
    top: Math.abs(py - wa.y),
    bottom: Math.abs(wa.y + wa.height - py)
  };
  const edge = Object.keys(dist).reduce((a, b) => (dist[a] <= dist[b] ? a : b));
  const len = cfg().handleSize; // 가장자리 방향으로의 핸들 길이
  const offset = isVertical(edge)
    ? (py - wa.y - len / 2) / Math.max(1, wa.height - len)
    : (px - wa.x - len / 2) / Math.max(1, wa.width - len);
  return { edge, offset: clamp(offset, 0, 1), displayId: display.id };
}

// ───────────────────────── IPC ─────────────────────────
function fromOurWindow(e) {
  const w = BrowserWindow.fromWebContents(e.sender);
  return w && (w === panelWin || w === handleWin || w === settingsWin);
}

function on(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => (fromOurWindow(e) ? fn(e, ...args) : undefined));
}

function registerIpc() {
  on('state:get', () => publicState());
  on('handle:pickImage', () => pickHandleImage());
  on('displays:get', () => screen.getAllDisplays().map((d, i) => ({
    id: d.id,
    label: `모니터 ${i + 1} (${d.size.width}×${d.size.height})${d.id === screen.getPrimaryDisplay().id ? ' · 주 모니터' : ''}`
  })));

  on('panel:show', (e, opts) => showPanel({ inactive: !!(opts && opts.inactive) }));
  on('panel:hide', () => hidePanel());
  on('settings:open', () => openSettings());

  on('items:launch', (e, id) => launch(id));
  on('items:addPaths', async (e, paths) => {
    const n = await addPaths(paths);
    // 핸들에 바로 놓은 경우에도 결과가 보이도록 패널을 펼친다
    if (!panelVisible) showPanel({ inactive: true });
    return n;
  });
  on('items:pick', () => pickFiles());
  on('items:pickFolder', () => pickFolder());
  on('items:addUrl', (e, name, url) => {
    let u;
    try { u = new URL(String(url).trim()); } catch (_) { return { ok: false, error: '올바른 URL이 아닙니다.' }; }
    if (!['http:', 'https:'].includes(u.protocol)) return { ok: false, error: 'http/https 주소만 지원합니다.' };
    const item = { id: newId(), name: String(name || '').trim() || u.hostname, type: 'url', target: u.toString(), icon: null };
    store.update({ items: [...cfg().items, item] });
    relayout();
    return { ok: true };
  });
  on('items:rename', (e, id, name) => {
    const n = String(name || '').trim();
    if (n) patchItem(id, { name: n.slice(0, 60) });
  });
  on('items:remove', (e, id) => removeItem(id));
  on('items:reorder', (e, ids) => {
    if (!Array.isArray(ids)) return;
    const map = new Map(cfg().items.map((i) => [i.id, i]));
    const ordered = ids.map((id) => map.get(id)).filter(Boolean);
    const rest = cfg().items.filter((i) => !ids.includes(i.id)); // 누락분 보존
    store.update({ items: [...ordered, ...rest] });
    broadcast();
  });
  on('items:menu', (e, id) => {
    const it = findItem(id);
    if (!it) return;
    const canAdmin = IS_WIN && it.type === 'file' && /\.(exe|lnk|bat|cmd)$/i.test(it.target);
    const tpl = [
      { label: '열기', click: () => launch(id) },
      ...(canAdmin ? [{ label: '관리자 권한으로 실행', click: () => launch(id, { admin: true }) }] : []),
      ...(it.type !== 'url' ? [{ label: '파일 위치 열기', click: () => shell.showItemInFolder(it.target) }] : []),
      { type: 'separator' },
      { label: '이름 바꾸기', click: () => panelWin.webContents.send('rename', id) },
      { label: '아이콘 변경…', click: () => pickCustomIcon(id) },
      ...(it.type !== 'url' ? [{ label: '아이콘 원래대로', click: async () => patchItem(id, { icon: await iconFor(it.target) }) }] : []),
      { type: 'separator' },
      { label: '목록에서 제거', click: () => removeItem(id) }
    ];
    blurGuard += 1;
    Menu.buildFromTemplate(tpl).popup({ window: panelWin, callback: () => { blurGuard -= 1; } });
  });
  on('panel:addMenu', () => {
    const tpl = [
      { label: '앱/파일 추가…', click: () => pickFiles() },
      { label: '폴더 추가…', click: () => pickFolder() },
      { label: '웹사이트(URL) 추가…', click: () => openSettings() }
    ];
    blurGuard += 1;
    Menu.buildFromTemplate(tpl).popup({ window: panelWin, callback: () => { blurGuard -= 1; } });
  });

  on('handle:menu', () => {
    Menu.buildFromTemplate([
      { label: '패널 열기', click: () => showPanel() },
      { label: '아이콘 이미지 변경…', click: () => pickHandleImage() },
      { label: '설정', click: () => openSettings() },
      { type: 'separator' },
      { label: '종료', click: () => quit() }
    ]).popup({ window: handleWin });
  });
  on('handle:drag', (e, x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const snap = snapToNearestEdge(x, y);
    const c = cfg();
    const edgeChanged = snap.edge !== c.edge;
    // 드래그 중에는 저장 없이 메모리만 갱신 (store.update 의 저장은 디바운스됨)
    store.update(snap);
    handleWin.setBounds(handleBounds());
    if (edgeChanged) broadcast();
  });
  on('handle:dragEnd', () => { store.save(); broadcast(); });

  on('settings:update', (e, patch) => {
    const allowed = ['edge', 'offset', 'displayId', 'columns', 'iconSize', 'hideOnBlur', 'hideAfterLaunch', 'shortcut', 'launchAtLogin', 'handleSize'];
    const clean = {};
    for (const k of allowed) if (patch && k in patch) clean[k] = patch[k];
    // 사용자 이미지는 handle:pickImage 로만 지정 (렌더러가 임의 파일명을 넣지 못하게)
    if (patch && ['default', 'logo'].includes(patch.handleImage)) clean.handleImage = patch.handleImage;
    if ('shortcut' in clean) {
      const accel = String(clean.shortcut || '');
      if (!applyShortcut(accel)) {
        applyShortcut(cfg().shortcut); // 이전 단축키 복구
        return { ok: false, error: `단축키 "${accel}" 을(를) 등록할 수 없습니다. 다른 프로그램이 사용 중일 수 있습니다.` };
      }
    }
    if ('launchAtLogin' in clean) applyLoginItem(clean.launchAtLogin);
    store.update(clean);
    relayout();
    return { ok: true };
  });
}

// ───────────────────────── 앱 수명주기 ─────────────────────────
function quit() {
  app.isQuitting = true;
  app.quit();
}

app.whenReady().then(() => {
  store.load();
  registerIpc();
  createHandle();
  createPanel();
  createTray();
  initShortcut();

  // 해상도/모니터 변경 시 재배치
  const onDisplayChange = () => relayout();
  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
  screen.on('display-metrics-changed', onDisplayChange);

  // 처음 실행이면 패널을 펼쳐서 보여줌
  if (cfg().items.length === 0) panelWin.once('ready-to-show', () => showPanel());
});

app.on('window-all-closed', (e) => e.preventDefault()); // 트레이 상주
app.on('before-quit', () => { app.isQuitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { store.flush(); } catch (_) { /* ignore */ }
});
