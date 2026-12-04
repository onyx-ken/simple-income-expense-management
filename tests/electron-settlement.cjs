// Real ACE + Electron integration; only temporary MDB copies may be changed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { _electron } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { unzipSync, strFromU8 } = require('../backend/node_modules/fflate');
const root = path.resolve(__dirname,'..');
const output = path.join(root,'outputs/settlement_feature_20261204');
const downloadDir = fs.mkdtempSync(path.join(output,'work/downloads-'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'et-am-settlement-'));
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sources = [2025,2026].map(y=>path.join(root,`backend/mdb/tre${y}.mdb`));
const hashes = sources.map(hash);
sources.forEach(p=>fs.copyFileSync(p,path.join(temp,path.basename(p))));
const report = { checks:[], totals:null, pages:[], sourceHashes:hashes };
let electron;
async function get(query='') { const r=await fetch(`http://localhost:4000/api/settlement?opYear=2026${query}`); const m=await r.json();assert.equal(r.status,200,JSON.stringify(m));return m; }
async function run() {
    electron = await _electron.launch({executablePath:process.env.ET_AM_PACKAGED_EXE || require('electron'),args:process.env.ET_AM_PACKAGED_EXE?[]:[path.join(__dirname,'electron-fixture.cjs')],env:{...process.env,NODE_ENV:'test',ET_AM_MDB_DIR:temp},timeout:30000});
    report.nativeLog='';electron.process().stderr?.on('data',s=>report.nativeLog+=s.toString());
    const page=await electron.firstWindow();
    page.setDefaultTimeout(15000);
    await electron.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>{w.webContents.backgroundThrottling=false;w.hide();}));
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    await page.locator('#yearSelect').selectOption('2026');
    await page.getByRole('button',{name:'결산',exact:true}).click();
    await page.getByRole('article',{name:'결산보고 미리보기'}).waitFor({timeout:60000});
    const model=await get(); report.totals=model.totals;
    fs.writeFileSync(path.join(output,'live_snapshot.json'),JSON.stringify(model,null,2));
    assert.deepEqual(model.totals,{opening:5188226,income:212115860,expense:188419725,receipts:217304086,closing:28884361});
    assert.equal(model.canExport,true,JSON.stringify(model.checks));
    const audio=model.groups.find(g=>g.account==='특별').expense.find(c=>c.subject==='음향개선비');
    assert.equal(audio.amount,22359040);assert.equal(audio.count,18);
    assert.equal(await page.getByLabel('결산 시작일').inputValue(),'2025-12-01');
    assert.equal(await page.getByLabel('결산 종료일').inputValue(),'2026-11-30');
    assert.equal(await page.locator('article').getByText(/산불/).count(),0);
    report.checks.push('실제 MDB 합계·음향 18건·0원 과목 숨김·기본 회계연도');
    const capture=async name=>{if(process.env.ET_AM_PACKAGED_EXE)return;const grab=()=>electron.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG().toString('base64'));await grab();await new Promise(r=>setTimeout(r,150));const b64=await grab();fs.writeFileSync(path.join(output,name),Buffer.from(b64,'base64'));};
    await capture('screen_summary.png');
    await page.getByRole('button',{name:'음향개선비',exact:true}).click();
    await page.getByRole('dialog').waitFor();
    await page.getByLabel('근거 거래 검색').fill('믹스기');
    assert.ok(await page.getByRole('dialog').getByText('믹스기교체 영상카메',{exact:true}).isVisible());
    await page.getByRole('button',{name:'월별 합계',exact:true}).click();
    await page.getByRole('button',{name:'거래 상세 닫기'}).click();
    report.checks.push('과목 → 개별 거래·검색·월별 합계·닫기 포커스');
    await page.getByRole('tab',{name:'세부항목',exact:true}).click();
    const note=page.getByLabel('음향개선비 세부 설명');
    const text='음향·영상 공사 계약금 및 잔금, 신디·믹서·마이크·스피커·케이블 및 작업 부대비용. 총 18건.';
    await note.fill(text);
    await page.getByRole('tab',{name:'결산보고',exact:true}).click();
    await page.getByRole('tab',{name:'세부항목',exact:true}).click();
    assert.equal(await note.inputValue(),text);
    for(const [label,kind] of [['결산보고','summary'],['세부항목','detail']]) {
        await electron.evaluate(({BrowserWindow},{output})=>{const session=BrowserWindow.getAllWindows()[0].webContents.session;session.once('will-download',(event,item)=>item.setSavePath(output+'/'+item.getFilename()));return true;},{output:downloadDir});
        await page.getByRole('button',{name:`${label} DOCX 저장`,exact:true}).click();
        const filename=`2026. 수입지출 결산보고${kind==='detail'?' 세부항목(최종)':''}.docx`;
        const target=path.join(downloadDir,filename);let complete=false;
        for(let i=0;i<100;i++){try{unzipSync(fs.readFileSync(target));complete=true;break;}catch{}const alert=await page.getByRole('alert').allTextContents();if(alert.length)throw new Error(alert.join(';'));await new Promise(r=>setTimeout(r,100));}
        assert.ok(complete,'Native Electron download must complete');
        fs.copyFileSync(target,path.join(output,filename));
        const xml=strFromU8(unzipSync(fs.readFileSync(target))['word/document.xml']);
        assert.ok(xml.includes('22,359,040')); if(kind==='detail') assert.ok(xml.includes(text));
        report.checks.push(`${label} 실제 DOCX 다운로드`);
    }
    // Call real print route and real iframe print handler, suppress only native dialog.
    await page.evaluate(()=>{window.__printed=0;window.__printHtml=[];const d=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'contentWindow');Object.defineProperty(HTMLIFrameElement.prototype,'contentWindow',{get(){const w=d.get.call(this);if(w)w.print=()=>{window.__printed++;window.__printHtml.push(w.document.documentElement.outerHTML);};return w;}});});
    for(const label of ['결산보고','세부항목']) {
        await page.getByRole('button',{name:`${label} 인쇄`,exact:true}).click();
        await page.getByRole('status').filter({hasText:'인쇄 창을 열었습니다'}).waitFor();
        assert.equal(await note.inputValue(),text);
    }
    assert.equal(await page.evaluate(()=>window.__printed),2);
    const htmls=await page.evaluate(()=>window.__printHtml);
    for(let i=0;i<htmls.length;i++) {
        fs.writeFileSync(path.join(output,`print_${i}.html`),htmls[i]);
        const pdf=await electron.evaluate(async({BrowserWindow},{html})=>{const w=new BrowserWindow({show:false});try{await w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));await w.webContents.executeJavaScript('document.fonts.ready');return (await w.webContents.printToPDF({printBackground:true,preferCSSPageSize:true})).toString('base64');}finally{w.destroy();}},{html:htmls[i]});
        fs.writeFileSync(path.join(output,`print_${i}.pdf`),Buffer.from(pdf,'base64'));
    }
    report.checks.push('결산보고·세부항목 인쇄 경로와 실제 PDF 렌더링·설명 보존');
    await page.getByLabel('결산 시작일').fill('2026-03-01');
    assert.equal(await page.getByRole('button',{name:'결산보고 DOCX 저장',exact:true}).isDisabled(),true);
    await page.getByRole('button',{name:'결산 조회',exact:true}).click();
    await page.getByRole('tabpanel').waitFor();
    const partial=await get('&start=2026-03-01&end=2026-11-30');
    assert.equal(partial.totals.closing,28884361);
    assert.equal(partial.canExport,true);
    assert.notEqual(partial.totals.opening,5188226);
    await page.getByRole('button',{name:'기본 회계연도',exact:true}).click();
    await page.getByRole('tabpanel').waitFor();
    await page.getByRole('tab',{name:'검증 및 원장'}).click();
    await page.getByText('계산 검증 완료',{exact:true}).waitFor();
    await capture('screen_verification.png');
    report.checks.push('사용자 지정 기간 기초잔액 재계산·기본 기간 복원·검증 화면');
    // Stale export must never use a previously displayed balance.
    const stale=await fetch('http://localhost:4000/api/settlement/export?opYear=2026',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'summary',format:'docx',fingerprint:'old',start:model.start,end:model.end})});
    assert.equal(stale.status,409);
    await page.getByLabel('결산 작업 연도').selectOption('2027');
    await page.getByRole('alert').filter({hasText:'2027년 회계 자료가 없습니다'}).waitFor({timeout:60000});
    assert.equal(await page.getByLabel('결산 시작일').inputValue(),'2026-12-01');
    await page.getByLabel('결산 작업 연도').selectOption('2026');
    await page.getByRole('tabpanel').waitFor({timeout:60000});
    await page.getByRole('tab',{name:'결산보고',exact:true}).click();
    await page.getByRole('article',{name:'결산보고 미리보기'}).waitFor({timeout:60000});
    report.checks.push('장부 변경시 출력 거부·연도 전환 기본 날짜·자료 없는 연도 안내·복구');
    await page.setViewportSize({width:1000,height:850});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
    await capture('screen_compact.png');
    assert.deepEqual(errors,[]);
    report.checks.push('1000px 창 배치·런타임 오류 없음');
}
run().then(()=>{report.success=true;}).catch(e=>{report.success=false;report.error=e.stack;process.exitCode=1;}).finally(async()=>{if(electron)await electron.close();assert.deepEqual(sources.map(hash),hashes,'Source MDB must remain unchanged');fs.writeFileSync(path.join(output,process.env.ET_AM_PACKAGED_EXE?'packaged_test.json':'integration_test.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));});
