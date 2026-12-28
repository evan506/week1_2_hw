const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const ROOT = "/Users/shinwookkang/evan/class/upstage/week1_2_hw";
const FLAG = path.join(ROOT, "work/_uiux/_load-fail.flag");
const NORMAL = "http://127.0.0.1:8781/app/index.html";
const SAVE_FAIL = "http://127.0.0.1:8782/app/index.html";
const LOAD_FAIL = "http://127.0.0.1:8783/app/index.html";

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass: !!pass, detail: detail === undefined ? "" : String(detail) });
  console.log((pass ? "PASS" : "FAIL") + " - " + name + (detail ? " :: " + detail : ""));
}
async function caseRun(name, fn) {
  try {
    await fn();
  } catch (error) {
    check(name, false, error.message);
  }
}
const text = (page, selector) => page.textContent(selector).then((value) => (value || "").trim());
const visible = (page, selector) => page.isVisible(selector);

async function openAdd(page) {
  await page.click("#open-popup");
  await page.waitForSelector("#entry-modal:not([hidden])");
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === "entry-amount");
}

async function openEdit(page, index = 0) {
  const rows = page.locator("#day-items .day-item");
  await rows.nth(index).click();
  await page.waitForSelector("#entry-modal:not([hidden])");
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === "entry-amount");
}

async function submitAndWait(page) {
  await page.click("#save-entry");
  await page.waitForFunction(() => {
    const amount = document.getElementById("amount-error");
    const method = document.getElementById("method-error");
    const category = document.getElementById("category-error");
    return !amount.hidden || !method.hidden || !category.hidden;
  });
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });

  await caseRun("빈 필수 항목 제출: 필드별 오류·요약·포커스", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    const before = await page.locator("#day-items .day-item").count();

    await openAdd(page);
    await submitAndWait(page);

    check("금액 오류 문구", (await text(page, "#amount-error")) === "금액을 입력해 주세요.", await text(page, "#amount-error"));
    check("결제 수단 오류 문구", (await text(page, "#method-error")) === "결제 수단을 입력해 주세요.", await text(page, "#method-error"));
    check("카테고리 오류 문구", (await text(page, "#category-error")) === "카테고리를 선택해 주세요.", await text(page, "#category-error"));
    check("상단 요약은 원인 안내만", (await text(page, "#form-error")) === "저장하지 않았어요.", await text(page, "#form-error"));
    check("폼 상태 영역은 비어 있음", (await text(page, "#form-status")) === "", JSON.stringify(await text(page, "#form-status")));
    check("첫 오류(금액)로 포커스", await page.evaluate(() => document.activeElement.id) === "entry-amount", await page.evaluate(() => document.activeElement.id));
    check("금액 필드 aria-invalid", (await page.getAttribute("#entry-amount", "aria-invalid")) === "true");
    check("결제 수단 필드 aria-invalid", (await page.getAttribute("#entry-method", "aria-invalid")) === "true");
    check("카테고리 그룹 aria-invalid", (await page.getAttribute("#category-options", "aria-invalid")) === "true");
    check("필드 오류와 요약 중복 없음", !(await text(page, "#form-error")).includes("금액을 입력") && !(await text(page, "#form-error")).includes("결제 수단을 입력"));
    check("저장되지 않음(목록 수 유지)", (await page.locator("#day-items .day-item").count()) === before);
    await context.close();
  });

  await caseRun("부분 입력: 금액만 채우면 카테고리 오류와 첫 카테고리에 포커스", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    const before = await page.locator("#day-items .day-item").count();

    await openAdd(page);
    await page.fill("#entry-amount", "10,000");
    await submitAndWait(page);

    check("금액 오류 해제", await page.isHidden("#amount-error"));
    check("두 번째 오류(결제 수단) 표시", (await text(page, "#method-error")) === "결제 수단을 입력해 주세요.");
    check("두 번째 오류(카테고리) 표시", (await text(page, "#category-error")) === "카테고리를 선택해 주세요.");
    check("시각 배치 순서대로 첫 오류(카테고리)로 포커스", await page.evaluate(() => {
      const element = document.activeElement;
      return element && element.classList && element.classList.contains("category-chip") ? element.dataset.category : element.id;
    }) === "food", await page.evaluate(() => document.activeElement.id));
    check("금액 필드 aria-invalid 해제", (await page.getAttribute("#entry-amount", "aria-invalid")) === "false");
    check("저장되지 않음(목록 수 유지)", (await page.locator("#day-items .day-item").count()) === before);
    await context.close();
  });

  await caseRun("카테고리 미입력: 첫 카테고리 버튼으로 포커스", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");

    await openAdd(page);
    await page.fill("#entry-amount", "10,000");
    await page.fill("#entry-method", "테스트카드");
    await submitAndWait(page);

    check("카테고리 오류 표시", (await text(page, "#category-error")) === "카테고리를 선택해 주세요.");
    const focused = await page.evaluate(() => {
      const element = document.activeElement;
      return element && element.className && element.classList.contains("category-chip") ? element.dataset.category : element.id;
    });
    check("첫 카테고리 버튼(식비)으로 포커스", focused === "food", focused);
    check("카테고리 그룹 aria-invalid", (await page.getAttribute("#category-options", "aria-invalid")) === "true");
    await context.close();
  });

  await caseRun("수정 시 해당 오류 해제와 요약 해제, 정상 저장", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    const before = await page.locator("#day-items .day-item").count();

    await openAdd(page);
    await page.fill("#entry-amount", "10,000");
    await page.fill("#entry-method", "테스트카드");
    await submitAndWait(page);
    await page.click("#category-options .category-chip[data-category='food']");

    check("카테고리 오류 해제", await page.isHidden("#category-error"));
    check("남은 오류가 없으면 요약 해제", await page.isHidden("#form-error"));
    check("결제 수단 필드 aria-invalid 해제", (await page.getAttribute("#entry-method", "aria-invalid")) === "false");

    await page.click("#save-entry");
    await page.waitForFunction(() => document.getElementById("entry-modal").hidden);
    await page.waitForFunction(() => document.getElementById("list-status").textContent.includes("추가했어요"));
    check("목록에 새 항목 표시", (await text(page, "#day-items")).includes("10,000원") && (await text(page, "#day-items")).includes("테스트카드"));
    check("목록 수 증가", (await page.locator("#day-items .day-item").count()) === before + 1);
    check("저장 성공 상태 안내", (await text(page, "#list-status")).includes("추가했어요"));
    await context.close();
  });

  await caseRun("지출→수입 전환 시 숨겨진 필드 오류 해제", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");

    await openAdd(page);
    await submitAndWait(page);
    check("전환 전 지출 전용 오류 표시", (await page.isHidden("#method-error")) === false && (await page.isHidden("#category-error")) === false);

    await page.click("#type-income");
    check("수입에서 결제 수단 영역 숨김", await page.isHidden("#method-field"));
    check("수입에서 카테고리 영역 숨김", await page.isHidden("#category-field"));
    check("숨겨진 결제 수단 오류 해제", await page.isHidden("#method-error"));
    check("숨겨진 카테고리 오류 해제", await page.isHidden("#category-error"));

    await page.click("#type-expense");
    check("지출로 돌아와도 숨겨진 오류 재표시 안 됨", (await page.isHidden("#method-error")) && (await page.isHidden("#category-error")));
    check("지출 전용 영역 다시 표시", !(await page.isHidden("#method-field")) && !(await page.isHidden("#category-field")));
    await context.close();
  });

  await caseRun("팝업 닫힘/재열기와 수정 팝업 오류 초기화", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");

    await openAdd(page);
    await submitAndWait(page);
    check("재열기 전 오류 표시", (await page.isHidden("#amount-error")) === false);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("entry-modal").hidden);
    await openAdd(page);
    check("닫았다 다시 열면 금액 오류 해제", await page.isHidden("#amount-error"));
    check("닫았다 다시 열면 요약 해제", await page.isHidden("#form-error"));
    check("닫았다 다시 열면 입력값 비움", (await page.inputValue("#entry-amount")) === "" && (await page.inputValue("#entry-method")) === "");

    await openEdit(page, 0);
    const originalAmount = await page.inputValue("#entry-amount");
    const originalMethod = await page.inputValue("#entry-method");
    await page.fill("#entry-amount", "");
    await page.fill("#entry-method", "");
    await submitAndWait(page);
    check("수정 팝업 오류 표시", (await page.isHidden("#amount-error")) === false && (await page.isHidden("#method-error")) === false);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("entry-modal").hidden);
    await openEdit(page, 0);
    check("수정 재열기 시 값 복원", (await page.inputValue("#entry-amount")) === originalAmount && (await page.inputValue("#entry-method")) === originalMethod);
    check("수정 재열기 시 오류 해제", await page.isHidden("#amount-error") && await page.isHidden("#method-error") && await page.isHidden("#form-error"));
    await context.close();
  });

  await caseRun("서버 저장 실패 시 입력값·선택 유지, 오류는 상태 영역에만", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(SAVE_FAIL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    const before = await page.locator("#day-items .day-item").count();

    await openAdd(page);
    await page.fill("#entry-amount", "12,345");
    await page.fill("#entry-method", "서버실패카드");
    await page.click("#category-options .category-chip[data-category='food']");
    await page.click("#save-entry");
    await page.waitForFunction(() => {
      const status = document.getElementById("form-status");
      return status.textContent.includes("저장하지 못했어요") && !status.hidden;
    });

    check("상태 영역에 저장 실패 안내", (await text(page, "#form-status")).includes("저장하지 못했어요"), await text(page, "#form-status"));
    check("상단 요약은 비어 있음", await page.isHidden("#form-error"));
    check("필드 오류 없음", await page.isHidden("#amount-error") && await page.isHidden("#method-error") && await page.isHidden("#category-error"));
    check("팝업 유지", await page.isVisible("#entry-modal"));
    check("금액 입력값 유지", (await page.inputValue("#entry-amount")) === "12,345");
    check("결제 수단 입력값 유지", (await page.inputValue("#entry-method")) === "서버실패카드");
    check("카테고리 선택 유지", (await page.getAttribute("#category-options .category-chip[data-category='food']", "aria-pressed")) === "true");
    check("저장되지 않음(목록 수 유지)", (await page.locator("#day-items .day-item").count()) === before);
    check("상태 문구와 요약 중복 없음", !(await text(page, "#form-error")).includes("저장하지 못했어요"));
    await context.close();
  });

  await caseRun("불러오기 실패 시 달력 상태 표시와 재시도 복구", async () => {
    fs.rmSync(FLAG, { force: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(LOAD_FAIL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    check("정상 로드 확인", (await text(page, "#stat-income")) !== "—");

    fs.writeFileSync(FLAG, "fail");
    await page.reload();
    await page.waitForFunction(() => !document.getElementById("load-banner").hidden);
    check("오류 배너 표시", await page.isVisible("#load-banner"));
    check("지표 '—' 표시", (await text(page, "#stat-income")) === "—" && (await text(page, "#stat-expense")) === "—" && (await text(page, "#stat-balance")) === "—");
    check("달력 실패 상태 문구", (await text(page, "#month-summary")) === "거래 정보를 불러오지 못했어요. 금액을 표시할 수 없어요.", await text(page, "#month-summary"));
    check("달력에 금액 줄 없음", (await page.locator("#calendar .day-line").count()) === 0);
    check("달력에 '기록 없음' 문구 없음", (await text(page, "#calendar")).indexOf("기록 없음") === -1);
    const dayLabel = await page.getAttribute('#calendar [data-date="2026-12-29"]', "aria-label");
    check("날짜 접근성 라벨에 기록 없음 없음", !dayLabel.includes("기록 없음") && !dayLabel.includes("수입") && !dayLabel.includes("지출"), dayLabel);
    check("달력 그룹 라벨에 실패 상태", (await page.getAttribute("#calendar", "aria-label")).includes("불러오지 못한 상태"));
    check("목록 실패 안내", (await text(page, "#day-empty-message")) === "목록을 불러오지 못했어요.");

    fs.rmSync(FLAG, { force: true });
    await page.click("#retry-load");
    await page.waitForFunction(() => document.getElementById("load-banner").hidden);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
    check("재시도 후 배너 숨김", await page.isHidden("#load-banner"));
    check("재시도 후 지표 복구", (await text(page, "#stat-income")) !== "—");
    check("재시도 후 달력에 금액 줄 표시", (await page.locator("#calendar .day-line").count()) > 0);
    check("재시도 후 빈 날짜 '기록 없음' 복원", (await page.getAttribute('#calendar [data-date="2026-12-04"]', "aria-label")).includes("기록 없음"));
    check("재시도 후 달력 실패 문구 해제", (await text(page, "#month-summary")) === "");
    check("재시도 후 목록 복구", (await page.locator("#day-items .day-item").count()) > 0);
    await context.close();
  });

  await caseRun("접근성 속성과 키보드 트랩 유지", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(NORMAL);
    await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");

    await openAdd(page);
    await submitAndWait(page);
    check("금액 오류 role=alert", (await page.getAttribute("#amount-error", "role")) === "alert");
    check("금액 입력 오류 문구 연결", (await page.getAttribute("#entry-amount", "aria-describedby")) === "amount-error");
    check("결제 수단 오류 문구 연결", (await page.getAttribute("#entry-method", "aria-describedby")) === "method-error");
    check("카테고리 오류 문구 연결", (await page.getAttribute("#category-options", "aria-describedby")) === "category-error");

    await page.keyboard.press("Tab");
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("Tab");
    }
    check("Tab 포커스가 팝업 안에 유지", await page.evaluate(() => {
      const active = document.activeElement;
      return active && active.closest("#entry-modal") !== null;
    }));
    await context.close();
  });

  await caseRun("반응형 폭에서 필드 오류 표시·가로 넘침 없음", async () => {
    for (const width of [320, 390, 768, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await page.goto(NORMAL);
      await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—");
      await openAdd(page);
      await submitAndWait(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(width + "px 필드 오류 표시", (await page.isHidden("#amount-error")) === false);
      check(width + "px 가로 넘침 없음", overflow <= 1, "overflow=" + overflow);
      await context.close();
    }
  });

  await browser.close();

  const failed = results.filter((result) => !result.pass);
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " 통과");
  if (failed.length > 0) {
    console.log("실패 항목:");
    failed.forEach((result) => console.log(" - " + result.name + " :: " + result.detail));
    process.exitCode = 1;
  }
})();