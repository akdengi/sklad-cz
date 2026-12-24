const STATUSES = ["— не указан —","Эмитирован","Нанесён","В обороте","Продан","Выбыл"];

function validateInn(inn) {
  if (!inn) return true;
  const s = String(inn).replace(/\D/g, '');
  if (s.length !== 10 && s.length !== 12) return false;
  if (/^0+$/.test(s) || /^(\d)\1+$/.test(s)) return false;
  if (s.length === 10) {
    const w = [2,4,10,3,5,9,4,6,8];
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += parseInt(s[i]) * w[i];
    const check = sum % 11 === 10 ? 0 : sum % 11;
    return check === parseInt(s[9]);
  }
  const w1 = [7,2,4,10,3,5,9,4,6,8];
  const w2 = [3,7,2,4,10,3,5,9,4,6,8];
  let s1 = 0, s2 = 0;
  for (let i = 0; i < 10; i++) { s1 += parseInt(s[i]) * w1[i]; s2 += parseInt(s[i]) * w2[i]; }
  s2 += parseInt(s[10]) * 8;
  const c1 = s1 % 11 === 10 ? 0 : s1 % 11;
  const c2 = s2 % 11 === 10 ? 0 : s2 % 11;
  return c1 === parseInt(s[10]) && c2 === parseInt(s[11]);
}

function checkInnField(inputEl) {
  const v = inputEl.value.trim();
  if (v && !validateInn(v)) {
    inputEl.classList.add('is-invalid');
    let hint = inputEl.nextElementSibling;
    if (!hint || !hint.classList.contains('invalid-feedback')) {
      hint = document.createElement('div');
      hint.className = 'invalid-feedback';
      inputEl.after(hint);
    }
    hint.textContent = 'ИНН: 10 или 12 цифр с корректной контрольной суммой';
    return false;
  }
  inputEl.classList.remove('is-invalid');
  const hint = inputEl.nextElementSibling;
  if (hint && hint.classList.contains('invalid-feedback')) hint.remove();
  return true;
}

const CZ_STATUS_MAP = {
  'EMITTED': 'Эмитирован',
  'APPLIED': 'Нанесён',
  'INTRODUCED': 'В обороте',
  'WRITTEN_OFF': 'Списан',
  'RETIRED': 'Выбыл',
  'WITHDRAWN': 'Выбыл',
  'INTRODUCED_RETURNED': 'Возвращён в оборот',
  'REAPPLY': 'Повторное нанесение',
  'BLOCKED': 'Заблокирован',
  'UNDEFINED': 'Не определён',
  'EMPTY': 'Пусто',
};
const CZ_STATUS_EXT_MAP = {
  'WAIT_SHIPMENT': 'Ожидает приёмку',
  'EXPORTED': 'Экспортирован',
  'LOAN_RETIRED': 'Выведен по рассрочке',
  'REMARK_RETIRED': 'Выбыл при перемаркировке',
};
const CZ_TO_UNIT_STATUS = {
  'EMITTED': 1, 'APPLIED': 2, 'INTRODUCED': 3, 'INTRODUCED_RETURNED': 3,
  'RETIRED': 5, 'WITHDRAWN': 5, 'WRITTEN_OFF': 5,
};
const DISPOSAL_TYPES = {"shipment":"Перед отгрузкой","return":"При возврате товара"};
const DISPOSAL_REASONS = {
  "remote_sale":"Дистанционная продажа",
  "remote_sale_return":"Возврат при дистанц. продаже",
  "own_needs":"Использование для собственных нужд",
  "production":"Использование для производственных целей",
  "gratuitous_transfer":"Безвозмездная передача",
  "eea_sale":"Трансграничная продажа в страны ЕЭАС",
  "export_eaes":"Экспорт за пределы ЕАЭС",
  "loss":"Утрата",
  "destruction":"Уничтожение",
  "utilization":"Утилизация",
  "market_recall":"Отзыв товара с рынка",
};
const DISPOSAL_REASONS_NO_DOCS = ["loss","destruction","utilization","market_recall"];
const DISPOSAL_STATUSES = {0:"Не начато",1:"Подтверждено ЧЗ",3:"Отправлено в ЧЗ",4:"Отклонено ЧЗ"};
const DISPOSAL_SENT = 3;
// Отклонённый отчёт нужно подать заново, поэтому срок по нему продолжает идти
const isNotReported = u => u.disposal_status === 0 || u.disposal_status === 4;
const REQUIRES_INN = ["own_needs","production","gratuitous_transfer"];
// Причины, по которым вывод из оборота отправляется через API; остальные — вручную в ЛК ЧЗ
const API_DISPOSAL_REASONS = ["remote_sale","own_needs","production","gratuitous_transfer"];
const REASON_DOC_PREFIX = {
  "remote_sale": "Заказ",
  "own_needs": "УПД",
  "production": "УПД",
  "gratuitous_transfer": "УПД",
};

let editingSkuId = null, editingUnitId = null;
let czDuplicateCheckTimer = null;
let scanCount = 0;
let stockSort = { field: 'id', dir: 'desc' };
let unitDetailModal = null;
let cachedWarehouses = [];
let cachedDefaultAddress = '';
let cachedDefaultFias = '';
let qsCart = [];
let ozonBlacklist = []; // чёрный список покупателей Озон (settings.json), загружается в loadCZSettings()
let stockPage = 1, soldPage = 1, disposalPage = 1;
const PER_PAGE = 100;
const selectedUnits = { stock: new Set(), sold: new Set(), disposal: new Set() };

function toggleSelectAll(tab, checked) {
  const prefix = tab;
  document.querySelectorAll(`#${prefix}-table tbody input[type="checkbox"]`).forEach(cb => {
    cb.checked = checked;
    const id = parseInt(cb.dataset.id);
    if (checked) selectedUnits[tab].add(id); else selectedUnits[tab].delete(id);
  });
  updateToolbar(tab);
}

function toggleRow(tab, id, checked) {
  if (checked) selectedUnits[tab].add(id); else selectedUnits[tab].delete(id);
  const all = document.querySelectorAll(`#${tab}-table tbody input[type="checkbox"]`);
  const selectAll = document.getElementById(`${tab}-select-all`);
  selectAll.checked = all.length > 0 && [...all].every(cb => cb.checked);
  selectAll.indeterminate = !selectAll.checked && [...all].some(cb => cb.checked);
  updateToolbar(tab);
}

function updateToolbar(tab) {
  const count = selectedUnits[tab].size;
  const toolbar = document.getElementById(`${tab}-toolbar`);
  const countEl = document.getElementById(`${tab}-selected-count`);
  if (count > 0) {
    toolbar.classList.remove('d-none');
    countEl.textContent = count;
  } else {
    toolbar.classList.add('d-none');
  }
}

function clearSelection(tab) {
  selectedUnits[tab].clear();
  document.querySelectorAll(`#${tab}-table tbody input[type="checkbox"]`).forEach(cb => cb.checked = false);
  document.getElementById(`${tab}-select-all`).checked = false;
  document.getElementById(`${tab}-select-all`).indeterminate = false;
  updateToolbar(tab);
}

async function batchCzCheck(tab) {
  const ids = [...selectedUnits[tab]];
  if (ids.length === 0) return;
  if (!confirm(`Проверить статус ЧЗ для ${ids.length} единиц?`)) return;

  const toastId = toast(`Проверка ${ids.length} кодов...`, 'info', 0);
  let ok = 0, fail = 0;

  for (const id of ids) {
    try {
      const r = await api('/api/cz/check-single', { method: 'POST', body: JSON.stringify({ unit_id: id }) });
      if (r && r.ok) ok++; else fail++;
    } catch (e) { fail++; }
  }

  toast(`Проверено: ${ok} успешно, ${fail} ошибок`, ok > 0 ? 'success' : 'error');
  if (tab === 'stock') renderStock();
  else if (tab === 'sold') renderSold();
  else if (tab === 'disposal') renderDisposal();
  clearSelection(tab);
}

document.addEventListener('DOMContentLoaded', () => {
  unitDetailModal = new bootstrap.Modal(document.getElementById('unit-detail-modal'));
  document.querySelectorAll('#nav .nav-link').forEach(link => {
    link.addEventListener('click', e => {
      e.preventDefault();
      document.querySelectorAll('#nav .nav-link').forEach(x => x.classList.remove('active'));
      link.classList.add('active');
      document.querySelectorAll('.tab').forEach(t => t.classList.add('d-none'));
      document.getElementById('tab-' + link.dataset.tab).classList.remove('d-none');
      localStorage.setItem('activeTab', link.dataset.tab);
      render();
    });
  });
  const savedTab = localStorage.getItem('activeTab');
  if (savedTab) {
    const target = document.querySelector(`#nav .nav-link[data-tab="${savedTab}"]`);
    if (target) {
      document.querySelectorAll('#nav .nav-link').forEach(x => x.classList.remove('active'));
      target.classList.add('active');
      document.querySelectorAll('.tab').forEach(t => t.classList.add('d-none'));
      document.getElementById('tab-' + savedTab).classList.remove('d-none');
    }
  }
  document.querySelectorAll('#stock-table th.sortable').forEach(th => {
    th.addEventListener('click', () => toggleSort(th.dataset.sort));
  });
  document.getElementById('stock-filter').addEventListener('change', () => { stockPage = 1; renderStock(); });
  document.getElementById('stock-sku-filter').addEventListener('change', () => { stockPage = 1; renderStock(); });
  document.getElementById('stock-status-filter').addEventListener('change', () => { stockPage = 1; renderStock(); });
  document.getElementById('stock-no-cz').addEventListener('change', () => { stockPage = 1; renderStock(); });
  document.getElementById('stock-search').addEventListener('input', () => { stockPage = 1; renderStock(); });
  document.getElementById('disposal-status-filter').addEventListener('change', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('disposal-search').addEventListener('input', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('disposal-warehouse-filter').addEventListener('change', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('disposal-date-from').addEventListener('change', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('disposal-date-to').addEventListener('change', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('disposal-sort').addEventListener('change', () => { disposalPage = 1; renderDisposal(); });
  document.getElementById('unit-disposal-reason').addEventListener('change', updateDisposalFields);
  document.getElementById('unit-status-select').addEventListener('change', function() {
    document.getElementById('unit-status').value = this.value;
  });
  document.getElementById('qs-target-warehouse').addEventListener('change', function() {
    updateSubmitBtn();
  });
  document.getElementById('qs-order').addEventListener('input', updateSubmitBtn);
  document.getElementById('qs-buyer-inn').addEventListener('input', updateSubmitBtn);
  document.getElementById('sold-sku-filter').addEventListener('change', () => { soldPage = 1; renderSold(); });
  document.getElementById('sold-warehouse-filter').addEventListener('change', () => { soldPage = 1; renderSold(); });
  document.getElementById('sold-date-from').addEventListener('change', () => { soldPage = 1; renderSold(); });
  document.getElementById('sold-date-to').addEventListener('change', () => { soldPage = 1; renderSold(); });
  document.getElementById('sold-sort').addEventListener('change', () => { soldPage = 1; renderSold(); });
  document.getElementById('sold-search').addEventListener('input', () => { soldPage = 1; renderSold(); });
  loadCZSettings();
  loadSyncSettings();
  render();
});

async function api(url, opts = {}) {
  const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!r.ok) {
    let msg = await r.text();
    try { msg = JSON.parse(msg).error || msg; } catch (e) {
      const m = msg.match(/<p>(.*?)<\/p>/);
      if (m) msg = m[1];
    }
    throw new Error(msg);
  }
  return r.json();
}

function toast(msg, type = 'info') {
  const el = document.getElementById('appToast');
  el.querySelector('.toast-body').textContent = msg;
  el.className = 'toast';
  if (type === 'error') el.classList.add('bg-danger', 'text-white');
  else if (type === 'success') el.classList.add('bg-success', 'text-white');
  else if (type === 'warning') el.classList.add('bg-warning', 'text-dark');
  else el.classList.add('bg-dark', 'text-white');
  new bootstrap.Toast(el, { delay: 2500 }).show();
}

async function loadBalance() {
  const btn = document.getElementById('balance-refresh-btn');
  const statusEl = document.getElementById('balance-status');
  btn.disabled = true;
  btn.innerHTML = '<i class="bi bi-hourglass-split"></i> Загрузка...';
  statusEl.textContent = '';
  try {
    const r = await api('/api/balance');
    if (r.ok) {
      document.getElementById('balance-pg-name').textContent = r.product_group_name || `Группа ${r.product_group_id}`;
      document.getElementById('balance-amount').textContent = r.balance ? (r.balance / 100).toLocaleString('ru-RU', {minimumFractionDigits: 2}) + ' ₽' : '0 ₽';
      document.getElementById('balance-contract').textContent = r.contract_id || '—';
      document.getElementById('balance-org').textContent = r.organisation_id || '—';
      statusEl.textContent = 'Обновлено: ' + new Date().toLocaleTimeString('ru-RU');
    } else {
      document.getElementById('balance-amount').textContent = 'Ошибка';
      document.getElementById('balance-contract').textContent = '—';
      document.getElementById('balance-org').textContent = '—';
      document.getElementById('balance-pg-name').textContent = '—';
      statusEl.innerHTML = '<span class="text-danger">' + esc(r.error || 'Неизвестная ошибка') + '</span>';
    }
  } catch (e) {
    document.getElementById('balance-amount').textContent = 'Ошибка';
    statusEl.innerHTML = '<span class="text-danger">' + esc(e.message) + '</span>';
  }
  btn.disabled = false;
  btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Обновить баланс';
}

function fmtDate(d) {
  if (!d) return '';
  const [y, m, dd] = d.split('-');
  return `${dd}.${m}.${y}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function warehouseBadge(name) {
  const w = cachedWarehouses.find(x => x.name === name);
  if (w && w.color) {
    const hex = w.color;
    return `<span class="badge" style="background:${hex}20;color:${hex};border:1px solid ${hex}40">${esc(name)}</span>`;
  }
  const defaultColors = { 'Озон': '#005BFF', 'Яндекс Маркет': '#FFCC00' };
  if (defaultColors[name]) {
    const hex = defaultColors[name];
    return `<span class="badge" style="background:${hex}20;color:${hex};border:1px solid ${hex}40">${esc(name)}</span>`;
  }
  return `<span class="badge bg-secondary bg-opacity-10 text-secondary">${esc(name)}</span>`;
}

function whOption(w, selected) {
  const tag = w.wh_type === 'virtual' ? ' <small class="text-info">(маркетплейс)</small>' : '';
  const sel = selected == w.id ? ' selected' : '';
  return `<option value="${w.id}"${sel}>${esc(w.name)}${tag}</option>`;
}

function statusBadge(s) {
  const v = ['secondary', 'warning', 'info', 'success', 'primary', 'danger'];
  return `<span class="badge bg-${v[s] || 'secondary'}">${STATUSES[s]}</span>`;
}

function disposalBadge(u) {
  const s = u.disposal_status;
  const v = { 1: 'success', 3: 'info text-dark', 4: 'danger' };
  const error = s === 4 ? u.cz_doc_error : '';
  return `<span class="badge bg-${v[s] || 'secondary'}" title="${esc(error || '')}">${DISPOSAL_STATUSES[s] || '—'}</span>`;
}

function updateDisposalFields() {
  const reason = document.getElementById('unit-disposal-reason').value;
  const isNoDocs = DISPOSAL_REASONS_NO_DOCS.includes(reason);
  const docsEls = document.querySelectorAll('.disposal-docs-required');
  const hintEl = document.getElementById('disposal-hint');
  docsEls.forEach(el => {
    if (isNoDocs) {
      el.style.display = 'none';
      el.querySelectorAll('input, select').forEach(inp => {
        inp.removeAttribute('required');
      });
    } else {
      el.style.display = '';
    }
  });
  if (isNoDocs) {
    hintEl.textContent = 'Для этой причины документы и цена не обязательны. Обязательны: дата и адрес выбытия.';
  } else if (reason === 'eea_sale' || reason === 'export_eaes') {
    hintEl.textContent = 'Для этой причины документы и цена обязательны.';
  } else {
    hintEl.textContent = '';
  }
}

function czStatusBadge(status) {
  if (!status) return '<span class="text-muted">—</span>';
  const ru = CZ_STATUS_MAP[status] || CZ_STATUS_EXT_MAP[status] || status;
  const s = status.toLowerCase();
  if (['introduced', 'introduced_returned'].includes(s))
    return `<span class="badge bg-success">${esc(ru)}</span>`;
  if (['emitted', 'applied', 'reapply'].includes(s))
    return `<span class="badge bg-warning text-dark">${esc(ru)}</span>`;
  if (['retired', 'withdrawn', 'written_off', 'disaggregation', 'disaggregated', 'remark_retired', 'loan_retired'].includes(s))
    return `<span class="badge bg-danger">${esc(ru)}</span>`;
  if (s === 'exported')
    return `<span class="badge bg-info">${esc(ru)}</span>`;
  if (s === 'wait_shipment')
    return `<span class="badge bg-primary">${esc(ru)}</span>`;
  if (s === 'blocked')
    return `<span class="badge bg-dark">${esc(ru)}</span>`;
  return `<span class="badge bg-secondary">${esc(ru)}</span>`;
}

function getDeadlineInfo(soldDate, hasMarking) {
  if (!soldDate) return { urgent: false, warning: false, hint: '', daysLeft: null };
  if (hasMarking === false) return { urgent: false, warning: false, hint: '', daysLeft: null };
  const sold = new Date(soldDate);
  const now = new Date();
  const diffMs = now - sold;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const daysLeft = 3 - diffDays;
  if (daysLeft < 0) {
    return { urgent: true, warning: false, hint: `ПРОСРОЧЕНО! Отчёт необходимо был подать ${Math.abs(daysLeft)} дн. назад! Штраф!`, daysLeft };
  }
  if (daysLeft <= 1) {
    return { urgent: false, warning: true, hint: `Осталось ${daysLeft === 0 ? 'менее 1 дня' : '1 день'}! Подайте отчёт — будут штрафы!`, daysLeft };
  }
  return { urgent: false, warning: false, hint: `До дедлайна: ${daysLeft} дн.`, daysLeft };
}

// ============ GLOBAL SEARCH ============
async function globalSearch(e) {
  e.preventDefault();
  const code = document.getElementById('global-search').value.trim();
  if (!code) return;
  const searchCode = stripCZCrypto(code);
  try {
    const data = await api(`/api/units/find-by-code?code=${encodeURIComponent(searchCode)}`);
    if (data.found) {
      document.querySelector('#nav .nav-link[data-tab="stock"]').click();
      setTimeout(() => {
        document.getElementById('stock-search').value = code;
        renderStock();
        toast(`Найдена единица #${data.unit.id}`, 'success');
      }, 200);
    } else {
      const isGtinOrEan = /^\d{13,14}$/.test(code.replace(/\s/g, ''));
      const isArticle = /^\w{2,20}$/.test(code.replace(/\s/g, '')) && !isGtinOrEan;
      if (isGtinOrEan || isArticle) {
        toast('Товар не найден. Если товар подлежит маркировке — ищите его по коду маркировки (КМ)', 'error');
      } else {
        toast('Товар с таким кодом ЧЗ не найден', 'error');
      }
    }
  } catch (e) { toast(e.message, 'error'); }
}

// ============ RENDER ============
async function render() {
  await Promise.all([renderDashboard(), renderWarehouses(), renderSkuTable(), renderStock(), renderSold(), renderDisposal(), renderSelects(), renderScanSelects(), renderQuickSell(), renderBackups()]);
}

async function renderDashboard() {
  const data = await api('/api/summary');
  let html = '';
  const stats = [
    { num: data.skus, lbl: 'SKU', icon: 'bi-tags', color: 'primary' },
    { num: data.units, lbl: 'Единиц на складе', icon: 'bi-boxes', color: 'primary' },
    { num: data.marked, lbl: 'Нанесено', icon: 'bi-check-circle', color: 'success' },
    { num: data.unmarked, lbl: 'Без полученного КМ ЧЗ', icon: 'bi-exclamation-circle', color: 'warning' },
    { num: data.returned, lbl: 'Возвращено', icon: 'bi-arrow-counterclockwise', color: 'info' },
    { num: data.sold_units, lbl: 'Продано', icon: 'bi-cart-check', color: 'danger' },
    { num: data.sold_total_price ? data.sold_total_price.toFixed(0) + ' ₽' : '0 ₽', lbl: 'Сумма продаж', icon: 'bi-cash', color: 'success' },
    { num: data.disposal_ready, lbl: 'Готовы к выводу', icon: 'bi-arrow-up-right', color: 'info' },
    { num: data.disposal_sent, lbl: 'Ждут ответа ЧЗ', icon: 'bi-hourglass-split', color: 'info' },
    ...(data.disposal_rejected ? [{ num: data.disposal_rejected, lbl: 'Отклонено ЧЗ', icon: 'bi-x-circle', color: 'danger' }] : []),
    { num: data.disposal_confirmed, lbl: 'Подтверждено в ЧЗ', icon: 'bi-check-circle', color: 'success' },
  ];
  stats.forEach(s => {
    html += `<div class="col"><div class="card stat-card"><div class="num text-${s.color}">${s.num}</div><div class="lbl"><i class="bi ${s.icon}"></i> ${s.lbl}</div></div></div>`;
  });
  document.getElementById('summary').innerHTML = html;

  const alertsContainer = document.getElementById('deadline-alerts');
  if (alertsContainer) alertsContainer.remove();
  let alertsHtml = '';
  if (data.deadline_overdue && data.deadline_overdue.length > 0) {
    alertsHtml += `<div class="alert alert-danger"><i class="bi bi-exclamation-triangle-fill"></i> <strong>Просроченные отчёты о выводе из оборота: ${data.deadline_overdue.length} шт.</strong><ul class="mb-0 mt-1">`;
    data.deadline_overdue.forEach(item => {
      alertsHtml += `<li>#${item.id} ${esc(item.sku_name)} (${esc(item.sku_article || '—')}) — продан ${fmtDate(item.sold_date)}</li>`;
    });
    alertsHtml += '</ul></div>';
  }
  if (data.deadline_warning && data.deadline_warning.length > 0) {
    alertsHtml += `<div class="alert alert-warning"><i class="bi bi-exclamation-circle"></i> <strong>Срок подачи отчёта истекает завтра/сегодня: ${data.deadline_warning.length} шт.</strong><ul class="mb-0 mt-1">`;
    data.deadline_warning.forEach(item => {
      alertsHtml += `<li>#${item.id} ${esc(item.sku_name)} (${esc(item.sku_article || '—')}) — продан ${fmtDate(item.sold_date)}</li>`;
    });
    alertsHtml += '</ul></div>';
  }
  if (alertsHtml) {
    const alertsDiv = document.createElement('div');
    alertsDiv.id = 'deadline-alerts';
    alertsDiv.innerHTML = alertsHtml;
    document.getElementById('summary').parentElement.insertAdjacentElement('beforebegin', alertsDiv);
  }

  if (data.by_sku && data.by_sku.length > 0) {
    const totals = data.by_sku.filter(s => s.warehouse_name === '_TOTAL_');
    if (totals.length > 0) {
      let skuHtml = '<div class="card mt-3"><div class="card-body"><h6 class="card-title mb-3"><i class="bi bi-bar-chart"></i> Остатки по товарам</h6><div class="table-responsive"><table class="table table-sm table-hover mb-0" id="sku-dashboard-table"><thead class="table-light"><tr><th>Товар</th><th>Артикул</th><th>ЧЗ</th><th>На складах</th><th>Промарк.</th><th>Продано</th><th>Сумма продаж</th><th>На выводе</th><th>Тираж</th></tr></thead><tbody>';
      totals.forEach(s => {
        const pct = s.edition_total > 0 ? Math.round(s.marked * 100 / s.edition_total) : 0;
        skuHtml += `<tr>
          <td><strong>${esc(s.sku_name)}</strong></td>
          <td><span class="text-primary font-monospace">${esc(s.sku_article || '—')}</span></td>
          <td>${s.has_marking ? '<span class="badge bg-success">Да</span>' : '<span class="badge bg-secondary">Нет</span>'}</td>
          <td>${s.total}</td>
          <td><span class="text-success fw-semibold">${s.marked}</span></td>
          <td>${s.sold || 0}</td>
          <td class="text-success fw-semibold">${s.sold_price ? s.sold_price.toFixed(2) + ' ₽' : '—'}</td>
          <td>${s.in_disposal || 0}</td>
          <td>${s.edition_total > 0 ? `<div class="progress" style="width:100px;height:6px"><div class="progress-bar bg-success" style="width:${pct}%"></div></div> <small>${s.edition_total}</small>` : '—'}</td>
        </tr>`;
      });
      skuHtml += '</tbody></table></div></div></div>';
      const oldTable = document.getElementById('sku-dashboard-table');
      if (oldTable) oldTable.closest('.card').remove();
      document.getElementById('summary').parentElement.insertAdjacentHTML('afterend', skuHtml);
    }
  }

  const tbody = document.querySelector('#recent-table tbody');
  tbody.innerHTML = data.recent.map(u => `
    <tr class="${u.was_returned ? 'unit-returned' : (!u.cz_code ? 'table-warning' : '')}">
      <td><strong class="font-monospace">#${u.id}</strong></td>
      <td>${esc(u.sku_name || '')}</td>
      <td><span class="text-primary fw-semibold font-monospace">${esc(u.sku_article || '—')}</span></td>
      <td>${warehouseBadge(u.warehouse_name)}</td>
      <td>${statusBadge(u.status)}${u.was_returned ? ' <span class="badge bg-danger"><i class="bi bi-arrow-counterclockwise"></i> Возвращено</span>' : ''}</td>
      <td>${esc(u.order_number || '—')}</td>
      <td>${u.cz_code ? '<i class="bi bi-check-circle-fill text-success"></i>' : ''}</td>
      <td>${u.disposal_status ? disposalBadge(u) : '—'}</td>
      <td><button class="btn btn-outline-primary btn-sm" onclick="showUnitDetail(${u.id})"><i class="bi bi-info-circle"></i></button></td>
    </tr>
  `).join('') || '<tr><td colspan="9" class="text-center text-muted">Нет данных</td></tr>';
  loadBalance();
}

async function renderWarehouses() {
  const list = await api('/api/warehouses');
  cachedWarehouses = list;
  const el = document.getElementById('warehouse-list');
  if (!list.length) { el.innerHTML = '<p class="text-muted">Складов пока нет</p>'; return; }

  let html = '';
  list.forEach(w => {
    const skuRows = (w.sku_breakdown || []).filter(s => (s.in_stock || 0) + (s.sold || 0) > 0);
    html += `
    <div class="card mb-3">
      <div class="card-body py-3">
        <div class="d-flex align-items-center justify-content-between mb-3">
          <div>
            <span style="display:inline-block;width:16px;height:16px;border-radius:50%;background:${esc(w.color || '#6c757d')};margin-right:8px;vertical-align:middle"></span>
            <strong class="fs-5">${esc(w.name)}</strong>
            <span class="badge ${w.wh_type === 'virtual' ? 'bg-info' : 'bg-secondary'} ms-2" style="font-size:13px">${w.wh_type === 'virtual' ? 'Виртуальный' : 'Физический'}</span>
          </div>
          <div class="text-end">
            <button class="btn btn-sm btn-outline-primary me-1" onclick="openWarehouseModal(${w.id}, '${esc(w.name).replace(/'/g, "\\'")}', '${w.wh_type}', '${esc(w.color || '')}')" title="Изменить"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-outline-danger" onclick="deleteWarehouse(${w.id}, '${esc(w.name)}')" title="Удалить"><i class="bi bi-trash"></i></button>
          </div>
        </div>
        ${skuRows.length > 0 ? `
        <div class="table-responsive">
          <table class="table table-sm table-borderless mb-0" style="font-size:15px">
            <thead>
              <tr class="text-muted" style="font-size:13px;text-transform:uppercase;letter-spacing:.5px">
                <th style="width:50%">Товар</th>
                <th class="text-center" style="width:25%">Остаток</th>
                <th class="text-center" style="width:25%">Продано</th>
              </tr>
            </thead>
            <tbody>
              ${skuRows.map(s => `
                <tr>
                  <td><strong style="font-size:15px">${esc(s.sku_name)}</strong></td>
                  <td class="text-center"><span class="badge bg-success bg-opacity-10 text-success" style="font-size:14px">${s.in_stock}</span></td>
                  <td class="text-center"><span class="badge bg-warning bg-opacity-10 text-warning" style="font-size:14px">${s.sold}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>` : '<div class="text-muted small">Нет товаров</div>'}
      </div>
    </div>`;
  });
  el.innerHTML = html;
}

async function addWarehouse() {
  const name = document.getElementById('new-warehouse-name').value.trim();
  const wh_type = document.getElementById('new-warehouse-type').value;
  const color = document.getElementById('new-warehouse-color').value;
  if (!name) return;
  try {
    await api('/api/warehouses', { method: 'POST', body: JSON.stringify({ name, wh_type, color }) });
    document.getElementById('new-warehouse-name').value = '';
    render();
  } catch (e) { toast(e.message, 'error'); }
}

let editingWarehouseId = null;
function openWarehouseModal(id, name, wh_type, color) {
  editingWarehouseId = id;
  document.getElementById('warehouse-modal-title').textContent = id ? 'Редактировать склад' : 'Новый склад';
  document.getElementById('wh-name').value = name || '';
  document.getElementById('wh-type').value = wh_type || 'physical';
  document.getElementById('wh-color').value = color || '#0d6efd';
  document.getElementById('wh-color-hex').textContent = color || '#0d6efd';
  document.getElementById('wh-color').oninput = function() { document.getElementById('wh-color-hex').textContent = this.value; };
  new bootstrap.Modal(document.getElementById('warehouse-modal')).show();
}

function closeWarehouseModal() { bootstrap.Modal.getInstance(document.getElementById('warehouse-modal')).hide(); }

async function saveWarehouse() {
  const name = document.getElementById('wh-name').value.trim();
  const wh_type = document.getElementById('wh-type').value;
  const color = document.getElementById('wh-color').value;
  if (!name) { toast('Укажите название', 'error'); return; }
  try {
    if (editingWarehouseId) {
      await api(`/api/warehouses/${editingWarehouseId}`, { method: 'PUT', body: JSON.stringify({ name, wh_type, color }) });
    } else {
      await api('/api/warehouses', { method: 'POST', body: JSON.stringify({ name, wh_type, color }) });
    }
    closeWarehouseModal();
    render();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteWarehouse(id, name) {
  if (!confirm(`Удалить склад «${name}»?\n\nЭто действие нельзя отменить.`)) return;
  try { await api(`/api/warehouses/${id}`, { method: 'DELETE' }); render(); }
  catch (e) { toast(e.message, 'error'); }
}

async function renderSkuTable() {
  const skus = await api('/api/skus');
  const tbody = document.querySelector('#sku-table tbody');
  tbody.innerHTML = skus.map(s => {
    const total = s.total_quantity || 0;
    const marked = s.marked_count || 0;
    const badge = s.has_marking !== false
      ? '<span class="badge bg-primary">ЧЗ</span>'
      : '<span class="badge bg-secondary">Без ЧЗ</span>';
    let progressHtml = '';
    if (s.has_marking !== false && total > 0) {
      const pct = Math.min(100, Math.round(marked * 100 / total));
      const variant = pct === 100 ? 'success' : pct > 0 ? 'warning' : 'secondary';
      progressHtml = `<div class="progress" style="width:100px;height:6px"><div class="progress-bar bg-${variant}" style="width:${pct}%"></div></div> <small class="text-${variant} fw-semibold">${marked}/${total} (${pct}%)</small>`;
    } else if (s.has_marking !== false) {
      progressHtml = `<small class="text-muted">${marked} промарк.</small>`;
    } else {
      const unitCount = (s.total_units || 0);
      progressHtml = `<small class="text-muted">${unitCount} ед.</small>`;
    }
    return `<tr>
      <td class="font-monospace fw-bold">${s.id}</td>
      <td><strong>${esc(s.name)}</strong></td>
      <td><span class="text-primary font-monospace fw-semibold">${esc(s.article || '—')}</span></td>
      <td><code>${esc(s.tnved_code || '—')}</code></td>
      <td><code>${esc(s.gtin14)}</code></td>
      <td>${esc(s.ean13 || '')}</td>
      <td>${fmtDate(s.production_date)}</td>
      <td>${total > 0 ? total : '—'}</td>
      <td><div>${badge}</div><div class="mt-1">${progressHtml}</div></td>
      <td class="text-nowrap">
        <div class="btn-group btn-group-sm">
          <button class="btn btn-outline-primary" onclick="openUnitModal(null,${s.id})" title="Добавить единицу"><i class="bi bi-plus"></i></button>
          <button class="btn btn-outline-success" onclick="openBatchModal(${s.id})" title="Создать партию"><i class="bi bi-box-seam"></i></button>
          <button class="btn btn-outline-purple" style="color:#7c3aed;border-color:#7c3aed" onclick="openScanForSku(${s.id})" title="Сканировать"><i class="bi bi-upc-scan"></i></button>
          <button class="btn btn-outline-secondary" onclick="openSkuModal(${s.id})" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-outline-danger" onclick="deleteSku(${s.id})" title="Удалить"><i class="bi bi-trash"></i></button>
        </div>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="10" class="text-center text-muted">Нет SKU</td></tr>';
}

async function openSkuModal(id) {
  editingSkuId = id || null;
  document.getElementById('sku-modal-title').textContent = id ? 'Редактировать SKU' : 'Новый SKU';
  if (id) {
    const s = (await api('/api/skus')).find(x => x.id === id);
    document.getElementById('sku-name').value = s.name;
    document.getElementById('sku-article').value = s.article || '';
    document.getElementById('sku-tnved').value = s.tnved_code || '';
    document.getElementById('sku-contractor-inn').value = s.contractor_inn || '';
    // Если ИНН фактич. производителя не задан — подтягиваем из настроек
    if (!s.contractor_inn) {
      try {
        const settings = await api('/api/settings/cz');
        if (settings.cz_inn) document.getElementById('sku-contractor-inn').value = settings.cz_inn;
      } catch (e) {}
    }
    document.getElementById('sku-gtin').value = s.gtin14;
    document.getElementById('sku-ean').value = s.ean13 || '';
    document.getElementById('sku-date').value = s.production_date || '';
    document.getElementById('sku-total').value = s.total_quantity || 0;
    document.getElementById('sku-cert-type').value = s.cert_type || '';
    document.getElementById('sku-cert-number').value = s.cert_number || '';
    document.getElementById('sku-cert-date').value = s.cert_date || '';
    document.getElementById('sku-cert-type').value = s.cert_type || '';
    document.getElementById('sku-cert-number').value = s.cert_number || '';
    document.getElementById('sku-cert-date').value = s.cert_date || '';
    document.getElementById('sku-has-marking').checked = s.has_marking !== false;
  } else {
    ['sku-name', 'sku-article', 'sku-tnved', 'sku-gtin', 'sku-ean', 'sku-cert-type', 'sku-cert-number', 'sku-cert-date'].forEach(id => document.getElementById(id).value = '');
    document.getElementById('sku-date').value = '';
    document.getElementById('sku-total').value = '0';
    document.getElementById('sku-has-marking').checked = true;
    // Предзаполняем ИНН фактического производителя из настроек
    try {
      const s = await api('/api/settings/cz');
      document.getElementById('sku-contractor-inn').value = s.cz_inn || '';
    } catch (e) {
      document.getElementById('sku-contractor-inn').value = '';
    }
  }
  new bootstrap.Modal(document.getElementById('sku-modal')).show();
}

function closeSkuModal() { bootstrap.Modal.getInstance(document.getElementById('sku-modal')).hide(); }

function toggleMarkingFields() {
  const marking = document.getElementById('sku-has-marking').checked;
  const gtinLabel = document.querySelector('label[for="sku-gtin"]');
  const gtinInput = document.getElementById('sku-gtin');
  if (marking) {
    gtinLabel.innerHTML = 'GTIN-14 *';
    gtinInput.required = true;
  } else {
    gtinLabel.innerHTML = 'GTIN-14';
    gtinInput.required = false;
  }
}

function autoEAN() {
  const g = document.getElementById('sku-gtin').value;
  const ean = document.getElementById('sku-ean');
  if (g.length === 14 && g[0] === '0' && !ean.value) ean.value = g.substring(1);
}

let _tnvedTimer = null;
function openTnvedSearch(e) {
  if (e) e.stopPropagation();
  const input = document.getElementById('sku-tnved');
  const q = input.value.trim();
  if (q.length < 2) { toast('Введите минимум 2 символа', 'error'); return; }
  doTnvedSearch(q);
}
function onTnvedInput() {
  clearTimeout(_tnvedTimer);
  const q = document.getElementById('sku-tnved').value.trim();
  if (q.length >= 2) _tnvedTimer = setTimeout(() => doTnvedSearch(q), 300);
}
async function doTnvedSearch(q) {
  const box = document.getElementById('tnved-results');
  try {
    const items = await api(`/api/tnved/search?q=${encodeURIComponent(q)}&limit=15`);
    if (!items.length) { box.classList.add('d-none'); return; }
    box.innerHTML = items.map(i =>
      `<button type="button" class="list-group-item list-group-item-action py-1" onclick="selectTnved('${esc(i.code)}','${esc(i.name)}')">
        <code>${esc(i.code)}</code> <small class="text-muted">${esc(i.name)}</small>
      </button>`
    ).join('');
    box.classList.remove('d-none');
  } catch(e) { box.classList.add('d-none'); }
}
function selectTnved(code, name) {
  document.getElementById('sku-tnved').value = code;
  document.getElementById('tnved-results').classList.add('d-none');
}

document.addEventListener('click', function(e) {
  const box = document.getElementById('tnved-results');
  if (box && !box.contains(e.target) && e.target.id !== 'sku-tnved') {
    box.classList.add('d-none');
  }
});

async function saveSku() {
  const data = {
    name: document.getElementById('sku-name').value.trim(),
    article: document.getElementById('sku-article').value.trim(),
    tnved_code: document.getElementById('sku-tnved').value.trim(),
    contractor_inn: document.getElementById('sku-contractor-inn').value.trim(),
    gtin14: document.getElementById('sku-gtin').value.trim(),
    ean13: document.getElementById('sku-ean').value.trim(),
    production_date: document.getElementById('sku-date').value,
    total_quantity: parseInt(document.getElementById('sku-total').value) || 0,
    cert_type: document.getElementById('sku-cert-type').value.trim(),
    cert_number: document.getElementById('sku-cert-number').value.trim(),
    cert_date: document.getElementById('sku-cert-date').value,
    has_marking: document.getElementById('sku-has-marking').checked
  };
  if (!data.name) { toast('Укажите название', 'error'); return; }
  if (data.has_marking && !data.gtin14) { toast('Для товара с маркировкой укажите GTIN', 'error'); return; }
  if (data.contractor_inn && !validateInn(data.contractor_inn)) { toast('ИНН фактического производителя: некорректная контрольная сумма', 'error'); checkInnField(document.getElementById('sku-contractor-inn')); return; }
  try {
    if (editingSkuId) await api(`/api/skus/${editingSkuId}`, { method: 'PUT', body: JSON.stringify(data) });
    else await api('/api/skus', { method: 'POST', body: JSON.stringify(data) });
    closeSkuModal(); render(); toast('Сохранено', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteSku(id) {
  if (!confirm('Удалить SKU и все его единицы?')) return;
  await api(`/api/skus/${id}`, { method: 'DELETE' }); render();
}

async function openBatchModal(presetSkuId) {
  const [skus, warehouses] = await Promise.all([api('/api/skus'), api('/api/warehouses')]);
  document.getElementById('batch-sku').innerHTML = skus.map(s => {
    const remaining = s.total_quantity > 0 ? ` [тираж: ${s.total_quantity}, на складе: ${s.marked_count + s.unmarked_count}]` : '';
    return `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''}${remaining}</option>`;
  }).join('');
  document.getElementById('batch-warehouse').innerHTML = warehouses.map(w => whOption(w)).join('');
  if (presetSkuId) document.getElementById('batch-sku').value = presetSkuId;
  document.getElementById('batch-count').value = 100;
  new bootstrap.Modal(document.getElementById('batch-modal')).show();
}

function closeBatchModal() { bootstrap.Modal.getInstance(document.getElementById('batch-modal')).hide(); }

async function createBatch() {
  const skuId = parseInt(document.getElementById('batch-sku').value);
  const warehouseId = parseInt(document.getElementById('batch-warehouse').value);
  const count = parseInt(document.getElementById('batch-count').value);
  if (!count || count < 1) { toast('Укажите количество', 'error'); return; }
  try {
    const r = await api('/api/units/batch-create', { method: 'POST', body: JSON.stringify({ sku_id: skuId, warehouse_id: warehouseId, count }) });
    closeBatchModal(); render();
    toast(`Создано ${r.created} единиц`, 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function renderScanSelects() {
  const skus = await api('/api/skus');
  const warehouses = await api('/api/warehouses');
  const scanSku = document.getElementById('scan-sku');
  const scanWh = document.getElementById('scan-warehouse');
  if (scanSku) scanSku.innerHTML = skus.map(s => `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''} [без ЧЗ: ${s.unmarked_count}]</option>`).join('');
  if (scanWh) scanWh.innerHTML = warehouses.map(w => whOption(w)).join('');
}

function openScanForSku(skuId) {
  document.querySelector('#nav .nav-link[data-tab=scan]').click();
  setTimeout(() => {
    document.getElementById('scan-sku').value = skuId;
    document.getElementById('scan-cz').focus();
  }, 100);
}

function handleScanInput() {
  const cz = document.getElementById('scan-cz').value.trim();
  if (cz.length > 20 && cz.includes('\n')) processScan();
}

async function processScan() {
  const cz = document.getElementById('scan-cz').value.trim();
  if (!cz) { toast('Введите код ЧЗ', 'error'); return; }
  const skuId = parseInt(document.getElementById('scan-sku').value);
  const warehouseId = parseInt(document.getElementById('scan-warehouse').value);
  const resultDiv = document.getElementById('scan-result');
  const historyDiv = document.getElementById('scan-history');
  try {
    const r = await api('/api/units/scan', { method: 'POST', body: JSON.stringify({ cz_code: cz, sku_id: skuId, warehouse_id: warehouseId }) });
    scanCount++;
    document.getElementById('scan-counter').textContent = scanCount;

    let resultHtml = '';

    // Результат привязки
    const czStatusMap = {'EMITTED':'Эмитирован','APPLIED':'Нанесён','INTRODUCED':'В обороте','INTRODUCED_RETURNED':'Возвращён в оборот','RETIRED':'Выбыл','WITHDRAWN':'Выбыл','WRITTEN_OFF':'Списан','REAPPLY':'Повторное нанесение','BLOCKED':'Заблокирован'};
    const statusName = czStatusMap[r.cz_status] || r.cz_status || 'Неизвестен';
    resultHtml += `<div class="alert alert-success"><i class="bi bi-check-circle"></i> Код привязан к единице #${r.unit_id} (${esc(r.sku_name)}) — <strong>${esc(statusName)}</strong></div>`;

    resultDiv.innerHTML = resultHtml;
    historyDiv.innerHTML = `<div class="scan-history-item text-success">#${scanCount} &rarr; Ед. #${r.unit_id} — ${esc(statusName)}</div>` + historyDiv.innerHTML;

    document.getElementById('scan-cz').value = '';
    document.getElementById('scan-cz').focus();

    toast(`Отсканировано: ${scanCount}`, 'success');
  } catch (e) {
    resultDiv.innerHTML = `<div class="alert alert-danger"><i class="bi bi-x-circle"></i> ${esc(e.message)}</div>`;
    historyDiv.innerHTML = `<div class="scan-history-item text-danger">#${scanCount + 1} &rarr; Ошибка: ${esc(e.message)}</div>` + historyDiv.innerHTML;
    toast(e.message, 'error');
  }
}

function clearScanHistory() {
  document.getElementById('scan-history').innerHTML = '';
  document.getElementById('scan-result').innerHTML = '';
}

function resetScanCounter() {
  scanCount = 0;
  document.getElementById('scan-counter').textContent = '0';
}

async function checkDuplicate() {
  const cz = document.getElementById('unit-cz').value.trim();
  const statusEl = document.getElementById('cz-check-status');
  const warnEl = document.getElementById('dup-warning');
  const saveBtn = document.getElementById('unit-save-btn');
  const offlineEl = document.getElementById('cz-offline-validation');
  if (!cz) {
    statusEl.textContent = '';
    warnEl.classList.add('d-none');
    if (offlineEl) { offlineEl.innerHTML = ''; offlineEl.classList.add('d-none'); }
    saveBtn.disabled = false;
    return;
  }
  const skuId = document.getElementById('unit-sku').value;
  clearTimeout(czDuplicateCheckTimer);
  czDuplicateCheckTimer = setTimeout(async () => {
    try {
      const [dupRes, validRes] = await Promise.all([
        fetch(`/api/units/check-duplicate?cz=${encodeURIComponent(cz)}${editingUnitId ? `&exclude_id=${editingUnitId}` : ''}`),
        fetch(`/api/units/validate?cz=${encodeURIComponent(cz)}&sku_id=${skuId || ''}`)
      ]);
      const data = await dupRes.json();
      const validData = await validRes.json();
      if (data.duplicate) {
        statusEl.innerHTML = `<span class="text-danger fw-semibold"><i class="bi bi-exclamation-triangle"></i> Дубликат: ед. #${data.existing_id}</span>`;
        warnEl.classList.remove('d-none');
        saveBtn.disabled = true;
      } else {
        statusEl.innerHTML = `<span class="text-success"><i class="bi bi-check-circle"></i> Код уникален</span>`;
        warnEl.classList.add('d-none');
        saveBtn.disabled = false;
      }
      if (offlineEl) {
        if (!validData.valid && validData.warnings && validData.warnings.length > 0) {
          offlineEl.classList.remove('d-none');
          offlineEl.innerHTML = `<div class="alert alert-warning py-1 px-2 mb-0 mt-1"><i class="bi bi-exclamation-triangle"></i> <strong>Оффлайн-валидация:</strong> ${validData.warnings.map(w => esc(w)).join('; ')}</div>`;
        } else {
          offlineEl.classList.add('d-none');
          offlineEl.innerHTML = '';
        }
      }
    } catch (e) { statusEl.textContent = ''; }
  }, 400);
}

async function openUnitModal(id, presetSkuId) {
  editingUnitId = id || null;
  document.getElementById('unit-modal-title').textContent = id ? 'Редактировать единицу' : 'Новая единица';
  document.getElementById('dup-warning').classList.add('d-none');
  document.getElementById('cz-check-status').textContent = '';
  document.getElementById('unit-save-btn').disabled = false;
  const [skus, warehouses] = await Promise.all([api('/api/skus'), api('/api/warehouses')]);
  _unitModalSkus = skus;
  document.getElementById('unit-sku').innerHTML = skus.map(s => `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''} ${s.has_marking === false ? '<span class=\"text-muted\">(без ЧЗ)</span>' : ''}</option>`).join('');
  document.getElementById('unit-loc').innerHTML = warehouses.map(w => whOption(w)).join('');
  if (id) {
    let u;
    try {
      const r = await api(`/api/units/${id}`);
      u = r.unit;
    } catch (e) {}
    if (!u) { toast('Единица не найдена', 'error'); return; }
    document.getElementById('unit-sku').value = u.sku_id;
    onUnitSkuChange();
    document.getElementById('unit-cz').value = normalizeCZ(u.cz_code || '').replace(/^\xe8/, '');
    document.getElementById('unit-status').value = u.status;
    if (u.status === 4 && u.cz_status && CZ_TO_UNIT_STATUS[u.cz_status]) {
      document.getElementById('unit-status-select').value = CZ_TO_UNIT_STATUS[u.cz_status];
    } else {
      document.getElementById('unit-status-select').value = u.status;
    }
    const soldCheck = document.getElementById('unit-sold-check');
    soldCheck.checked = !!u.sold_date;
    document.getElementById('unit-cz-status-display').innerHTML = u.cz_status
      ? czStatusBadge(u.cz_status) + (u.cz_check_date ? ` <small class="text-muted">(${esc(u.cz_check_date)})</small>` : '')
      : '<span class="text-muted">— не проверен —</span>';
    document.getElementById('unit-cz-status-val').value = u.cz_status || '';
    document.getElementById('unit-sold-date').value = fmtDate(u.sold_date);
    document.getElementById('unit-order').value = u.order_number || '';
    document.getElementById('unit-loc').value = u.warehouse_id;
    document.getElementById('unit-disposal-type').value = u.disposal_type || '';
    document.getElementById('unit-disposal-reason').value = u.disposal_reason || '';
    document.getElementById('unit-disposal-doc-type').value = u.disposal_doc_type || '';
    document.getElementById('unit-disposal-doc-name').value = u.disposal_doc_name || '';
    document.getElementById('unit-disposal-doc-number').value = u.disposal_doc_number || '';
    document.getElementById('unit-disposal-doc-date').value = u.disposal_doc_date || '';
    document.getElementById('unit-disposal-address').value = u.disposal_address || '';
    document.getElementById('unit-disposal-fias-id').value = u.disposal_fias_id || '';
    document.getElementById('unit-disposal-price').value = u.disposal_price || '';
    document.getElementById('unit-buyer-inn').value = u.buyer_inn || '';
    document.getElementById('unit-disposal-status').value = u.disposal_status || 0;
    setTimeout(checkDuplicate, 100);
    setTimeout(updateDisposalFields, 100);
    setTimeout(toggleUnitSoldFields, 10);
  } else {
    ['unit-cz','unit-status','unit-status-select','unit-sold-date','unit-order','unit-disposal-doc-name','unit-disposal-doc-number','unit-disposal-doc-date','unit-disposal-price','unit-buyer-inn'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    document.getElementById('unit-disposal-type').value = 'shipment';
    document.getElementById('unit-disposal-reason').value = 'remote_sale';
    document.getElementById('unit-disposal-doc-type').value = 'прочее';
    document.getElementById('unit-disposal-status').value = '0';
    document.getElementById('unit-sold-check').checked = false;
    document.getElementById('unit-cz-status-display').innerHTML = '<span class="text-muted">— не проверен —</span>';
    document.getElementById('cz-check-status').textContent = '';
    document.getElementById('unit-disposal-address').value = cachedDefaultAddress;
    document.getElementById('unit-disposal-fias-id').value = cachedDefaultFias;
    if (presetSkuId) document.getElementById('unit-sku').value = presetSkuId;
    onUnitSkuChange();
    setTimeout(toggleUnitSoldFields, 10);
  }
  new bootstrap.Modal(document.getElementById('unit-modal')).show();
}

function closeUnitModal() { bootstrap.Modal.getInstance(document.getElementById('unit-modal')).hide(); }

let _unitModalSkus = [];
function onUnitSkuChange() {
  const skuId = parseInt(document.getElementById('unit-sku').value);
  const sku = _unitModalSkus.find(s => s.id === skuId);
  const czFields = document.getElementById('unit-cz-fields');
  const disposalSection = document.getElementById('disposal-section');
  if (sku && sku.has_marking === false) {
    czFields.classList.add('d-none');
    disposalSection.classList.add('d-none');
  } else {
    czFields.classList.remove('d-none');
    disposalSection.classList.remove('d-none');
  }
}

function toggleUnitSoldFields() {
  const soldCheck = document.getElementById('unit-sold-check');
  const statusHidden = document.getElementById('unit-status');
  const statusSelect = document.getElementById('unit-status-select');
  const status = parseInt(statusHidden.value);
  const czStatus = document.getElementById('unit-cz-status-val').value;
  const isRetired = ['RETIRED', 'WITHDRAWN', 'WRITTEN_OFF'].includes(czStatus);
  const els = document.querySelectorAll('.unit-sold-only');
  els.forEach(el => el.style.display = soldCheck.checked ? '' : 'none');
  const disposalSel = document.getElementById('unit-disposal-status');
  if (disposalSel) {
    const opt2 = disposalSel.querySelector('option[value="2"]');
    if (opt2) {
      if (!isRetired) {
        opt2.disabled = true;
        if (parseInt(disposalSel.value) === 2) disposalSel.value = '1';
      } else {
        opt2.disabled = false;
      }
    }
  }
}

function onSoldCheckChange() {
  toggleUnitSoldFields();
}

function pasteCZ() {
  navigator.clipboard.readText().then(t => {
    document.getElementById('unit-cz').value = normalizeCZ(t).replace(/^\xe8/, '');
    checkDuplicate();
  });
}

async function czCheckFromEdit() {
  if (!editingUnitId) { toast('Сначала сохраните единицу', 'error'); return; }
  const btn = document.getElementById('cz-check-btn');
  const statusEl = document.getElementById('cz-check-status');
  const czDisplay = document.getElementById('unit-cz-status-display');
  btn.disabled = true;
  btn.innerHTML = '<i class="bi bi-hourglass-split"></i> Проверка...';
  try {
    const r = await czCheckSingle(editingUnitId);
    if (r && r.ok) {
      statusEl.innerHTML = `<span class="text-success fw-semibold"><i class="bi bi-check-circle"></i> OK</span>`;
      const czName = CZ_STATUS_MAP[r.cz_status] || CZ_STATUS_EXT_MAP[r.cz_status] || r.cz_status;
      czDisplay.innerHTML = czStatusBadge(r.cz_status) + (r.cz_check_date ? ` <small class="text-muted">(${esc(r.cz_check_date)})</small>` : '');
      document.getElementById('unit-cz-status-val').value = r.cz_status || '';
      if (r.disposal_status !== undefined) {
        document.getElementById('unit-disposal-status').value = String(r.disposal_status);
      }
    } else {
      statusEl.innerHTML = `<span class="text-danger"><i class="bi bi-x-circle"></i> ${r ? (r.error || 'Не найден') : 'Ошибка'}</span>`;
      if (r && r.cz_status === null) {
        czDisplay.innerHTML = '<span class="text-muted">КМ не найден в ЧЗ</span>';
        document.getElementById('unit-cz-status-val').value = '';
      }
    }
  } catch (e) { statusEl.innerHTML = `<span class="text-danger">${esc(e.message)}</span>`; }
  btn.disabled = false;
  btn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Проверить статус ЧЗ';
}

function extractShortCZ(code) {
  if (!code) return code;
  const clean = code.replace(/\s/g, '');
  const idx = clean.indexOf('91', 16);
  if (idx > 0) return clean.substring(0, idx);
  return clean;
}

function stripCZCrypto(code) {
  return extractShortCZ(code);
}

function splitCZBody(body) {
  // Структура КМ: 01+GTIN(14), 21+серийный номер, 91+ключ(4), 92+криптохвост(44).
  // Позиция AI 91 считается от конца, поэтому серийник, содержащий «91», разбирается верно.
  if (body.length < 70 || !body.startsWith('01') || body.slice(16, 18) !== '21') return null;
  if (!/^\d{14}$/.test(body.slice(2, 16))) return null;
  const crypto = body.slice(-44);
  if (!/^[A-Za-z0-9+/=]{44}$/.test(crypto)) return null;
  const ai92 = body.length - 46;
  const ai91 = ai92 - 6; // GS 91 + 4-символьный ключ
  if (ai91 <= 18 || body.slice(ai91, ai91 + 2) !== '91' || body.slice(ai92, ai92 + 2) !== '92') return null;
  return { gtin: body.slice(2, 16), serial: body.slice(18, ai91), key: body.slice(ai91 + 2, ai92), ai91, ai92 };
}

function pickCZBody(body) {
  // Серийный номер (13 символов) может содержать две кавычки подряд, поэтому
  // замены «""»→«"» и «\"»→«"» нельзя делать вслепую — они стирают вторую
  // кавычку. Раскрытие применяем, только если оно приближает длину серийного
  // номера к канонической (так приходят экранированные выгрузки).
  const cz = splitCZBody(body);
  const unescaped = body.replace(/""/g, '"').replace(/\\"/g, '"');
  if (unescaped === body) return body;
  const czUnescaped = splitCZBody(unescaped);
  if (!czUnescaped) return body;
  if (!cz) return unescaped;
  if (Math.abs(czUnescaped.serial.length - 13) < Math.abs(cz.serial.length - 13)) return unescaped;
  return body;
}

function normalizeCZ(code) {
  const FNC1 = "\xe8";
  const GS = "\u001d";
  code = code.replace(/\\u001d/gi, GS).replace(/\\x1d/gi, GS);
  code = code.replace(/\\u00e8/gi, FNC1).replace(/\\xe8/gi, FNC1);
  code = code.replace(/\u241d/g, GS);
  // Текстовые литералы → реальные символы
  code = code.replace(/FNC1/g, FNC1);
  code = code.replace(/GS(?=\d{2})/g, GS);
  if (!code) return code;
  if (code[0] !== FNC1 && code[0] !== GS) code = FNC1 + code;
  else if (code[0] === GS) code = FNC1 + code.slice(1);
  code = FNC1 + code.slice(1).replace(/\xe8/g, GS);
  // Разделитель GS ставим по структуре КМ, а не по вхождению «91»: иначе GS
  // попадает внутрь серийного номера, если тот сам содержит цифры 91.
  const body = pickCZBody(code.slice(1).replace(/\u001d/g, ''));
  const cz = splitCZBody(body);
  if (!cz) return code;
  return FNC1 + body.slice(0, cz.ai91) + GS + body.slice(cz.ai91, cz.ai92) + GS + body.slice(cz.ai92);
}

async function saveUnit() {
  if (document.getElementById('unit-save-btn').disabled) {
    toast('Нельзя сохранить: код ЧЗ уже существует', 'error');
    return;
  }
  const disposalReason = document.getElementById('unit-disposal-reason').value;
  const disposalStatus = parseInt(document.getElementById('unit-disposal-status').value);
  const disposalAddress = document.getElementById('unit-disposal-address').value.trim();
  if (disposalStatus > 0 && disposalReason) {
    if (!disposalAddress) {
      toast('Укажите адрес места выбытия', 'error');
      return;
    }
    const isNoDocs = DISPOSAL_REASONS_NO_DOCS.includes(disposalReason);
    if (!isNoDocs && (disposalReason === 'eea_sale' || disposalReason === 'export_eaes')) {
      const docType = document.getElementById('unit-disposal-doc-type').value;
      const price = document.getElementById('unit-disposal-price').value;
      if (!docType) {
        toast('Укажите вид документа', 'error');
        return;
      }
      if (!price || parseFloat(price) <= 0) {
        toast('Укажите цену за единицу', 'error');
        return;
      }
    }
  }
  const data = {
    sku_id: parseInt(document.getElementById('unit-sku').value),
    cz_code: document.getElementById('unit-cz').value.trim() || null,
    status: document.getElementById('unit-sold-check').checked ? 4 : parseInt(document.getElementById('unit-status-select').value),
    sold_date: parseRuDate(document.getElementById('unit-sold-date').value) || null,
    order_number: document.getElementById('unit-order').value.trim(),
    warehouse_id: parseInt(document.getElementById('unit-loc').value),
    disposal_type: document.getElementById('unit-disposal-type').value || null,
    disposal_reason: document.getElementById('unit-disposal-reason').value || null,
    disposal_doc_type: document.getElementById('unit-disposal-doc-type').value || null,
    disposal_doc_name: document.getElementById('unit-disposal-doc-name').value.trim() || null,
    disposal_doc_number: document.getElementById('unit-disposal-doc-number').value.trim() || null,
    disposal_doc_date: document.getElementById('unit-disposal-doc-date').value || null,
    disposal_address: document.getElementById('unit-disposal-address').value.trim() || null,
    disposal_fias_id: document.getElementById('unit-disposal-fias-id').value.trim() || null,
    disposal_price: parseFloat(document.getElementById('unit-disposal-price').value) || null,
    disposal_status: parseInt(document.getElementById('unit-disposal-status').value),
    buyer_inn: document.getElementById('unit-buyer-inn').value.trim() || null,
  };
  try {
    let result;
    if (editingUnitId) result = await api(`/api/units/${editingUnitId}`, { method: 'PUT', body: JSON.stringify(data) });
    else result = await api('/api/units', { method: 'POST', body: JSON.stringify(data) });
    if (result.validation && !result.validation.valid) {
      toast(`Сохранено. Оффлайн-валидация: ${result.validation.warnings.length} предупреждений`, 'warning');
    } else {
      toast('Сохранено', 'success');
    }
    closeUnitModal(); render();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteUnit(id) {
  document.getElementById('delete-unit-id').value = id;
  new bootstrap.Modal(document.getElementById('delete-unit-modal')).show();
}

async function processDeleteUnit() {
  const id = document.getElementById('delete-unit-id').value;
  bootstrap.Modal.getInstance(document.getElementById('delete-unit-modal')).hide();
  await api(`/api/units/${id}`, { method: 'DELETE' }); render();
}

async function moveUnit(id, newWarehouseId) {
  await api(`/api/units/${id}/move`, { method: 'POST', body: JSON.stringify({ warehouse_id: newWarehouseId }) });
  render(); toast('Перемещено', 'success');
}

async function showUnitDetail(id) {
  let u;
  try {
    const r = await api(`/api/units/${id}`);
    u = r.unit;
  } catch (e) { alert('Ошибка загрузки: ' + e.message); return; }
  if (!u) { alert('Единица не найдена: id=' + id); return; }
  const full = normalizeCZ(u.cz_code || '');
  const ozon = full.replace(/\xe8/g, '').replace(/\u001d/g, '\\u001d');
  const report = full.replace(/^\xe8/, '');  // полный КИ без FNC1, с GS
  const turn = full.split('\u001d')[0].replace(/^\xe8/, '');  // краткий — до GS
  let disposalHtml = '';
  if (u.disposal_type && full) {
    disposalHtml = `
      <div class="modal-disposal ${u.disposal_status === 1 ? 'border-success' : ''}">
        <h6><i class="bi bi-arrow-up-right"></i> Данные для отчёта о выводе из оборота</h6>
        <p class="mb-1"><strong>Тип операции:</strong> ${DISPOSAL_TYPES[u.disposal_type] || u.disposal_type}</p>
        <p class="mb-1"><strong>Причина:</strong> ${DISPOSAL_REASONS[u.disposal_reason] || u.disposal_reason || '—'}</p>
        ${u.buyer_inn ? `<p class="mb-1"><strong>ИНН Покупателя:</strong> ${esc(u.buyer_inn)}</p>` : ''}
        <p class="mb-1"><strong>Вид документа:</strong> ${esc(u.disposal_doc_type || '—')}</p>
        <p class="mb-1"><strong>Наименование:</strong> ${esc(u.disposal_doc_name || '—')}</p>
        <p class="mb-1"><strong>Номер:</strong> ${esc(u.disposal_doc_number || '—')}</p>
        <p class="mb-1"><strong>Дата:</strong> ${fmtDate(u.disposal_doc_date)}</p>
        <p class="mb-1"><strong>Адрес:</strong> ${esc(u.disposal_address || '(пусто)')}</p>
        <p class="mb-1"><strong>FIAS ID:</strong> ${u.disposal_fias_id ? '<code>' + esc(u.disposal_fias_id) + '</code>' : '—'}</p>
        <p class="mb-1"><strong>Цена:</strong> ${u.disposal_price ? u.disposal_price.toFixed(2) + ' руб' : '—'}</p>
        <p class="mb-0"><strong>Статус отчёта:</strong> ${disposalBadge(u)}</p>
        ${u.disposal_status === 4 && u.cz_doc_error ? `<p class="mb-0 mt-1 text-danger text-break"><strong>Ответ ЧЗ:</strong> ${esc(u.cz_doc_error)}</p>` : ''}
        ${u.cz_doc_id ? `<p class="mb-0 mt-1"><strong>Документ в ЧЗ:</strong> <code>${esc(u.cz_doc_id)}</code></p>` : ''}
      </div>
    `;
  }
  const html = `
    <p><strong>SKU:</strong> ${esc(u.sku_name)} &middot; <strong>Артикул:</strong> <span class="text-primary font-monospace fw-semibold">${esc(u.sku_article || '—')}</span></p>
    <p><strong>GTIN-14:</strong> <code>${esc(u.gtin14)}</code> &middot; <strong>EAN-13:</strong> ${esc(u.ean13 || '—')}</p>
    ${u.gtin14 ? `<p><strong>Дата производства:</strong> ${u.production_date || '(не указана)'}</p>` : ''}
    ${u.sku_cert_type || u.sku_cert_number ? `<p><strong>Разрешит. документация:</strong> ${esc({'CONFORMITY_CERTIFICATE':'Сертификат соответствия','CONFORMITY_DECLARATION':'Декларация о соответствии','STATE_REGISTRATION_CERTIFICATE':'Свидетельство о гос. рег.','PERMIT':'Разрешение','EXPERTISE_CONCLUSION':'Экспертное заключение','PTC_CONCLUSION':'Заключение ПТЦ'}[u.sku_cert_type] || u.sku_cert_type || '')} ${esc(u.sku_cert_number || '')} ${esc(u.sku_cert_date || '')}</p>` : ''}
    <p><strong>ID:</strong> <span class="font-monospace fw-bold">#${u.id}</span> &middot; <strong>Склад:</strong> ${warehouseBadge(u.warehouse_name)} &middot; <strong>Статус:</strong> ${statusBadge(u.status)}</p>
    ${u.cz_status ? `<p><strong>Статус в ЧЗ:</strong> ${czStatusBadge(u.cz_status)} <small class="text-muted">(${esc(u.cz_check_date || '—')})</small> ${full ? `<button class="btn btn-outline-info btn-sm ms-2" onclick="czCheckSingle(${u.id}).then(() => showUnitDetail(${u.id}))"><i class="bi bi-arrow-clockwise"></i> Обновить</button>` : ''}</p>` : (full ? `<p><strong>Статус в ЧЗ:</strong> <span class="text-muted">КМ не найден в ЧЗ</span> <button class="btn btn-outline-info btn-sm ms-2" onclick="czCheckSingle(${u.id}).then(() => showUnitDetail(${u.id}))"><i class="bi bi-arrow-clockwise"></i> Проверить</button></p>` : '')}
    ${u.order_number ? `<p><strong>Номер заказа:</strong> ${esc(u.order_number)}</p>` : ''}
    ${u.sold_date ? `<p><strong>Дата продажи:</strong> ${fmtDate(u.sold_date)}</p>` : ''}
    ${![4,5].includes(u.status) && full ? `
    <div class="d-flex gap-2 align-items-center mb-3 p-2 border rounded bg-light">
      <span class="fw-semibold small">Списать:</span>
      <select class="form-select form-select-sm" id="writeoff-reason-${u.id}" style="width:auto">
        <option value="loss">Утрата</option>
        <option value="destruction">Уничтожение</option>
        <option value="utilization">Утилизация</option>
        <option value="market_recall">Отзыв товаров с рынка</option>
      </select>
      <button class="btn btn-outline-warning btn-sm" onclick="writeOffUnit(${u.id})"><i class="bi bi-x-octagon"></i> Списать</button>
    </div>
    ` : ''}
    ${full ? `
      <h6 class="mt-3">Код маркировки (КИЗ) — полный</h6>
      <div class="text-center mb-2"><img src="/api/units/${u.id}/dm-image" alt="DataMatrix КИЗ" style="max-width:200px;border:1px solid #ddd;border-radius:4px" /></div>
      <div class="code-box mb-2">${esc(full).replace(/\xe8/g, '<b class="text-primary">FNC1</b>').replace(/\u001d/g, '<b class="text-danger">GS</b>')}</div>
      <button class="btn btn-outline-secondary btn-sm mb-2" onclick="copyText('${full.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
      <h6>Код для отчёта о нанесении</h6>
      <div class="code-box mb-2">${esc(report).replace(/\u001d/g, '<b class="text-danger">GS</b>')}</div>
      <button class="btn btn-outline-secondary btn-sm mb-2" onclick="copyText('${report.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
      <h6>КМ для Маркетплейсов</h6>
      <div class="code-box mb-2">${esc(ozon)}</div>
      <button class="btn btn-outline-secondary btn-sm mb-2" onclick="copyText('${ozon.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
      <h6>КМ для ввода в оборот и вывода из него</h6>
      <div class="code-box mb-2">${esc(turn)}</div>
      <button class="btn btn-outline-secondary btn-sm mb-2" onclick="copyText('${turn.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
    ` : '<p class="text-warning fw-semibold"><i class="bi bi-hourglass-split"></i> Нет кода ЧЗ</p>'}
    ${disposalHtml}
  `;
  document.getElementById('unit-detail-content').innerHTML = html;
  if (full) {
    try {
      const vr = await fetch(`/api/units/validate?cz=${encodeURIComponent(u.cz_code)}&sku_id=${u.sku_id || ''}`);
      const vd = await vr.json();
      if (!vd.valid && vd.warnings && vd.warnings.length > 0) {
        const warnHtml = `<div class="alert alert-warning mt-3"><i class="bi bi-exclamation-triangle"></i> <strong>Оффлайн-валидация:</strong><ul class="mb-0 mt-1">${vd.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>`;
        document.getElementById('unit-detail-content').insertAdjacentHTML('beforeend', warnHtml);
      }
    } catch (e) {}
  }
  unitDetailModal.show();
}

function copyText(t) {
  navigator.clipboard.writeText(t);
  toast('Скопировано', 'success');
}

async function writeOffUnit(id) {
  const reason = document.getElementById(`writeoff-reason-${id}`).value;
  const reasonNames = { loss: 'утрата', destruction: 'уничтожение', utilization: 'утилизация', market_recall: 'отзыв с рынка' };
  if (!confirm(`Списать товар #${id} (${reasonNames[reason] || reason})?\n\nСтатус изменится на «Выбыл». Вывод из оборота выполняется вручную через ЛК ЧЗ.`)) return;
  try {
    const r = await api(`/api/units/${id}/write-off`, { method: 'POST', body: JSON.stringify({ reason }) });
    toast(r.message, 'success');
    unitDetailModal.hide();
    render();
  } catch (e) { toast(e.message, 'error'); }
}

// ============ QUICK SELL (CART) ============
function validateINN(inn) {
  if (!inn) return { valid: false, error: '' };
  if (validateInn(inn)) return { valid: true };
  const s = inn.replace(/\D/g, '');
  if (s.length !== 10 && s.length !== 12) return { valid: false, error: 'ИНН должен быть 10 или 12 цифр' };
  return { valid: false, error: 'Неверная контрольная цифра ИНН' };
}

let _innValid = false;
function onReasonChange() {
  const reason = document.getElementById('qs-reason').value;
  const innInput = document.getElementById('qs-buyer-inn');
  const innHint = document.getElementById('qs-inn-hint');
  const orderInput = document.getElementById('qs-order');
  if (reason === 'remote_sale') {
    orderInput.placeholder = '№ заказа';
  } else {
    orderInput.placeholder = '№ передаточного документа';
  }
  document.getElementById('qs-doc-fields').classList.toggle('d-none', reason === 'remote_sale');
  onDocTypeChange();
  if (REQUIRES_INN.includes(reason)) {
    innInput.disabled = false;
    innInput.required = true;
    innHint.textContent = 'ИНН обязателен';
    innHint.classList.add('text-danger');
    innHint.classList.remove('text-muted');
    innInput.classList.remove('is-invalid');
    _innValid = false;
  } else {
    innInput.disabled = true;
    innInput.required = false;
    innInput.value = '';
    innHint.textContent = '';
    innHint.classList.remove('text-danger');
    innHint.classList.add('text-muted');
    innInput.classList.remove('is-invalid');
    _innValid = true;
  }
  updateSubmitBtn();
}

function onDocTypeChange() {
  const isOther = document.getElementById('qs-doc-type').value === 'прочее';
  document.getElementById('qs-doc-name-col').classList.toggle('d-none', !isOther);
}

function onInnInput() {
  const innInput = document.getElementById('qs-buyer-inn');
  const innHint = document.getElementById('qs-inn-hint');
  const val = innInput.value.trim();
  if (!val) {
    _innValid = false;
    innInput.classList.remove('is-invalid');
    innHint.textContent = 'ИНН обязателен';
    innHint.classList.add('text-danger');
    innHint.classList.remove('text-muted');
    updateSubmitBtn();
    return;
  }
  const result = validateINN(val);
  if (result.valid) {
    _innValid = true;
    innInput.classList.remove('is-invalid');
    innHint.textContent = 'ИНН корректен';
    innHint.classList.remove('text-danger');
    innHint.classList.add('text-success');
  } else {
    _innValid = false;
    innInput.classList.add('is-invalid');
    innHint.textContent = result.error;
    innHint.classList.add('text-danger');
    innHint.classList.remove('text-success');
  }
  updateSubmitBtn();
}

async function renderQuickSell() {
  const warehouses = await api('/api/warehouses');
  cachedWarehouses = warehouses;
  const sel = document.getElementById('qs-target-warehouse');
  if (sel) {
    sel.innerHTML = warehouses.map(w => whOption(w)).join('');
  }
  const dateEl = document.getElementById('qs-sell-date');
  if (dateEl && !dateEl.value) {
    dateEl.value = new Date().toISOString().slice(0, 10);
  }
  renderCart();
  updateSubmitBtn();
}

function updateSubmitBtn() {
  const btn = document.getElementById('qs-submit-btn');
  const order = document.getElementById('qs-order').value.trim();
  const wh = document.getElementById('qs-target-warehouse').value;
  const reason = document.getElementById('qs-reason').value;
  const buyerInn = document.getElementById('qs-buyer-inn').value.trim();
  const total = qsCart.reduce((s, i) => s + (i.price || 0), 0);
  if (qsCart.length > 0 && order && wh) {
    if (REQUIRES_INN.includes(reason)) {
      if (!buyerInn) {
        btn.disabled = true;
        btn.innerHTML = `<i class="bi bi-lightning"></i> Укажите ИНН`;
        return;
      }
      if (!_innValid) {
        btn.disabled = true;
        btn.innerHTML = `<i class="bi bi-lightning"></i> ИНН некорректен`;
        return;
      }
    }
    btn.disabled = false;
    btn.innerHTML = `<i class="bi bi-lightning"></i> Продать всё (${qsCart.length} поз., ${total.toFixed(0)} ₽)`;
  } else {
    btn.disabled = true;
    btn.innerHTML = `<i class="bi bi-lightning"></i> Продать`;
  }
}

let _previewTimer = null;
function previewAddCode() {
  const code = document.getElementById('qs-add-code').value.trim();
  const el = document.getElementById('qs-find-result');
  clearTimeout(_previewTimer);
  if (!code) { el.innerHTML = ''; return; }
  _previewTimer = setTimeout(async () => {
    try {
      const searchCode = stripCZCrypto(code);
      const data = await api(`/api/units/find-by-code?code=${encodeURIComponent(searchCode)}`);
      if (!data.found) {
        const isGtinOrEan = /^\d{13,14}$/.test(code.replace(/\s/g, ''));
        const isArticle = /^\w{2,20}$/.test(code.replace(/\s/g, '')) && !isGtinOrEan;
        if (isGtinOrEan || isArticle) {
          el.innerHTML = '<div class="alert alert-warning py-2"><i class="bi bi-exclamation-triangle"></i> <strong>Товар не найден.</strong> Если товар подлежит маркировке — ищите его по <strong>коду маркировки (КМ)</strong>, а не по GTIN/Артикулу/EAN.</div>';
        } else {
          el.innerHTML = '<div class="alert alert-warning py-2">Товар не найден</div>';
        }
        return;
      }
      const u = data.unit;
      const isNoMarking = !u.cz_code;

      let czSection = '';
      if (!isNoMarking) {
        const full = normalizeCZ(u.cz_code || '');
        const ozonCode = full.replace(/\xe8/g, '').replace(/\u001d/g, '\\u001d');
        czSection = `
          <div class="mt-2">
            <small class="fw-semibold">КМ для Маркетплейсов:</small>
            <div class="code-box mb-1" style="font-size:11px">${esc(ozonCode)}</div>
            <button class="btn btn-outline-primary btn-sm" onclick="copyText('${ozonCode.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
          </div>`;
      }

      el.innerHTML = `
        <div class="card mt-2 border-${isNoMarking ? 'info' : 'success'}">
          <div class="card-body py-2">
            <h6>${isNoMarking ? 'Единица без маркировки' : 'Найдена единица'} #${u.id}</h6>
            <p class="mb-1"><strong>SKU:</strong> ${esc(u.sku_name)} &middot; <strong>Артикул:</strong> ${esc(u.sku_article || '—')}</p>
            <p class="mb-1"><strong>Склад:</strong> ${warehouseBadge(u.warehouse_name)} &middot; <strong>Статус:</strong> ${statusBadge(u.status)}</p>
            ${isNoMarking ? '<div class="alert alert-info py-1 px-2 mt-1 mb-0 small"><i class="bi bi-info-circle"></i> Без маркировки — отчёт о выбытии не потребуется</div>' : ''}
            ${u.cz_status ? `<p class="mb-1"><strong>Статус в ЧЗ:</strong> ${czStatusBadge(u.cz_status)}</p>` : ''}
            ${u.order_number ? `<p class="mb-1"><strong>Заказ:</strong> ${esc(u.order_number)}</p>` : ''}
            ${u.sold_date ? `<p class="mb-1"><strong>Дата продажи:</strong> ${fmtDate(u.sold_date)}</p>` : ''}
            ${czSection}
          </div>
        </div>
      `;
    } catch (e) {
      el.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
    }
  }, 400);
}

function cartItem(u, price) {
  return {
    unit_id: u.id,
    cz_code: u.cz_code || null,
    sku_name: u.sku_name,
    sku_article: u.sku_article || '',
    has_marking: !!u.cz_code,
    price: price,
    warehouse_id: u.warehouse_id,
    warehouse_name: u.warehouse_name,
  };
}

// ===== МАССОВАЯ ПРОДАЖА ИЗ ОСТАТКОВ =====
let bulkSellUnits = [];

// Выбранные в «Остатках» непроданные единицы (запросы порциями: сервер отдаёт до 500 за раз)
async function fetchSelectedStockUnits() {
  const ids = [...selectedUnits.stock];
  const units = [];
  for (let i = 0; i < ids.length; i += 500) {
    const data = await api('/api/units?per_page=500&ids=' + ids.slice(i, i + 500).join(','));
    units.push(...data.units);
  }
  return units;
}

// Причина, по которой единицу нельзя продать, или null
function sellBlocker(u) {
  if (qsCart.some(i => i.unit_id === u.id)) return 'уже в корзине';
  if (u.cz_code) return u.status === 3 ? null : `статус «${STATUSES[u.status]}», нужен «В обороте»`;
  return u.has_marking ? 'нет кода ЧЗ' : null;
}

async function openBulkSellModal() {
  let units;
  try { units = await fetchSelectedStockUnits(); } catch (e) { toast(e.message, 'error'); return; }
  bulkSellUnits = [];
  const skipped = {};
  const missing = selectedUnits.stock.size - units.length;
  if (missing > 0) skipped['уже продан или удалён'] = missing;
  units.forEach(u => {
    const reason = sellBlocker(u);
    if (reason) skipped[reason] = (skipped[reason] || 0) + 1;
    else bulkSellUnits.push(u);
  });

  const groups = new Map();
  bulkSellUnits.forEach(u => {
    if (!groups.has(u.sku_id)) groups.set(u.sku_id, { name: u.sku_name, article: u.sku_article, count: 0 });
    groups.get(u.sku_id).count++;
  });
  document.getElementById('bulk-sell-skipped').innerHTML = Object.keys(skipped).length
    ? `<div class="alert alert-warning py-2 small">Не попадут в продажу:<br>${Object.entries(skipped).map(([r, n]) => `${n} ед. — ${esc(r)}`).join('<br>')}</div>` : '';
  document.querySelector('#bulk-sell-table tbody').innerHTML = [...groups].map(([skuId, g]) => `<tr>
      <td>${esc(g.name)} <span class="text-muted">${esc(g.article || '')}</span></td>
      <td>${g.count}</td>
      <td><input type="number" class="form-control form-control-sm bulk-sell-price" data-sku="${skuId}" step="0.01" min="0.01" placeholder="0.00" oninput="updateBulkSellTotal()"></td>
    </tr>`).join('') || '<tr><td colspan="3" class="text-center text-muted">Нет единиц, доступных для продажи</td></tr>';
  document.getElementById('bulk-sell-price-all').value = '';
  updateBulkSellTotal();
  bootstrap.Modal.getOrCreateInstance(document.getElementById('bulk-sell-modal')).show();
}

function applyBulkSellPrice(val) {
  document.querySelectorAll('.bulk-sell-price').forEach(el => { el.value = val; });
  updateBulkSellTotal();
}

function bulkSellPrices() {
  const prices = {};
  document.querySelectorAll('.bulk-sell-price').forEach(el => { prices[el.dataset.sku] = parseFloat(el.value) || 0; });
  return prices;
}

function updateBulkSellTotal() {
  const prices = bulkSellPrices();
  const total = bulkSellUnits.reduce((s, u) => s + prices[u.sku_id], 0);
  document.getElementById('bulk-sell-total').textContent = `${bulkSellUnits.length} ед. на ${total.toFixed(2)} ₽`;
  document.getElementById('bulk-sell-btn').disabled =
    !bulkSellUnits.length || Object.values(prices).some(p => p <= 0);
}

function confirmBulkSell() {
  const prices = bulkSellPrices();
  bulkSellUnits.forEach(u => qsCart.push(cartItem(u, prices[u.sku_id])));
  const count = bulkSellUnits.length;
  bulkSellUnits = [];
  bootstrap.Modal.getInstance(document.getElementById('bulk-sell-modal')).hide();
  clearSelection('stock');
  document.getElementById('qs-result').innerHTML = '';
  document.querySelector('#nav .nav-link[data-tab="quicksell"]').click();
  toast(`Добавлено в продажу: ${count} ед. Укажите номер заказа и склад`, 'success');
}

async function addToCart() {
  const code = document.getElementById('qs-add-code').value.trim();
  const price = parseFloat(document.getElementById('qs-add-price').value);
  const statusEl = document.getElementById('qs-add-status');
  const order = document.getElementById('qs-order').value.trim();
  const wh = document.getElementById('qs-target-warehouse').value;

  if (!code) { toast('Введите код товара', 'error'); return; }
  if (!order) { toast('Введите номер заказа', 'error'); return; }
  if (!wh) { toast('Выберите склад', 'error'); return; }
  if (!price || price <= 0) { toast('Укажите цену', 'error'); return; }

  statusEl.innerHTML = '<small class="text-muted"><i class="bi bi-hourglass-split"></i> Поиск...</small>';

  try {
    const searchCode = stripCZCrypto(code);
    const data = await api(`/api/units/find-by-code?code=${encodeURIComponent(searchCode)}`);
    if (!data.found) {
      const isGtinOrEan = /^\d{13,14}$/.test(code.replace(/\s/g, ''));
      const isArticle = /^\w{2,20}$/.test(code.replace(/\s/g, '')) && !isGtinOrEan;
      if (isGtinOrEan || isArticle) {
        statusEl.innerHTML = '<div class="alert alert-warning py-1 px-2 mb-0 small"><i class="bi bi-exclamation-triangle"></i> Товар не найден. Если товар подлежит маркировке — ищите его по <strong>коду маркировки (КМ)</strong>, а не по GTIN/Артикулу/EAN.</div>';
      } else {
        statusEl.innerHTML = '<div class="alert alert-warning py-1 px-2 mb-0 small">Товар не найден</div>';
      }
      return;
    }
    const u = data.unit;

    if (u.status === 4 || u.status === 5) {
      statusEl.innerHTML = `<div class="alert alert-danger py-1 px-2 mb-0 small">Товар уже продан (#${u.id})</div>`;
      return;
    }
    if (u.cz_code && u.status !== 3) {
      statusEl.innerHTML = `<div class="alert alert-danger py-1 px-2 mb-0 small">Товар в статусе «${statusBadge(u.status)}» — нужен статус «В обороте»</div>`;
      return;
    }

    if (qsCart.some(i => i.unit_id === u.id)) {
      statusEl.innerHTML = `<div class="alert alert-warning py-1 px-2 mb-0 small">Единица #${u.id} уже в списке</div>`;
      return;
    }

    qsCart.push(cartItem(u, price));

    document.getElementById('qs-add-code').value = '';
    document.getElementById('qs-add-price').value = '';
    document.getElementById('qs-find-result').innerHTML = '';
    statusEl.innerHTML = `<small class="text-success"><i class="bi bi-check-circle"></i> Добавлен: #${u.id} ${esc(u.sku_name)}</small>`;
    setTimeout(() => { statusEl.innerHTML = ''; }, 2000);

    renderCart();
    updateSubmitBtn();
    document.getElementById('qs-add-code').focus();
  } catch (e) {
    statusEl.innerHTML = `<div class="alert alert-danger py-1 px-2 mb-0 small">${esc(e.message)}</div>`;
  }
}

function removeFromCart(index) {
  qsCart.splice(index, 1);
  renderCart();
  updateSubmitBtn();
}

function updateCartPrice(index, val) {
  qsCart[index].price = parseFloat(val) || 0;
  updateSubmitBtn();
}

function renderCart() {
  const el = document.getElementById('qs-cart');
  if (!el) return;
  if (qsCart.length === 0) {
    el.innerHTML = '';
    return;
  }
  const total = qsCart.reduce((s, i) => s + (i.price || 0), 0);
  let html = `<div class="card border-primary mb-2"><div class="card-body py-2">`;
  html += `<h6 class="mb-2"><i class="bi bi-cart-check"></i> Позиции в заказе: <strong>${qsCart.length}</strong> &middot; Итого: <strong class="text-success">${total.toFixed(2)} ₽</strong></h6>`;
  html += `<div class="table-responsive"><table class="table table-sm table-bordered mb-0 align-middle"><thead class="table-light"><tr>`;
  html += `<th style="width:40px">#</th><th>Товар</th><th style="width:300px">Код ЧЗ / КМ</th><th style="width:130px">Цена</th><th style="width:50px"></th>`;
  html += `</tr></thead><tbody>`;

  qsCart.forEach((item, i) => {
    html += `<tr>`;
    html += `<td class="text-muted">${i + 1}</td>`;
    html += `<td><strong>${esc(item.sku_name)}</strong>`;
    if (item.sku_article) html += ` <span class="text-muted">${esc(item.sku_article)}</span>`;
    html += `</td>`;
    if (item.has_marking && item.cz_code) {
      const czNorm = normalizeCZ(item.cz_code);
      const ozonCode = czNorm.replace(/\xe8/g, '').replace(/\u001d/g, '\\u001d');
      html += `<td><div class="code-box font-monospace" style="font-size:10px;max-width:280px;cursor:pointer;line-height:1.2" onclick="copyText('${esc(ozonCode).replace(/'/g, "\\'")}')">${esc(ozonCode)} <i class="bi bi-clipboard text-primary ms-1" title="Нажмите, чтобы скопировать КМ для маркетплейса"></i></div></td>`;
    } else {
      html += `<td><span class="text-muted fst-italic">нет ЧЗ</span></td>`;
    }
    html += `<td><input type="number" class="form-control form-control-sm" step="0.01" min="0" value="${item.price}" onchange="updateCartPrice(${i}, this.value)" style="width:110px"></td>`;
    html += `<td><button class="btn btn-outline-danger btn-sm" onclick="removeFromCart(${i})" title="Удалить"><i class="bi bi-x-lg"></i></button></td>`;
    html += `</tr>`;
  });

  html += `</tbody></table></div>`;
  html += `<div class="d-flex gap-2 mt-2">
    <button class="btn btn-outline-primary btn-sm" onclick="downloadCartKM()"><i class="bi bi-download"></i> Скачать КМ в csv</button>
  </div>`;
  html += `</div></div>`;
  el.innerHTML = html;
}

function downloadCartKM() {
  if (qsCart.length === 0) { toast('Корзина пуста', 'error'); return; }
  let csv = '';
  qsCart.forEach(item => {
    if (item.has_marking && item.cz_code) {
      const czNorm = normalizeCZ(item.cz_code);
      const turn = czNorm.split('\u001d')[0].replace(/^\xe8/, '');
      csv += turn + '\n';
    }
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `km_cart_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  toast('CSV скачан', 'success');
}

async function submitCart() {
  if (qsCart.length === 0) return;
  const btn = document.getElementById('qs-submit-btn');
  const targetWh = parseInt(document.getElementById('qs-target-warehouse').value);
  const orderNumber = document.getElementById('qs-order').value.trim();
  const sellDate = document.getElementById('qs-sell-date').value;
  const reason = document.getElementById('qs-reason').value;
  const buyerInn = document.getElementById('qs-buyer-inn').value.trim();
  const resultDiv = document.getElementById('qs-result');
  const docFields = {};
  if (reason !== 'remote_sale') {
    docFields.disposal_doc_type = document.getElementById('qs-doc-type').value;
    docFields.disposal_doc_date = document.getElementById('qs-doc-date').value;
    if (docFields.disposal_doc_type === 'прочее') {
      docFields.disposal_doc_name = document.getElementById('qs-doc-name').value.trim();
      if (!docFields.disposal_doc_name) { toast('Укажите наименование документа', 'error'); return; }
    }
  }

  if (!orderNumber) { toast('Введите номер заказа', 'error'); return; }
  if (!targetWh) { toast('Выберите склад', 'error'); return; }

  // Чёрный список покупателей Озон: код покупателя — часть номера заказа до первого дефиса
  const ozonCode = orderNumber.split('-')[0].trim();
  if (ozonCode && ozonBlacklist.length > 0 && ozonBlacklist.includes(ozonCode)) {
    if (!confirm(`ВНИМАНИЕ: покупатель Озон ${ozonCode} в чёрном списке!\n\nЗаказ: ${orderNumber}\n\nТочно оформить этот заказ?`)) {
      return;
    }
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="bi bi-hourglass-split"></i> Обработка...';

  // Сначала единицы, уже лежащие на складе списания: перенос на виртуальный склад
  // удаляет с него непроданную единицу того же SKU, и она может быть в этой же корзине
  const items = [...qsCart].sort((a, b) => (b.warehouse_id === targetWh) - (a.warehouse_id === targetWh));

  let success = 0, errors = [];
  for (const item of items) {
    try {
      if (item.has_marking) {
        const payload = { cz_code: item.cz_code, ...docFields };
        if (targetWh) payload.target_warehouse_id = targetWh;
        if (orderNumber) payload.order_number = orderNumber;
        if (item.price) payload.disposal_price = item.price;
        if (sellDate) payload.sold_date = sellDate;
        if (reason) payload.disposal_reason = reason;
        if (buyerInn) payload.buyer_inn = buyerInn;
        await api('/api/units/quick-sell', { method: 'POST', body: JSON.stringify(payload) });
      } else {
        const payload = { unit_id: item.unit_id };
        if (targetWh) payload.target_warehouse_id = targetWh;
        if (orderNumber) payload.order_number = orderNumber;
        if (item.price) payload.disposal_price = item.price;
        if (sellDate) payload.sold_date = sellDate;
        await api('/api/units/sell-no-marking', { method: 'POST', body: JSON.stringify(payload) });
      }
      success++;
    } catch (e) {
      errors.push(`#${item.unit_id} ${item.sku_name}: ${e.message}`);
    }
  }

  if (success > 0) {
    toast(`Продано ${success} из ${qsCart.length} позиций`, errors.length === 0 ? 'success' : 'warning');
    resultDiv.innerHTML = `<div class="alert ${errors.length === 0 ? 'alert-success' : 'alert-warning'}">
      <i class="bi bi-check-circle"></i> Продано <strong>${success}</strong> из ${qsCart.length} позиций
      ${errors.length > 0 ? '<br>' + errors.map(e => `<small class="text-danger">${esc(e)}</small>`).join('<br>') : ''}
    </div>`;
  } else {
    resultDiv.innerHTML = `<div class="alert alert-danger"><i class="bi bi-x-circle"></i> Ошибка продажи:<br>${errors.map(e => `<small>${esc(e)}</small>`).join('<br>')}</div>`;
  }

  qsCart = [];
  renderCart();
  updateSubmitBtn();

  // clear quick‑sell form inputs after successful sale
  document.getElementById('qs-order').value = '';
  document.getElementById('qs-sell-date').value = '';
  document.getElementById('qs-reason').value = 'remote_sale';
  document.getElementById('qs-doc-type').value = 'УПД';
  document.getElementById('qs-doc-name').value = '';
  document.getElementById('qs-doc-date').value = '';
  document.getElementById('qs-buyer-inn').value = '';
  document.getElementById('qs-add-code').value = '';
  document.getElementById('qs-add-price').value = '';
  document.getElementById('qs-add-status').innerHTML = '';
  onReasonChange();

  btn.disabled = false;
  btn.innerHTML = '<i class="bi bi-lightning"></i> Продать';
  render();
}

function findUnitByCode() {
  const code = document.getElementById('qs-find-code').value.trim();
  if (!code) { toast('Введите код', 'error'); return; }
  const resultDiv = document.getElementById('qs-find-result');
  const searchCode = stripCZCrypto(code);
  api(`/api/units/find-by-code?code=${encodeURIComponent(searchCode)}`).then(data => {
    if (!data.found) {
      const isGtinOrEan = /^\d{13,14}$/.test(code.replace(/\s/g, ''));
      const isArticle = /^\w{2,20}$/.test(code.replace(/\s/g, '')) && !isGtinOrEan;
      if (isGtinOrEan || isArticle) {
        resultDiv.innerHTML = '<div class="alert alert-warning py-2"><i class="bi bi-exclamation-triangle"></i> <strong>Товар не найден.</strong> Если товар подлежит маркировке — ищите его по <strong>коду маркировки (КМ)</strong>, а не по GTIN/Артикулу/EAN.</div>';
      } else {
        resultDiv.innerHTML = '<div class="alert alert-warning py-2">Товар не найден</div>';
      }
      return;
    }
    const u = data.unit;
    const isNoMarking = !u.cz_code;

    let czSection = '';
    if (!isNoMarking) {
      const full = normalizeCZ(u.cz_code || '');
      const ozonCode = full.replace(/\xe8/g, '').replace(/\u001d/g, '\\u001d');
      czSection = `
        <div class="mt-2">
          <small class="fw-semibold">КМ для Маркетплейсов:</small>
          <div class="code-box mb-1" style="font-size:11px">${esc(ozonCode)}</div>
          <button class="btn btn-outline-primary btn-sm" onclick="copyText('${ozonCode.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
        </div>`;
    }

    resultDiv.innerHTML = `
      <div class="card mt-2 border-${isNoMarking ? 'info' : 'success'}">
        <div class="card-body py-2">
          <h6>${isNoMarking ? 'Единица без маркировки' : 'Найдена единица'} #${u.id}</h6>
          <p class="mb-1"><strong>SKU:</strong> ${esc(u.sku_name)} &middot; <strong>Артикул:</strong> ${esc(u.sku_article || '—')}</p>
          <p class="mb-1"><strong>Склад:</strong> ${warehouseBadge(u.warehouse_name)} &middot; <strong>Статус:</strong> ${statusBadge(u.status)}</p>
          ${isNoMarking ? '<div class="alert alert-info py-1 px-2 mt-1 mb-0 small"><i class="bi bi-info-circle"></i> Без маркировки — отчёт о выбытии не потребуется</div>' : ''}
          ${u.cz_status ? `<p class="mb-1"><strong>Статус в ЧЗ:</strong> ${czStatusBadge(u.cz_status)}</p>` : ''}
          ${u.order_number ? `<p class="mb-1"><strong>Заказ:</strong> ${esc(u.order_number)}</p>` : ''}
          ${u.sold_date ? `<p class="mb-1"><strong>Дата продажи:</strong> ${fmtDate(u.sold_date)}</p>` : ''}
          ${czSection}
          <div class="d-flex gap-2 mt-2">
            <button class="btn btn-sm btn-outline-primary" onclick="showUnitDetail(${u.id})"><i class="bi bi-info-circle"></i> Подробнее</button>
            <button class="btn btn-sm btn-outline-secondary" onclick="openUnitModal(${u.id})"><i class="bi bi-pencil"></i> Изменить</button>
          </div>
        </div>
      </div>
    `;
  }).catch(e => {
    resultDiv.innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`;
  });
}

// ============ SORTING ============
function updateSortHeaders() {
  document.querySelectorAll('#stock-table th.sortable').forEach(th => {
    th.classList.toggle('active', th.dataset.sort === stockSort.field);
  });
}

function toggleSort(field) {
  if (stockSort.field === field) stockSort.dir = stockSort.dir === 'asc' ? 'desc' : 'asc';
  else { stockSort.field = field; stockSort.dir = 'asc'; }
  stockPage = 1;
  updateSortHeaders();
  renderStock();
}

async function renderStock() {
  const warehouses = await api('/api/warehouses');
  const skus = await api('/api/skus');
  const locFilter = document.getElementById('stock-filter');
  const curLoc = locFilter.value;
  locFilter.innerHTML = '<option value="all">Все склады</option>' + warehouses.map(w => whOption(w)).join('');
  if (curLoc) locFilter.value = curLoc;

  const skuFilter = document.getElementById('stock-sku-filter');
  const curSku = skuFilter.value;
  skuFilter.innerHTML = '<option value="all">Все SKU</option>' + skus.map(s => `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''}</option>`).join('');
  if (curSku) skuFilter.value = curSku;

  const params = new URLSearchParams();
  if (locFilter.value !== 'all') params.set('warehouse_id', locFilter.value);
  if (skuFilter.value !== 'all') params.set('sku_id', skuFilter.value);
  const st = document.getElementById('stock-status-filter').value;
  if (st !== 'all') params.set('status', st);
  if (document.getElementById('stock-no-cz').checked) params.set('no_cz', '1');
  const q = document.getElementById('stock-search').value;
  if (q) params.set('q', q);
  params.set('sort', stockSort.field);
  params.set('order', stockSort.dir);
  params.set('page', stockPage);
  params.set('per_page', PER_PAGE);

  const data = await api('/api/units?' + params.toString());
  const units = data.units;
  const total = data.total;
  const totalPages = Math.ceil(total / PER_PAGE);
  const tbody = document.querySelector('#stock-table tbody');
  tbody.innerHTML = units.map(u => {
    const moveOpts = warehouses.filter(w => w.id !== u.warehouse_id).map(w => whOption(w)).join('');
    let rowClass = '';
    if (u.was_returned) {
      rowClass = 'unit-returned';
    } else if (u.cz_code && u.cz_offline_valid === false) {
      rowClass = 'unit-validation-failed';
    } else if (u.cz_status && ['BLOCKED', 'UNDEFINED', 'EMPTY'].includes(u.cz_status)) {
      rowClass = 'unit-cz-invalid';
    } else if (!u.cz_code) {
      rowClass = 'table-warning';
    }
    return `<tr class="${rowClass}" ${rowClass === 'unit-validation-failed' ? 'title="Оффлайн-валидация не пройдена"' : rowClass === 'unit-cz-invalid' ? 'title="Проблема со статусом в ЧЗ"' : ''}>
      <td><input type="checkbox" class="form-check-input" data-id="${u.id}" onchange="toggleRow('stock',${u.id},this.checked)" ${selectedUnits.stock.has(u.id) ? 'checked' : ''}></td>
      <td class="font-monospace fw-bold">#${u.id}</td>
      <td>${esc(u.sku_name || '')}<br><small class="text-muted"><code>${esc(u.gtin14 || '')}</code></small></td>
      <td><span class="text-primary font-monospace fw-semibold">${esc(u.sku_article || '—')}</span></td>
      <td>${warehouseBadge(u.warehouse_name)}</td>
      <td>${statusBadge(u.status)}${u.was_returned ? ' <span class="badge bg-danger"><i class="bi bi-arrow-counterclockwise"></i> Возвраты</span>' : ''}${u.cz_code && u.cz_offline_valid === false ? ' <span class="badge bg-danger" title="Оффлайн-валидация не пройдена"><i class="bi bi-exclamation-triangle"></i></span>' : ''}${u.cz_status && ['BLOCKED', 'UNDEFINED', 'EMPTY'].includes(u.cz_status) ? ' <span class="badge bg-warning text-dark" title="Проблема со статусом в ЧЗ"><i class="bi bi-exclamation-circle"></i></span>' : ''}</td>
      <td>${u.cz_status ? czStatusBadge(u.cz_status) : '<span class="text-muted">—</span>'}</td>
      <td>${u.cz_code ? `<div class="code-box" style="font-size:10px;cursor:pointer${u.cz_offline_valid === false ? ';border-color:#e53935;background:#fce4ec' : ''}" onclick="copyText('${(normalizeCZ(u.cz_code).replace(/^\xe8/, '')).split('\u001d')[0].replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')" title="Нажмите, чтобы скопировать КМ">${esc((normalizeCZ(u.cz_code).replace(/^\xe8/, '')).split('\u001d')[0])}</div>` : '<span class="text-warning"><i class="bi bi-hourglass-split"></i> нет ЧЗ</span>'}</td>
      <td class="text-nowrap">
        <div class="btn-group btn-group-sm">
          <button class="btn btn-outline-primary" onclick="showUnitDetail(${u.id})" title="Подробнее"><i class="bi bi-info-circle"></i></button>
          <button class="btn btn-outline-secondary" onclick="openUnitModal(${u.id})" title="Изменить"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-outline-info" onclick="openLabelsForUnit(${u.sku_id},${u.id})" title="Этикетка"><i class="bi bi-tag"></i></button>
          <select class="form-select form-select-sm" style="width:auto" onchange="if(this.value){moveUnit(${u.id},parseInt(this.value));this.value=''}">
            <option value="">Переместить…</option>${moveOpts}
          </select>
          <button class="btn btn-outline-danger" onclick="deleteUnit(${u.id})" title="Удалить"><i class="bi bi-trash"></i></button>
        </div>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="9" class="text-center text-muted">Нет единиц</td></tr>';

  renderPagination('stock', stockPage, totalPages, total, 'stockPage');
}

async function renderSold() {
  const [skus, warehouses] = await Promise.all([api('/api/skus'), api('/api/warehouses')]);
  const skuFilter = document.getElementById('sold-sku-filter');
  const whFilter = document.getElementById('sold-warehouse-filter');
  const curSku = skuFilter.value;
  const curWh = whFilter.value;
  skuFilter.innerHTML = '<option value="all">Все</option>' + skus.map(s => `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''}</option>`).join('');
  whFilter.innerHTML = '<option value="all">Все</option>' + warehouses.map(w => whOption(w)).join('');
  if (curSku) skuFilter.value = curSku;
  if (curWh) whFilter.value = curWh;

  const params = new URLSearchParams();
  if (skuFilter.value !== 'all') params.set('sku_id', skuFilter.value);
  if (whFilter.value !== 'all') params.set('warehouse_id', whFilter.value);
  const dateFrom = parseRuDate(document.getElementById('sold-date-from').value);
  const dateTo = parseRuDate(document.getElementById('sold-date-to').value);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  params.set('sort', document.getElementById('sold-sort').value);
  const q = document.getElementById('sold-search').value;
  if (q) params.set('q', q);
  params.set('page', soldPage);
  params.set('per_page', PER_PAGE);

  const data = await api('/api/units/sold?' + params.toString());
  document.getElementById('sold-count').textContent = data.count;
  document.getElementById('sold-total-price').textContent = data.total_price ? data.total_price.toFixed(2) + ' ₽' : '0 ₽';
  const totalPages = Math.ceil(data.count / PER_PAGE);

  const tbody = document.querySelector('#sold-table tbody');
  tbody.innerHTML = data.units.map(u => {
    const deadline = getDeadlineInfo(u.sold_date, u.has_marking);
    let deadlineBadge = '';
    if (u.has_marking && isNotReported(u) && u.sold_date) {
      if (deadline.urgent) deadlineBadge = `<span class="badge bg-danger"><i class="bi bi-exclamation-triangle"></i> Просрочено!</span>`;
      else if (deadline.warning) deadlineBadge = `<span class="badge bg-warning text-dark"><i class="bi bi-clock"></i> Сгорает!</span>`;
      else deadlineBadge = `<span class="badge bg-success"><i class="bi bi-clock"></i> ${deadline.daysLeft} дн.</span>`;
    }
    return `
    <tr class="${u.has_marking && isNotReported(u) && deadline.urgent ? 'table-danger' : ''}">
      <td><input type="checkbox" class="form-check-input" data-id="${u.id}" onchange="toggleRow('sold',${u.id},this.checked)" ${selectedUnits.sold.has(u.id) ? 'checked' : ''}></td>
      <td class="font-monospace fw-bold">#${u.id}</td>
      <td>${esc(u.sku_name || '')}</td>
      <td><span class="text-primary font-monospace">${esc(u.sku_article || '—')}</span></td>
      <td>${warehouseBadge(u.warehouse_name)}</td>
      <td>${esc(u.order_number || '—')}</td>
      <td>${fmtDate(u.sold_date)} ${deadlineBadge}</td>
      <td class="text-success fw-semibold">${u.disposal_price ? u.disposal_price.toFixed(2) + ' ₽' : '—'}</td>
      <td>${u.sold_date ? '<i class="bi bi-check-square-fill text-success"></i>' : '<i class="bi bi-square text-muted"></i>'}</td>
      <td>${u.has_marking ? (u.cz_status ? czStatusBadge(u.cz_status) : '<span class="text-muted">—</span>') : '<span class="text-muted">—</span>'}</td>
      <td>${u.has_marking ? disposalBadge(u) : '<span class="text-muted">—</span>'}</td>
      <td>${u.cz_code ? `<div class="code-box" style="font-size:10px;max-width:150px">${esc((normalizeCZ(u.cz_code).replace(/^\xe8/, '')).split('\u001d')[0])}</div>` : '—'}</td>
      <td class="text-nowrap">
        <button class="btn btn-outline-primary btn-sm" onclick="showUnitDetail(${u.id})" title="Подробнее"><i class="bi bi-info-circle"></i></button>
        <button class="btn btn-outline-secondary btn-sm" onclick="openUnitModal(${u.id})" title="Изменить"><i class="bi bi-pencil"></i></button>
        <button class="btn btn-outline-info btn-sm" onclick="openLabelsForUnit(${u.sku_id},${u.id})" title="Этикетка"><i class="bi bi-tag"></i></button>
        ${[4,5].includes(u.status) && u.disposal_status === 1 && ['RETIRED','WITHDRAWN','WRITTEN_OFF'].includes(u.cz_status) ? `<button class="btn btn-outline-warning btn-sm" onclick="openReturnModal(${u.id})" title="Вернуть на склад"><i class="bi bi-arrow-counterclockwise"></i></button>` : ''}
        <button class="btn btn-outline-danger btn-sm" onclick="openDeleteSaleModal(${u.id})" title="Удалить продажу"><i class="bi bi-trash"></i></button>
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="13" class="text-center text-muted">Нет проданных товаров</td></tr>';

  renderPagination('sold', soldPage, totalPages, data.count, 'soldPage');
}

async function openReturnModal(unitId) {
  document.getElementById('return-unit-id').value = unitId;
  const [warehouses, unitResp] = await Promise.all([api('/api/warehouses'), api(`/api/units/${unitId}`)]);
  document.getElementById('return-warehouse').innerHTML = warehouses.map(w => whOption(w)).join('');
  const u = unitResp.unit;
  const full = normalizeCZ(u.cz_code || '');
  const turn = full.split('\u001d')[0].replace(/^\xe8/, '');
  const czBlock = full ? `
    <h6>КМ для вывода из оборота</h6>
    <div class="code-box mb-2">${esc(turn)}</div>
    <button class="btn btn-outline-secondary btn-sm mb-2" onclick="copyText('${turn.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')"><i class="bi bi-clipboard"></i> Копировать</button>
  ` : '<p class="text-warning">Нет кода ЧЗ</p>';
  document.getElementById('return-cz-code').innerHTML = czBlock;
  new bootstrap.Modal(document.getElementById('return-modal')).show();
}

async function processReturn() {
  const unitId = document.getElementById('return-unit-id').value;
  const warehouseId = document.getElementById('return-warehouse').value;
  if (!confirm('Вернуть товар в оборот?')) return;
  try {
    const r = await api(`/api/units/${unitId}/return`, { method: 'POST', body: JSON.stringify({ warehouse_id: parseInt(warehouseId) }) });
    bootstrap.Modal.getInstance(document.getElementById('return-modal')).hide();
    toast(r.message, 'warning');
    renderSold();
    renderDisposal();
    renderStock();
    renderDashboard();
  } catch (e) { toast(e.message, 'error'); }
}

function openDeleteSaleModal(unitId) {
  document.getElementById('delete-sale-unit-id').value = unitId;
  new bootstrap.Modal(document.getElementById('delete-sale-modal')).show();
}

async function processDeleteSale() {
  const unitId = document.getElementById('delete-sale-unit-id').value;
  try {
    const r = await api(`/api/units/${unitId}/delete-sale`, { method: 'POST' });
    bootstrap.Modal.getInstance(document.getElementById('delete-sale-modal')).hide();
    toast(r.message, 'warning');
    renderSold();
    renderDisposal();
    renderStock();
    renderDashboard();
  } catch (e) { toast(e.message, 'error'); }
}

async function renderDisposal() {
  const warehouses = await api('/api/warehouses');
  const whFilter = document.getElementById('disposal-warehouse-filter');
  const curWh = whFilter.value;
  whFilter.innerHTML = '<option value="all">Все</option>' + warehouses.map(w => whOption(w)).join('');
  if (curWh && curWh !== 'all') whFilter.value = curWh;

  const params = new URLSearchParams();
  if (whFilter.value !== 'all') params.set('warehouse_id', whFilter.value);
  const st = document.getElementById('disposal-status-filter').value;
  if (st !== 'all') params.set('disposal_status', st);
  const dateFrom = parseRuDate(document.getElementById('disposal-date-from').value);
  const dateTo = parseRuDate(document.getElementById('disposal-date-to').value);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  params.set('sort', document.getElementById('disposal-sort').value);
  const q = document.getElementById('disposal-search').value;
  if (q) params.set('q', q);
  params.set('page', disposalPage);
  params.set('per_page', PER_PAGE);

  const data = await api('/api/units/disposal?' + params.toString());
  const units = data.units;
  const totalPages = Math.ceil(data.total / PER_PAGE);
  const tbody = document.querySelector('#disposal-table tbody');
  tbody.innerHTML = units.map(u => {
    const deadline = getDeadlineInfo(u.sold_date, u.has_marking);
    let deadlineBadge = '';
    if (isNotReported(u) && u.sold_date) {
      if (deadline.urgent) deadlineBadge = `<span class="badge bg-danger ms-1"><i class="bi bi-exclamation-triangle"></i> Просрочено</span>`;
      else if (deadline.warning) deadlineBadge = `<span class="badge bg-warning text-dark ms-1"><i class="bi bi-clock"></i> Сгорает!</span>`;
    }
    return `<tr class="${isNotReported(u) && deadline.urgent ? 'table-danger' : ''}">
      <td><input type="checkbox" class="form-check-input" data-id="${u.id}" onchange="toggleRow('disposal',${u.id},this.checked)" ${selectedUnits.disposal.has(u.id) ? 'checked' : ''}></td>
      <td class="font-monospace fw-bold">#${u.id}</td>
      <td>${esc(u.sku_name || '')} <span class="text-primary font-monospace">${esc(u.sku_article || '')}</span></td>
      <td>${u.cz_code ? `<div class="code-box" style="font-size:9px;max-width:200px;cursor:pointer" onclick="copyText('${(normalizeCZ(u.cz_code).replace(/^\xe8/, '')).split('\u001d')[0].replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;')}')" title="Нажмите, чтобы скопировать">${esc((normalizeCZ(u.cz_code).replace(/^\xe8/, '')).split('\u001d')[0])}</div>` : '<i class="bi bi-hourglass-split"></i> нет'}</td>
      <td>${warehouseBadge(u.warehouse_name)}</td>
      <td>${DISPOSAL_TYPES[u.disposal_type] || '—'}</td>
      <td>${DISPOSAL_REASONS[u.disposal_reason] || u.disposal_reason || '—'}</td>
      <td>${esc(u.buyer_inn || '')}</td>
      <td>${esc(u.disposal_doc_type || '')} ${u.disposal_doc_number ? '№' + esc(u.disposal_doc_number) : ''}</td>
      <td>${fmtDate(u.disposal_doc_date)}${deadlineBadge}</td>
      <td>${u.disposal_price ? u.disposal_price.toFixed(2) : '—'}</td>
      <td>${disposalBadge(u)}${u.disposal_status === 4 && u.cz_doc_error ? `<div class="small text-danger text-truncate" style="max-width:220px" title="${esc(u.cz_doc_error)}">${esc(u.cz_doc_error)}</div>` : ''}</td>
      <td>${u.cz_status ? czStatusBadge(u.cz_status) : '<span class="text-muted">—</span>'}</td>
      <td class="text-nowrap">
        <button class="btn btn-outline-primary btn-sm" onclick="showUnitDetail(${u.id})" title="Подробнее"><i class="bi bi-info-circle"></i></button>
        <button class="btn btn-outline-secondary btn-sm" onclick="openUnitModal(${u.id})" title="Изменить"><i class="bi bi-pencil"></i></button>
        ${[4,5].includes(u.status) && u.disposal_status === 1 && ['RETIRED','WITHDRAWN','WRITTEN_OFF'].includes(u.cz_status) ? `<button class="btn btn-outline-warning btn-sm" onclick="openReturnModal(${u.id})" title="Вернуть в оборот"><i class="bi bi-arrow-counterclockwise"></i></button>` : ''}
      </td>
    </tr>`;
  }).join('') || '<tr><td colspan="13" class="text-center text-muted">Нет единиц для вывода из оборота</td></tr>';

  renderPagination('disposal', disposalPage, totalPages, data.total, 'disposalPage');
  if (units.some(u => u.disposal_status === DISPOSAL_SENT)) watchReceipts();
}

// Ответ ЧЗ по отправленным документам приходит не сразу: спрашиваем, пока открыта вкладка вывода
const RECEIPT_POLL_LIMIT = 20;
let receiptPollTimer = null;
let receiptPolls = 0;

function watchReceipts() {
  if (receiptPollTimer || receiptPolls >= RECEIPT_POLL_LIMIT) return;
  receiptPollTimer = setTimeout(pollReceipts, receiptPolls ? 15000 : 3000);
}

async function pollReceipts() {
  receiptPollTimer = null;
  if (document.getElementById('tab-disposal').classList.contains('d-none')) return;
  receiptPolls++;
  try {
    const r = await api('/api/cz/receipt/refresh', { method: 'POST', body: '{}' });
    if (r.errors.length) {
      receiptPolls = RECEIPT_POLL_LIMIT;
      toast(`Не удалось узнать ответ ЧЗ: ${r.errors[0]}`, 'warning');
    }
    if (r.rejected) toast(`ЧЗ отклонил отчёт: ${r.rejected} ед. Причина указана в таблице`, 'error');
    else if (r.confirmed) toast(`ЧЗ подтвердил вывод: ${r.confirmed} ед.`, 'success');
    if (r.confirmed || r.rejected) renderDisposal();
    else if (r.pending) watchReceipts();
  } catch (e) {
    receiptPolls = RECEIPT_POLL_LIMIT;
    toast(`Не удалось узнать ответ ЧЗ: ${e.message}`, 'warning');
  }
}

async function renderSelects() {
  const skus = await api('/api/skus');
  const warehouses = await api('/api/warehouses');
  const skuOpts = skus.map(s => `<option value="${s.id}">${esc(s.name)} ${s.article ? '(' + esc(s.article) + ')' : ''}</option>`).join('');
  ['lbl-sku', 'imp-sku'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = skuOpts; });
  if (pendingLabelSkuId != null) {
    document.getElementById('lbl-sku').value = pendingLabelSkuId;
    pendingLabelSkuId = null;
  }
  const impLoc = document.getElementById('imp-loc');
  if (impLoc) impLoc.innerHTML = warehouses.map(w => whOption(w)).join('');
}

async function importCSV() {
  const f = document.getElementById('imp-csv').files[0];
  if (!f) { toast('Выберите файл', 'error'); return; }
  const skuId = parseInt(document.getElementById('imp-sku').value);
  const warehouseId = parseInt(document.getElementById('imp-loc').value);
  const status = parseInt(document.getElementById('imp-status').value);
  const fd = new FormData();
  fd.append('file', f); fd.append('sku_id', skuId); fd.append('warehouse_id', warehouseId); fd.append('status', status);

  // Показываем индикатор загрузки
  const logEl = document.getElementById('import-log');
  logEl.classList.remove('d-none');
  logEl.textContent = 'Импорт и проверка кодов...';

  try {
    const r = await fetch('/api/import/csv', { method: 'POST', body: fd });
    const data = await r.json();
    let logText = `CSV: ${data.added} добавлено | ${data.assigned || 0} привязано | ${data.duplicates} дубликатов | ${data.errors || 0} ошибок`;
    if (data.total_errors > 0) {
      logText += ` | ${data.total_errors} ошибок`;
    }
    showImportLog(logText);

    // Показываем модальное окно с ошибками если они есть
    if (data.import_errors && data.import_errors.length > 0) {
      showImportErrorsModal(data.import_errors);
      toast(`Импорт завершён с ${data.total_errors} ошибками`, 'warning');
    } else {
      render();
      toast(`+${data.added + (data.assigned || 0)}`, 'success');
    }
  } catch (e) {
    logEl.textContent = 'Ошибка импорта';
    toast(e.message, 'error');
  }
}

function showImportErrorsModal(errors) {
  const tbody = document.querySelector('#import-errors-table tbody');
  const summary = document.getElementById('import-errors-summary');

  // Группировка по причинам
  const groups = {};
  errors.forEach(e => {
    const key = e.reason || 'Неизвестно';
    if (!groups[key]) groups[key] = 0;
    groups[key]++;
  });

  let summaryHtml = `<div class="alert alert-warning mb-0"><strong>Найдено ${errors.length} ошибок:</strong> `;
  summaryHtml += Object.entries(groups).map(([k, v]) => `<span class="badge bg-danger me-1">${k}: ${v}</span>`).join(' ');
  summaryHtml += `</div>`;
  summary.innerHTML = summaryHtml;

  tbody.innerHTML = errors.map((e, i) => `
    <tr>
      <td>${i + 1}</td>
      <td><code class="small">${esc(e.code || '—')}</code></td>
      <td><span class="badge bg-danger">${esc(e.reason || '—')}</span></td>
      <td class="small text-muted">${esc(e.reason_detail || '—')}</td>
    </tr>
  `).join('');

  // Сохраняем данные для скачивания CSV
  window._importErrorsData = errors;

  new bootstrap.Modal(document.getElementById('import-errors-modal')).show();
}

function downloadImportErrorsCSV() {
  const errors = window._importErrorsData || [];
  if (!errors.length) return;

  // BOM для корректного открытия в Excel
  let csv = '\ufeff';
  csv += 'Код КМ;Причина;Подробности\n';
  errors.forEach(e => {
    const code = (e.code || '').replace(/"/g, '""');
    const reason = (e.reason || '').replace(/"/g, '""');
    const detail = (e.reason_detail || '').replace(/"/g, '""');
    csv += `"${code}";"${reason}";"${detail}"\n`;
  });

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `import_errors_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast('CSV с ошибками скачан', 'success');
}

function showImportLog(text) {
  const log = document.getElementById('import-log');
  log.classList.remove('d-none');
  log.textContent = text;
}

function stripHash(s) {
  return s.replace(/^#+/g, '').trim();
}

// Единицы, выбранные в «Остатках» для печати; null — печать по SKU и номерам
let labelUnitIds = null;

// [1,2,3,7] -> "1-3,7"
function compressIds(ids) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`);
  }
  return parts.join(',');
}

function labelParams() {
  const params = new URLSearchParams({
    copies: parseInt(document.getElementById('lbl-total').value) || 1,
    size: document.getElementById('lbl-size').value,
    layout: document.getElementById('lbl-layout').value,
  });
  if (labelUnitIds) {
    params.set('ids', compressIds(labelUnitIds));
    return params;
  }
  const skuId = document.getElementById('lbl-sku').value;
  const range = document.getElementById('lbl-range').value.trim();
  if (!skuId) { toast('Выберите SKU', 'error'); return null; }
  if (!/^#*\s*\d+(\s*-\s*#*\s*\d+)?(\s*,\s*#*\s*\d+(\s*-\s*#*\s*\d+)?)*$/.test(range)) {
    toast('Неверный формат номеров. Пример: #1, #3-#7', 'error');
    return null;
  }
  params.set('sku_id', skuId);
  params.set('range', range);
  return params;
}

async function downloadLabels() {
  const params = labelParams();
  if (!params) return;
  const r = await fetch('/api/labels/pdf?' + params);
  if (!r.ok) { toast(await r.text(), 'error'); return; }
  const blob = await r.blob();
  const cd = r.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename\*?=(?:UTF-8''|")?([^";]+)/i);
  const fname = match ? decodeURIComponent(match[1]) : 'labels.pdf';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fname;
  a.click();
  toast('PDF скачан', 'success');
}

// PDF открывается по обычному адресу: Яндекс Браузер блокирует blob-PDF внутри
// about:blank (about:blank#blocked). Диалог печати вызывает сам PDF (print=1).
function printLabels() {
  const params = labelParams();
  if (!params) return;
  params.set('print', '1');
  const win = window.open('/api/labels/pdf?' + params, '_blank');
  if (!win) toast('Браузер заблокировал новую вкладку. Разрешите всплывающие окна для этого сайта', 'error');
}

async function downloadPrintLabels(format) {
  const params = labelParams();
  if (!params) return;
  params.set('format', format);
  const r = await fetch('/api/labels/print?' + params);
  if (!r.ok) { toast(await r.text(), 'error'); return; }
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `labels_${Date.now()}.${format === 'zpl' ? 'zprn' : 'tspl'}`;
  a.click();
  toast(`${format.toUpperCase()} скачан`, 'success');
}

function setLabelSelection(units) {
  labelUnitIds = units ? units.map(u => u.id) : null;
  document.querySelectorAll('.lbl-manual').forEach(el => el.classList.toggle('d-none', !!units));
  document.getElementById('lbl-selection').classList.toggle('d-none', !units);
  if (!units) return;
  const skuCount = new Set(units.map(u => u.sku_id)).size;
  const noCz = units.filter(u => u.has_marking && !u.cz_code).length;
  document.getElementById('lbl-selection-text').innerHTML =
    `Выбрано из остатков: <strong>${units.length}</strong> ед., товаров (SKU): <strong>${skuCount}</strong>` +
    (noCz ? `<br><span class="text-danger"><i class="bi bi-exclamation-triangle"></i> Без кода ЧЗ: ${noCz} ед. На их этикетках будет сгенерированный код, а не настоящий КМ</span>` : '');
}

async function openLabelsForSelected() {
  try {
    const units = await fetchSelectedStockUnits();
    if (!units.length) { toast('Выбранные единицы не найдены на остатках', 'error'); return; }
    setLabelSelection(units);
    document.getElementById('lbl-total').value = '1';
    document.querySelector('#nav .nav-link[data-tab="labels"]').click();
  } catch (e) { toast(e.message, 'error'); }
}

let pendingLabelSkuId = null;

function openLabelsForUnit(skuId, unitId) {
  setLabelSelection(null);
  pendingLabelSkuId = skuId;
  document.querySelector('#nav .nav-link[data-tab="labels"]').click();
  document.getElementById('lbl-range').value = '#' + unitId;
  document.getElementById('lbl-total').value = '1';
}

let lblCzSearchTimer = null;
async function searchSkuByCz() {
  clearTimeout(lblCzSearchTimer);
  const code = document.getElementById('lbl-cz-search').value.trim();
  const statusEl = document.getElementById('lbl-cz-search-status');
  if (!code) { statusEl.textContent = ''; return; }
  statusEl.textContent = 'Поиск...';
  statusEl.className = 'text-muted';
  lblCzSearchTimer = setTimeout(async () => {
    try {
      const r = await api(`/api/units/find-by-code?code=${encodeURIComponent(extractShortCZ(code))}`);
      if (r.found) {
        const u = r.unit;
        setLabelSelection(null);
        document.getElementById('lbl-sku').value = u.sku_id;
        document.getElementById('lbl-range').value = '#' + u.id;
        const short = (normalizeCZ(u.cz_code || '').replace(/^\xe8/, '')).split('\u001d')[0];
        statusEl.innerHTML = `<span class="text-success"><i class="bi bi-check-circle"></i> #${u.id} · ${esc(u.sku_name || '')} · ${esc(short)}</span>`;
      } else {
        statusEl.innerHTML = '<span class="text-danger"><i class="bi bi-x-circle"></i> Не найден</span>';
      }
    } catch (e) {
      statusEl.innerHTML = `<span class="text-danger">${esc(e.message)}</span>`;
    }
  }, 400);
}

async function exportJSON() {
  const r = await fetch('/api/export/json');
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `inventory_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

async function importJSON(ev) {
  const f = ev.target.files[0]; if (!f) return;
  if (!confirm('Заменить текущие данные?')) return;
  const fd = new FormData(); fd.append('file', f);
  await fetch('/api/import/json', { method: 'POST', body: fd });
  location.reload();
}

async function exportCSVUnits() {
  const r = await fetch('/api/export/csv');
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `units_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

async function exportDisposalCSV() {
  const r = await fetch('/api/export/disposal-csv');
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `disposal_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  toast('CSV выбытия скачан', 'success');
}

let pendingDisposalIds = [];
let pendingDisposalData = [];

async function exportDisposalReport() {
  const ids = [...selectedUnits.disposal];
  if (ids.length === 0) {
    toast('Выберите единицы для вывода из оборота', 'warning');
    return;
  }

  let units;
  try {
    units = (await api(`/api/cz/disposal-by-ids?ids=${ids.join(',')}`)).units;
  } catch (e) {
    toast(`Не удалось загрузить данные единиц: ${e.message}`, 'error');
    return;
  }

  const reported = units.filter(u => !isNotReported(u));
  if (reported.length) toast(`Уже отправлены или подтверждены: ${reported.length} ед. Повторно не отправляются`, 'warning');
  units = units.filter(isNotReported);

  const isApi = u => !u.disposal_reason || API_DISPOSAL_REASONS.includes(u.disposal_reason);
  const manual = units.filter(u => !isApi(u));
  if (manual.length > 0) {
    const reasons = [...new Set(manual.map(u => DISPOSAL_REASONS[u.disposal_reason] || u.disposal_reason))].join(', ');
    toast(`Не будут отправлены ${manual.length} ед. (${reasons}): подайте отчёт вручную через ЛК ЧЗ`, 'warning');
  }
  pendingDisposalData = units.filter(isApi);
  pendingDisposalIds = pendingDisposalData.map(u => u.id);
  showDisposalPreview();
}

function showDisposalPreview() {
  if (!pendingDisposalData.length) return;

  document.getElementById('disposal-count').textContent = pendingDisposalData.length;
  document.getElementById('disposal-preview-body').innerHTML = pendingDisposalData.map(u => {
    // Извлекаем КИ из полного кода (до GS)
    const fullCz = u.cz_code || '';
    const ki = (fullCz.split('\u001d')[0] || '').replace(/\xe8/, '');
    const reason = u.disposal_reason || 'remote_sale';
    const doc = [reason === 'remote_sale' ? 'прочее' : u.disposal_doc_type, u.disposal_doc_number].filter(Boolean).join(' № ');
    return `<tr>
      <td class="font-monospace text-break" style="max-width:250px" title="${esc(fullCz)}">${esc(ki)}</td>
      <td>${esc(DISPOSAL_REASONS[reason] || reason)}</td>
      <td>${esc(doc)}${u.disposal_doc_date ? ` от ${fmtDate(u.disposal_doc_date)}` : ''}</td>
      <td>${esc(u.buyer_inn || '—')}</td>
      <td class="text-nowrap">${(u.disposal_price || 0).toFixed(2)} ₽</td>
    </tr>`;
  }).join('');
  const withAddress = pendingDisposalData.find(u => u.disposal_address);
  document.getElementById('disposal-address').textContent = withAddress ? withAddress.disposal_address : '—';
  document.getElementById('disposal-edo-warning').classList.toggle('d-none',
    !pendingDisposalData.some(u => u.disposal_reason && u.disposal_reason !== 'remote_sale'));

  bootstrap.Modal.getOrCreateInstance(document.getElementById('disposal-confirm-modal')).show();
}

async function confirmDisposalSubmit() {
  if (pendingDisposalIds.length === 0) return;

  const ids = pendingDisposalIds;
  pendingDisposalIds = [];
  pendingDisposalData = [];
  bootstrap.Modal.getInstance(document.getElementById('disposal-confirm-modal')).hide();

  toast('Отправка документов...', 'info');
  try {
    const r = await api('/api/cz/receipt/create', { method: 'POST', body: JSON.stringify({ unit_ids: ids }) });
    receiptPolls = 0;  // снова ждём ответа ЧЗ
    const docIds = r.documents.map(d => d.document_id || 'N/A').join(', ');
    if (r.success) {
      toast(`Отправлено: ${r.units_processed} ед., документов: ${r.documents.length}. Ждём ответа ЧЗ`, 'success');
      clearSelection('disposal');
    } else {
      alert(`Отправлено ${r.units_processed} из ${ids.length} ед. (ID: ${docIds}).\n\nНе отправлено:\n${r.errors.join('\n')}`);
    }
  } catch (e) {
    alert(`Вывод из оборота не отправлен.\n\n${e.message}`);
  }
  renderDisposal();
}

function openDatePicker(textId) {
  const picker = document.getElementById(textId + '-pick');
  picker.showPicker();
  picker.onchange = function() {
    if (this.value) {
      const [y, m, d] = this.value.split('-');
      document.getElementById(textId).value = `${d}.${m}.${y}`;
    } else {
      document.getElementById(textId).value = '';
    }
    document.getElementById(textId).dispatchEvent(new Event('change'));
  };
}

// ============ PAGINATION ============
function parseRuDate(v) {
  if (!v) return '';
  const parts = v.split('.');
  if (parts.length !== 3) return v;
  return `${parts[2]}-${parts[1].padStart(2,'0')}-${parts[0].padStart(2,'0')}`;
}

function renderPagination(tab, page, totalPages, total, stateVar) {
  const container = document.getElementById(`${tab}-pagination`);
  if (!container) return;
  if (totalPages <= 1) { container.innerHTML = ''; return; }
  const from = (page - 1) * PER_PAGE + 1;
  const to = Math.min(page * PER_PAGE, total);
  let html = `<div class="d-flex justify-content-between align-items-center mt-2 flex-wrap gap-2">`;
  html += `<small class="text-muted">Показано ${from}–${to} из ${total}</small>`;
  html += `<nav><ul class="pagination pagination-sm mb-0">`;
  html += `<li class="page-item${page <= 1 ? ' disabled' : ''}"><a class="page-link" href="#" onclick="event.preventDefault();${stateVar}=${page-1};render${tab.charAt(0).toUpperCase()+tab.slice(1)}();">&laquo;</a></li>`;
  const start = Math.max(1, page - 3);
  const end = Math.min(totalPages, page + 3);
  if (start > 1) html += `<li class="page-item"><a class="page-link" href="#" onclick="event.preventDefault();${stateVar}=1;render${tab.charAt(0).toUpperCase()+tab.slice(1)}();">1</a></li>`;
  if (start > 2) html += `<li class="page-item disabled"><span class="page-link">…</span></li>`;
  for (let i = start; i <= end; i++) {
    html += `<li class="page-item${i === page ? ' active' : ''}"><a class="page-link" href="#" onclick="event.preventDefault();${stateVar}=${i};render${tab.charAt(0).toUpperCase()+tab.slice(1)}();">${i}</a></li>`;
  }
  if (end < totalPages - 1) html += `<li class="page-item disabled"><span class="page-link">…</span></li>`;
  if (end < totalPages) html += `<li class="page-item"><a class="page-link" href="#" onclick="event.preventDefault();${stateVar}=${totalPages};render${tab.charAt(0).toUpperCase()+tab.slice(1)}();">${totalPages}</a></li>`;
  html += `<li class="page-item${page >= totalPages ? ' disabled' : ''}"><a class="page-link" href="#" onclick="event.preventDefault();${stateVar}=${page+1};render${tab.charAt(0).toUpperCase()+tab.slice(1)}();">&raquo;</a></li>`;
  html += `</ul></nav></div>`;
  container.innerHTML = html;
}

// ============ CZ SETTINGS ============
async function loadCZSettings() {
  try {
    const s = await api('/api/settings/cz');
    document.getElementById('cz-default-address').value = s.default_disposal_address || '';
    document.getElementById('cz-default-fias').value = s.default_disposal_fias_id || '';
    cachedDefaultAddress = s.default_disposal_address || '';
    cachedDefaultFias = s.default_disposal_fias_id || '';
    document.getElementById('cz-cert-thumbprint').value = s.cz_cert_thumbprint || '';
    document.getElementById('cz-api-url').value = s.cz_api_url || '';
    document.getElementById('cz-inn').value = s.cz_inn || '';
    document.getElementById('cz-key-pin').value = s.cz_key_pin || '';
    document.getElementById('product-group').value = s.product_group || '27';
    document.getElementById('ozon-blacklist').value = (s.ozon_buyer_blacklist || []).join('\n');
    ozonBlacklist = s.ozon_buyer_blacklist || [];
    const url = s.cz_api_url || '';
    const sel = document.getElementById('cz-api-url-select');
    if (sel) {
      for (const opt of sel.options) {
        if (opt.value === url) { sel.value = url; break; }
      }
    }
  } catch (e) {}
}

async function fetchMOD() {
  const btn = document.getElementById('mod-fetch-btn');
  const warning = document.getElementById('mod-warning');
  const addrEl = document.getElementById('cz-default-address');
  const fiasEl = document.getElementById('cz-default-fias');
  btn.disabled = true;
  btn.innerHTML = '<i class="bi bi-hourglass-split"></i> Загрузка...';
  warning.classList.add('d-none');
  try {
    const r = await api('/api/mod');
    if (r.ok) {
      addrEl.value = r.address || '';
      fiasEl.value = r.fias_id || '';
      toast('МОД загружена: ' + r.address, 'success');
    } else if (r.error === 'not_found') {
      addrEl.value = '';
      fiasEl.value = '';
      warning.innerHTML = '<i class="bi bi-exclamation-triangle"></i> ' + esc(r.message);
      warning.classList.remove('d-none');
    } else {
      toast(r.error || 'Ошибка загрузки МОД', 'error');
    }
  } catch (e) {
    toast(e.message, 'error');
  }
  btn.disabled = false;
  btn.innerHTML = '<i class="bi bi-cloud-download"></i> Получить данные МОД из ЧЗ';
}

async function saveOzonBlacklist() {
  const data = { ozon_buyer_blacklist: document.getElementById('ozon-blacklist').value.split('\n').map(s => s.trim()).filter(Boolean) };
  try {
    await api('/api/settings/cz', { method: 'POST', body: JSON.stringify(data) });
    ozonBlacklist = data.ozon_buyer_blacklist;
    document.getElementById('ozon-blacklist-status').innerHTML = '<span class="text-success"><i class="bi bi-check-circle"></i> Сохранено</span>';
    toast('Чёрный список сохранён', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function saveCZSettings() {
  const data = {
    default_disposal_address: document.getElementById('cz-default-address').value.trim(),
    default_disposal_fias_id: document.getElementById('cz-default-fias').value.trim(),
    product_group: document.getElementById('product-group').value,
    ozon_buyer_blacklist: document.getElementById('ozon-blacklist').value.split('\n').map(s => s.trim()).filter(Boolean),
  };
  try {
    await api('/api/settings/cz', { method: 'POST', body: JSON.stringify(data) });
    document.getElementById('cz-settings-status').innerHTML = '<span class="text-success"><i class="bi bi-check-circle"></i> Saved</span>';
    toast('Settings saved', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function saveCZAllSettings() {
  const data = {
    cz_api_url: document.getElementById('cz-api-url').value.trim(),
    cz_inn: document.getElementById('cz-inn').value.trim(),
    cz_cert_thumbprint: document.getElementById('cz-cert-thumbprint').value.trim(),
    cz_key_pin: document.getElementById('cz-key-pin').value,
  };
  try {
    await api('/api/settings/cz', { method: 'POST', body: JSON.stringify(data) });
    toast('All CZ settings saved', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function czFindCerts() {
  const listEl = document.getElementById('cz-certs-list');
  const container = document.getElementById('cz-certs-container');
  listEl.classList.add('d-none');
  container.innerHTML = '<div class="text-muted small"><i class="bi bi-hourglass-split"></i> Сканирование хранилищ сертификатов...</div>';
  listEl.classList.remove('d-none');
  try {
    const r = await api('/api/cz/list-certs');
    if (!r.ok) {
      container.innerHTML = `<div class="alert alert-danger py-2 mb-0 small">${esc(r.error)}</div>`;
      return;
    }
    if (!r.certs.length) {
      container.innerHTML = '<div class="alert alert-warning py-2 mb-0 small"><i class="bi bi-exclamation-triangle"></i> Сертификаты не найдены. Убедитесь, что токен подключён и КриптоПро установлен.</div>';
      return;
    }
    container.innerHTML = r.certs.map(c => {
      const selected = document.getElementById('cz-cert-thumbprint').value.trim() === c.thumbprint;
      const expired = c.valid_to && new Date(c.valid_to) < new Date();
      return `<div class="card card-body py-2 px-3 mb-1 ${selected ? 'border-success bg-success bg-opacity-10' : (expired ? 'border-warning' : '')}" style="cursor:pointer" onclick="selectCZCert('${esc(c.thumbprint)}')">
        <div class="d-flex justify-content-between align-items-start">
          <div>
            <div class="fw-semibold small">${esc(c.subject)}</div>
            <div class="text-muted" style="font-size:11px">Издатель: ${esc(c.issuer)} &middot; Хранилище: ${esc(c.store)}</div>
            <div style="font-size:11px">Отпечаток: <code>${esc(c.thumbprint)}</code></div>
          </div>
          <div class="text-end">
            ${c.has_private_key ? '<span class="badge bg-success">Есть ключ</span>' : '<span class="badge bg-danger">Нет ключа</span>'}
            ${expired ? '<span class="badge bg-warning text-dark">Истёк</span>' : ''}
            ${selected ? '<span class="badge bg-primary">Выбран</span>' : ''}
          </div>
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    container.innerHTML = `<div class="alert alert-danger py-2 mb-0 small">${esc(e.message)}</div>`;
  }
}

function selectCZCert(thumbprint) {
  document.getElementById('cz-cert-thumbprint').value = thumbprint;
  toast('Отпечаток выбран. Нажмите «Сохранить».', 'info');
}

async function czTestAuth() {
  const thumbprint = document.getElementById('cz-cert-thumbprint').value.trim();
  const statusEl = document.getElementById('cz-auth-status');
  if (!thumbprint) { toast('Сначала введите или выберите отпечаток', 'error'); return; }
  statusEl.innerHTML = '<span class="text-warning"><i class="bi bi-hourglass-split"></i> Подключение к ЧЗ...</span>';
  statusEl.className = 'small mb-2';
  try {
    const r = await api('/api/cz/test-auth', { method: 'POST', body: JSON.stringify({ thumbprint }) });
    if (r.ok) {
      statusEl.innerHTML = '<span class="text-success"><i class="bi bi-check-circle"></i> ' + esc(r.message) + '</span>';
      toast('Авторизация успешна', 'success');
    } else {
      statusEl.innerHTML = `<span class="text-danger"><i class="bi bi-x-circle"></i> ${esc(r.error)}</span>`;
      toast(r.error, 'error');
    }
  } catch (e) {
    statusEl.innerHTML = `<span class="text-danger"><i class="bi bi-x-circle"></i> ${esc(e.message)}</span>`;
    toast(e.message, 'error');
  }
}

let czCheckPollTimer = null;

async function offlineValidateAll() {
  if (!confirm('Запустить оффлайн-валидацию всех кодов ЧЗ на остатках?\n\nПроверит структуру кодов (GTIN, серийный номер, ключ, криптохвост) без обращения к API Честного Знака.')) return;
  toast('Запуск оффлайн-валидации...', 'info');
  try {
    const r = await api('/api/units/validate-all');
    if (r.invalid_count === 0) {
      toast(`Все ${r.total} кодов прошли оффлайн-валидацию`, 'success');
    } else {
      let msg = `Проверено: ${r.total} кодов. Найдено ${r.invalid_count} с предупреждениями.`;
      toast(msg, 'warning');
      let html = `<div class="modal fade" id="offline-validation-modal" tabindex="-1"><div class="modal-dialog modal-lg"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title"><i class="bi bi-shield-check"></i> Оффлайн-валидация кодов ЧЗ</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div>
        <div class="modal-body">
          <p>Проверено: <strong>${r.total}</strong> кодов. С предупреждениями: <strong class="text-warning">${r.invalid_count}</strong></p>
          <div style="max-height:400px;overflow-y:auto">
            <table class="table table-sm table-striped">
              <thead><tr><th>ID</th><th>SKU</th><th>Код ЧЗ</th><th>Предупреждения</th></tr></thead>
              <tbody>`;
      r.invalid.forEach(item => {
        html += `<tr><td>#${item.unit_id}</td><td>${esc(item.sku_name || '')}</td><td><code class="small">${esc(item.cz_code)}</code></td><td class="text-warning small">${item.warnings.map(w => esc(w)).join('<br>')}</td></tr>`;
      });
      html += `</tbody></table></div></div></div></div></div>`;
      document.body.insertAdjacentHTML('beforeend', html);
      new bootstrap.Modal(document.getElementById('offline-validation-modal')).show();
      document.getElementById('offline-validation-modal').addEventListener('hidden.bs.modal', function() { this.remove(); });
    }
  } catch (e) { toast('Ошибка: ' + e.message, 'error'); }
}

async function czCheckAll() {
  if (!confirm('Обновить статусы всех товаров из Честного Знака?\n\nЭто может занять время при большом количестве кодов.\nДля работы требуется установленный КриптоПро и настроенный отпечаток сертификата.')) return;
  const btn = document.getElementById('cz-check-all-btn');
  const badge = document.getElementById('cz-check-status-badge');
  const log = document.getElementById('cz-check-log');
  btn.disabled = true;
  badge.textContent = 'Запуск проверки...';
  badge.className = 'text-warning small';
  log.classList.remove('d-none');
  log.textContent = '► Запрос токена авторизации...\n';

  try {
    await api('/api/cz/check-all', { method: 'POST', body: JSON.stringify({}) });
    startCzCheckPoll();
  } catch (e) {
    btn.disabled = false;
    badge.textContent = 'Ошибка';
    badge.className = 'text-danger small';
    log.textContent += '✗ ' + e.message + '\n';
    toast('Ошибка: ' + e.message, 'error');
  }
}

function startCzCheckPoll() {
  const btn = document.getElementById('cz-check-all-btn');
  const badge = document.getElementById('cz-check-status-badge');
  const log = document.getElementById('cz-check-log');
  if (czCheckPollTimer) clearInterval(czCheckPollTimer);
  czCheckPollTimer = setInterval(async () => {
    try {
      const s = await api('/api/cz/check-status');
      if (s.running) {
        badge.textContent = `Проверено ${s.checked} из ${s.total}...`;
        badge.className = 'text-warning small';
        return;
      }
      clearInterval(czCheckPollTimer);
      czCheckPollTimer = null;
      btn.disabled = false;
      if (s.last_error) {
        badge.textContent = 'Ошибка';
        badge.className = 'text-danger small';
        log.textContent += '✗ Ошибка: ' + s.last_error + '\n';
        toast('Ошибка проверки: ' + s.last_error, 'error');
      } else {
        badge.textContent = s.last_result || 'Готово';
        badge.className = 'text-success small';
        log.textContent += '✓ ' + (s.last_result || 'Готово') + '\n';
        toast(s.last_result || 'Проверка завершена', 'success');
        renderStock();
        renderSold();
        renderDisposal();
      }
    } catch (e) {
      clearInterval(czCheckPollTimer);
      czCheckPollTimer = null;
      btn.disabled = false;
    }
  }, 1500);
}

async function czCheckSingle(unitId) {
  toast('Проверка статуса...', 'info');
  try {
    const r = await api('/api/cz/check-single', { method: 'POST', body: JSON.stringify({ unit_id: unitId }) });
    if (r.ok) {
      toast(`Статус ЧЗ: ${r.cz_status}`, 'success');
    } else {
      toast(r.error || 'Не удалось получить статус', 'error');
    }
    return r;
  } catch (e) { toast(e.message, 'error'); return null; }
}

async function czDebugUnit() {
  const unitId = parseInt(document.getElementById('cz-debug-unit-id').value);
  if (!unitId) { toast('Укажите ID единицы', 'error'); return; }
  const log = document.getElementById('cz-check-log');
  const badge = document.getElementById('cz-check-status-badge');
  log.classList.remove('d-none');
  log.textContent = 'Отладка запроса к API...\n';
  badge.textContent = 'Проверка...';
  badge.className = 'text-warning small';
  try {
    const r = await api('/api/cz/debug', { method: 'POST', body: JSON.stringify({ unit_id: unitId }) });
    log.textContent = '';
    const lines = [
      `unit_id: ${r.unit_id}`,
      `cz_code_raw: ${r.cz_code_raw}`,
      `cz_code_len: ${r.cz_code_len}`,
      `cz_code_hex: ${r.cz_code_hex}`,
      `thumbprint: ${r.thumbprint}`,
      `api_url: ${r.api_url}`,
      `token_prefix: ${r.token_prefix}`,
      `clean_code: ${r.clean_code}`,
      `clean_len: ${r.clean_len}`,
      ``,
      `raw_results: ${JSON.stringify(r.raw_results, null, 2)}`,
      ``,
      `cisStatus: ${r.cisStatus || '(пусто)'}`,
      `status: ${r.status || '(пусто)'}`,
      `all_keys: ${JSON.stringify(r.all_keys)}`,
    ];
    if (r.error) lines.push(`\nОШИБКА: ${r.error}`);
    log.textContent = lines.join('\n');
    badge.textContent = r.error ? 'Ошибка' : 'Готово';
    badge.className = r.error ? 'text-danger small' : 'text-success small';
  } catch (e) {
    log.textContent = `Ошибка: ${e.message}`;
    badge.textContent = 'Ошибка';
    badge.className = 'text-danger small';
  }
}

async function czDiagnose() {
  const log = document.getElementById('cz-check-log');
  const badge = document.getElementById('cz-check-status-badge');
  log.classList.remove('d-none');
  log.textContent = 'Диагностика...\n';
  badge.textContent = 'Проверка...';
  badge.className = 'text-warning small';

  try {
    saveCZAllSettings();
    const r = await api('/api/cz/diagnose', { method: 'POST', body: JSON.stringify({}) });
    log.textContent = '';
    for (const step of r.steps) {
      const icon = step.ok ? '✓' : '✗';
      const cls = step.ok ? 'text-success' : 'text-danger';
      log.innerHTML += `<span class="${cls}">${icon}</span> ${esc(step.step)}: ${esc(step.detail)}\n`;
    }
    if (r.ok) {
      badge.textContent = 'Все проверки пройдены';
      badge.className = 'text-success small';
      toast('Диагностика: всё OK', 'success');
    } else {
      const failed = r.steps.find(s => !s.ok);
      badge.textContent = `Ошибка: ${failed ? failed.step : '?'}`;
      badge.className = 'text-danger small';
      toast(`Диагностика: ошибка на шаге ${failed ? failed.step : '?'}`, 'error');
    }
  } catch (e) {
    badge.textContent = 'Ошибка';
    badge.className = 'text-danger small';
    log.textContent = 'Ошибка: ' + e.message;
    toast(e.message, 'error');
  }
}

// ============ BACKUPS ============
async function renderBackups() {
  try {
    const data = await api('/api/backups');
    document.getElementById('backup-remaining').textContent = `Осталось мест: ${data.remaining} из ${data.max}`;
    document.getElementById('backup-rotation').checked = data.rotation;
    const list = document.getElementById('backup-list');
    if (data.backups.length === 0) {
      list.innerHTML = '<p class="text-muted small mb-0">Бэкапов пока нет</p>';
      return;
    }
    list.innerHTML = `<div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0">
      <thead class="table-light"><tr><th>Файл</th><th>Дата</th><th>Размер</th><th></th></tr></thead>
      <tbody>${data.backups.map(b => `
        <tr>
          <td class="font-monospace small">${esc(b.filename)}</td>
          <td>${esc(b.created)}</td>
          <td>${(b.size / 1024).toFixed(1)} КБ</td>
          <td class="text-nowrap">
            <button class="btn btn-outline-warning btn-sm" onclick="restoreBackup('${esc(b.filename)}')"><i class="bi bi-arrow-counterclockwise"></i> Восстановить</button>
            <button class="btn btn-outline-danger btn-sm" onclick="deleteBackup('${esc(b.filename)}')"><i class="bi bi-trash"></i></button>
          </td>
        </tr>
      `).join('')}</tbody>
    </table></div>`;
  } catch (e) { toast(e.message, 'error'); }
}

async function createBackup() {
  try {
    const r = await api('/api/backups/create', { method: 'POST' });
    toast(`Бэкап создан: ${r.filename}`, 'success');
    renderBackups();
  } catch (e) { toast(e.message, 'error'); }
}

async function restoreBackup(filename) {
  if (!confirm(`Восстановить базу из бэкапа ${filename}?\nТекущая база будет заменена. Приложение потребуется перезапустить.`)) return;
  try {
    const r = await api('/api/backups/restore', { method: 'POST', body: JSON.stringify({ filename }) });
    toast(r.message, 'warning');
    renderBackups();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteBackup(filename) {
  if (!confirm(`Удалить бэкап ${filename}?`)) return;
  try {
    await api('/api/backups/delete', { method: 'POST', body: JSON.stringify({ filename }) });
    toast('Бэкап удалён', 'success');
    renderBackups();
  } catch (e) { toast(e.message, 'error'); }
}

async function toggleRotation() {
  const enabled = document.getElementById('backup-rotation').checked;
  try {
    await api('/api/backups/rotation', { method: 'POST', body: JSON.stringify({ enabled }) });
    toast(enabled ? 'Ротация включена. Создан автобэкап.' : 'Ротация выключена', 'success');
    renderBackups();
  } catch (e) { toast(e.message, 'error'); }
}

// ===== SYNC =====

function togglePasswordVisibility(inputId, btn) {
  const inp = document.getElementById(inputId);
  const icon = btn.querySelector('i');
  if (inp.type === 'password') {
    inp.type = 'text';
    icon.className = 'bi bi-eye-slash';
  } else {
    inp.type = 'password';
    icon.className = 'bi bi-eye';
  }
}

let syncPollTimer = null;

async function loadSyncSettings() {
  try {
    const r = await api('/api/sync/settings');
    document.getElementById('sync-host').value = r.host || '';
    document.getElementById('sync-user').value = r.user || '';
    document.getElementById('sync-remote-dir').value = r.remote_dir || '';
    if (r.password) {
      document.getElementById('sync-password').value = r.password;
      document.getElementById('sync-status-badge').textContent = 'Пароль сохранён';
      document.getElementById('sync-status-badge').className = 'text-success small';
    } else {
      document.getElementById('sync-status-badge').textContent = 'Пароль не задан';
      document.getElementById('sync-status-badge').className = 'text-danger small';
    }
  } catch (e) { console.error(e); }
}

async function saveSyncSettings() {
  const data = {
    host: document.getElementById('sync-host').value.trim(),
    user: document.getElementById('sync-user').value.trim(),
    remote_dir: document.getElementById('sync-remote-dir').value.trim(),
  };
  const pw = document.getElementById('sync-password').value;
  if (pw) data.password = pw;
  try {
    await api('/api/sync/settings', { method: 'POST', body: JSON.stringify(data) });
    document.getElementById('sync-password').value = '';
    document.getElementById('sync-status-badge').textContent = 'Настройки сохранены';
    document.getElementById('sync-status-badge').className = 'text-success small';
    toast('Настройки синхронизации сохранены', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

let _syncConfirmAction = null;

function showSyncConfirm({title, icon, iconClass, message, btnText, btnClass, action}) {
  document.getElementById('sync-confirm-title').textContent = title;
  document.getElementById('sync-confirm-icon').innerHTML = `<i class="bi ${icon}" style="color:${iconClass}"></i>`;
  document.getElementById('sync-confirm-message').innerHTML = message;
  const btn = document.getElementById('sync-confirm-btn');
  btn.textContent = btnText;
  btn.className = `btn ${btnClass}`;
  _syncConfirmAction = action;
  new bootstrap.Modal(document.getElementById('sync-confirm-modal')).show();
}

function closeSyncConfirm() {
  bootstrap.Modal.getInstance(document.getElementById('sync-confirm-modal'))?.hide();
  _syncConfirmAction = null;
}

function confirmSyncAction() {
  const action = _syncConfirmAction;
  closeSyncConfirm();
  if (action) action();
}

async function syncPush() {
  showSyncConfirm({
    title: 'Загрузка на сервер',
    icon: 'bi-cloud-upload',
    iconClass: '#198754',
    message: 'Это <strong>перезапишет все данные</strong> на сервере текущей базой.<br>На сервере будет создан бэкап перед заменой.',
    btnText: 'Загрузить',
    btnClass: 'btn-success',
    action: async () => {
      try {
        await api('/api/sync/push', { method: 'POST', body: JSON.stringify({}) });
        startSyncPoll('push');
      } catch (e) { toast(e.message, 'error'); }
    }
  });
}

async function syncPull() {
  showSyncConfirm({
    title: 'Скачивание с сервера',
    icon: 'bi-cloud-download',
    iconClass: '#0d6efd',
    message: 'Это действие <strong>уничтожит все текущие изменения</strong> на компьютере.<br>Локальная база будет заменена серверной.<br><small class="text-muted">После скачивания потребуется перезапуск приложения.</small>',
    btnText: 'Скачать',
    btnClass: 'btn-primary',
    action: async () => {
      try {
        await api('/api/sync/pull', { method: 'POST', body: JSON.stringify({}) });
        startSyncPoll('pull');
      } catch (e) { toast(e.message, 'error'); }
    }
  });
}

function startSyncPoll(direction) {
  const btnPush = document.getElementById('sync-push-btn');
  const btnPull = document.getElementById('sync-pull-btn');
  const log = document.getElementById('sync-log');
  const badge = document.getElementById('sync-status-badge');

  btnPush.disabled = true;
  btnPull.disabled = true;
  badge.textContent = direction === 'push' ? 'Загрузка на сервер...' : 'Скачивание с сервера...';
  badge.className = 'text-warning small';
  log.classList.remove('d-none');
  log.textContent = (direction === 'push' ? '► Загрузка на сервер...\n' : '► Скачивание с сервера...\n');

  if (syncPollTimer) clearInterval(syncPollTimer);
  syncPollTimer = setInterval(async () => {
    try {
      const s = await api('/api/sync/status');
      if (s.running) return;
      clearInterval(syncPollTimer);
      syncPollTimer = null;
      btnPush.disabled = false;
      btnPull.disabled = false;
      if (s.last_error) {
        badge.textContent = 'Ошибка';
        badge.className = 'text-danger small';
        log.textContent += '✗ Ошибка: ' + s.last_error + '\n';
        toast('Ошибка синхронизации: ' + s.last_error, 'error');
      } else {
        badge.textContent = s.last_result || 'Готово';
        badge.className = 'text-success small';
        log.textContent += '✓ ' + (s.last_result || 'Готово') + '\n';
        if (s.direction === 'pull') {
          log.textContent += '\n⚠ Локальная база обновлена. Перезапустите приложение для применения изменений.\n';
          toast((s.last_result || 'Синхронизация завершена') + ' — перезапустите приложение!', 'warning');
        } else {
          log.textContent += '\n✓ Загрузка на сервер завершена успешно.\n';
          toast(s.last_result || 'Загрузка на сервер завершена', 'success');
        }
      }
    } catch (e) {
      clearInterval(syncPollTimer);
      syncPollTimer = null;
      btnPush.disabled = false;
      btnPull.disabled = false;
    }
  }, 1000);
}

// ===== Keyboard Shortcuts =====
const TAB_SHORTCUTS = {
  '1': 'dashboard', '2': 'quicksell', '3': 'warehouses',
  '4': 'skus', '5': 'stock', '6': 'sold',
  '7': 'disposal', '8': 'scan', '9': 'import',
  '0': 'labels',
};
const TAB_SHORTCUT_NAMES = {
  '1': 'Сводка', '2': 'Продажа', '3': 'Склады',
  '4': 'Товары', '5': 'Остатки', '6': 'Продано',
  '7': 'Вывод из оборота', '8': 'Сканирование', '9': 'Импорт',
  '0': 'Этикетки',
};

function isInputFocused() {
  const el = document.activeElement;
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

function isModalOpen() {
  return document.querySelector('.modal.show') !== null;
}

document.addEventListener('keydown', function(e) {
  if (isModalOpen()) return;

  // Escape — clear global search
  if (e.key === 'Escape' && !isInputFocused()) {
    const gs = document.getElementById('global-search');
    if (gs) { gs.value = ''; gs.blur(); }
    return;
  }

  // Don't intercept when typing in inputs (except Escape)
  if (isInputFocused()) return;

  // Number keys 1-9, 0 — switch tabs
  if (TAB_SHORTCUTS[e.key] && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    const tabId = TAB_SHORTCUTS[e.key];
    const link = document.querySelector(`#nav .nav-link[data-tab="${tabId}"]`);
    if (link) link.click();
    return;
  }

  // / or Ctrl+F — focus global search
  if (e.key === '/' || (e.ctrlKey && e.key === 'f')) {
    e.preventDefault();
    const gs = document.getElementById('global-search');
    if (gs) gs.focus();
    return;
  }

  // S — quick sell tab (if not on it already, focus CZ input)
  if (e.key === 's' && !e.ctrlKey) {
    const activeTab = document.querySelector('.tab:not(.d-none)');
    if (activeTab && activeTab.id === 'tab-quicksell') {
      const cz = document.getElementById('qs-cz');
      if (cz) { cz.focus(); cz.select(); }
    }
    return;
  }

  // N — open new unit modal (from stock tab)
  if (e.key === 'n' && !e.ctrlKey) {
    const activeTab = document.querySelector('.tab:not(.d-none)');
    if (activeTab && activeTab.id === 'tab-stock') {
      e.preventDefault();
      openUnitModal();
    }
    return;
  }
});


// ===== CSV ВЫГРУЗКА ВЫДЕЛЕННЫХ =====

function exportSelectedCSV(format) {
  const ids = [...selectedUnits.stock];
  if (!ids.length) { toast('Выберите единицы для выгрузки', 'error'); return; }
  api('/api/units?ids=' + ids.join(',')).then(data => {
    const units = data.units || [];
    if (!units.length) { toast('Нет данных', 'error'); return; }

    const reportCode = (cz) => {
      if (!cz) return '';
      return normalizeCZ(cz).replace(/^\xe8/, '');
    };
    const ozonCode = (cz) => {
      if (!cz) return '';
      return normalizeCZ(cz).replace(/\xe8/g, '').replace(/\u001d/g, '\\u001d');
    };
    const shortCode = (cz) => {
      if (!cz) return '';
      return normalizeCZ(cz).replace(/^\xe8/, '').split('\u001d')[0];
    };

    let rows, filename;
    if (format === 'report') {
      rows = units.map(u => [reportCode(u.cz_code)]);
      filename = `report_codes_${new Date().toISOString().slice(0,10)}.csv`;
    } else if (format === 'marketplace') {
      rows = units.map(u => [ozonCode(u.cz_code)]);
      filename = `marketplace_codes_${new Date().toISOString().slice(0,10)}.csv`;
    } else if (format === 'short') {
      rows = units.map(u => [shortCode(u.cz_code)]);
      filename = `short_codes_${new Date().toISOString().slice(0,10)}.csv`;
    } else {
      rows = [['ID', 'SKU', 'Артикул', 'GTIN-14', 'Код для отчёта', 'Код для маркетплейсов', 'Статус', 'Склад']];
      for (const u of units) {
        rows.push([u.id, u.sku_name || '', u.sku_article || '', u.gtin14 || '', reportCode(u.cz_code), ozonCode(u.cz_code), STATUSES[u.status] || u.status, u.warehouse_name || '']);
      }
      filename = `units_selected_${new Date().toISOString().slice(0,10)}.csv`;
    }

    const csv = rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(';')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Скачано ${units.length} ед.`, 'success');
  }).catch(e => toast(e.message, 'error'));
}


// ===== ВВОД В ОБОРОТ =====

async function openIntroduceModal() {
  const ids = [...selectedUnits.stock];
  if (!ids.length) { toast('Выберите единицы для ввода в оборот', 'error'); return; }

  // Проверяем что все единицы одного SKU и статуса "Нанесён" (2)
  try {
    const data = await api('/api/units?ids=' + ids.join(','));
    const units = data.units || [];
    const skuIds = [...new Set(units.map(u => u.sku_id))];
    if (skuIds.length > 1) {
      toast('Ввод в оборот доступен только для единиц одного SKU. Выберите единицы одного товара.', 'error');
      return;
    }
    const badStatus = units.filter(u => u.status !== 2);
    if (badStatus.length > 0) {
      toast(`Ввод в оборот доступен только для статуса «Нанесён». ${badStatus.length} ед. имеют другой статус.`, 'error');
      return;
    }
  } catch (e) {
    toast('Ошибка проверки: ' + e.message, 'error');
    return;
  }

  const preview = document.getElementById('introduce-units-preview');
  const countEl = document.getElementById('introduce-count');
  countEl.textContent = ids.length;
  preview.textContent = `ID: ${ids.slice(0, 10).join(', ')}${ids.length > 10 ? '...' : ''}`;

  // Сбрасываем форму
  document.getElementById('introduce-type').value = 'production';
  onIntroduceTypeChange();
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('introduce-production-date').value = today;
  document.getElementById('introduce-contract-date').value = today;
  document.getElementById('introduce-remains-inn').value = '';
  document.getElementById('introduce-country').value = '643';
  document.getElementById('introduce-declaration-number').value = '';
  document.getElementById('introduce-declaration-date').value = '';
  document.getElementById('introduce-fts-declaration-number').value = '';
  document.getElementById('introduce-fts-declaration-date').value = '';
  document.getElementById('introduce-fts-production-date').value = '';
  document.getElementById('introduce-cert-type').value = '';
  document.getElementById('introduce-cert-number').value = '';
  document.getElementById('introduce-cert-date').value = '';
  document.getElementById('introduce-error').classList.add('d-none');
  document.getElementById('introduce-success').classList.add('d-none');
  document.getElementById('introduce-submit-btn').disabled = false;

  // Подтягиваем данные SKU и настройки
  loadIntroducePermitDocs(ids);

  new bootstrap.Modal(document.getElementById('introduce-modal')).show();
}

async function loadIntroducePermitDocs(ids) {
  const section = document.getElementById('introduce-permit-doc-section');
  const info = document.getElementById('introduce-permit-doc-info');
  try {
    const [unitsData, settings] = await Promise.all([
      api('/api/units?ids=' + ids.join(',')),
      api('/api/settings/cz'),
    ]);
    const units = unitsData.units || [];

    // ИНН из настроек — в readonly-поля
    const inn = settings.cz_inn || '';
    const innDisplay = document.getElementById('introduce-inn-display');
    if (innDisplay) innDisplay.value = inn;
    const innContractOwner = document.getElementById('introduce-contract-owner-inn');
    if (innContractOwner) innContractOwner.value = inn;

    // Собираем уникальные SKU
    const skuMap = {};
    for (const u of units) {
      const skuName = u.sku_name || `SKU #${u.sku_id}`;
      const certType = u.sku_cert_type || '';
      const certNumber = u.sku_cert_number || '';
      const certDate = u.sku_cert_date || '';
      const tnved = u.sku_article || '';
      const contractorInn = u.sku_contractor_inn || '';
      if (!skuMap[u.sku_id]) skuMap[u.sku_id] = { name: skuName, article: tnved, cert_type: certType, cert_number: certNumber, cert_date: certDate, contractor_inn: contractorInn, count: 0 };
      skuMap[u.sku_id].count++;
    }
    const entries = Object.values(skuMap);
    if (!entries.length) { section.classList.add('d-none'); return; }

    // Подтягиваем ИНН фактического производителя из первого SKU
    const firstContractorInn = entries.find(e => e.contractor_inn)?.contractor_inn || '';
    const contractProducerInn = document.getElementById('introduce-contract-producer-inn');
    if (contractProducerInn) contractProducerInn.value = firstContractorInn;
    const remainsInn = document.getElementById('introduce-remains-inn');
    if (remainsInn) remainsInn.value = inn; // ИНН собственника из настроек

    // Подтягиваем разрешительную документацию из первого SKU
    const firstSku = entries.find(e => e.cert_number) || entries[0];
    if (firstSku) {
      const certTypeEl = document.getElementById('introduce-cert-type');
      const certNumberEl = document.getElementById('introduce-cert-number');
      const certDateEl = document.getElementById('introduce-cert-date');
      if (certTypeEl) certTypeEl.value = firstSku.cert_type || '';
      if (certNumberEl) certNumberEl.value = firstSku.cert_number || '';
      if (certDateEl) certDateEl.value = firstSku.cert_date || '';
    }

    let html = '';
    for (const s of entries) {
      html += `<div class="mb-1"><strong>${esc(s.name)}</strong>`;
      if (s.article) html += ` <span class="text-muted">(${esc(s.article)})</span>`;
      html += ` × ${s.count}`;
      if (s.cert_number) {
        const typeLabels = { 'CONFORMITY_CERTIFICATE': 'Сертификат соответствия', 'CONFORMITY_DECLARATION': 'Декларация о соответствии', 'STATE_REGISTRATION_CERTIFICATE': 'Свидетельство о гос. рег.', 'PERMIT': 'Разрешение', 'EXPERTISE_CONCLUSION': 'Экспертное заключение', 'PTC_CONCLUSION': 'Заключение ПТЦ' };
        const typeLabel = typeLabels[s.cert_type] || s.cert_type;
        html += `<br><span class="text-success"><i class="bi bi-check-circle-fill"></i> ${esc(typeLabel)} ${esc(s.cert_number)} ${esc(s.cert_date)}</span>`;
      } else {
        html += `<br><span class="text-warning"><i class="bi bi-exclamation-triangle"></i> Разрешительный документ не указан в карточке</span>`;
      }
      if (s.contractor_inn) {
        html += `<br><span class="text-info"><i class="bi bi-building"></i> ИНН контрактного: ${esc(s.contractor_inn)}</span>`;
      }
      html += `</div>`;
    }
    info.innerHTML = html;
    section.classList.remove('d-none');
  } catch (e) {
    section.classList.add('d-none');
  }
}

function closeIntroduceModal() {
  bootstrap.Modal.getInstance(document.getElementById('introduce-modal'))?.hide();
}

function onIntroduceTypeChange() {
  const type = document.getElementById('introduce-type').value;
  document.querySelectorAll('.introduce-fields').forEach(el => el.classList.add('d-none'));
  const map = {
    'production': 'introduce-fields-production',
    'remains': 'introduce-fields-remains',
    'contract': 'introduce-fields-contract',
    'import_fts': 'introduce-fields-import_fts',
  };
  const el = document.getElementById(map[type]);
  if (el) el.classList.remove('d-none');
  if (type === 'remains') onIntroduceCountryChange();
}

function onIntroduceCountryChange() {
  const country = document.getElementById('introduce-country').value.trim();
  const isRussia = country === '643';
  document.getElementById('introduce-declaration-fields').classList.toggle('d-none', isRussia);
  document.getElementById('introduce-russia-hint').classList.toggle('d-none', !isRussia);
}

async function submitIntroduce() {
  const ids = [...selectedUnits.stock];
  if (!ids.length) return;

  const type = document.getElementById('introduce-type').value;
  const btn = document.getElementById('introduce-submit-btn');
  const errEl = document.getElementById('introduce-error');
  const okEl = document.getElementById('introduce-success');

  errEl.classList.add('d-none');
  okEl.classList.add('d-none');
  btn.disabled = true;

  const form_data = {};
  if (type === 'production') {
    form_data.production_date = document.getElementById('introduce-production-date').value;
  } else if (type === 'contract') {
    form_data.production_date = document.getElementById('introduce-contract-date').value;
    const pin = document.getElementById('introduce-contract-producer-inn').value.trim();
    if (pin && !validateInn(pin)) { toast('ИНН контрактного производителя: некорректная контрольная сумма', 'error'); btn.disabled = false; return; }
    if (pin) form_data.producer_inn = pin;
  } else if (type === 'remains') {
    form_data.country = document.getElementById('introduce-country').value.trim() || '643';
    form_data.declaration_number = document.getElementById('introduce-declaration-number').value.trim();
    form_data.declaration_date = document.getElementById('introduce-declaration-date').value;
  } else if (type === 'import_fts') {
    form_data.declaration_number = document.getElementById('introduce-fts-declaration-number').value.trim();
    form_data.declaration_date = document.getElementById('introduce-fts-declaration-date').value;
    form_data.production_date = document.getElementById('introduce-fts-production-date').value;
  }

  // Разрешительная документация
  const certType = document.getElementById('introduce-cert-type').value;
  const certNum = document.getElementById('introduce-cert-number').value.trim();
  const certDate = document.getElementById('introduce-cert-date').value;
  if (certType && certNum && certDate) {
    form_data.certificate_type = certType;
    form_data.certificate_number = certNum;
    form_data.certificate_date = certDate;
  }

  try {
    const r = await api('/api/units/introduce', {
      method: 'POST',
      body: JSON.stringify({ introduction_type: type, unit_ids: ids, form_data }),
    });
    const docId = r.result?.data?.value || r.result?.data?.document_id || r.result?.data?.id || '—';
    const docType = r.result?.doc_type || '';
    const docStatus = r.result?.data?.status || r.result?.data?.documentStatus || '';
    let msg = `Документ ${docType} создан. ID: ${docId}`;
    if (docStatus) msg += `. Статус: ${docStatus}`;
    okEl.textContent = msg;
    okEl.classList.remove('d-none');
    btn.disabled = true;
    clearSelection('stock');
    setTimeout(() => { renderStock(); }, 2000);
  } catch (e) {
    errEl.textContent = e.message || 'Ошибка сети';
    errEl.classList.remove('d-none');
    btn.disabled = false;
  }
}
