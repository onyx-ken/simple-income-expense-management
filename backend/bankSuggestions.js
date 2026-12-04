// Suggestions are rebuilt from the selected year's current ledger on every analysis.
const compact = value => String(value || '').replace(/[\s()（）,._/\-]/g, '').replace(/통장/g, '');

function bankIncomeKind(value) {
    const text = compact(value);
    if (/예금이자|결산이자|입금이자|^이자$|^\d+이자$/.test(text)) return 'interest';
    if (/(?:체크(?:카드)?|카드).*할인|체크할인|캐시백|캐쉬백/.test(text)) return 'discount';
    return '';
}

function resolveBudgetAccount(guessed, budgetSubjects) {
    if (budgetSubjects[guessed.account]?.includes(guessed.subject)) return guessed;
    const accounts = Object.keys(budgetSubjects).filter(account => budgetSubjects[account].includes(guessed.subject));
    return accounts.length === 1 ? { ...guessed, account: accounts[0] } : guessed;
}

function suggestFromHistory(transaction, guessed, existingRows, budgetSubjects) {
    const text = [transaction.record, transaction.memo, transaction.content].join(' ');
    const kind = transaction.direction === 'income' ? bankIncomeKind(text) : '';
    const validRows = existingRows.filter(row => budgetSubjects[row.account]?.includes(row.subject));
    const rawKeys = [transaction.record, transaction.memo, transaction.content].map(compact).filter(key => key.length >= 2);
    let matches = kind
        ? validRows.filter(row => bankIncomeKind(row.title) === kind)
        : validRows.filter(row => rawKeys.includes(compact(row.title)));

    if (!matches.length && !kind) {
        // A bank-specific merchant alias (e.g. a filling station -> 차량 주유비)
        // or a donor name stripped of an explicit offering suffix.
        const guessedKey = compact(guessed.title);
        matches = validRows.filter(row => compact(row.title) === guessedKey);
        if (transaction.direction === 'income' && guessed.ruleMatched) {
            matches = matches.filter(row => row.subject === guessed.subject);
        }
    }

    // A bare donor name must not override an explicit offering instruction.
    if (!kind && transaction.direction === 'income' && guessed.ruleMatched
        && rawKeys.includes(compact(guessed.title))) {
        matches = matches.filter(row => row.subject === guessed.subject);
    }

    const categories = new Map();
    for (const row of matches) categories.set(`${row.account}\0${row.subject}`, row);
    if (categories.size === 1) {
        const match = categories.values().next().value;
        return { ...guessed, account: match.account, subject: match.subject,
            status: guessed.reviewRequired ? 'needs_review' : 'ready',
            reason: `기존 장부 ${matches.length}건의 계정/과목 적용${guessed.reviewRequired ? ' · ' + guessed.reason : ''}` };
    }
    if (categories.size > 1) {
        return { ...guessed, status: 'needs_review', reason: '같은 이름/적요가 기존 장부의 여러 계정/과목에 있어 확인 필요' };
    }
    return guessed;
}

function guessBankIncome(transaction, budgetSubjects) {
    const kind = bankIncomeKind([transaction.content, transaction.record, transaction.memo].join(' '));
    if (!kind) return null;
    const preferred = kind === 'interest'
        ? ['이자수입', '예금이자', '기타수입', '잡수입', '기타헌금']
        : ['기타수입', '잡수입', '기타헌금'];
    for (const subject of preferred) {
        const accounts = Object.keys(budgetSubjects).filter(account => budgetSubjects[account].includes(subject));
        if (accounts.length) {
            return { account: accounts.includes('일반') ? '일반' : accounts[0], subject,
                title: kind === 'interest' ? '예금이자(통장)' : '체크카드할인(통장)',
                status: accounts.length === 1 ? 'ready' : 'needs_review',
                reason: accounts.length === 1 ? '은행 이자/카드 할인 수입' : '동일 수입 과목이 여러 계정에 있어 확인 필요' };
        }
    }
    return { account: '', subject: '', title: kind === 'interest' ? '예금이자(통장)' : '체크카드할인(통장)',
        status: 'needs_review', reason: '이자/할인 수입 과목을 선택해 주세요.' };
}

// Withholding is netted only when there is a single, unambiguous interest
// payment at the exact same date and time. Other tax payments remain separate.
function applyInterestWithholding(transactions) {
    for (const interest of transactions) {
        if (interest.direction !== 'income'
            || bankIncomeKind([interest.content, interest.record].join(' ')) !== 'interest') continue;
        const dayTaxes = transactions.filter(row => row.date === interest.date && row.direction === 'spending'
            && /결산소득세|결산지방세|이자소득세|이자지방세/.test(compact([row.content, row.record].join(' '))));
        if (!dayTaxes.length) continue;
        const siblings = transactions.filter(row => row.date === interest.date && row.time === interest.time);
        const taxes = dayTaxes.filter(row => row.time === interest.time);
        const tax = taxes.reduce((sum, row) => sum + row.amount, 0);
        if (!interest.time || tax <= 0 || tax >= interest.amount
            || siblings.filter(row => row.direction === 'income' && bankIncomeKind([row.content, row.record].join(' ')) === 'interest').length !== 1) {
            interest.reviewReason = '이자 원천세를 명확히 연결할 수 없어 세후 금액 확인 필요';
            continue;
        }
        interest.grossAmount = interest.amount;
        interest.amount -= tax;
        interest.withholding = tax;
        for (const row of taxes) row.skipReason = '예금이자에서 원천세를 차감하여 수입에 반영';
    }
    return transactions;
}

module.exports = { bankIncomeKind, resolveBudgetAccount, suggestFromHistory, guessBankIncome, applyInterestWithholding };
