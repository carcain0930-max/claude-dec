'use strict';
// 설정/아이템을 userData/config.json 에 저장하는 간단한 저장소.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  version: 1,
  edge: 'right', // 'top' | 'bottom' | 'left' | 'right'
  offset: 0.5, // 가장자리 위에서의 위치 (0~1)
  displayId: null, // null = 주 모니터
  columns: 4,
  iconSize: 40,
  hideOnBlur: true,
  hideAfterLaunch: true,
  shortcut: 'Control+Alt+Space',
  launchAtLogin: false,
  handleImage: 'default', // 'default'(기본 캐릭터) | 'logo' | 'custom'
  handleImageFile: null, // custom 일 때 userData 안의 파일 이름
  handleSize: 56, // 접었을 때 아이콘 크기(px)
  items: [] // { id, name, type: 'file'|'folder'|'url', target, icon }
};

const EDGES = ['top', 'bottom', 'left', 'right'];
let file = null;
let data = null;
let saveTimer = null;

function sanitize(raw) {
  const d = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  if (!EDGES.includes(d.edge)) d.edge = DEFAULTS.edge;
  d.offset = Number.isFinite(d.offset) ? Math.min(1, Math.max(0, d.offset)) : 0.5;
  d.columns = Math.min(10, Math.max(1, parseInt(d.columns, 10) || DEFAULTS.columns));
  d.iconSize = Math.min(96, Math.max(24, parseInt(d.iconSize, 10) || DEFAULTS.iconSize));
  d.handleSize = Math.min(128, Math.max(32, parseInt(d.handleSize, 10) || DEFAULTS.handleSize));
  if (!['default', 'logo', 'custom'].includes(d.handleImage)) d.handleImage = 'default';
  if (d.handleImage === 'custom' && !d.handleImageFile) d.handleImage = 'default';
  d.items = Array.isArray(d.items)
    ? d.items.filter((it) => it && typeof it.target === 'string' && it.target && typeof it.id === 'string')
    : [];
  return d;
}

function load() {
  file = path.join(app.getPath('userData'), 'config.json');
  try {
    data = sanitize(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') {
      // 손상된 파일은 백업해 두고 기본값으로 시작
      try { fs.copyFileSync(file, file + '.broken'); } catch (_) { /* ignore */ }
    }
    data = sanitize(null);
  }
  return data;
}

function get() {
  return data || load();
}

function writeNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!data || !file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file); // 원자적 교체
}

function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { writeNow(); } catch (e) { console.error('config save failed', e); }
  }, 300);
}

function update(patch) {
  data = sanitize({ ...get(), ...patch });
  save();
  return data;
}

module.exports = { load, get, update, save, flush: writeNow, EDGES };
