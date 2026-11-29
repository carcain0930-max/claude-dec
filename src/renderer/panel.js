'use strict';
const panel = document.getElementById('panel');
const grid = document.getElementById('grid');
const hideArrow = document.getElementById('hide-arrow');

const GLYPHS = {
  folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  url: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>',
  add: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>'
};
// 숨김 버튼 화살표: 붙어 있는 가장자리 방향
const ARROWS = { left: 'M15 6l-6 6 6 6', right: 'M9 6l6 6-6 6', top: 'M6 15l6-6 6 6', bottom: 'M6 9l6 6 6-6' };

let state = null;
let renaming = null; // 이름 변경 중인 아이템 id
let pendingState = null;

function applyLayout(st) {
  const r = document.documentElement.style;
  r.setProperty('--gap', `${st.layout.gap}px`);
  r.setProperty('--pad', `${st.layout.pad}px`);
  r.setProperty('--header', `${st.layout.header}px`);
  r.setProperty('--tile-w', `${st.layout.tileW}px`);
  r.setProperty('--tile-h', `${st.layout.tileH}px`);
  r.setProperty('--icon', `${st.iconSize}px`);
  r.setProperty('--cols', String(Math.max(1, Math.min(st.columns, st.items.length + 1))));
  panel.className = `edge-${st.edge}`;
  hideArrow.setAttribute('d', ARROWS[st.edge] || ARROWS.right);
}

function iconNode(item) {
  if (item.icon) {
    const img = document.createElement('img');
    img.className = 'icon';
    img.src = item.icon;
    img.alt = '';
    img.draggable = false;
    return img;
  }
  const g = document.createElement('div');
  g.className = 'glyph';
  g.innerHTML = GLYPHS[item.type] || GLYPHS.file;
  return g;
}

function render() {
  if (!state) return;
  applyLayout(state);
  grid.replaceChildren();

  for (const item of state.items) {
    const tile = document.createElement('div');
    tile.className = 'tile';
    tile.tabIndex = 0;
    tile.draggable = true;
    tile.dataset.id = item.id;
    tile.title = `${item.name}\n${item.target}`;
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = item.name;
    tile.append(iconNode(item), label);
    grid.append(tile);
  }

  const add = document.createElement('div');
  add.className = 'tile add';
  add.tabIndex = 0;
  add.title = '앱/파일/폴더/웹사이트 추가\n(파일을 패널로 끌어다 놓아도 됩니다)';
  const g = document.createElement('div');
  g.className = 'glyph';
  g.innerHTML = GLYPHS.add;
  const l = document.createElement('div');
  l.className = 'label';
  l.textContent = '추가';
  add.append(g, l);
  grid.append(add);
}

function setState(st) {
  if (renaming) { pendingState = st; return; }
  state = st;
  render();
}

// ───────── 클릭/키보드 ─────────
grid.addEventListener('click', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile || renaming) return;
  if (tile.classList.contains('add')) deck.addMenu();
  else deck.launch(tile.dataset.id);
});

grid.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const tile = e.target.closest('.tile');
  if (tile && !tile.classList.contains('add')) deck.itemMenu(tile.dataset.id);
  else deck.addMenu();
});

grid.addEventListener('keydown', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile || renaming) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    tile.click();
  } else if (e.key === 'Delete' && !tile.classList.contains('add')) {
    deck.remove(tile.dataset.id);
  } else if (e.key === 'F2' && !tile.classList.contains('add')) {
    startRename(tile.dataset.id);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !renaming) deck.hidePanel();
});

document.getElementById('btn-add').addEventListener('click', () => deck.addMenu());
document.getElementById('btn-settings').addEventListener('click', () => deck.openSettings());
document.getElementById('btn-hide').addEventListener('click', () => deck.hidePanel());

// ───────── 이름 바꾸기 ─────────
function startRename(id) {
  const tile = grid.querySelector(`.tile[data-id="${CSS.escape(id)}"]`);
  const item = state && state.items.find((i) => i.id === id);
  if (!tile || !item) return;
  renaming = id;
  tile.draggable = false;
  const label = tile.querySelector('.label');
  const input = document.createElement('input');
  input.className = 'rename';
  input.value = item.name;
  input.maxLength = 60;
  label.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const value = input.value.trim();
    renaming = null;
    if (commit && value && value !== item.name) {
      item.name = value;
      deck.rename(id, value);
    }
    if (pendingState) { state = pendingState; pendingState = null; }
    render();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}
deck.onRename((id) => startRename(id));

// ───────── 순서 변경 (내부 드래그) ─────────
let dragId = null;

function clearDropMarks() {
  grid.querySelectorAll('.drop-before, .drop-after').forEach((t) => t.classList.remove('drop-before', 'drop-after'));
}

grid.addEventListener('dragstart', (e) => {
  const tile = e.target.closest('.tile');
  if (!tile || tile.classList.contains('add') || renaming) { e.preventDefault(); return; }
  dragId = tile.dataset.id;
  tile.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('application/x-quickdeck', dragId);
});

grid.addEventListener('dragend', () => {
  dragId = null;
  grid.querySelectorAll('.dragging').forEach((t) => t.classList.remove('dragging'));
  clearDropMarks();
});

function dropTarget(e) {
  const tile = e.target.closest('.tile');
  if (!tile || tile.dataset.id === dragId) return null;
  if (tile.classList.contains('add')) return { tile, id: null, after: false }; // 맨 끝
  const r = tile.getBoundingClientRect();
  return { tile, id: tile.dataset.id, after: e.clientX > r.left + r.width / 2 };
}

grid.addEventListener('dragover', (e) => {
  if (!dragId) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  clearDropMarks();
  const t = dropTarget(e);
  if (t) t.tile.classList.add(t.after ? 'drop-after' : 'drop-before');
});

grid.addEventListener('drop', (e) => {
  if (!dragId) return;
  e.preventDefault();
  e.stopPropagation();
  const t = dropTarget(e);
  clearDropMarks();
  if (!t) return;
  const ids = state.items.map((i) => i.id).filter((id) => id !== dragId);
  let idx = t.id === null ? ids.length : ids.indexOf(t.id) + (t.after ? 1 : 0);
  if (idx < 0) idx = ids.length;
  ids.splice(idx, 0, dragId);
  const map = new Map(state.items.map((i) => [i.id, i]));
  state.items = ids.map((id) => map.get(id));
  render();
  deck.reorder(ids);
});

// ───────── 외부 파일 드롭으로 추가 (바탕화면/탐색기 아이콘) ─────────
let fileDragDepth = 0;
let openedByDrag = false; // 핸들 위로 파일을 끌고 와서 펼쳐진 상태
let dragAwayTimer = null;
const isFileDrag = (e) => !dragId && e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');

function cancelDragAway() {
  if (dragAwayTimer) { clearTimeout(dragAwayTimer); dragAwayTimer = null; }
}

document.addEventListener('dragenter', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  cancelDragAway();
  fileDragDepth += 1;
  document.body.classList.add('file-over');
});
document.addEventListener('dragleave', (e) => {
  if (!isFileDrag(e)) return;
  fileDragDepth = Math.max(0, fileDragDepth - 1);
  if (fileDragDepth === 0) {
    document.body.classList.remove('file-over');
    // 끌고 와서 펼쳐졌는데 놓지 않고 나가면 다시 숨김
    if (openedByDrag) {
      cancelDragAway();
      dragAwayTimer = setTimeout(() => { openedByDrag = false; deck.hidePanel(); }, 900);
    }
  }
});
document.addEventListener('dragover', (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  cancelDragAway();
  fileDragDepth = 0;
  document.body.classList.remove('file-over');
  const paths = Array.from(e.dataTransfer.files).map((f) => deck.pathForFile(f)).filter(Boolean);
  if (paths.length) await deck.addPaths(paths);
  if (openedByDrag) {
    openedByDrag = false;
    deck.showPanel(); // 이제 포커스를 가져와서 바깥 클릭 시 숨김이 동작하도록
  }
});

// ───────── 슬라이드 애니메이션 ─────────
const OFFSETS = {
  left: 'translateX(-100%)', right: 'translateX(100%)', top: 'translateY(-100%)', bottom: 'translateY(100%)'
};
let anim = null;
deck.onAnimate(({ dir, edge, ms, byDrag }) => {
  if (anim) anim.cancel();
  if (dir === 'in') openedByDrag = !!byDrag;
  else { openedByDrag = false; cancelDragAway(); }
  const hidden = { transform: OFFSETS[edge] || OFFSETS.right, opacity: 0 };
  const shown = { transform: 'none', opacity: 1 };
  anim = panel.animate(dir === 'in' ? [hidden, shown] : [shown, hidden], {
    duration: ms, easing: dir === 'in' ? 'cubic-bezier(.2,.8,.2,1)' : 'ease-in', fill: 'forwards'
  });
  if (dir === 'in' && !byDrag) {
    const first = grid.querySelector('.tile');
    if (first) first.focus({ preventScroll: true });
  }
});

deck.getState().then(setState);
deck.onState(setState);
