<script>
    import { onMount, onDestroy } from 'svelte';
    import { selectedYear, updateYear } from '$lib/stores/stores.js';
    import SummaryReport from './SummaryReport.svelte';
    import DetailReport from './DetailReport.svelte';
    import TransactionInspector from './TransactionInspector.svelte';
    let year = Number($selectedYear), start = `${year-1}-12-01`, end = `${year}-11-30`;
    let model = null, loading = false, exporting = '', error = '', notice = '', tab = 'summary', scope = null, notes = {}, storageError = '';
    let controller, requestId = 0, unsubscribe, printFrame;
    const won = n => n.toLocaleString('ko-KR');
    $: dirty = !model || model.start !== start || model.end !== end || model.year !== year;
    $: years = [...new Set([...(model?.availableYears || []), year, ...Array.from({length:6},(_,i)=>new Date().getFullYear()+1-i)])].sort((a,b)=>b-a);
    $: ready = model && !dirty && !loading && !exporting && model.canExport;
    const noteKey = () => `settlement.notes.v1:${model.year}:${model.start}:${model.end}`;
    function readNotes() {
        try { const stored = JSON.parse(localStorage.getItem(noteKey()) || '{}'); notes = stored && typeof stored === 'object' && !Array.isArray(stored) ? Object.fromEntries(Object.entries(stored).filter(([k,v]) => typeof v === 'string' && v.length <= 1800)) : {}; }
        catch { notes = {}; storageError = '저장된 설명을 읽지 못했습니다. 이 화면에서 설명을 다시 입력할 수 있습니다.'; }
    }
    function onNote(key, value) {
        const next = {...notes}; if (value === null) delete next[key]; else next[key] = value; notes = next;
        try { localStorage.setItem(noteKey(), JSON.stringify(notes)); storageError = ''; }
        catch { storageError = '설명 자동 저장에 실패했습니다. 현재 화면에서는 출력에 반영되지만 화면을 닫으면 사라질 수 있습니다.'; }
    }
    async function load() {
        controller?.abort(); controller = new AbortController(); const id = ++requestId;
        error = ''; notice = ''; scope = null;
        if (!start || !end || start > end) { model = null; loading = false; error = '시작일과 종료일을 올바르게 선택하세요.'; return; }
        loading = true;
        try {
            const response = await fetch(`http://localhost:4000/api/settlement?${new URLSearchParams({opYear: year, start, end})}`, {signal:controller.signal});
            const data = await response.json(); if (!response.ok) throw new Error(data.message);
            if (id !== requestId) return;
            model = data; readNotes();
        } catch (e) { if (e.name !== 'AbortError' && id === requestId) { error = e.message || '결산 자료를 불러오지 못했습니다.'; model = null; } }
        finally { if (id === requestId) loading = false; }
    }
    function reset() { start = `${year-1}-12-01`; end = `${year}-11-30`; load(); }
    onMount(() => {
        unsubscribe = selectedYear.subscribe(value => { year = Number(value); reset(); });
    });
    onDestroy(() => { unsubscribe?.(); controller?.abort(); printFrame?.remove(); });
    async function output(kind, format) {
        if (!ready) return;
        exporting = `${kind}-${format}`; error = ''; notice = '';
        try {
            const response = await fetch(`http://localhost:4000/api/settlement/export?opYear=${year}`, { method: 'POST', headers: {'Content-Type':'application/json'}, body:JSON.stringify({start:model.start,end:model.end,kind,format,fingerprint:model.fingerprint,notes}) });
            if (!response.ok) { const data = await response.json(); throw new Error(data.message); }
            if (format === 'docx') {
                const url = URL.createObjectURL(await response.blob()); const a = document.createElement('a');
                a.href = url; a.download = `${year}. 수입지출 결산보고${kind === 'detail' ? ' 세부항목(최종)' : ''}.docx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
                notice = 'DOCX 저장을 요청했습니다.';
            } else {
                const {html} = await response.json(); printFrame?.remove();
                printFrame = document.createElement('iframe'); printFrame.title = '결산 인쇄용 문서'; printFrame.id = 'settlement-print-frame';
                Object.assign(printFrame.style,{position:'fixed',width:'1px',height:'1px',left:'-10000px',top:'0',border:'0'});
                const loaded = new Promise((resolve,reject) => { printFrame.onload = resolve; printFrame.onerror = () => reject(new Error('인쇄 문서를 열지 못했습니다.')); });
                printFrame.srcdoc = html; document.body.appendChild(printFrame); await loaded;
                await printFrame.contentDocument.fonts.ready;
                printFrame.contentWindow.focus(); printFrame.contentWindow.print(); notice = '인쇄 창을 열었습니다. 프린터 또는 PDF 저장을 선택하세요.';
            }
        } catch(e) { error = e.message || '출력에 실패했습니다.'; }
        finally { exporting = ''; }
    }
</script>

<section class="settlement" aria-busy={loading}>
    <div class="heading"><div><p class="eyebrow">회계연도 결산</p><h2>결산보고서</h2><p class="intro">장부의 합계부터 개별 거래까지 확인하고, 최종 양식으로 저장하세요.</p></div><label class="year">작업 연도 <select id="settlement-year" aria-label="결산 작업 연도" value={year} disabled={!!exporting} on:change={e => updateYear(e.currentTarget.value)}>{#each years as y}<option value={y}>{y}년</option>{/each}</select></label></div>
    <form class="period-form" on:submit|preventDefault={load}>
        <label>시작일 <input type="date" aria-label="결산 시작일" bind:value={start} disabled={!!exporting} required /></label><span class="separator">~</span><label>종료일 <input type="date" aria-label="결산 종료일" bind:value={end} disabled={!!exporting} required /></label>
        <button type="submit" class="primary" disabled={loading || !!exporting}>{loading ? '조회 중…' : '결산 조회'}</button><button type="button" class="secondary" on:click={reset} disabled={loading || !!exporting}>기본 회계연도</button>
        <p>기본 기간: {year-1}. 12. 1. ~ {year}. 11. 30.</p>
    </form>
    {#if error}<div class="message error" role="alert">{error}</div>{/if}
    {#if storageError}<div class="message warning" role="alert">{storageError}</div>{/if}
    {#if notice}<div class="message success" role="status">{notice}</div>{/if}
    {#if loading}<div class="loading-state" role="status"><span class="spinner"></span> 원장과 이월 자료를 연결하고 있습니다.</div>{/if}
    {#if model && !loading}
        {#if dirty}<div class="message warning" role="status">기간이 변경되었습니다. ‘결산 조회’를 누르면 결과와 출력을 갱신합니다.</div>{/if}
        <div class="metrics" aria-label="결산 합계">
            {#each [['기초잔액',model.totals.opening,'이월 + 시작일 전 증감'],['기간 수입',model.totals.income,'이월 제외 수입'],['기간 지출',model.totals.expense,'모든 회계 지출 합계'],['기말잔액',model.totals.closing,'기초잔액 + 수입 − 지출']] as [label,value,help]}
                <div class:balance={label === '기말잔액'}><span>{label}</span><strong>{won(value)}<small>원</small></strong><p>{help}</p></div>
            {/each}
        </div>
        <div class="toolbar"><div class="tabs" role="tablist" aria-label="결산 보기">
            {#each [['summary','결산보고'],['detail','세부항목'],['checks','검증 및 원장']] as [value,label]}<button role="tab" aria-selected={tab === value} aria-controls="settlement-panel" class:active={tab === value} on:click={() => tab = value}>{label}{#if value === 'checks'}<span class:invalid={!model.canExport}>{model.checks.filter(c=>c.status==='error').length || '✓'}</span>{/if}</button>{/each}
        </div><p>{model.start} ~ {model.end} · 조회 {new Date(model.generatedAt).toLocaleTimeString('ko-KR')}</p></div>
        <div class="outputs" aria-label="결산 출력">
            <span>{!model.canExport ? '검증 오류 해결 후 출력할 수 있습니다.' : '최종 양식 · 0원 과목 제외'}</span>
            <div>{#each [['summary','결산보고'],['detail','세부항목']] as [kind,label]}<button disabled={!ready} on:click={() => output(kind,'docx')}>{exporting === `${kind}-docx` ? '생성 중…' : `${label} DOCX 저장`}</button><button class="print" disabled={!ready} on:click={() => output(kind,'print')}>{exporting === `${kind}-print` ? '준비 중…' : `${label} 인쇄`}</button>{/each}</div>
        </div>
        <div id="settlement-panel" role="tabpanel" tabindex="0" class:stale={dirty}>
            {#if tab === 'summary'}<SummaryReport {model} onInspect={s => scope = s} />
            {:else if tab === 'detail'}<DetailReport {model} {notes} {onNote} onInspect={s => scope = s} />
            {:else}
                <div class="verification"><div class="verify-heading"><h3>{model.canExport ? '계산 검증 완료' : '확인이 필요한 자료가 있습니다'}</h3><button class="secondary" on:click={() => scope = {}}>전체 거래 {model.transactions.length}건 보기</button></div>
                    <p class="verify-help">검증은 장부의 기간 연결·이관·계산을 확인합니다. 실제 통장 잔액 및 증빙과의 대조는 원장을 통해 확인하세요.</p>
                    {#each model.checks as check}<div class="check" class:failed={check.status === 'error'}><span class="badge" class:passed={check.status === 'pass'}>{check.status === 'pass' ? '일치' : check.status === 'error' ? '오류' : '참고'}</span><div><h4>{check.title}</h4><p>{check.detail}</p>
                        {#if check.id === 'duplicates' && model.duplicateKeys.length}<button class="link" on:click={() => scope = {keys:model.duplicateKeys,title:'동일 내용 거래 확인'}}>해당 거래 보기</button>{/if}
                        {#if check.id === 'negative' && model.negativeKeys.length}<button class="link" on:click={() => scope = {keys:model.negativeKeys,title:'음수 거래 확인'}}>해당 거래 보기</button>{/if}
                        {#if check.id === 'subjects' && model.unknownKeys.length}<button class="link" on:click={() => scope = {keys:model.unknownKeys,title:'미등록 과목 거래'}}>해당 거래 보기</button>{/if}
                        {#if check.id === 'opening'}<button class="link" on:click={() => scope = {opening:true}}>이월 및 기초잔액 근거 보기</button>{/if}
                    </div></div>{/each}
                    {#if model.groups.some(g=>[...g.income,...g.expense].some(r=>r.amount===0))}<button class="link" on:click={() => scope = {keys:model.groups.flatMap(g=>[...g.income,...g.expense].filter(r=>r.amount===0).flatMap(c=>model.transactions.filter(t=>t.account===c.account && t.type===c.type && t.subject===c.subject).map(t=>t.key))),title:'합계 0원으로 숨긴 과목'}}>합계 0원으로 숨긴 과목의 거래 확인</button>{/if}
                </div>
            {/if}
        </div>
    {/if}
    {#if scope && model}<TransactionInspector {model} {scope} onClose={() => scope = null} />{/if}
</section>

<style>
    .settlement{font-family:'맑은 고딕','Malgun Gothic',sans-serif;color:#182338;background:#f4f6f9;padding:24px;border:1px solid #e2e8f0;border-radius:12px;min-height:650px}.heading{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:24px}.eyebrow{color:#a16207;font-size:12px;font-weight:700;letter-spacing:1px;margin-bottom:6px}h2{font-size:30px;font-weight:750}.intro{font-size:14px;color:#64748b;margin-top:6px}.year{font-size:14px;white-space:nowrap}.year select{margin-left:10px}select,input{background:white;border:1px solid #cbd5e1;border-radius:6px;padding:9px 12px;color:#172033;font-size:14px}.period-form{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;background:white;border:1px solid #e2e8f0;border-radius:9px;padding:18px}.period-form label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600}.separator{padding-bottom:10px;color:#94a3b8}.period-form p{width:100%;font-size:12px;color:#64748b}.primary,.secondary{padding:9px 16px;border-radius:6px;font-size:14px;height:40px}.primary{background:#facc15;color:#422006;border:1px solid #eab308;font-weight:700}.secondary{background:white;border:1px solid #cbd5e1}.message{padding:12px 16px;border:1px solid;border-radius:7px;font-size:14px;margin-top:16px}.error{color:#991b1b;background:#fef2f2;border-color:#fecaca}.warning{color:#92400e;background:#fffbeb;border-color:#fde68a}.success{color:#166534;background:#f0fdf4;border-color:#bbf7d0}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:22px 0}.metrics>div{background:#fff;border:1px solid #e2e8f0;border-radius:9px;padding:20px}.metrics span{font-size:13px;color:#64748b}.metrics strong{display:block;font-size:26px;font-weight:750;font-variant-numeric:tabular-nums;margin:8px 0}.metrics small{font-size:13px;margin-left:4px;font-weight:400}.metrics p{font-size:11px;color:#94a3b8}.metrics .balance{border-color:#eab308;background:#fffdf3}.toolbar{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid #cbd5e1}.toolbar p{font-size:12px;color:#64748b}.tabs{display:flex;gap:10px}.tabs button{padding:12px 14px;color:#64748b;white-space:nowrap}.tabs .active{font-weight:700;color:#854d0e;border-bottom:3px solid #ca8a04}.tabs span{font-size:11px;padding:2px 5px;margin-left:8px;border-radius:8px;background:#e2e8f0;color:#475569}.tabs .invalid{background:#fee2e2;color:#b91c1c}.outputs{display:flex;justify-content:space-between;gap:12px;align-items:center;padding:18px 0}.outputs>span{font-size:12px;color:#64748b}.outputs>div{display:flex;gap:8px;flex-wrap:wrap}.outputs button{border:1px solid #94a3b8;border-radius:6px;padding:8px 11px;background:white;font-size:12px;color:#334155}.outputs .print{border-color:#cbd5e1;color:#64748b}button:disabled{opacity:.4;cursor:not-allowed}button:not(:disabled):hover{filter:brightness(.97)}button:focus-visible,select:focus,input:focus{outline:2px solid #ca8a04;outline-offset:2px}.stale{opacity:.6}.verification{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:24px}.verify-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}h3{font-size:20px;font-weight:700}.verify-help{font-size:13px;color:#64748b;margin:14px 0 20px}.check{display:flex;gap:16px;padding:18px 0;border-top:1px solid #e2e8f0}.check h4{font-size:14px;font-weight:700}.check p{font-size:13px;color:#64748b;margin-top:6px;line-height:1.6}.badge{font-size:11px;padding:3px 8px;background:#f1f5f9;color:#475569;border-radius:4px;white-space:nowrap;height:24px}.passed{background:#dcfce7;color:#166534}.failed .badge{background:#fee2e2;color:#b91c1c}.link{font-size:13px;color:#1d4ed8;text-decoration:underline;margin-top:10px}.loading-state{display:flex;gap:12px;align-items:center;justify-content:center;padding:80px;color:#64748b}.spinner{border:3px solid #e2e8f0;border-top-color:#ca8a04;width:24px;height:24px;border-radius:100%;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(max-width:1100px){.settlement{padding:16px}.metrics strong{font-size:21px}.metrics>div{padding:14px}.outputs{align-items:flex-start;flex-direction:column}.toolbar{align-items:flex-start;flex-direction:column;gap:6px}.toolbar p{padding-bottom:10px}}@media(max-width:700px){.heading{align-items:flex-start;flex-direction:column}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.period-form{padding:12px}.tabs{gap:0}.tabs button{padding:10px}.verify-heading{align-items:flex-start;flex-direction:column}}
</style>
