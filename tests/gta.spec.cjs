const { test, expect } = require('@playwright/test');

const root = '/sklad-terminal/';
const terminal = root + 'terminal/';
const issued = '0123456789';
const another = '0123456790';

async function synthetic(context, baseURL, options = {}) {
  const origin = new URL(baseURL).origin;
  const now = new Date().toISOString();
  const profile = {
    employeeId: 'QA01', displayName: 'Тестовый оператор', role: 'operator',
    sessionId: 'qa-session', terminalId: 'qa-terminal', expiresAt: '2099-01-01T00:00:00.000Z',
  };
  const devices = options.devices || [issued, another].map((serial, index) => ({
    serial, model: 'Point', status: 'issued', holder: 'QA-HOLDER-' + index,
    shift: 'День', issuedAt: now, lastMove: now, defect: '', version: 'qa-' + index,
    revision: index + 1, deletedAt: null,
  }));
  const writes = [];
  if (options.session) await context.addInitScript(() => {
    localStorage.setItem('sklad.session', 'synthetic-token');
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) {
      if (options.update && url.pathname === terminal + 'build-id.txt') {
        return route.fulfill({ body: 'synthetic-next-release' });
      }
      return route.continue();
    }
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (options.offline) return route.abort('internetdisconnected');
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (!url.pathname.includes('/api/trpc/')) return route.abort();
    const methods = url.pathname.split('/').at(-1).split(',');
    const responses = methods.map(method => {
      const values = {
        'auth.session': { profile, serverTime: now },
        'devices.pull': { full: true, cursor: 2, devices },
        'reports.debts': { rows: [], serverTime: now },
      };
      if (method === 'devices.applyOperation') {
        const raw = request.postDataJSON();
        const operation = raw.json ?? raw[0]?.json;
        writes.push(operation);
        for (const change of operation.changes) {
          const index = devices.findIndex(device => device.serial === change.serial);
          devices[index] = { ...devices[index], ...change.after, version: operation.id + ':' + change.serial };
        }
        values[method] = { status: 'applied' };
      }
      return { result: { data: { json: values[method] ?? [] } } };
    });
    return route.fulfill({ json: url.searchParams.has('batch') ? responses : responses[0], headers });
  });
  return writes;
}

test('старый адрес открывает GTA-терминал', async ({ page, context, baseURL }) => {
  await synthetic(context, baseURL);
  await page.goto(root);
  await expect(page).toHaveURL(/\/terminal\/#\/login$/);
  await expect(page.getByLabel('ID сотрудника')).toBeVisible();
});

test('новая сборка не перезагружает введённый скан', async ({ page, context, baseURL }) => {
  await synthetic(context, baseURL, { session: true, update: true });
  let documents = 0;
  page.on('request', request => { if (request.resourceType() === 'document') documents++; });
  await page.goto(terminal);
  const input = page.locator('#scanner-input-issue');
  await expect(page.getByText('Доступна новая версия.', { exact: false })).toBeVisible();
  await input.fill('123456');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(input).toHaveValue('123456');
  expect(documents).toBe(1);
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect(input).toHaveValue('123456');
  expect(documents).toBe(1);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await expect.poll(() => documents).toBe(2);
  await expect(input).toBeVisible();
  await expect(input).toHaveValue('');
});

test('страница и стили открываются без сети, сеанс возобновляется с сетью', async ({ page, context, baseURL }) => {
  const network = { session: true };
  await synthetic(context, baseURL, network);
  await page.goto(terminal);
  await expect(page.locator('#scanner-input-issue')).toBeVisible();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  network.offline = true;
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.reload();
  await expect(page.getByText('Нет связи для проверки сеанса.', { exact: false })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'gta');
  network.offline = false;
  await context.setOffline(false);
  await expect(page.locator('#scanner-input-issue')).toBeVisible();
});

test('приёмка на первом экране телефона, оба поля сохраняют введённый текст', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await synthetic(context, baseURL, { session: true });
  await page.goto(terminal);
  const issue = page.locator('#scanner-input-issue');
  const returnInput = page.locator('#scanner-input-return');
  await issue.fill('123456');
  const switcher = page.getByRole('group', { name: 'Режим сканирования' });
  await switcher.getByRole('button', { name: 'Приёмка' }).click();
  await expect(returnInput).toBeFocused();
  await expect(returnInput).toBeInViewport();
  await expect(issue).toHaveValue('123456');
  await expect(page.locator('.fleet-mobile-detail').filter({ hasText: 'QA-HOLDER-0' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await page.getByRole('columnheader', { name: 'Статус' }).evaluate((cell) => {
    const text = document.createRange();
    text.selectNodeContents(cell);
    return text.getBoundingClientRect().right <= cell.getBoundingClientRect().right;
  })).toBe(true);
  await page.keyboard.press('F2');
  await expect(issue).toBeFocused();
  await page.keyboard.press('F8');
  await expect(returnInput).toBeFocused();
});

test('быстрый приём двух сканов и повтор не дублируют отправку', async ({ page, context, baseURL }) => {
  const writes = await synthetic(context, baseURL, { session: true });
  await page.goto(terminal);
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
  await expect(page.locator('.connection-badge')).toHaveText('База подключена');
  await page.getByRole('button', { name: 'Быстрый приём' }).click();
  const input = page.locator('#scanner-input-return');
  for (const serial of [issued, issued, another]) {
    await input.fill(serial);
    await input.press('Enter');
    await expect(input).toHaveValue('');
  }
  await expect.poll(() => writes.length).toBe(2);
  expect(writes.map(operation => operation.changes[0].serial)).toEqual([issued, another]);
});

test('очередь переживает офлайн-перезапуск и отправляется после проверки сеанса', async ({ page, context, baseURL }) => {
  const network = { session: true };
  const writes = await synthetic(context, baseURL, network);
  await page.goto(terminal);
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.getByRole('button', { name: 'Быстрый приём' }).click();
  network.offline = true;
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  const input = page.locator('#scanner-input-return');
  await input.fill(issued);
  await input.press('Enter');
  await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'pending');
  expect(writes).toHaveLength(0);
  await page.reload();
  await expect(page.getByText('Нет связи для проверки сеанса.', { exact: false })).toBeVisible();
  network.offline = false;
  await context.setOffline(false);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes[0].serial).toBe(issued);
});

test('полный неизвестный или списанный номер не подменяется совпадением по окончанию', async ({page,context,baseURL}) => {
  const absentPoint = '4123456789';
  const retiredPoint = '5123456789';
  const activeA = '12344123456789';
  const activeB = '12345123456789';
  const now = new Date().toISOString();
  const devices = [
    {serial:activeA, model:'Zebra', status:'issued', deletedAt:null},
    {serial:activeB, model:'Zebra', status:'issued', deletedAt:null},
    {serial:retiredPoint, model:'Point', status:'free', deletedAt:now},
  ].map((d,i)=>({...d,holder:'QA-HOLDER-'+i,shift:'День',issuedAt:now,lastMove:now,defect:'',version:'qa-'+i,revision:i+1}));
  const writes = await synthetic(context, baseURL, {session:true,devices});
  await page.goto(terminal);
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state','saved');
  const input = page.locator('#scanner-input-return');
  const confirm = page.getByRole('button', {name:'Принять на склад', exact:true});
  for (const [serial,message] of [[absentPoint,'Сотрудник или сканер не найден'],[retiredPoint,'Этот сканер удалён из базы']]) {
    await input.fill(serial);
    await input.press('Enter');
    await expect(page.getByText(message,{exact:true})).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect(writes).toHaveLength(0);
  }
  await input.fill('4123456789'.slice(-8));
  await input.press('Enter');
  const matches = page.getByRole('group', {name:'Варианты сканеров'});
  await expect(matches.getByRole('button', {name:new RegExp(activeA)})).toBeVisible();
  await expect(matches.getByRole('button', {name:new RegExp(activeB)})).toBeVisible();
  await expect(confirm).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await page.keyboard.press('Escape');
  await input.fill(activeA);
  await input.press('Enter');
  await expect(confirm).toBeVisible();
  await confirm.click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].changes[0].serial).toBe(activeA);
});

test('выдача и подтверждённая приёмка по точному номеру', async ({page,context,baseURL}) => {
  const now=new Date().toISOString();
  const writes=await synthetic(context,baseURL,{session:true,devices:[{serial:issued,model:'Point',status:'free',deletedAt:null,holder:'',shift:'День',issuedAt:null,lastMove:now,defect:'',version:'qa-0',revision:1}]});
  await page.goto(terminal);
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state','saved');
  const issue=page.locator('#scanner-input-issue');
  await issue.fill(issued);
  await issue.press('Enter');
  await page.locator('#holder').fill('QA-NEW-HOLDER');
  await page.getByRole('button',{name:'Подтвердить выдачу'}).click();
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0].changes[0].after).toMatchObject({serial:issued,holder:'QA-NEW-HOLDER',status:'issued'});
  const ret=page.locator('#scanner-input-return');
  await ret.fill(issued);
  await ret.press('Enter');
  await page.getByRole('button',{name:'Принять на склад'}).click();
  await expect.poll(()=>writes.length).toBe(2);
  expect(writes[1].changes[0].after).toMatchObject({serial:issued,status:'free'});
});
