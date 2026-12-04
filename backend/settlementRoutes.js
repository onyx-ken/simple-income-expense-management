const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildSettlement, options } = require('./settlement');
const { renderDocx, printHtml } = require('./settlementDocument');
function registerSettlement(app, getConnection, getDirectory) {
    async function snapshot(input) {
        const opt = options(input);
        const dir = getDirectory();
        const files = fs.readdirSync(dir).filter(n => /^tre\d{4}\.mdb$/i.test(n)).sort();
        const fingerprint = () => crypto.createHash('sha256').update(files.map(n => `${n}:${crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex')}`).join('|')).digest('hex');
        for (let attempt = 0; attempt < 2; attempt++) {
            const before = fingerprint(), databases = {};
            for (const name of files) {
                const year = Number(name.slice(3, 7));
                const connection = getConnection(year);
                databases[year] = {};
                // ACE Date/Time has no timezone. Format in Access before the
                // ADODB bridge serializes midnight to the previous UTC day.
                for (const table of ['수입', '지출', '예산']) databases[year][table] = await connection.query(`SELECT *${table === '예산' ? '' : ", Format([날짜], 'yyyy-mm-dd') AS [settlementDate]"} FROM [${table}] ORDER BY [id]`);
            }
            if (before === fingerprint()) return buildSettlement(databases, { opYear: opt.year, start: opt.start, end: opt.end }, before);
        }
        const error = new Error('조회 중 장부가 변경되었습니다. 다시 조회하세요.'); error.status = 409; throw error;
    }
    const fail = (res, error) => {
        console.error('결산 조회/출력 오류:', error.message);
        res.status(error.status || 400).json({ message: error.message || '결산 자료를 확인할 수 없습니다.' });
    };
    app.get('/api/settlement', async (req, res) => {
        try { res.json(await snapshot(req.query)); } catch (error) { fail(res, error); }
    });
    app.post('/api/settlement/export', async (req, res) => {
        try {
            const { kind, format, fingerprint, notes = {} } = req.body;
            if (!['summary', 'detail'].includes(kind) || !['docx', 'print'].includes(format)) throw new Error('출력 형식을 확인하세요.');
            const model = await snapshot({ ...req.body, opYear: req.query.opYear || req.body.opYear });
            if (!fingerprint || fingerprint !== model.fingerprint) { const e = new Error('장부가 변경되었습니다. 결산을 다시 조회한 후 출력하세요.'); e.status = 409; throw e; }
            if (!model.canExport) throw new Error('검증 오류를 해결한 후 출력하세요.');
            if (!notes || typeof notes !== 'object' || Array.isArray(notes) || Object.values(notes).some(v => typeof v !== 'string' || v.length > 1800)) throw new Error('세부 설명은 항목당 1,800자 이내로 입력하세요.');
            if (format === 'print') return res.json({ html: printHtml(model, kind, notes) });
            const filename = `${model.year}. 수입지출 결산보고${kind === 'detail' ? ' 세부항목(최종)' : ''}.docx`;
            res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
            res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
            res.send(renderDocx(model, kind, notes));
        } catch (error) { fail(res, error); }
    });
}
module.exports = { registerSettlement };
