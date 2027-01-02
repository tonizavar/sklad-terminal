const { test, expect } = require('@playwright/test');

const root = '/sklad-terminal/';
const terminal = root + 'terminal/';
const issued = '0123456789';
const another = '0123456790';

async function synthetic(context, baseURL, options = {}) {
  const origin = new URL(baseURL).origin;
  const now = options.serverTime || new Date().toISOString();
  const profile = {
    employeeId: 'QA01', displayName: 'Тестовый оператор', role: options.role || 'operator',
    sessionId: 'qa-session', terminalId: 'qa-terminal', expiresAt: options.expiresAt || '2099-01-01T00:00:00.000Z',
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
      if (options.update && url.pathname === terminal + 'index.html') {
        options.probes = (options.probes || 0) + 1;
        const id = options.ready ? 'synthetic-next-release' : 'previous';
        return route.fulfill({ contentType: 'text/html', body: '<meta name="terminal-build" content="' + id + '">' });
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
    if (methods.includes('devices.applyOperation') && options.beforeApply) await options.beforeApply();
    const responses = methods.map(method => {
      if (options.requests) options.requests.push(method);
      if (method === 'auth.session' && options.unauthorized) {
        return { error: { json: { message: 'Сеанс завершён', code: -32001,
          data: { code: 'UNAUTHORIZED', httpStatus: 401, path: method } } } };
      }
      if (options.fail?.includes(method)) {
        return { error: { json: { message: 'Сбой тестового API', code: -32603,
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: method } } } };
      }
      const values = {
        'auth.session': options.loginResponse?.status === 'ok'
          ? { profile: options.loginResponse.profile, serverTime: options.loginResponse.serverTime }
          : { profile, serverTime: now },
        'auth.login': options.loginResponse ?? { status: 'ok', profile, serverTime: now, token: 'synthetic-token' },
        'auth.logout': { status: 'ok' },
        'auth.heartbeat': { serverTime: now },
        'devices.pull': { full: true, cursor: options.revision ?? devices.length, devices },
        'reports.debts': { rows: devices.filter(d => d.status === 'issued' && !d.deletedAt), serverTime: now },
        'reports.fleet': devices.filter(d => !d.deletedAt),
        'reports.movements': options.movements || [],
        'operators.list': options.operators || [],
        'reports.holderViolations': { count: 0 },
        'backups.list': options.backups || [],
      };
      if (method === 'reports.movements' && options.shiftRows) {
        const input = JSON.parse(url.searchParams.get('input'));
        const range = (input[methods.indexOf(method)] ?? input).json;
        options.ranges?.push(range);
        values[method] = options.shiftRows.filter(row => row.occurredAt >= range.from && row.occurredAt < range.to)
          .sort((a, b) => b.id - a.id).slice(0, range.limit);
      }
      if (method === 'devices.applyOperation') {
        const raw = request.postDataJSON();
        const operation = raw.json ?? raw[0]?.json;
        writes.push(operation);
        if (options.conflict) {
          return { result: { data: { json: { status: 'conflict', serials: operation.changes.map(c => c.serial) } } } };
        }
        for (const change of operation.changes) {
          const index = devices.findIndex(device => device.serial === change.serial);
          const row = { ...devices[index], ...change.after, version: operation.id + ':' + change.serial,
            deletedAt: change.after ? null : change.ts, revision: devices.length + 1 };
          if (index >= 0) devices[index] = row;
          else devices.push(row);
        }
        values[method] = { status: 'applied' };
      }
      return { result: { data: { json: values[method] ?? [] } } };
    });
    return route.fulfill({ json: url.searchParams.has('batch') ? responses : responses[0], headers });
  });
  return writes;
}

test('старый адрес открывает терминал', async ({ page, context, baseURL }) => {
  await synthetic(context, baseURL);
  await page.goto(root);
  await expect(page).toHaveURL(/\/terminal\/#\/login$/);
  await expect(page.getByLabel('ID сотрудника')).toBeVisible();
});

function scanner(serial, status = 'free', extra = {}) {
  const active = status === 'issued';
  const now = new Date().toISOString();
  return {
    serial, model: serial.startsWith('MEK') ? 'Meferi' : 'Point', status, deletedAt: null, defect: '',
    holder: active ? 'QA-HOLDER' : '', shift: active ? 'День' : '—', issuedAt: active ? now : null,
    lastMove: now, version: 'qa-' + serial, revision: 1, ...extra,
  };
}

async function startPost({ context, page, baseURL }, options = {}) {
  const writes = await synthetic(context, baseURL, { session: true, ...options });
  await page.goto(terminal);
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
  return writes;
}

async function scan(page, field, code) {
  const input = page.locator('#scanner-input-' + field);
  await input.fill(code);
  await input.press('Enter');
}

test.describe('бейджи, совпадающие с архивными записями', () => {
  const badge = '0071359';
  const archived = serial => scanner(serial, 'free', { deletedAt: new Date().toISOString() });

  for (const [mode, code] of [['скан с Enter', badge], ['ручной ввод', '719283']]) {
    test(mode + ' выдаёт выбранный сканер ровно один раз', async ({ context, page, baseURL }) => {
      const writes = await startPost({ context, page, baseURL }, {
        devices: [scanner(issued), archived(code), scanner('987' + code.padStart(7, '0'))],
      });
      await scan(page, 'issue', issued);
      await expect(page.locator('#holder')).toBeFocused();
      if (mode === 'скан с Enter') {
        await page.keyboard.type(code);
        await page.keyboard.press('Enter');
      } else {
        await page.locator('#holder').fill(' ' + code + ' ');
        await page.getByRole('button', { name: 'Подтвердить выдачу' }).click();
      }
      await expect.poll(() => writes.length, { timeout: 2500 }).toBe(1);
      expect(writes[0].changes).toHaveLength(1);
      expect(writes[0].changes[0]).toMatchObject({ serial: issued, worker: code,
        after: { serial: issued, status: 'issued', holder: code } });
      await expect(page.locator('#scanner-input-issue')).toBeFocused();
      await expect(page.getByText('Это номер сканера.', { exact: false })).toHaveCount(0);
    });
  }

  test('приёмка по бейджу выбирает сотрудника, даже если у другого сканера такое окончание', async ({ context, page, baseURL }) => {
    const writes = await startPost({ context, page, baseURL }, {
      devices: [archived(badge), scanner(issued, 'issued', {holder: badge}), scanner('987' + badge, 'issued')],
    });
    await page.getByRole('button', { name: 'Быстрый приём' }).click();
    await scan(page, 'return', badge);
    await expect(page.locator('.operation-return .operation-serial')).toHaveText(issued);
    expect(writes).toHaveLength(0);
    await page.getByRole('button', { name: 'Принять на склад', exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].changes[0]).toMatchObject({serial: issued, after:{status:'free'}});
  });

  test('бейдж без выдачи не подбирает чужой сканер по окончанию', async ({ context, page, baseURL }) => {
    const writes = await startPost({ context, page, baseURL }, {
      devices: [archived(badge), scanner('987' + badge, 'issued')],
    });
    await scan(page, 'return', badge);
    await expect(page.getByText('На этот бейдж ничего не выдано')).toBeVisible();
    await expect(page.locator('.operation-return')).toHaveCount(0);
    await scan(page, 'issue', badge);
    await expect(page.getByText('Сначала отсканируйте сканер, затем бейдж')).toBeVisible();
    await expect(page.locator('#holder')).toHaveCount(0);
    expect(writes).toHaveLength(0);
  });

  test('повторный скан устройства, действующий короткий номер и списанный Point не становятся получателями', async ({ context, page, baseURL }) => {
    const retired = '9135780246';
    const writes = await startPost({ context, page, baseURL }, {
      devices: [scanner(issued), scanner(another), scanner(badge), archived(retired)],
    });
    await scan(page, 'issue', issued);
    for (const serial of [issued, another, badge, retired]) {
      await page.locator('#holder').fill(serial);
      await page.keyboard.press('Enter');
      await expect(page.locator('#holder')).toHaveValue('');
      await expect(page.locator('#holder')).toBeFocused();
      await expect(page.locator('.operation-issue .operation-serial')).toHaveText(issued);
      expect(writes).toHaveLength(0);
    }
    await page.locator('#holder').fill('QA-REAL-HOLDER');
    await page.keyboard.press('Enter');
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].changes[0].worker).toBe('QA-REAL-HOLDER');
  });

  test('бейдж с выданным сканером требует подтверждения замены и одного пакета', async ({ context, page, baseURL }) => {
    const writes = await startPost({ context, page, baseURL }, {
      devices: [archived(badge), scanner(issued, 'issued', { holder: badge }), scanner(another)],
    });
    await scan(page, 'issue', another);
    await page.locator('#holder').fill(badge);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
    expect(writes).toHaveLength(0);
    await dialog.getByRole('button', {name: 'Да, заменить'}).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].changes.map(c => [c.serial, c.after.status, c.after.holder])).toEqual([
      [issued, 'free', ''], [another, 'issued', badge],
    ]);
  });
});

test('ошибка, поиск и отмена приёмки не стирают соседний скан', async ({ context, page, baseURL }) => {
  const writes = await startPost({ context, page, baseURL });
  const issue = page.locator('#scanner-input-issue');
  await issue.fill('123456');
  await scan(page, 'return', 'QA-NOT-FOUND');
  await expect(issue).toHaveValue('123456');
  await scan(page, 'return', issued);
  await expect(page.getByRole('button', { name: 'Принять на склад' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(issue).toHaveValue('123456');
  await page.keyboard.press('F3');
  await expect(page.getByLabel('Поиск по реестру')).toBeFocused();
  await page.keyboard.type('XYZ');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Поиск по реестру')).toHaveValue('');
  await expect(issue).toHaveValue('123456');
  expect(writes).toHaveLength(0);
});

test('нельзя перенести начатую выдачу на другой сканер из реестра или карточки', async ({ page, context, baseURL }) => {
  const writes = await startPost({ page, context, baseURL }, { devices: [scanner(issued), scanner(another)] });
  await scan(page, 'issue', issued);
  await page.locator('#holder').fill('QA-RECIPIENT');
  const other = page.getByRole('row').filter({ hasText: another });
  await expect(other.getByRole('button', { name: 'Выдать' })).toBeDisabled();
  await other.locator('.fleet-identity').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Для нового действия', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Выдать' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.operation-serial')).toHaveText(issued);
  await expect(page.locator('#holder')).toHaveValue('QA-RECIPIENT');
  await page.getByRole('button', { name: 'Подтвердить выдачу' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes[0].after).toMatchObject({ serial: issued, holder: 'QA-RECIPIENT' });
});

test('Enter на действии строки открывает только подтверждение, быстрый режим возвращает сразу', async ({ page, context, baseURL }) => {
  const writes = await startPost({ page, context, baseURL });
  const accept = page.getByRole('row').filter({ hasText: issued }).getByRole('button', { name: 'Принять', exact: true });
  await accept.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Принять на склад' })).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toHaveLength(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Быстрый приём' }).click();
  await accept.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.locator('#scanner-input-return')).toBeFocused();
  expect(writes[0].changes[0].after.status).toBe('free');
});

test('обновление с другого поста во время подтверждения останавливает устаревшую выдачу', async ({ page, context, baseURL }) => {
  const devices = [scanner(issued)];
  const writes = await startPost({ page, context, baseURL }, { devices });
  await scan(page, 'issue', issued);
  await page.locator('#holder').fill('QA-CURRENT');
  devices[0] = scanner(issued, 'issued', { version: 'remote-2', holder: 'QA-OTHER' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('row').filter({ hasText: issued })).toContainText('QA-OTHER');
  await page.getByRole('button', { name: 'Подтвердить выдачу' }).click();
  await expect(page.getByText('Данные сканера изменились')).toBeVisible();
  await expect(page.locator('#scanner-input-issue')).toBeFocused();
  expect(writes).toHaveLength(0);
});

test('замена с отменой и подтверждением сохраняется одним пакетом, отмена пакета восстанавливает оба сканера', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const old = 'MEK4CS125228011141';
  const next = 'MEK4CS125228011142';
  const writes = await startPost({ page, context, baseURL }, { role: 'owner', devices: [scanner(old, 'issued'), scanner(next)] });
  for (const confirm of [false, true]) {
    await scan(page, 'issue', next);
    await page.locator('#holder').fill('QA-HOLDER');
    await page.locator('#holder').press('Enter');
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(writes).toHaveLength(0);
    if (!confirm) {
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
    } else await dialog.getByRole('button', { name: 'Да, заменить' }).click();
  }
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes.map(c => [c.serial, c.after.status])).toEqual([[old, 'free'], [next, 'issued']]);
  await page.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].changes.map(c => [c.serial, c.after.status])).toEqual([[old, 'issued'], [next, 'free']]);
});

test('конфликт остаётся на посту для сверки и не выглядит подтверждённым', async ({ page, context, baseURL }) => {
  const writes = await startPost({ page, context, baseURL }, { conflict: true, role: 'owner' });
  await scan(page, 'return', issued);
  await page.getByRole('button', { name: 'Принять на склад' }).click();
  await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'rejected');
  await expect(page.getByRole('button', { name: 'Сверено' })).toBeVisible();
  await page.reload();
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'attention');
  await expect(page.getByRole('button', { name: 'Сверено' })).toBeVisible();
  expect(writes).toHaveLength(1);
});

test('выход офлайн закрывает пост, сохраняя очередь под ID автора', async ({ page, context, baseURL }) => {
  const writes = await startPost({ page, context, baseURL });
  await context.setOffline(true);
  await expect(page.locator('.connection-badge')).toHaveText('Нет сети');
  await scan(page, 'return', issued);
  await page.getByRole('button', { name: 'Принять на склад' }).click();
  await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'pending');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByLabel('ID сотрудника')).toBeVisible();
  await expect(page.locator('.fleet-panel')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('sklad.operationOutbox.v2.'))
    .map(k => JSON.parse(localStorage.getItem(k)).employeeId))).toEqual(['QA01']);
  expect(writes).toHaveLength(0);
  await context.setOffline(false);
  await page.getByLabel('ID сотрудника').fill('QA01');
  await page.locator('#pin').fill('123456');
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].employeeId).toBe('QA01');
});

test('срок сеанса ограничивает работу и при пропаже сети', async ({ page, context, baseURL }) => {
  const serverTime = '2026-12-11T16:59:57.500Z';
  await startPost({ page, context, baseURL }, { serverTime, expiresAt: '2026-12-11T17:00:00.000Z' });
  await context.setOffline(true);
  await expect(page.getByLabel('ID сотрудника')).toBeVisible({ timeout: 6500 });
  await expect(page.locator('.fleet-panel')).toHaveCount(0);
});

test('сбой реестра должников и пустой поиск отличаются от отсутствия просрочек', async ({ page, context, baseURL }) => {
  const fail = ['reports.debts'];
  const devices = [scanner(issued, 'issued', { issuedAt: new Date(Date.now() - 15 * 3600000).toISOString() })];
  await synthetic(context, baseURL, { session: true, fail, devices });
  await page.goto(terminal + '#/debts');
  await expect(page.getByText('Не удалось обновить список должников.', { exact: false })).toBeVisible();
  await expect(page.getByText('Просроченных выдач нет.')).toHaveCount(0);
  fail.pop();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.locator('.debt-table')).toContainText(issued);
  await page.getByLabel('Поиск по должникам').fill('NO-MATCH');
  await expect(page.locator('.debt-table')).toContainText('По вашему запросу ничего не найдено.');
});

test('таймер просрочки обновляется, даже когда сеть прервалась между запросами', async ({ page, context, baseURL }) => {
  const serverTime = '2026-12-10T18:00:00.000Z';
  const devices = [scanner(issued, 'issued', { issuedAt: '2026-12-10T04:00:15.000Z' })];
  await page.clock.install();
  await synthetic(context, baseURL, { session: true, devices, serverTime });
  await page.goto(terminal + '#/debts');
  await expect(page.locator('.debt-table')).toContainText('Просроченных выдач нет.');
  await context.setOffline(true);
  await page.clock.fastForward(31000);
  await expect(page.locator('.debt-table')).toContainText(issued);
});

test('показатели фильтруют реестр, поиск понимает русскую раскладку, сброс работает', async ({ page, context, baseURL }) => {
  const serial = 'MEK4CS125228011141';
  const devices = [scanner(issued, 'issued'), scanner(another, 'repair'), scanner(serial)];
  await startPost({ page, context, baseURL }, { devices });
  const rows = page.locator('.fleet-table tbody [data-index]');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: /В ремонте/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(another);
  await page.getByRole('button', { name: 'Сбросить фильтры', exact: true }).click();
  await expect(rows).toHaveCount(3);
  await page.keyboard.press('F3');
  await page.getByLabel('Поиск по реестру').fill('ЬУЛ4СЫ');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText(serial);
  await page.getByRole('button', { name: 'Очистить поиск', exact: true }).click();
  await expect(rows).toHaveCount(3);
});

test('синхронизация реестра и ленты с другим постом сохраняет скан без F5', async ({ context, page, baseURL }) => {
  await page.clock.install();
  const options = { session: true, devices: [scanner(issued)], movements: [], revision: 1 };
  const writes = await synthetic(context, baseURL, options);
  await page.goto(terminal);
  const row = page.getByRole('row').filter({ hasText: issued });
  await expect(row).toContainText('Свободен');
  const field = page.locator('#scanner-input-issue');
  await field.fill('87654');
  options.devices[0] = scanner(issued, 'issued', { revision: 2, version: 'remote', holder: 'QA-REMOTE' });
  options.revision = 2;
  options.movements.push({ id: 2, occurredAt: new Date().toISOString(), serial: issued, action: 'Выдача на другом посту' });
  await page.clock.fastForward(4500);
  await expect(row).toContainText('QA-REMOTE');
  await expect(page.locator('.recent-item')).toContainText('Выдача на другом посту');
  await expect(field).toHaveValue('87654');
  await expect(field).toBeFocused();
  expect(writes).toEqual([]);
});

test('синхронизация двух постов после реальной команды приёмки на тестовом API', async ({ context, page, browser, baseURL }) => {
  const devices = [scanner(issued, 'issued')];
  const second = await browser.newContext({ baseURL });
  try {
    const observer = await second.newPage();
    await observer.clock.install();
    const writes = await startPost({ context, page, baseURL }, { devices });
    const replicaWrites = await startPost({ context: second, page: observer, baseURL }, { devices });
    const row = observer.getByRole('row').filter({ hasText: issued });
    await expect(row).toContainText('QA-HOLDER');
    await scan(page, 'return', issued);
    await page.getByRole('button', { name: 'Принять на склад' }).click();
    await expect.poll(() => writes.length).toBe(1);
    await observer.clock.fastForward(4500);
    await expect(row).toContainText('Свободен');
    expect(replicaWrites).toEqual([]);
  } finally {
    await second.close();
  }
});

test('синхронизация отчётов сохраняет заданный период и фильтр', async ({ context, page, baseURL }) => {
  await page.clock.install();
  const options = { session: true, role: 'owner', movements: [] };
  await synthetic(context, baseURL, options);
  await page.goto(terminal + '#/reports');
  const input = page.locator('#serialFilter');
  await input.fill(issued);
  const end = page.locator('#to');
  const initial = await end.inputValue();
  await page.clock.fastForward(65000);
  await expect(end).not.toHaveValue(initial);
  await page.getByRole('button', { name: 'Прошлая смена' }).click();
  const fixed = await end.inputValue();
  await expect(page.getByText('За выбранный период операций нет.')).toBeVisible();
  options.movements.push({ id: 1, occurredAt: new Date().toISOString(), serial: issued, action: 'Приём с другого поста' });
  await page.clock.fastForward(65000);
  await expect(page.getByText('Приём с другого поста')).toBeVisible();
  await expect(end).toHaveValue(fixed);
  await expect(input).toHaveValue(issued);
});

test.describe('автообновление сайта', () => {
  // Отдаём отдельную синтетическую оболочку, реальный кэш проверяется ниже.
  test.use({ serviceWorkers: 'block' });

  async function prepare({ page, context, baseURL }, options = {}) {
    const serverTime = '2026-12-13T04:20:04.000Z';
    await page.clock.install({ time: new Date(serverTime) });
    const settings = { session: true, serverTime, update: true, ready: true, ...options };
    await synthetic(context, baseURL, settings);
    let documents = 0;
    page.on('request', r => { if (r.resourceType() === 'document') documents++; });
    await page.goto(terminal);
    if (settings.session) await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
    else await expect(page.getByLabel('ID сотрудника')).toBeVisible();
    await expect(page.locator('.terminal-update')).toBeVisible();
    await page.waitForLoadState('networkidle');
    return { settings, documents: () => documents };
  }

  test('ждёт готовую сборку, обновляет в паузе один раз без цикла', async ({ page, context, baseURL }) => {
    // Проверяем версию независимо от фонового heartbeat активного сеанса.
    const { settings, documents } = await prepare({ page, context, baseURL }, { ready: false, session: false });
    await page.clock.runFor(31000);
    await expect.poll(() => settings.probes).toBe(1);
    expect(documents()).toBe(1);
    settings.ready = true;
    await page.keyboard.press('Shift');
    await page.clock.fastForward(25000);
    expect(documents()).toBe(1);
    await page.clock.runFor(7000);
    await expect.poll(documents).toBe(2);
    await expect(page.getByLabel('ID сотрудника')).toBeVisible();
    await expect(page.locator('.terminal-update')).toBeVisible();
    await page.clock.fastForward(65000);
    expect(documents()).toBe(2);
  });

  test('не теряет скан и открытое подтверждение, продолжает после отмены', async ({ page, context, baseURL }) => {
    const { documents } = await prepare({ page, context, baseURL });
    const input = page.locator('#scanner-input-return');
    await input.fill(issued);
    await page.clock.fastForward(32000);
    await expect(input).toHaveValue(issued);
    await input.press('Enter');
    await page.clock.fastForward(32000);
    await expect(page.getByRole('button', { name: 'Принять на склад' })).toBeVisible();
    expect(documents()).toBe(1);
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('');
    await page.clock.fastForward(27000);
    await page.waitForLoadState('networkidle');
    await page.clock.runFor(5000);
    await expect.poll(documents).toBe(2);
  });

  test('не прерывает несинхронизированную приёмку без сети', async ({ page, context, baseURL }) => {
    const { documents } = await prepare({ page, context, baseURL });
    await context.setOffline(true);
    await expect(page.locator('.connection-badge')).toHaveText('Нет сети');
    await scan(page, 'return', issued);
    await page.getByRole('button', { name: 'Принять на склад' }).click();
    await expect(page.locator('.terminal-update button')).toBeDisabled();
    await page.clock.fastForward(65000);
    await expect(page.locator('.terminal-update button')).toBeDisabled();
    expect(await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('sklad.operationOutbox.v2.')))).toBe(true);
    expect(documents()).toBe(1);
  });

  test('конфликт не перезагружает пост до сверки', async ({ page, context, baseURL }) => {
    const { documents } = await prepare({ page, context, baseURL }, { conflict: true, role: 'owner' });
    await scan(page, 'return', issued);
    await page.getByRole('button', { name: 'Принять на склад' }).click();
    await expect(page.locator('.terminal-update button')).toBeDisabled();
    await page.clock.fastForward(65000);
    await expect(page.getByRole('button', { name: 'Сверено' })).toBeVisible();
    expect(documents()).toBe(1);
  });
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
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  const updateDialog = page.getByRole('alertdialog');
  await expect(updateDialog).toContainText('Обновить терминал сейчас?');
  await updateDialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(input).toHaveValue('123456');
  expect(documents).toBe(1);
  await page.getByRole('button', { name: 'Обновить', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Обновить', exact: true }).click();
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
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
  const assets = await page.evaluate(async () => {
    await document.fonts.ready;
    const cache = await caches.open((await caches.keys()).find(name => name.includes('sklad-pages-terminal')));
    return (await cache.keys()).map(request => new URL(request.url).pathname.split('/').pop());
  });
  expect(assets).toEqual(expect.arrayContaining(['onest-cyrillic.woff2', 'jetbrains-mono-latin.woff2',
    'dock-at-dusk.webp', 'index.html']));
  expect(assets).not.toContain('dock-panorama.webp');
  expect(assets).not.toContain('build-id.txt');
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
  await expect(page.locator('#scan-panel-issue')).toBeHidden();
  await expect(page.locator('#scan-panel-return')).toBeVisible();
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
  await expect(page.locator('#scan-panel-issue')).toBeVisible();
  await expect(page.locator('#scan-panel-return')).toBeHidden();
  await expect(issue).toBeFocused();
  await page.keyboard.press('F8');
  await expect(page.locator('#scan-panel-return')).toBeVisible();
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

test('бейдж переводит фокус на PIN, отказ и отсутствие сети не открывают пост', async ({ context, page, baseURL }) => {
  const options = { requests: [], loginResponse: { status: 'invalid' } };
  await synthetic(context, baseURL, options);
  await page.goto(terminal);
  const employee = page.getByLabel('ID сотрудника');
  const pin = page.locator('#pin');
  await employee.fill('ЙФ01');
  await employee.press('Enter');
  await expect(employee).toHaveValue('QA01');
  await expect(pin).toBeFocused();
  expect(options.requests).not.toContain('auth.login');
  await pin.fill('123456');
  await page.getByRole('button', { name: 'Показать PIN' }).click();
  await expect(pin).toHaveAttribute('type', 'text');
  await pin.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Неверный ID или PIN.');
  await expect(pin).toHaveAttribute('type', 'password');
  await context.setOffline(true);
  await pin.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Для входа нужен интернет');
  expect(options.requests.filter(m => m === 'auth.login')).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
  options.loginResponse = null;
  await context.setOffline(false);
  await pin.press('Enter');
  await expect(page.locator('#scanner-input-issue')).toBeFocused();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(employee).toHaveValue('');
  await expect(pin).toHaveValue('');
  expect(options.requests).toContain('auth.logout');
});

test('сервер отклонил сохранённый сеанс, повторный вход открывает новый пост', async ({ context, page, baseURL }) => {
  const options = { session: true, unauthorized: true };
  await synthetic(context, baseURL, options);
  await page.goto(terminal);
  await expect(page.getByLabel('ID сотрудника')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
  options.unauthorized = false;
  await page.getByLabel('ID сотрудника').fill('QA01');
  await page.locator('#pin').fill('123456');
  await page.locator('#pin').press('Enter');
  await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
});

test('можно покинуть пост без сети во время проверки сеанса после перезапуска', async ({ page, context, baseURL }) => {
  await startPost({ page, context, baseURL });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Выйти с поста' }).click();
  await expect(page.getByLabel('ID сотрудника')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('#scanner-input-issue')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
});

test('клавиатура и мышь выбирают подсказку без преждевременной выдачи', async ({ page, context, baseURL }) => {
  const writes = await startPost({ page, context, baseURL }, {
    devices: [scanner(issued)], movements: [{
      serial: another, action: 'Приёмка', worker: 'Тест Получатель', occurredAt: new Date().toISOString(),
    }],
  });
  await scan(page, 'issue', issued);
  const holder = page.getByRole('combobox', { name: 'Получатель' });
  await holder.fill('Тест');
  const option = page.getByRole('option', { name: 'Тест Получатель' });
  await expect(option).toBeVisible();
  await holder.press('ArrowDown');
  await expect(holder).toHaveAttribute('aria-activedescendant', await option.getAttribute('id'));
  await holder.press('Escape');
  await expect(option).toBeHidden();
  await expect(holder).toHaveValue('Тест');
  await holder.press('ArrowDown');
  await holder.press('Enter');
  await expect(holder).toHaveValue('Тест Получатель');
  await holder.fill('Пол');
  await option.click();
  await expect(holder).toBeFocused();
  await expect(holder).toHaveValue('Тест Получатель');
  expect(writes).toHaveLength(0);
  await holder.press('Enter');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes[0].after.holder).toBe('Тест Получатель');
  await expect(page.locator('#scanner-input-issue')).toBeFocused();
});

test('оператор не попадает в отчёты и управление через адресную строку', async ({ page, context, baseURL }) => {
  const requests = [];
  await startPost({ page, context, baseURL }, { requests });
  for (const route of ['reports', 'audit', 'equipment', 'people', 'backups']) {
    await page.goto(terminal + '#/' + route);
    await expect(page).toHaveURL(/\/terminal\/#\/$/);
    await expect(page.locator('#scanner-input-issue')).toBeVisible();
  }
  expect(requests.some(m => /^(operators\.|backups\.|reports\.(fleet|audit|modelPreferences))/.test(m))).toBe(false);
  await expect(page.getByRole('button', { name: 'Ещё' })).toHaveCount(0);
});

test.describe('Часы другого часового пояса', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('отчёт и журнал используют МСК на границе суток, замена учитывается один раз', async ({ context, page, baseURL }) => {
    const movements = [
      { action: 'Выдача → QA · День', occurredAt: '2026-12-11T09:00:00Z' },
      { action: 'Замена: выдан QA', occurredAt: '2026-12-11T17:00:00Z' },
      { action: 'Замена: сдан QA', occurredAt: '2026-12-11T17:00:00Z' },
    ].map((event, i) => ({ id: i + 1, serial: i ? another : issued, ...event }));
    await synthetic(context, baseURL, { session: true, role: 'owner', serverTime: '2026-12-12T00:15:10.000Z', movements });
    for (const route of ['reports', 'audit']) {
      await page.goto(terminal + '#/' + route);
      await expect(page.locator('#from')).toHaveValue('2026-12-11T03:15');
      await expect(page.locator('#to')).toHaveValue('2026-12-12T03:16');
      if (route === 'reports') {
        await expect(page.getByLabel('Краткая аналитика')).toContainText('День 1 · Ночь 1');
      }
      await page.getByRole('button', { name: 'Прошлая смена' }).click();
      await expect(page.locator('#from')).toHaveValue('2026-12-11T04:00');
      await expect(page.locator('#to')).toHaveValue('2026-12-11T16:00');
      await page.getByRole('button', { name: 'Текущая смена' }).click();
      await expect(page.locator('#from')).toHaveValue('2026-12-11T16:00');
      await expect(page.locator('#to')).toHaveValue('2026-12-12T03:16');
    }
  });
});

test('старые названия смен и неизвестная смена не искажают показатели', async ({ page, context, baseURL }) => {
  await startPost({ page, context, baseURL }, { devices: [
    scanner(issued, 'issued', { shift: 'Дневная' }), scanner(another, 'issued', { shift: 'Ночная' }),
    scanner('1010123234', 'issued', { shift: '—' }),
  ] });
  await expect(page.getByText('День 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Ночь 1', { exact: true })).toBeVisible();
});

test('владелец открывает разделы на телефоне, сетка не выходит за край', async ({ context, page, baseURL }) => {
  const devices = [scanner('MEK4CS125228011141', 'issued', { holder: 'ДлинноеИмя'.repeat(19) }), scanner(issued)];
  await page.setViewportSize({ width: 390, height: 844 });
  await startPost({ context, page, baseURL }, { role: 'owner', devices });
  const dimensions = () => page.evaluate(async () => {
    await document.fonts.ready;
    const nav = document.querySelector('.shell-nav');
    return [document.documentElement.scrollWidth - innerWidth, nav.scrollWidth - nav.clientWidth];
  });
  for (const width of [320, 390, 768, 1024, 1280, 1920, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(dimensions).toEqual([0, 0]);
  }
  await page.getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Оборудование' }).click();
  await expect(page.getByRole('heading', { name: 'База оборудования' })).toBeVisible();
  await expect(page.locator('.equipment-table')).toContainText(devices[0].serial);
  await expect.poll(dimensions).toEqual([0, 0]);
  await page.locator('#equipment-serial').fill(issued);
  await expect(page.getByText('Этот сканер уже в базе.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Добавить в базу' })).toBeDisabled();
});

test('отмена удаления копии не отправляет запрос', async ({ page, context, baseURL }) => {
  const requests = [];
  await synthetic(context, baseURL, { session: true, role: 'owner', requests,
    backups: [{ name: 'test-copy.json', size: 1024, createdAt: new Date().toISOString() }] });
  await page.goto(terminal + '#/backups');
  await page.getByRole('button', { name: 'Удалить' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('test-copy.json');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  expect(requests).not.toContain('backups.remove');
  await expect(page.getByText('test-copy.json')).toBeVisible();
});

test('ошибка истории в карточке не выдаётся за пустой журнал', async ({ page, context, baseURL }) => {
  await startPost({ page, context, baseURL }, { fail: ['devices.history'] });
  await page.locator('.fleet-identity').first().click();
  await expect(page.getByText('История недоступна.', { exact: false })).toBeVisible();
  await expect(page.getByText('Операций ещё не было.')).toHaveCount(0);
});

test('при конфликте одной версии не показывается половина ожидающей замены', async ({ context, page, baseURL }) => {
  const devices = [scanner(issued, 'issued'), scanner(another)];
  let resume;
  const waiting = new Promise(resolve => { resume = resolve; });
  const writes = await startPost({ context, page, baseURL }, {
    devices, role: 'owner', conflict: true, beforeApply: () => waiting,
  });
  const oldRow = page.getByRole('row').filter({ hasText: issued });
  const newRow = page.getByRole('row').filter({ hasText: another });
  try {
    await scan(page, 'issue', another);
    await page.locator('#holder').fill('QA-HOLDER');
    await page.locator('#holder').press('Enter');
    await page.getByRole('button', { name: 'Да, заменить' }).click();
    await expect(oldRow).toContainText('Свободен');
    await expect(newRow).toContainText('QA-HOLDER');
    devices[1] = scanner(another, 'issued', { holder: 'QA-OTHER', version: 'remote-2' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(newRow).toContainText('QA-OTHER');
    await expect(oldRow).toContainText('QA-HOLDER');
    await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'pending');
  } finally { resume(); }
  await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'rejected');
  expect(writes).toHaveLength(1);
  expect(writes[0].changes).toHaveLength(2);
});

test('если локальное сохранение не удалось, тот же номер можно принять повторно без задержки', async ({ context, page, baseURL }) => {
  await context.addInitScript(() => {
    const set = Storage.prototype.setItem;
    let first = true;
    Storage.prototype.setItem = function (key, value) {
      if (first && key.startsWith('sklad.operationOutbox.v2.')) {
        first = false;
        throw new DOMException('Лимит хранилища', 'QuotaExceededError');
      }
      return set.call(this, key, value);
    };
  });
  const writes = await startPost({ context, page, baseURL });
  await page.getByRole('button', { name: 'Быстрый приём' }).click();
  await scan(page, 'return', issued);
  const input = page.locator('#scanner-input-return');
  await expect(page.getByText('Не удалось сохранить операцию на этом посту')).toBeVisible();
  expect(writes).toHaveLength(0);
  await expect(input).toHaveValue(issued);
  await expect(input).toBeFocused();
  await input.press('Enter');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes[0].serial).toBe(issued);
  await expect(input).toHaveValue('');
});

test('изменение состояния сканера на другом посту прерывает удаление из оборудования', async ({ context, page, baseURL }) => {
  const devices = [scanner(issued)];
  const writes = await synthetic(context, baseURL, { session: true, role: 'owner', devices });
  await page.goto(terminal + '#/equipment');
  const row = page.locator('.equipment-table tbody tr').first();
  await row.getByRole('button', { name: 'Удалить' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  devices[0] = scanner(issued, 'issued', { version: 'remote-2', holder: 'QA-OTHER' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(row).toContainText('QA-OTHER');
  await confirm.getByRole('button', { name: 'Удалить' }).click();
  await expect(page.getByText('Данные сканера изменились.', { exact: false })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Удалить' })).toBeDisabled();
  expect(writes).toHaveLength(0);
});

test('возврат из ремонта требует подтверждения, Enter на отмене списания сохраняет сканер', async ({ context, page, baseURL }) => {
  const writes = await startPost({ page, context, baseURL }, { role: 'owner', devices: [scanner(issued)] });
  const row = page.getByRole('row').filter({ hasText: issued });
  await row.locator('.fleet-identity').click();
  await page.getByRole('dialog').getByRole('button', { name: 'В ремонт' }).click();
  await page.getByPlaceholder(/Дефект/).fill('Проверка экрана');
  await page.getByRole('button', { name: 'Отправить в ремонт' }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].changes[0].after.defect).toBe('Проверка экрана');
  await row.getByRole('button', { name: 'В строй' }).click();
  await expect(page.getByRole('button', { name: 'Вернуть из ремонта' })).toBeFocused();
  expect(writes).toHaveLength(1);
  await page.keyboard.press('Enter');
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].changes[0].after.defect).toBe('');
  await expect(row).toContainText('Свободен');
  await row.locator('.fleet-identity').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить из базы' }).click();
  await expect(page.getByRole('button', { name: 'Отмена', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#scanner-input-issue')).toBeFocused();
  await expect(row).toContainText('Свободен');
  expect(writes).toHaveLength(2);
});

test.describe('смена оператора', () => {
  test.use({ timezoneId: 'America/New_York' });
  const url = terminal + '#/reports?view=operators';
  const base = Date.parse('2026-12-10T08:00:00+03:00');
  const duration = 12 * 3600000;
  const operators = ['Анна', 'Игорь', 'Валерий'].map((displayName, i) => ({
    displayName, employeeId: 'OP' + (i + 1), role: 'operator', active: true, createdAt: '2025-01-01T00:00:00Z',
  }));
  function move(id, offset, worker, action = 'Выдача', op = 'OP1', serial = issued) {
    return { id, worker, action, serial, operatorEmployeeId: op, occurredAt: new Date(base + offset).toISOString() };
  }
  const settings = { session: true, role: 'owner', serverTime: '2026-12-11T00:05:00.000Z', operators };

  test('считает уникальных людей, замену и отмену за границей смены, выгружает CSV', async ({ context, page, baseURL }) => {
    const shiftRows = [
      move(1, -1, 'До смены'), move(2, 0, 'Иван  Петров'), move(3, 30000, ' иван ПЕТРОВ ', 'Возврат от Иван'),
      move(4, 60000, 'Мария', 'Замена: сдан'), move(5, 60000, 'Мария', 'Замена: выдан вместо 1', 'OP1', another),
      move(6, 75000, 'Мария', 'Выдача', 'OP2'), move(7, 80000, '', 'Ремонт завершён'),
      move(8, duration - 1000, 'Отменённая'), move(9, duration + 2000, 'Отменённая', 'Отмена: Выдача'),
      move(10, duration, 'Ночь'), move(11, duration + 5 * 3600000, 'После полуночи'),
      move(12, 100000, 'Без автора', 'Выдача', null),
    ];
    await synthetic(context, baseURL, { ...settings, shiftRows });
    await page.goto(terminal + '#/reports');
    await page.getByRole('link', { name: 'Операторы по сменам' }).click();
    await expect(page.getByRole('heading', { name: 'Ночная смена' })).toBeVisible();
    await expect(page.getByLabel('Дата начала смены')).toHaveValue('2026-12-10');
    await expect(page.locator('.ops-metric strong')).toHaveText(['2','2','0','0']);
    await page.getByRole('button', { name: 'На смену назад' }).click();
    await expect(page.locator('.ops-metric strong')).toHaveText(['2','2','1','1']);
    await expect(page.locator('.ops-row .ops-count b')).toHaveText(['2','1']);
    await expect(page.locator('.ops-row').first()).toContainText('Анна');
    await expect(page.locator('.ops-note')).toContainText('Отменено операций — 1');
    await expect(page.locator('.ops-note')).toContainText('Без ID оператора — 1');
    await page.locator('.ops-row').first().click();
    await expect(page.locator('.ops-people strong')).toHaveText(['Иван Петров', 'Мария']);
    await page.locator('.ops-absent summary').click();
    await expect(page.locator('.ops-absent li')).toContainText('Валерий');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Скачать CSV' }).click();
    const csv = await require('node:fs/promises').readFile(await (await download).path(), 'utf8');
    expect(csv).toContain('2026-12-10;День;OP1;Анна;2;1;1;1');
    expect(csv).not.toContain('Отменённая');
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    }
  });

  test('загружает 1205 операций по частям без потерь', async ({ context, page, baseURL }) => {
    const ranges = [];
    const shiftRows = Array.from({length: 1205}, (_, i) => move(i + 1, i * 32000, 'ID' + i));
    await synthetic(context, baseURL, { ...settings, shiftRows, ranges });
    await page.goto(url);
    await page.getByRole('button', { name: 'На смену назад' }).click();
    await expect(page.locator('.ops-metric strong')).toHaveText(['1205','1205','0','0']);
    expect(ranges.filter(q => Date.parse(q.from) < base + duration).length).toBeGreaterThanOrEqual(3);
  });

  test('обновляется при смене дня на ночь и отличает ошибку от нуля', async ({ context, page, baseURL }) => {
    const fail = [];
    const shiftRows = [move(1, duration - 60000, 'День'), move(2, duration, 'Ночь', 'Возврат')];
    await page.clock.install();
    await synthetic(context, baseURL, { ...settings, serverTime: '2026-12-10T16:59:54.000Z', shiftRows, fail });
    await page.goto(url);
    await expect(page.locator('.ops-metric strong')).toHaveText(['1','1','0','0']);
    await page.clock.fastForward(11000);
    await expect(page.locator('.ops-metric strong')).toHaveText(['1','0','1','0']);
    fail.push('reports.movements');
    await page.clock.fastForward(16000);
    await expect(page.getByText('Не удалось загрузить всю смену.', { exact: false })).toBeVisible();
    await expect(page.locator('.ops-metric strong')).toHaveText(['—','—','—','—']);
    await expect(page.locator('.ops-export')).toBeDisabled();
    fail.pop();
    await page.getByRole('button', { name: 'Повторить' }).click();
    await expect(page.locator('.ops-metric strong')).toHaveText(['1','0','1','0']);
  });

  test('закрыта для оператора даже по прямой ссылке', async ({ context, page, baseURL }) => {
    const requests = [];
    await synthetic(context, baseURL, { session: true, requests });
    await page.goto(url);
    await expect(page.locator('#scanner-input-issue')).toBeVisible();
    await expect(page.locator('.ops-shift')).toHaveCount(0);
    expect(requests).not.toContain('operators.list');
  });
});

test.describe('пересменка на общем посту', () => {
  test.use({ timezoneId: 'America/New_York' });
  for (const [label, end] of [['08:00', '2026-12-11T05:00:00Z'], ['20:00', '2026-12-11T17:00:00Z']]) {
    test('выход в ' + label + ' МСК при недавнем входе, без ожидания ответа сервера', async ({ context, page, baseURL }) => {
      const boundary = Date.parse(end);
      const requests = [];
      await page.clock.install();
      await startPost({ context, page, baseURL }, {
        serverTime: new Date(boundary - 8000).toISOString(),
        expiresAt: new Date(boundary + 11 * 3600000).toISOString(), requests, fail: ['auth.logout'],
      });
      await page.locator('#scanner-input-issue').fill('12345');
      await page.clock.fastForward(4000);
      await expect(page.locator('#scanner-input-issue')).toHaveValue('12345');
      await page.clock.fastForward(5000);
      await expect(page.locator('#employeeId')).toHaveValue('');
      await expect(page.locator('#pin')).toHaveValue('');
      await expect(page.locator('#scanner-input-issue')).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
      await expect.poll(() => requests.filter(m => m === 'auth.logout').length).toBe(1);
    });
  }

  test('сохранённый логин прошлой смены не открывает реестр даже после перезапуска', async ({ context, page, baseURL }) => {
    const requests = [];
    await synthetic(context, baseURL, { session: true, serverTime: '2026-12-10T17:01:00Z',
      expiresAt: '2026-12-11T04:50:00Z', requests });
    await page.goto(terminal);
    await expect(page.locator('#employeeId')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('sklad.session'))).toBeNull();
    expect(requests).not.toContain('devices.pull');
  });

  test('сброс без сети сохраняет очередь автора и не отдаёт её сменщику', async ({ context, page, baseURL }) => {
    await page.clock.install();
    const options = { session: true, serverTime: '2026-12-10T16:59:40Z', expiresAt: '2026-12-11T04:50:00Z' };
    const writes = await synthetic(context, baseURL, options);
    await page.goto(terminal);
    await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
    await context.setOffline(true);
    await scan(page, 'return', issued);
    await page.getByRole('button', { name: 'Принять на склад' }).click();
    await expect(page.locator('.operation-receipt')).toHaveAttribute('data-state', 'pending');
    await page.clock.fastForward(21000);
    await expect(page.locator('#employeeId')).toBeVisible();
    const readQueue = () => page.evaluate(() => Object.entries(localStorage)
      .filter(([k]) => k.startsWith('sklad.operationOutbox.v2.')).map(([,v]) => JSON.parse(v).employeeId));
    expect(await readQueue()).toEqual(['QA01']);
    await context.setOffline(false);
    options.loginResponse = { status: 'ok', token: 'second-test-token', serverTime: '2026-12-10T17:01:00Z',
      profile: { employeeId: 'QA02', displayName: 'Вторая смена', role: 'operator', sessionId: 'test-second',
        terminalId: 'qa-terminal', expiresAt: '2026-12-11T05:01:00Z' } };
    await page.locator('#employeeId').fill('QA02');
    await page.locator('#pin').fill('123456');
    await page.locator('#pin').press('Enter');
    await expect(page.locator('.operator-meta')).toContainText('QA02');
    await expect(page.locator('.connection-badge')).toHaveAttribute('data-state', 'saved');
    expect(await readQueue()).toEqual(['QA01']);
    expect(writes).toEqual([]);
  });

  test('при пробуждении старый сеанс блокируется до обработки первого нажатия', async ({ context, page, baseURL }) => {
    await page.clock.install();
    const writes = await startPost({ context, page, baseURL }, { serverTime: '2026-12-10T16:55:00Z',
      expiresAt: '2026-12-11T04:40:00Z' });
    await scan(page, 'return', issued);
    await expect(page.getByRole('button', { name: 'Принять на склад' })).toBeVisible();
    const clock = await page.evaluate(() => Date.now());
    await page.clock.setSystemTime(new Date(clock + 10 * 60000));
    await page.keyboard.press('Enter');
    await expect(page.locator('#employeeId')).toBeVisible();
    expect(writes).toEqual([]);
  });

  test('владелец сохраняет доступ на границе смен до своего срока', async ({ context, page, baseURL }) => {
    await page.clock.install();
    await startPost({ context, page, baseURL }, { role: 'owner', serverTime: '2026-12-10T16:59:55Z',
      expiresAt: '2026-12-10T17:00:25Z' });
    await page.clock.fastForward(10000);
    await expect(page.locator('#scanner-input-issue')).toBeVisible();
    await page.clock.fastForward(22000);
    await expect(page.locator('#employeeId')).toBeVisible();
  });
});

test('переключение светлой и тёмной темы сохраняется и не ломает ширину', async ({ context, page, baseURL }) => {
  await startPost({ context, page, baseURL }, { role: 'owner' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'studio');
  await page.getByRole('button', { name: 'Переключить тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('sklad.theme'))).toBe('light');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('в отчёте моделей отображается колонка Meferi', async ({ context, page, baseURL }) => {
  await synthetic(context, baseURL, { session: true, role: 'owner' });
  await page.goto(terminal + '#/reports');
  const section = page.locator('[aria-labelledby="model-preferences-title"]');
  await expect(section.getByRole('columnheader', { name: 'Meferi' })).toBeVisible();
});

test('подтверждение заявки и переименование поста используют диалоги вместо браузерных окон', async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const now = new Date().toISOString();
  const profile = {
    employeeId: 'QA01', displayName: 'Владелец', role: 'owner',
    sessionId: 'qa-session', terminalId: 'qa-terminal', expiresAt: '2099-01-01T00:00:00.000Z',
  };
  await context.addInitScript(() => localStorage.setItem('sklad.session', 'synthetic-token'));
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin) return route.continue();
    const headers = {
      'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const methods = url.pathname.split('/').at(-1).split(',');
    const responses = methods.map(method => {
      const values = {
        'auth.session': { profile, serverTime: now },
        'auth.heartbeat': { serverTime: now },
        'reports.debts': { rows: [], serverTime: now },
        'operators.list': [],
        'registration.pending': [{ employeeId: 'NEW01', displayName: 'Иван Новичок', createdAt: now }],
        'operators.terminals': [{ terminalId: 'post-1234567890', label: '', lastEmployeeId: 'QA01', lastSeenAt: now }],
        'registration.review': { status: 'ok' },
        'operators.renameTerminal': { status: 'ok' },
      };
      return { result: { data: { json: values[method] ?? [] } } };
    });
    return route.fulfill({ json: url.searchParams.has('batch') ? responses : responses[0], headers });
  });
  await page.goto(terminal + '#/people');
  await page.getByRole('button', { name: 'Подтвердить' }).click();
  const approveDialog = page.getByRole('alertdialog');
  await expect(approveDialog).toContainText('NEW01');
  await approveDialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(approveDialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Переименовать' }).click();
  const renameDialog = page.getByRole('dialog');
  await expect(renameDialog.getByLabel('Название поста')).toBeVisible();
  await renameDialog.getByLabel('Название поста').fill('Пост №1');
  await renameDialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(renameDialog).toHaveCount(0);
});

test.describe('новогоднее оформление', () => {
  // Границы сезона не зависят от часового пояса браузера.
  test.use({ timezoneId: 'America/New_York', reducedMotion: 'reduce' });

  test('включается 20 декабря в полночь по Москве без перезагрузки', async ({ page, context, baseURL }) => {
    await page.clock.install({ time: new Date('2027-12-19T20:59:50Z') });
    await synthetic(context, baseURL);
    await page.goto(terminal);
    const id = page.getByLabel('ID сотрудника');
    await id.fill('QA01');
    await expect(page.locator('html')).toHaveAttribute('data-festive', 'off');
    await page.clock.fastForward(12000);
    await expect(page.getByText('До 2028 года')).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(id).toHaveValue('QA01');
    await expect(id).toBeFocused();
  });

  test('таймер сменяется поздравлением в Новый год, анимацию можно ограничить', async ({ page, context, baseURL }) => {
    await page.clock.install({ time: new Date('2026-12-31T20:59:50Z') });
    await synthetic(context, baseURL);
    await page.goto(terminal);
    await expect(page.getByText('До 2027 года')).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();
    await expect(page.locator('.winter-flurries')).toBeHidden();
    await expect(page.locator('.winter-bulb').first()).toHaveCSS('animation-name', 'none');
    await page.clock.fastForward(12000);
    await expect(page.getByRole('timer')).toHaveCount(0);
    await expect(page.getByRole('img', { name: 'С Новым 2027 годом!' })).toBeVisible();
    await expect(page.locator('.winter-scene')).toHaveCSS('pointer-events', 'none');
  });

  test('в конце 15 января не пропадает начатый скан и не меняется фокус', async ({ page, context, baseURL }) => {
    const serverTime = '2027-01-15T20:59:50Z';
    await page.clock.install({ time: new Date('2027-03-08T10:00:00Z') });
    const writes = await startPost({ page, context, baseURL }, { serverTime });
    const input = page.locator('#scanner-input-issue');
    await input.fill('12345');
    await expect(page.getByRole('img', { name: 'С Новым 2027 годом!' })).toBeVisible();
    await page.clock.fastForward(12000);
    await expect(page.locator('html')).toHaveAttribute('data-festive', 'off');
    await expect(page.locator('.winter-scene')).toHaveCount(0);
    await expect(input).toHaveValue('12345');
    await expect(input).toBeFocused();
    expect(writes).toEqual([]);
  });

  test('кнопка на входе сохраняет выбор, переключение на посту не отправляет скан', async ({ page, context, baseURL }) => {
    const serverTime = '2027-01-02T11:00:00Z';
    await page.clock.install({ time: new Date(serverTime) });
    const writes = await synthetic(context, baseURL, { serverTime });
    await page.goto(terminal);
    const toggle = page.getByRole('button', { name: 'Новогоднее оформление' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.winter-scene')).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem('sklad.session', 'synthetic-token'));
    await page.goto(terminal);
    const input = page.locator('#scanner-input-issue');
    await input.fill('12345');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await page.getByRole('button', { name: 'Переключить тему' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('.post-banner .winter-scene')).toBeVisible();
    await expect(page.locator('.connection-badge')).toBeVisible();
    await expect(input).toHaveValue('12345');
    expect(await page.evaluate(() => localStorage.getItem('sklad.festive'))).toBeNull();
    expect(writes).toEqual([]);
  });

  test('панорама не перекрывает поля и статус на телефоне и на компьютере', async ({ page, context, baseURL }) => {
    await startPost({ context, page, baseURL }, { role: 'owner', serverTime: '2027-01-02T11:00:00Z' });
    for (const width of [320, 390, 540, 768, 1024, 1366, 1920]) {
      await page.setViewportSize({ width, height: 768 });
      await expect(page.locator('.winter-greeting')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Новогоднее оформление' })).toBeInViewport();
      const geometry = await page.evaluate(async () => {
        await document.fonts.ready;
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const greeting = box('.winter-greeting'), status = box('.connection-badge');
        const scan = box('#scanner-input-issue'), banner = box('.post-banner');
        return {
          fits: document.documentElement.scrollWidth <= innerWidth,
          inside: [greeting, status].every(r => r.left >= banner.left && r.right <= banner.right &&
            r.top >= banner.top && r.bottom <= banner.bottom),
          separate: greeting.left >= status.right || greeting.top >= status.bottom,
          clear: scan.top >= banner.bottom,
        };
      });
      expect(geometry, String(width)).toEqual({ fits: true, inside: true, separate: true, clear: true });
    }
  });
});
