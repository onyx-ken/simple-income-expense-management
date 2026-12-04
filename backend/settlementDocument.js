const fs = require('node:fs');
const path = require('node:path');
const { unzipSync, zipSync, strFromU8, strToU8 } = require('fflate');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { money } = require('./settlement');
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const children = (node, name) => Array.from(node.childNodes || []).filter(n => n.namespaceURI === W && n.localName === name);
const descendants = (node, name) => Array.from(node.getElementsByTagNameNS(W, name));
const textOf = node => descendants(node, 't').map(t => t.textContent).join('');
const dotted = date => date.split('-').map(Number).join('. ') + '.';
const accountLabel = name => name.endsWith('회계') ? name : `${name}회계`;
const nonzero = rows => rows.filter(r => r.amount !== 0);
function content(model, kind, notes = {}) {
    return {
        title: `${model.year}. 수입지출 결산보고${kind === 'detail' ? ' 세부항목' : ''}`,
        period: `(${dotted(model.start)} ~ ${dotted(model.end)})`,
        groups: model.groups.map(g => ({ ...g, label: accountLabel(g.account), income: nonzero(g.income),
            expense: nonzero(g.expense).map(r => ({ ...r, description: Object.hasOwn(notes, r.key) ? notes[r.key] : r.description })) }))
    };
}
function renderDocx(model, kind, notes = {}) {
    const report = content(model, kind, notes);
    const entries = unzipSync(fs.readFileSync(path.join(__dirname, 'settlement/templates', `${kind}.docx`)));
    const doc = new DOMParser().parseFromString(strFromU8(entries['word/document.xml']), 'application/xml');
    const element = name => doc.createElementNS(W, `w:${name}`);
    function setText(node, value) {
        const original = children(node, 'p')[0] || node;
        const p = original.cloneNode(true);
        const run = (descendants(p, 'r')[0] || element('r')).cloneNode(true);
        for (const child of Array.from(run.childNodes)) if (child.localName !== 'rPr') run.removeChild(child);
        for (const child of Array.from(p.childNodes)) if (child.localName !== 'pPr') p.removeChild(child);
        String(value).split('\n').forEach((line, i) => {
            if (i) run.appendChild(element('br'));
            const t = element('t'); t.setAttribute('xml:space', 'preserve'); t.appendChild(doc.createTextNode(line)); run.appendChild(t);
        });
        p.appendChild(run);
        if (node.localName === 'p') node.parentNode.replaceChild(p, node);
        else { for (const old of children(node, 'p')) node.removeChild(old); node.appendChild(p); }
    }
    const body = descendants(doc, 'body')[0];
    for (const p of children(body, 'p')) {
        const text = textOf(p);
        if (text.includes('수입지출 결산보고')) setText(p, report.title);
        else if (/\(\d{4}\./.test(text)) setText(p, report.period);
    }
    const table = children(body, 'tbl')[0];
    const prototypes = children(table, 'tr');
    for (const row of prototypes) table.removeChild(row);
    const clone = i => prototypes[i].cloneNode(true);
    function append(row, values, header = false) {
        const cells = children(row, 'tc');
        if (values) values.forEach((value, i) => { if (value !== null) setText(cells[i], value); });
        let pr = children(row, 'trPr')[0];
        if (!pr) { pr = element('trPr'); row.insertBefore(pr, row.firstChild); }
        // Summary row heights are part of the accepted one-page form. Allow
        // growth only for long labels; detailed descriptions may always grow.
        const detailText = String(values?.[2] || '');
        const detailUnits = [...detailText].reduce((n, c) => n + (/[^\x00-\xff]/.test(c) ? 1 : .55), 0);
        if ((kind === 'detail' && !header && values && (detailUnits > 85 || detailText.includes('\n'))) || (kind === 'summary' && values?.some(v => String(v || '').length > 22))) {
            for (const height of children(pr, 'trHeight')) height.setAttributeNS(W, 'w:hRule', 'atLeast');
        }
        if (header) pr.appendChild(element('tblHeader'));
        table.appendChild(row); return row;
    }
    function merge(cell, restart) {
        const pr = children(cell, 'tcPr')[0];
        for (const old of children(pr, 'vMerge')) pr.removeChild(old);
        const vm = element('vMerge'); if (restart) vm.setAttributeNS(W, 'w:val', 'restart'); pr.appendChild(vm);
    }
    if (kind === 'summary') {
        report.groups.forEach((g, groupIndex) => {
            let first = true;
            const add = (prototype, values) => {
                const row = clone(prototype), cell = children(row, 'tc')[0];
                merge(cell, first); setText(cell, first ? g.label.split('').join('\n') : ''); first = false;
                return append(row, [null, ...values], groupIndex === 0 && prototype < 2);
            };
            if (groupIndex === 0) { add(0, ['수  입  부', '지  출  부']); add(1, ['과    목', '금    액', '과    목', '금    액']); }
            for (let i = 0; i < Math.max(g.income.length, g.expense.length, 1); i++) {
                add(groupIndex === 0 ? Math.min(2 + i, 13) : Math.min(17 + i, 19), [g.income[i]?.subject || '', g.income[i] ? money(g.income[i].amount) : '', g.expense[i]?.subject || '', g.expense[i] ? money(g.expense[i].amount) : '']);
            }
            add(groupIndex === 0 ? 14 : 20, ['소    계', money(g.incomeTotal), '소    계', money(g.expenseTotal)]);
            add(groupIndex === 0 ? 15 : 21, [model.start === `${model.year - 1}-12-01` ? '전년도이월금' : '기초잔액', money(g.opening), `${g.label}잔액`, money(g.closing)]);
            add(groupIndex === 0 ? 16 : 22, ['합    계', money(g.receipts), '', '']);
        });
        [23, 24, 25].forEach(i => append(clone(i)));
        append(clone(26), ['', '수입총계', money(model.totals.receipts), '지출총계', money(model.totals.expense)]);
        append(clone(27), ['', '', '', '현재잔액', money(model.totals.closing)]);
    } else {
        append(clone(0), null, true); append(clone(1), null, true);
        for (const g of report.groups) {
            for (const row of g.expense) {
                // Retain each native subject row's height and run formatting when present.
                const index = prototypes.findIndex(p => textOf(children(p, 'tc')[0]) === row.subject);
                const native = clone(index >= 2 ? index : 2);
                // Long user descriptions can continue on another page.
                if (row.description.length > 600) for (const n of descendants(native, 'cantSplit')) n.parentNode.removeChild(n);
                append(native, [row.subject, money(row.amount), row.description]);
            }
            append(clone(13), ['소    계', money(g.expenseTotal), g.label]);
        }
        append(clone(18), ['합    계', money(model.totals.expense), `${dotted(model.end)}까지`]);
    }
    entries['word/document.xml'] = strToU8(new XMLSerializer().serializeToString(doc));
    return Buffer.from(zipSync(entries));
}
const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function printHtml(model, kind, notes = {}) {
    const report = content(model, kind, notes);
    let rows = '';
    const td = (text, cls = '', span = '') => `<td class="${cls}" ${span}>${escape(text)}</td>`;
    if (kind === 'summary') {
        rows = '<thead><tr><th></th><th colspan="2">수 입 부</th><th colspan="2">지 출 부</th></tr><tr><th></th><th>과 목</th><th>금 액</th><th>과 목</th><th>금 액</th></tr></thead><tbody>';
        for (const g of report.groups) {
            const count = Math.max(g.income.length, g.expense.length, 1);
            for (let i = 0; i < count; i++) rows += '<tr>' + (i === 0 ? td(g.label, 'vertical', `rowspan="${count + 3}"`) : '') + td(g.income[i]?.subject || '') + td(g.income[i] ? money(g.income[i].amount) : '', 'number') + td(g.expense[i]?.subject || '') + td(g.expense[i] ? money(g.expense[i].amount) : '', 'number') + '</tr>';
            rows += `<tr class="bold">${td('소 계')}${td(money(g.incomeTotal), 'number')}${td('소 계', 'red')}${td(money(g.expenseTotal), 'number red')}</tr>`;
            rows += `<tr class="green">${td(model.start === `${model.year - 1}-12-01` ? '전년도이월금' : '기초잔액')}${td(money(g.opening), 'number')}${td(g.label + '잔액')}${td(money(g.closing), 'number')}</tr>`;
            rows += `<tr class="blue bold">${td('합 계')}${td(money(g.receipts), 'number')}${td('')}${td('')}</tr>`;
        }
        rows += '<tr><td colspan="5">&nbsp;</td></tr>' + '<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>'.repeat(2);
        rows += `<tr class="bold">${td('')}${td('수입총계', 'blue')}${td(money(model.totals.receipts), 'number blue')}${td('지출총계', 'red')}${td(money(model.totals.expense), 'number red')}</tr>`;
        rows += `<tr class="bold">${td('')}${td('')}${td('')}${td('현재잔액')}${td(money(model.totals.closing), 'number')}</tr></tbody>`;
    } else {
        rows = '<thead><tr><th colspan="3">지 출 부</th></tr><tr><th>과 목</th><th>금 액</th><th>세 부 항 목</th></tr></thead><tbody>';
        for (const g of report.groups) {
            for (const row of g.expense) rows += `<tr>${td(row.subject)}${td(money(row.amount), 'number')}${td(row.description, 'description')}</tr>`;
            rows += `<tr class="bold">${td('소 계')}${td(money(g.expenseTotal), 'number')}${td(g.label, 'description')}</tr>`;
        }
        rows += `<tr class="bold">${td('합 계')}${td(money(model.totals.expense), 'number')}${td(dotted(model.end) + '까지', 'description')}</tr></tbody>`;
    }
    return `<!doctype html><html lang="ko"><head><meta charset="UTF-8"><title>${escape(report.title)}</title><style>
        @page {size:A4 portrait;margin:13.75mm ${kind === 'summary' ? '22.83' : '16.07'}mm 9.88mm} *{box-sizing:border-box} body{margin:0;color:#000;background:white;font:10pt '바탕',Batang,serif} h1{font: bold 16pt '맑은 고딕',sans-serif;text-align:center;margin:8pt 0 7pt} .period{text-align:center;font:11pt '맑은 고딕',sans-serif;margin:0 0 7pt} table{width:100%;border-collapse:collapse;table-layout:fixed} th,td{border:.6pt solid black;padding:3pt 2.5pt;text-align:center;min-height:22pt;line-height:1.35;overflow-wrap:anywhere} tr{break-inside:avoid} th{height:23pt} .number{text-align:right;white-space:nowrap}.description{text-align:left;white-space:pre-wrap}.vertical{writing-mode:vertical-rl;letter-spacing:2pt} .bold{font-weight:bold}.blue{color:blue}.red{color:red}.green{color:#009c00} thead{display:table-header-group} ${kind === 'summary' ? 'td{height:22pt}' : 'td{height:33pt;font-size:9.5pt}'}
        </style></head><body><h1>${escape(report.title)}</h1>${kind === 'summary' ? `<p class="period">${escape(report.period)}</p>` : ''}<table><colgroup>${(kind === 'summary' ? [6.6,25.7,20.8,26.3,20.6] : [19.9,17,63.1]).map(w => `<col style="width:${w}%">`).join('')}</colgroup>${rows}</table></body></html>`;
}
module.exports = { renderDocx, printHtml, content };
