const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { unzipSync, strFromU8 } = require('fflate');
const { DOMParser } = require('@xmldom/xmldom');
const { buildSettlement, options, key } = require('./settlement');
const { renderDocx, printHtml } = require('./settlementDocument');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const income = (id, date, subject, amount, memo = '헌금', account = '일반') => ({id,날짜:date,계정:account,과목:subject,금액:amount,이름:memo});
const expense = (id, date, subject, amount, memo = '비용', account = '일반') => ({id,날짜:date,계정:account,과목:subject,금액:amount,적요:memo});
function fixture() {
    return {
        2025: { 수입:[income(1,'2025-12-07','주일헌금',100)], 지출:[expense(1,'2025-12-26','대출원금',40,'원금','특별')], 예산:[] },
        2026: { 수입:[income(1,'2026-01-01','전년도 이월금',50,'작년 이월','특별'),income(2,'2026-01-01','주일헌금',100,'25년12월결산'),income(3,'2026-02-08','주일헌금',200),income(4,'2026-03-01','기타헌금',10),income(5,'2026-03-02','기타헌금',-10)], 지출:[expense(1,'2026-01-01','대출원금',40,'25년12월결산','특별'),expense(2,'2026-03-01','음향개선비',80,'믹서','특별')], 예산:[{계정:'일반',수입지출:'수입',과목:'주일헌금',번호:1},{계정:'특별',수입지출:'지출',과목:'음향개선비',번호:1}] }
    };
}
test('fiscal range defaults, leap days and invalid ranges', () => {
    assert.deepEqual(options({opYear:2026}),{year:2026,start:'2025-12-01',end:'2026-11-30'});
    assert.throws(()=>options({opYear:'2026 OR 1=1'}));
    assert.throws(()=>options({opYear:2026,start:'2026-02-29',end:'2026-03-01'}));
    assert.throws(()=>options({opYear:2026,start:'2026-04-01',end:'2026-03-01'}));
    assert.equal(options({opYear:2024,start:'2024-02-29'}).start,'2024-02-29');
});
test('resolve December migrations once, retain carried allocation and exact source IDs', () => {
    const m = buildSettlement(fixture(),{opYear:2026});
    assert.deepEqual(m.totals,{opening:50,income:300,expense:120,receipts:350,closing:230});
    assert.equal(m.transactions.length,6);
    assert.equal(m.transactions.find(r=>r.date==='2025-12-07').sourceYear,2025);
    assert.equal(m.groups.find(g=>g.account==='특별').opening,50);
    assert.equal(m.canExport,true);
});
test('custom partial period derives opening from earlier movements and includes end date', () => {
    const m = buildSettlement(fixture(),{opYear:2026,start:'2026-03-01',end:'2026-03-01'});
    assert.deepEqual(m.totals,{opening:310,income:10,expense:80,receipts:320,closing:240});
    assert.equal(m.transactions.length,2);
});
test('Access-local date takes precedence over ADODB UTC serialization at boundaries', () => {
    const db=fixture();
    db[2025].수입[0].날짜='2025-11-30T15:00:00Z'; db[2025].수입[0].settlementDate='2025-12-01';
    const m=buildSettlement(db,{opYear:2026});
    assert.equal(m.totals.income,300);
    assert.equal(m.transactions.find(r=>r.sourceYear===2025&&r.type==='income').date,'2025-12-01');
});
test('missing individual December allows a whole month, blocks partial month and missing years', () => {
    const db = fixture(); delete db[2025];
    assert.equal(buildSettlement(db,{opYear:2026}).canExport,true);
    assert.equal(buildSettlement(db,{opYear:2026,start:'2025-12-10',end:'2026-11-30'}).canExport,false);
    assert.equal(buildSettlement(db,{opYear:2026,end:'2027-01-31'}).canExport,false);
});
test('changed migration blocks export and new categories/accounts are retained', () => {
    const db = fixture(); db[2025].수입[0].금액=101;
    const m = buildSettlement(db,{opYear:2026});
    assert.equal(m.canExport,false);
    db[2026].지출.push(expense(3,'2026-09-01','새 항목',15,'신규','별도'));
    assert.equal(buildSettlement(db,{opYear:2026}).groups.find(g=>g.account==='별도').expenseTotal,15);
});
test('DOCX keeps native package/styles, removes zero subjects and replaces every total', () => {
    const m = buildSettlement(fixture(),{opYear:2026});
    const noteKey = key('특별','expense','음향개선비');
    for (const kind of ['summary','detail']) {
        const result = unzipSync(renderDocx(m,kind,{[noteKey]:'믹서 <확인> & 마이크\n둘째 줄'}));
        const reference = unzipSync(fs.readFileSync(path.join(__dirname,`settlement/templates/${kind}.docx`)));
        assert.deepEqual(Object.keys(result).sort(),Object.keys(reference).sort());
        for (const name of Object.keys(reference).filter(n=>n!=='word/document.xml')) assert.deepEqual(result[name],reference[name],name);
        const xml = strFromU8(result['word/document.xml']);
        const doc = new DOMParser().parseFromString(xml,'application/xml');
        const texts = Array.from(doc.getElementsByTagNameNS(W,'t')).map(t=>t.textContent).join('');
        assert.ok(!texts.includes('기타헌금'));
        assert.ok(!texts.includes('217,304,086'));
        assert.ok(texts.includes('120'));
        assert.equal(doc.getElementsByTagNameNS(W,'sectPr').length,1);
        if(kind==='detail') assert.ok(texts.includes('믹서 <확인> & 마이크'));
        const html=printHtml(m,kind,{[noteKey]:'<script>alert(1)</script>'});
        assert.ok(!html.includes('<script>')); assert.ok(!html.includes('산불'));
    }
});
