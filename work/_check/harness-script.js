
(function () {
  "use strict";

  var results = [];
  var params = new URLSearchParams(location.search);
  var phase = params.get("phase") || "normal";

  function check(name, cond, detail) {
    results.push((cond ? "PASS " : "FAIL ") + name + (cond ? "" : " :: " + (detail || "")));
  }

  function eq(name, actual, expected) {
    check(name, actual === expected, "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }

  var frame = document.getElementById("app");

  function d() { return frame.contentDocument; }
  function w() { return frame.contentWindow; }
  function $(sel) { var document = d(); return document ? document.querySelector(sel) : null; }
  function $$(sel) { var document = d(); return document ? Array.from(document.querySelectorAll(sel)) : []; }
  function text(sel) { var el = $(sel); return el ? el.textContent.trim() : ""; }
  function visible(sel) { var el = $(sel); return Boolean(el && el.offsetParent !== null && !el.hidden); }
  function disabled(sel) { var el = $(sel); return el ? el.disabled : false; }

  function rows() {
    return $$(".day-item").map(function (el) {
      var meta = el.querySelector(".day-item-meta");
      return {
        amount: el.querySelector(".day-item-top strong").textContent,
        pill: el.querySelector(".pill").textContent,
        main: el.querySelector(".day-item-name").textContent,
        meta: meta ? meta.textContent : "",
        metaHidden: meta ? meta.hidden : true,
        aria: el.getAttribute("aria-label")
      };
    });
  }

  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  async function waitFor(predicate, timeout, label) {
    var deadline = Date.now() + (timeout || 5000);
    while (Date.now() < deadline) {
      try { if (await predicate()) { return true; } } catch (error) { /* keep waiting */ }
      await sleep(80);
    }
    throw new Error("timeout: " + (label || "condition"));
  }

  async function waitForApp() {
    await waitFor(function () {
      var document = d();
      return Boolean(document && document.readyState === "complete"
        && document.querySelector("#calendar [data-date]")
        && document.querySelector("#stat-income")
        && document.querySelector("#stat-income").textContent !== "—");
    }, 8000, "app ready");
  }

  async function goToDecember() {
    for (var i = 0; i < 36; i += 1) {
      if (text("#calendar-month") === "2026년 12월") { return; }
      $("#next-month").click();
      await sleep(80);
    }
    throw new Error("could not reach 2026-12");
  }

  async function runNormal() {
    await waitForApp();
    await goToDecember();

    eq("12월 수입 합계", text("#stat-income"), "550,000원");
    eq("12월 지출 합계", text("#stat-expense"), "75,000원");
    eq("12월 잔액 합계", text("#stat-balance"), "475,000원");

    $('[data-date="2026-12-01"]').click();
    await sleep(150);
    var list = rows();
    check("12/01 거래 4건", list.length === 4, "count=" + list.length);

    if (list.length === 4) {
      eq("12/01 첫 행 금액", list[0].amount, "200,000원");
      eq("12/01 첫 행 유형", list[0].pill, "수입");
      eq("12/01 첫 행 주된 이름", list[0].main, "중고 판매");
      check("12/01 수입 메모 행 보조정보 숨김", list[0].metaHidden && list[0].meta === "", JSON.stringify(list[0]));

      eq("12/01 둘째 행 금액", list[1].amount, "50,000원");
      eq("12/01 둘째 행 유형", list[1].pill, "수입");
      eq("12/01 둘째 행 주된 이름", list[1].main, "수입");
      check("12/01 수입 무메모 행 보조정보 숨김", list[1].metaHidden && list[1].meta === "", JSON.stringify(list[1]));

      eq("12/01 셋째 행 금액", list[2].amount, "12,000원");
      eq("12/01 셋째 행 유형", list[2].pill, "지출");
      eq("12/01 셋째 행 주된 이름(메모 우선)", list[2].main, "점심");
      eq("12/01 셋째 행 보조정보(카테고리·수단)", list[2].meta, "식비 · 카카오페이머니");
      check("12/01 지출 메모 행 aria-label", /12,000원/.test(list[2].aria) && /지출/.test(list[2].aria)
        && /식비/.test(list[2].aria) && /카카오페이머니/.test(list[2].aria) && /점심/.test(list[2].aria), list[2].aria);

      eq("12/01 넷째 행 금액", list[3].amount, "48,000원");
      eq("12/01 넷째 행 유형", list[3].pill, "지출");
      eq("12/01 넷째 행 주된 이름(카테고리)", list[3].main, "식비");
      eq("12/01 넷째 행 보조정보(수단만)", list[3].meta, "신용카드");
    }

    check("문구: 추가 버튼은 기록 추가", text("#open-popup") === "기록 추가");
    check("문구: 달력 제목은 기록 날짜별 달력", text("#calendar-title") === "기록 날짜별 달력");
    check("문구: 결제 데이터 넣기 없음", d().body.textContent.indexOf("결제 데이터 넣기") === -1);

    $('[data-date="2026-12-15"]').click();
    await sleep(150);
    check("빈 날짜 안내 표시", visible("#day-empty"));
    eq("빈 날짜 문구", text("#day-empty-message"), "이 날짜에는 기록이 없어요.");
    check("빈 날짜 합계 숨김", !visible("#day-total"));
    eq("빈 날짜에도 12월 지표 유지", text("#stat-income"), "550,000원");
    eq("빈 날짜에서 달 요약 문구 없음", text("#month-summary"), "");

    $("#prev-month").click();
    await sleep(120);
    $("#prev-month").click();
    await sleep(120);
    eq("10월 달 라벨", text("#calendar-month"), "2026년 10월");
    eq("10월 수입 0원", text("#stat-income"), "0원");
    eq("10월 지출 0원", text("#stat-expense"), "0원");
    eq("10월 잔액 0원", text("#stat-balance"), "0원");
    eq("빈 달 요약 문구", text("#month-summary"), "이 달에는 기록이 없어요.");
    $('[data-date="2026-10-15"]').click();
    await sleep(150);
    check("빈 달 날짜 안내 표시", visible("#day-empty"));
    eq("빈 달 날짜 문구", text("#day-empty-message"), "이 날짜에는 기록이 없어요.");

    await goToDecember();
    $('[data-date="2026-12-01"]').click();
    await sleep(150);
    $$(".day-item")[2].click();
    await sleep(200);
    eq("수정 팝업 제목", text("#modal-title"), "기록 수정");
    eq("수정 팝업 날짜", text("#modal-date"), "2026. 12. 01.");
    eq("수정 금액", $("#entry-amount").value, "12,000");
    eq("수정 메모", $("#entry-memo").value, "점심");
    eq("수정 카테고리", $("#category-options [aria-pressed='true']").dataset.category, "food");
    eq("수정 결제 수단", $("#entry-method").value, "카카오페이머니");

    $("#entry-amount").value = "13,000";
    $("#entry-amount").dispatchEvent(new (w().Event)("input", { bubbles: true }));
    $("#save-entry").click();
    await waitFor(function () { return text("#list-status").indexOf("수정했어요") !== -1; }, 6000, "save");
    await sleep(100);
    var edited = rows();
    eq("수정 후 금액", edited[2] && edited[2].amount, "13,000원");
    eq("수정 후 건수", edited.length, 4);

    var saved = await fetch("/budget.json", { cache: "no-store" }).then(function (response) { return response.json(); });
    var target = saved.find(function (entry) { return entry.id === "exp-memo-01"; });
    check("수정 id 유지", Boolean(target) && target.date === "2026-12-01" && target.amount === 13000, JSON.stringify(target));
    eq("수정 후 전체 건수", saved.length, 8);
  }

  async function runFail() {
    await waitFor(function () { return !$("#load-banner").hidden; }, 8000, "load banner");
    eq("실패 시 수입 표시", text("#stat-income"), "—");
    eq("실패 시 지출 표시", text("#stat-expense"), "—");
    eq("실패 시 잔액 표시", text("#stat-balance"), "—");
    check("실패 시 0원 표시 없음", text("#stat-income") !== "0원" && text("#stat-expense") !== "0원" && text("#stat-balance") !== "0원");
    check("실패 배너 표시", visible("#load-banner"));
    check("실패 배너 안내 문구", text("#load-banner-message").length > 0);
    check("재시도 버튼 표시", visible("#retry-load"));
    eq("실패 시 목록 안내", text("#day-empty-message"), "목록을 불러오지 못했어요.");
    check("실패 시 거래 행 없음", $$(".day-item").length === 0);
    check("실패 시 추가 버튼 비활성", disabled("#open-popup"));
    $("#open-popup").click();
    await sleep(150);
    check("실패 시 팝업 열리지 않음", $("#entry-modal").hidden);
  }

  async function runRetry() {
    await waitFor(function () { return !$("#load-banner").hidden; }, 8000, "load banner");
    if ($("#load-banner").hidden) {
      $("#retry-load").click();
      await sleep(1000);
    }
    eq("실패 시 수입 표시", text("#stat-income"), "—");
    eq("실패 시 지출 표시", text("#stat-expense"), "—");
    eq("실패 시 잔액 표시", text("#stat-balance"), "—");
    check("실패 배너 표시", visible("#load-banner"));
    check("재시도 버튼 표시", visible("#retry-load"));
    eq("실패 시 목록 안내", text("#day-empty-message"), "목록을 불러오지 못했어요.");
    check("실패 시 거래 행 없음", $$(".day-item").length === 0);
    check("실패 시 추가 버튼 비활성", disabled("#open-popup"));

    await waitFor(async function () {
      try {
        var response = await fetch("/budget.json", { cache: "no-store" });
        if (!response.ok) { return false; }
        var data = await response.json();
        return Array.isArray(data) && data.length === 8;
      } catch (error) { return false; }
    }, 20000, "budget restored");

    $retry = $("#retry-load");
    if ($retry) {
      $retry.click();
    }
    await waitFor(function () { return $("#load-banner").hidden && text("#stat-income") === "550,000원"; }, 8000, "retry recovery");
    check("재시도 후 배너 숨김", $("#load-banner").hidden);
    eq("재시도 후 수입", text("#stat-income"), "550,000원");
    eq("재시도 후 지출", text("#stat-expense"), "75,000원");
    eq("재시도 후 잔액", text("#stat-balance"), "475,000원");
    $('[data-date="2026-12-01"]').click();
    await sleep(150);
    check("재시도 후 목록 복원", $$(".day-item").length === 4);
    check("재시도 후 추가 버튼 활성", !disabled("#open-popup"));

    var after = await fetch("/budget.json", { cache: "no-store" }).then(function (response) { return response.text(); });
    var original = await fetch("/budget.original.json", { cache: "no-store" }).then(function (response) { return response.text(); });
    check("재시도 후 파일 미변경", after === original);
  }

  var out = document.getElementById("out");
  var task = phase === "fail" ? runFail() : phase === "retry" ? runRetry() : runNormal();
  task.then(function () {
    out.textContent = results.join("\n");
    out.className = results.some(function (line) { return line.indexOf("FAIL ") === 0; }) ? "fail" : "pass";
    document.title = "state-harness " + (results.some(function (line) { return line.indexOf("FAIL ") === 0; }) ? "FAIL" : "PASS") + " " + results.length;
  }).catch(function (error) {
    out.textContent = results.join("\n") + "\nHARNESS ERROR " + error.message;
    out.className = "fail";
  });
})();
