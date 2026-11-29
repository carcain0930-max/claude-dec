'use strict';
const el = document.getElementById('handle');
const DRAG_THRESHOLD = 5;

function applyState(st) {
  el.className = `edge-${st.edge}`;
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
