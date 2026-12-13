import {
  parseRecipeText,
  ingredientsToText,
  textToIngredients,
  stepsToText,
  textToSteps
} from './parser.js?v=16';
import {
  generateId,
  loadRecipes,
  saveRecipes,
  getCheckState,
  toggleCheckItem,
  resetCheckState,
  loadSettings,
  saveSettings,
  getDefaultTagPresets,
  loadTagPresets,
  saveTagPresets,
  buildBackupPayload,
  extractRecipesFromPayload,
  mergeRecipes
} from './storage.js';
import { pingGas, backupToGas, restoreFromGas } from './gas-sync.js';

const STATUS_META = {
  todo: { label: '待試做', emoji: '🌱' },
  favorite: { label: '常做', emoji: '★' },
  good: { label: '好吃', emoji: '♥' },
  okay: { label: '普通', emoji: '○' }
};

const state = {
  recipes: loadRecipes(),
  settings: loadSettings(),
  tagPresets: loadTagPresets(),
  searchQuery: '',
  statusFilter: 'all',
  selectedTags: [],
  tagDrawerOpen: false,
  manageQuickTags: false,
  view: 'home', // 'home' | 'detail' | 'paste' | 'edit' | 'sync'
  activeId: null,
  draft: null, // 用於 paste / edit 表單暫存
  pasteRaw: ''
};

// DOM References
const topBarEl = document.getElementById('top-bar');
const mainViewEl = document.getElementById('main-view');
const fabAddEl = document.getElementById('fab-add');
const modalRootEl = document.getElementById('modal-root');
const toastEl = document.getElementById('toast');

let toastTimer = null;

/* ==========================================================================
   Utilities
   ========================================================================== */

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, duration = 2400) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, duration);
}

function formatDateTime(iso) {
  if (!iso) return '尚未紀錄';
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

function formatToday() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

function openModal({ title, body, actions }) {
  modalRootEl.innerHTML = `
    <div class="modal-sheet" role="dialog" aria-modal="true">
      <h3 class="modal-title">${escapeHtml(title)}</h3>
      <p class="modal-body">${escapeHtml(body)}</p>
      <div class="modal-actions">
        ${actions
          .map(
            (a, idx) => `
          <button type="button" class="btn btn-block ${a.variant || 'btn-secondary'}" data-modal-idx="${idx}">
            ${escapeHtml(a.label)}
          </button>`
          )
          .join('')}
      </div>
    </div>
  `;
  modalRootEl.hidden = false;

  const close = () => {
    modalRootEl.hidden = true;
    modalRootEl.innerHTML = '';
  };

  modalRootEl.onclick = (e) => {
    if (e.target === modalRootEl) close();
  };

  modalRootEl.querySelectorAll('[data-modal-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.modalIdx);
      const act = actions[idx];
      close();
      if (act && typeof act.onClick === 'function') act.onClick();
    });
  });
}

function getRecipeById(id) {
  return state.recipes.find((r) => r.id === id) || null;
}

function sortRecipesInPlace(list) {
  list.sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    if (a.pinned && b.pinned) {
      return (b.pinnedAt || b.updatedAt || 0) - (a.pinnedAt || a.updatedAt || 0);
    }
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

function persistRecipes({ markDirty = true } = {}) {
  sortRecipesInPlace(state.recipes);
  saveRecipes(state.recipes);
  if (markDirty) {
    state.settings = saveSettings({ hasUnsyncedChanges: true });
  }
}

function togglePinRecipe(recipe) {
  if (!recipe) return;
  recipe.pinned = !recipe.pinned;
  recipe.pinnedAt = recipe.pinned ? Date.now() : 0;
  recipe.updatedAt = Date.now();
  persistRecipes();
  showToast(recipe.pinned ? `📌 已釘選「${recipe.title}」到最上方` : `已取消釘選「${recipe.title}」`);
}

/* ==========================================================================
   Screen Wake Lock（進入食譜頁自動保持螢幕常亮）
   ========================================================================== */

let wakeLockSentinel = null;
let wakeLockActive = false;
const wakeLockSupported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

function updateWakeLockBadge() {
  const badge = document.getElementById('wake-lock-badge');
  if (!badge) return;
  if (!wakeLockSupported) {
    badge.hidden = true;
    return;
  }
  badge.hidden = false;
  badge.classList.toggle('active', wakeLockActive);
  badge.textContent = wakeLockActive ? '☀️ 螢幕常亮中' : '☀️ 點此保持常亮';
}

async function acquireWakeLock() {
  if (!wakeLockSupported || state.view !== 'detail' || document.visibilityState !== 'visible') {
    return false;
  }
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    wakeLockActive = true;
    updateWakeLockBadge();
    return true;
  }
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel = sentinel;
    wakeLockActive = true;
    sentinel.addEventListener('release', () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
        wakeLockActive = false;
        updateWakeLockBadge();
      }
    });
    updateWakeLockBadge();
    return true;
  } catch {
    wakeLockActive = false;
    updateWakeLockBadge();
    return false;
  }
}

async function releaseWakeLock() {
  if (wakeLockSentinel) {
    const s = wakeLockSentinel;
    wakeLockSentinel = null;
    wakeLockActive = false;
    try {
      await s.release();
    } catch {
      // ignore release errors
    }
  } else {
    wakeLockActive = false;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.view === 'detail') {
    acquireWakeLock();
  }
});

function persistTagPresets({ markDirty = true } = {}) {
  saveTagPresets(state.tagPresets);
  if (markDirty) {
    state.settings = saveSettings({ hasUnsyncedChanges: true });
  }
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function formatRecipeForAI(recipe) {
  const lines = [`# ${recipe.title || '未命名食譜'}`];

  if (recipe.intro || recipe.calories) {
    lines.push('', '## 1. 食譜名稱與簡介');
    if (recipe.intro) lines.push(recipe.intro);
    if (recipe.calories) lines.push(`- 熱量估算：${recipe.calories}`);
  }

  if ((recipe.equipment || []).length > 0) {
    lines.push('', '## 2. 模具與設備規格');
    for (const eq of recipe.equipment) lines.push(`- ${eq}`);
  }

  if ((recipe.ingredients || []).length > 0) {
    lines.push('', '## 3. 材料清單');
    let lastGroup = '';
    for (const ing of recipe.ingredients) {
      const grp = (ing.group || '').trim();
      if (grp && grp !== lastGroup) {
        lines.push(`### ${grp}`);
        lastGroup = grp;
      }
      const parts = [ing.name];
      if (ing.amount) parts.push(ing.amount);
      const extras = [ing.percent, ing.note].filter(Boolean);
      const suffix = extras.length ? `（${extras.join('，')}）` : '';
      lines.push(`- ${parts.join(' ')}${suffix}`);
    }
  }

  if ((recipe.bakingParams || []).length > 0) {
    lines.push('', '## 4. 烘烤參數');
    for (const p of recipe.bakingParams) lines.push(`- ${p}`);
  }

  if ((recipe.steps || []).length > 0) {
    lines.push('', '## 5. 製作步驟');
    let lastGroup = '';
    recipe.steps.forEach((s, idx) => {
      const grp = (s.group || '').trim();
      if (grp && grp !== lastGroup) {
        lines.push(`### ${grp}`);
        lastGroup = grp;
      }
      lines.push(`${idx + 1}. ${s.text}`);
    });
  }

  if ((recipe.tips || []).length > 0) {
    lines.push('', '## 6. 備註與小撇步');
    for (const t of recipe.tips) lines.push(`- ${t}`);
  }

  if ((recipe.notes || []).length > 0) {
    lines.push('', '## 我的試做微調筆記');
    for (const n of recipe.notes) {
      lines.push(`- ${n.date ? `[${n.date}] ` : ''}${n.text}`);
    }
  }

  lines.push('', '---', '請參考以上食譜與我的試做微調筆記，幫我調整配方：');
  return lines.join('\n');
}

/* ==========================================================================
   Hash Routing (支援手機系統返回鍵)
   ========================================================================== */

function navigate(hash) {
  if (window.location.hash === hash) {
    handleRoute();
  } else {
    window.location.hash = hash;
  }
}

function handleRoute() {
  const hash = window.location.hash || '#home';
  state.manageQuickTags = false;

  if (hash.startsWith('#recipe/')) {
    const id = decodeURIComponent(hash.slice('#recipe/'.length));
    if (getRecipeById(id)) {
      state.view = 'detail';
      state.activeId = id;
    } else {
      state.view = 'home';
      state.activeId = null;
    }
  } else if (hash === '#paste') {
    state.view = 'paste';
    state.activeId = null;
    if (!state.draft) {
      state.draft = createEmptyDraft();
      state.pasteRaw = '';
    }
  } else if (hash.startsWith('#edit/')) {
    const id = decodeURIComponent(hash.slice('#edit/'.length));
    const recipe = getRecipeById(id);
    if (recipe) {
      state.view = 'edit';
      state.activeId = id;
      state.draft = cloneRecipeToDraft(recipe);
    } else {
      state.view = 'home';
      state.activeId = null;
    }
  } else if (hash === '#sync') {
    state.view = 'sync';
    state.activeId = null;
  } else {
    state.view = 'home';
    state.activeId = null;
    state.draft = null;
    state.pasteRaw = '';
  }

  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function createEmptyDraft() {
  return {
    title: '',
    status: 'todo',
    intro: '',
    calories: '',
    equipment: [],
    bakingParams: [],
    ingredients: [],
    steps: [],
    tips: [],
    tags: [],
    rawText: ''
  };
}

function cloneRecipeToDraft(recipe) {
  return {
    title: recipe.title || '',
    status: recipe.status || 'todo',
    intro: recipe.intro || '',
    calories: recipe.calories || '',
    equipment: [...(recipe.equipment || [])],
    bakingParams: [...(recipe.bakingParams || [])],
    ingredients: (recipe.ingredients || []).map((i) => ({ ...i })),
    steps: (recipe.steps || []).map((s) => ({ ...s })),
    tips: [...(recipe.tips || [])],
    tags: [...(recipe.tags || [])],
    rawText: recipe.rawText || ''
  };
}

/* ==========================================================================
   Render Dispatcher
   ========================================================================== */

function render() {
  fabAddEl.hidden = state.view !== 'home';

  if (state.view === 'detail') {
    acquireWakeLock();
  } else {
    releaseWakeLock();
  }

  if (state.view === 'home') renderHome();
  else if (state.view === 'detail') renderDetail();
  else if (state.view === 'paste') renderPasteView();
  else if (state.view === 'edit') renderEditView();
  else if (state.view === 'sync') renderSyncView();
}

/* ==========================================================================
   HOME VIEW
   ========================================================================== */

function getFilteredRecipes() {
  const keywords = state.searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const matched = state.recipes.filter((r) => {
    if (state.statusFilter !== 'all' && r.status !== state.statusFilter) {
      return false;
    }
    if (state.selectedTags.length > 0) {
      const recipeTags = r.tags || [];
      if (!state.selectedTags.every((t) => recipeTags.includes(t))) {
        return false;
      }
    }
    if (keywords.length > 0) {
      const haystack = [
        r.title,
        r.intro,
        ...(r.tags || []),
        ...(r.equipment || []),
        ...(r.bakingParams || []),
        ...(r.ingredients || []).map((i) => `${i.name} ${i.note || ''}`),
        ...(r.steps || []).map((s) => s.text),
        ...(r.notes || []).map((n) => n.text)
      ]
        .join(' ')
        .toLowerCase();

      return keywords.every((kw) => haystack.includes(kw));
    }
    return true;
  });

  sortRecipesInPlace(matched);
  return matched;
}

function getAllTagsSorted() {
  const counts = new Map();
  for (const r of state.recipes) {
    for (const t of r.tags || []) {
      counts.set(t, (counts.get(t) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([tag, count]) => ({ tag, count }));
}

function getTagGroupId(tag) {
  for (const g of state.tagPresets) {
    if (g.tags.includes(tag)) return g.id;
  }
  return 'custom';
}

function getGroupedHomeTags() {
  const all = getAllTagsSorted();
  const groupMap = new Map();
  for (const g of state.tagPresets) {
    groupMap.set(g.id, { label: g.label, items: [] });
  }
  groupMap.set('custom', { label: '🏷️ 自訂與其他', items: [] });

  for (const item of all) {
    const key = getTagGroupId(item.tag);
    (groupMap.get(key) || groupMap.get('custom')).items.push(item);
  }
  return [...groupMap.values()].filter((g) => g.items.length > 0);
}

function renderHome() {
  const dirty = state.settings.hasUnsyncedChanges;

  topBarEl.innerHTML = `
    <div class="top-bar-left">
      <h1 class="brand-title"><span class="brand-dot"></span>我的食譜手帳</h1>
    </div>
    <div class="top-bar-right">
      <button type="button" class="icon-btn has-badge" id="btn-open-sync" title="${dirty ? '有尚未備份到 Google Drive 的變更' : '雲端備份與設定'}">
        ☁️ 備份${dirty ? '<span class="unsynced-dot" aria-label="有未備份變更"></span>' : ''}
      </button>
    </div>
  `;

  document.getElementById('btn-open-sync').addEventListener('click', () => navigate('#sync'));

  const statusCounts = {
    all: state.recipes.length,
    todo: state.recipes.filter((r) => r.status === 'todo').length,
    favorite: state.recipes.filter((r) => r.status === 'favorite').length,
    good: state.recipes.filter((r) => r.status === 'good').length,
    okay: state.recipes.filter((r) => r.status === 'okay').length
  };

  const allTags = getAllTagsSorted();
  const validTagNames = new Set(allTags.map((t) => t.tag));
  state.selectedTags = state.selectedTags.filter((t) => validTagNames.has(t));
  const groupedTags = getGroupedHomeTags();

  mainViewEl.innerHTML = `
    <div class="search-wrap">
      <span class="search-icon" aria-hidden="true">🔍</span>
      <input
        id="search-input"
        class="search-input"
        type="search"
        placeholder="搜菜名、模具或食材（空白隔開可反查，如：可可 磅蛋糕）"
        value="${escapeHtml(state.searchQuery)}"
        autocomplete="off"
      />
      ${state.searchQuery ? '<button type="button" class="search-clear" id="btn-clear-search" aria-label="清除搜尋">✕</button>' : ''}
    </div>

    <div class="filter-row" id="status-filter-row">
      <button type="button" class="chip ${state.statusFilter === 'all' ? 'active' : ''}" data-status="all">
        全部 (${statusCounts.all})
      </button>
      <button type="button" class="chip ${state.statusFilter === 'todo' ? 'active' : ''}" data-status="todo">
        🌱 待試做 (${statusCounts.todo})
      </button>
      <button type="button" class="chip ${state.statusFilter === 'favorite' ? 'active' : ''}" data-status="favorite">
        ★ 常做 (${statusCounts.favorite})
      </button>
      <button type="button" class="chip ${state.statusFilter === 'good' ? 'active' : ''}" data-status="good">
        ♥ 好吃 (${statusCounts.good})
      </button>
      <button type="button" class="chip ${state.statusFilter === 'okay' ? 'active' : ''}" data-status="okay">
        ○ 普通 (${statusCounts.okay})
      </button>
      ${
        allTags.length > 0
          ? `<button type="button" class="chip tag-toggle-btn ${state.selectedTags.length > 0 ? 'has-selected' : ''}" id="btn-toggle-tag-drawer">
              🏷️ 選標籤${state.selectedTags.length > 0 ? ` (${state.selectedTags.length})` : ''} ${state.tagDrawerOpen ? '▴' : '▾'}
            </button>`
          : ''
      }
    </div>

    ${
      state.selectedTags.length > 0
        ? `
      <div class="active-tags-bar" id="active-tags-bar">
        ${state.selectedTags
          .map(
            (t) => `
          <button type="button" class="active-tag-pill" data-unselect-tag="${escapeHtml(t)}">
            #${escapeHtml(t)} ×
          </button>`
          )
          .join('')}
        <button type="button" class="active-tag-clear" id="btn-clear-tags">清除標籤</button>
      </div>`
        : ''
    }

    ${
      state.tagDrawerOpen && groupedTags.length > 0
        ? `
      <section class="tag-drawer" id="tag-drawer">
        <div class="tag-drawer-head">
          <span>可複選標籤（交集篩選）</span>
          ${state.selectedTags.length > 0 ? '<button type="button" class="active-tag-clear" id="btn-drawer-clear">全部取消</button>' : ''}
        </div>
        ${groupedTags
          .map(
            (g) => `
          <div class="tag-group-block">
            <div class="tag-group-title">${escapeHtml(g.label)}</div>
            <div class="tag-wrap-grid">
              ${g.items
                .map(({ tag, count }) => {
                  const isSel = state.selectedTags.includes(tag);
                  return `
                  <button type="button" class="tag-pick-chip ${isSel ? 'selected' : ''}" data-toggle-tag="${escapeHtml(tag)}">
                    <span>#${escapeHtml(tag)}</span>
                    <span class="tag-pick-count">${count}</span>
                  </button>`;
                })
                .join('')}
            </div>
          </div>`
          )
          .join('')}
      </section>`
        : ''
    }

    <div id="home-list-region"></div>
  `;

  renderHomeListOnly();

  const searchInput = document.getElementById('search-input');
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderHomeListOnly();
    let clearBtn = document.getElementById('btn-clear-search');
    if (state.searchQuery && !clearBtn) {
      clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.id = 'btn-clear-search';
      clearBtn.className = 'search-clear';
      clearBtn.setAttribute('aria-label', '清除搜尋');
      clearBtn.textContent = '✕';
      clearBtn.addEventListener('click', () => {
        state.searchQuery = '';
        renderHome();
      });
      searchInput.parentElement.appendChild(clearBtn);
    } else if (!state.searchQuery && clearBtn) {
      clearBtn.remove();
    }
  });

  const clearBtn = document.getElementById('btn-clear-search');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.searchQuery = '';
      renderHome();
    });
  }

  document.getElementById('status-filter-row').addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('#btn-toggle-tag-drawer');
    if (toggleBtn) {
      state.tagDrawerOpen = !state.tagDrawerOpen;
      renderHome();
      return;
    }
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    state.statusFilter = btn.dataset.status;
    renderHome();
  });

  const activeBar = document.getElementById('active-tags-bar');
  if (activeBar) {
    activeBar.addEventListener('click', (e) => {
      if (e.target.closest('#btn-clear-tags')) {
        state.selectedTags = [];
        renderHome();
        return;
      }
      const pill = e.target.closest('[data-unselect-tag]');
      if (!pill) return;
      const tag = pill.dataset.unselectTag;
      state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      renderHome();
    });
  }

  const drawer = document.getElementById('tag-drawer');
  if (drawer) {
    drawer.addEventListener('click', (e) => {
      if (e.target.closest('#btn-drawer-clear')) {
        state.selectedTags = [];
        renderHome();
        return;
      }
      const btn = e.target.closest('[data-toggle-tag]');
      if (!btn) return;
      const tag = btn.dataset.toggleTag;
      if (state.selectedTags.includes(tag)) {
        state.selectedTags = state.selectedTags.filter((t) => t !== tag);
      } else {
        state.selectedTags = [...state.selectedTags, tag];
      }
      renderHome();
    });
  }
}

function renderHomeListOnly() {
  const region = document.getElementById('home-list-region');
  if (!region) return;

  const filtered = getFilteredRecipes();
  const hasFilters = state.searchQuery.trim() || state.statusFilter !== 'all' || state.selectedTags.length > 0;

  if (filtered.length === 0) {
    region.innerHTML = `
      <div class="empty-state">
        <h3>${hasFilters ? '找不到符合條件的食譜' : '食譜手帳還是空的'}</h3>
        <p>${hasFilters ? '試試看放寬關鍵字或切換其他篩選標籤。' : '點右下角「貼上食譜」，把 AI 給你的食譜直接貼進來就會自動整理好！'}</p>
        ${
          hasFilters
            ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-reset-filters">清除所有篩選</button>'
            : '<button type="button" class="btn btn-primary" id="btn-empty-paste">＋ 馬上貼上第一道食譜</button>'
        }
      </div>
    `;
    const resetBtn = document.getElementById('btn-reset-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.searchQuery = '';
        state.statusFilter = 'all';
        state.selectedTags = [];
        renderHome();
      });
    }
    const emptyPasteBtn = document.getElementById('btn-empty-paste');
    if (emptyPasteBtn) {
      emptyPasteBtn.addEventListener('click', () => {
        state.draft = createEmptyDraft();
        state.pasteRaw = '';
        navigate('#paste');
      });
    }
    return;
  }

  const lastBackupText = state.settings.hasUnsyncedChanges
    ? '🟠 有未備份變更'
    : state.settings.lastBackupAt
    ? `上次備份 ${formatDateTime(state.settings.lastBackupAt)}`
    : '尚未雲端備份';

  region.innerHTML = `
    <div class="list-meta">
      <span>共 ${filtered.length} 道食譜</span>
      <span>${escapeHtml(lastBackupText)}</span>
    </div>
    <div class="recipe-list">
      ${filtered.map(renderRecipeCardHtml).join('')}
    </div>
  `;

  region.querySelectorAll('.recipe-card').forEach((card) => {
    card.addEventListener('click', () => {
      navigate(`#recipe/${encodeURIComponent(card.dataset.id)}`);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        navigate(`#recipe/${encodeURIComponent(card.dataset.id)}`);
      }
    });
  });

  region.querySelectorAll('[data-pin-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = getRecipeById(btn.dataset.pinId);
      togglePinRecipe(target);
      renderHome();
    });
  });
}

function renderRecipeCardHtml(r) {
  const status = STATUS_META[r.status] || STATUS_META.todo;
  const notesCount = (r.notes || []).length;

  return `
    <article class="recipe-card ${r.pinned ? 'is-pinned' : ''}" data-id="${escapeHtml(r.id)}" role="button" tabindex="0">
      <div class="recipe-card-top">
        <h2 class="recipe-card-title">${r.pinned ? '<span class="pin-inline-mark" aria-hidden="true">📌</span> ' : ''}${escapeHtml(r.title)}</h2>
        <div class="recipe-card-actions">
          <span class="status-pill ${escapeHtml(r.status)}">${status.emoji} ${status.label}</span>
          <button
            type="button"
            class="pin-card-btn ${r.pinned ? 'pinned' : ''}"
            data-pin-id="${escapeHtml(r.id)}"
            title="${r.pinned ? '取消釘選置頂' : '暫時釘選到最上方（適合隔夜製作）'}"
            aria-label="${r.pinned ? '取消釘選' : '釘選到最上方'}"
          >
            ${r.pinned ? '📌' : '📍'}
          </button>
        </div>
      </div>
      ${
        (r.tags || []).length > 0 || notesCount > 0
          ? `<div class="recipe-card-tags">
              ${(r.tags || [])
                .slice(0, 5)
                .map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`)
                .join('')}
              ${notesCount > 0 ? `<span class="mini-tag note-indicator">📝 ${notesCount} 則筆記</span>` : ''}
            </div>`
          : ''
      }
    </article>
  `;
}

/* ==========================================================================
   DETAIL VIEW — 防誤觸閱讀模式 + 一鍵重設 + 試做微調筆記
   ========================================================================== */

function renderDetail() {
  const recipe = getRecipeById(state.activeId);
  if (!recipe) {
    navigate('#home');
    return;
  }

  topBarEl.innerHTML = `
    <div class="top-bar-left">
      <button type="button" class="icon-btn subtle" id="btn-back">← 返回</button>
      <h2 class="page-title">${escapeHtml(recipe.title)}</h2>
    </div>
    <div class="top-bar-right">
      <button type="button" class="icon-btn" id="btn-copy-ai" title="複製完整食譜與試做筆記給 Gemini 微調">📋 複製給 AI</button>
      <button type="button" class="icon-btn" id="btn-edit">編輯</button>
    </div>
  `;

  document.getElementById('btn-back').addEventListener('click', () => navigate('#home'));
  document.getElementById('btn-copy-ai').addEventListener('click', async () => {
    const text = formatRecipeForAI(recipe);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      const hasNotes = (recipe.notes || []).length > 0;
      showToast(hasNotes ? '已複製食譜與試做筆記，可直接貼給 Gemini！' : '已複製食譜，可直接貼給 Gemini 微調！', 2800);
    } else {
      showToast('複製失敗，請確認瀏覽器權限');
    }
  });
  document.getElementById('btn-edit').addEventListener('click', () => {
    navigate(`#edit/${encodeURIComponent(recipe.id)}`);
  });

  const checkedSet = getCheckState(recipe.id);
  const totalCheckable =
    (recipe.equipment || []).length +
    (recipe.ingredients || []).length +
    (recipe.steps || []).length;
  const checkedCount = countValidChecked(recipe, checkedSet);
  const progressPct = totalCheckable > 0 ? Math.round((checkedCount / totalCheckable) * 100) : 0;

  mainViewEl.innerHTML = `
    <section class="detail-header-card">
      <h1 class="detail-title">${escapeHtml(recipe.title)}</h1>
      ${recipe.intro ? `<p class="detail-intro">${escapeHtml(recipe.intro)}</p>` : ''}
      ${recipe.calories ? `<div class="calorie-badge detail-calorie">⚡ 熱量估算：${escapeHtml(recipe.calories)}</div>` : ''}

      <div class="detail-meta-row">
        <div class="status-switcher" role="group" aria-label="食譜評價分類">
          ${Object.entries(STATUS_META)
            .map(
              ([key, meta]) => `
            <button type="button" class="status-opt ${key} ${recipe.status === key ? 'active' : ''}" data-set-status="${key}">
              ${meta.emoji} ${meta.label}
            </button>`
            )
            .join('')}
        </div>
        <button type="button" class="detail-pin-btn ${recipe.pinned ? 'pinned' : ''}" id="btn-detail-pin">
          ${recipe.pinned ? '📌 已釘選置頂' : '📍 釘選到最上'}
        </button>
      </div>

      ${
        (recipe.tags || []).length > 0
          ? `<div class="recipe-card-tags">
              ${recipe.tags.map((t) => `<span class="mini-tag">#${escapeHtml(t)}</span>`).join('')}
            </div>`
          : ''
      }
    </section>

    ${
      totalCheckable > 0
        ? `
      <section class="progress-bar-card" aria-label="防誤觸勾選進度">
        <div class="progress-info">
          <div class="progress-text">
            <span>
              防誤觸閱讀模式
              ${wakeLockSupported ? '<button type="button" id="wake-lock-badge" class="wake-lock-pill">☀️ 螢幕常亮中</button>' : ''}
            </span>
            <span id="progress-counter">${checkedCount} / ${totalCheckable}</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" id="progress-fill" style="width: ${progressPct}%"></div>
          </div>
        </div>
        <button type="button" class="reset-checks-btn" id="btn-reset-checks" ${checkedCount === 0 ? 'disabled' : ''}>
          ↺ 重設
        </button>
      </section>`
        : wakeLockSupported
        ? `
      <div style="margin-bottom:10px;display:flex;justify-content:flex-end;">
        <button type="button" id="wake-lock-badge" class="wake-lock-pill">☀️ 螢幕常亮中</button>
      </div>`
        : ''
    }

    ${
      (recipe.bakingParams || []).length > 0
        ? `
      <section class="oven-card">
        <h3 class="oven-card-title">🔥 烘烤參數</h3>
        <ul class="oven-list">
          ${recipe.bakingParams.map((line) => `<li class="oven-item">${escapeHtml(line)}</li>`).join('')}
        </ul>
      </section>`
        : ''
    }

    ${
      (recipe.equipment || []).length > 0
        ? `
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">🧰 模具與設備</h3>
          <span class="section-hint">點一下打勾確認</span>
        </div>
        <div class="check-list">
          ${recipe.equipment
            .map((eq, idx) => {
              const key = `eq-${idx}`;
              const isChecked = checkedSet.has(key);
              return `
              <button type="button" class="check-row ${isChecked ? 'checked' : ''}" data-check-key="${key}">
                <span class="check-box" aria-hidden="true">✓</span>
                <span class="check-primary ing-name">${escapeHtml(eq)}</span>
              </button>`;
            })
            .join('')}
        </div>
      </section>`
        : ''
    }

    ${
      (recipe.ingredients || []).length > 0
        ? `
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">🥣 材料清單</h3>
          <span class="section-hint">共 ${recipe.ingredients.length} 項</span>
        </div>
        ${renderGroupedIngredientsHtml(recipe.ingredients, checkedSet)}
      </section>`
        : ''
    }

    ${
      (recipe.steps || []).length > 0
        ? `
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">👩‍🍳 製作步驟</h3>
          <span class="section-hint">共 ${recipe.steps.length} 步</span>
        </div>
        ${renderGroupedStepsHtml(recipe.steps, checkedSet)}
      </section>`
        : ''
    }

    ${
      (recipe.tips || []).length > 0
        ? `
      <section class="section-card">
        <div class="section-head">
          <h3 class="section-title">💡 備註與小撇步</h3>
        </div>
        <ul class="tips-list">
          ${recipe.tips.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
        </ul>
      </section>`
        : ''
    }

    <section class="section-card" id="notes-section">
      <div class="section-head">
        <h3 class="section-title">📝 試做微調筆記</h3>
        <span class="section-hint">記下你的黃金比例</span>
      </div>
      <div class="notes-list" id="notes-list">
        ${renderNotesListHtml(recipe.notes || [])}
      </div>
      <div class="note-composer">
        <textarea
          id="new-note-input"
          class="note-input"
          placeholder="例如：上火降 10°C 表面較平、糖減 10g 剛剛好、公司微波 15 秒最濕潤…"
        ></textarea>
        <button type="button" class="btn btn-soft btn-sm" id="btn-add-note">＋ 新增試做筆記</button>
      </div>
    </section>

    ${
      recipe.rawText
        ? `
      <details class="raw-details">
        <summary>
          <span>📄 查看原始貼上全文</span>
          <span>展開 ▾</span>
        </summary>
        <pre class="raw-pre">${escapeHtml(recipe.rawText)}</pre>
      </details>`
        : ''
    }
  `;

  // 狀態快速切換
  mainViewEl.querySelectorAll('[data-set-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      recipe.status = btn.dataset.setStatus;
      recipe.updatedAt = Date.now();
      persistRecipes();
      renderDetail();
      showToast(`已標記為「${STATUS_META[recipe.status].label}」`);
    });
  });

  // 釘選置頂切換
  const detailPinBtn = document.getElementById('btn-detail-pin');
  if (detailPinBtn) {
    detailPinBtn.addEventListener('click', () => {
      togglePinRecipe(recipe);
      renderDetail();
    });
  }

  // 螢幕常亮狀態顯示與點擊重啟
  updateWakeLockBadge();
  const wakeBadge = document.getElementById('wake-lock-badge');
  if (wakeBadge) {
    wakeBadge.addEventListener('click', async () => {
      const ok = await acquireWakeLock();
      showToast(ok ? '☀️ 螢幕常亮已開啟' : '目前無法啟用螢幕常亮（請確認未開啟低耗電模式）');
    });
  }

  // 防誤觸勾選切換（就地更新 DOM，不重繪整頁、不跳捲動位置）
  mainViewEl.querySelectorAll('[data-check-key]').forEach((row) => {
    row.addEventListener('click', () => {
      const key = row.dataset.checkKey;
      const updatedSet = toggleCheckItem(recipe.id, key);
      row.classList.toggle('checked', updatedSet.has(key));
      updateProgressUI(recipe, updatedSet, totalCheckable);
    });
  });

  // 一鍵重設勾選
  const resetBtn = document.getElementById('btn-reset-checks');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      resetCheckState(recipe.id);
      mainViewEl.querySelectorAll('[data-check-key]').forEach((row) => row.classList.remove('checked'));
      updateProgressUI(recipe, new Set(), totalCheckable);
      showToast('已重設所有勾選進度');
    });
  }

  // 新增試做筆記
  document.getElementById('btn-add-note').addEventListener('click', () => {
    const input = document.getElementById('new-note-input');
    const text = input.value.trim();
    if (!text) {
      showToast('請先輸入筆記內容');
      return;
    }
    recipe.notes = recipe.notes || [];
    recipe.notes.unshift({
      id: generateId('note'),
      date: formatToday(),
      text
    });
    recipe.updatedAt = Date.now();
    persistRecipes();
    input.value = '';
    document.getElementById('notes-list').innerHTML = renderNotesListHtml(recipe.notes);
    bindNoteDeleteButtons(recipe);
    showToast('已記下試做筆記');
  });

  bindNoteDeleteButtons(recipe);
}

function countValidChecked(recipe, checkedSet) {
  let count = 0;
  for (let i = 0; i < (recipe.equipment || []).length; i++) {
    if (checkedSet.has(`eq-${i}`)) count++;
  }
  for (let i = 0; i < (recipe.ingredients || []).length; i++) {
    if (checkedSet.has(`ing-${i}`)) count++;
  }
  for (let i = 0; i < (recipe.steps || []).length; i++) {
    if (checkedSet.has(`step-${i}`)) count++;
  }
  return count;
}

function updateProgressUI(recipe, checkedSet, total) {
  const count = countValidChecked(recipe, checkedSet);
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const counterEl = document.getElementById('progress-counter');
  const fillEl = document.getElementById('progress-fill');
  const resetBtn = document.getElementById('btn-reset-checks');
  if (counterEl) counterEl.textContent = `${count} / ${total}`;
  if (fillEl) fillEl.style.width = `${pct}%`;
  if (resetBtn) resetBtn.disabled = count === 0;
}

function renderGroupedIngredientsHtml(ingredients, checkedSet) {
  let html = '';
  let lastGroup = null;
  let openList = false;

  ingredients.forEach((item, idx) => {
    const group = (item.group || '').trim();
    if (group && group !== lastGroup) {
      if (openList) html += '</div>';
      html += `<div class="group-label">${escapeHtml(group)}</div><div class="check-list">`;
      lastGroup = group;
      openList = true;
    } else if (!openList) {
      html += '<div class="check-list">';
      openList = true;
    }

    const key = `ing-${idx}`;
    const isChecked = checkedSet.has(key);
    html += `
      <button type="button" class="check-row ${isChecked ? 'checked' : ''}" data-check-key="${key}">
        <span class="check-box" aria-hidden="true">✓</span>
        <div class="ing-content">
          <div class="ing-main">
            <span class="check-primary ing-name">${escapeHtml(item.name)}</span>
            ${
              item.amount || item.percent
                ? `<span class="ing-qty-wrap">
                    ${item.amount ? `<span class="ing-amount">${escapeHtml(item.amount)}</span>` : ''}
                    ${item.percent ? `<span class="ing-percent">${escapeHtml(item.percent)}</span>` : ''}
                  </span>`
                : ''
            }
          </div>
          ${item.note ? `<span class="ing-note">${escapeHtml(item.note)}</span>` : ''}
        </div>
      </button>
    `;
  });

  if (openList) html += '</div>';
  return html;
}

function splitStageHeading(label) {
  const clean = String(label || '').trim();
  const match = clean.match(/^([^：:|｜]+)[：:]\s*(.+)$/);
  if (match) {
    return { title: match[1].trim(), meta: match[2].trim() };
  }
  const pipeMatch = clean.match(/^([^|｜]+)\s*[|｜]\s*(.+)$/);
  if (pipeMatch) {
    return { title: pipeMatch[1].trim(), meta: pipeMatch[2].trim() };
  }
  return { title: clean, meta: '' };
}

function renderGroupedStepsHtml(steps, checkedSet) {
  const hasAnyGroup = steps.some((s) => (s.group || '').trim());
  if (!hasAnyGroup) {
    return `
      <div class="check-list">
        ${steps
          .map((step, idx) => {
            const key = `step-${idx}`;
            const isChecked = checkedSet.has(key);
            return `
              <button type="button" class="check-row ${isChecked ? 'checked' : ''}" data-check-key="${key}">
                <span class="step-num" aria-hidden="true">${idx + 1}</span>
                <span class="step-text">${escapeHtml(step.text)}</span>
              </button>`;
          })
          .join('')}
      </div>
    `;
  }

  // 依連續相同階段分區，每區包成獨立的視覺分區卡片
  const stages = [];
  steps.forEach((step, idx) => {
    const grp = (step.group || '').trim();
    const last = stages[stages.length - 1];
    if (!last || last.group !== grp) {
      stages.push({ group: grp, items: [{ step, idx }] });
    } else {
      last.items.push({ step, idx });
    }
  });

  return `
    <div class="step-stages">
      ${stages
        .map((stage, stageIdx) => {
          const { title, meta } = stage.group
            ? splitStageHeading(stage.group)
            : { title: `階段 ${stageIdx + 1}`, meta: '' };
          const rangeText =
            stage.items.length === 1
              ? `第 ${stage.items[0].idx + 1} 步`
              : `步驟 ${stage.items[0].idx + 1}–${stage.items[stage.items.length - 1].idx + 1}`;
          return `
            <div class="step-stage-block">
              <div class="step-stage-header">
                <div class="step-stage-title-wrap">
                  <span class="step-stage-title">${escapeHtml(title)}</span>
                  ${meta ? `<span class="step-stage-meta">${escapeHtml(meta)}</span>` : ''}
                </div>
                <span class="step-stage-range">${rangeText}</span>
              </div>
              <div class="check-list">
                ${stage.items
                  .map(({ step, idx }) => {
                    const key = `step-${idx}`;
                    const isChecked = checkedSet.has(key);
                    return `
                      <button type="button" class="check-row ${isChecked ? 'checked' : ''}" data-check-key="${key}">
                        <span class="step-num" aria-hidden="true">${idx + 1}</span>
                        <span class="step-text">${escapeHtml(step.text)}</span>
                      </button>`;
                  })
                  .join('')}
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderNotesListHtml(notes) {
  if (!notes || notes.length === 0) {
    return '<p style="margin:0 0 8px;font-size:0.84rem;color:var(--ink-muted);">還沒有試做紀錄，下次做完隨手記一句調整心得吧！</p>';
  }
  return notes
    .map(
      (n) => `
    <div class="note-item">
      <div class="note-item-head">
        <span class="note-date">${escapeHtml(n.date || '')}</span>
        <button type="button" class="note-del-btn" data-del-note="${escapeHtml(n.id)}">刪除</button>
      </div>
      <p class="note-text">${escapeHtml(n.text)}</p>
    </div>`
    )
    .join('');
}

function bindNoteDeleteButtons(recipe) {
  mainViewEl.querySelectorAll('[data-del-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const noteId = btn.dataset.delNote;
      recipe.notes = (recipe.notes || []).filter((n) => n.id !== noteId);
      recipe.updatedAt = Date.now();
      persistRecipes();
      document.getElementById('notes-list').innerHTML = renderNotesListHtml(recipe.notes);
      bindNoteDeleteButtons(recipe);
      showToast('已刪除該則筆記');
    });
  });
}

/* ==========================================================================
   PASTE VIEW — 懶人貼上 AI 食譜自動建檔
   ========================================================================== */

function renderPasteView() {
  topBarEl.innerHTML = `
    <div class="top-bar-left">
      <button type="button" class="icon-btn subtle" id="btn-back">← 返回</button>
      <h2 class="page-title">懶人貼上 AI 食譜</h2>
    </div>
  `;

  document.getElementById('btn-back').addEventListener('click', () => navigate('#home'));

  const d = state.draft || createEmptyDraft();
  const hasParsed = Boolean(d.title || d.ingredients.length || d.steps.length);

  mainViewEl.innerHTML = `
    <section class="paste-box-card">
      <div class="paste-actions">
        <button type="button" class="btn btn-primary btn-sm" id="btn-clipboard-paste">
          📋 從剪貼簿一鍵貼上並解析
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-manual-parse">
          ⚡ 重新解析
        </button>
        ${state.pasteRaw ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-clear-paste">清空</button>' : ''}
      </div>
      <textarea
        id="paste-raw-input"
        class="paste-textarea"
        placeholder="直接把 Gemini / ChatGPT 產出的整篇食譜貼在這裡…&#10;貼上後會自動辨識：菜名、模具設備、材料與烘焙百分比、烘烤參數、製作步驟、小撇步與自動標籤！"
      >${escapeHtml(state.pasteRaw)}</textarea>
    </section>

    ${
      hasParsed
        ? `
      <div class="parse-banner">
        <span>✅ 解析完成：${d.ingredients.length} 項材料・${d.steps.length} 步驟${d.bakingParams.length ? '・含烘烤參數' : ''}</span>
        <span>${d.tags.length} 標籤</span>
      </div>`
        : ''
    }

    ${renderStructuredEditorHtml(d, { isEdit: false })}
  `;

  const rawTextarea = document.getElementById('paste-raw-input');

  const runParse = (text) => {
    state.pasteRaw = text;
    if (!text.trim()) {
      state.draft = createEmptyDraft();
      renderPasteView();
      return;
    }
    const parsed = parseRecipeText(text);
    state.draft = {
      ...parsed,
      status: state.draft?.status || 'todo'
    };
    renderPasteView();
    showToast(`已自動解析「${parsed.title}」`);
  };

  // 偵測直接貼上事件，自動即時解析
  rawTextarea.addEventListener('paste', () => {
    setTimeout(() => runParse(rawTextarea.value), 30);
  });

  rawTextarea.addEventListener('input', (e) => {
    state.pasteRaw = e.target.value;
  });

  document.getElementById('btn-clipboard-paste').addEventListener('click', async () => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      showToast('瀏覽器不支援自動讀取剪貼簿，請長按下方輸入框直接貼上');
      rawTextarea.focus();
      return;
    }
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        showToast('剪貼簿目前是空的');
        return;
      }
      runParse(clip);
    } catch {
      showToast('請長按下方輸入框手動「貼上」，貼上後會自動解析！');
      rawTextarea.focus();
    }
  });

  document.getElementById('btn-manual-parse').addEventListener('click', () => {
    runParse(rawTextarea.value);
  });

  const clearBtn = document.getElementById('btn-clear-paste');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.pasteRaw = '';
      state.draft = createEmptyDraft();
      renderPasteView();
    });
  }

  bindStructuredEditorEvents({
    isEdit: false,
    onSave: (formData) => {
      const now = Date.now();
      const newRecipe = {
        id: generateId('rec'),
        ...formData,
        notes: [],
        rawText: state.pasteRaw || formData.rawText || '',
        createdAt: now,
        updatedAt: now
      };
      state.recipes.unshift(newRecipe);
      persistRecipes();
      state.draft = null;
      state.pasteRaw = '';
      showToast('已儲存新食譜！');
      navigate(`#recipe/${encodeURIComponent(newRecipe.id)}`);
    }
  });
}

/* ==========================================================================
   EDIT VIEW
   ========================================================================== */

function renderEditView() {
  const recipe = getRecipeById(state.activeId);
  if (!recipe) {
    navigate('#home');
    return;
  }

  topBarEl.innerHTML = `
    <div class="top-bar-left">
      <button type="button" class="icon-btn subtle" id="btn-back">← 取消</button>
      <h2 class="page-title">編輯食譜</h2>
    </div>
    <div class="top-bar-right">
      <button type="button" class="icon-btn" id="btn-duplicate-recipe" title="從這道食譜複製出新版本">📑 另存副本</button>
      <button type="button" class="icon-btn danger" id="btn-delete-recipe">刪除</button>
    </div>
  `;

  document.getElementById('btn-back').addEventListener('click', () => {
    navigate(`#recipe/${encodeURIComponent(recipe.id)}`);
  });

  document.getElementById('btn-duplicate-recipe').addEventListener('click', () => {
    const now = Date.now();
    const copy = {
      id: generateId('rec'),
      title: `${recipe.title}（副本）`,
      status: 'todo',
      intro: recipe.intro || '',
      calories: recipe.calories || '',
      equipment: [...(recipe.equipment || [])],
      bakingParams: [...(recipe.bakingParams || [])],
      ingredients: (recipe.ingredients || []).map((i) => ({ ...i })),
      steps: (recipe.steps || []).map((s) => ({ ...s })),
      tips: [...(recipe.tips || [])],
      tags: [...(recipe.tags || [])],
      notes: [],
      rawText: recipe.rawText || '',
      createdAt: now,
      updatedAt: now
    };
    state.recipes.unshift(copy);
    persistRecipes();
    showToast('已建立新副本，可直接改成新口味！', 2800);
    navigate(`#edit/${encodeURIComponent(copy.id)}`);
  });

  document.getElementById('btn-delete-recipe').addEventListener('click', () => {
    openModal({
      title: '確定刪除這道食譜？',
      body: `「${recipe.title}」及其試做筆記將會從本機移除（若已備份到 Google Drive 仍可還原）。`,
      actions: [
        {
          label: '確認刪除',
          variant: 'btn-danger',
          onClick: () => {
            state.recipes = state.recipes.filter((r) => r.id !== recipe.id);
            resetCheckState(recipe.id);
            persistRecipes();
            showToast('已刪除食譜');
            navigate('#home');
          }
        },
        { label: '先不要', variant: 'btn-secondary' }
      ]
    });
  });

  mainViewEl.innerHTML = `
    ${
      recipe.rawText
        ? `
      <div style="display:flex;justify-content:flex-end;margin-bottom:8px;">
        <button type="button" class="btn btn-soft btn-sm" id="btn-reparse-raw" title="使用最新解析規則重新整理這道食譜的原始貼上文字">
          ⚡ 重新解析原始全文（自動拆步驟分區）
        </button>
      </div>`
        : ''
    }
    ${renderStructuredEditorHtml(state.draft, { isEdit: true })}
  `;

  const reparseBtn = document.getElementById('btn-reparse-raw');
  if (reparseBtn) {
    reparseBtn.addEventListener('click', () => {
      const reparsed = parseRecipeText(recipe.rawText);
      state.draft = {
        ...reparsed,
        title: state.draft.title || reparsed.title,
        status: state.draft.status || recipe.status || 'todo',
        tags: state.draft.tags.length > 0 ? state.draft.tags : reparsed.tags
      };
      renderEditView();
      showToast('已重新解析！確認步驟分區後記得按底部儲存', 3200);
    });
  }

  bindStructuredEditorEvents({
    isEdit: true,
    onSave: (formData) => {
      Object.assign(recipe, formData, { updatedAt: Date.now() });
      persistRecipes();
      state.draft = null;
      showToast('已更新食譜');
      navigate(`#recipe/${encodeURIComponent(recipe.id)}`);
    }
  });
}

/* ==========================================================================
   Shared Structured Recipe Editor (Paste Preview & Edit)
   ========================================================================== */

function renderStructuredEditorHtml(d, { isEdit }) {
  return `
    <form id="recipe-editor-form" class="form-card">
      <div class="field">
        <label class="field-label" for="ed-title">食譜名稱 *</label>
        <input id="ed-title" class="input" type="text" required placeholder="例如：法芙娜可可磅蛋糕" value="${escapeHtml(d.title)}" />
      </div>

      <div class="field">
        <span class="field-label">評價分類</span>
        <div class="status-switcher">
          ${Object.entries(STATUS_META)
            .map(
              ([key, meta]) => `
            <button type="button" class="status-opt ${key} ${d.status === key ? 'active' : ''}" data-ed-status="${key}">
              ${meta.emoji} ${meta.label}
            </button>`
            )
            .join('')}
        </div>
      </div>

      <div class="field">
        <span class="field-label">標籤 <span class="field-sub">點下方常用標籤直接開關，或自行輸入</span></span>
        <div class="tags-editor" id="ed-tags-list">
          ${renderEditableTagsHtml(d.tags)}
        </div>
        <details class="quick-tags-details">
          <summary>
            <span>🏷️ 快速點選常用模具與風味標籤</span>
            <span>展開 ▾</span>
          </summary>
          <div class="quick-tags-body" id="ed-quick-tags"></div>
        </details>
        <div class="tag-add-row">
          <input id="ed-new-tag" class="input" type="text" placeholder="新增自訂標籤（如：帶去公司、減糖）" />
          <button type="button" class="btn btn-soft btn-sm" id="btn-add-tag">加入</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="ed-intro">簡介與風味特色 <span class="field-sub">選填</span></label>
        <textarea id="ed-intro" class="textarea auto-grow" rows="4" placeholder="口感特色、成品狀態…">${escapeHtml(d.intro)}</textarea>
      </div>

      <div class="field">
        <label class="field-label" for="ed-calories">⚡ 熱量估算 <span class="field-sub">選填，貼上含「熱量估算：」會自動抓取</span></label>
        <input id="ed-calories" class="input" type="text" placeholder="例如：整條約 1,920 kcal，切 8 片每片約 240 kcal" value="${escapeHtml(d.calories)}" />
      </div>

      <div class="field">
        <label class="field-label" for="ed-baking">🔥 烘烤參數 <span class="field-sub">一行一條，非烘焙可留空</span></label>
        <textarea id="ed-baking" class="textarea auto-grow" rows="5" placeholder="預熱：上火 180°C / 下火 170°C&#10;烘烤：35 分鐘（12 分鐘劃線）">${escapeHtml((d.bakingParams || []).join('\n'))}</textarea>
      </div>

      <div class="field">
        <label class="field-label" for="ed-equipment">🧰 模具與設備 <span class="field-sub">一行一項，可留空</span></label>
        <textarea id="ed-equipment" class="textarea auto-grow" rows="4" placeholder="16×6cm 不沾磅蛋糕模&#10;電動打蛋器、刮刀">${escapeHtml((d.equipment || []).join('\n'))}</textarea>
      </div>

      <div class="field">
        <label class="field-label" for="ed-ingredients">
          🥣 材料清單
          <span class="field-sub">格式：名稱 | 重量 | 百分比 | 備註，[分組名]</span>
        </label>
        <textarea id="ed-ingredients" class="textarea tall auto-grow" rows="12" placeholder="[麵糊]&#10;埃及豔后低筋麵粉 | 100g | 100% | 過篩&#10;無鹽奶油 | 90g | 90% | 室溫軟化">${escapeHtml(ingredientsToText(d.ingredients))}</textarea>
      </div>

      <div class="field">
        <label class="field-label" for="ed-steps">
          👩‍🍳 製作步驟
          <span class="field-sub">獨立一行寫 [小標題] 或 ## 小標題 就會自動分區（例如 [混合液體]）</span>
        </label>
        <textarea id="ed-steps" class="textarea tall auto-grow" rows="12" placeholder="[混合液體]&#10;1. 鮮奶微波加熱 30 秒&#10;2. 加入細砂糖與鹽拌勻&#10;&#10;[混合乾粉與水合靜置：靜置 30 分鐘｜自然起筋]&#10;3. 秤好高筋麵粉倒入酵母">${escapeHtml(stepsToText(d.steps))}</textarea>
      </div>

      <div class="field">
        <label class="field-label" for="ed-tips">💡 備註與小撇步 <span class="field-sub">一行一條（含保存／微波復熱建議）</span></label>
        <textarea id="ed-tips" class="textarea auto-grow" rows="5" placeholder="冷凍保存可放 3 週，公司微波 15 秒即可復熱">${escapeHtml((d.tips || []).join('\n'))}</textarea>
      </div>
    </form>

    <div class="sticky-save-bar">
      <button type="button" class="btn btn-primary btn-block" id="btn-save-recipe">
        ${isEdit ? '💾 儲存修改' : '✅ 儲存到食譜手帳'}
      </button>
    </div>
  `;
}

function renderEditableTagsHtml(tags = []) {
  if (tags.length === 0) {
    return '<span style="font-size:0.8rem;color:var(--ink-muted);">尚無標籤</span>';
  }
  return tags
    .map(
      (t) => `
    <span class="editable-tag">
      #${escapeHtml(t)}
      <button type="button" data-remove-tag="${escapeHtml(t)}" aria-label="移除標籤 ${escapeHtml(t)}">×</button>
    </span>`
    )
    .join('');
}

function bindStructuredEditorEvents({ onSave }) {
  const d = state.draft;

  // 狀態切換
  mainViewEl.querySelectorAll('[data-ed-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      d.status = btn.dataset.edStatus;
      mainViewEl.querySelectorAll('[data-ed-status]').forEach((b) => {
        b.classList.toggle('active', b.dataset.edStatus === d.status);
      });
    });
  });

  // 文字框依內容自動撐開（一次看多行，不擠在小框框）
  const autoResizeTextarea = (el) => {
    el.style.height = 'auto';
    const maxH = el.classList.contains('tall') ? 640 : 360;
    const minH = el.classList.contains('tall') ? 300 : 130;
    const targetH = Math.min(maxH, Math.max(minH, el.scrollHeight + 6));
    el.style.height = `${targetH}px`;
  };
  mainViewEl.querySelectorAll('textarea.auto-grow').forEach((ta) => {
    autoResizeTextarea(ta);
    ta.addEventListener('input', () => autoResizeTextarea(ta));
  });

  // 標籤管理（已選列表 + 可自訂編輯的快速點選標籤庫）
  const renderQuickTagsPicker = () => {
    const quickEl = document.getElementById('ed-quick-tags');
    if (!quickEl) return;

    const managing = state.manageQuickTags;
    const existingCustomTags = getAllTagsSorted()
      .map((x) => x.tag)
      .filter((t) => getTagGroupId(t) === 'custom');

    let html = `
      <div class="quick-tags-toolbar">
        <span class="quick-tags-hint">
          ${managing ? '點 × 可刪除常用標籤，或在各分類新增常用標籤' : '點一下即可套用／取消標籤'}
        </span>
        <div style="display:flex;gap:6px;">
          ${
            managing
              ? '<button type="button" class="btn btn-secondary btn-sm" id="btn-reset-presets">恢復預設</button>'
              : ''
          }
          <button type="button" class="btn ${managing ? 'btn-primary' : 'btn-soft'} btn-sm" id="btn-toggle-manage-presets">
            ${managing ? '✓ 完成編輯' : '⚙️ 編輯標籤庫'}
          </button>
        </div>
      </div>
    `;

    for (const group of state.tagPresets) {
      html += `
        <div class="tag-group-block">
          <div class="tag-group-title">${escapeHtml(group.label)}</div>
          <div class="tag-wrap-grid">
            ${
              group.tags.length > 0
                ? group.tags
                    .map((t) => {
                      if (managing) {
                        return `
                        <button type="button" class="tag-pick-chip manage-mode" data-delete-preset-group="${escapeHtml(group.id)}" data-delete-preset-tag="${escapeHtml(t)}" title="刪除常用標籤">
                          <span>#${escapeHtml(t)}</span>
                          <span class="tag-pick-del">×</span>
                        </button>`;
                      }
                      const isSelected = d.tags.includes(t);
                      return `
                      <button type="button" class="tag-pick-chip ${isSelected ? 'selected' : ''}" data-quick-tag="${escapeHtml(t)}">
                        ${isSelected ? '✓ ' : ''}#${escapeHtml(t)}
                      </button>`;
                    })
                    .join('')
                : '<span style="font-size:0.78rem;color:var(--ink-muted);">（此分類目前沒有標籤）</span>'
            }
          </div>
          ${
            managing
              ? `
            <div class="quick-preset-add-row">
              <input type="text" class="input" data-add-preset-input="${escapeHtml(group.id)}" placeholder="新增標籤到「${escapeHtml(group.label)}」…" />
              <button type="button" class="btn btn-soft btn-sm" data-add-preset-btn="${escapeHtml(group.id)}">＋新增</button>
            </div>`
              : ''
          }
        </div>
      `;
    }

    if (!managing && existingCustomTags.length > 0) {
      html += `
        <div class="tag-group-block">
          <div class="tag-group-title">🏷️ 其他已用過的標籤</div>
          <div class="tag-wrap-grid">
            ${existingCustomTags
              .map((t) => {
                const isSelected = d.tags.includes(t);
                return `
                <button type="button" class="tag-pick-chip ${isSelected ? 'selected' : ''}" data-quick-tag="${escapeHtml(t)}">
                  ${isSelected ? '✓ ' : ''}#${escapeHtml(t)}
                </button>`;
              })
              .join('')}
          </div>
        </div>
      `;
    }

    quickEl.innerHTML = html;
  };

  const refreshTags = () => {
    const container = document.getElementById('ed-tags-list');
    container.innerHTML = renderEditableTagsHtml(d.tags);
    container.querySelectorAll('[data-remove-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        d.tags = d.tags.filter((t) => t !== btn.dataset.removeTag);
        refreshTags();
      });
    });
    renderQuickTagsPicker();
  };
  refreshTags();

  const quickTagsContainer = document.getElementById('ed-quick-tags');
  if (quickTagsContainer) {
    const addPresetToGroup = (groupId) => {
      const input = quickTagsContainer.querySelector(`[data-add-preset-input="${groupId}"]`);
      if (!input) return;
      const val = input.value.trim().replace(/^#/, '');
      if (!val) return;
      const group = state.tagPresets.find((g) => g.id === groupId);
      if (group && !group.tags.includes(val)) {
        group.tags.push(val);
        persistTagPresets();
        showToast(`已將 #${val} 加入常用標籤`);
      }
      renderQuickTagsPicker();
    };

    quickTagsContainer.addEventListener('click', (e) => {
      if (e.target.closest('#btn-toggle-manage-presets')) {
        state.manageQuickTags = !state.manageQuickTags;
        renderQuickTagsPicker();
        return;
      }

      if (e.target.closest('#btn-reset-presets')) {
        state.tagPresets = getDefaultTagPresets();
        persistTagPresets();
        showToast('已恢復預設快速標籤庫');
        renderQuickTagsPicker();
        return;
      }

      const delBtn = e.target.closest('[data-delete-preset-tag]');
      if (delBtn) {
        const gId = delBtn.dataset.deletePresetGroup;
        const tag = delBtn.dataset.deletePresetTag;
        const group = state.tagPresets.find((g) => g.id === gId);
        if (group) {
          group.tags = group.tags.filter((t) => t !== tag);
          persistTagPresets();
          showToast(`已從常用標籤移除 #${tag}`);
          renderQuickTagsPicker();
        }
        return;
      }

      const addBtn = e.target.closest('[data-add-preset-btn]');
      if (addBtn) {
        addPresetToGroup(addBtn.dataset.addPresetBtn);
        return;
      }

      const btn = e.target.closest('[data-quick-tag]');
      if (!btn) return;
      const tag = btn.dataset.quickTag;
      if (d.tags.includes(tag)) {
        d.tags = d.tags.filter((t) => t !== tag);
      } else {
        d.tags.push(tag);
      }
      refreshTags();
    });

    quickTagsContainer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-add-preset-input]')) {
        e.preventDefault();
        addPresetToGroup(e.target.dataset.addPresetInput);
      }
    });
  }

  const addTag = () => {
    const input = document.getElementById('ed-new-tag');
    const val = input.value.trim().replace(/^#/, '');
    if (!val) return;
    if (!d.tags.includes(val)) {
      d.tags.push(val);
      refreshTags();
    }
    input.value = '';
  };

  document.getElementById('btn-add-tag').addEventListener('click', addTag);
  document.getElementById('ed-new-tag').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag();
    }
  });

  // 儲存按鈕
  document.getElementById('btn-save-recipe').addEventListener('click', () => {
    const title = document.getElementById('ed-title').value.trim();
    if (!title) {
      showToast('請填寫食譜名稱');
      document.getElementById('ed-title').focus();
      return;
    }

    const splitCleanLines = (val) =>
      String(val || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

    const formData = {
      title,
      status: d.status || 'todo',
      tags: [...d.tags],
      intro: document.getElementById('ed-intro').value.trim(),
      calories: document.getElementById('ed-calories').value.trim(),
      bakingParams: splitCleanLines(document.getElementById('ed-baking').value),
      equipment: splitCleanLines(document.getElementById('ed-equipment').value),
      ingredients: textToIngredients(document.getElementById('ed-ingredients').value),
      steps: textToSteps(document.getElementById('ed-steps').value),
      tips: splitCleanLines(document.getElementById('ed-tips').value),
      rawText: d.rawText || ''
    };

    onSave(formData);
  });
}

/* ==========================================================================
   SYNC & SETTINGS VIEW — GAS Google Drive JSON 備份 + 本機 JSON 匯出入
   ========================================================================== */

function renderSyncView() {
  const s = state.settings;

  topBarEl.innerHTML = `
    <div class="top-bar-left">
      <button type="button" class="icon-btn subtle" id="btn-back">← 返回</button>
      <h2 class="page-title">備份與設定</h2>
    </div>
  `;

  document.getElementById('btn-back').addEventListener('click', () => navigate('#home'));

  mainViewEl.innerHTML = `
    <section class="form-card">
      <div class="section-head" style="margin-bottom:0;">
        <h3 class="section-title">☁️ Google Drive JSON 備份（GAS）</h3>
      </div>

      <div class="sync-status-box">
        <div>本機食譜數量：<strong>${state.recipes.length} 道</strong></div>
        <div>
          同步狀態：${
            s.hasUnsyncedChanges
              ? '<span class="sync-flag-dirty">🟠 有尚未備份到雲端的變更</span>'
              : s.lastBackupAt
              ? '<span class="sync-flag-clean">✓ 已與上次雲端備份同步</span>'
              : '<span>尚未建立雲端備份</span>'
          }
        </div>
        <div>上次雲端備份：<strong>${escapeHtml(formatDateTime(s.lastBackupAt))}</strong></div>
        <div>上次雲端還原：<strong>${escapeHtml(formatDateTime(s.lastRestoreAt))}</strong></div>
      </div>

      <div class="field">
        <label class="field-label" for="gas-url">GAS Web App 網址</label>
        <input
          id="gas-url"
          class="input"
          type="url"
          placeholder="https://script.google.com/macros/s/.../exec"
          value="${escapeHtml(s.gasUrl)}"
        />
      </div>

      <div class="field">
        <label class="field-label" for="gas-token">自訂備份密鑰（Token）</label>
        <input
          id="gas-token"
          class="input"
          type="password"
          placeholder="與 Code.gs 中 SECRET_TOKEN 一致"
          value="${escapeHtml(s.gasToken)}"
        />
      </div>

      <div class="sync-btn-grid">
        <button type="button" class="btn btn-secondary btn-sm" id="btn-save-gas">儲存連線設定</button>
        <button type="button" class="btn btn-soft btn-sm" id="btn-test-gas">測試連線</button>
      </div>

      <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />

      <div class="sync-btn-grid">
        <button type="button" class="btn btn-primary" id="btn-gas-backup">⬆️ 備份到 Drive</button>
        <button type="button" class="btn btn-secondary" id="btn-gas-restore">⬇️ 從 Drive 還原</button>
      </div>

      <div class="help-callout">
        <strong>小提醒：</strong>備份檔會存在你 Google Drive 的 <code>RecipeBookBackup/recipes-backup.json</code>，每次覆蓋前 GAS 會自動保留上一版到 <code>recipes-backup.prev.json</code> 防手滑！
      </div>
    </section>

    <section class="form-card">
      <div class="section-head" style="margin-bottom:0;">
        <h3 class="section-title">💾 本機 JSON 檔案備份</h3>
      </div>
      <p style="margin:0;font-size:0.84rem;color:var(--ink-secondary);">
        不透過 GAS 也能直接把所有食譜下載成 <code>.json</code> 檔案保存，或從檔案匯入。
      </p>
      <div class="sync-btn-grid">
        <button type="button" class="btn btn-secondary" id="btn-local-export">下載 JSON</button>
        <button type="button" class="btn btn-secondary" id="btn-local-import">匯入 JSON</button>
      </div>
      <input type="file" id="local-json-file" accept=".json,application/json" hidden />
    </section>
  `;

  const readGasInputs = () => {
    const gasUrl = document.getElementById('gas-url').value.trim();
    const gasToken = document.getElementById('gas-token').value.trim();
    state.settings = saveSettings({ gasUrl, gasToken });
    return { gasUrl, gasToken };
  };

  document.getElementById('btn-save-gas').addEventListener('click', () => {
    readGasInputs();
    showToast('已儲存 GAS 連線設定');
  });

  document.getElementById('btn-test-gas').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const { gasUrl, gasToken } = readGasInputs();
    btn.disabled = true;
    btn.textContent = '連線中…';
    try {
      const res = await pingGas(gasUrl, gasToken);
      const info = res.hasBackup
        ? `連線成功！雲端已有備份（${formatDateTime(res.lastUpdated)}）`
        : '連線成功！雲端尚未建立備份檔，現在可以按「備份到 Drive」';
      showToast(info, 3400);
    } catch (err) {
      showToast(err.message, 3800);
    } finally {
      btn.disabled = false;
      btn.textContent = '測試連線';
    }
  });

  document.getElementById('btn-gas-backup').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const { gasUrl, gasToken } = readGasInputs();
    btn.disabled = true;
    btn.textContent = '備份中…';
    try {
      const payload = buildBackupPayload(state.recipes, state.tagPresets);
      const res = await backupToGas(gasUrl, gasToken, payload);
      state.settings = saveSettings({
        lastBackupAt: res.savedAt || new Date().toISOString(),
        hasUnsyncedChanges: false
      });
      showToast(`已成功備份 ${res.count} 道食譜到 Google Drive！`, 3000);
      renderSyncView();
    } catch (err) {
      showToast(err.message, 4000);
      btn.disabled = false;
      btn.textContent = '⬆️ 備份到 Drive';
    }
  });

  document.getElementById('btn-gas-restore').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const { gasUrl, gasToken } = readGasInputs();
    btn.disabled = true;
    btn.textContent = '讀取中…';
    try {
      const res = await restoreFromGas(gasUrl, gasToken);
      const incoming = extractRecipesFromPayload(res.data);
      promptRestoreChoice({
        incoming,
        incomingTagPresets: Array.isArray(res.data?.tagPresets) ? res.data.tagPresets : null,
        sourceLabel: `Google Drive 備份（${formatDateTime(res.lastUpdated || res.data?.exportedAt)}）`,
        isCloud: true
      });
    } catch (err) {
      showToast(err.message, 4000);
    } finally {
      btn.disabled = false;
      btn.textContent = '⬇️ 從 Drive 還原';
    }
  });

  // 本機匯出 JSON
  document.getElementById('btn-local-export').addEventListener('click', () => {
    const payload = buildBackupPayload(state.recipes, state.tagPresets);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const today = formatToday().replace(/\//g, '');
    a.href = url;
    a.download = `recipes-backup-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已下載 ${state.recipes.length} 道食譜 JSON 檔`);
  });

  // 本機匯入 JSON
  const fileInput = document.getElementById('local-json-file');
  document.getElementById('btn-local-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const incoming = extractRecipesFromPayload(parsed);
      promptRestoreChoice({
        incoming,
        incomingTagPresets: Array.isArray(parsed?.tagPresets) ? parsed.tagPresets : null,
        sourceLabel: `本機檔案「${file.name}」`,
        isCloud: false
      });
    } catch (err) {
      showToast(`讀取 JSON 失敗：${err.message}`, 3600);
    } finally {
      fileInput.value = '';
    }
  });
}

function promptRestoreChoice({ incoming, incomingTagPresets = null, sourceLabel, isCloud }) {
  const applyTagPresets = (markDirty) => {
    if (incomingTagPresets && incomingTagPresets.length > 0) {
      state.tagPresets = incomingTagPresets;
      persistTagPresets({ markDirty });
    }
  };
  openModal({
    title: `找到 ${incoming.length} 道食譜`,
    body: `來源：${sourceLabel}。目前本機有 ${state.recipes.length} 道食譜，請問要如何還原？`,
    actions: [
      {
        label: '合併還原（保留雙方不重複的，重複的取較新版本）',
        variant: 'btn-primary',
        onClick: () => {
          state.recipes = mergeRecipes(state.recipes, incoming);
          persistRecipes({ markDirty: true });
          applyTagPresets(true);
          if (isCloud) {
            state.settings = saveSettings({ lastRestoreAt: new Date().toISOString() });
          }
          showToast(`合併完成！目前共 ${state.recipes.length} 道食譜`);
          renderSyncView();
        }
      },
      {
        label: '完整覆蓋本機（完全改用備份內容）',
        variant: 'btn-danger',
        onClick: () => {
          state.recipes = incoming;
          persistRecipes({ markDirty: !isCloud });
          applyTagPresets(!isCloud);
          if (isCloud) {
            state.settings = saveSettings({
              lastRestoreAt: new Date().toISOString(),
              hasUnsyncedChanges: false
            });
          }
          showToast(`已完整還原 ${state.recipes.length} 道食譜`);
          renderSyncView();
        }
      },
      { label: '取消', variant: 'btn-secondary' }
    ]
  });
}

/* ==========================================================================
   Init & Service Worker Registration
   ========================================================================== */

fabAddEl.addEventListener('click', () => {
  state.draft = createEmptyDraft();
  state.pasteRaw = '';
  navigate('#paste');
});

window.addEventListener('hashchange', handleRoute);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch((err) => {
    console.warn('Service Worker 註冊略過:', err);
  });
}

handleRoute();
