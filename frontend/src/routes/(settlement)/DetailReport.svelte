<script>
    export let model;
    export let notes = {};
    export let onNote;
    export let onInspect;
    const won = n => n.toLocaleString('ko-KR');
</script>

<div class="detail-report">
    <h3>{model.year}. 수입지출 결산보고 세부항목</h3>
    <p>{model.start} ~ {model.end} · 단위: 원</p>
    <p class="help">세부 설명은 장부 적요를 바탕으로 작성됩니다. 설명을 수정하면 이 기간의 문서와 인쇄에 반영되며 자동 저장됩니다.</p>
    <table>
        <colgroup><col style="width:21%" /><col style="width:17%" /><col style="width:62%" /></colgroup>
        <thead><tr><th>과 목</th><th>금 액</th><th>세 부 항 목</th></tr></thead>
        <tbody>
            {#each model.groups as group}
                {#each group.expense.filter(r => r.amount !== 0) as row}
                    <tr><td><button class="subject" on:click={() => onInspect({account: group.account, type: 'expense', subject: row.subject})}>{row.subject}<small>{row.count}건 · 근거 보기</small></button></td><td class="num">{won(row.amount)}</td><td>
                        <label class="sr-only" for={`note-${row.key}`}>{row.subject} 세부 설명</label>
                        <textarea id={`note-${row.key}`} aria-label={`${row.subject} 세부 설명`} value={notes[row.key] ?? row.description} maxlength="1800" on:input={e => onNote(row.key, e.currentTarget.value)} rows="3"></textarea>
                        <div class="note-footer"><span>{Object.hasOwn(notes, row.key) ? '직접 수정됨' : '장부 적요 자동 작성'}</span>{#if Object.hasOwn(notes, row.key)}<button on:click={() => onNote(row.key, null)}>자동 설명 복원</button>{/if}</div>
                    </td></tr>
                {/each}
                <tr class="total"><th>소 계</th><td class="num">{won(group.expenseTotal)}</td><td>{group.account}회계</td></tr>
            {/each}
            <tr class="total"><th>합 계</th><td class="num">{won(model.totals.expense)}</td><td>{model.end}까지</td></tr>
        </tbody>
    </table>
</div>

<style>
    .detail-report{background:#fff;padding:28px;max-width:1100px;margin:auto;box-shadow:0 2px 12px #14243d12}h3{text-align:center;font-size:24px;font-weight:700}p{text-align:center;margin:10px 0;color:#475569}.help{font-size:13px;margin:16px 0}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #cbd5e1;padding:10px;overflow-wrap:anywhere}thead{background:#f8fafc}.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.total{font-weight:700;background:#f8fafc}.subject{text-align:left;text-decoration:underline;text-underline-offset:3px;color:#1e40af}small{display:block;color:#64748b;font-size:12px;margin-top:6px}textarea{width:100%;resize:vertical;padding:8px;border:1px solid #cbd5e1;border-radius:5px;line-height:1.6;font-size:14px;background:#fff}textarea:focus{outline:2px solid #d97706}.note-footer{display:flex;justify-content:space-between;font-size:12px;color:#64748b;margin-top:4px}.note-footer button{color:#1e40af;text-decoration:underline}@media(max-width:800px){.detail-report{padding:12px}td,th{padding:6px}.num{font-size:13px}}
</style>
