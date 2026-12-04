<script>
    export let model;
    export let onInspect;
    const won = n => n.toLocaleString('ko-KR');
    const visible = rows => rows.filter(r => r.amount !== 0);
</script>

<article class="paper" aria-label="결산보고 미리보기">
    <h3>{model.year}. 수입지출 결산보고</h3>
    <p class="period">({model.start.replaceAll('-', '. ')}. ~ {model.end.replaceAll('-', '. ')}.)</p>
    <p class="hint">과목이나 합계를 누르면 근거 거래를 확인할 수 있습니다. 단위: 원</p>
    <table>
        <colgroup><col style="width:7%" /><col style="width:25%" /><col style="width:21%" /><col style="width:26%" /><col style="width:21%" /></colgroup>
        <thead><tr><th></th><th colspan="2">수 입 부</th><th colspan="2">지 출 부</th></tr><tr><th></th><th>과 목</th><th>금 액</th><th>과 목</th><th>금 액</th></tr></thead>
        <tbody>
            {#each model.groups as group}
                {@const income = visible(group.income)}
                {@const expense = visible(group.expense)}
                {@const length = Math.max(income.length, expense.length, 1)}
                {#each Array(length) as _, i}
                    <tr>
                        {#if i === 0}<th rowspan={length + 3} class="vertical">{group.account}회계</th>{/if}
                        <td>{#if income[i]}<button on:click={() => onInspect({ account: group.account, type: 'income', subject: income[i].subject })}>{income[i].subject}</button>{/if}</td>
                        <td class="num">{income[i] ? won(income[i].amount) : ''}</td>
                        <td>{#if expense[i]}<button on:click={() => onInspect({ account: group.account, type: 'expense', subject: expense[i].subject })}>{expense[i].subject}</button>{/if}</td>
                        <td class="num">{expense[i] ? won(expense[i].amount) : ''}</td>
                    </tr>
                {/each}
                <tr class="strong"><td><button on:click={() => onInspect({ account: group.account, type: 'income' })}>소 계</button></td><td class="num">{won(group.incomeTotal)}</td><td class="red"><button on:click={() => onInspect({ account: group.account, type: 'expense' })}>소 계</button></td><td class="num red">{won(group.expenseTotal)}</td></tr>
                <tr class="green"><td><button on:click={() => onInspect({ account: group.account, opening: true })}>{model.start === `${model.year - 1}-12-01` ? '전년도이월금' : '기초잔액'}</button></td><td class="num">{won(group.opening)}</td><td>{group.account}회계잔액</td><td class="num">{won(group.closing)}</td></tr>
                <tr class="blue strong"><td>합 계</td><td class="num">{won(group.receipts)}</td><td></td><td></td></tr>
            {/each}
            <tr aria-hidden="true"><td colspan="5">&nbsp;</td></tr>
            {#each Array(2) as _}<tr aria-hidden="true"><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>{/each}
            <tr class="strong"><td></td><td class="blue">수입총계</td><td class="num blue">{won(model.totals.receipts)}</td><td class="red">지출총계</td><td class="num red">{won(model.totals.expense)}</td></tr>
            <tr class="strong"><td></td><td></td><td></td><td>현재잔액</td><td class="num">{won(model.totals.closing)}</td></tr>
        </tbody>
    </table>
</article>

<style>
    .paper{background:white;padding:28px 36px;max-width:940px;margin:auto;color:#161616;font-family:'바탕',Batang,serif;box-shadow:0 2px 12px #14243d12}
    h3{text-align:center;font:700 24px '맑은 고딕',sans-serif;margin:0 0 12px}.period{text-align:center;margin-bottom:12px}.hint{text-align:right;font:12px '맑은 고딕',sans-serif;color:#64748b;margin:0 0 8px}
    table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:15px}td,th{border:1px solid #333;padding:6px 5px;text-align:center;height:33px;overflow-wrap:anywhere}.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.vertical{writing-mode:vertical-rl;letter-spacing:3px}.strong{font-weight:bold}.blue{color:blue}.red{color:red}.green{color:#008500}button{width:100%;color:inherit;text-decoration:underline;text-decoration-color:#94a3b8;text-underline-offset:4px;border-radius:2px}button:hover{background:#fef3c7}button:focus-visible{outline:2px solid #b45309}
    @media(max-width:800px){.paper{padding:20px 12px}table{font-size:13px}.hint{text-align:left}}
</style>
