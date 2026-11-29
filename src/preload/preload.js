'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);
const listen = (ch, cb) => {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};

contextBridge.exposeInMainWorld('deck', {
  // 공통
  getState: () => invoke('state:get'),
  onState: (cb) => listen('state', cb),

  // 패널
  showPanel: () => invoke('panel:show'),
  hidePanel: () => invoke('panel:hide'),
  openSettings: () => invoke('settings:open'),
  onAnimate: (cb) => listen('animate', cb),
  onRename: (cb) => listen('rename', cb),
  launch: (id) => invoke('items:launch', id),
  pickFiles: () => invoke('items:pick'),
  addMenu: () => invoke('panel:addMenu'),
  // 드래그&드롭된 File 객체 → 실제 경로 (Electron 32+ 에서 File.path 제거됨)
  addFiles: (files) => invoke('items:addPaths', Array.from(files || []).map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  itemMenu: (id) => invoke('items:menu', id),
  rename: (id, name) => invoke('items:rename', id, name),
  reorder: (ids) => invoke('items:reorder', ids),
  remove: (id) => invoke('items:remove', id),
  addUrl: (name, url) => invoke('items:addUrl', name, url),

  // 핸들
  handleMenu: () => invoke('handle:menu'),
  handleDrag: (x, y) => invoke('handle:drag', x, y),
  handleDragEnd: () => invoke('handle:dragEnd'),

  // 설정
  getDisplays: () => invoke('displays:get'),
  updateSettings: (patch) => invoke('settings:update', patch)
});
