<script>
	import { createEventDispatcher } from 'svelte';
	import { apiFetch } from '$lib/utils/opYearStorage.js';
	import { selectedYear } from '$lib/stores/stores.js';

	export let targetType = 'income';
	export let title = '통장 엑셀 자동입력';
	export let fieldLabel = '내용';
	export let textColor = 'text-slate-700';

	let file;
	let fileInput;
	let analyzing = false;
	let importing = false;
	let resultMessage = '';
	let errorMessage = '';
	let confirming = false;
	let analysisYear = '';
	let accountNumber = '';
	let rows = [];
	let subjectsByType = { income: {}, spending: {} };

	const dispatch = createEventDispatcher();

	$: busy = analyzing || importing;
	$: selectedRows = rows.filter(row => row.selected && row.status !== 'skip');
	$: selectedIncomeCount = selectedRows.filter(row => row.targetType === 'income').length;
	$: readyCount = rows.filter(row => row.status === 'ready').length;
	$: reviewCount = rows.filter(row => row.status === 'needs_review').length;
	$: skippedCount = rows.filter(row => row.status === 'skip').length;
	$: if (analysisYear && analysisYear !== String($selectedYear) && !busy) clearRows();

	function rowSubjects(row) {
		return subjectsByType[row.targetType] || {};
	}

	function readFileAsBase64(selectedFile) {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => {
				const dataUrl = String(reader.result || '');
				resolve(dataUrl.split(',')[1] || '');
			};
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(selectedFile);
		});
	}

	async function analyzeFile() {
		if (busy) return;
		if (!file) {
			errorMessage = '엑셀 파일을 선택해 주세요.';
			return;
		}

		analyzing = true;
		resultMessage = '';
		errorMessage = '';
		confirming = false;
		const year = String($selectedYear);
		analysisYear = year;
		rows = [];

		try {
			const fileBase64 = await readFileAsBase64(file);
			if (year !== String($selectedYear)) return;
			const response = await apiFetch('/api/parseBankExcel', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					fileName: file.name,
					fileBase64,
					targetType
				})
			});

			if (!response.ok) {
				const error = await response.json().catch(() => ({}));
				throw new Error(error.message || '엑셀 분석에 실패했습니다.');
			}

			const data = await response.json();
			if (year !== String($selectedYear)) return;
			accountNumber = data.accountNumber || '';
			subjectsByType = data.subjectsByType || {};
			rows = (data.rows || []).map(row => ({
				...row,
				targetType: row.targetType || targetType,
				selected: row.status === 'ready'
			}));
			resultMessage = `${data.totalCount || 0}건을 읽었습니다. 입력 후보 ${data.importableCount || 0}건, 확인 필요 ${data.reviewCount || 0}건, 제외 ${data.skippedCount || 0}건입니다.`;
		} catch (error) {
			console.error('엑셀 분석 오류:', error);
			errorMessage = error.message || '엑셀 파일을 분석하는 중 오류가 발생했습니다.';
		} finally {
			analyzing = false;
		}
	}

	async function importRows() {
		if (busy || !confirming || selectedRows.length === 0 || analysisYear !== String($selectedYear)) return;

		const submittedRows = [...selectedRows];
		importing = true;
		confirming = false;
		errorMessage = '';

		try {
			const response = await apiFetch('/api/importBankExcelRows', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					targetType,
					rows: submittedRows
				})
			});

			if (!response.ok) {
				const error = await response.json().catch(() => ({}));
				throw new Error(error.message || '일괄 입력에 실패했습니다.');
			}

			const data = await response.json();
			resultMessage = `${data.insertedCount || 0}건을 입력했습니다. ${data.skippedCount || 0}건은 중복 또는 오류로 제외했습니다.`;
			const outcomes = new Map((data.results || []).map(result => [result.rowId, result]));
			rows = rows.map(row => {
				if (!submittedRows.includes(row)) return row;
				const outcome = outcomes.get(row.id);
				if (outcome?.status === 'inserted' || outcome?.status === 'duplicate') {
					return { ...row, selected: false, status: 'skip', reason: outcome.status === 'inserted' ? '입력 완료' : '이미 입력된 거래' };
				}
				return { ...row, selected: false, status: 'needs_review', reason: outcome?.message || '입력 결과를 확인한 후 다시 시도해 주세요.' };
			});
			if (data.errors?.length) errorMessage = `${data.errors.length}건은 저장하지 못했습니다. 확인 필요 행을 수정한 후 다시 선택해 주세요.`;
			dispatch('dataImported', data);
		} catch (error) {
			console.error('일괄 입력 오류:', error);
			errorMessage = error.message || '거래 내역을 입력하는 중 오류가 발생했습니다.';
		} finally {
			importing = false;
			dispatch('resumeInput');
		}
	}

	function handleAccountChange(row) {
		const subjects = rowSubjects(row)[row.account] || [];
		if (!subjects.includes(row.subject)) {
			row.subject = '';
		}
		rows = rows;
	}

	function clearRows() {
		if (busy) return;
		rows = [];
		file = undefined;
		accountNumber = '';
		resultMessage = '';
		errorMessage = '';
		confirming = false;
		analysisYear = '';
		subjectsByType = { income: {}, spending: {} };
		if (fileInput) {
			fileInput.value = '';
		}
		dispatch('resumeInput');
	}

	function changeFile(event) {
		file = event.currentTarget.files?.[0];
		rows = [];
		accountNumber = '';
		resultMessage = '';
		errorMessage = '';
		confirming = false;
	}

	function statusLabel(status) {
		if (status === 'ready') return '입력 후보';
		if (status === 'needs_review') return '확인 필요';
		return '제외';
	}
</script>

<div class="mt-6 border-t border-gray-200 pt-4">
	<div class="mb-3 flex flex-wrap items-center gap-3">
		<h3 class={`text-xl font-bold ${textColor}`}>{title}</h3>
		<input
			bind:this={fileInput}
			type="file"
			accept=".xls,.xlsx"
			class="file-input file-input-bordered file-input-sm max-w-xs"
			disabled={busy}
			on:change={changeFile}
		/>
		<button type="button" class="btn btn-primary btn-sm" disabled={busy} on:click={analyzeFile}>
			{analyzing ? '분석 중...' : '엑셀 분석'}
		</button>
		{#if rows.length > 0}
			<button type="button" class="btn btn-outline btn-sm" disabled={busy} on:click={clearRows}>비우기</button>
		{/if}
	</div>

	{#if targetType === 'spending'}
		<p class="mb-3 text-sm text-gray-600">입금은 수입, 출금은 지출로 입력합니다. 이자·체크카드 할인도 함께 입력할 수 있습니다. 그 밖의 입금은 이체·환급 여부를 확인한 후 선택해 주세요.</p>
	{/if}
	{#if errorMessage}
		<p role="alert" class="mb-3 text-sm text-red-700">{errorMessage}</p>
	{/if}
	{#if resultMessage}
		<div role="status" class="mb-3 text-sm text-gray-700">
			{#if accountNumber}
				<span class="mr-3 font-semibold">계좌 {accountNumber}</span>
			{/if}
			<span>{resultMessage}</span>
		</div>
	{/if}

	{#if rows.length > 0}
		<div class="mb-3 flex flex-wrap items-center gap-3 text-sm">
			<span>입력 후보 {readyCount}건</span>
			<span>확인 필요 {reviewCount}건</span>
			<span>제외 {skippedCount}건</span>
			<span class="font-semibold">선택 {selectedRows.length}건 (수입 {selectedIncomeCount} · 지출 {selectedRows.length - selectedIncomeCount})</span>
			<button type="button" class="btn btn-success btn-sm" disabled={busy || selectedRows.length === 0 || confirming} on:click={() => confirming = true}>
				{importing ? '입력 중...' : '선택 입력'}
			</button>
		</div>

		{#if confirming}
			<div class="mb-3 flex items-center gap-3 rounded border border-blue-300 bg-blue-50 p-3">
				<span>{analysisYear}년 장부에 수입 {selectedIncomeCount}건, 지출 {selectedRows.length - selectedIncomeCount}건을 입력합니다.</span>
				<button type="button" class="btn btn-primary btn-sm" on:click={importRows}>입력 확인</button>
				<button type="button" class="btn btn-ghost btn-sm" on:click={() => confirming = false}>취소</button>
			</div>
		{/if}
		<fieldset disabled={busy} class="min-w-0" on:input={() => confirming = false} on:change={() => confirming = false}>
		<div class="max-h-96 overflow-auto border border-gray-200">
			<table class="table table-sm">
				<thead class="sticky top-0 bg-white">
					<tr>
						<th>선택</th>
						<th>상태</th>
						<th>종류</th>
						<th>날짜</th>
						<th>계정</th>
						<th>과목</th>
						<th>{targetType === 'spending' ? '이름 / 적요' : fieldLabel}</th>
						<th class="text-right">금액</th>
						<th>통장 내용</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.id)}
						<tr class:bg-gray-50={row.status === 'skip'} class:bg-yellow-50={row.status === 'needs_review'}>
							<td>
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									bind:checked={row.selected}
									disabled={row.status === 'skip'}
								/>
							</td>
							<td>
								<div class="font-semibold">{statusLabel(row.status)}</div>
								{#if row.reason}
									<div class="max-w-44 text-xs text-gray-500">{row.reason}</div>
								{/if}
							</td>
							<td>
								<span class:text-blue-700={row.targetType === 'income'} class:text-red-700={row.targetType === 'spending'}>{row.targetType === 'income' ? '수입' : '지출'}</span>
							</td>
							<td>
								<input type="date" class="input input-bordered input-sm w-36" bind:value={row.date} disabled={row.status === 'skip'} />
							</td>
							<td>
								<select class="select select-bordered select-sm w-28" bind:value={row.account} disabled={row.status === 'skip'} on:change={() => handleAccountChange(row)}>
									<option value="">계정 선택</option>
									{#if row.account && !rowSubjects(row)[row.account]}<option value={row.account}>{row.account} (확인 필요)</option>{/if}
									{#each Object.keys(rowSubjects(row)) as account}
										<option value={account}>{account}</option>
									{/each}
								</select>
							</td>
							<td>
								<select class="select select-bordered select-sm w-44" bind:value={row.subject} disabled={row.status === 'skip'}>
									<option value="">과목 선택</option>
									{#if row.subject && !(rowSubjects(row)[row.account] || []).includes(row.subject)}<option value={row.subject}>{row.subject} (확인 필요)</option>{/if}
									{#each rowSubjects(row)[row.account] || [] as subject}
										<option value={subject}>{subject}</option>
									{/each}
								</select>
							</td>
							<td>
								<input type="text" class="input input-bordered input-sm w-56" bind:value={row.title} disabled={row.status === 'skip'} />
							</td>
							<td>
								<input type="number" min="1" class="input input-bordered input-sm w-32 text-right" bind:value={row.amount} disabled={row.status === 'skip'} />
							</td>
							<td>
								<div class="max-w-64 text-xs">
									<div>{row.raw?.record || row.raw?.content}</div>
									<div class="text-gray-500">{row.raw?.content} {row.raw?.memo}</div>
								</div>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		</fieldset>
	{/if}
</div>
