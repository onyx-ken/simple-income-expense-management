<script>
    import { onMount, onDestroy } from 'svelte';
    export let model;
    export let scope;
    export let onClose;
    let dialog, previousFocus;
    let search = '', sort = 'date', page = 1, mode = 'transactions';
    const won = n => n.toLocaleString('ko-KR');
    const sum = rows => rows.reduce((n, r) => n + r.amount, 0);
    const incomeOf = rows => sum(rows.filter(r => r.type === 'income'));
    const expenseOf = rows => sum(rows.filter(r => r.type === 'expense'));
    $: title = scope.title || [scope.account && `${scope.account}회계`, scope.opening ? '기초잔액 근거' : scope.type === 'income' ? '수입' : scope.type === 'expense' ? '지출' : '', scope.subject].filter(Boolean).join(' / ') || '전체 거래';
    $: source = scope.opening ? [...model.openingRows.map(r => ({ ...r, carry: true })), ...model.before.map(r => ({ ...r, amount: r.type === 'expense' ? -r.amount : r.amount }))] : model.transactions;
    $: rows = source.filter(r => (!scope.account || r.account === scope.account) && (!scope.type || r.type === scope.type) && (!scope.subject || r.subject === scope.subject) && (!scope.keys || scope.keys.includes(r.key)));
    $: filtered = rows.filter(r => `${r.date} ${r.memo} ${r.subject} ${r.account} ${r.sourceYear} ${r.id} ${r.amount}`.toLowerCase().includes(search.toLowerCase())).sort((a, b) => sort === 'amount' ? b.amount - a.amount : a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
    $: grouped = Object.values(filtered.reduce((acc, r) => {
        const direction = r.type === 'income' ? '수입' : '지출';
        const k = mode === 'months' ? `${r.date.slice(0, 7)}${scope.type || scope.opening ? '' : ` / ${direction}`}` : `${direction} / ${r.account} / ${r.subject} / ${r.memo || '적요 없음'}`;
        acc[k] ||= { label: k, amount: 0, count: 0 }; acc[k].amount += r.amount; acc[k].count++; return acc;
    }, {})).sort((a, b) => mode === 'months' ? a.label.localeCompare(b.label) : b.amount - a.amount);
    $: pages = Math.max(1, Math.ceil((mode === 'transactions' ? filtered.length : grouped.length) / 50));
    $: if (page > pages) page = pages;
    $: if (search || !search || mode || sort) page = 1;
    onMount(() => { previousFocus = document.activeElement; dialog.showModal(); });
    onDestroy(() => previousFocus?.focus());
</script>

<dialog bind:this={dialog} on:cancel={e => { e.preventDefault(); onClose(); }} aria-labelledby="inspect-title">
    <div class="inspector">
        <header><div><p>결산 근거 확인</p><h3 id="inspect-title">{title}</h3></div><button class="close" on:click={onClose} aria-label="거래 상세 닫기">닫기 ✕</button></header>
        <div class="scope-info"><span>{scope.opening ? `${model.anchor} 이월 + ${model.start} 전 증감 (지출은 차감 표시)` : `${model.start} ~ ${model.end}`}</span><strong>{scope.opening || scope.type ? won(sum(rows)) : `순증감 ${won(incomeOf(rows)-expenseOf(rows))}`}원 <small>· {rows.length}건{#if !scope.opening && !scope.type}<br />수입 {won(incomeOf(rows))}원 · 지출 {won(expenseOf(rows))}원{/if}</small></strong></div>
        <div class="filters"><input aria-label="근거 거래 검색" placeholder="날짜, 이름·적요, 금액, 원장 번호 검색" bind:value={search} /><label>정렬 <select aria-label="거래 정렬" bind:value={sort}><option value="date">날짜순</option><option value="amount">금액 큰 순</option></select></label></div>
        <nav aria-label="근거 보기 방식">{#each [['transactions','개별 거래'],['memos','적요별 합계'],['months','월별 합계']] as [value,label]}<button class:active={mode === value} on:click={() => mode = value}>{label}</button>{/each}</nav>
        <p class="result">검색 결과 {mode === 'transactions' ? filtered.length : grouped.length}건 · {scope.opening || scope.type ? `합계 ${won(sum(filtered))}원` : `수입 ${won(incomeOf(filtered))}원 / 지출 ${won(expenseOf(filtered))}원`}</p>
        <div class="scroll">
            <table><thead>{#if mode === 'transactions'}<tr><th>일자</th><th>구분 / 과목</th><th>이름·적요</th><th>금액</th><th>근거 원장</th></tr>{:else}<tr><th>{mode === 'months' ? '월' : '과목 / 적요'}</th><th>건수</th><th>금액</th></tr>{/if}</thead>
                <tbody>{#if mode === 'transactions'}
                    {#each filtered.slice((page-1)*50,page*50) as row (row.key)}<tr><td>{row.carry ? '이월' : row.granularity === 'month' ? `${row.date.slice(0,7)} 월합계` : row.date}{#if row.date !== row.storedDate}<small>등록일 {row.storedDate}</small>{/if}</td><td>{row.account} / {row.type === 'income' ? '수입' : '지출'}<small>{row.subject}</small></td><td>{row.memo || '—'}</td><td class="num" class:negative={row.amount < 0}>{won(row.amount)}</td><td>{row.sourceYear}년<small>{row.type === 'income' ? '수입' : '지출'} ID {row.id}</small></td></tr>{/each}
                {:else}{#each grouped.slice((page-1)*50,page*50) as group}<tr><td>{group.label}</td><td>{group.count}건</td><td class="num">{won(group.amount)}</td></tr>{/each}{/if}
                {#if !filtered.length}<tr><td colspan={mode === 'transactions' ? 5 : 3} class="empty">해당하는 거래가 없습니다.</td></tr>{/if}
                </tbody>
            </table>
        </div>
        <footer><span>금액은 원 단위입니다. 수정은 수입·지출 화면에서 원장 번호로 확인한 뒤 진행하세요.</span><div><button disabled={page <= 1} on:click={() => page--}>이전</button><span>{page} / {pages}</span><button disabled={page >= pages} on:click={() => page++}>다음</button></div></footer>
    </div>
</dialog>

<style>
    dialog{position:fixed;inset:0;margin:auto;padding:0;border:0;border-radius:12px;width:min(1200px,95vw);max-width:none;height:88vh;max-height:none;color:#172033;background:#fff;box-shadow:0 15px 60px #0004;font-family:'맑은 고딕',sans-serif}dialog::backdrop{background:#0f172a88}.inspector{display:flex;flex-direction:column;height:100%;padding:24px}header{display:flex;justify-content:space-between;gap:20px}header p{color:#a16207;font-size:13px;font-weight:700;margin:0 0 4px}h3{font-size:22px;font-weight:700}.close,footer button{border:1px solid #cbd5e1;border-radius:6px;padding:6px 12px;height:36px}.scope-info{display:flex;justify-content:space-between;padding:16px 0;gap:15px;color:#475569;font-size:14px}.scope-info strong{font-size:22px;color:#172033}small{display:block;font-size:12px;color:#64748b;font-weight:400;margin-top:4px}.scope-info small{display:inline}.filters{display:flex;gap:14px;align-items:center}.filters input{flex:1;min-width:100px}.filters input,select{border:1px solid #cbd5e1;padding:8px;border-radius:6px;background:#fff}.filters label{white-space:nowrap}nav{display:flex;gap:4px;border-bottom:1px solid #e2e8f0;margin-top:16px}nav button{padding:10px 18px;color:#64748b}.active{border-bottom:3px solid #ca8a04;color:#854d0e!important;font-weight:700}.result{font-size:13px;margin:12px 0;color:#64748b}.scroll{overflow:auto;flex:1}table{width:100%;border-collapse:collapse;font-size:14px}thead{position:sticky;top:0;background:#f8fafc}th,td{border-bottom:1px solid #e2e8f0;text-align:left;padding:11px 10px}th{white-space:nowrap}.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.negative{color:#b91c1c}.empty{text-align:center;padding:40px}footer{display:flex;justify-content:space-between;align-items:center;padding-top:16px;gap:12px;font-size:12px;color:#64748b}footer div{display:flex;align-items:center;gap:12px;white-space:nowrap}button:disabled{opacity:.4}button:focus-visible,input:focus,select:focus{outline:2px solid #ca8a04}@media(max-width:800px){.inspector{padding:14px}.scope-info{flex-direction:column}footer{align-items:flex-start;flex-direction:column}}
</style>
