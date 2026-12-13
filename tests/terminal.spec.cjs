const {test,expect}=require('@playwright/test');
const crypto=require('node:crypto');
const TEST_PIN='739251';
const USER='00000000-0000-4000-8000-000000000001';
const fixture=()=>[
 {serial:'TEST-A',model:'Point Mobile',status:'free',holder:'',shift:'—',issued_at:null,last_move:'2026-11-13T06:00:00.000Z',version:'initial',defect:''},
 {serial:'TEST-B',model:'Point Mobile',status:'free',holder:'',shift:'—',issued_at:null,last_move:'2026-11-13T06:00:00.000Z',version:'initial',defect:''}
];
async function setup(page,{role='owner',count=2,configured=true,sharedBackend,incremental=false}={}){
 const backend=sharedBackend ?? {devices:count===2?fixture():Array.from({length:count},(_,i)=>({...fixture()[0],serial:`TEST-${String(i).padStart(5,'0')}`})),operations:[],online:true,role,configured,audit:[],operators:[],cursor:1,incremental};
 await page.context().route('https://fonts.googleapis.com/**',r=>r.abort());
 await page.context().route('https://sgpkvnymkqwuhepkaoxw.supabase.co/**',async route=>{
  if(!backend.online || (backend.failApply && new URL(route.request().url()).pathname.endsWith('/rpc/scanner_apply')))return route.abort();
  const req=route.request(),url=new URL(req.url());let body={};
  const profile={employee_id:backend.role==='owner'?'TEST-OWNER':'TEST-STAFF',display_name:'Тестовый сотрудник',role:backend.role,session_id:'00000000-0000-4000-8000-000000000001',expires_at:new Date(Date.now()+3600000).toISOString(),terminal_id:'test-terminal'};
  if(url.pathname.endsWith('/rpc/scanner_operator_login')){const args=req.postDataJSON();backend.pinLogin=args;body=backend.idLoginStatus?{status:backend.idLoginStatus}:args.p_pin===TEST_PIN?{status:'ok',token:'a'.repeat(64),profile:{...profile,employee_id:args.p_employee_id}}:{status:'invalid'};if(body.status==='ok')backend.currentProfile=body.profile;}
  else if(url.pathname.endsWith('/rpc/scanner_operator_register')){const args=req.postDataJSON();backend.registration=args;body=backend.registrationStatus?{status:backend.registrationStatus}:{status:'ok',token:'a'.repeat(64),profile:{...profile,employee_id:args.p_employee_id,role:'operator'}};if(body.status==='ok')backend.currentProfile=body.profile;}
  else if(url.pathname.endsWith('/rpc/scanner_operator_status'))body={configured:backend.configured,setup_ready:true};
  else if(url.pathname.endsWith('/rpc/scanner_operator_setup')){body=req.postDataJSON().p_pin===TEST_PIN?{status:'ok',token:'a'.repeat(64),profile}:{status:'invalid'};if(body.status==='ok')backend.currentProfile=body.profile;}
  else if(url.pathname.endsWith('/rpc/scanner_operator_session'))body={profile:backend.currentProfile||profile,server_time:backend.serverNow||await page.evaluate(()=>new Date().toISOString())};
  else if(url.pathname.endsWith('/rpc/scanner_operator_logout'))body={status:'ok'};
  else if(url.pathname.endsWith('/rpc/scanner_workstation_heartbeat'))body=null;
  else if(url.pathname.endsWith('/rpc/scanner_manage_workstations'))body=[];
  else if(url.pathname.endsWith('/rpc/scanner_record_action')){backend.audit.push(req.postDataJSON());body={status:'ok'};}
  else if(url.pathname.endsWith('/rpc/scanner_operator_manage')){const args=req.postDataJSON();if(args.p_action==='list')body=backend.operators;else{backend.operators.push({employee_id:args.p_employee_id,display_name:args.p_name,role:'operator',active:true});body={status:'ok'};}}
  else if(url.pathname.endsWith('/rpc/scanner_record_signed_action')){const op=req.postDataJSON();const payload=JSON.parse(op.p_payload);backend.audit.push(payload);body={status:'applied'};}
  else if(url.pathname.endsWith('/rpc/scanner_owner_audit')){const args=req.postDataJSON();body=backend.audit.filter(e=>!args.p_employee_id||e.operator_employee_id===args.p_employee_id);}
  else if(url.pathname.endsWith('/rpc/scanner_pull')){
   const after=req.postDataJSON().p_after,full=!backend.incremental||after===0||after>backend.cursor;
   body={cursor:backend.cursor,full,devices:full?backend.devices:backend.devices.filter(d=>(d.revision||1)>after)};
  }
  else if(url.pathname.endsWith('/rpc/scanner_apply')){
   const op=req.postDataJSON();backend.operations.push(op);
   const expected=crypto.createHmac('sha256',crypto.createHash('sha256').update('a'.repeat(64)).digest()).update(op.p_payload).digest('hex');
   if(expected!==op.p_signature)throw new Error('Invalid browser signature');
   const conflict=op.p_changes.filter(c=>{const before=backend.devices.find(d=>d.serial===c.serial);return (before?.version||null)!==(c.before?.version||null)});
   if(conflict.length)body={status:'conflict',serials:conflict.map(c=>c.serial)};
   else{for(const c of op.p_changes){backend.devices=backend.devices.filter(d=>d.serial!==c.serial);if(c.after)backend.devices.push({...c.after,revision:++backend.cursor});}body={status:'applied'};}
  }else if(url.pathname.endsWith('/devices')){const after=(url.searchParams.get('serial')||'gt.').slice(3);body=backend.devices.filter(d=>d.serial>after).sort((a,b)=>a.serial.localeCompare(b.serial)).slice(0,Number(url.searchParams.get('limit')||1000));}
  else if(url.pathname.endsWith('/movements'))body=[];
  else if(url.pathname.endsWith('/rpc/scanner_backup'))body=[];
  else throw new Error('Unexpected remote request: '+req.url());
  await route.fulfill({json:body});
 });
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/');
 return {backend,errors};
}
async function login(page,id='TEST-OWNER'){
 await expect(page.locator('#bootOverlay')).toHaveCount(0);
 if(await page.locator('#operatorPanel').isVisible()){
  await page.locator('#operatorEmployeeId').fill(id);
  await page.locator('#operatorPin').fill(TEST_PIN);
  await page.locator('#operatorPin').press('Enter');
 }
 await expect(page.locator('#operatorPanel')).toBeHidden();await expect(page.locator('#syncText')).toHaveText('Подтверждено облаком');await expect(page.locator('#bootOverlay')).toHaveCount(0);
}
async function openView(page, view) {
 await page.locator('#btnMenu').click();
 await page.locator(`[data-view="${view}"]`).click();
}
test('clean boot requires operator ID and PIN before showing inventory',async({page})=>{
 const {errors}=await setup(page);await login(page);await expect(page.locator('#operatorPanel')).toBeHidden();await expect(page.locator('#mTotal')).toHaveText('2');expect(errors).toEqual([]);
});
test('repair is explicit: repeating the repair form never releases the scanner',async({page})=>{
 const {backend,errors}=await setup(page);await login(page);await page.locator('#tabModeDefect').click();await page.locator('#defSn').fill('TEST-A');await page.locator('#defReason').fill('TEST BATTERY FAILURE');await page.locator('#defBtn').click();await expect(page.locator('#mRepair')).toHaveText('1');
 await page.evaluate(()=>syncNow());expect(backend.devices.find(d=>d.serial==='TEST-A').defect).toBe('TEST BATTERY FAILURE');
 await page.waitForTimeout(1300);await page.locator('#defSn').fill('TEST-A');await page.locator('#defBtn').click();await expect(page.locator('#mRepair')).toHaveText('1');expect(errors).toEqual([]);
});
test('offline issue persists across reload, then sends with expected version',async({page})=>{
 const {backend,errors}=await setup(page);await login(page);backend.online=false;
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#mIssued')).toHaveText('1');await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
 // Не даём старому документу отправить операцию за мгновение до выгрузки.
 page.once('framenavigated',()=>{backend.online=true;});
 await page.reload();await expect(page.locator('#operatorPanel')).toBeHidden();await expect(page.locator('#syncDetail')).toContainText('ожидает: 0');expect(backend.devices.find(d=>d.serial==='TEST-A').holder).toBe('TEST-WORKER');expect(backend.operations[0].p_changes[0].before.version).toBe('initial');expect(errors).toEqual([]);
});
test('remote conflict preserves local operation and prevents silent overwrite',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.online=false;
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#mIssued')).toHaveText('1');
 backend.devices[0]={...backend.devices[0],status:'issued',holder:'OTHER-WORKER',version:'other-terminal-version'};backend.online=true;
 await page.evaluate(()=>syncNow());await expect(page.locator('#syncDetail')).toContainText('конфликтов: 1');expect(backend.devices[0].holder).toBe('OTHER-WORKER');expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(1);
});
test('a verified empty server snapshot clears stale devices',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.devices=[];await page.evaluate(()=>syncNow());await expect(page.locator('#mTotal')).toHaveText('0');await expect(page.locator('#syncText')).toHaveText('Подтверждено облаком');
});
test('separate workstations see issue and return without reloading',async({page,browser})=>{
 const other=await browser.newContext();
 try {
  const {backend}=await setup(page,{incremental:true});await login(page);
  const station=await other.newPage();await setup(station,{sharedBackend:backend});await login(station,'TEST-POST-B');
  await station.evaluate(()=>{window.testWorkstation=true;});
  await page.locator('#issWorker').fill('TEST-CROSS-POST');await page.locator('#issSn').fill('TEST-A');await page.locator('#issSn').press('Enter');
  await expect(station.locator('#mIssued')).toHaveText('1',{timeout:9000});
  await expect(station.locator('#tbody tr').filter({hasText:'TEST-A'})).toContainText('TEST-CROSS-POST');
  await station.locator('#retQuery').fill('TEST-A');await station.locator('#retQuery').press('Enter');
  await expect(station.locator('#tTitle')).toContainText('ПРИНЯТ');
  await station.locator('#retQuery').fill('TEST-A');await station.locator('#retQuery').press('Enter');
  await expect(station.locator('#tTitle')).toHaveText('УЖЕ НА СКЛАДЕ');
  await expect(page.locator('#mIssued')).toHaveText('0',{timeout:9000});
  expect(backend.operations).toHaveLength(2);
  expect(await station.evaluate(()=>window.testWorkstation)).toBe(true);
 } finally {await other.close();}
});
test('server time aligns overdue counts and issue timestamps across skewed workstations',async({page,browser})=>{
 const other=await browser.newContext();
 try {
  const serverMs=Date.now();await page.clock.setFixedTime(new Date(serverMs));
  const {backend}=await setup(page,{incremental:true});backend.serverNow=new Date(serverMs).toISOString();
  backend.devices=Array.from({length:21},(_,i)=>{
   const hours=i<17?20:i===17?53:i===18?1:null;
   return {...fixture()[0],serial:`CLOCK-${i}`,status:hours===null?'free':'issued',holder:hours===null?'':`CLOCK-HOLDER-${i}`,issued_at:hours===null?null:new Date(serverMs-hours*3600000).toISOString()};
  });
  await login(page);await expect(page.locator('#mOverdue')).toHaveText('18');
  const station=await other.newPage();await station.clock.setFixedTime(new Date(serverMs-24*3600000));
  await setup(station,{sharedBackend:backend});await login(station,'TEST-CLOCK-SKEW');
  await expect(station.locator('#mOverdue')).toHaveText('18');
  await station.locator('#issWorker').fill('CLOCK-NEW-WORKER');await station.locator('#issSn').fill('CLOCK-19');await station.locator('#issSn').press('Enter');
  await expect.poll(()=>backend.devices.find(d=>d.serial==='CLOCK-19')?.holder).toBe('CLOCK-NEW-WORKER');
  const issuedAt=backend.operations.at(-1).p_changes[0].after.issued_at;
  expect(Math.abs(Date.parse(issuedAt)-serverMs)).toBeLessThan(10000);
  backend.online=false;await station.reload();await expect(station.locator('#operatorPanel')).toBeHidden();await expect(station.locator('#mOverdue')).toHaveText('18');
  await station.locator('#issWorker').fill('CLOCK-OFFLINE-WORKER');await station.locator('#issSn').fill('CLOCK-20');await station.locator('#issSn').press('Enter');
  await expect(station.locator('#mIssued')).toHaveText('21');
  const offlineIssuedAt=await station.evaluate(()=>state.devices.find(d=>d.serial==='CLOCK-20').issued_at);
  expect(Math.abs(Date.parse(offlineIssuedAt)-serverMs)).toBeLessThan(10000);
  backend.online=true;await station.clock.setFixedTime(new Date(serverMs+48*3600000));await station.reload();
  await expect(station.locator('#operatorPanel')).toBeHidden();await expect(station.locator('#mOverdue')).toHaveText('18');
  await expect.poll(()=>backend.devices.find(d=>d.serial==='CLOCK-20')?.holder).toBe('CLOCK-OFFLINE-WORKER');
 } finally {await other.close();}
});
test('a blocked queue does not delay sync of unrelated scanners',async({page})=>{
 const {backend}=await setup(page,{incremental:true});await login(page);backend.online=false;
 await page.locator('#issWorker').fill('TEST-LOCAL');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();
 await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
 backend.devices[0]={...backend.devices[0],status:'issued',holder:'TEST-CLOUD',version:'remote-a',revision:++backend.cursor};backend.online=true;
 await expect(page.locator('#syncText')).toHaveText('Требуется сверка с облаком',{timeout:12000});
 backend.devices[1]={...backend.devices[1],status:'issued',holder:'TEST-SECOND',version:'remote-b',revision:++backend.cursor};
 await expect(page.locator('#mIssued')).toHaveText('2',{timeout:9000});
 expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(1);
 await expect(page.locator('#tbody tr').filter({hasText:'TEST-A'})).toContainText('TEST-LOCAL');
});
test('a conflict blocks only dependent operations and unrelated uploads reach another workstation',async({page,browser})=>{
 const other=await browser.newContext();
 try {
  const {backend}=await setup(page,{incremental:true});await login(page);
  const station=await other.newPage();await setup(station,{sharedBackend:backend});await login(station,'TEST-POST-B');
  backend.online=false;await page.locator('#issWorker').fill('TEST-LOCAL-A');await page.locator('#issSn').fill('TEST-A');await page.locator('#issSn').press('Enter');
  await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
  backend.devices[0]={...backend.devices[0],status:'issued',holder:'TEST-CLOUD-A',version:'remote-a',revision:++backend.cursor};backend.online=true;
  await page.evaluate(()=>syncNow());await expect(page.locator('#syncText')).toHaveText('Требуется сверка с облаком');
  await page.locator('#issWorker').fill('TEST-LOCAL-B');await page.locator('#issSn').fill('TEST-B');await page.locator('#issSn').press('Enter');
  await expect.poll(()=>backend.devices.find(d=>d.serial==='TEST-B')?.holder).toBe('TEST-LOCAL-B');
  await station.evaluate(()=>syncNow());await expect(station.locator('#tbody tr').filter({hasText:'TEST-B'})).toContainText('TEST-LOCAL-B');
  expect(await page.evaluate(async()=>(await readQueueWithKeys()).map(x=>x.value.serials))).toEqual([['TEST-A']]);
  await page.waitForTimeout(1300);await page.locator('#retQuery').fill('TEST-A');await page.locator('#retQuery').press('Enter');
  await expect(page.locator('#syncDetail')).toContainText('ожидает: 2');await page.evaluate(()=>syncNow());
  expect(backend.devices.find(d=>d.serial==='TEST-A').holder).toBe('TEST-CLOUD-A');
  const queue=await page.evaluate(async()=>(await readQueueWithKeys()).map(x=>({serials:x.value.serials,conflict:x.value.conflict||null})));
  expect(queue).toHaveLength(2);expect(queue.every(x=>x.serials.length===1&&x.serials[0]==='TEST-A')).toBe(true);expect(queue[1].conflict).toBeNull();
 } finally {await other.close();}
});
test('cloud reconciliation archives only the conflict and preserves an unrelated pending operation',async({page})=>{
 const {backend}=await setup(page,{incremental:true});await login(page);backend.online=false;
 await page.locator('#issWorker').fill('TEST-LOCAL-A');await page.locator('#issSn').fill('TEST-A');await page.locator('#issSn').press('Enter');
 await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
 backend.devices[0]={...backend.devices[0],status:'issued',holder:'TEST-CLOUD-A',version:'remote-a',revision:++backend.cursor};backend.online=true;
 await page.evaluate(()=>syncNow());await expect(page.locator('#syncText')).toHaveText('Требуется сверка с облаком');
 await page.locator('#issWorker').fill('TEST-LOCAL-B');await page.locator('#issSn').fill('TEST-B');await page.locator('#issSn').press('Enter');
 await page.locator('#syncStatus').click();await page.locator('#btnResolveQueue').click();await page.locator('#confirmDialogOkBtn').click();
 await expect(page.locator('#tbody tr').filter({hasText:'TEST-A'})).toContainText('TEST-CLOUD-A');
 await expect(page.locator('#tbody tr').filter({hasText:'TEST-B'})).toContainText('TEST-LOCAL-B');
 await expect.poll(()=>backend.devices.find(d=>d.serial==='TEST-B')?.holder).toBe('TEST-LOCAL-B');
 await expect(page.locator('#syncText')).toHaveText('Подтверждено облаком');
 expect(await page.evaluate(async()=>{const meta=db.transaction('meta').objectStore('meta');const keys=await requestResult(meta.getAllKeys());return keys.filter(key=>String(key).startsWith('conflict:')).length;})).toBe(1);
});
test('Enter on an exact free serial never returns a similar issued scanner',async({page})=>{
 const {backend}=await setup(page);backend.devices[1]={...backend.devices[1],serial:'OTHER-TEST-A',status:'issued',holder:'TEST-HOLDER',issued_at:new Date().toISOString()};
 await login(page);
 await page.locator('#retQuery').fill('TEST-A');await page.locator('#retQuery').press('Enter');
 await expect(page.locator('#tTitle')).toHaveText('УЖЕ НА СКЛАДЕ');
 await expect(page.locator('#mIssued')).toHaveText('1');
 expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(0);
});
test('a short series of scans keeps focus and records one movement per scanner',async({page})=>{
 const {backend}=await setup(page);await login(page);
 for(const [serial,worker] of [['TEST-A','TEST-FIRST'],['TEST-B','TEST-SECOND']]){
  await expect(page.locator('#issWorker')).toBeFocused();
  await page.locator('#issWorker').fill(worker);await page.locator('#issSn').fill(serial);await page.locator('#issSn').press('Enter');
  await expect(page.locator('#issWorker')).toHaveValue('');
 }
 await expect(page.locator('#mIssued')).toHaveText('2');
 await expect.poll(()=>backend.operations.length).toBe(2);
 await expect(page.locator('#issWorker')).toBeFocused();
});
test('owner maintenance is available after creator ID entry',async({page})=>{
 await setup(page);await login(page);await page.locator('#btnMenu').click();await expect(page.locator('#btnOpenBackup')).toBeVisible();await expect(page.locator('#btnOpenImport')).toBeVisible();
});
test('pagination bounds DOM size and mobile cards expose status and actions',async({page})=>{
 const {errors}=await setup(page,{count:10000});await login(page);await expect(page.locator('#tbody tr')).toHaveCount(100);await expect(page.locator('#pageLabel')).toContainText('из 100');await page.locator('#nextPage').click();await expect(page.locator('#pageLabel')).toContainText('Страница 2');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(390);await expect(page.locator('#tbody tr').first().locator('td[data-label="Статус"]')).toBeVisible();await page.screenshot({path:'test-results/mobile.png',fullPage:false});expect(errors).toEqual([]);
});
test('confirm dialog traps keyboard focus and escape cancels',async({page})=>{
 await setup(page);await login(page);await page.evaluate(()=>{window.testConfirm=askConfirmDialog('Test','Test message')});await expect(page.locator('#confirmDialogModal')).toBeVisible();await page.locator('#confirmDialogOkBtn').focus();await page.keyboard.press('Tab');await expect(page.locator('#confirmDialogCancelBtn')).toBeFocused();await page.keyboard.press('Escape');await expect(page.locator('#confirmDialogModal')).toBeHidden();expect(await page.evaluate(()=>window.testConfirm)).toBe(false);
});
test('verified operator session survives an offline reload',async({page,context})=>{
 await setup(page);await login(page);
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 // context offline is real browser network loss, including reload of static resources.
 await context.setOffline(true);
 await page.reload();
 await expect(page.locator('#operatorPanel')).toBeHidden();
 await expect(page.locator('#mTotal')).toHaveText('2');
 await expect(page.locator('#syncText')).toContainText('Офлайн');
});
test('a new version waits for the scan, reloads automatically and starts offline',async({page,context})=>{
 const deployment='test-deployment-2';
 await page.clock.install();
 const {backend,errors}=await setup(page);await login(page);
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 await page.evaluate(()=>{window.beforeUpdate=true;});
 await page.locator('#issWorker').fill('TEST-IN-PROGRESS');
 await page.locator('#issSn').fill('TEST-A');
 const publish=await context.request.post('/__test_deployment',{data:deployment});
 expect(publish.ok()).toBe(true);
 try {
  await page.clock.fastForward(61000);
  await expect.poll(()=>page.evaluate(async()=>{
   const keys=await caches.keys();return keys.some(key=>key.endsWith('test-deployment-2'));
  })).toBe(true);
  await page.clock.runFor(2000);
  expect(await page.evaluate(()=>window.beforeUpdate)).toBe(true);
  await expect(page.locator('#issWorker')).toHaveValue('TEST-IN-PROGRESS');
  backend.failApply=true;
  await page.locator('#issSn').press('Enter');
  await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
  await page.clock.runFor(10000);
  await expect(page.locator('html')).toHaveAttribute('data-test-deployment',deployment);
  await expect.poll(()=>page.evaluate(()=>window.beforeUpdate)).toBeUndefined();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-test-deployment',deployment);
  await expect(page.locator('#operatorPanel')).toBeHidden();
  await expect(page.locator('#syncDetail')).toContainText('ожидает: 1');
  await expect(page.locator('#mIssued')).toHaveText('1');
  expect(errors).toEqual([]);
 } finally {await context.request.post('/__test_deployment',{data:'reset'});}
});
test('issue and return are reversible without destroying newer versions',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.online=false;
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#mIssued')).toHaveText('1');
 await expect(page.locator('#toast .t-undo')).toBeVisible();await page.keyboard.press('Control+z');await expect(page.locator('#mIssued')).toHaveText('0');
 expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(2);
});
test('replacement of two scanners is sent as one operation',async({page})=>{
 const {backend}=await setup(page);await login(page);
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#toast .t-undo')).toBeVisible();await page.evaluate(()=>syncNow());
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-B');await page.locator('#btnIssue').click();await expect(page.locator('#swapModal')).toBeVisible();await page.locator('#swapConfirm').click();await expect(page.locator('#tTitle')).toContainText('ЗАМЕНА');await page.evaluate(()=>syncNow());
 expect(backend.operations.at(-1).p_changes).toHaveLength(2);expect(backend.devices.find(d=>d.serial==='TEST-A').status).toBe('free');expect(backend.devices.find(d=>d.serial==='TEST-B').holder).toBe('TEST-WORKER');
});
test('swap confirmation is rejected if another workstation refreshed either version',async({page})=>{
 const {backend}=await setup(page,{incremental:true});
 backend.devices[0]={...backend.devices[0],status:'issued',holder:'TEST-WORKER',issued_at:new Date().toISOString()};
 await login(page);
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-B');await page.locator('#issSn').press('Enter');
 await expect(page.locator('#swapModal')).toBeVisible();
 expect(backend.operations).toHaveLength(0);
 backend.devices[0]={...backend.devices[0],version:'updated-while-confirming',revision:++backend.cursor};
 await page.evaluate(()=>syncNow());
 await page.locator('#swapConfirm').click();
 await expect(page.locator('#tTitle')).toHaveText('ОШИБКА ЗАМЕНЫ');
 await expect(page.locator('#mIssued')).toHaveText('1');
 expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(0);
});
test('stale writes in another tab fail before touching the queue',async({page,context})=>{
 const {backend}=await setup(page);await login(page);backend.online=false;
 await page.evaluate(()=>{window.oldSnapshot={...state.devices.find(d=>d.serial==='TEST-A')};});
 const tab=await context.newPage();backend.online=true;await tab.goto('/');await login(tab);await expect(tab.locator('#syncText')).toHaveText('Подтверждено облаком');backend.online=false;
 await tab.locator('#issWorker').fill('TEST-WORKER');await tab.locator('#issSn').fill('TEST-A');await tab.locator('#btnIssue').click();await expect(tab.locator('#toast .t-undo')).toBeVisible();
 const result=await page.evaluate(async()=>{try{await saveDevice({...window.oldSnapshot,status:'repair',defect:'STALE'},'repair','');return 'bad'}catch(e){return e.message}});
 expect(result).toContain('другой вкладке');expect(await page.evaluate(async()=>(await readQueueWithKeys()).length)).toBe(1);
});
test('import refuses to claim success without durable local storage',async({page})=>{
 await setup(page);await login(page);
 await page.evaluate(async()=>{state.dbReady=false;$('impText').value='TEST-NEW-DEVICE';await processImport();});
 await expect(page.locator('#tTitle')).toHaveText('ОШИБКА ИМПОРТА');await expect(page.locator('#mTotal')).toHaveText('2');
});
test('legacy SN; inventory remains visible and returnable',async({page})=>{
 const {backend}=await setup(page);await login(page);
 backend.devices.push({...fixture()[0],serial:'SN;TEST-LEGACY-001',status:'issued',holder:'TEST-LEGACY-WORKER',issued_at:new Date().toISOString()});
 await page.evaluate(()=>syncNow());await expect(page.locator('#mTotal')).toHaveText('3');
 await page.locator('#retQuery').fill('SN;TEST-LEGACY-001');await page.locator('#retQuery').press('Enter');await expect(page.locator('#tTitle')).toContainText('ПРИНЯТ');
 await page.evaluate(()=>syncNow());expect(backend.devices.find(d=>d.serial==='SN;TEST-LEGACY-001').status).toBe('free');
});
test('workspace navigation preserves a partially entered issue and keyboard routes',async({page})=>{
 await setup(page);await login(page);await page.locator('#issWorker').fill('TEST-DRAFT');
 await openView(page,'fleet');await expect(page.locator('#terminalWorkspace')).toBeHidden();await expect(page.locator('#searchTable')).toBeFocused();
 await page.keyboard.press('F2');await expect(page.locator('#terminalWorkspace')).toBeVisible();await expect(page.locator('#retQuery')).toBeFocused();await expect(page.locator('#issWorker')).toHaveValue('TEST-DRAFT');
 await page.keyboard.press('Control+k');await expect(page.locator('#searchTable')).toBeFocused();
});
test('command search executes by keyboard without submitting the issue form',async({page})=>{
 const {backend}=await setup(page);await login(page);await page.keyboard.press('Control+Space');await expect(page.locator('#commandModal')).toBeVisible();
 await page.locator('#commandSearch').fill('принять');await expect(page.locator('.command-result')).toHaveCount(1);await page.locator('#commandSearch').press('Enter');
 await expect(page.locator('#commandModal')).toBeHidden();await expect(page.locator('#retQuery')).toBeFocused();expect(backend.operations).toHaveLength(0);
});
test('focus mode enlarges the work area and escape restores panels without clearing inputs',async({page})=>{
 await setup(page);await login(page);await page.locator('#issWorker').fill('TEST-DRAFT');await page.keyboard.press('F8');
 await expect(page.locator('.workspace-sidebar')).toBeHidden();await expect(page.locator('#fleetRegistry')).toBeHidden();await expect(page.locator('#terminalWorkspace')).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.locator('.workspace-sidebar')).toBeHidden();await expect(page.locator('#fleetRegistry')).toBeVisible();await expect(page.locator('#issWorker')).toHaveValue('TEST-DRAFT');
});
test('sound preference survives reload',async({page})=>{
 await setup(page);await login(page);await page.locator('#soundToggle').click();await expect(page.locator('#soundToggle')).toHaveAttribute('aria-pressed','true');await page.reload();await login(page);await expect(page.locator('#soundToggle')).toHaveAttribute('aria-pressed','true');
});
test('history shows unsent local operations with a pending label',async({page,context})=>{
 await setup(page);await login(page);await context.setOffline(true);
 await page.locator('#issWorker').fill('TEST-WORKER');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#toast .t-undo')).toBeVisible();
 await openView(page,'activity');await expect(page.locator('#activityList')).toContainText('TEST-A');await expect(page.locator('.activity-pending')).toContainText('ожидает отправки');await expect(page.locator('#activityStatus')).toContainText('Офлайн');
});
test('design review screenshots use synthetic inventory only',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});
 const {backend,errors}=await setup(page);await login(page);
 backend.devices=Array.from({length:24},(_,i)=>({...fixture()[0],serial:`DEMO-${String(100001+i)}`,model:i%3===0?'Zebra RS5100':'Point Mobile',status:i%7===0?'repair':i%3===0?'issued':'free',holder:i%7!==0&&i%3===0?`DEMO-${2000+i}`:'',issued_at:i%7!==0&&i%3===0?new Date(Date.now()-i*25*60000).toISOString():null,shift:i%2?'Дневная':'Ночная',defect:i%7===0?'Проверка аккумулятора':''}));
 await page.evaluate(()=>syncNow());await page.screenshot({path:'test-results/terminal-classic-desktop.png',fullPage:false});
 await page.keyboard.press('F8');await page.screenshot({path:'test-results/terminal-classic-focus.png',fullPage:false});await page.keyboard.press('Escape');
 await page.keyboard.press('Control+Space');await page.screenshot({path:'test-results/terminal-classic-commands.png',fullPage:false});await page.keyboard.press('Escape');
 await page.setViewportSize({width:390,height:844});await page.screenshot({path:'test-results/terminal-classic-mobile.png',fullPage:false});expect(errors).toEqual([]);
});
test('disabled ID leaves the working area locked and clears the PIN field',async({page})=>{
 const {backend,errors}=await setup(page);backend.idLoginStatus='disabled';await expect(page.locator('#bootOverlay')).toHaveCount(0);await page.locator('#operatorEmployeeId').fill('TEST-DISABLED');await page.locator('#operatorPin').fill(TEST_PIN);await page.locator('#operatorLoginBtn').click();await expect(page.locator('#operatorPanel')).toBeVisible();await expect(page.locator('#operatorMessage')).toContainText('отключён');await expect(page.locator('#operatorPin')).toHaveValue('');expect(errors).toEqual([]);
});

test('staff cannot see owner controls and operation proof captures verified staff ID',async({page})=>{
 const {backend}=await setup(page,{role:'operator'});await login(page,'TEST-STAFF');await expect(page.locator('[data-view="ownerAudit"]')).toBeHidden();await expect(page.locator('[data-view="operators"]')).toBeHidden();
 await page.locator('#issWorker').fill('RECIPIENT-ID');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#toast .t-undo')).toBeVisible();await page.evaluate(()=>syncNow());
 await expect.poll(()=>backend.operations.length).toBeGreaterThan(0);const payload=JSON.parse(backend.operations[0].p_payload);expect(payload.employee_id).toBe('TEST-STAFF');expect(payload.changes[0].after.holder).toBe('RECIPIENT-ID');expect(backend.operations[0].p_payload).not.toContain(TEST_PIN);
});
test('creator can see registered employees and the access control',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.operators=[{employee_id:'TEST-NEW',display_name:'',role:'operator',active:true}];await openView(page,'operators');await expect(page.locator('#operatorList')).toContainText('TEST-NEW');await expect(page.locator('[data-operator-action="disable"]')).toBeVisible();
});

test('owner journal filters by the operator ID and shows actual changes',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.audit=[{id:1,operator_employee_id:'TEST-STAFF',display_name:'Сотрудник',action:'issue',outcome:'ok',occurred_at:new Date().toISOString(),details:{serial:'TEST-A',before:{status:'free'},after:{status:'issued'}}}];
 await openView(page,'ownerAudit');await expect(page.locator('#ownerAuditList')).toContainText('TEST-STAFF');await page.locator('#ownerAuditList details summary').click();await expect(page.locator('#ownerAuditList .audit-diff')).toContainText('Свободен');await expect(page.locator('#ownerAuditList .audit-diff')).toContainText('Выдан');
 await page.locator('#ownerAuditEmployee').fill('OTHER-ID');await page.locator('#refreshOwnerAudit').click();await expect(page.locator('#ownerAuditList')).toContainText('действий нет');
});
test('changing operator keeps the previous signed outbox author',async({page})=>{
 const {backend}=await setup(page);await login(page);backend.online=false;await page.locator('#issWorker').fill('RECIPIENT');await page.locator('#issSn').fill('TEST-A');await page.locator('#btnIssue').click();await expect(page.locator('#toast .t-undo')).toBeVisible();
 await page.locator('#operatorLogout').click();await expect(page.locator('#operatorPanel')).toBeVisible();
 const queue=await page.evaluate(()=>readQueueWithKeys());const op=queue.find(x=>x.value.type==='operation').value;expect(JSON.parse(op.proof.payload).employee_id).toBe('TEST-OWNER');expect(queue.some(x=>x.value.type==='operator_action')).toBe(true);
 backend.online=true;backend.role='operator';await login(page,'TEST-STAFF');await page.evaluate(()=>syncNow());expect(JSON.parse(backend.operations[0].p_payload).employee_id).toBe('TEST-OWNER');
});
test('operator access review uses only synthetic accounts and audit records',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});const {backend}=await setup(page);await expect(page.locator('#bootOverlay')).toHaveCount(0);await page.screenshot({path:'test-results/operator-login.png',fullPage:false});await login(page);
 backend.audit=[{id:2,operator_employee_id:'TEST-STAFF',display_name:'Тестовый оператор',action:'issue',outcome:'ok',occurred_at:new Date().toISOString(),details:{serial:'DEMO-100004',before:{status:'free',holder:''},after:{status:'issued',holder:'DEMO-2003'}}},{id:1,operator_employee_id:'TEST-OWNER',display_name:'Создатель',action:'operator_create',outcome:'ok',occurred_at:new Date().toISOString(),details:{employee_id:'TEST-STAFF'}}];
 await openView(page,'ownerAudit');await expect(page.locator('#ownerAuditList')).toContainText('TEST-STAFF');await page.locator('#ownerAuditList details summary').first().click();await page.screenshot({path:'test-results/operator-audit.png',fullPage:false});
});

test('creator signs in with the existing PIN and no setup key',async({page})=>{
 const {backend,errors}=await setup(page);await login(page);expect(backend.pinLogin).toMatchObject({p_employee_id:'TEST-OWNER',p_pin:TEST_PIN});await expect(page.locator('#operatorSetupKey')).toHaveCount(0);expect(errors).toEqual([]);
});

test('an incorrect PIN keeps the equipment register locked',async({page})=>{
 const {backend}=await setup(page);await expect(page.locator('#bootOverlay')).toHaveCount(0);
 await page.locator('#operatorEmployeeId').fill('TEST-OWNER');await page.locator('#operatorPin').fill('111111');await page.locator('#operatorPin').press('Enter');
 await expect(page.locator('#operatorMessage')).toContainText('Проверьте ID и PIN');
 await expect(page.locator('#operatorPanel')).toBeVisible();await expect(page.locator('#appContent')).toHaveAttribute('inert','');
 expect(backend.pinLogin.p_employee_id).toBe('TEST-OWNER');
});

test('employee chooses and repeats a PIN on first entry',async({page})=>{
 const {backend,errors}=await setup(page,{role:'operator'});await expect(page.locator('#bootOverlay')).toHaveCount(0);
 await page.locator('#operatorEmployeeId').fill('TEST-STAFF');await page.locator('#operatorEmployeeId').press('Enter');await expect(page.locator('#operatorPin')).toBeFocused();expect(backend.pinLogin).toBeUndefined();
 await page.locator('#operatorEnroll').click();await page.locator('#operatorPin').fill(TEST_PIN);await page.locator('#operatorPinRepeat').fill('111111');await page.locator('#operatorLoginBtn').click();
 await expect(page.locator('#operatorMessage')).toContainText('не совпадают');expect(backend.registration).toBeUndefined();
 await page.locator('#operatorPin').fill(TEST_PIN);await page.locator('#operatorPinRepeat').fill(TEST_PIN);await page.locator('#operatorPinRepeat').press('Enter');
 await expect(page.locator('#operatorPanel')).toBeHidden();expect(backend.registration).toMatchObject({p_employee_id:'TEST-STAFF',p_pin:TEST_PIN});
 await expect(page.locator('[data-owner-only]:visible')).toHaveCount(0);await expect(page.locator('#operatorPin')).toHaveValue('');expect(errors).toEqual([]);
});

test('invalid employee ID is explained before calling the server',async({page})=>{
 const {backend}=await setup(page);await expect(page.locator('#bootOverlay')).toHaveCount(0);await page.locator('#operatorEmployeeId').fill('BAD ID');await page.locator('#operatorPin').fill(TEST_PIN);await page.locator('#operatorLoginBtn').click();await expect(page.locator('#operatorMessage')).toContainText('Проверьте ID');expect(backend.pinLogin).toBeUndefined();
});

test('four original themes work before login and persist after reload',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 const {errors}=await setup(page);await page.locator('#operatorPanel [data-open-themes]').click();await expect(page.locator('#themeModal')).toBeVisible();await expect(page.locator('.theme-card')).toHaveCount(4);const backgrounds=new Set();
 for(const id of ['berry','sapphire','carbon','quartz']){const button=page.locator(`#themeModal [data-set-theme="${id}"]`);await button.click();await expect(page.locator('html')).toHaveAttribute('data-theme',id);backgrounds.add(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor));await expect(button).toHaveAttribute('aria-pressed','true');}
 expect(backgrounds.size).toBe(4);await page.locator('[data-theme-filter="light"]').click();await expect(page.locator('.theme-card:visible')).toHaveCount(1);await page.locator('[data-theme-filter="dark"]').click();await expect(page.locator('.theme-card:visible')).toHaveCount(3);await page.keyboard.press('Escape');await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme','quartz');expect(errors).toEqual([]);
});
test('theme choice preserves the current scan and is usable on a narrow screen',async({page})=>{
 await setup(page);await login(page);await page.locator('#issWorker').fill('TEST-RECIPIENT');await page.locator('#btnMenu').click();await page.locator('#menuPop [data-open-themes]').click();await page.locator('#themeModal [data-set-theme="quartz"]').click();await page.keyboard.press('Escape');await expect(page.locator('#issWorker')).toHaveValue('TEST-RECIPIENT');await page.setViewportSize({width:390,height:844});await page.locator('#btnMenu').click();await page.locator('#menuPop [data-open-themes]').click();await expect(page.locator('#themeModal')).toBeVisible();expect(await page.evaluate(()=>document.body.scrollWidth)).toBe(390);await page.locator('#themeModal [data-set-theme="sapphire"]').click();await expect(page.locator('html')).toHaveAttribute('data-theme','sapphire');
});
test('theme review captures synthetic screens with different palettes and geometry',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});await setup(page);await login(page);
 for(const id of ['berry','sapphire','carbon','quartz']){await page.evaluate(id=>applyTheme(id,false),id);await page.screenshot({path:`test-results/theme-${id}.png`,fullPage:false});}
 await page.locator('#btnMenu').click();await page.locator('#menuPop [data-open-themes]').click();await page.screenshot({path:'test-results/theme-gallery.png',fullPage:false});
});
