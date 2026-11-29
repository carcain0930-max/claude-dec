'use strict';
const $ = (id) => document.getElementById(id);

let state = null;
let recording = false;

function toast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = `show${isError ? ' error' : ''}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.className = ''; }, 2600);
}

async function update(patch) {
  const res = await deck.updateSettings(patch);
  if (res && !res.ok) toast(res.error, true);
  return res;
}

async function loadDisplays() {
  const list = await deck.getDisplays();
  const sel = $('display');
  sel.replaceChildren();
  const def = new Option('주 모니터 (자동)', '');
  sel.append(def);
  for (const d of list) sel.append(new Option(d.label, String(d.id)));
}

function render(st) {
  state = st;
  document.querySelectorAll('#edge-picker button').forEach((b) => b.classList.toggle('active', b.dataset.edge === st.edge));
  if (document.activeElement !== $('offset')) $('offset').value = Math.round(st.offset * 100);
  $('display').value = st.displayId == null ? '' : String(st.displayId);
  if (document.activeElement !== $('columns')) $('columns').value = st.columns;
  $('iconSize').value = String(st.iconSize);
  if (!$('iconSize').value) $('iconSize').value = '40';
  // 접었을 때 아이콘
  const hp = $('handle-preview');
  if (hp.getAttribute('src') !== st.handle.src) hp.src = st.handle.src;
  hp.parentElement.classList.toggle('logo', st.handle.mode === 'logo');
  $('handle-default').classList.toggle('active', st.handle.mode === 'default');
  $('handle-logo').classList.toggle('active', st.handle.mode === 'logo');
  $('handle-pick').classList.toggle('active', st.handle.mode === 'custom');
  $('handleSize').value = String(st.handle.size);
  if (!$('handleSize').value) {
    $('handleSize').append(new Option(`사용자 지정 (${st.handle.size})`, String(st.handle.size)));
    $('handleSize').value = String(st.handle.size);
  }
  $('hideAfterLaunch').checked = st.hideAfterLaunch;
  $('hideOnBlur').checked = st.hideOnBlur;
  $('launchAtLogin').checked = st.launchAtLogin;
  if (!recording) $('shortcut').value = st.shortcut || '(없음)';

  const ul = $('items');
  ul.replaceChildren();
  $('count').textContent = `(${st.items.length})`;
  if (!st.items.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = '아직 등록된 항목이 없습니다. 패널의 + 버튼이나 드래그&드롭으로 추가하세요.';
    ul.append(li);
    return;
  }
  for (const it of st.items) {
    const li = document.createElement('li');
    let ic;
    if (it.icon) { ic = document.createElement('img'); ic.src = it.icon; ic.alt = ''; } else { ic = document.createElement('div'); ic.className = 'ph'; }
    const meta = document.createElement('div');
    meta.className = 'meta';
    const n = document.createElement('div'); n.className = 'name'; n.textContent = it.name;
    const p = document.createElement('div'); p.className = 'path'; p.textContent = it.target; p.title = it.target;
    meta.append(n, p);
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = '제거';
    del.addEventListener('click', () => deck.remove(it.id));
    li.append(ic, meta, del);
    ul.append(li);
  }
}

// ───────── 이벤트 ─────────
document.querySelectorAll('#edge-picker button').forEach((b) => {
  b.addEventListener('click', () => update({ edge: b.dataset.edge }));
});
$('offset').addEventListener('input', (e) => update({ offset: Number(e.target.value) / 100 }));
$('display').addEventListener('change', (e) => update({ displayId: e.target.value === '' ? null : Number(e.target.value) }));
$('columns').addEventListener('change', (e) => update({ columns: Number(e.target.value) }));
$('iconSize').addEventListener('change', (e) => update({ iconSize: Number(e.target.value) }));
['hideAfterLaunch', 'hideOnBlur', 'launchAtLogin'].forEach((k) => {
  $(k).addEventListener('change', (e) => update({ [k]: e.target.checked }));
});

// 접었을 때 아이콘
$('handle-pick').addEventListener('click', async () => {
  const res = await deck.pickHandleImage();
  if (res && res.ok) toast('아이콘 이미지를 변경했습니다.');
  else if (res && res.error) toast(res.error, true);
});
$('handle-default').addEventListener('click', () => update({ handleImage: 'default' }));
$('handle-logo').addEventListener('click', () => update({ handleImage: 'logo' }));
$('handleSize').addEventListener('change', (e) => update({ handleSize: Number(e.target.value) }));

// 단축키 녹화
const KEY_MAP = {
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/'
};
function keyFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
  return KEY_MAP[code] || null;
}

$('shortcut').addEventListener('click', () => {
  recording = true;
  $('shortcut').classList.add('recording');
  $('shortcut').value = '키 조합을 누르세요… (Esc 취소)';
});
$('shortcut').addEventListener('blur', () => {
  recording = false;
  $('shortcut').classList.remove('recording');
  if (state) $('shortcut').value = state.shortcut || '(없음)';
});
$('shortcut').addEventListener('keydown', async (e) => {
  if (!recording) return;
  e.preventDefault();
  if (e.key === 'Escape') { $('shortcut').blur(); return; }
  const key = keyFromCode(e.code);
  if (!key) return; // 수정자 키만 눌린 상태
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  if (!mods.length && !/^F\d+$/.test(key)) { toast('Ctrl/Alt/Shift 중 하나 이상과 함께 눌러 주세요.', true); return; }
  const accel = [...mods, key].join('+');
  recording = false;
  $('shortcut').classList.remove('recording');
  const res = await update({ shortcut: accel });
  if (res && res.ok) toast(`단축키: ${accel}`);
  $('shortcut').blur();
});
$('shortcut-clear').addEventListener('click', async (e) => {
  e.preventDefault();
  const res = await update({ shortcut: '' });
  if (res && res.ok) toast('단축키를 해제했습니다.');
});

// URL 추가
$('url-add').addEventListener('click', async () => {
  const res = await deck.addUrl($('url-name').value, $('url-value').value);
  if (res && res.ok) {
    $('url-name').value = '';
    $('url-value').value = '';
    toast('추가했습니다.');
  } else if (res) {
    toast(res.error, true);
  }
});
$('url-value').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('url-add').click(); });

(async () => {
  await loadDisplays();
  render(await deck.getState());
  deck.onState(render);
})();
