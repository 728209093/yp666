import {test, expect, type Page} from '@playwright/test';
import {defaultDocument, type SiteDocument} from '../../packages/shared/src/index';

const webUrl = 'http://127.0.0.1:5273';
const backdrop = '/assets/appearance-backdrop.svg';
const firstIcon = '/assets/appearance-icon-a.svg';
const nextIcon = '/assets/appearance-icon-b.svg';
const defaultIcon = '/assets/favicon.svg';

function appearanceDocument(): SiteDocument {
  return {
    ...structuredClone(defaultDocument),
    settings: {
      ...defaultDocument.settings,
      brandName: '在线客服', welcomeMessage: '您好，请问有什么可以帮您？',
      verificationEnabled: false, chatBackgroundUrl: backdrop,
      serviceNameFontSize: 14, faviconUrl: firstIcon,
    },
    blocks: [],
    faqs: [{id: 'appearance-faq', question: '这里可以了解哪些服务？', answer: '欢迎留言咨询。', enabled: true}],
  };
}

async function mockAppearance(page: Page, initial: SiteDocument, verified = true) {
  await page.clock.install({time: new Date('2026-11-27T04:00:00.000Z')});
  let published = structuredClone(initial);
  let contentRequests = 0;
  await page.route('**/assets/appearance-*.svg', async route => {
    if (route.request().url().includes('missing')) {
      await route.fulfill({status: 404, body: 'Not found'});
      return;
    }
    const color = route.request().url().includes('backdrop') ? '#c7d6e4' : route.request().url().includes('icon-b') ? '#9e3544' : '#294f7f';
    await route.fulfill({contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="${color}"/><circle cx="60" cy="60" r="26" fill="#ffffff"/></svg>`});
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/public/bootstrap') await route.fulfill({json: {site: initial.settings, verificationRequired: !verified, verified, captchaProvider: 'local'}});
    else if (path === '/api/public/content' && verified) {contentRequests++; await route.fulfill({json: published});}
    else if (path === '/api/visitor/messages' && verified && route.request().method() === 'GET') await route.fulfill({json: []});
    else if (path === '/api/verification/challenge' && !verified) await route.fulfill({json: {id: 'appearance-challenge', kind: 'slider', background: '', piece: '', width: 320, height: 180, pieceSize: 44, pieceY: 80, expiresAt: '2026-11-27T04:10:00.000Z'}});
    else {
      await route.fulfill({status: 500, json: {message: `Unexpected mocked API request: ${path}`}});
      throw new Error(`Unexpected mocked API request: ${path}`);
    }
  });
  await page.goto(webUrl);
  await expect(page.locator('.loading-screen')).toBeHidden();
  if (verified) await expect(page.getByRole('textbox', {name: '咨询消息'})).toBeVisible();
  else await expect(page.locator('.verification-dialog')).toBeVisible();
  return {
    publish(document: SiteDocument) {published = structuredClone(document);},
    requests: () => contentRequests,
  };
}

async function iconPath(page: Page, rel = 'icon') {
  return page.locator(`head link[rel="${rel}"]`).evaluate((link: HTMLLinkElement) => new URL(link.href).pathname);
}

async function expectReadableFaq(page: Page) {
  const colors = await page.locator('.faq-chip').first().evaluate(node => {
    const style = getComputedStyle(node);
    const rgb = (value: string) => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const luminance = (channels: number[]) => channels.map(channel => {
      const s = channel / 255;
      return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
    }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const foreground = luminance(rgb(style.color)), background = luminance(rgb(style.backgroundColor));
    return {ratio: (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05), color: style.color};
  });
  expect(colors.ratio).toBeGreaterThanOrEqual(4.5);
  // The shortcut text should use a neutral dark color rather than the previous pale green.
  expect(colors.color).not.toBe('rgb(115, 137, 96)');
}

for (const [width, size] of [[320, 14], [390, 16], [1440, 18]] as const) {
  test(`客服字号受控、文字清晰且背景覆盖页面边缘（${width}px）`, async ({page}, testInfo) => {
    await page.setViewportSize({width, height: 844});
    const document = appearanceDocument();
    document.settings.serviceNameFontSize = size;
    await mockAppearance(page, document);
    await expect(page.locator('.assistant-message .message-author').first()).toHaveCSS('font-size', `${size}px`);
    await expectReadableFaq(page);
    const edges = await page.locator('.site-shell').evaluate(node => {
      const style = getComputedStyle(node), box = node.getBoundingClientRect();
      return {left: box.left, top: box.top, right: box.right, bottom: box.bottom,
        background: style.backgroundImage, size: style.backgroundSize, color: style.backgroundColor,
        width: window.innerWidth, height: window.innerHeight, pageWidth: window.document.documentElement.scrollWidth};
    });
    expect(edges.background).toContain(backdrop);
    expect(edges.size.split(',').every(size => size.trim() === 'cover')).toBe(true);
    expect(edges.color).not.toBe('rgba(0, 0, 0, 0)');
    expect(edges.left).toBe(0);
    expect(edges.top).toBe(0);
    expect(edges.right).toBe(edges.width);
    expect(edges.bottom).toBe(edges.height);
    expect(edges.pageWidth).toBeLessThanOrEqual(edges.width);
    if (width <= 390) {
      const room = await page.locator('.room-layout').boundingBox();
      expect(room!.x).toBe(0);
      expect(room!.y).toBe(0);
      expect(room!.width).toBe(width);
    }
    await expect.poll(() => iconPath(page)).toBe(firstIcon);
    await page.screenshot({path: testInfo.outputPath(`appearance-${width}.png`), fullPage: true});
  });
}

test('发布后的名称字号和标签图标自动同步，清空图标恢复默认', async ({page}) => {
  const document = appearanceDocument();
  const mock = await mockAppearance(page, document);
  await expect.poll(() => iconPath(page)).toBe(firstIcon);
  await expect.poll(() => iconPath(page, 'apple-touch-icon')).toBe(firstIcon);
  const update = structuredClone(document);
  update.settings.serviceNameFontSize = 100;
  update.settings.faviconUrl = nextIcon;
  mock.publish(update);
  await page.clock.runFor(16000);
  await expect.poll(mock.requests).toBeGreaterThan(1);
  await expect(page.locator('.assistant-message .message-author').first()).toHaveCSS('font-size', '18px');
  await expect.poll(() => iconPath(page)).toBe(nextIcon);
  await expect.poll(() => iconPath(page, 'apple-touch-icon')).toBe(nextIcon);
  const clear = structuredClone(update);
  clear.settings.faviconUrl = '';
  mock.publish(clear);
  const before = mock.requests();
  await page.clock.runFor(16000);
  await expect.poll(mock.requests).toBeGreaterThan(before);
  await expect.poll(() => iconPath(page)).toBe(defaultIcon);
  await expect.poll(() => iconPath(page, 'apple-touch-icon')).toBe(defaultIcon);
});

test('聊天附件按钮兼容旧配置并同步发布后的文案', async ({page}) => {
  await page.setViewportSize({width: 320, height: 844});
  const document = appearanceDocument();
  delete (document.settings as Partial<SiteDocument['settings']>).chatImageLabel;
  delete (document.settings as Partial<SiteDocument['settings']>).chatVideoLabel;
  const mock = await mockAppearance(page, document);
  await page.getByRole('button', {name: '发送图片或视频', exact: true}).click();
  const labels = page.locator('.attachment-panel strong');
  await expect(labels).toHaveText(['发送图片', '发送视频']);
  await expect(page.locator('.attachment-panel')).toContainText('50 MB');
  const updated = structuredClone(document);
  updated.settings.chatImageLabel = '上传照片';
  updated.settings.chatVideoLabel = '分享视频';
  mock.publish(updated);
  await page.clock.runFor(16000);
  await expect(labels).toHaveText(['上传照片', '分享视频']);
  updated.settings.chatImageLabel = 'W'.repeat(20);
  updated.settings.chatVideoLabel = '视频'.repeat(10);
  mock.publish(updated);
  await page.clock.runFor(16000);
  await expect(labels).toHaveText([updated.settings.chatImageLabel, updated.settings.chatVideoLabel]);
  for (const button of await page.locator('.attachment-panel > button').all()) {
    expect(await button.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
});

test('聊天视频允许50MB并拒绝超限文件，图片仍限制5MB', async ({page}) => {
  await mockAppearance(page, appearanceDocument());
  const uploads: number[] = [];
  const sent: string[] = [];
  // Intercept only the network transport; real File sizes and selection events exercise the UI.
  await page.exposeFunction('recordAttachmentUpload', (size: number) => uploads.push(size));
  await page.evaluate(() => {
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(body) {
      if (!(body instanceof FormData)) return originalSend.call(this, body);
      const file = body.get('file') as File;
      void (window as unknown as {recordAttachmentUpload: (size: number) => Promise<void>}).recordAttachmentUpload(file.size).then(() => {
        Object.defineProperty(this, 'status', {value: 200});
        Object.defineProperty(this, 'responseText', {value: JSON.stringify({url: '/uploads/clip.webm', type: 'video', fileName: file.name})});
        this.dispatchEvent(new ProgressEvent('load'));
      });
    };
  });
  await page.route('**/api/visitor/messages', async route => {
    if (route.request().method() === 'POST') sent.push(route.request().postDataJSON().type);
    await route.fulfill({json: []});
  });
  const select = async (label: string, size: number, type: string) => {
    await page.getByLabel(label, {exact: true}).evaluate((element, file) => {
      const input = element as HTMLInputElement;
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(file.size)], file.type === 'video/webm' ? 'clip.webm' : 'image.png', {type: file.type}));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', {bubbles: true}));
    }, {size, type});
  };
  await select('上传聊天视频', 50 * 1024 * 1024, 'video/webm');
  await expect.poll(() => sent.length).toBe(1);
  expect(uploads).toEqual([50 * 1024 * 1024]);
  expect(sent).toEqual(['video']);
  await expect(page.locator('.upload-progress')).toHaveCount(0);
  await select('上传聊天视频', 50 * 1024 * 1024 + 1, 'video/webm');
  await expect(page.locator('.send-error')).toContainText('视频最大支持 50 MB');
  await select('上传聊天图片', 5 * 1024 * 1024 + 1, 'image/png');
  await expect(page.locator('.send-error')).toContainText('图片最大支持 5 MB');
  expect(uploads).toHaveLength(1);
});

test('发布聊天提示字号和大小限制后访客自动同步并按新限制拦截', async ({page}, testInfo) => {
  await page.setViewportSize({width: 320, height: 844});
  const document = appearanceDocument();
  const mock = await mockAppearance(page, document);
  const update = structuredClone(document);
  update.settings.chatHintFontSize = 18;
  update.settings.imageMaxUploadMb = 2;
  update.settings.videoMaxUploadMb = 80;
  Object.assign(update.settings.chatText, {
    assistantName: '专属咨询顾问', faqTitle: '咨询前请先查看这里', emojiTitle: '用表情表达心情',
    imageHint: '请上传清晰照片，单张不超过 {size} MB', videoHint: '展示你的视频作品，最大 {size} MB',
    imageTooLarge: '照片请压缩到 {size} MB 以内', videoTooLarge: '视频请压缩到 {size} MB 以内',
  });
  mock.publish(update);
  await page.clock.runFor(16000);
  await expect(page.locator('.assistant-message .message-author').first()).toContainText('专属咨询顾问');
  await expect(page.locator('.faq-heading span')).toHaveText('咨询前请先查看这里');
  await expect(page.locator('.faq-heading span')).toHaveCSS('font-size', '18px');
  await page.getByRole('button', {name: '发送图片或视频', exact: true}).click();
  await expect(page.locator('.attachment-panel small')).toHaveText(['请上传清晰照片，单张不超过 2 MB', '展示你的视频作品，最大 80 MB']);
  await expect(page.locator('.attachment-panel small').first()).toHaveCSS('font-size', '18px');
  for (const element of await page.locator('.attachment-panel > button').all()) {
    expect(await element.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await page.screenshot({path: testInfo.outputPath('chat-hints-mobile.png')});
  let uploads = 0;
  await page.route('**/api/visitor/uploads', route => {uploads++; return route.fulfill({status: 500, json: {message: 'Unexpected upload'}});});
  for (const [label, size, type, message] of [
    ['上传聊天视频', 80 * 1024 * 1024 + 1, 'video/webm', '视频请压缩到 80 MB 以内'],
    ['上传聊天图片', 2 * 1024 * 1024 + 1, 'image/png', '照片请压缩到 2 MB 以内'],
  ] as const) {
    await page.getByLabel(label, {exact: true}).evaluate((node, file) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(file.size)], 'oversized', {type: file.type}));
      (node as HTMLInputElement).files = transfer.files;
      node.dispatchEvent(new Event('change', {bubbles: true}));
    }, {size, type});
    await expect(page.locator('.send-error')).toContainText(message);
  }
  expect(uploads).toBe(0);
  await page.getByRole('button', {name: '用表情表达心情', exact: true}).click();
  await expect(page.locator('.emoji-panel .panel-heading span')).toHaveText('用表情表达心情');
});

test('自定义发送状态和上传进度在聊天中呈现', async ({page}) => {
  const document = appearanceDocument();
  document.settings.chatText.sent = '已送达客服';
  document.settings.chatText.uploading = '作品上传中 {progress}%';
  await mockAppearance(page, document);
  await page.route('**/api/visitor/messages', async route => {
    const messages = route.request().method() === 'POST' ? [{id: 'sent-message', role: 'visitor', type: 'text', content: '你好', createdAt: '2026-11-27T04:00:00Z'}] : [];
    await route.fulfill({json: messages});
  });
  await page.getByRole('textbox', {name: '咨询消息', exact: true}).fill('你好');
  await page.getByRole('button', {name: '发送消息', exact: true}).click();
  await expect(page.locator('.message-sent')).toContainText('已送达客服');
  await page.evaluate(() => {
    XMLHttpRequest.prototype.send = function() {
      this.upload.dispatchEvent(new ProgressEvent('progress', {lengthComputable: true, loaded: 37, total: 100}));
    };
  });
  await page.getByLabel('上传聊天视频', {exact: true}).setInputFiles({name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from('mock')});
  await expect(page.locator('.upload-progress')).toContainText('作品上传中 37%');
});

test('空问题提示和无具体原因的发送失败使用后台文案', async ({page}) => {
  const document = appearanceDocument();
  document.faqs = [];
  document.settings.chatText.helpEmpty = '直接留言，我们会尽快回复';
  document.settings.chatText.sendFailed = '消息没发出去，请稍后再试';
  await mockAppearance(page, document);
  await expect(page.locator('.faq-empty-hint')).toHaveText('直接留言，我们会尽快回复');
  await page.route('**/api/visitor/messages', async route => {
    if (route.request().method() === 'POST') await route.fulfill({status: 502, body: 'Bad gateway'});
    else await route.fulfill({json: []});
  });
  await page.getByRole('textbox', {name: '咨询消息', exact: true}).fill('你好');
  await page.getByRole('button', {name: '发送消息', exact: true}).click();
  await expect(page.locator('.send-error')).toContainText('消息没发出去，请稍后再试');
});

test('后端拒绝发送和上传时仍使用发布的错误提示', async ({page}) => {
  const document = appearanceDocument();
  Object.assign(document.settings.chatText, {rateLimited:'请歇一会再发送', serviceBusy:'客服系统维护中，请稍后重试', invalidMedia:'请换成有效照片或视频', sendFailed:'消息未送达，请重试'});
  await mockAppearance(page, document);
  let status = 429;
  await page.route('**/api/visitor/messages', route => route.request().method() === 'POST'
    ? route.fulfill({status, json:{message:'固定的服务端消息'}}) : route.fulfill({json:[]}));
  await page.getByRole('textbox', {name:'咨询消息',exact:true}).fill('你好');
  for (const [code, expected] of [[429,'请歇一会再发送'],[503,'客服系统维护中，请稍后重试'],[400,'消息未送达，请重试']] as const) {
    status = code;
    await page.getByRole('button', {name:'发送消息',exact:true}).click();
    await expect(page.locator('.send-error')).toContainText(expected);
    await expect(page.getByText('固定的服务端消息')).toHaveCount(0);
  }
  let uploadResponse = {status:400,json:{message:'文件解码异常',code:''}};
  await page.route('**/api/visitor/uploads', route => route.fulfill(uploadResponse));
  await page.getByLabel('上传聊天图片', {exact:true}).setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
  await expect(page.locator('.send-error')).toContainText('请换成有效照片或视频');
  // The server may have a newer published limit than the open visitor page.
  uploadResponse = {status:413,json:{code:'UPLOAD_TOO_LARGE',message:'新发布的图片限制为 1 MB'}};
  await page.getByLabel('上传聊天图片', {exact:true}).setInputFiles({name:'small.png',mimeType:'image/png',buffer:Buffer.from('mock')});
  await expect(page.locator('.send-error')).toContainText('新发布的图片限制为 1 MB');
});

test('未进入聊天的验证页也使用后台设置的标签图标', async ({page}) => {
  const document = appearanceDocument();
  document.settings.verificationEnabled = true;
  const mock = await mockAppearance(page, document, false);
  await expect.poll(() => iconPath(page)).toBe(firstIcon);
  await expect.poll(() => iconPath(page, 'apple-touch-icon')).toBe(firstIcon);
  expect(mock.requests()).toBe(0);
});

test('图标资源不可用时回退默认，旧设置缺少字号仍正常显示', async ({page}) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const document = appearanceDocument();
  document.settings.faviconUrl = '/assets/appearance-missing.svg';
  delete (document.settings as Partial<SiteDocument['settings']>).serviceNameFontSize;
  await mockAppearance(page, document);
  await expect.poll(() => iconPath(page)).toBe(defaultIcon);
  await expect.poll(() => iconPath(page, 'apple-touch-icon')).toBe(defaultIcon);
  await expect(page.locator('.assistant-message .message-author').first()).toHaveCSS('font-size', '14px');
  expect(errors).toEqual([]);
});
