const { firefox } = require("playwright");
const fs = require("fs");
const path = require("path");

const BASE = "http://127.0.0.1:8793";
const FIXTURE = path.resolve(__dirname, "../_state/root/budget.json");
const BACKUP = path.resolve(__dirname, "budget.fixture.backup.json");

fs.copyFileSync(FIXTURE, BACKUP);

let passed = 0;
const failed = [];

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log("PASS " + name);
  } else {
    failed.push(name + (detail ? " :: " + detail : ""));
    console.log("FAIL " + name + (detail ? " :: " + detail : ""));
  }
}

function eq(name, actual, expected) {
  check(name, actual === expected, "expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}

async function openPage(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  await page.goto(BASE + "/app/index.html");
  await page.waitForFunction(() => {
    const node = document.getElementById("stat-income");
    return node && node.textContent !== "—";
  }, null, { timeout: 5000 });
  return { context, page };
}

async function goToDecember(page) {
  for (let i = 0; i < 36; i += 1) {
    const label = (await page.textContent("#calendar-month")).trim();
    if (label === "2026년 12월") {
      return;
    }
    await page.click("#next-month");
    await page.waitForTimeout(80);
  }
  throw new Error("could not reach 2026-12");
}

async function rows(page) {
  return page.$$eval(".day-item", (elements) => elements.map((element) => {
    const meta = element.querySelector(".day-item-meta");
    return {
      amount: element.querySelector(".day-item-top strong").textContent,
      pill: element.querySelector(".pill").textContent,
      main: element.querySelector(".day-item-name").textContent,
      meta: meta ? meta.textContent : "",
      metaHidden: meta ? meta.hidden : true,
      aria: element.getAttribute("aria-label")
    };
  }));
}

(async () => {
  const browser = await firefox.launch({ headless: true });

  const main = await openPage(browser, 390);
  const page = main.page;
  await goToDecember(page);

  eq("12월 수입 합계", await page.textContent("#stat-income"), "250,000원");
  eq("12월 지출 합계", await page.textContent("#stat-expense"), "60,000원");
  eq("12월 잔액 합계", await page.textContent("#stat-balance"), "190,000원");

  const list = await rows(page);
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

  check("문구: 추가 버튼은 기록 추가", (await page.textContent("#open-popup")).trim() === "기록 추가");
  check("문구: 달력 제목은 기록 날짜별 달력", (await page.textContent("#calendar-title")).trim() === "기록 날짜별 달력");
  check("문구: 결제 데이터 넣기 없음", (await page.textContent("body")).indexOf("결제 데이터 넣기") === -1);

  await page.click('[data-date="2026-12-15"]');
  await page.waitForTimeout(150);
  check("빈 날짜 안내 표시", await page.isVisible("#day-empty"));
  eq("빈 날짜 문구", (await page.textContent("#day-empty-message")).trim(), "이 날짜에는 기록이 없어요.");
  check("빈 날짜 합계 숨김", await page.isHidden("#day-total"));
  eq("빈 날짜에도 12월 지표 유지", await page.textContent("#stat-income"), "250,000원");
  eq("빈 날짜에서 달 요약 문구 없음", (await page.textContent("#month-summary")).trim(), "");

  await page.click("#prev-month");
  await page.waitForTimeout(120);
  await page.click("#prev-month");
  await page.waitForTimeout(120);
  eq("10월 달 라벨", (await page.textContent("#calendar-month")).trim(), "2026년 10월");
  eq("10월 수입 0원", await page.textContent("#stat-income"), "0원");
  eq("10월 지출 0원", await page.textContent("#stat-expense"), "0원");
  eq("10월 잔액 0원", await page.textContent("#stat-balance"), "0원");
  eq("빈 달 요약 문구", (await page.textContent("#month-summary")).trim(), "이 달에는 기록이 없어요.");
  await page.click('[data-date="2026-10-15"]');
  await page.waitForTimeout(150);
  check("빈 달 날짜 안내 표시", await page.isVisible("#day-empty"));
  eq("빈 달 날짜 문구", (await page.textContent("#day-empty-message")).trim(), "이 날짜에는 기록이 없어요.");

  await goToDecember(page);
  await page.click('[data-date="2026-12-01"]');
  await page.waitForTimeout(150);
  await page.locator(".day-item").nth(2).click();
  await page.waitForTimeout(200);
  eq("수정 팝업 제목", (await page.textContent("#modal-title")).trim(), "기록 수정");
  eq("수정 팝업 날짜", (await page.textContent("#modal-date")).trim(), "2026. 12. 01.");
  eq("수정 금액", await page.inputValue("#entry-amount"), "12,000");
  eq("수정 메모", await page.inputValue("#entry-memo"), "점심");
  eq("수정 카테고리", await page.locator("#category-options [aria-pressed='true']").getAttribute("data-category"), "food");
  eq("수정 결제 수단", await page.inputValue("#entry-method"), "카카오페이머니");

  await page.fill("#entry-amount", "13,000");
  await page.click("#save-entry");
  await page.waitForFunction(() => document.getElementById("list-status").textContent.indexOf("수정했어요") !== -1, null, { timeout: 5000 });
  const edited = await rows(page);
  eq("수정 후 금액", edited[2] && edited[2].amount, "13,000원");
  eq("수정 후 건수", edited.length, 4);

  const saved = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
  const target = saved.find((entry) => entry.id === "exp-memo-01");
  check("수정 id 유지", Boolean(target) && target.date === "2026-12-01" && target.amount === 13000, JSON.stringify(target));
  eq("수정 후 전체 건수", saved.length, 8);

  fs.copyFileSync(BACKUP, FIXTURE);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("stat-income").textContent !== "—", null, { timeout: 5000 });

  fs.writeFileSync(FIXTURE, "{ this is not valid json");
  await page.reload();
  await page.waitForFunction(() => !document.getElementById("load-banner").hidden, null, { timeout: 5000 });

  eq("실패 시 수입 표시", await page.textContent("#stat-income"), "—");
  eq("실패 시 지출 표시", await page.textContent("#stat-expense"), "—");
  eq("실패 시 잔액 표시", await page.textContent("#stat-balance"), "—");
  check("실패 시 0원 표시 없음", (await page.textContent("#stat-income")).trim() !== "0원"
    && (await page.textContent("#stat-expense")).trim() !== "0원"
    && (await page.textContent("#stat-balance")).trim() !== "0원");
  check("실패 배너 표시", await page.isVisible("#load-banner"));
  check("실패 배너 안내 문구", (await page.textContent("#load-banner-message")).trim().length > 0);
  check("재시도 버튼 표시", await page.isVisible("#retry-load"));
  eq("실패 시 목록 안내", (await page.textContent("#day-empty-message")).trim(), "목록을 불러오지 못했어요.");
  check("실패 시 거래 행 없음", (await page.locator(".day-item").count()) === 0);
  check("실패 시 추가 버튼 비활성", await page.isDisabled("#open-popup"));
  await page.click("#open-popup");
  await page.waitForTimeout(150);
  check("실패 시 팝업 열리지 않음", await page.isHidden("#entry-modal"));
  check("실패 중 예산 파일 미변경", fs.readFileSync(FIXTURE, "utf8") === "{ this is not valid json");

  fs.copyFileSync(BACKUP, FIXTURE);
  await page.click("#retry-load");
  await page.waitForFunction(() => document.getElementById("load-banner").hidden, null, { timeout: 5000 });
  await page.waitForFunction(() => document.getElementById("stat-income").textContent === "250,000원", null, { timeout: 5000 });
  check("재시도 후 배너 숨김", await page.isHidden("#load-banner"));
  eq("재시도 후 수입", await page.textContent("#stat-income"), "250,000원");
  eq("재시도 후 지출", await page.textContent("#stat-expense"), "60,000원");
  eq("재시도 후 잔액", await page.textContent("#stat-balance"), "190,000원");
  check("재시도 후 목록 복원", (await page.locator(".day-item").count()) === 4);
  check("재시도 후 추가 버튼 활성", !(await page.isDisabled("#open-popup")));
  check("재시도 후 파일 미변경", fs.readFileSync(FIXTURE, "utf8") === fs.readFileSync(BACKUP, "utf8"));

  for (const width of [320, 768, 1280]) {
    const other = await openPage(browser, width);
    await goToDecember(other.page);
    const overflow = await other.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(width + "px 가로 넘침 없음", overflow <= 1, "overflow=" + overflow);
    eq(width + "px 수입", await other.page.textContent("#stat-income"), "250,000원");
    const responsiveRows = await rows(other.page);
    check(width + "px 12/01 4건", responsiveRows.length === 4, "count=" + responsiveRows.length);
    if (responsiveRows.length === 4) {
      eq(width + "px 지출 메모 행", responsiveRows[2].main + "|" + responsiveRows[2].meta, "점심|식비 · 카카오페이머니");
      eq(width + "px 지출 무메모 행", responsiveRows[3].main + "|" + responsiveRows[3].meta, "식비|신용카드");
    }
    await other.context.close();
  }

  await browser.close();

  console.log("");
  console.log("STATE " + (failed.length ? "FAIL" : "PASS") + " " + (passed - failed.length) + "/" + passed);
  if (failed.length) {
    console.log("FAILURES:");
    failed.forEach((item) => console.log(" - " + item));
    process.exitCode = 1;
  }
})().catch((error) => {
  console.error("HARNESS ERROR", error);
  process.exitCode = 1;
});