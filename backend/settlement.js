// Fiscal reports are read-only. Carried balances and monthly migrations are
// resolved separately so they cannot become ordinary income or be counted twice.
const sum = rows => rows.reduce((n, row) => n + row.amount, 0);
const key = (...parts) => JSON.stringify(parts);
const fiscalStart = year => `${year - 1}-12-01`;
const money = n => n.toLocaleString('ko-KR');
function date(value) {
    const text = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) !== text) throw new Error('올바른 날짜를 선택하세요.');
    return text;
}
function options(input) {
    const year = Number(input.opYear);
    if (!Number.isInteger(year) || year < 1901 || year > 2199) throw new Error('작업연도를 확인하세요.');
    const start = date(input.start || fiscalStart(year));
    const end = date(input.end || `${year}-11-30`);
    if (start > end) throw new Error('시작일은 종료일보다 늦을 수 없습니다.');
    if (Number(end.slice(0, 4)) - Number(start.slice(0, 4)) > 10) throw new Error('조회 기간은 10년 이내로 선택하세요.');
    return { year, start, end };
}
function normalize(row, year, type) {
    const amount = Number(row.금액);
    if (!Number.isSafeInteger(amount)) throw new Error(`${year}년 ${type === 'income' ? '수입' : '지출'} ID ${row.id}: 원 단위 금액을 확인하세요.`);
    const rawDate = date(String(row.settlementDate || row.날짜).slice(0, 10));
    return { key: key(year, type, row.id), sourceYear: year, id: row.id, type,
        date: rawDate, storedDate: rawDate, account: String(row.계정 || '').trim(), subject: String(row.과목 || '').trim(),
        memo: String(row.이름 ?? row.적요 ?? '').trim(), amount, granularity: 'transaction' };
}
function aggregate(rows) {
    const grouped = new Map();
    for (const row of rows) {
        const k = key(row.type, row.account, row.subject);
        grouped.set(k, (grouped.get(k) || 0) + row.amount);
    }
    return grouped;
}
function sameTotals(a, b) {
    const x = aggregate(a), y = aggregate(b);
    return [...new Set([...x.keys(), ...y.keys()])].every(k => (x.get(k) || 0) === (y.get(k) || 0));
}
function describe(rows) {
    const memos = new Map();
    for (const row of rows) memos.set(row.memo || '적요 없음', (memos.get(row.memo || '적요 없음') || 0) + row.amount);
    const ordered = [...memos].sort((a, b) => b[1] - a[1]);
    return ordered.slice(0, 3).map(([memo, amount]) => `${memo} ${money(amount)}원`).join(', ') + (ordered.length > 3 ? ` 외 ${ordered.length - 3}종` : '') + ` (총 ${rows.length}건).`;
}
function buildSettlement(databases, input, fingerprint = '') {
    const { year, start, end } = options(input);
    const years = Object.keys(databases).map(Number).sort((a, b) => a - b);
    if (!databases[year]) throw new Error(`${year}년 회계 자료가 없습니다.`);
    const all = [], carries = [], migrations = new Map(), checks = [];
    const check = (id, status, title, detail) => checks.push({ id, status, title, detail });
    for (const sourceYear of years) {
        for (const [table, type] of [['수입', 'income'], ['지출', 'expense']]) for (const raw of databases[sourceYear][table]) {
            const row = normalize(raw, sourceYear, type);
            if (type === 'income' && row.subject.replace(/\s/g, '') === '전년도이월금') {
                carries.push({ ...row, date: fiscalStart(sourceYear) });
                continue;
            }
            const match = row.memo.match(/^(\d{2}|\d{4})년\s*(\d{1,2})월\s*결산$/);
            if (match) {
                const mYear = match[1].length === 2 ? 2000 + Number(match[1]) : Number(match[1]);
                const month = `${mYear}-${match[2].padStart(2, '0')}`;
                date(`${month}-01`);
                const k = key(sourceYear, month);
                if (!migrations.has(k)) migrations.set(k, { sourceYear, month, rows: [] });
                migrations.get(k).rows.push({ ...row, date: `${month}-01`, granularity: 'month' });
            } else all.push(row);
        }
    }
    const anchorDates = [...new Set(carries.map(r => r.date))].filter(d => d <= start).sort();
    const anchor = anchorDates.at(-1);
    if (!anchor) throw new Error('선택한 시작일 이전의 이월 자료가 없습니다. 시작일 또는 회계 자료를 확인하세요.');
    const openingRows = carries.filter(r => r.date === anchor);
    const monthEnd = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const covered = new Set();
    for (const { sourceYear, month, rows } of migrations.values()) {
        if (monthEnd(month) < anchor || `${month}-01` > end) continue;
        const detailedYear = Number(month.slice(0, 4));
        const detail = all.filter(r => r.sourceYear === detailedYear && r.date.startsWith(month));
        if (databases[detailedYear] && detailedYear !== sourceYear) {
            const equal = sameTotals(rows, detail);
            check(`migration-${sourceYear}-${month}`, equal ? 'pass' : 'error', `${month} 이관 내역 대조`, equal ? '전년도 개별 거래와 이관 월합계가 과목별로 일치합니다. 개별 거래만 한 번 반영했습니다.' : '전년도 개별 거래와 이관 월합계가 다릅니다. 원장을 확인한 후 다시 조회하세요.');
        } else {
            covered.add(month);
            all.push(...rows);
            const partial = (start > `${month}-01` && start <= monthEnd(month)) || (end >= `${month}-01` && end < monthEnd(month));
            check(`migration-${sourceYear}-${month}`, partial ? 'error' : 'info', `${month} 월합계 자료`, partial ? '개별 거래 원장이 없어 월 중간을 나누어 계산할 수 없습니다. 해당 연도 원장을 추가하세요.' : '이관 월합계를 사용했습니다. 이 달의 개별 거래는 확인할 수 없습니다.');
        }
    }
    const cursor = new Date(`${anchor}T00:00:00Z`);
    const missing = [];
    while (cursor.toISOString().slice(0, 10) <= end) {
        const month = cursor.toISOString().slice(0, 7);
        if (!databases[Number(month.slice(0, 4))] && !covered.has(month)) missing.push(month);
        cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    check('coverage', missing.length ? 'error' : 'pass', '기간별 자료 연결', missing.length ? `원장이 없는 달: ${missing.join(', ')}. 이월 및 잔액을 확정할 수 없습니다.` : `${anchor}부터 ${end}까지 원장을 연결했습니다.`);
    const before = all.filter(r => r.date >= anchor && r.date < start);
    const transactions = all.filter(r => r.date >= start && r.date <= end).sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
    const budgets = databases[year].예산;
    const names = [...new Set(['일반', '특별', ...openingRows.map(r => r.account), ...before.map(r => r.account), ...transactions.map(r => r.account)])];
    const groups = names.map(account => {
        const opening = sum(openingRows.filter(r => r.account === account)) + sum(before.filter(r => r.account === account && r.type === 'income')) - sum(before.filter(r => r.account === account && r.type === 'expense'));
        const categories = type => {
            const rows = transactions.filter(r => r.account === account && r.type === type);
            const subjects = [...new Set(rows.map(r => r.subject))];
            const order = s => Number(budgets.find(b => b.계정 === account && b.수입지출 === (type === 'income' ? '수입' : '지출') && b.과목 === s)?.번호 ?? 9999);
            return subjects.sort((a, b) => order(a) - order(b) || a.localeCompare(b, 'ko')).map(subject => {
                const entries = rows.filter(r => r.subject === subject);
                return { key: key(account, type, subject), account, type, subject, amount: sum(entries), count: entries.length, description: type === 'expense' ? describe(entries) : '' };
            });
        };
        const income = categories('income'), expense = categories('expense');
        const incomeTotal = sum(income), expenseTotal = sum(expense);
        return { account, opening, income, expense, incomeTotal, expenseTotal, receipts: opening + incomeTotal, closing: opening + incomeTotal - expenseTotal };
    });
    const totals = { opening: groups.reduce((s, g) => s + g.opening, 0), income: sum(transactions.filter(r => r.type === 'income')), expense: sum(transactions.filter(r => r.type === 'expense')) };
    totals.receipts = totals.opening + totals.income;
    totals.closing = totals.receipts - totals.expense;
    if (!Object.values(totals).every(Number.isSafeInteger)) throw new Error('합계가 원 단위 안전 계산 범위를 초과했습니다.');
    check('equation', groups.reduce((s, g) => s + g.closing, 0) === totals.closing ? 'pass' : 'error', '잔액 계산', `${money(totals.opening)} + ${money(totals.income)} − ${money(totals.expense)} = ${money(totals.closing)}원`);
    const unknown = transactions.filter(r => !budgets.some(b => b.계정 === r.account && b.과목 === r.subject && b.수입지출 === (r.type === 'income' ? '수입' : '지출')));
    check('subjects', unknown.length ? 'info' : 'pass', '과목 등록 확인', unknown.length ? `등록 목록에 없는 과목의 거래 ${unknown.length}건도 합계에 포함했습니다.` : '모든 거래의 과목이 등록되어 있습니다.');
    const duplicates = new Map();
    for (const row of transactions) {
        const k = key(row.date, row.type, row.account, row.subject, row.memo, row.amount);
        if (!duplicates.has(k)) duplicates.set(k, []);
        duplicates.get(k).push(row.key);
    }
    const duplicateKeys = [...duplicates.values()].filter(a => a.length > 1).flat();
    check('duplicates', duplicateKeys.length ? 'info' : 'pass', '동일 내용 거래 확인', duplicateKeys.length ? `날짜·과목·이름/적요·금액이 같은 거래 ${duplicateKeys.length}건이 있습니다. 검증 목록에서 확인하세요. 자동으로 제외하지 않았습니다.` : '동일 내용의 거래가 없습니다.');
    const negativeKeys = transactions.filter(r => r.amount < 0).map(r => r.key);
    check('negative', negativeKeys.length ? 'info' : 'pass', '음수 거래 확인', negativeKeys.length ? `음수 거래 ${negativeKeys.length}건을 부호 그대로 반영했습니다.` : '음수 거래가 없습니다.');
    check('opening', 'info', '기초잔액 기준', `${anchor} 이월 ${money(sum(openingRows))}원에 시작일 전 증감을 반영했습니다. 회계별 이월 배분은 원장 기준입니다.`);
    return { year, start, end, anchor, totals, groups, transactions, openingRows, before,
        checks, duplicateKeys, negativeKeys, unknownKeys: unknown.map(r => r.key),
        availableYears: years, canExport: !checks.some(c => c.status === 'error'), fingerprint,
        generatedAt: new Date().toISOString() };
}
module.exports = { buildSettlement, options, describe, date, key, money };
