const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildBankImportRows, parseBankStatementRows, importBankRows } = require('./bankImport');

const subjects = {
    income: { 일반: ['감사헌금', '십일조헌금', '기타헌금', '속회헌금'], 특별: ['건축헌금', '차량헌금', '음향개선헌금'] },
    spending: { 일반: ['관리유지비', '사무행정비', '문화사업비', '사회봉사비'], 특별: ['대출원금', '대출금 이자'] }
};
const transaction = (record, type = 'income', extra = {}) => ({
    id: record, record, memo: '', content: '', date: '2026-12-04', time: '12:00:00',
    direction: type, amount: 1000, deposit: type === 'income' ? 1000 : 0,
    withdrawal: type === 'spending' ? 1000 : 0, ...extra
});
const ledger = (title, subject, account = '일반', extra = {}) => ({ date: '2026-10-01', amount: 1000, title, subject, account, ...extra });
function suggest(tx, history = [], type = 'income', bank = '306-123-456') {
    return buildBankImportRows([tx], type, bank, subjects, { income: [], spending: [], [tx.direction]: history })[0];
}

test('헌금 규칙은 현재 예산에 등록된 특별 계정을 찾는다', () => {
    for (const [text, subject] of [['홍길동건축', '건축헌금'], ['홍길동차량', '차량헌금'], ['홍길동음향', '음향개선헌금']]) {
        const row = suggest(transaction(text));
        assert.equal(row.account, '특별');
        assert.equal(row.subject, subject);
        assert.equal(row.selected, true);
    }
});

test('다른 날짜의 정리된 장부를 기본 규칙보다 우선한다', () => {
    const row = suggest(transaction('하나로마트', 'spending'), [ledger('하나로마트', '사회봉사비')], 'spending');
    assert.equal(row.subject, '사회봉사비');
    assert.equal(row.selected, true);
    assert.match(row.reason, /기존 장부/);
});

test('개별적으로 정리한 목적 헌금의 분류를 유지한다', () => {
    const row = suggest(transaction('홍길동음향'), [ledger('홍길동(음향)', '기타헌금')]);
    assert.equal(row.account, '일반');
    assert.equal(row.subject, '기타헌금');
});

test('이름이 같아도 명시한 헌금 종류를 다른 과목 이력으로 바꾸지 않는다', () => {
    const row = suggest(transaction('홍길동십일조'), [ledger('홍길동(통장)', '감사헌금')]);
    assert.equal(row.subject, '십일조헌금');
});

test('별칭으로 정규화한 지출도 장부 과목을 추천한다', () => {
    const row = suggest(transaction('청양에너지', 'spending'), [ledger('차량 주유비', '관리유지비')], 'spending');
    assert.equal(row.subject, '관리유지비');
    assert.equal(row.selected, true);
});

test('동일 적요가 여러 과목에 있으면 자동 선택하지 않는다', () => {
    const row = suggest(transaction('금관마트', 'spending'), [ledger('금관마트', '관리유지비'), ledger('금관마트', '문화사업비')], 'spending');
    assert.equal(row.status, 'needs_review');
    assert.equal(row.selected, false);
});

test('알 수 없는 입출금을 고정 과목으로 자동 선택하지 않는다', () => {
    for (const type of ['income', 'spending']) {
        const row = suggest(transaction('새거래처', type), [], type);
        assert.equal(row.status, 'needs_review');
        assert.equal(row.selected, false);
    }
});

test('과거 장부에만 존재하고 현재 예산에서 삭제된 과목은 적용하지 않는다', () => {
    const row = suggest(transaction('새거래처', 'spending'), [ledger('새거래처', '폐지과목')], 'spending');
    assert.notEqual(row.subject, '폐지과목');
    assert.equal(row.selected, false);
});

test('같은 날짜/금액/과목이어도 다른 거래는 중복으로 제외하지 않는다', () => {
    const row = suggest(transaction('새거래처', 'spending'), [ledger('전혀다른거래', '관리유지비', '일반', { date: '2026-12-04' })], 'spending');
    assert.notEqual(row.status, 'skip');
});

test('동일 날짜/금액/내용은 기존 장부 과목으로 중복을 확인한다', () => {
    const row = suggest(transaction('하나로마트', 'spending'), [ledger('하나로마트', '사회봉사비', '일반', { date: '2026-12-04' })], 'spending');
    assert.equal(row.status, 'skip');
    assert.equal(row.subject, '사회봉사비');
});

test('모든 통장의 할인/이자는 지출 화면에서도 수입으로 추천한다', () => {
    for (const bank of ['301-123-456', '306-123-456', '351-123-456', '355-123-456', '999-123-456']) {
        for (const text of ['NH체크할인', '체크카드 할인', '체크 할인', '카드캐시백', '예금 이자', '결산이자']) {
            const row = suggest(transaction(text), [], 'spending', bank);
            assert.equal(row.targetType, 'income');
            assert.equal(row.subject, '기타헌금');
            assert.equal(row.status, 'ready');
        }
    }
});

test('내부이체와 수입 화면의 출금 제외를 유지한다', () => {
    assert.equal(suggest(transaction('만나교회'), [], 'spending', '355-123-456').status, 'skip');
    assert.equal(suggest(transaction('만나교회', 'spending'), [], 'spending').status, 'skip');
    assert.equal(suggest(transaction('청양에너지', 'spending')).status, 'skip');
});

test('지출 화면의 일반 입금/환급은 수입 계상 여부를 직접 확인한다', () => {
    const row = suggest(transaction('홍길동감사'), [ledger('홍길동(통장)', '감사헌금')], 'spending');
    assert.equal(row.targetType, 'income');
    assert.equal(row.selected, false);
    assert.equal(row.status, 'needs_review');
});

test('합계 입금은 이력이 있어도 확인 대상으로 남긴다', () => {
    const row = suggest(transaction('일반헌금'), [ledger('일반헌금', '감사헌금')], 'income', '355-123-456');
    assert.equal(row.status, 'needs_review');
});

test('통장 표시가 있는 기존 할인/이자도 중복으로 찾는다', () => {
    for (const title of ['예금이자(통장,355)', '355 이자(통장)']) {
        const row = suggest(transaction('예금이자'), [ledger(title, '기타헌금', '일반', { date: '2026-12-04' })], 'spending', '355-123-456');
        assert.equal(row.status, 'skip');
    }
    const otherBank = suggest(transaction('예금이자'), [ledger('예금이자(통장,301)', '기타헌금', '일반', { date: '2026-12-04' })], 'spending', '355-123-456');
    assert.notEqual(otherBank.status, 'skip');
});

function excelRow(n, content, incoming, outgoing, time = '09:23:41') {
    return { F1: n, F2: '2026/09/24', F3: outgoing, F4: incoming, F6: content, F9: time };
}

test('동일 시각 이자 원천세만 차감하여 세후 수입을 만든다', () => {
    const { transactions } = parseBankStatementRows([
        excelRow(1, '결산지방세', 0, 10), excelRow(2, '결산소득세', 0, 160),
        excelRow(3, '예금이자', 1156, 0), excelRow(4, '지방세', 0, 1000, '10:00:00')
    ]);
    assert.equal(transactions[2].amount, 986);
    assert.equal(transactions[2].withholding, 170);
    const rows = buildBankImportRows(transactions, 'spending', '355-123', subjects, { income: [], spending: [] });
    assert.equal(rows[0].status, 'skip');
    assert.equal(rows[1].status, 'skip');
    assert.equal(rows[3].status, 'needs_review');
});

test('같은 시각 이자가 여러 건이면 세금을 임의 연결하지 않는다', () => {
    const { transactions } = parseBankStatementRows([excelRow(1, '예금이자', 100, 0), excelRow(2, '예금이자', 200, 0), excelRow(3, '결산소득세', 0, 10)]);
    assert.equal(transactions[0].amount, 100);
    assert.equal(transactions[1].amount, 200);
    assert.equal(transactions[2].skipReason, undefined);
    const rows = buildBankImportRows(transactions, 'spending', '355-123', subjects, { income: [], spending: [] });
    assert.equal(rows[0].selected, false);
    assert.match(rows[0].reason, /세후 금액 확인/);
});

function mockConnection(failTitle = '') {
    const queries = [];
    return { queries,
        async query(sql) {
            if (/FROM 예산/.test(sql)) {
                const type = /'수입'/.test(sql) ? 'income' : 'spending';
                return Object.entries(subjects[type]).flatMap(([계정, items]) => items.map(과목 => ({ 계정, 과목 })));
            }
            return [];
        },
        async execute(sql) {
            if (failTitle && sql.includes(failTitle)) throw new Error('test write failure');
            queries.push(sql);
        }
    };
}
const input = (id, type = 'income', extra = {}) => ({ id, targetType: type, date: '2026-12-04', amount: 123, account: '일반', subject: type === 'income' ? '기타헌금' : '관리유지비', title: id, ...extra });

test('수입/지출 혼합 선택을 각 장부에 저장하고 중복을 막는다', async () => {
    const conn = mockConnection();
    const result = await importBankRows(conn, [input('할인'), input('주유', 'spending'), input('할인')], 'spending');
    assert.deepEqual(result.insertedByType, { income: 1, spending: 1 });
    assert.equal(result.results[2].status, 'duplicate');
    assert.match(conn.queries[0], /INSERT INTO 수입/);
    assert.match(conn.queries[1], /INSERT INTO 지출/);
});

test('잘못된 과목/날짜/금액/종류는 장부에 저장하지 않는다', async () => {
    const conn = mockConnection();
    const rows = [input('x', 'income', { subject: '관리유지비' }), input('y', 'income', { date: '2026-02-30' }), input('z', 'income', { amount: -1 }), input('w', 'other')];
    const result = await importBankRows(conn, rows, 'income');
    assert.equal(result.errors.length, 4);
    assert.equal(conn.queries.length, 0);
});

test('부분 저장 실패는 행별로 반환하여 실패한 행을 다시 입력할 수 있다', async () => {
    const conn = mockConnection('fail');
    const originalError = console.error;
    console.error = () => {};
    try {
        const result = await importBankRows(conn, [input('ok'), input('fail')], 'income');
        assert.equal(result.insertedCount, 1);
        assert.equal(result.results[1].status, 'error');
        assert.equal(result.errors[0].rowId, 'fail');
    } finally { console.error = originalError; }
});
