'use strict';

// ─── Constants ───────────────────────────────────────────
const USER_NAME = 'Noam';

const STORAGE_KEYS = {
  targets:     'mt_targets',
  detailedLog: 'mt_detailed',   // last 7 days: { "YYYY-MM-DD": [meals] }
  summaryLog:  'mt_summary',    // last 30 days: { "YYYY-MM-DD": {calories,...} }
  apiKey:      'mt_usda_key',
};

const DEFAULT_TARGETS = {
  calories: 2000,
  protein:  150,
  carbs:    200,
  fat:      65,
  fiber:    30,
};

// USDA FoodData Central
const USDA_BASE = 'https://api.nal.usda.gov/fdc/v1';

// Nutrient IDs in USDA FDC
const NUTRIENT_IDS = {
  calories: 1008,   // Energy (kcal)
  protein:  1003,   // Protein
  fat:      1004,   // Total lipid (fat)
  carbs:    1005,   // Carbohydrate, by difference
  fiber:    1079,   // Fiber, total dietary
};

// ─── API Helpers ─────────────────────────────────────────
function getApiKey() {
  return localStorage.getItem(STORAGE_KEYS.apiKey) || '';
}

function hasApiKey() {
  return getApiKey().length > 0;
}

/**
 * Search USDA FDC for foods matching a query string.
 * Returns an array of food result objects.
 */
async function usdaSearch(query) {
  const key = getApiKey();
  const url = `${USDA_BASE}/foods/search?query=${encodeURIComponent(query)}&api_key=${encodeURIComponent(key)}&pageSize=10&dataType=Foundation,SR%20Legacy,Branded`;
  const res = await fetch(url);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error?.message || `USDA API error ${res.status}`);
  }
  const data = await res.json();
  return data.foods || [];
}

/**
 * Get detailed nutrient data for a specific food by fdcId.
 */
async function usdaGetFood(fdcId) {
  const key = getApiKey();
  const url = `${USDA_BASE}/food/${fdcId}?api_key=${encodeURIComponent(key)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`USDA API error ${res.status}`);
  return res.json();
}

/**
 * Extract a nutrient value from a food's nutrient array by nutrientId.
 * USDA returns nutrients per 100g for Foundation/SR Legacy foods.
 */
function getNutrientValue(nutrients, nutrientId) {
  const n = nutrients.find(n =>
    (n.nutrientId || n.nutrient?.id) === nutrientId
  );
  return n ? (n.value ?? n.amount ?? 0) : 0;
}

/**
 * Build a standard macro object from a USDA food item (search result or detail).
 * @param {object} food   - USDA food object
 * @param {number} grams  - serving size in grams (default 100)
 */
function usdaFoodToMacros(food, grams = 100) {
  const nutrients = food.foodNutrients || [];
  const per100 = {
    calories: getNutrientValue(nutrients, NUTRIENT_IDS.calories),
    protein:  getNutrientValue(nutrients, NUTRIENT_IDS.protein),
    fat:      getNutrientValue(nutrients, NUTRIENT_IDS.fat),
    carbs:    getNutrientValue(nutrients, NUTRIENT_IDS.carbs),
    fiber:    getNutrientValue(nutrients, NUTRIENT_IDS.fiber),
  };

  const ratio = grams / 100;
  return {
    name:     `${food.description} (${grams}g)`,
    calories: round2(per100.calories * ratio),
    protein:  round2(per100.protein  * ratio),
    fat:      round2(per100.fat      * ratio),
    carbs:    round2(per100.carbs    * ratio),
    fiber:    round2(per100.fiber    * ratio),
  };
}

// ─── State ───────────────────────────────────────────────
let currentPage      = 'dashboard';
let pendingMealItems = [];
let selectedFood     = null;   // USDA food object from search results

// ─── Storage Helpers ─────────────────────────────────────
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function getTargets() {
  return JSON.parse(localStorage.getItem(STORAGE_KEYS.targets) || JSON.stringify(DEFAULT_TARGETS));
}
function saveTargets(t) {
  localStorage.setItem(STORAGE_KEYS.targets, JSON.stringify(t));
}

function getDetailedLog() {
  return JSON.parse(localStorage.getItem(STORAGE_KEYS.detailedLog) || '{}');
}
function saveDetailedLog(log) {
  const keys = Object.keys(log).sort().reverse().slice(0, 7);
  const pruned = {};
  keys.forEach(k => pruned[k] = log[k]);
  localStorage.setItem(STORAGE_KEYS.detailedLog, JSON.stringify(pruned));
}

function getSummaryLog() {
  return JSON.parse(localStorage.getItem(STORAGE_KEYS.summaryLog) || '{}');
}
function saveSummaryLog(log) {
  const keys = Object.keys(log).sort().reverse().slice(0, 30);
  const pruned = {};
  keys.forEach(k => pruned[k] = log[k]);
  localStorage.setItem(STORAGE_KEYS.summaryLog, JSON.stringify(pruned));
}

function getTodayMeals() {
  return getDetailedLog()[today()] || [];
}
function saveTodayMeals(meals) {
  const log = getDetailedLog();
  log[today()] = meals;
  saveDetailedLog(log);
  const slog = getSummaryLog();
  slog[today()] = computeDaySummary(meals);
  saveSummaryLog(slog);
}

function computeDaySummary(meals) {
  return meals.reduce((acc, m) => {
    acc.calories += m.calories;
    acc.protein  += m.protein;
    acc.carbs    += m.carbs;
    acc.fat      += m.fat;
    acc.fiber    += m.fiber;
    return acc;
  }, { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 });
}

// ─── Greeting ────────────────────────────────────────────
function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return `Good morning, ${USER_NAME}! 🌅`;
  if (h < 17) return `Good afternoon, ${USER_NAME}! ☀️`;
  return `Good evening, ${USER_NAME}! 🌙`;
}
function formatDate(dateStr) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}
function formatDateShort(dateStr) {
  return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// ─── Navigation ───────────────────────────────────────────
function navigate(page) {
  currentPage = page;
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));

  const pageEl = document.getElementById(`page-${page}`);
  const navEl  = document.getElementById(`nav-${page}`);
  if (pageEl) pageEl.classList.add('active');
  if (navEl)  navEl.classList.add('active');
  document.getElementById('sidebar').classList.remove('open');

  if (page === 'dashboard') renderDashboard();
  if (page === 'history')   renderHistory();
  if (page === 'targets')   renderTargets();
  if (page === 'settings')  renderSettings();
  if (page === 'log') {
    document.getElementById('log-api-warn').style.display = hasApiKey() ? 'none' : '';
  }
}

// ─── Dashboard ────────────────────────────────────────────
function renderDashboard() {
  document.getElementById('dash-greeting').textContent = getGreeting();
  document.getElementById('dash-date').textContent = formatDate(today());

  const meals   = getTodayMeals();
  const targets = getTargets();
  const totals  = computeDaySummary(meals);

  // Calorie ring
  const pct = targets.calories > 0 ? Math.min(totals.calories / targets.calories, 1) : 0;
  const offset = 502.65 - pct * 502.65;
  const ring = document.getElementById('ring-cal');
  ring.style.strokeDashoffset = offset;
  ring.style.stroke = totals.calories > targets.calories
    ? 'var(--fat)'
    : pct >= 0.9 ? 'var(--carbs)' : 'var(--accent)';

  document.getElementById('ring-cal-val').textContent = Math.round(totals.calories);
  document.getElementById('ring-cal-sub').textContent = `of ${targets.calories} kcal goal`;

  renderMacroBar('protein', totals.protein, targets.protein);
  renderMacroBar('carbs',   totals.carbs,   targets.carbs);
  renderMacroBar('fat',     totals.fat,     targets.fat);
  renderMacroBar('fiber',   totals.fiber,   targets.fiber);

  // Meals list
  const list  = document.getElementById('meals-list');
  const empty = document.getElementById('meals-empty');
  document.getElementById('meal-count').textContent = `${meals.length} meal${meals.length !== 1 ? 's' : ''}`;
  list.querySelectorAll('.meal-item').forEach(el => el.remove());

  if (meals.length === 0) {
    empty.style.display = '';
  } else {
    empty.style.display = 'none';
    meals.forEach((m, i) => {
      const li = document.createElement('li');
      li.className = 'meal-item';
      li.innerHTML = `
        <span class="meal-item-icon">${mealIcon(m.name)}</span>
        <div class="meal-item-body">
          <div class="meal-item-name">${escHtml(m.name)}</div>
          <div class="meal-item-macros">P ${fmt(m.protein)}g · C ${fmt(m.carbs)}g · F ${fmt(m.fat)}g · Fiber ${fmt(m.fiber)}g</div>
        </div>
        <span class="meal-item-cal">${Math.round(m.calories)} kcal</span>
        <button class="meal-item-del" data-idx="${i}" title="Remove meal">✕</button>
      `;
      list.appendChild(li);
    });
    list.querySelectorAll('.meal-item-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const meals = getTodayMeals();
        meals.splice(parseInt(btn.dataset.idx), 1);
        saveTodayMeals(meals);
        renderDashboard();
        showToast('Meal removed');
      });
    });
  }
}

function renderMacroBar(macro, value, target) {
  const pct = target > 0 ? Math.min((value / target) * 100, 110) : 0;
  document.getElementById(`bar-${macro}`).style.width = `${pct}%`;
  document.getElementById(`val-${macro}`).textContent = fmt(value);
  document.getElementById(`goal-${macro}`).textContent = target;
}

function mealIcon(name) {
  const n = name.toLowerCase();
  if (n.includes('breakfast') || n.includes('morning')) return '🍳';
  if (n.includes('lunch'))   return '🥗';
  if (n.includes('dinner'))  return '🍽️';
  if (n.includes('snack'))   return '🍎';
  if (n.includes('shake') || n.includes('protein') || n.includes('smoothie')) return '🥤';
  if (n.includes('coffee'))  return '☕';
  return '🍴';
}

// ─── Log Meal ─────────────────────────────────────────────
function setupLogMeal() {
  const searchInput = document.getElementById('food-search');
  const sugList     = document.getElementById('food-suggestions');
  let searchTimer;

  // Autocomplete search with 400ms debounce
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    selectedFood = null;
    const q = searchInput.value.trim();

    if (q.length < 2) { sugList.classList.remove('open'); return; }

    if (!hasApiKey()) {
      sugList.innerHTML = '<li style="color:var(--text-dim);font-size:0.85rem">⚠️ Set your USDA API key first</li>';
      sugList.classList.add('open');
      return;
    }

    const loading = document.getElementById('nl-loading');
    loading.style.display = '';

    searchTimer = setTimeout(async () => {
      try {
        const foods = await usdaSearch(q);
        loading.style.display = 'none';
        sugList.innerHTML = '';
        if (foods.length === 0) { sugList.classList.remove('open'); return; }

        foods.slice(0, 8).forEach(food => {
          const li = document.createElement('li');
          const nutrients = food.foodNutrients || [];
          const cals = getNutrientValue(nutrients, NUTRIENT_IDS.calories);
          const prot = getNutrientValue(nutrients, NUTRIENT_IDS.protein);
          const carb = getNutrientValue(nutrients, NUTRIENT_IDS.carbs);
          const fat  = getNutrientValue(nutrients, NUTRIENT_IDS.fat);

          li.innerHTML = `
            <div>${escHtml(food.description)}</div>
            <div class="sug-macro">per 100g · ${Math.round(cals)} kcal · P ${fmt(prot)}g · C ${fmt(carb)}g · F ${fmt(fat)}g</div>
          `;
          li.addEventListener('mousedown', () => {
            selectedFood = food;
            searchInput.value = food.description;
            sugList.classList.remove('open');
          });
          sugList.appendChild(li);
        });
        sugList.classList.add('open');
      } catch (err) {
        loading.style.display = 'none';
        showToast(`Search error: ${err.message}`);
      }
    }, 400);
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-wrap')) sugList.classList.remove('open');
  });

  // Add food item to pending meal
  document.getElementById('btn-add-food').addEventListener('click', async () => {
    if (!selectedFood) { showToast('Please select a food from the list'); return; }
    const grams = parseFloat(document.getElementById('food-qty').value) || 100;

    let macros;
    // If search result has nutrients, use directly (faster, no extra API call)
    const nutrients = selectedFood.foodNutrients || [];
    const hasCals = getNutrientValue(nutrients, NUTRIENT_IDS.calories) > 0;

    if (hasCals) {
      macros = usdaFoodToMacros(selectedFood, grams);
    } else {
      // Fetch detailed data for this fdcId
      const loading = document.getElementById('nl-loading');
      loading.style.display = '';
      try {
        const detail = await usdaGetFood(selectedFood.fdcId);
        macros = usdaFoodToMacros(detail, grams);
      } catch (err) {
        showToast(`Could not fetch food details: ${err.message}`);
        loading.style.display = 'none';
        return;
      }
      loading.style.display = 'none';
    }

    pendingMealItems.push(macros);
    selectedFood = null;
    searchInput.value = '';
    document.getElementById('food-qty').value = 100;
    renderItemsPreview();
    showToast(`Added: ${macros.name}`);
  });

  document.getElementById('btn-save-meal').addEventListener('click', saveMeal);
}

function renderItemsPreview() {
  const preview = document.getElementById('items-preview');
  const list    = document.getElementById('items-list');
  const totals  = document.getElementById('meal-totals');

  if (pendingMealItems.length === 0) { preview.style.display = 'none'; return; }
  preview.style.display = '';
  list.innerHTML = '';

  let tot = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  pendingMealItems.forEach((item, i) => {
    tot.calories += item.calories;
    tot.protein  += item.protein;
    tot.carbs    += item.carbs;
    tot.fat      += item.fat;
    tot.fiber    += item.fiber;

    const li = document.createElement('li');
    li.className = 'item-row';
    li.innerHTML = `
      <span class="item-row-name">${escHtml(item.name)}</span>
      <span class="item-row-macros">${Math.round(item.calories)} kcal · P${fmt(item.protein)} C${fmt(item.carbs)} F${fmt(item.fat)}</span>
      <button class="item-row-del" data-i="${i}">✕</button>
    `;
    list.appendChild(li);
  });

  list.querySelectorAll('.item-row-del').forEach(btn => {
    btn.addEventListener('click', () => {
      pendingMealItems.splice(parseInt(btn.dataset.i), 1);
      renderItemsPreview();
    });
  });

  totals.innerHTML = `
    <span>🔥 <strong>${Math.round(tot.calories)}</strong> kcal</span>
    <span>Protein <strong>${fmt(tot.protein)}g</strong></span>
    <span>Carbs <strong>${fmt(tot.carbs)}g</strong></span>
    <span>Fat <strong>${fmt(tot.fat)}g</strong></span>
    <span>Fiber <strong>${fmt(tot.fiber)}g</strong></span>
  `;
}

function saveMeal() {
  const mealName = document.getElementById('meal-name').value.trim() || 'Meal';

  let calories = 0, protein = 0, carbs = 0, fat = 0, fiber = 0;
  pendingMealItems.forEach(item => {
    calories += item.calories; protein += item.protein;
    carbs    += item.carbs;   fat     += item.fat;
    fiber    += item.fiber;
  });
  // Add any manual entries on top
  calories += parseFloat(document.getElementById('c-calories').value) || 0;
  protein  += parseFloat(document.getElementById('c-protein').value)  || 0;
  carbs    += parseFloat(document.getElementById('c-carbs').value)    || 0;
  fat      += parseFloat(document.getElementById('c-fat').value)      || 0;
  fiber    += parseFloat(document.getElementById('c-fiber').value)    || 0;

  if (calories === 0 && protein === 0 && carbs === 0 && fat === 0) {
    showToast('Add food items or enter macros before saving');
    return;
  }

  const meal = {
    id: Date.now(),
    name: mealName,
    calories: round2(calories), protein: round2(protein),
    carbs:    round2(carbs),    fat:     round2(fat),
    fiber:    round2(fiber),
    items:    [...pendingMealItems],
    time:     new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
  };

  const meals = getTodayMeals();
  meals.push(meal);
  saveTodayMeals(meals);

  // Reset form
  pendingMealItems = [];
  document.getElementById('meal-name').value   = '';
  document.getElementById('food-search').value = '';
  document.getElementById('food-qty').value    = 100;
  ['c-calories','c-protein','c-carbs','c-fat','c-fiber'].forEach(id => document.getElementById(id).value = '');
  renderItemsPreview();

  showToast(`✅ ${mealName} saved!`);
  navigate('dashboard');
}

// ─── History ──────────────────────────────────────────────
function renderHistory() {
  renderWeekView();
  renderMonthView();
}

function renderWeekView() {
  const log      = getDetailedLog();
  const todayKey = today();
  const weekList = document.getElementById('week-list');
  weekList.innerHTML = '';
  const targets = getTargets();

  for (let i = 0; i < 7; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const day = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const meals   = log[day] || [];
    const summary = computeDaySummary(meals);
    const isToday = day === todayKey;
    const pctCal  = targets.calories > 0 ? Math.round((summary.calories / targets.calories) * 100) : 0;

    const card = document.createElement('div');
    card.className = 'week-day-card';
    card.innerHTML = `
      <div class="week-day-header">
        <div>
          <div class="week-day-title">${isToday ? '📍 Today' : formatDateShort(day)}</div>
          <div class="week-day-sub">${meals.length} meal${meals.length !== 1 ? 's' : ''} · P ${fmt(summary.protein)}g · C ${fmt(summary.carbs)}g · F ${fmt(summary.fat)}g</div>
        </div>
        <div style="display:flex;align-items:center;gap:0.5rem">
          <span class="week-day-cal">${Math.round(summary.calories)} kcal</span>
          <span style="font-size:0.75rem;color:var(--text-dim)">${pctCal}%</span>
          <span class="week-day-toggle">▾</span>
        </div>
      </div>
      <div class="week-day-body">
        ${meals.length === 0
          ? '<p style="color:var(--text-dim);font-size:0.85rem;padding:0.5rem 0">No meals logged this day.</p>'
          : meals.map(m => `
            <div class="week-meal-item">
              <div>
                <strong>${escHtml(m.name)}</strong>
                <div class="week-meal-macros">${m.time ? m.time + ' · ' : ''}P ${fmt(m.protein)}g · C ${fmt(m.carbs)}g · F ${fmt(m.fat)}g · Fiber ${fmt(m.fiber)}g</div>
              </div>
              <span style="font-weight:700;color:var(--accent2)">${Math.round(m.calories)} kcal</span>
            </div>
          `).join('')
        }
      </div>
    `;
    card.querySelector('.week-day-header').addEventListener('click', () => card.classList.toggle('open'));
    if (isToday) card.classList.add('open');
    weekList.appendChild(card);
  }
}

function renderMonthView() {
  const slog    = getSummaryLog();
  const chart   = document.getElementById('month-chart');
  const targets = getTargets();
  chart.innerHTML = '';

  for (let i = 0; i < 30; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const s = slog[key];
    if (!s) continue;

    const pct = (macro, target) => target > 0 ? Math.min((s[macro] / target) * 100, 100) : 0;

    const row = document.createElement('div');
    row.className = 'month-row';
    row.innerHTML = `
      <div class="month-row-date">${formatDateShort(key)}</div>
      <div class="month-row-bars">
        <div class="month-mini-bar"><div class="month-mini-fill" style="width:${pct('calories',targets.calories)}%;background:var(--accent)"></div></div>
        <div class="month-mini-bar"><div class="month-mini-fill" style="width:${pct('protein',targets.protein)}%;background:var(--protein)"></div></div>
        <div class="month-mini-bar"><div class="month-mini-fill" style="width:${pct('carbs',targets.carbs)}%;background:var(--carbs)"></div></div>
        <div class="month-mini-bar"><div class="month-mini-fill" style="width:${pct('fat',targets.fat)}%;background:var(--fat)"></div></div>
      </div>
      <div class="month-row-cal">${Math.round(s.calories)} kcal</div>
    `;
    chart.appendChild(row);
  }

  if (chart.children.length === 0) {
    chart.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:2rem">No data for the past 30 days yet.</p>';
  }
}

// ─── Targets ──────────────────────────────────────────────
function renderTargets() {
  const t = getTargets();
  document.getElementById('t-calories').value = t.calories;
  document.getElementById('t-protein').value  = t.protein;
  document.getElementById('t-carbs').value    = t.carbs;
  document.getElementById('t-fat').value      = t.fat;
  document.getElementById('t-fiber').value    = t.fiber;
  renderTargetsPreview(t);
}

function renderTargetsPreview(t) {
  document.getElementById('targets-preview').innerHTML = `
    <div class="target-pill"><div class="target-pill-label">🔥 Calories</div><div class="target-pill-val" style="color:var(--accent)">${t.calories}</div></div>
    <div class="target-pill"><div class="target-pill-label">🥩 Protein</div><div class="target-pill-val" style="color:var(--protein)">${t.protein}g</div></div>
    <div class="target-pill"><div class="target-pill-label">🌾 Carbs</div><div class="target-pill-val" style="color:var(--carbs)">${t.carbs}g</div></div>
    <div class="target-pill"><div class="target-pill-label">🫒 Fat</div><div class="target-pill-val" style="color:var(--fat)">${t.fat}g</div></div>
    <div class="target-pill"><div class="target-pill-label">🥦 Fiber</div><div class="target-pill-val" style="color:var(--fiber)">${t.fiber}g</div></div>
  `;
}

// ─── Settings ─────────────────────────────────────────────
function renderSettings() {
  document.getElementById('api-app-key').value = getApiKey();
  updateApiStatus();
}

function updateApiStatus() {
  const el = document.getElementById('api-status');
  if (hasApiKey()) {
    el.innerHTML = '✅ <span style="color:var(--protein)">USDA FoodData Central API connected</span>';
  } else {
    el.innerHTML = '⚠️ <span style="color:var(--carbs)">API key not set — food search will not work until you add your key.</span>';
  }
}

// ─── Toast ────────────────────────────────────────────────
let toastTimer;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

// ─── Utilities ────────────────────────────────────────────
function fmt(n)    { return Math.round(n * 10) / 10; }
function round2(n) { return Math.round(n * 100) / 100; }
function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ─── Bind Events ──────────────────────────────────────────
function bindEvents() {
  document.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', e => { e.preventDefault(); navigate(link.dataset.page); });
  });

  document.getElementById('btn-go-log').addEventListener('click', () => navigate('log'));

  document.getElementById('btn-menu').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });

  document.querySelectorAll('.htab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.htab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.htab-content').forEach(c => c.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`htab-${tab.dataset.htab}`).classList.add('active');
    });
  });

  document.getElementById('btn-save-targets').addEventListener('click', () => {
    const t = {
      calories: parseFloat(document.getElementById('t-calories').value) || DEFAULT_TARGETS.calories,
      protein:  parseFloat(document.getElementById('t-protein').value)  || DEFAULT_TARGETS.protein,
      carbs:    parseFloat(document.getElementById('t-carbs').value)    || DEFAULT_TARGETS.carbs,
      fat:      parseFloat(document.getElementById('t-fat').value)      || DEFAULT_TARGETS.fat,
      fiber:    parseFloat(document.getElementById('t-fiber').value)    || DEFAULT_TARGETS.fiber,
    };
    saveTargets(t);
    renderTargetsPreview(t);
    const msg = document.getElementById('targets-saved-msg');
    msg.style.display = '';
    setTimeout(() => msg.style.display = 'none', 2500);
    showToast('🎯 Targets updated!');
  });

  document.getElementById('btn-save-api').addEventListener('click', () => {
    const key = document.getElementById('api-app-key').value.trim();
    if (!key) { showToast('Please enter your USDA API key'); return; }
    localStorage.setItem(STORAGE_KEYS.apiKey, key);
    updateApiStatus();
    const msg = document.getElementById('api-saved-msg');
    msg.style.display = '';
    setTimeout(() => msg.style.display = 'none', 2500);
    showToast('🔑 API key saved!');
  });

  document.getElementById('log-goto-settings').addEventListener('click', e => {
    e.preventDefault();
    navigate('settings');
  });

  setupLogMeal();
}

// ─── Init ─────────────────────────────────────────────────
function init() {
  bindEvents();
  renderDashboard();
  if (!hasApiKey()) {
    setTimeout(() => showToast('⚙️ Add your USDA API key in API Setup'), 1200);
  }
}

document.addEventListener('DOMContentLoaded', init);
