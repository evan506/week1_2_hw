
(function () {
  "use strict";

  var BUDGET_URL = "/budget.json";
  var SAVE_URL = "/api/budget";
  var isFile = window.location.protocol === "file:";
  var ALLOWED_KEYS = ["id", "date", "amount", "type", "memo", "payment_method", "category"];
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var CATEGORIES = [
    { code: "food", label: "식비" },
    { code: "transport", label: "교통비" },
    { code: "leisure", label: "여가·취미" },
    { code: "household", label: "생활용품" },
    { code: "housing_fixed", label: "주거·고정비" },
    { code: "other", label: "기타" }
  ];
  var CATEGORY_CODES = CATEGORIES.map(function (category) { return category.code; });
  var CATEGORY_ICONS = {
    food: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="M7 12c0-3 2-5 5-5s5 2 5 5"/><path d="M9 7V4M15 7V4"/></svg>',
    transport: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="14" rx="2"/><path d="M4 10h16M8 18v3M16 18v3M8 14h8"/></svg>',
    leisure: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 10h4M3 14h4M17 10h4M17 14h4"/></svg>',
    household: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16l-1.5 13H5.5L4 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
    housing_fixed: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/></svg>',
    other: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/></svg>'
  };

  var budget = [];
  var saving = false;
  var viewYear = new Date().getFullYear();
  var viewMonth = new Date().getMonth();
  var selectedDate = todayISO();
  var editingId = null;
  var returnFocusId = null;
  var deleteArmed = false;
  var currentType = "expense";
  var canWrite = true;
  var loadError = "";
  var hasLoaded = false;
  var calendarMode = "";
  var resizeTimer = null;

  function byId(id) {
    return document.getElementById(id);
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function todayISO() {
    var now = new Date();
    return now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate());
  }

  function isValidISODate(value) {
    if (typeof value !== "string" || !DATE_RE.test(value)) {
      return false;
    }
    var matched = value.match(DATE_RE);
    var date = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]));
    return date.getFullYear() === Number(matched[1]) &&
      date.getMonth() === Number(matched[2]) - 1 &&
      date.getDate() === Number(matched[3]);
  }

  function formatKRW(value) {
    var amount = Number(value);
    if (!Number.isFinite(amount)) {
      return "0원";
    }
    return amount.toLocaleString("ko-KR") + "원";
  }

  function formatCalendarAmount(value, full) {
    var amount = Number(value);
    if (!Number.isFinite(amount)) {
      return "0";
    }
    if (full) {
      return amount.toLocaleString("ko-KR");
    }
    if (Math.abs(amount) >= 10000) {
      var man = Math.round((amount / 10000) * 10) / 10;
      return man.toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "만";
    }
    return Math.round(amount).toLocaleString("ko-KR");
  }

  function calendarModeForWidth(width) {
    if (width >= 900) {
      return "full";
    }
    if (width >= 361) {
      return "compact";
    }
    return "sign";
  }

  function formatDateLabel(iso) {
    var matched = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return matched ? matched[1] + ". " + matched[2] + ". " + matched[3] + "." : iso;
  }

  function categoryLabel(code) {
    var category = CATEGORIES.filter(function (item) { return item.code === code; })[0];
    return category ? category.label : "";
  }

  function categoryIcon(code) {
    return CATEGORY_ICONS[code] || "";
  }

  function renderCategoryOptions() {
    var container = byId("category-options");
    container.replaceChildren();
    CATEGORIES.forEach(function (category) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "category-chip";
      button.dataset.category = category.code;
      button.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-label", category.label);

      var icon = document.createElement("span");
      icon.className = "category-icon";
      icon.innerHTML = CATEGORY_ICONS[category.code];

      var label = document.createElement("span");
      label.className = "category-label";
      label.textContent = category.label;

      button.append(icon, label);
      container.append(button);
    });
  }

  function selectedCategory() {
    var active = byId("category-options").querySelector("[aria-pressed='true']");
    return active ? active.dataset.category : "";
  }

  function setCategory(code) {
    byId("category-options").querySelectorAll("[data-category]").forEach(function (button) {
      button.setAttribute("aria-pressed", String(button.dataset.category === code));
    });
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function validateEntry(entry, seen, index) {
    var position = index + 1;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return position + "번째 항목이 객체가 아니에요.";
    }
    var extra = Object.keys(entry).filter(function (key) {
      return ALLOWED_KEYS.indexOf(key) === -1;
    });
    if (extra.length > 0) {
      return position + "번째 항목에 스키마에 없는 키가 있어요: " + extra.join(", ");
    }
    if (typeof entry.id !== "string" || entry.id.trim() === "") {
      return position + "번째 항목의 id가 비어 있어요.";
    }
    if (seen[entry.id]) {
      return "id가 중복돼요: " + entry.id;
    }
    seen[entry.id] = true;
    if (!isValidISODate(entry.date)) {
      return position + "번째 항목의 date가 YYYY-MM-DD 형식이 아니거나 없는 날짜예요.";
    }
    if (typeof entry.amount !== "number" || !Number.isFinite(entry.amount) || entry.amount <= 0) {
      return position + "번째 항목의 amount는 0보다 큰 숫자여야 해요.";
    }
    if (entry.type !== "expense" && entry.type !== "income") {
      return position + "번째 항목의 type이 올바르지 않아요.";
    }
    if (entry.memo !== undefined && typeof entry.memo !== "string") {
      return position + "번째 항목의 memo는 문자열이어야 해요.";
    }
    if (entry.type === "income") {
      if (Object.prototype.hasOwnProperty.call(entry, "payment_method")) {
        return position + "번째 수입 항목에는 payment_method가 없어요.";
      }
      if (Object.prototype.hasOwnProperty.call(entry, "category")) {
        return position + "번째 수입 항목에는 category가 없어요.";
      }
    } else {
      if (typeof entry.payment_method !== "string" || entry.payment_method.trim() === "") {
        return position + "번째 지출 항목에는 payment_method가 필요해요.";
      }
      if (typeof entry.category !== "string" || CATEGORY_CODES.indexOf(entry.category) === -1) {
        return position + "번째 지출 항목의 category는 정의된 6개 값 중 하나여야 해요.";
      }
    }
    return "";
  }

  function validateBudget(data) {
    if (!Array.isArray(data)) {
      return "budget.json이 배열이 아니에요.";
    }
    var seen = {};
    for (var i = 0; i < data.length; i += 1) {
      var error = validateEntry(data[i], seen, i);
      if (error) {
        return error;
      }
    }
    return "";
  }

  function entryAmount(entry) {
    return Number(entry.amount);
  }

  function entriesForMonth(year, month) {
    var prefix = year + "-" + pad2(month + 1);
    return budget.filter(function (entry) {
      return entry.date.indexOf(prefix) === 0;
    });
  }

  function renderStats() {
    var statNodes = ["stat-income", "stat-expense", "stat-balance"].map(function (id) {
      return byId(id);
    });
    byId("stats-title").textContent = viewYear + "년 " + (viewMonth + 1) + "월 수입·지출·잔액";
    if (loadError || !hasLoaded) {
      statNodes.forEach(function (node) {
        node.textContent = "—";
        node.classList.remove("negative");
        node.classList.add("unavailable");
      });
      return;
    }
    var items = entriesForMonth(viewYear, viewMonth);
    var income = 0;
    var expense = 0;
    items.forEach(function (entry) {
      if (entry.type === "income") {
        income += entryAmount(entry);
      } else {
        expense += entryAmount(entry);
      }
    });
    var balance = income - expense;
    statNodes[0].textContent = formatKRW(income);
    statNodes[1].textContent = formatKRW(expense);
    statNodes[2].textContent = formatKRW(balance);
    statNodes[0].classList.remove("unavailable");
    statNodes[1].classList.remove("unavailable");
    statNodes[2].classList.remove("unavailable");
    statNodes[2].classList.toggle("negative", balance < 0);
  }

  function renderCalendar() {
    var nextMode = calendarModeForWidth(window.innerWidth);
    if (calendarMode !== nextMode) {
      calendarMode = nextMode;
    }
    byId("calendar-month").textContent = viewYear + "년 " + (viewMonth + 1) + "월";
    var prefix = viewYear + "-" + pad2(viewMonth + 1);
    var failed = Boolean(loadError);
    var monthItems = failed ? [] : entriesForMonth(viewYear, viewMonth);
    var summary = byId("month-summary");
    if (failed) {
      summary.textContent = "거래 정보를 불러오지 못했어요. 금액을 표시할 수 없어요.";
      summary.setAttribute("data-kind", "error");
    } else {
      summary.textContent = monthItems.length ? "" : "이 달에는 기록이 없어요.";
      summary.removeAttribute("data-kind");
    }
    byId("calendar").setAttribute("aria-label", failed ? "월별 기록 달력, 거래 정보를 불러오지 못한 상태" : "월별 기록 달력");

    var startOffset = new Date(viewYear, viewMonth, 1).getDay();
    var daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    var today = todayISO();
    var cells = [];
    var i;

    for (i = 0; i < startOffset; i += 1) {
      cells.push('<div class="calendar-day blank" aria-hidden="true"></div>');
    }

    for (var day = 1; day <= daysInMonth; day += 1) {
      var iso = prefix + "-" + pad2(day);
      var items = failed ? [] : budget.filter(function (entry) {
        return entry.date === iso;
      });
      var income = 0;
      var expense = 0;
      items.forEach(function (entry) {
        if (entry.type === "income") {
          income += entryAmount(entry);
        } else {
          expense += entryAmount(entry);
        }
      });
      var classes = ["calendar-day"];
      if (items.length > 0) {
        classes.push("has-data");
      }
      if (iso === selectedDate) {
        classes.push("selected");
      }
      if (iso === today) {
        classes.push("today");
      }
      var label = viewYear + "년 " + (viewMonth + 1) + "월 " + day + "일";
      if (!failed && items.length > 0) {
        label += ", ";
        if (income > 0) {
          label += "수입 " + formatKRW(income) + ", ";
        }
        if (expense > 0) {
          label += "지출 " + formatKRW(expense);
        }
      } else if (!failed) {
        label += ", 기록 없음";
      }
      var lines = "";
      if (calendarMode === "sign") {
        if (income > 0) {
          lines += '<span class="day-line income"><span class="day-sign">+</span></span>';
        }
        if (expense > 0) {
          lines += '<span class="day-line expense"><span class="day-sign">-</span></span>';
        }
      } else {
        var fullAmounts = calendarMode === "full";
        if (income > 0) {
          lines += '<span class="day-line income"><span class="day-amount">+' + escapeHtml(formatCalendarAmount(income, fullAmounts)) + '</span><span class="day-type">수입</span></span>';
        }
        if (expense > 0) {
          lines += '<span class="day-line expense"><span class="day-amount">-' + escapeHtml(formatCalendarAmount(expense, fullAmounts)) + '</span><span class="day-type">지출</span></span>';
        }
      }
      cells.push(
        '<button type="button" class="' + classes.join(" ") + '" data-date="' + iso +
        '" aria-label="' + escapeHtml(label) + '" aria-pressed="' + (iso === selectedDate) + '">' +
        '<span class="day-number">' + day + '</span>' +
        '<span class="day-lines">' + lines + '</span>' +
        '</button>'
      );
    }

    while (cells.length % 7 !== 0) {
      cells.push('<div class="calendar-day blank" aria-hidden="true"></div>');
    }
    byId("calendar").innerHTML = cells.join("");
  }

  function renderDayList() {
    var items = budget.filter(function (entry) {
      return entry.date === selectedDate;
    });
    byId("selected-date").textContent = formatDateLabel(selectedDate);

    var income = 0;
    var expense = 0;
    items.forEach(function (entry) {
      if (entry.type === "income") {
        income += entryAmount(entry);
      } else {
        expense += entryAmount(entry);
      }
    });

    var total = byId("day-total");
    if (loadError || items.length === 0) {
      total.hidden = true;
      total.textContent = "";
    } else {
      var parts = [];
      if (income > 0) {
        parts.push("수입 " + formatKRW(income));
      }
      if (expense > 0) {
        parts.push("지출 " + formatKRW(expense));
      }
      total.textContent = "이 날 " + parts.join(" · ");
      total.hidden = false;
    }

    var list = byId("day-items");
    list.replaceChildren();

    if (loadError) {
      byId("day-empty-message").textContent = "목록을 불러오지 못했어요.";
      byId("day-empty").hidden = false;
      return;
    }

    if (items.length === 0) {
      byId("day-empty-message").textContent = "이 날짜에는 기록이 없어요.";
      byId("day-empty").hidden = false;
      return;
    }

    byId("day-empty").hidden = true;
    items.forEach(function (entry) {
      var isIncome = entry.type === "income";
      var button = document.createElement("button");
      button.type = "button";
      button.className = "day-item";
      button.dataset.id = entry.id;

      var top = document.createElement("span");
      top.className = "day-item-top";
      var amount = document.createElement("strong");
      amount.textContent = formatKRW(entryAmount(entry));
      var pill = document.createElement("span");
      pill.className = "pill " + (isIncome ? "income" : "expense");
      pill.textContent = isIncome ? "수입" : "지출";
      top.append(amount, pill);

      var meta = document.createElement("span");
      meta.className = "day-item-meta";
      if (isIncome) {
        meta.hidden = true;
      } else {
        var metaParts = [];
        if (entry.memo) {
          metaParts.push(categoryLabel(entry.category));
        }
        if (entry.payment_method) {
          metaParts.push(entry.payment_method);
        }
        meta.textContent = metaParts.join(" · ");
      }

      var main = document.createElement("span");
      main.className = "day-item-main";
      if (!isIncome) {
        var icon = document.createElement("span");
        icon.className = "day-item-icon";
        icon.dataset.category = entry.category;
        icon.innerHTML = categoryIcon(entry.category);
        main.append(icon);
      }
      var name = document.createElement("span");
      name.className = "day-item-name";
      name.textContent = entry.memo || (isIncome ? "수입" : categoryLabel(entry.category));
      main.append(name);

      var label = formatKRW(entryAmount(entry)) + " " + (isIncome ? "수입" : "지출");
      if (!isIncome) {
        label += ", " + categoryLabel(entry.category);
        if (entry.payment_method) {
          label += ", " + entry.payment_method;
        }
      }
      if (entry.memo) {
        label += ", " + entry.memo;
      }
      button.setAttribute("aria-label", label);
      button.append(top, main, meta);
      list.append(button);
    });
  }

  function showListStatus(message, kind) {
    var status = byId("list-status");
    status.textContent = message || "";
    if (kind) {
      status.setAttribute("data-kind", kind);
    } else {
      status.removeAttribute("data-kind");
    }
  }

  function showLoadError(message) {
    loadError = message || "";
    byId("load-banner-message").textContent = loadError;
    byId("load-banner").hidden = !loadError;
    canWrite = !loadError;
    byId("open-popup").disabled = Boolean(loadError);
  }

  function clearLoadError() {
    loadError = "";
    byId("load-banner").hidden = true;
    canWrite = true;
    byId("open-popup").disabled = false;
  }

  var fieldErrors = { amount: "", method: "", category: "" };

  function setFieldError(field, message) {
    fieldErrors[field] = message || "";
    var error = byId(field + "-error");
    error.textContent = fieldErrors[field];
    error.hidden = !fieldErrors[field];
    if (field === "category") {
      byId("category-options").setAttribute("aria-invalid", fieldErrors[field] ? "true" : "false");
    } else {
      var input = byId(field === "method" ? "entry-method" : "entry-amount");
      input.setAttribute("aria-invalid", fieldErrors[field] ? "true" : "false");
    }
  }

  function fieldErrorCount() {
    return Object.keys(fieldErrors).filter(function (field) { return fieldErrors[field] !== ""; }).length;
  }

  function syncFormErrorSummary() {
    if (fieldErrorCount() === 0) {
      setFormError("");
    }
  }

  function clearFieldErrors() {
    setFieldError("amount", "");
    setFieldError("method", "");
    setFieldError("category", "");
    setFormError("");
  }

  function focusFirstFieldError() {
    if (fieldErrors.amount) {
      byId("entry-amount").focus();
      return;
    }
    if (fieldErrors.method) {
      byId("entry-method").focus();
      return;
    }
    if (fieldErrors.category) {
      var chip = byId("category-options").querySelector(".category-chip");
      if (chip) {
        chip.focus();
      } else {
        byId("category-options").focus();
      }
    }
  }

  function validateEntryForm() {
    var amountResult = parseAmountInput(byId("entry-amount").value);
    var method = byId("entry-method").value.trim();
    var category = currentType === "expense" ? selectedCategory() : "";
    var errors = { amount: "", method: "", category: "" };
    if (!amountResult.ok) {
      errors.amount = amountResult.message;
    }
    if (currentType === "expense" && method === "") {
      errors.method = "결제 수단을 입력해 주세요.";
    }
    if (currentType === "expense" && !category) {
      errors.category = "카테고리를 선택해 주세요.";
    }
    return {
      errors: errors,
      amountResult: amountResult,
      method: method,
      memo: byId("entry-memo").value.trim(),
      category: category
    };
  }

  function applyTypeUI(type) {
    currentType = type === "income" ? "income" : "expense";
    byId("type-expense").setAttribute("aria-pressed", String(currentType === "expense"));
    byId("type-income").setAttribute("aria-pressed", String(currentType === "income"));
    byId("method-field").hidden = currentType !== "expense";
    byId("category-field").hidden = currentType !== "expense";
    if (currentType === "income") {
      setFieldError("method", "");
      setFieldError("category", "");
      syncFormErrorSummary();
    }
  }

  function resetEntryForm() {
    byId("entry-amount").value = "";
    byId("entry-method").value = "";
    byId("entry-memo").value = "";
    setCategory("");
    clearFieldErrors();
    setFormStatus("");
  }

  function setFormError(message) {
    var error = byId("form-error");
    error.textContent = message || "";
    error.hidden = !message;
  }

  function setFormStatus(message, kind) {
    var status = byId("form-status");
    if (!status) {
      return;
    }
    status.textContent = message || "";
    if (kind) {
      status.setAttribute("data-kind", kind);
    } else {
      status.removeAttribute("data-kind");
    }
  }

  function parseAmountInput(raw) {
    var text = String(raw == null ? "" : raw).trim();
    if (text === "") {
      return { ok: false, message: "금액을 입력해 주세요." };
    }
    if (!/^\d{1,3}(,\d{3})*$|^\d+$/.test(text)) {
      return { ok: false, message: "금액은 숫자와 쉼표만 입력할 수 있어요." };
    }
    var value = Number(text.replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 0) {
      return { ok: false, message: "금액은 0보다 큰 숫자여야 해요." };
    }
    return { ok: true, value: value };
  }

  function openAddPopup() {
    if (saving || !canWrite) {
      return;
    }
    editingId = null;
    returnFocusId = null;
    deleteArmed = false;
    byId("modal-title").textContent = "기록 추가";
    byId("modal-date").textContent = formatDateLabel(selectedDate);
    applyTypeUI("expense");
    resetEntryForm();
    byId("save-entry").textContent = "추가";
    byId("delete-entry").hidden = true;
    byId("delete-entry").textContent = "삭제";
    setFormStatus("");
    byId("entry-modal").hidden = false;
    document.body.classList.add("modal-open");
    byId("page-main").inert = true;
    byId("open-popup").inert = true;
    byId("entry-amount").focus();
  }

  function openEditPopup(entry) {
    if (!entry || saving || !canWrite) {
      return;
    }
    editingId = entry.id;
    returnFocusId = entry.id;
    deleteArmed = false;
    byId("modal-title").textContent = "기록 수정";
    byId("modal-date").textContent = formatDateLabel(entry.date);
    applyTypeUI(entry.type);
    byId("entry-amount").value = formatKRW(entry.amount).replace("원", "");
    byId("entry-method").value = entry.payment_method || "";
    byId("entry-memo").value = entry.memo || "";
    setCategory(entry.type === "expense" ? entry.category : "");
    byId("save-entry").textContent = "수정 저장";
    byId("delete-entry").hidden = false;
    byId("delete-entry").textContent = "삭제";
    clearFieldErrors();
    setFormStatus("");
    byId("entry-modal").hidden = false;
    document.body.classList.add("modal-open");
    byId("page-main").inert = true;
    byId("open-popup").inert = true;
    byId("entry-amount").focus();
  }

  function closeModal(returnFocus) {
    if (byId("entry-modal").hidden) {
      return;
    }
    byId("entry-modal").hidden = true;
    document.body.classList.remove("modal-open");
    byId("page-main").inert = false;
    byId("open-popup").inert = false;
    saving = false;
    byId("save-entry").disabled = false;
    byId("delete-entry").disabled = false;
    editingId = null;
    deleteArmed = false;
    applyTypeUI("expense");
    resetEntryForm();
    byId("save-entry").textContent = "추가";
    byId("delete-entry").hidden = true;
  }

  function rowElementById(id) {
    return Array.prototype.slice.call(byId("day-items").querySelectorAll(".day-item"))
      .filter(function (row) { return row.dataset.id === id; })[0] || null;
  }

  function restoreFocus() {
    var target = returnFocusId ? rowElementById(returnFocusId) : null;
    returnFocusId = null;
    if (!target) {
      target = byId("open-popup");
    }
    if (target) {
      target.focus();
    }
  }

  function modalFocusables() {
    return Array.prototype.slice.call(byId("entry-modal").querySelectorAll(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    )).filter(function (element) {
      return element.getClientRects().length > 0 && element.offsetParent !== null;
    });
  }

  function handleModalKeydown(event) {
    if (event.key !== "Tab" || byId("entry-modal").hidden) {
      return;
    }
    var items = modalFocusables();
    if (items.length === 0) {
      return;
    }
    var first = items[0];
    var last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function stableString(value) {
    if (Array.isArray(value)) {
      return "[" + value.map(stableString).join(",") + "]";
    }
    if (value && typeof value === "object") {
      var keys = Object.keys(value).sort();
      return "{" + keys.map(function (key) {
        return JSON.stringify(key) + ":" + stableString(value[key]);
      }).join(",") + "}";
    }
    return JSON.stringify(value);
  }

  async function fingerprint(data) {
    if (!window.crypto || !window.crypto.subtle || !window.crypto.subtle.digest) {
      return "";
    }
    var bytes = new TextEncoder().encode(stableString(data));
    var digest = await window.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest)).map(function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
  }

  async function persist(next, baseHash) {
    if (loadError) {
      throw new Error("데이터를 불러오지 못해 저장할 수 없어요.");
    }
    if (isFile) {
      throw new Error("file://에서는 저장할 수 없어요. 로컬 서버로 열어 주세요.");
    }
    var headers = { "Content-Type": "application/json" };
    if (baseHash) {
      headers["X-Base-Hash"] = baseHash;
    }
    var response = await fetch(SAVE_URL, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(next)
    });
    if (!response.ok) {
      var payload = null;
      try {
        payload = await response.json();
      } catch (error) {
        payload = null;
      }
      var message = payload && payload.error ? payload.error : "HTTP " + response.status;
      var error = new Error(message);
      error.conflict = response.status === 409;
      throw error;
    }
  }

  async function saveFromModal(event) {
    if (event) {
      event.preventDefault();
    }
    if (saving) {
      return;
    }
    if (loadError) {
      setFormStatus("데이터를 불러오지 못했어요. 다시 시도한 뒤 저장해요.", "error");
      return;
    }

    var checked = validateEntryForm();
    setFieldError("amount", checked.errors.amount);
    setFieldError("method", checked.errors.method);
    setFieldError("category", checked.errors.category);
    if (fieldErrorCount() > 0) {
      setFormError("저장하지 않았어요.");
      setFormStatus("");
      focusFirstFieldError();
      return;
    }
    setFormError("");

    var entry = {
      id: editingId || makeId(),
      date: selectedDate,
      amount: checked.amountResult.value,
      type: currentType,
      memo: checked.memo
    };
    if (currentType === "expense") {
      entry.payment_method = checked.method;
      entry.category = checked.category;
    }

    var base = budget.slice();
    var baseHash = await fingerprint(base);
    var next = editingId
      ? base.map(function (item) { return item.id === editingId ? entry : item; })
      : base.concat([entry]);
    var wasEdit = Boolean(editingId);

    saving = true;
    byId("save-entry").disabled = true;
    byId("delete-entry").disabled = true;
    byId("save-entry").textContent = wasEdit ? "수정 중" : "저장 중";
    byId("save-entry").setAttribute("aria-busy", "true");
    setFormStatus("저장 중이에요.", "pending");

    try {
      await persist(next, baseHash);
      budget = next;
      closeModal();
      renderAll();
      restoreFocus();
      showListStatus(wasEdit ? "수정했어요." : "추가했어요. 바로 저장됐어요.", "ok");
    } catch (error) {
      if (error && error.conflict && !wasEdit) {
        try {
          var response = await fetch(BUDGET_URL, { cache: "no-store" });
          if (!response.ok) {
            throw new Error("HTTP " + response.status);
          }
          var refreshed = await response.json();
          var refreshError = validateBudget(refreshed);
          if (refreshError) {
            throw new Error(refreshError);
          }
          var exists = refreshed.some(function (item) { return item.id === entry.id; });
          if (!exists) {
            var retryNext = refreshed.concat([entry]);
            var retryHash = await fingerprint(refreshed);
            saving = true;
            byId("save-entry").disabled = true;
            byId("delete-entry").disabled = true;
            byId("save-entry").textContent = "저장 중";
            byId("save-entry").setAttribute("aria-busy", "true");
            setFormStatus("다른 저장과 충돌해서 다시 저장해요.", "pending");
            await persist(retryNext, retryHash);
            budget = retryNext;
            closeModal();
            renderAll();
            restoreFocus();
            showListStatus("추가했어요. 바로 저장됐어요.", "ok");
            return;
          }
          budget = refreshed;
        } catch (retryError) {
          budget = base;
        }
        saving = false;
        byId("save-entry").disabled = false;
        byId("delete-entry").disabled = false;
        byId("save-entry").textContent = wasEdit ? "수정 저장" : "추가";
        byId("save-entry").removeAttribute("aria-busy");
        clearFieldErrors();
        setFormStatus("다른 곳에서 먼저 저장됐어요. 새로고침한 뒤 다시 시도해요.", "error");
        renderAll();
        return;
      }

      saving = false;
      budget = base;
      byId("save-entry").disabled = false;
      byId("delete-entry").disabled = false;
      byId("save-entry").textContent = wasEdit ? "수정 저장" : "추가";
      byId("save-entry").removeAttribute("aria-busy");
      clearFieldErrors();
      setFormStatus("저장하지 못했어요. 입력값은 그대로예요." + (error && error.message ? " " + error.message : ""), "error");
      renderAll();
    }
  }

  async function confirmDelete() {
    if (loadError) {
      setFormStatus("데이터를 불러오지 못했어요. 다시 시도한 뒤 삭제해요.", "error");
      return;
    }
    var entry = editingId ? budget.find(function (item) { return item.id === editingId; }) : null;
    if (!entry) {
      return;
    }
    if (!deleteArmed) {
      deleteArmed = true;
      byId("delete-entry").textContent = "한 번 더 누르면 삭제";
      return;
    }

    var next = budget.filter(function (item) { return item.id !== entry.id; });
    var before = budget.slice();
    var baseHash = await fingerprint(before);
    saving = true;
    byId("save-entry").disabled = true;
    byId("delete-entry").disabled = true;

    persist(next, baseHash).then(function () {
      budget = next;
      closeModal();
      renderAll();
      restoreFocus();
      showListStatus("삭제했어요.", "ok");
    }).catch(async function (error) {
      saving = false;
      budget = before;
      byId("save-entry").disabled = false;
      byId("delete-entry").disabled = false;
      if (error && error.conflict) {
        try {
          var response = await fetch(BUDGET_URL, { cache: "no-store" });
          if (response.ok) {
            budget = await response.json();
          }
        } catch (refreshError) {
          budget = before;
        }
        setFormStatus("다른 곳에서 먼저 저장됐어요. 새로고침한 뒤 다시 시도해요.", "error");
        setFormError("");
      } else {
        clearFieldErrors();
        setFormStatus("삭제하지 못했어요. " + (error && error.message ? error.message : "서버 응답을 확인해요."), "error");
      }
      renderAll();
    });
  }

  function shiftMonth(delta) {
    var target = new Date(viewYear, viewMonth + delta, 1);
    var year = target.getFullYear();
    var month = target.getMonth();
    var day = Number(selectedDate.slice(8, 10));
    var lastDay = new Date(year, month + 1, 0).getDate();
    selectedDate = year + "-" + pad2(month + 1) + "-" + pad2(Math.min(day, lastDay));
    viewYear = year;
    viewMonth = month;
    renderAll();
  }

  function goToDate(iso) {
    if (!isValidISODate(iso)) {
      return;
    }
    selectedDate = iso;
    viewYear = Number(iso.slice(0, 4));
    viewMonth = Number(iso.slice(5, 7)) - 1;
    renderCalendar();
    renderDayList();
  }

  function renderAll() {
    renderStats();
    renderCalendar();
    renderDayList();
  }

  byId("entry-form").addEventListener("submit", saveFromModal);
  byId("delete-entry").addEventListener("click", confirmDelete);
  byId("cancel-edit").addEventListener("click", function () { closeModal(); restoreFocus(); });
  byId("modal-close").addEventListener("click", function () { closeModal(); restoreFocus(); });
  byId("entry-modal").querySelector("[data-close-modal]").addEventListener("click", function () { closeModal(); restoreFocus(); });
  byId("open-popup").addEventListener("click", openAddPopup);
  byId("type-expense").addEventListener("click", function () { applyTypeUI("expense"); });
  byId("type-income").addEventListener("click", function () { applyTypeUI("income"); });

  byId("entry-amount").addEventListener("input", function () {
    setFieldError("amount", "");
    syncFormErrorSummary();
  });
  byId("entry-method").addEventListener("input", function () {
    setFieldError("method", "");
    syncFormErrorSummary();
  });

  byId("category-options").addEventListener("click", function (event) {
    var button = event.target.closest("[data-category]");
    if (!button) {
      return;
    }
    setCategory(button.dataset.category);
    setFieldError("category", "");
    syncFormErrorSummary();
  });

  byId("prev-month").addEventListener("click", function () { shiftMonth(-1); });
  byId("next-month").addEventListener("click", function () { shiftMonth(1); });
  byId("retry-load").addEventListener("click", function () { loadBudget(); });
  byId("today-month").addEventListener("click", function () {
    var today = todayISO();
    selectedDate = today;
    viewYear = Number(today.slice(0, 4));
    viewMonth = Number(today.slice(5, 7)) - 1;
    renderAll();
  });

  window.addEventListener("resize", function () {
    if (resizeTimer) {
      clearTimeout(resizeTimer);
    }
    resizeTimer = setTimeout(function () {
      resizeTimer = null;
      renderCalendar();
    }, 120);
  });

  byId("calendar").addEventListener("click", function (event) {
    var button = event.target.closest("[data-date]");
    if (!button) {
      return;
    }
    goToDate(button.dataset.date);
  });

  byId("day-items").addEventListener("click", function (event) {
    var item = event.target.closest(".day-item");
    if (!item) {
      return;
    }
    var entry = budget.find(function (entry) { return entry.id === item.dataset.id; });
    if (entry) {
      openEditPopup(entry);
    }
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !byId("entry-modal").hidden) {
      closeModal();
      restoreFocus();
    }
    handleModalKeydown(event);
  });

  async function loadBudget() {
    hasLoaded = false;
    if (isFile) {
      showLoadError("file://에서는 예산 파일을 읽지 못해요. 로컬 서버로 열어 주세요.");
      renderAll();
      return;
    }
    try {
      var response = await fetch(BUDGET_URL, { cache: "no-store" });
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      var data = await response.json();
      var error = validateBudget(data);
      if (error) {
        budget = [];
        showLoadError("budget.json에 잘못된 데이터가 있어 불러오지 못했어요. " + error);
      } else {
        budget = data;
        hasLoaded = true;
        clearLoadError();
        showListStatus("");
      }
    } catch (error) {
      budget = [];
      showLoadError("budget.json을 읽지 못했어요. 서버로 열어 주세요.");
    }
    renderAll();
  }

  renderCategoryOptions();
  renderAll();
  loadBudget();
})();
