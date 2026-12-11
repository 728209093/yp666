import {expect, test, type Page, type Route} from '@playwright/test';
import {defaultDocument, entryTextDefaults, type EntryText} from '../../packages/shared/src/index';

const webUrl = 'http://127.0.0.1:5273';
const entryText = Object.fromEntries(Object.entries(entryTextDefaults).map(([key, value]) => [key, `自定义：${value}`])) as EntryText;
const challenge = {id: 'configured-entry-challenge', kind: 'slider', background: '', piece: '', width: 320, height: 180, pieceSize: 44, pieceY: 80, expiresAt: '2099-12-01T00:00:00.000Z'};

async function mockEntry(page: Page, provider: 'slider' | 'turnstile', options: {holdChallenge?: boolean; challengeFails?: boolean; longText?: boolean} = {}) {
  const document = structuredClone(defaultDocument);
  document.settings.entryText = {...entryText};
  document.settings.verificationEnabled = true;
  if (options.longText) {
    document.settings.entryText.sliderInstruction = '很长的滑块操作提示文字'.repeat(7);
    document.settings.entryText.sliderCaption = '拼图底部提示文字说明'.repeat(8);
    document.settings.entryText.sliderHelp = '请向右拖动滑块或者通过键盘移动'.repeat(10);
    document.settings.entryText.sliderTitle = '拼图标题'.repeat(14);
    document.settings.fontSizes.verificationHint = 20;
    document.settings.fontSizes.puzzleCaption = 18;
  }
  let verifyStatus = 403;
  let challengeFails = options.challengeFails ?? false;
  let pendingChallenge: Route | undefined;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/public/bootstrap') await route.fulfill({json: {site: document.settings, verificationRequired: true, verified: false, captchaProvider: provider, turnstileSiteKey: 'test-public-site-key'}});
    else if (path === '/api/verification/challenge') {
      if (options.holdChallenge && !pendingChallenge) {pendingChallenge = route; return;}
      await route.fulfill(challengeFails ? {status: 503, json: {message: '此固定服务端文案不应该显示'}} : {json: challenge});
    } else if (path === '/api/verification/verify') await route.fulfill(verifyStatus === 200 ? {json: {verified: true}} : {status: verifyStatus, json: {message: '此固定服务端文案不应该显示'}});
    else if (path === '/api/public/content') await route.fulfill({json: document});
    else if (path === '/api/visitor/messages') await route.fulfill({json: []});
    else await route.fulfill({status: 500, json: {message: `Unexpected mocked API request: ${path}`}});
  });
  await page.goto(webUrl);
  await expect(page.locator('.verification-dialog')).toBeVisible();
  return {
    async releaseChallenge() {await expect.poll(() => Boolean(pendingChallenge)).toBe(true); await pendingChallenge!.fulfill({json: challenge});},
    allowChallenge() {challengeFails = false;},
    verifyWith(status: number) {verifyStatus = status;},
  };
}

test('进入聊天和拼图加载、操作、失败及成功文案使用后台配置', async ({page}) => {
  await page.setViewportSize({width: 320, height: 844});
  const mock = await mockEntry(page, 'slider', {holdChallenge: true});
  await expect(page.getByRole('heading', {name: entryText.verificationTitle})).toBeVisible();
  await expect(page.locator('.verification-title p')).toHaveText(entryText.verificationSubtitle);
  await expect(page.locator('.puzzle-heading span')).toHaveText(entryText.sliderTitle);
  await expect(page.locator('.puzzle-overlay')).toContainText(entryText.sliderPreparing);
  await mock.releaseChallenge();
  await expect(page.locator('.puzzle-caption')).toHaveText(entryText.sliderCaption);
  await expect(page.locator('.slider-instruction')).toHaveText(entryText.sliderInstruction);
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.sliderHelp);
  await page.getByRole('slider', {name: entryText.sliderHelp}).press('Enter');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.verificationFailed);
  await expect(page.getByText('此固定服务端文案不应该显示')).toHaveCount(0);
  mock.verifyWith(503);
  await expect(page.getByRole('slider')).toBeEnabled();
  await page.getByRole('slider').press('Enter');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.serviceUnavailable);
  mock.verifyWith(200);
  await expect(page.getByRole('slider')).toBeEnabled();
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByRole('slider').press('Enter');
  await expect(page.locator('.puzzle-done')).toContainText(entryText.sliderSuccess);
  await expect(page.locator('.slider-instruction')).toHaveText(entryText.sliderSuccessShort);
  await page.clock.runFor(1200);
  await expect(page.locator('.chat-room')).toBeVisible();
});

test('拼图加载失败显示配置提示并支持刷新恢复', async ({page}) => {
  const mock = await mockEntry(page, 'slider', {challengeFails: true});
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.challengeLoadFailed);
  await expect(page.getByRole('slider')).toBeDisabled();
  mock.allowChallenge();
  await page.getByRole('button', {name: entryText.refreshChallenge}).click();
  await expect(page.getByRole('slider')).toBeEnabled();
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.sliderHelp);
});

test('窄屏的大字号验证文案完整换行且不撑破窗口', async ({page}) => {
  await page.setViewportSize({width: 320, height: 844});
  await mockEntry(page, 'slider', {longText: true});
  for (const selector of ['.puzzle-heading span', '.slider-instruction', '.verification-feedback']) {
    const text = page.locator(selector);
    await expect(text).toHaveCSS('font-size', '20px');
    expect(await text.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1)).toBe(true);
  }
  await expect(page.locator('.puzzle-caption')).toHaveCSS('font-size', '18px');
  const caption = page.locator('.puzzle-caption');
  await expect(caption).toHaveAttribute('tabindex', '0');
  const bounds = await caption.evaluate(node => {
    const text = node.getBoundingClientRect(), scene = node.parentElement!.getBoundingClientRect();
    return {inside: text.top >= scene.top && text.bottom <= scene.bottom, overflowing: node.scrollHeight > node.clientHeight};
  });
  expect(bounds).toEqual({inside: true, overflowing: true});
  await caption.focus();
  await caption.press('End');
  await expect.poll(() => caption.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop))).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const slider = await page.locator('.slider-track').boundingBox();
  expect(slider!.height).toBeGreaterThan(48);
  await page.screenshot({path: '.local/final-verification-mobile.png', fullPage: true});
});

test('第三方验证的应用提示、过期和重试文案使用后台配置', async ({page}) => {
  await page.addInitScript(() => {
    const state = {callbacks: {} as Record<string, (token?: string) => void>, resets: 0};
    (window as unknown as {entryVerificationTest: typeof state}).entryVerificationTest = state;
    (window as unknown as {turnstile: unknown}).turnstile = {
      render(_container: HTMLElement, callbacks: typeof state.callbacks) {state.callbacks = callbacks; return 'mock-verification-widget';},
      reset() {state.resets++;}, remove() {},
    };
  });
  const mock = await mockEntry(page, 'turnstile');
  const trigger = (name: string) => page.evaluate(name => {
    const state = (window as unknown as {entryVerificationTest: {callbacks: Record<string, (token?: string) => void>}}).entryVerificationTest;
    state.callbacks[name]!('mock-token');
  }, name);
  await trigger('error-callback');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.serviceUnavailable);
  await page.getByRole('button', {name: entryText.retryVerification}).click();
  await expect(page.locator('.verification-feedback')).toHaveCount(0);
  await trigger('expired-callback');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.verificationExpired);
  await trigger('callback');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.verificationFailed);
  await expect(page.getByText('此固定服务端文案不应该显示')).toHaveCount(0);
  mock.verifyWith(200);
  await trigger('callback');
  await expect(page.locator('.chat-room')).toBeVisible();
});

test('第三方脚本加载失败使用配置提示', async ({page}) => {
  await page.route('https://challenges.cloudflare.com/**', route => route.abort());
  await mockEntry(page, 'turnstile');
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.serviceLoadFailed);
});

test('第三方验证加载中和连接超时使用配置提示', async ({page}) => {
  await page.clock.install();
  await page.route('https://challenges.cloudflare.com/**', route => route.fulfill({contentType: 'text/javascript', body: ''}));
  await mockEntry(page, 'turnstile');
  await expect(page.locator('.turnstile-loading')).toContainText(entryText.turnstileLoading);
  await page.clock.runFor(21000);
  await expect(page.locator('.verification-feedback')).toHaveText(entryText.serviceTimeout);
  await expect(page.locator('.turnstile-loading')).toHaveCount(0);
});
