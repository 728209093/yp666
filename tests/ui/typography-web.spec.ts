import {test, expect, type Page} from '@playwright/test';
import {defaultDocument, type ChatMessage, type SiteDocument} from '../../packages/shared/src/index';

function typographyDocument() {
  const document = structuredClone(defaultDocument);
  Object.assign(document.settings, {verificationEnabled: false, chatHintFontSize: 18, serviceNameFontSize: 17});
  Object.assign(document.settings.fontSizes, {
    message: 22, welcome: 23, announcement: 19, composer: 24, placeholder: null,
    visitorName: 16, date: 17, contentTitle: 26, contentBody: 21, faqTitle: 20,
    faqQuestion: 19, button: 18, mediaCaption: 20, emoji: 30,
  });
  document.blocks = [
    {id:'text',type:'text',title:'文字模块标题',content:'普通模块正文',contentFormat:'plain',imageUrl:'',videoUrl:'',buttonText:'',url:'',enabled:true,sortOrder:0},
    {id:'rich',type:'text',title:'富文本模块',content:'<p>继承正文<span style="font-size:32px">单独字号</span></p>',contentFormat:'richtext',imageUrl:'',videoUrl:'',buttonText:'',url:'',enabled:true,sortOrder:1},
    {id:'image',type:'image',title:'大图说明',content:'',contentFormat:'plain',imageUrl:'/assets/typography.svg',videoUrl:'',buttonText:'',url:'',enabled:true,sortOrder:2},
    {id:'link',type:'link',title:'链接模块',content:'',contentFormat:'plain',imageUrl:'',videoUrl:'',buttonText:'前往查看',url:'https://example.com',enabled:true,sortOrder:3},
  ];
  return document;
}

const messages: ChatMessage[] = [
  {id:'visitor-text',role:'visitor',type:'text',content:'访客普通消息',createdAt:'2026-11-26T04:00:00Z'},
  {id:'admin-rich',role:'admin',type:'richtext',content:'<p>客服富文本<span style="font-size:28px">客服指定字号</span></p>',createdAt:'2026-11-26T04:06:00Z'},
];

async function mockRoom(page: Page, initial: SiteDocument) {
  await page.clock.install({time:new Date('2026-11-26T04:10:00Z')});
  let published = structuredClone(initial);
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/public/bootstrap') await route.fulfill({json:{site:published.settings,verificationRequired:false,verified:true,captchaProvider:'local'}});
    else if (path === '/api/public/content') await route.fulfill({json:published});
    else if (path === '/api/visitor/messages' && route.request().method() === 'GET') await route.fulfill({json:messages});
    else throw new Error(`Unexpected mock request: ${path}`);
  });
  await page.route('**/assets/typography.svg', route => route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#afc6a1"/></svg>'}));
  await page.goto('http://127.0.0.1:5273');
  await expect(page.locator('.composer-form textarea')).toBeVisible();
  await expect(page.locator('.loading-screen')).toBeHidden();
  return {publish(document: SiteDocument) {published = structuredClone(document);}};
}

for (const width of [320, 1440]) {
  test(`所有聊天区域使用已发布字号且保留富文本局部字号（${width}px）`, async ({page}) => {
    await page.setViewportSize({width,height:960});
    const document = typographyDocument();
    await mockRoom(page, document);
    for (const [selector, size] of [
      ['.announcement-track>span',19],['.welcome-bubble>p',23],['.visitor-message .message-bubble>p',22],
      ['.message-bubble .rich-message',22],['.visitor-message .message-author',16],['.assistant-message .message-author',17],
      ['.date-divider time',17],['.content-card h3',26],['.content-card-copy>p',21],['.content-richtext>p',21],
      ['.faq-heading',20],['.faq-chip',19],['.content-link',18],['.composer-form textarea',24],['.message-sent',18],
    ] as const) await expect(page.locator(selector).first()).toHaveCSS('font-size',`${size}px`);
    await expect(page.getByText('单独字号',{exact:true})).toHaveCSS('font-size','32px');
    await expect(page.getByText('客服指定字号',{exact:true})).toHaveCSS('font-size','28px');
    expect(await page.locator('.composer-form textarea').evaluate(node => getComputedStyle(node,'::placeholder').fontSize)).toBe('18px');
    await page.getByRole('button',{name:'发送图片或视频',exact:true}).click();
    await expect(page.locator('.attachment-panel strong').first()).toHaveCSS('font-size','18px');
    await expect(page.locator('.attachment-panel small').first()).toHaveCSS('font-size','18px');
    await page.getByRole('button',{name:document.settings.chatText.emojiTitle,exact:true}).click();
    await expect(page.locator('.emoji-grid button').first()).toHaveCSS('font-size','30px');
    await page.getByRole('button',{name:document.settings.chatText.emojiTitle,exact:true}).click();
    await page.locator('.content-image-button').click();
    await expect(page.locator('.lightbox-content>p')).toHaveText('大图说明');
    await expect(page.locator('.lightbox-content>p')).toHaveCSS('font-size','20px');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('已发布字号变更刷新后生效，输入提示可独立设置或跟随提示字号', async ({page}) => {
  const document = typographyDocument();
  const state = await mockRoom(page, document);
  const placeholderSize = () => page.locator('.composer-form textarea').evaluate(node => getComputedStyle(node,'::placeholder').fontSize);
  expect(await placeholderSize()).toBe('18px');
  document.settings.fontSizes.placeholder = 22;
  document.settings.chatHintFontSize = 13;
  state.publish(document);
  await page.reload();
  await expect(page.locator('.composer-form textarea')).toBeVisible();
  expect(await placeholderSize()).toBe('22px');
  document.settings.fontSizes.placeholder = null;
  state.publish(document);
  await page.reload();
  await expect(page.locator('.composer-form textarea')).toBeVisible();
  expect(await placeholderSize()).toBe('13px');
});
