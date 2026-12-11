import { createSeedRecipes } from './seed.js';
import { TAG_GROUPS } from './parser.js';

const KEYS = {
  RECIPES: 'recipe_book_v1_recipes',
  CHECKS: 'recipe_book_v1_checks',
  SETTINGS: 'recipe_book_v1_settings',
  TAG_PRESETS: 'recipe_book_v1_tag_presets'
};

export function getDefaultTagPresets() {
  return [
    {
      id: 'equipment',
      label: TAG_GROUPS.equipment.label,
      tags: [...TAG_GROUPS.equipment.tags]
    },
    {
      id: 'flavor',
      label: TAG_GROUPS.flavor.label,
      tags: [...TAG_GROUPS.flavor.tags]
    },
    {
      id: 'scene',
      label: '📌 常用場景',
      tags: ['帶去公司', '冷凍友善', '減糖', '快手料理']
    }
  ];
}

export function loadTagPresets() {
  try {
    const raw = localStorage.getItem(KEYS.TAG_PRESETS);
    if (!raw) return getDefaultTagPresets();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return getDefaultTagPresets();
    return parsed.map((g, idx) => ({
      id: String(g.id || `group-${idx}`),
      label: String(g.label || '自訂分類'),
      tags: Array.isArray(g.tags) ? [...new Set(g.tags.map((t) => String(t).trim()).filter(Boolean))] : []
    }));
  } catch {
    return getDefaultTagPresets();
  }
}

export function saveTagPresets(presets) {
  localStorage.setItem(KEYS.TAG_PRESETS, JSON.stringify(presets));
}

export function generateId(prefix = 'rec') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeStatus(status) {
  if (status === 'tweaking') return 'okay';
  return ['todo', 'favorite', 'good', 'okay'].includes(status) ? status : 'todo';
}

export function loadRecipes() {
  try {
    const raw = localStorage.getItem(KEYS.RECIPES);
    if (raw === null) {
      const seeds = createSeedRecipes();
      saveRecipes(seeds);
      return seeds;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((r) => ({
          ...r,
          status: normalizeStatus(r?.status),
          pinned: Boolean(r?.pinned),
          pinnedAt: Number(r?.pinnedAt) || 0
        }))
      : [];
  } catch (err) {
    console.error('讀取食譜失敗:', err);
    return [];
  }
}

export function saveRecipes(recipes) {
  localStorage.setItem(KEYS.RECIPES, JSON.stringify(recipes));
}

function loadAllChecks() {
  try {
    const raw = localStorage.getItem(KEYS.CHECKS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveAllChecks(map) {
  localStorage.setItem(KEYS.CHECKS, JSON.stringify(map));
}

export function getCheckState(recipeId) {
  const all = loadAllChecks();
  return Array.isArray(all[recipeId]) ? new Set(all[recipeId]) : new Set();
}

export function toggleCheckItem(recipeId, itemKey) {
  const all = loadAllChecks();
  const set = new Set(Array.isArray(all[recipeId]) ? all[recipeId] : []);
  if (set.has(itemKey)) {
    set.delete(itemKey);
  } else {
    set.add(itemKey);
  }
  all[recipeId] = [...set];
  saveAllChecks(all);
  return set;
}

export function resetCheckState(recipeId) {
  const all = loadAllChecks();
  delete all[recipeId];
  saveAllChecks(all);
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEYS.SETTINGS);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      gasUrl: parsed.gasUrl || '',
      gasToken: parsed.gasToken || '',
      lastBackupAt: parsed.lastBackupAt || null,
      lastRestoreAt: parsed.lastRestoreAt || null,
      hasUnsyncedChanges: Boolean(parsed.hasUnsyncedChanges)
    };
  } catch {
    return {
      gasUrl: '',
      gasToken: '',
      lastBackupAt: null,
      lastRestoreAt: null,
      hasUnsyncedChanges: false
    };
  }
}

export function saveSettings(partial) {
  const next = { ...loadSettings(), ...partial };
  localStorage.setItem(KEYS.SETTINGS, JSON.stringify(next));
  return next;
}

export function buildBackupPayload(recipes, tagPresets = null) {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    count: recipes.length,
    tagPresets: tagPresets || loadTagPresets(),
    recipes
  };
}

export function extractRecipesFromPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('JSON 格式不正確');
  }
  const list = Array.isArray(payload) ? payload : payload.recipes;
  if (!Array.isArray(list)) {
    throw new Error('找不到有效的食譜陣列（recipes）');
  }
  // 基本欄位正規化
  return list
    .filter((r) => r && typeof r === 'object')
    .map((r) => ({
      id: r.id || generateId(),
      title: String(r.title || '未命名食譜'),
      intro: String(r.intro || ''),
      calories: String(r.calories || ''),
      equipment: Array.isArray(r.equipment) ? r.equipment : [],
      bakingParams: Array.isArray(r.bakingParams) ? r.bakingParams : [],
      ingredients: Array.isArray(r.ingredients) ? r.ingredients : [],
      steps: Array.isArray(r.steps) ? r.steps : [],
      tips: Array.isArray(r.tips) ? r.tips : [],
      tags: Array.isArray(r.tags) ? r.tags : [],
      status: normalizeStatus(r.status),
      pinned: Boolean(r.pinned),
      pinnedAt: Number(r.pinnedAt) || 0,
      notes: Array.isArray(r.notes) ? r.notes : [],
      rawText: String(r.rawText || ''),
      createdAt: Number(r.createdAt) || Date.now(),
      updatedAt: Number(r.updatedAt) || Date.now()
    }));
}

export function mergeRecipes(localRecipes, incomingRecipes) {
  const map = new Map();
  for (const r of localRecipes) {
    map.set(r.id, r);
  }
  for (const r of incomingRecipes) {
    const existing = map.get(r.id);
    if (!existing || (r.updatedAt || 0) >= (existing.updatedAt || 0)) {
      map.set(r.id, r);
    }
  }
  return [...map.values()].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
