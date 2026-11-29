'use strict';
const el = document.getElementById('handle');
const DRAG_THRESHOLD = 5;

const img = el.querySelector('img');

function applyState(st) {
  const dragging = el.classList.contains('dragging');
  el.className = `edge-${st.edge} mode-${st.handle.mode === 'logo' ? 'logo' : 'image'}${dragging ? ' dragging' : ''}`;
  if (img.getAttribute('src') !== st.handle.src) img.src = st.handle.src;
}

window.deck.getState().then(applyState);
window.deck.onState(applyState);

let down = null;
let dragging = false;

el.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  down = { x: e.screenX, y: e.screenY };
  dragging = false;
  el.setPointerCapture(e.pointerId);
});

el.addEventListener('pointermove', (e) => {
  if (!down) return;
  if (!dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > DRAG_THRESHOLD) {
    dragging = true;
    el.classList.add('dragging');
  }
  if (dragging) window.deck.handleDrag(e.screenX, e.screenY);
});

function finish(e, cancelled) {
  if (!down) return;
  if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
  if (dragging) {
    window.deck.handleDragEnd();
  } else if (!cancelled) {
    window.deck.showPanel();
  }
  el.classList.remove('dragging');
  down = null;
  dragging = false;
}

el.addEventListener('pointerup', (e) => finish(e, false));
el.addEventListener('pointercancel', (e) => finish(e, true));

el.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.deck.handleMenu();
});

// ───────── 바탕화면 아이콘을 핸들 위로 끌고 오면 패널을 펼침 ─────────
const isFileDrag = (e) => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');

document.addEventListener('dragenter', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  el.classList.add('dragging');
  window.deck.showPanel({ inactive: true });
});
document.addEventListener('dragover', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', () => el.classList.remove('dragging'));
// 패널이 뜨기 전에 핸들에 바로 놓은 경우
document.addEventListener('drop', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  el.classList.remove('dragging');
  const paths = Array.from(e.dataTransfer.files).map((f) => window.deck.pathForFile(f)).filter(Boolean);
  if (paths.length) window.deck.addPaths(paths);
});
