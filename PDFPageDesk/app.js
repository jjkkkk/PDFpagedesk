'use strict';
const $ = id => document.getElementById(id);
const pages = $('pages');
const status = message => { $('status').textContent = message; };
const uid = () => crypto.randomUUID();
const rowsFor = (file, indices) => indices.map(page => ({
  key: file.key, name: file.name, page, id: uid(), rotation: 0, a4: false
}));
const all = count => Array.from({length: count}, (_, index) => index);
let rows = [], selected = new Set(), current, anchor, zoom = 1;
let layout = 'one', fit = 'page', tabs = [], activeTab;
let searchRequest = 0, matches = [], matchIndex = -1, searchedRows;
let previewUrls = [];
let undo = [], redo = [], dragIds, busy = false, pending, exportRows, savedUrl;
let write = Promise.resolve(), previewVersion = 0;
let panelWidth = null, thumbSize = 104;
let inputPosition = 0, replaceIds = null, openInTabs = false;

const windowId = location.hash.slice(1) || 'main';
const transfers = new Map();

async function detach(tab) {
  if (busy) return;
  stashTab();
  const id = uid();
  const child = window.open(location.pathname + '#' + id, '_blank', 'popup,width=1050,height=800');
  if (!child) return status('팝업을 허용한 후 다시 시도하세요.');
  busy = true;
  transfers.set(id, {tab: structuredClone(tab), child});
  const timer = setInterval(() => {
    if (child.closed || !transfers.has(id)) {
      clearInterval(timer);
      transfers.delete(id);
      busy = false;
    }
  }, 200);
}
window.claimTab = (id, child) => {
  const transfer = transfers.get(id);
  if (transfer?.child === child) return transfer.tab;
};
window.finishTransfer = (id, child) => {
  const transfer = transfers.get(id);
  if (transfer?.child !== child) return;
  tabs = tabs.filter(tab => tab.id !== transfer.tab.id);
  if (!tabs.length) tabs.push(makeTab());
  if (activeTab === transfer.tab.id) activateTab(tabs[0]);
  else renderTabs();
  transfers.delete(id);
  busy = false;
  persist();
};

function enableTabDrag(button, tab) {
  let start;
  let suppressClick = false;
  button.onpointerdown = event => {
    if (event.button || busy) return;
    suppressClick = false;
    start = [event.clientX, event.clientY];
    button.setPointerCapture(event.pointerId);
  };
  button.onpointercancel = () => { start = null; };
  button.onpointerup = event => {
    if (!start) return;
    const distance = Math.hypot(event.clientX - start[0], event.clientY - start[1]);
    start = null;
    if (distance < 8 || busy) return;
    suppressClick = true;
    const strip = $('tabs').getBoundingClientRect();
    if (event.clientY < strip.top - 10 || event.clientY > strip.bottom + 10 ||
        event.clientX < strip.left || event.clientX > strip.right) return detach(tab);
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.tab');
    const index = target ? [...$('tabs').children].indexOf(target) : tabs.length - 1;
    tabs.splice(tabs.indexOf(tab), 1);
    tabs.splice(index, 0, tab);
    renderTabs();
    persist();
  };
  button.addEventListener('click', event => {
    if (suppressClick) event.stopImmediatePropagation();
  }, true);
}

async function api(command, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST', body: payload instanceof Blob ? payload : JSON.stringify(payload)
  };
  options.headers = {'X-Desk-Window': windowId};
  const response = await fetch(location.pathname + '/' + command, options);
  if (!response.ok) throw new Error((await response.json()).error);
  return response;
}
function makeTab(name = '새 작업', fileRows = [], sourcePath, originalKey) {
  return {id: uid(), name, rows: fileRows, sourcePath, originalKey, savedRows: fileRows, current: fileRows[0]?.id,
    layout: 'one', fit: 'page', zoom: 1, selected: new Set(), undo: [], redo: [], scroll: 0};
}
function stashTab() {
  const tab = tabs.find(item => item.id === activeTab);
  if (!tab) return;
  Object.assign(tab, {rows, current, anchor, selected, undo, redo, layout, fit, zoom, scroll: pages.scrollTop});
}
function activateTab(tab) {
  hideSearch();
  stashTab();
  ({id: activeTab, rows, current, anchor, selected, undo, redo, layout, fit, zoom} = tab);
  $('layout').value = layout;
  $('fit').value = fit;
  normalize();
  renderTabs();
  render();
  pages.scrollTop = tab.scroll;
  $('canvas').scrollTo(0, 0);
}
function updateTitle() {
  const tab = tabs.find(item => item.id === activeTab);
  const filename = tab && tab.name !== '새 작업' ? tab.name : '';
  document.title = filename ? filename + ' — PDF 페이지 데스크' : 'PDF 페이지 데스크';
  $('documentName').textContent = filename;
  $('documentName').title = tab?.sourcePath || filename;
}
function renderTabs() {
  updateTitle();
  $('tabs').replaceChildren(...tabs.map(tab => {
    const box = document.createElement('div');
    box.className = 'tab';
    const button = document.createElement('button');
    button.className = 'tab-name';
    button.textContent = button.title = tab.name;
    button.setAttribute('aria-current', String(tab.id === activeTab));
    button.onclick = () => {
      if (busy || tab.id === activeTab) return;
      activateTab(tab);
      persist();
    };
    const close = document.createElement('button');
    close.className = 'tab-close';
    close.textContent = '×';
    close.setAttribute('aria-label', tab.name + ' 닫기');
    close.onclick = () => {
      if (busy) return;
      stashTab();
      if (tab.edited && !confirm('이 탭을 닫으면 자동 복구 목록에서 제거됩니다. 닫을까요?')) return;
      const position = tabs.indexOf(tab);
      tabs.splice(position, 1);
      if (!tabs.length) tabs.push(makeTab());
      if (activeTab === tab.id) activateTab(tabs[Math.min(position, tabs.length - 1)]);
      else renderTabs();
      persist();
    };
    enableTabDrag(button, tab);
    const separate = document.createElement('button');
    separate.className = 'tab-separate';
    separate.textContent = '↗';
    separate.title = separate.ariaLabel = tab.name + ' 새 창으로 분리';
    separate.onclick = () => detach(tab);
    box.append(button, separate, close);
    return box;
  }));
  $('tabs').querySelector('[aria-current="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
}
function persist() {
  stashTab();
  const payload = {activeTab, panelWidth, thumbSize, tabs: tabs.map(({id, name, rows, sourcePath, originalKey, current, layout, fit, zoom, edited}) =>
    ({id, name, rows, sourcePath, originalKey, current, layout, fit, zoom, edited}))};
  const snapshot = JSON.stringify(payload);
  write = write.catch(() => {}).then(() => api('state', JSON.parse(snapshot)))
    .then(() => status('작업 자동 저장됨'))
    .catch(error => { status('자동 저장 실패 · ' + error.message); throw error; });
  write.catch(() => {});
  return write;
}
function commit(next, selection = selected) {
  undo.push(rows);
  if (undo.length > 60) undo.shift();
  redo = [];
  rows = next;
  markEdited();
  selected = new Set(selection);
  normalize();
  persist();
  render();
}
function normalize() {
  const ids = new Set(rows.map(row => row.id));
  selected = new Set([...selected].filter(id => ids.has(id)));
  if (!ids.has(current)) current = rows.find(row => selected.has(row.id))?.id ?? rows[0]?.id;
  if (!selected.size && current) selected.add(current);
  if (!ids.has(anchor)) anchor = current;
}
function markEdited() {
  const tab = tabs.find(item => item.id === activeTab);
  tab.edited = rows !== tab.savedRows;
}
function applyHistory(from, to) {
  if (!from.length || busy) return;
  to.push(rows);
  rows = from.pop();
  markEdited();
  normalize();
  persist();
  render();
}
const thumbCache = new Map();
function setThumbnail(image, row) {
  const key = [row.key, row.page, row.rotation, row.a4].join('/');
  if (!thumbCache.has(key)) {
    const task = api('preview', {row, thumb: true})
      .then(response => response.blob());
    thumbCache.set(key, task);
    task.catch(() => thumbCache.delete(key));
    if (thumbCache.size > 240) thumbCache.delete(thumbCache.keys().next().value);
  }
  thumbCache.get(key).then(blob => {
    if (!image.isConnected) return;
    const url = URL.createObjectURL(blob);
    image.onload = image.onerror = () => URL.revokeObjectURL(url);
    image.src = url;
  }).catch(() => { image.alt = '미리보기 오류'; });
}
const observer = new IntersectionObserver(entries => {
  for (const {target, isIntersecting} of entries) {
    if (!isIntersecting) continue;
    observer.unobserve(target);
    setThumbnail(target, target.row);
  }
}, {root: pages, rootMargin: '180px'});
function updateSelection() {
  for (const card of pages.querySelectorAll('.card')) {
    card.setAttribute('aria-selected', String(selected.has(card.dataset.id)));
  }
  $('count').textContent = rows.length + '쪽';
  $('selection').textContent = selected.size ? selected.size + '쪽 선택' : '';
  const tab = tabs.find(item => item.id === activeTab);
  $('clearPages').disabled = busy || !rows.length;
  $('save').disabled = busy || !rows.length;
  $('save').textContent = tab?.originalKey ? '저장' : 'PDF 저장';
  $('saveCopy').disabled = $('print').disabled = busy || !rows.length;
  $('undo').disabled = busy || !undo.length;
  $('redo').disabled = busy || !redo.length;
  $('new').disabled = busy;
  $('merge').disabled = $('add').disabled = $('open').disabled = busy;
  document.querySelectorAll('[data-edit]').forEach(button => {
    button.disabled = busy || !selected.size;
  });
  const index = rows.findIndex(row => row.id === current);
  const step = layout === 'two' ? 2 : 1;
  const start = index - index % step;
  $('prev').disabled = index < step;
  $('next').disabled = index < 0 || start + step >= rows.length;
  $('zoomIn').disabled = $('zoomOut').disabled = index < 0;
}
function choose(index, event = {}) {
  if (!rows[index]) return;
  current = rows[index].id;
  if (event.shiftKey) {
    const start = Math.max(0, rows.findIndex(row => row.id === anchor));
    selected = new Set(rows.slice(Math.min(index, start), Math.max(index, start) + 1).map(row => row.id));
  } else if (event.ctrlKey || event.metaKey) {
    if (selected.has(current)) selected.delete(current);
    else selected.add(current);
    anchor = current;
  } else {
    selected = new Set([current]);
    anchor = current;
  }
  updateSelection();
  showPage();
  persist();
}
function clearDrop() {
  pages.querySelectorAll('.active,.before,.after').forEach(el => {
    el.classList.remove('active', 'before', 'after');
    if (el.classList.contains('slot')) el.textContent = el.dataset.label;
  });
}
function isFile(event) {
  return Array.from(event.dataTransfer.types).includes('Files');
}
function accepts(event) {
  return !busy && (dragIds || isFile(event) || event.dataTransfer.types.includes(pageType));
}
function dropLabel(index, event) {
  const place = index === 0 ? '맨 앞' : index === rows.length ? '맨 뒤' : index + '쪽 뒤';
  return place + (isFile(event) ? '에 PDF 삽입' : dragIds ? '으로 이동' : '에 복사');
}
function move(ids, index) {
  const moving = rows.filter(row => ids.has(row.id));
  const before = rows.slice(0, index).filter(row => !ids.has(row.id));
  const after = rows.slice(index).filter(row => !ids.has(row.id));
  const result = [...before, ...moving, ...after];
  if (result.some((row, position) => row !== rows[position])) commit(result, ids);
}
function drop(event, index) {
  event.preventDefault();
  event.stopPropagation();
  clearDrop();
  $('canvas').classList.remove('dragging');
  if (busy) return;
  if (event.dataTransfer.files.length) importFiles([...event.dataTransfer.files], index);
  else if (dragIds) move(dragIds, index);
  else pastePages(event.dataTransfer, index);
  dragIds = null;
}
function slot(index, label = '') {
  const el = document.createElement('div');
  el.className = 'slot' + (rows.length ? '' : ' empty');
  el.textContent = el.dataset.label = label;
  el.ondragover = event => {
    if (!accepts(event)) return;
    event.preventDefault();
    clearDrop();
    el.classList.add('active');
    el.textContent = dropLabel(index, event);
  };
  el.ondragleave = clearDrop;
  el.ondrop = event => drop(event, index);
  return el;
}
function render() {
  observer.disconnect();
  const top = pages.scrollTop;
  const grid = $('grid').getAttribute('aria-pressed') === 'true';
  const content = document.createDocumentFragment();
  content.append(slot(0, rows.length ? '' : 'PDF를 끌어 놓으세요'));
  rows.forEach((row, index) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.id = row.id;
    card.setAttribute('role', 'option');
    card.draggable = true;
    card.tabIndex = 0;
    const number = document.createElement('strong');
    number.textContent = (index + 1) + '쪽' + (row.a4 ? ' · A4' : '');
    const img = new Image();
    img.alt = ''; img.draggable = false; img.row = row;
    observer.observe(img);
    const detail = document.createElement('small');
    detail.textContent = row.name + ' · ' + (row.page + 1) + '쪽';
    card.title = detail.textContent;
    card.append(number, img, detail);
    card.onclick = event => choose(index, event);
    card.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        choose(index, event);
      }
    };
    card.ondragstart = event => {
      if (busy) return event.preventDefault();
      if (!selected.has(row.id)) choose(index);
      dragIds = new Set(selected);
      event.dataTransfer.effectAllowed = 'copyMove';
      copyPages(event.dataTransfer);
      
    };
    card.ondragend = () => { dragIds = null; clearDrop(); };
    const side = event => {
      const bounds = card.getBoundingClientRect();
      return grid ? event.clientX >= bounds.left + bounds.width / 2
        : event.clientY >= bounds.top + bounds.height / 2;
    };
    card.ondragover = event => {
      if (!accepts(event)) return;
      event.preventDefault();
      const after = side(event);
      clearDrop();
      card.classList.add(after ? 'after' : 'before');
      card.dataset.drop = dropLabel(index + Number(after), event);
    };
    card.ondragleave = clearDrop;
    card.ondrop = event => drop(event, index + Number(side(event)));
    content.append(card);
    if (!grid || index === rows.length - 1) content.append(slot(index + 1));
  });
  pages.replaceChildren(content);
  pages.scrollTop = top;
  updateSelection();
  showPage();
}
function resizePreview() {
  const images = [...$('spread').querySelectorAll('img')].filter(image => image.naturalWidth);
  if (!images.length) return;
  const canvas = $('canvas');
  const style = getComputedStyle(canvas);
  const width = Math.max(1, canvas.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    - (images.length - 1) * 12);
  const height = Math.max(1, canvas.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
  const maxHeight = Math.max(...images.map(image => image.pageHeight));
  const totalWidth = images.reduce((total, image) => total + image.pageWidth, 0);
  const scale = fit === 'width' ? width / totalWidth : fit === 'height' ? height / maxHeight
    : Math.min(width / totalWidth, height / maxHeight);
  for (const image of images) image.style.width = Math.max(1, Math.floor(image.pageWidth * scale * zoom)) + 'px';
}
async function showPage() {
  const request = ++previewVersion;
  const index = rows.findIndex(row => row.id === current);
  $('jump').max = rows.length;
  $('jump').value = index >= 0 ? index + 1 : '';
  const spread = $('spread');
  spread.hidden = true;
  spread.replaceChildren();
  previewUrls.forEach(url => URL.revokeObjectURL(url));
  previewUrls = [];
  $('empty').hidden = index >= 0;
  if (index < 0) {
    $('caption').textContent = '미리보기';
    return;
  }
  const step = layout === 'two' ? 2 : 1;
  const start = index - index % step;
  const visible = rows.slice(start, start + step);
  const last = start + visible.length;
  const label = visible.length === 2 ? (start + 1) + '–' + last : String(start + 1);
  $('caption').textContent = label + ' / ' + rows.length + '쪽';
  $('canvas').scrollTo(0, 0);
  try {
    const previews = await Promise.all(visible.map(async row => {
      const response = await api('preview', {row, thumb: false});
      return {blob: await response.blob(), width: Number(response.headers.get('X-Page-Width')),
        height: Number(response.headers.get('X-Page-Height'))};
    }));
    if (request !== previewVersion) return;
    previewUrls = previews.map(preview => URL.createObjectURL(preview.blob));
    const images = previewUrls.map((url, offset) => {
      const image = new Image();
      image.draggable = false;
      image.alt = (start + offset + 1) + '쪽';
      image.pageWidth = previews[offset].width;
      image.pageHeight = previews[offset].height;
      image.src = url;
      return image;
    });
    await Promise.all(images.map(image => image.decode()));
    if (request !== previewVersion) return;
    spread.append(...images);
    spread.hidden = false;
    resizePreview();
    if (request === landAtBottom) canvas.scrollTop = canvas.scrollHeight;
  } catch (error) {
    if (request === previewVersion) status('미리보기 실패 · ' + error.message);
  }
}
function parseRange(value, count) {
  if (!value.trim()) return all(count);
  const result = new Set();
  for (const part of value.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) throw new Error('페이지 범위를 2–4, 7처럼 적어 주세요.');
    const start = Number(match[1]);
    const end = Number(match[2] ?? start);
    if (start < 1 || end > count || start > end) throw new Error('페이지 범위를 확인해 주세요.');
    for (let i = start; i <= end; i++) result.add(i - 1);
  }
  return [...result].sort((a, b) => a - b);
}
function updateFileActions() {
  const any = pending.files.some(file => file.checked);
  for (const id of ['firstFiles', 'lastFiles', 'deleteFiles']) $(id).disabled = !any;
  $('clearFiles').disabled = !pending.files.length;
  $('restoreFiles').disabled = !pending.history.length;
  $('insert').disabled = pending.merging && pending.files.length < 2;
}
function changeFiles(next) {
  if (next.every((file, i) => file === pending.files[i]) && next.length === pending.files.length) return;
  pending.history.push(pending.files.map(file => ({...file})));
  if (pending.history.length > 60) pending.history.shift();
  pending.files = next;
  renderSources();
}
function moveFiles(index) {
  const files = pending.files;
  const rest = file => !file.checked;
  changeFiles([...files.slice(0,index).filter(rest), ...files.filter(file => file.checked),
    ...files.slice(index).filter(rest)]);
  $('sources').querySelector('input:checked')?.closest('.source').scrollIntoView({block:'nearest'});
}
$('firstFiles').onclick = () => moveFiles(0);
$('lastFiles').onclick = () => moveFiles(pending.files.length);
$('restoreFiles').onclick = () => {
  if (!pending.history.length) return;
  pending.files = pending.history.pop();
  renderSources();
};
$('importDialog').addEventListener('keydown', event => {
  if (pending.merging && event.ctrlKey && event.key.toLowerCase() === 'z' && event.target.type !== 'text') {
    event.preventDefault();
    $('restoreFiles').click();
  }
});
function deleteFiles(whole) {
  const next = whole ? [] : pending.files.filter(file => !file.checked);
  if (!next.length && !confirm('합치기 목록을 모두 비울까요? 원본 파일은 유지됩니다.')) return;
  changeFiles(next);
}
$('clearFiles').onclick = () => deleteFiles(true);
$('deleteFiles').onclick = () => deleteFiles(false);
function renderSources() {
  $('fileActions').hidden = !pending.merging;
  updateFileActions();
  if (!pending.files.length) {
    $('sources').textContent = '목록이 비었습니다. 실행 취소로 복원할 수 있습니다.';
    return;
  }
  $('sources').replaceChildren();
  pending.files.forEach((file, index) => {
    const block = document.createElement('div');
    block.className = 'source';
    const top = document.createElement('div');
    top.className = 'tools';
    const title = document.createElement('strong');
    title.textContent = (index + 1) + '. ' + file.name + ' · ' + file.count + '쪽';
    const controls = document.createElement('div');
    controls.className = 'tools';
    for (const [offset, label, name] of [[-1, '↑', '파일 위로'], [1, '↓', '파일 아래로']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.setAttribute('aria-label', name);
      button.disabled = !pending.files[index + offset];
      button.onclick = () => {
        const next = pending.files.slice();
        [next[index], next[index + offset]] = [next[index + offset], file];
        changeFiles(next);
      };
      controls.append(button);
    }
    if (pending.merging) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = !!file.checked;
      check.setAttribute('aria-label', file.name + ' 선택');
      check.onchange = () => {
        file.checked = check.checked;
        updateFileActions();
      };
      title.draggable = true;
      title.title = '끌어서 파일 순서 변경';
      title.prepend('⠿ ');
      top.append(check);
      title.ondragstart = event => {
        if (!file.checked) {
          pending.files.forEach(item => { item.checked = item === file; });
          $('sources').querySelectorAll('[type=checkbox]').forEach((box,i) => { box.checked = i === index; });
          updateFileActions();
        }
        event.dataTransfer.setData('application/x-desk-merge', file.key);
        event.dataTransfer.effectAllowed = 'move';
      };
      const after = event => event.clientY > block.getBoundingClientRect().top + block.offsetHeight / 2;
      block.ondragover = event => {
        if (!event.dataTransfer.types.includes('application/x-desk-merge')) return;
        event.preventDefault();
        block.className = 'source ' + (after(event) ? 'after' : 'before');
      };
      block.ondragleave = () => { block.className = 'source'; };
      block.ondrop = event => {
        event.stopPropagation();
        event.preventDefault();
        block.className = 'source';
        const key = event.dataTransfer.getData('application/x-desk-merge');
        if (pending.files.some(item => item.key === key && item.checked)) moveFiles(index + Number(after(event)));
      };
    }
    top.append(title, controls);
    const label = document.createElement('label');
    label.textContent = '가져올 페이지';
    const range = document.createElement('input');
    range.placeholder = '비워 두면 전체 · 예: 2–4, 7';
    range.value = file.range;
    range.oninput = () => {
      file.range = range.value;
      file.emptySelection = false;
      stopPicking?.();
    };
    label.append(range);
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.textContent = '썸네일로 선택';
    let stopPicking;
    pick.onclick = () => {
      if (stopPicking) {
        stopPicking();
        return;
      }
      const tray = document.createElement('div');
      tray.className = 'picker';
      let indices = new Set();
      if (range.value.trim()) {
        try { indices = new Set(parseRange(range.value, file.count)); }
        catch (error) { status(error.message); }
      }
      const thumbnails = [];
      for (const page of all(file.count)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pick';
        button.setAttribute('aria-pressed', String(indices.has(page)));
        const image = new Image();
        image.alt = '';
        image.row = {key: file.key, page, rotation: 0};
        button.append(image, (page + 1) + '쪽');
        button.onclick = () => {
          const marked = button.getAttribute('aria-pressed') === 'true';
          if (marked) indices.delete(page);
          else indices.add(page);
          button.setAttribute('aria-pressed', String(!marked));
          range.value = file.range = [...indices].sort((a, b) => a - b).map(i => i + 1).join(', ');
          file.emptySelection = !indices.size;
        };
        thumbnails.push(image);
        tray.append(button);
      }
      block.append(tray);
      const lazy = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          lazy.unobserve(entry.target);
          setThumbnail(entry.target, entry.target.row);
        }
      }, {root: tray});
      thumbnails.forEach(image => lazy.observe(image));
      stopPicking = () => {
        tray.remove();
        lazy.disconnect();
        stopPicking = null;
      };
      $('importDialog').addEventListener('close', () => lazy.disconnect(), {once: true});
    };
    block.append(top, label, pick);
    $('sources').append(block);
  });
}
$('merge').onclick = () => $('mergeFiles').click();
$('mergeFiles').onchange = event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (files.length < 2) return alert('합칠 PDF를 두 개 이상 선택하세요.');
  importFiles(files, 0, null, true);
};
async function importFiles(files, position, replacing = null, merging = false) {
  if (busy || !files.length) return;
  busy = true;
  updateSelection();
  const imported = [], failed = [];
  try {
    for (const file of files) {
      status(file.name + ' 여는 중…');
      try {
        const info = await (await api('import', file)).json();
        imported.push({...info, name: file.name, range: ''});
      } catch (error) {
        failed.push(file.name + ' · ' + error.message);
      }
    }
    if (failed.length) alert(failed.join('\n'));
    if (!imported.length || (merging && imported.length < 2)) return;
    pending = {files: imported, position, replacing, merging, history: []};
    $('insert').disabled = false;
    $('insert').textContent = merging ? '합치기 미리보기' : '삽입';
    if (!merging && imported.every(file => file.count === 1)) {
      $('insert').click();
      return;
    }
    $('importTitle').textContent = merging ? 'PDF 합치기' : replacing ? '페이지 교체' : 'PDF 삽입';
    $('importWhere').textContent = merging
      ? '파일명을 끌거나 체크한 파일을 이동하세요. 파일별로 범위를 입력하세요. 빈칸은 전체 페이지입니다. 새 탭에서 결과를 확인한 뒤 PDF 저장을 누르세요.'
      : replacing ? replacing.size + '쪽 교체'
      : (position === 0 ? '맨 앞' : position === rows.length ? '맨 뒤' : position + '쪽 뒤') + '에 삽입';
    renderSources();
    $('importDialog').showModal();
  } finally {
    busy = false;
    updateSelection();
    status(failed.length ? failed.length + '개 파일을 열 수 없습니다.' : '');
  }
}
$('insert').onclick = () => {
  try {
    const {files, replacing, position} = pending;
    const added = files.flatMap(file => {
      if (file.emptySelection && !file.range.trim()) return [];
      return rowsFor(file, parseRange(file.range, file.count));
    });
    if (!added.length) throw new Error('가져올 페이지를 선택하세요.');
    if (pending.merging) {
      if (new Set(added.map(row => row.key)).size < 2) {
        throw new Error('두 개 이상의 PDF에서 페이지를 선택하세요.');
      }
      const tab = makeTab('합친 문서.pdf', added);
      tab.edited = true;
      tab.savedRows = undefined;
      tabs.push(tab);
      $('importDialog').close();
      activateTab(tab);
      persist();
      return;
    }
    const after = rows.slice(position).filter(row => !replacing?.has(row.id));
    current = anchor = added[0].id;
    commit([...rows.slice(0, position), ...added, ...after], added.map(row => row.id));
    if ($('importDialog').open) $('importDialog').close();
    pages.querySelector('[aria-selected="true"]')?.scrollIntoView({block: 'nearest'});
  } catch (error) { alert(error.message); }
};
$('sort').onclick = () => {
  changeFiles([...pending.files].sort((a, b) => a.name.localeCompare(b.name, 'ko', {numeric: true})));
};
function pickFiles(position, replacing = null, separate = false) {
  openInTabs = separate;
  inputPosition = position;
  replaceIds = replacing;
  $('input').click();
}
$('input').onchange = event => {
  const files = [...event.target.files];
  if (openInTabs) openTabs(files);
  else importFiles(files, inputPosition, replaceIds);
  event.target.value = '';
};
$('add').onclick = () => pickFiles(rows.length);
$('open').onclick = $('browse').onclick = async () => {
  if (busy) return;
  busy = true;
  updateSelection();
  try {
    const request = await (await api('choose-pdf', {})).json();
    if (request.unavailable) pickFiles(0, null, true);
    else {
      addFileTabs(request.files);
      if (request.errors.length) alert(request.errors.join('\n'));
    }
  } catch (error) { status('PDF 열기 실패 · ' + error.message); }
  finally { busy = false; updateSelection(); }
};
function addFileTabs(files) {
  stashTab();
  let next;
  for (const file of files) {
    next = file.sourcePath && tabs.find(tab => tab.originalKey && tab.sourcePath === file.sourcePath);
    if (next) continue;
    next = makeTab(file.name, rowsFor(file, all(file.count)), file.sourcePath, file.sourcePath && file.key);
    const blank = tabs.findIndex(tab => !tab.sourcePath && tab.name === '새 작업' && !tab.rows.length && !tab.edited);
    if (blank >= 0) tabs.splice(blank, 1, next);
    else tabs.push(next);
  }
  if (next) {
    activateTab(next);
    persist();
  }
}
async function openTabs(files) {
  if (busy || !files.length) return;
  busy = true;
  updateSelection();
  const imported = [], failed = [];
  try {
    for (const file of files) {
      status(file.name + ' 여는 중…');
      try {
        const info = await (await api('import', file)).json();
        imported.push({...info, name: file.name});
      } catch (error) { failed.push(file.name + ' · ' + error.message); }
    }
    addFileTabs(imported);
    if (failed.length) alert(failed.join('\n'));
  } finally {
    busy = false;
    updateSelection();
  }
}
let incoming;
async function receiveFiles() {
  if (!busy && !document.querySelector('dialog[open]')) {
    try {
      if (!incoming) incoming = await (await api('open-requests', {})).json();
      if (incoming && !busy && !document.querySelector('dialog[open]')) {
        const {files, errors} = incoming;
        incoming = null;
        addFileTabs(files);
        if (errors.length) alert(errors.join('\n'));
      }
    } catch (error) { status('파일 열기 실패 · ' + error.message); }
  }
  setTimeout(receiveFiles, 1000);
}
$('replace').onclick = () => pickFiles(rows.findIndex(row => selected.has(row.id)), new Set(selected));
function moveSelectedPages(index) {
  move(selected, index);
  pages.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});
}
$('front').onclick = () => moveSelectedPages(0);
$('back').onclick = () => moveSelectedPages(rows.length);
$('clearPages').onclick = () => {
  if (rows.length && confirm('현재 탭의 모든 페이지를 삭제할까요? 실행 취소로 복원할 수 있습니다.')) commit([], []);
};
$('remove').onclick = () => {
  if (selected.size === rows.length) return $('clearPages').click();
  if (selected.size) {
    const next = rows.filter(row => !selected.has(row.id));
    const position = rows.findIndex(row => row.id === current);
    current = next[Math.min(Math.max(position, 0), next.length - 1)]?.id;
    commit(next, []);
  }
};
for (const [id, degrees] of [['left', 270], ['right', 90]]) {
  $(id).onclick = () => commit(rows.map(row => selected.has(row.id)
    ? {...row, rotation: (row.rotation + degrees) % 360} : row));
}
$('a4').onclick = () => {
  const enable = rows.some(row => selected.has(row.id) && !row.a4);
  commit(rows.map(row => selected.has(row.id) ? {...row, a4: enable} : row));
};
$('undo').onclick = () => applyHistory(undo, redo);
$('redo').onclick = () => applyHistory(redo, undo);
function turnPage(direction) {
  const index = rows.findIndex(row => row.id === current);
  if (index < 0) return;
  const step = layout === 'two' ? 2 : 1;
  const target = index - index % step + direction * step;
  if (!rows[target]) return;
  choose(target);
  pages.querySelector('[aria-selected="true"]')?.scrollIntoView({block: 'nearest'});
}
$('prev').onclick = () => turnPage(-1);
$('next').onclick = () => turnPage(1);
$('layout').onchange = () => {
  layout = $('layout').value;
  updateSelection();
  showPage();
  persist();
};
$('fit').onchange = () => {
  fit = $('fit').value;
  zoom = 1;
  $('canvas').scrollTo(0, 0);
  resizePreview();
  persist();
};
$('zoomIn').onclick = () => { zoom = Math.min(4, zoom * 1.25); resizePreview(); persist(); };
$('zoomOut').onclick = () => { zoom = Math.max(.35, zoom / 1.25); resizePreview(); persist(); };
function applyPanel() {
  const workspace = document.querySelector('.workspace');
  if (panelWidth !== null) workspace.style.setProperty('--panel-width', panelWidth + 'px');
  workspace.style.setProperty('--thumb-height', thumbSize + 'px');
  $('thumbSize').value = thumbSize;
}
$('thumbSize').oninput = () => { thumbSize = Number($('thumbSize').value); applyPanel(); };
$('thumbSize').onchange = () => persist();
const splitter = $('splitter');
const canvas = $('canvas');
function adjustPanel(width) {
  panelWidth = Math.round(Math.max(125, Math.min(document.querySelector('.workspace').clientWidth * .75, width)));
  applyPanel();
}
splitter.onpointerdown = event => {
  if (event.button !== 0) return;
  splitter.setPointerCapture(event.pointerId);
};
splitter.onpointermove = event => {
  if (splitter.hasPointerCapture(event.pointerId))
    adjustPanel(event.clientX - document.querySelector('.workspace').getBoundingClientRect().left);
};
splitter.onlostpointercapture = () => persist();
splitter.onkeydown = event => {
  if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  adjustPanel(document.querySelector('aside').offsetWidth + (event.key === 'ArrowRight' ? 20 : -20));
  persist();
};
let pan;
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.target.closest('#spread')) return;
  event.preventDefault();
  pan = {x:event.clientX, y:event.clientY, left:canvas.scrollLeft, top:canvas.scrollTop};
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('panning');
});
canvas.addEventListener('pointermove', event => {
  if (!pan) return;
  canvas.scrollLeft = pan.left + pan.x - event.clientX;
  canvas.scrollTop = pan.top + pan.y - event.clientY;
});
canvas.addEventListener('lostpointercapture', () => { pan = null; canvas.classList.remove('panning'); });
let zoomTimer, lastWheel = -Infinity, landAtBottom = -1;
const spreadHidden = () => $('spread').hidden;
canvas.addEventListener('wheel', event => {
  if (!event.ctrlKey) {
    if (busy || !rows.length || spreadHidden() || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const direction = Math.sign(event.deltaY);
    const edge = direction < 0 ? canvas.scrollTop <= 1 : canvas.scrollTop + canvas.clientHeight >= canvas.scrollHeight - 1;
    if (!edge) return;
    event.preventDefault();
    const now = performance.now();
    const elapsed = now - lastWheel;
    lastWheel = now;
    if (elapsed < 150) return;
    if (direction < 0) landAtBottom = previewVersion + 1;
    const previous = previewVersion;
    turnPage(direction);
    if (previous === previewVersion) landAtBottom = -1;
    return;
  }
  event.preventDefault();
  if (!rows.length || !event.deltaY) return;
  zoom = Math.max(.35, Math.min(4, zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
  resizePreview();
  clearTimeout(zoomTimer);
  zoomTimer = setTimeout(() => persist(), 200);
}, {passive:false});
$('print').onclick = async () => {
  if (busy || !rows.length) return;
  const printWindow = window.open('', '_blank');
  if (!printWindow) { status('인쇄 창을 열 수 없습니다.'); return; }
  busy = true;
  updateSelection();
  try {
    const blob = await (await api('export', {rows, compact:false})).blob();
    const url = URL.createObjectURL(blob);
    printWindow.location.href = url;
    status('열린 PDF 창에서 인쇄를 선택하세요.');
    const timer = setInterval(() => {
      if (printWindow.closed) { clearInterval(timer); URL.revokeObjectURL(url); }
    }, 1000);
  } catch (error) {
    printWindow.close();
    status('인쇄 실패 · ' + error.message);
  } finally { busy = false; updateSelection(); }
};
new ResizeObserver(resizePreview).observe($('canvas'));
$('grid').onclick = () => {
  const grid = $('grid').getAttribute('aria-pressed') !== 'true';
  $('grid').setAttribute('aria-pressed', String(grid));
  $('grid').textContent = grid ? '목록 보기' : '격자 보기';
  document.querySelector('.workspace').classList.toggle('grid', grid);
  render();
};
$('canvas').ondragover = event => {
  if (isFile(event) && !busy) {
    event.preventDefault();
    $('canvas').classList.add('dragging');
  }
};
$('canvas').ondragleave = event => {
  if (!(event.relatedTarget instanceof Node) || !$('canvas').contains(event.relatedTarget)) $('canvas').classList.remove('dragging');
};
document.addEventListener('dragover', event => { if (isFile(event)) event.preventDefault(); });
document.addEventListener('drop', event => {
  if (!isFile(event)) return;
  if (!rows.length || $('tabs').contains(event.target)) {
    event.preventDefault();
    $('canvas').classList.remove('dragging');
    openTabs([...event.dataTransfer.files]);
  } else drop(event, rows.length);
});
function openExport(selectionOnly) {
  exportRows = selectionOnly ? rows.filter(row => selected.has(row.id)) : [...rows];
  if (!exportRows.length) return;
  const order = exportRows.map(row => rows.indexOf(row) + 1);
  const title = tabs.find(tab => tab.id === activeTab)?.name.replace(/\.pdf$/i, '');
  const base = title && title !== '새 작업' ? title : 'PDF';
  $('filename').value = base + (selectionOnly ? '_선택_페이지.pdf' : '_편집본.pdf');
  $('saveSummary').textContent = exportRows.length + '쪽 저장' +
    (selectionOnly ? ' · 현재 ' + order.slice(0, 20).join(', ') + (order.length > 20 ? '…' : '') + '쪽' : '');
  $('saveInfo').textContent = '';
  $('openSaved').hidden = true;
  $('saveDialog').showModal();
}
$('saveCopy').onclick = () => openExport(false);
$('save').onclick = async () => {
  const tab = tabs.find(item => item.id === activeTab);
  if (!tab?.originalKey) return openExport(false);
  if (busy || !rows.length) return;
  if (!tab.edited) {
    status('저장할 변경사항이 없습니다.');
    return;
  }
  busy = true;
  updateSelection();
  status('원본 PDF에 저장 중…');
  try {
    await api('save-original', {originalKey: tab.originalKey, rows});
    tab.savedRows = rows;
    tab.edited = false;
    persist().then(() => status(tab.name + ' · 원본에 저장됨')).catch(() => {});
  } catch (error) {
    status('원본 저장 실패 · ' + error.message);
  } finally {
    busy = false;
    updateSelection();
  }
};
$('extract').onclick = () => openExport(true);
$('openSaved').onclick = () => window.open(savedUrl, '_blank', 'noopener');
$('download').onclick = async () => {
  const button = $('download');
  button.disabled = true;
  try {
    $('saveInfo').textContent = 'PDF 만드는 중…';
    const blob = await (await api('export', {rows: exportRows, compact: $('compact').checked})).blob();
    if (savedUrl) URL.revokeObjectURL(savedUrl);
    savedUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const name = $('filename').value.trim().replace(/[<>:"/\\|?*]/g, '_') || 'PDF_편집본.pdf';
    link.download = /\.pdf$/i.test(name) ? name : name + '.pdf';
    link.href = savedUrl;
    link.click();
    $('openSaved').hidden = false;
    const mib = blob.size / 1048576;
    const size = mib >= 1 ? mib.toFixed(2) + ' MB' : Math.max(.1, blob.size / 1024).toFixed(1) + ' KB';
    $('saveInfo').textContent = '다운로드 요청 완료 · ' + size;
  } catch (error) {
    $('saveInfo').textContent = error.message;
  } finally { button.disabled = false; }
};
$('new').onclick = () => {
  const tab = makeTab();
  tabs.push(tab);
  activateTab(tab);
  persist();
};
document.addEventListener('keydown', event => {
  if (event.defaultPrevented) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !document.querySelector('dialog[open]')) {
    event.preventDefault(); openSearch(); return;
  }
  if (event.key === 'Escape') {
    if (!$('searchBar').hidden) hideSearch();
    else if (document.body.classList.contains('reading')) $('reading').click();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w') {
    event.preventDefault();
    if (busy || document.querySelector('dialog[open]')) return;
    if (tabs.length > 1) $('tabs').querySelector('.tab:has([aria-current="true"]) .tab-close')?.click();
    else closeLastTab();
    return;
  }
  if (document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName) || busy) return;
  const key = event.key.toLowerCase();
  if (event.ctrlKey || event.metaKey) {
    if (key === 'p') {
      event.preventDefault();
      $('print').click();
    } else if (key === 'o') {
      event.preventDefault();
      $('open').click();
    } else if (key === 'z' || key === 'y') {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) $('redo').click();
      else $('undo').click();
    } else if (key === 's') {
      event.preventDefault();
      $(event.shiftKey ? 'saveCopy' : 'save').click();
    } else if (key === 'a' && rows.length) {
      event.preventDefault();
      selected = new Set(rows.map(row => row.id));
      updateSelection();
    }
  } else if (key === 'delete') $('remove').click();
  else if (!event.altKey && ['arrowleft', 'arrowup', 'arrowright', 'arrowdown', ' ', 'pageup', 'pagedown'].includes(key)) {
    if (event.defaultPrevented || (key === ' ' && event.target.closest('button'))) return;
    event.preventDefault();
    turnPage(['arrowleft', 'arrowup', 'pageup'].includes(key) || (key === ' ' && event.shiftKey) ? -1 : 1);
    if (pages.contains(event.target)) pages.querySelector('[aria-selected="true"]')?.focus({preventScroll: true});
  }
});
(async () => {
  busy = true;
  updateSelection();
  try {
    const transfer = window.opener?.claimTab?.(windowId, window);
    if (transfer) {
      tabs = [structuredClone(transfer)];
      activateTab(tabs[0]);
      await persist();
      window.opener.finishTransfer(windowId, window);
      return;
    }
    const restored = await (await api('state')).json();
    panelWidth = restored.panelWidth ?? null;
    thumbSize = restored.thumbSize ?? 104;
    applyPanel();
    if (Array.isArray(restored) && restored.length) {
      const legacy = makeTab(restored[0].name || '이전 작업', restored);
      legacy.edited = true;
      tabs.push(legacy);
    } else if (Array.isArray(restored.tabs)) {
      tabs = restored.tabs.map(tab => Object.assign(makeTab(), tab, {
        savedRows: tab.edited ? undefined : tab.rows,
      }));
    }
    status(tabs.length ? '이전 작업 복구됨' : 'PDF 파일을 열어 시작하세요.');
    if (tabs.length) activateTab(tabs.find(tab => tab.id === restored.activeTab) ?? tabs[0]);
  } catch (error) { status('작업 복구 실패 · ' + error.message); }
  finally {
    busy = false;
    if (!activeTab) {
      tabs = [makeTab()];
      activateTab(tabs[0]);
    }
    updateSelection();
    if (windowId === 'main' || !window.opener || window.opener.closed) receiveFiles();
    else {
      const timer = setInterval(() => {
        if (window.opener.closed) { clearInterval(timer); receiveFiles(); }
      }, 1000);
    }
  }
})();

$('update').onclick = () => $('updateFile').click();
$('updateFile').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || !confirm('선택한 ZIP에서 새 버전을 설치할까요? ' + file.name)) return;
  try {
    const {folder} = await (await api('update', file)).json();
    alert('새 버전이 준비되었습니다. 모든 창을 닫은 뒤 평소처럼 PDF를 열거나 아래 폴더의 PDFPageDesk.exe를 실행하세요.\n\n' + folder);
  } catch (error) { alert('업데이트 실패 · ' + error.message); }
};

const pageType = 'application/x-pdfpagedesk-pages';
function copyPages(transfer) {
  transfer.setData(pageType, JSON.stringify({session: location.pathname, rows: rows.filter(row => selected.has(row.id))}));
}
function pastePages(transfer, index) {
  const data = transfer.getData(pageType);
  if (!data) return;
  try {
    const bundle = JSON.parse(data);
    if (bundle.session !== location.pathname || !Array.isArray(bundle.rows)) return;
    const copies = bundle.rows.map(row => ({...row, id: uid()}));
    if (!copies.length) return;
    current = anchor = copies[0].id;
    commit([...rows.slice(0,index), ...copies, ...rows.slice(index)], copies.map(row => row.id));
    pages.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});
  } catch (error) { status('페이지 복사 실패 · ' + error.message); }
}
function canUsePageClipboard(event) {
  return !busy && !document.querySelector('dialog[open]') && !event.target.closest('input,select,textarea,[contenteditable=true]');
}
document.addEventListener('copy', event => {
  if (!canUsePageClipboard(event) || !selected.size) return;
  event.preventDefault();
  copyPages(event.clipboardData);
  status(selected.size + '쪽 복사됨');
});
document.addEventListener('paste', event => {
  if (!canUsePageClipboard(event) || !event.clipboardData.types.includes(pageType)) return;
  event.preventDefault();
  pastePages(event.clipboardData, rows.findIndex(row => row.id === current) + 1);
});

async function closeLastTab() {
  stashTab();
  if (tabs[0]?.edited && !confirm('편집 중인 탭을 닫고 이 창을 종료할까요?')) return;
  try {
    await write.catch(() => {});
    await api('state', {tabs: []});
    window.close();
  } catch (error) { status(error.message); }
}

$('reading').onclick = () => {
  const active = document.body.classList.toggle('reading');
  $('reading').textContent = active ? '원래 보기 (Esc)' : '문서만 보기';
  $('reading').setAttribute('aria-pressed', String(active));
  canvas.focus();
  resizePreview();
};
$('more').addEventListener('click', event => {
  if (event.target.closest('button')) $('more').open = false;
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#more')) $('more').open = false;
});
function jumpTo(index) {
  if (!rows[index]) return;
  choose(index);
  pages.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'nearest'});
}
$('jump').onkeydown = event => {
  if (event.key === 'Enter' && $('jump').value && $('jump').checkValidity()) {
    jumpTo(Number($('jump').value) - 1);
    canvas.focus();
  }
};


function hideSearch() {
  $('searchBar').hidden = true;
  ++searchRequest;
  matches = [];
  $('hits').value = '';
}
function openSearch() {
  $('searchBar').hidden = false;
  $('query').focus();
  $('query').select();
}
$('find').onclick = openSearch;
$('endFind').onclick = () => { hideSearch(); canvas.focus(); };
function showMatch(delta) {
  if (searchedRows !== rows) return $('searchBar').requestSubmit();
  if (!matches.length) return;
  matchIndex = (matchIndex + delta + matches.length) % matches.length;
  jumpTo(matches[matchIndex]);
  $('hits').value = (matchIndex + 1) + ' / ' + matches.length + '개 페이지';
}
$('nextHit').onclick = () => showMatch(1);
$('previousHit').onclick = () => showMatch(-1);
$('query').oninput = () => { ++searchRequest; matches = []; searchedRows = null; $('hits').value = ''; };
$('searchBar').onsubmit = async event => {
  event.preventDefault();
  const query = $('query').value.trim();
  if (!query) return;
  if (matches.length && searchedRows === rows) return showMatch(1);
  const request = ++searchRequest, snapshot = rows;
  $('hits').value = '검색 중…';
  try {
    const result = await (await api('search', {query, rows: rows.map(({key,page}) => ({key,page}))})).json();
    if (request !== searchRequest || snapshot !== rows) return;
    searchedRows = snapshot;
    matches = result;
    matchIndex = -1;
    if (matches.length) showMatch(1);
    else $('hits').value = '검색 결과 없음';
  } catch (error) { if (request === searchRequest) $('hits').value = error.message; }
};
