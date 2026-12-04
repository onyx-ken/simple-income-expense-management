// Requires Windows ACE OLEDB, a frontend build and Playwright.
// All writes go to temporary copies; source MDB checksums are verified on exit.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { _electron } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { buildBankImportRows } = require('../backend/bankImport');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'et-am-smoke-'));
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sources = [2025, 2026].map(year => path.join(root, `backend/mdb/tre${year}.mdb`));
const before = sources.map(hash);
for (const file of sources) fs.copyFileSync(file, path.join(temp, path.basename(file)));
const report = { database: temp, checks: [] };
let electron;

async function post(endpoint, body) {
    const response = await fetch(`http://127.0.0.1:4000/api/${endpoint}?opYear=2026`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
}
async function run() {
    electron = await _electron.launch({ executablePath: process.env.ET_AM_PACKAGED_EXE || require('electron'),
        args: process.env.ET_AM_PACKAGED_EXE ? [] : [path.join(__dirname, 'electron-fixture.cjs')],
        env: { ...process.env, NODE_ENV: 'test', ET_AM_MDB_DIR: temp }, timeout: 30000 });
    const page = await electron.firstWindow();
    await electron.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.hide()));
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    page.on('dialog', () => { throw new Error('Import flow opened a blocking native dialog'); });
    await page.locator('input[placeholder="이름"]').waitFor();
    await page.locator('#yearSelect').selectOption('2026');

    // Read all real bank Excel fixtures through ACE and the actual HTTP parser.
    const fixtureDir = process.env.ET_AM_BANK_FIXTURES_DIR;
    if (fixtureDir) {
        report.bankFiles = [];
        for (const name of fs.readdirSync(fixtureDir).filter(name => /\.xls[x]?$/.test(name))) {
            const data = await post('parseBankExcel', { fileName: name,
                fileBase64: fs.readFileSync(path.join(fixtureDir, name)).toString('base64'), targetType: 'spending' });
            assert.ok(data.totalCount > 0, name);
            assert.ok(data.rows.every(row => row.targetType === (row.raw.deposit > 0 ? 'income' : 'spending')));
            report.bankFiles.push({ name, total: data.totalCount,
                ready: data.importableCount, review: data.reviewCount, skip: data.skippedCount,
                netInterest: data.rows.filter(row => row.raw.withholding).map(row => ({ amount: row.amount, tax: row.raw.withholding })) });
        }
        report.checks.push('실제 통장 엑셀 전체 분석');
    }

    const subjectsByType = {
        income: { 일반: ['기타헌금', '감사헌금'], 특별: ['차량헌금'] },
        spending: { 일반: ['관리유지비', '사회봉사비'] }
    };
    let fixtureSerial = 0;
    let failAnalysis = false;
    const tx = (record, direction) => ({ id: `smoke-${++fixtureSerial}`, date: '2026-12-04',
        direction, amount: 123, deposit: direction === 'income' ? 123 : 0,
        withdrawal: direction === 'spending' ? 123 : 0, record, content: '', memo: '' });
    // Only analysis is replaced for deterministic new transactions. Saves use the real API/MDB.
    await page.route('**/api/parseBankExcel?*', async route => {
        if (failAnalysis) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: '검증용 분석 오류' }) });
        const { targetType } = route.request().postDataJSON();
        const transactions = [tx(`검증카드${fixtureSerial} 체크카드할인`, 'income')];
        if (targetType === 'spending') transactions.push(tx(`검증지출${fixtureSerial}`, 'spending'));
        const rows = buildBankImportRows(transactions, targetType, '999-123-456', subjectsByType, { income: [], spending: [] });
        // Keep test descriptions unique so consecutive rounds exercise real writes.
        rows[0].title = `검증할인${fixtureSerial}`;
        if (rows[1]) { rows[1].status = 'ready'; rows[1].selected = true; }
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ totalCount: rows.length,
            importableCount: rows.filter(row => row.status === 'ready').length,
            reviewCount: 0, skippedCount: 0, subjectsByType, rows }) });
    });
    const upload = async () => {
        await page.locator('input[type="file"]').setInputFiles({ name: 'test.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('fixture') });
        await page.getByRole('button', { name: '엑셀 분석', exact: true }).click();
    };
    const checkTyping = async placeholder => {
        const input = page.locator(`input[placeholder="${placeholder}"]`);
        await input.fill('계속 입력 확인');
        await input.press('End');
        await input.pressSequentially('123');
        assert.equal(await input.inputValue(), '계속 입력 확인123');
        assert.equal(await input.isEnabled(), true);
    };
    const confirmSave = async () => {
        await page.getByRole('button', { name: '선택 입력', exact: true }).click();
        const saved = page.waitForResponse(response => response.url().includes('/api/importBankExcelRows'));
        await page.getByRole('button', { name: '입력 확인', exact: true }).click();
        await saved;
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].some(button => button.textContent.trim() === '입력 중...'));
        await page.getByRole('status').filter({ hasText: '건을 입력했습니다' }).waitFor();
    };

    for (const [screen, placeholder] of [['수입', '이름'], ['지출', '적요']]) {
        await page.getByRole('button', { name: screen, exact: true }).click();
        await upload();
        await page.getByRole('button', { name: '선택 입력', exact: true }).click();
        await page.getByRole('button', { name: '취소', exact: true }).click();
        await checkTyping(placeholder);
        await confirmSave();
        // Completion must restore the ordinary form, before the test touches it.
        assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('placeholder')), placeholder);
        await checkTyping(placeholder);
        report.checks.push(`${screen}: 취소·실제 DB 저장 후 입력/포커스 복구`);
        await page.getByRole('button', { name: '비우기', exact: true }).click();
        await checkTyping(placeholder);
        await upload();
        await confirmSave();
        await checkTyping(placeholder);
        report.checks.push(`${screen}: 비우기·두 번째 파일 입력 후 계속 입력`);
    }

    await upload();
    // One invalid subject must remain editable while the other selected row saves.
    const importTable = page.locator('fieldset table');
    await importTable.locator('tbody tr').last().locator('select').last().selectOption('');
    await confirmSave();
    await page.getByRole('alert').filter({ hasText: '저장하지 못했습니다' }).waitFor();
    const retryRow = importTable.locator('tbody tr').last();
    assert.equal(await retryRow.locator('input[type="text"]').isEnabled(), true);
    await retryRow.locator('select').last().selectOption('관리유지비');
    await retryRow.locator('input[type="checkbox"]').check();
    await confirmSave();
    await checkTyping('적요');
    report.checks.push('부분 실패 행 수정·재입력');

    failAnalysis = true;
    await upload();
    await page.getByRole('alert').filter({ hasText: '검증용 분석 오류' }).waitFor();
    await checkTyping('적요');
    failAnalysis = false;
    await upload();
    await page.getByRole('button', { name: '선택 입력', exact: true }).waitFor();
    await page.locator('#yearSelect').selectOption('2025');
    await importTable.waitFor({ state: 'detached' });
    await checkTyping('적요');
    report.checks.push('분석 오류 복구·연도 변경 시 이전 분석 비우기');
    assert.deepEqual(pageErrors, []);
    report.checks.push('렌더러 런타임 오류 없음');
    if (process.env.ET_AM_SMOKE_REPORT) {
        fs.mkdirSync(path.dirname(process.env.ET_AM_SMOKE_REPORT), { recursive: true });
        fs.writeFileSync(process.env.ET_AM_SMOKE_REPORT, JSON.stringify(report, null, 2));
    }
    console.log(JSON.stringify(report, null, 2));
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    if (electron) await electron.close();
    assert.deepEqual(sources.map(hash), before, '원본 MDB가 변경되었습니다.');
    console.log('원본 MDB SHA256 변경 없음');
    // Retain the isolated databases for inspection; never delete a source database.
});
