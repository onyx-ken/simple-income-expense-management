const { bankIncomeKind, resolveBudgetAccount, suggestFromHistory, guessBankIncome, applyInterestWithholding } = require('./bankSuggestions');

// 공통 함수: 괄호 안의 문자열 추출 및 적요에서 제거
function processDescription(subject, description) {
    const regex = /\(([^)]+)\)/; // 괄호 안의 문자열 추출 정규식
    const match = subject.match(regex);

    if (match) {
        const keyword = match[1]; // 괄호 안의 문자열
        const keywordRegex = new RegExp(keyword, 'g'); // 해당 키워드 삭제용 정규식

        // 적요에서 해당 키워드를 제거하고 양쪽 공백 제거
        return description.replace(keywordRegex, '').trim();
    }
    return description; // 괄호가 없으면 기존 값 유지
}

function parseBankStatementRows(rows) {
    const headerIndex = rows.findIndex(row => Object.values(row).some(value => cleanCell(value).includes('거래일자')));
    const headerRow = headerIndex >= 0 ? rows[headerIndex] : {};
    const keys = {
        sequence: findColumnKey(headerRow, '구분') || 'F1',
        date: findColumnKey(headerRow, '거래일자') || 'F2',
        withdrawal: findColumnKey(headerRow, '출금금액') || 'F3',
        deposit: findColumnKey(headerRow, '입금금액') || 'F4',
        balance: findColumnKey(headerRow, '거래 후 잔액') || 'F5',
        content: findColumnKey(headerRow, '거래내용') || 'F6',
        record: findColumnKey(headerRow, '거래기록사항') || 'F7',
        branch: findColumnKey(headerRow, '거래점') || 'F8',
        time: findColumnKey(headerRow, '거래시간') || 'F9',
        memo: 'F10'
    };
    const accountNumber = findAccountNumber(rows);
    const sourceRows = headerIndex >= 0 ? rows.slice(headerIndex + 1) : rows;

    const transactions = sourceRows
        .map((row, index) => {
            const date = normalizeBankDate(row[keys.date]);
            const sequence = cleanCell(row[keys.sequence]);
            const withdrawal = parseWon(row[keys.withdrawal]);
            const deposit = parseWon(row[keys.deposit]);

            if (!date || (!withdrawal && !deposit)) {
                return null;
            }

            return {
                id: `${date}-${sequence || index + 1}-${withdrawal || deposit}`,
                rowNumber: index + 1,
                sequence,
                date,
                withdrawal,
                deposit,
                amount: deposit || withdrawal,
                direction: deposit > 0 ? 'income' : 'spending',
                balance: parseWon(row[keys.balance]),
                content: cleanCell(row[keys.content]),
                record: cleanCell(row[keys.record]),
                branch: cleanCell(row[keys.branch]),
                time: cleanCell(row[keys.time]),
                memo: cleanCell(row[keys.memo])
            };
        })
        .filter(Boolean);

    return { accountNumber, transactions: applyInterestWithholding(transactions) };
}

function findColumnKey(headerRow, label) {
    return Object.entries(headerRow).find(([, value]) => cleanCell(value).includes(label))?.[0];
}

function findAccountNumber(rows) {
    for (const row of rows) {
        for (const value of Object.values(row)) {
            const text = cleanCell(value);
            const match = text.match(/\d{3}-[\d-]+/);
            if (match) {
                return match[0];
            }
        }
    }
    return '';
}

async function fetchBudgetSubjects(connection, targetType) {
    const typeName = targetType === 'income' ? '수입' : '지출';
    const rows = await connection.query(`
        SELECT 계정, 과목
        FROM 예산
        WHERE 수입지출 = '${typeName}'
        AND 과목 IS NOT NULL
        ORDER BY 계정, 번호, id
    `);

    return rows.reduce((acc, row) => {
        if (!row.계정 || !row.과목) {
            return acc;
        }

        if (!acc[row.계정]) {
            acc[row.계정] = [];
        }
        acc[row.계정].push(row.과목);
        return acc;
    }, {});
}

async function fetchExistingLedgerRows(connection, targetType) {
    const tableName = targetType === 'income' ? '수입' : '지출';
    const titleField = targetType === 'income' ? '이름' : '적요';
    const rows = await connection.query(`
        SELECT 날짜, 계정, 과목, ${titleField} AS 제목, 금액
        FROM ${tableName}
    `);

    return rows.map(row => ({
        date: normalizeDbDate(row.날짜),
        account: cleanCell(row.계정),
        subject: cleanCell(row.과목),
        title: cleanCell(row.제목),
        amount: Number(row.금액) || 0
    }));
}

function buildBankImportRows(transactions, targetType, accountNumber, subjectsByType, existingByType) {
    return transactions.map(transaction => {
        const rowType = transaction.direction;
        const row = buildBankImportRow(transaction, targetType, accountNumber, subjectsByType[rowType], existingByType[rowType]);
        return {
            ...row,
            targetType: rowType,
            selected: row.status === 'ready'
        };
    });
}

function buildBankImportRow(transaction, targetType, accountNumber, budgetSubjects, existingRows) {
    const raw = {
        accountNumber,
        sequence: transaction.sequence,
        withdrawal: transaction.withdrawal,
        deposit: transaction.deposit,
        balance: transaction.balance,
        content: transaction.content,
        record: transaction.record,
        branch: transaction.branch,
        time: transaction.time,
        memo: transaction.memo,
        grossAmount: transaction.grossAmount,
        withholding: transaction.withholding
    };

    if (transaction.skipReason || (targetType === 'income' && transaction.direction !== 'income')) {
        return {
            id: transaction.id,
            status: 'skip',
            reason: transaction.skipReason || '출금 거래라 수입 입력에서 제외',
            date: transaction.date,
            account: '',
            subject: '',
            title: transaction.record || transaction.content,
            amount: transaction.amount,
            raw
        };
    }

    const transferReason = getInternalTransferReason(transaction, accountNumber);
    if (transferReason) {
        return {
            id: transaction.id,
            status: 'skip',
            reason: transferReason,
            date: transaction.date,
            account: '',
            subject: '',
            title: transaction.record || transaction.content,
            amount: transaction.amount,
            raw
        };
    }

    const guessed = resolveBudgetAccount(transaction.direction === 'income'
        ? guessBankIncome(transaction, budgetSubjects) || guessIncomeRow(transaction, accountNumber)
        : guessSpendingRow(transaction), budgetSubjects);

    const matchedExisting = findSimilarExistingRow(transaction, guessed, existingRows, accountNumber);
    const row = matchedExisting
        ? {
            ...guessed,
            account: matchedExisting.account,
            subject: matchedExisting.subject,
            title: matchedExisting.title,
            reason: '기존 입력과 같은 날짜/금액/내용'
        }
        : suggestFromHistory(transaction, guessed, existingRows, budgetSubjects);

    row.date = transaction.date;
    row.amount = transaction.amount;
    row.raw = raw;
    row.id = transaction.id;
    if (transaction.reviewReason) {
        row.status = 'needs_review';
        row.reason = transaction.reviewReason;
    }
    if (targetType === 'spending' && transaction.direction === 'income'
        && !bankIncomeKind(buildTransactionText(transaction))) {
        row.status = 'needs_review';
        row.reason = '입금 거래입니다. 이체/환급 여부와 수입 계정/과목을 확인해 주세요.';
    }
    if (transaction.withholding) {
        row.reason = `${row.reason || '예금이자'} · 세전 ${transaction.grossAmount}원 - 원천세 ${transaction.withholding}원`;
    }

    if (!isBudgetSubject(row.account, row.subject, budgetSubjects)) {
        row.status = 'needs_review';
        row.reason = '예산에 없는 계정/과목이라 선택 필요';
    }

    if (findExactExistingRow(row, existingRows)) {
        row.status = 'skip';
        row.reason = '이미 입력된 거래';
    }

    return row;
}

function guessIncomeRow(transaction, accountNumber) {
    const fullText = buildTransactionText(transaction);
    const record = transaction.record || transaction.memo || transaction.content;
    const isAccount355 = String(accountNumber).startsWith('355');
    let account = '일반';
    let subject = '감사헌금';
    let status = 'needs_review';
    let reason = '기존 장부와 일치하는 내역이 없어 과목 확인 필요';
    let ruleMatched = true;

    if (includesAny(fullText, ['건축헌금', '건축'])) {
        account = '건축';
        subject = '건축헌금';
    } else if (includesAny(fullText, ['신년'])) {
        subject = '신년감사헌금';
    } else if (includesAny(fullText, ['부활', '부활주일', '부활감사'])) {
        subject = '부활절헌금';
    } else if (includesAny(fullText, ['맥추'])) {
        subject = '맥추감사헌금';
    } else if (includesAny(fullText, ['추수'])) {
        subject = '추수감사헌금';
    } else if (includesAny(fullText, ['성탄'])) {
        subject = '성탄감사헌금';
    } else if (includesAny(fullText, ['음향', '앰프'])) {
        subject = '음향개선헌금';
    } else if (includesAny(fullText, ['차량'])) {
        subject = '차량헌금';
    } else if (includesAny(fullText, ['선교'])) {
        subject = '선교헌금';
    } else if (includesAny(fullText, ['십일조']) || /십\s*$/.test(record)) {
        subject = '십일조헌금';
    } else if (includesAny(fullText, ['속회'])) {
        subject = '속회헌금';
    } else if (includesAny(fullText, ['주일헌금'])) {
        subject = '주일헌금';
    } else if (includesAny(fullText, ['겨울캠프', '캠프후원'])) {
        subject = '교회학교헌금';
    } else if (includesAny(fullText, ['반찬나눔'])) {
        subject = '기타헌금';
    } else if (includesAny(fullText, ['감사'])) {
        subject = '감사헌금';
    } else {
        ruleMatched = false;
    }

    if (ruleMatched) { status = 'ready'; reason = '거래 내용의 헌금 종류 적용'; }

    if (isAccount355) {
        status = 'needs_review';
        reason = '355 계좌 입금은 헌금 합계 또는 환급일 수 있어 확인 필요';
    }

    if (isAccount355 && includesAny(fullText, ['일반헌금'])) {
        subject = '주일헌금';
        status = 'needs_review';
        reason = '통장에는 일반헌금 합계로 표시되어 과목 확인 필요';
    }

    const title = makeIncomeTitle(record, subject);
    return { account, subject, title, status, reason, ruleMatched, reviewRequired: isAccount355 };
}

function guessSpendingRow(transaction) {
    const fullText = buildTransactionText(transaction);
    let account = '일반';
    let subject = '관리유지비';
    let status = 'needs_review';
    let reason = '기존 장부와 일치하는 내역이 없어 과목 확인 필요';

    if (includesAny(fullText, ['대출원금'])) {
        account = '건축';
        subject = '대출원금';
    } else if (includesAny(fullText, ['대출금 이자', '대출이자'])) {
        account = '건축';
        subject = '대출금 이자';
    } else if (includesAny(fullText, ['퇴직적립'])) {
        subject = '퇴직적립금';
    } else if (includesAny(fullText, ['사회보험'])) {
        subject = '사회보험료';
    } else if (includesAny(fullText, ['선교비'])) {
        subject = '선교사업비';
    } else if (includesAny(fullText, ['부담금'])) {
        subject = '부담금';
    } else if (includesAny(fullText, ['연회등록', '등록비', '부목사 연회', '성경선물', '사무용품', '문구', '종이컵', '임명장', '우편', '헌금봉투'])) {
        subject = '사무행정비';
    } else if (includesAny(fullText, ['식대', '식사', '마트', '송편', '전도', '꽃', '심방', '병원', '장례', '조의금', '부활절계란', '사탕', '금관유통', '초청', '협찬'])) {
        subject = '문화사업비';
    }

    // Rules provide a suggestion; only the maintained ledger can auto-select it.

    if (includesAny(fullText, ['헌금']) && !includesAny(fullText, ['헌금봉투', '헌금꽂이'])) {
        status = 'needs_review';
        reason = '헌금 관련 출금이라 지출 여부 확인 필요';
    }

    return {
        account,
        subject,
        title: makeSpendingTitle(transaction),
        status,
        reason,
        reviewRequired: includesAny(fullText, ['헌금']) && !includesAny(fullText, ['헌금봉투', '헌금꽂이'])
    };
}

function makeIncomeTitle(record, subject) {
    let title = cleanCell(record) || '통장입금';
    title = title.replace(/[\/_-]+/g, ' ');

    const removableWords = [
        subject,
        '헌금',
        '십일조',
        '십',
        '건축',
        '선교',
        '신년',
        '감사',
        '부활주일',
        '부활감사',
        '부활',
        '맥추',
        '추수',
        '성탄',
        '음향개선',
        '음향기기',
        '음향',
        '앰프목적',
        '앰프개선',
        '앰프',
        '차량구입',
        '차량',
        '주일'
    ];

    for (const word of removableWords) {
        if (word) {
            title = title.replace(new RegExp(escapeRegExp(word), 'g'), '');
        }
    }

    title = normalizeKnownName(title.trim()) || cleanCell(record) || '통장입금';

    if (!includesAny(title, ['통장', '이자', '할인', '헌금'])) {
        title = `${title}(통장)`;
    }

    return title;
}

function makeSpendingTitle(transaction) {
    const text = buildTransactionText(transaction);
    const record = transaction.record || transaction.memo || transaction.content || '통장출금';

    if (includesAny(text, ['청양에너지', '충전소', '주유소', 'LPG'])) return '차량 주유비';
    if (includesAny(text, ['대영철물', '예림철물', '철물건재'])) return '철물';
    if (includesAny(text, ['사무용가구', '가구리퍼'])) return '사무용가구';
    if (includesAny(text, ['KB손', '보험료'])) return '보험료';
    if (includesAny(text, ['강내농업협동조합하나로마트', '하나로마트'])) return '하나로마트';
    if (includesAny(text, ['모싯잎송편'])) return '모싯잎송편';
    if (includesAny(text, ['금관유통'])) return '금관마트';
    if (includesAny(text, ['전도용사탕', '전도용품'])) return '전도용품';
    if (includesAny(text, ['6구 스위치'])) return '6구 스위치';
    if (includesAny(text, ['소화기'])) return '소화기2개,폐기물스티커';
    if (includesAny(text, ['전기요금'])) return '전기요금';
    if (includesAny(text, ['수도'])) return '수도료';
    if (includesAny(text, ['전화', 'KT'])) return '전화요금';
    if (includesAny(text, ['퇴직적립'])) return '퇴직적립금';
    if (includesAny(text, ['사회보험'])) return '담임목사 사회보험료';
    if (includesAny(text, ['선교비'])) return record.replace(/([가-힣]{2,4})선교비/g, '$1 선교비').trim();
    if (includesAny(text, ['주일식'])) return '주일 식대 지원';

    return record.trim();
}

function getInternalTransferReason(transaction, accountNumber) {
    const fullText = buildTransactionText(transaction);
    const account = String(accountNumber);

    if (account.startsWith('306') && transaction.withdrawal > 0 && includesAny(fullText, ['만나교회'])) {
        return '306 계좌에서 355 계좌로 옮긴 내부 이체';
    }

    if (account.startsWith('355') && transaction.deposit > 0 && includesAny(fullText, ['기독교대한감리회만나', '만나교회'])) {
        return '306 계좌에서 355 계좌로 들어온 내부 이체';
    }

    return '';
}

function findSimilarExistingRow(transaction, guessed, existingRows, accountNumber) {
    const rawTitle = targetTitleKey(transaction.record || transaction.memo || transaction.content);
    const candidates = existingRows.filter(row => row.date === transaction.date && row.amount === transaction.amount);

    if (rawTitle) {
        const titleMatches = candidates.filter(row => {
            const dbTitle = targetTitleKey(row.title);
            const guessedTitle = targetTitleKey(guessed.title);
            const kind = transaction.direction === 'income' && bankIncomeKind(buildTransactionText(transaction));
            const bankTag = row.title.match(/(?:통장[,\s]*(\d{3})|^(\d{3})\s*이자)/);
            if (bankTag && !String(accountNumber).startsWith(bankTag[1] || bankTag[2])) return false;
            return dbTitle && (dbTitle === rawTitle
                || (dbTitle === guessedTitle && (!guessed.ruleMatched || row.subject === guessed.subject))
                || (kind && bankIncomeKind(row.title) === kind));
        });

        if (titleMatches.length === 1) {
            return titleMatches[0];
        }
    }

    return null;
}

function findExactExistingRow(row, existingRows) {
    return existingRows.find(existing => (
        existing.date === row.date
        && existing.amount === Number(row.amount)
        && existing.account === cleanCell(row.account)
        && existing.subject === cleanCell(row.subject)
        && targetTitleKey(existing.title) === targetTitleKey(row.title)
    ));
}

function normalizeImportRow(row) {
    const date = normalizeBankDate(row?.date);
    const amount = parseWon(row?.amount);
    const account = cleanCell(row?.account);
    const subject = cleanCell(row?.subject);
    const title = cleanCell(row?.title);

    if (!date || amount <= 0 || !account || !subject || !title) {
        return null;
    }

    return { date, amount, account, subject, title };
}

function buildLedgerInsertQuery(row, targetType) {
    if (targetType === 'income') {
        return `
            INSERT INTO 수입 (계정, 과목, 이름, 금액, 날짜)
            VALUES ('${escapeSql(row.account)}', '${escapeSql(row.subject)}', '${escapeSql(row.title)}', ${row.amount}, #${row.date}#)
        `;
    }

    const processedDescription = processDescription(row.subject, row.title);
    return `
        INSERT INTO 지출 (계정, 과목, 적요, 금액, 날짜)
        VALUES ('${escapeSql(row.account)}', '${escapeSql(row.subject)}', '${escapeSql(processedDescription)}', ${row.amount}, #${row.date}#)
    `;
}

function isBudgetSubject(account, subject, budgetSubjects) {
    return Array.isArray(budgetSubjects[account]) && budgetSubjects[account].includes(subject);
}

function buildTransactionText(transaction) {
    return [transaction.content, transaction.record, transaction.memo, transaction.branch]
        .map(cleanCell)
        .filter(Boolean)
        .join(' ');
}

function normalizeBankDate(value) {
    if (!value) return '';
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().split('T')[0];
    }

    const text = cleanCell(value);
    const match = text.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
    if (!match) return '';

    const [, year, month, day] = match;
    const calendarDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (calendarDate.getUTCFullYear() !== Number(year) || calendarDate.getUTCMonth() !== Number(month) - 1 || calendarDate.getUTCDate() !== Number(day)) return '';
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

function normalizeDbDate(value) {
    if (!value) return '';
    const date = new Date(value);

    if (!Number.isNaN(date.getTime())) {
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().split('T')[0];
    }

    return normalizeBankDate(value);
}

function parseWon(value) {
    if (value === null || value === undefined || value === '') return 0;
    const number = Number(String(value).replace(/[^\d.-]/g, ''));
    return Number.isFinite(number) ? Math.round(number) : 0;
}

function cleanCell(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/\s+/g, ' ').trim();
}

function includesAny(text, words) {
    return words.some(word => cleanCell(text).includes(word));
}

function targetTitleKey(value) {
    return cleanCell(value)
        .replace(/\(통장\)/g, '')
        .replace(/[()\s/_-]/g, '')
        .replace(/헌금/g, '')
        .trim();
}

function normalizeKnownName(value) {
    const normalized = cleanCell(value);
    const compact = normalized.replace(/\s+/g, '');
    const knownNames = {
        허희정신승도: '신승도 허희정',
        신승도허희정: '신승도 허희정',
        박현민이영미: '박현민 이영미',
        남택주이기자: '남택주 이기자',
        문헌주이예은: '문헌주 이예은'
    };

    return knownNames[compact] || normalized;
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeSql(value) {
    return cleanCell(value).replace(/'/g, "''");
}

async function importBankRows(connection, rows, defaultType) {
    const types = ['income', 'spending'];
    const contexts = Object.fromEntries(await Promise.all(types.map(async type => [type, {
        subjects: await fetchBudgetSubjects(connection, type),
        existing: await fetchExistingLedgerRows(connection, type)
    }])));
    const results = [];
    const insertedByType = { income: 0, spending: 0 };
    for (const row of rows) {
        const type = row?.targetType || defaultType;
        const normalized = normalizeImportRow(row);
        const outcome = { rowId: row?.id, targetType: type };
        if (!types.includes(type) || !normalized) {
            results.push({ ...outcome, status: 'error', message: '날짜, 양수 금액, 계정, 과목, 내용을 확인해 주세요.' });
            continue;
        }
        if (!isBudgetSubject(normalized.account, normalized.subject, contexts[type].subjects)) {
            results.push({ ...outcome, status: 'error', message: '선택한 수입/지출 종류에 등록되지 않은 계정/과목입니다.' });
            continue;
        }
        if (type === 'spending') normalized.title = processDescription(normalized.subject, normalized.title);
        if (findExactExistingRow(normalized, contexts[type].existing)) {
            results.push({ ...outcome, status: 'duplicate' });
            continue;
        }
        try {
            await connection.execute(buildLedgerInsertQuery(normalized, type));
            contexts[type].existing.push(normalized);
            insertedByType[type] += 1;
            results.push({ ...outcome, status: 'inserted' });
        } catch (error) {
            results.push({ ...outcome, status: 'error', message: '저장에 실패했습니다. 값을 확인한 후 다시 입력해 주세요.' });
            console.error('통장 거래 저장 오류:', error);
        }
    }
    const insertedCount = insertedByType.income + insertedByType.spending;
    const errors = results.filter(row => row.status === 'error');
    return { insertedCount, insertedByType, skippedCount: rows.length - insertedCount, errors, results };
}

module.exports = { parseBankStatementRows, fetchBudgetSubjects, fetchExistingLedgerRows, buildBankImportRows, importBankRows, cleanCell, escapeSql, processDescription };
