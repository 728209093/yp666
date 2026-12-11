import {test, expect, type Page} from '@playwright/test';
import {defaultDocument, type SiteDocument} from '../../packages/shared/src/index';

async function mockSettings(page: Page) {
  const original = structuredClone(defaultDocument);
  original.blocks = [];
  delete (original.settings as Partial<SiteDocument['settings']>).fontSizes;
  delete (original.settings as Partial<SiteDocument['settings']>).entryText;
  let saved: SiteDocument | undefined, published: SiteDocument | undefined;
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === '/api/admin/auth/me') await route.fulfill({json:{username:'admin'}});
    else if (path === '/api/admin/uploads/limits') await route.fulfill({json:{imageMaxUploadMb:5,videoMaxUploadMb:50}});
    else if (path === '/api/admin/content') {
      if (request.method() === 'PUT') saved = request.postDataJSON().document;
      await route.fulfill({json:{draft:saved || original,published:published || original,publishedAt:null}});
    } else if (path === '/api/admin/content/publish' && request.method() === 'POST') {
      published = structuredClone(saved!);
      await route.fulfill({json:{draft:saved,published,publishedAt:'2026-11-27T04:00:00Z'}});
    } else throw new Error(`Unexpected mock request: ${path}`);
  });
  await page.goto('/#settings');
  await expect(page.getByRole('heading',{name:'界面字号',exact:true})).toBeVisible();
  return {saved:() => saved,published:() => published};
}

test('旧设置兼容，字号、验证文案及日期模板可保存草稿后发布并重新载入', async ({page}) => {
  const state = await mockSettings(page);
  const messageSize = page.getByRole('spinbutton',{name:'聊天消息正文字号',exact:true});
  await expect(messageSize).toHaveValue('15');
  await messageSize.fill('22'); await messageSize.blur();
  const welcomeSize = page.getByRole('spinbutton',{name:'欢迎语字号',exact:true});
  await welcomeSize.fill('24'); await welcomeSize.blur();
  await page.locator('.typography-panel summary').filter({hasText:'按钮与辅助文字'}).click();
  const placeholder = page.getByRole('spinbutton',{name:'输入框提示字号',exact:true});
  await expect(placeholder).toHaveValue('');
  await placeholder.fill('20'); await placeholder.blur();
  await page.getByRole('button',{name:'输入框提示字号跟随提示字号',exact:true}).click();
  await expect(placeholder).toHaveValue('');
  await page.locator('.chat-settings-panel summary').filter({hasText:'进入聊天与安全验证'}).click();
  await page.getByRole('textbox',{name:'验证窗口标题',exact:true}).fill('欢迎，请先验证');
  await page.locator('.chat-settings-panel summary').filter({hasText:'日期与媒体'}).click();
  await page.locator('#chat-text-dateYesterday').fill('前一日 {time}');
  await page.getByRole('button',{name:'预览草稿',exact:true}).click();
  await expect(page.locator('.preview-bubble')).toHaveCSS('font-size','24px');
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'保存草稿',exact:true}).click();
  await expect.poll(() => state.saved()?.settings.fontSizes.message).toBe(22);
  expect(state.saved()?.settings.fontSizes.placeholder).toBeNull();
  expect(state.saved()?.settings.entryText.verificationTitle).toBe('欢迎，请先验证');
  expect(state.saved()?.settings.chatText.dateYesterday).toBe('前一日 {time}');
  expect(state.published()).toBeUndefined();
  await page.getByRole('button',{name:'发布到前台',exact:true}).click();
  await page.getByRole('button',{name:'确认发布',exact:true}).click();
  await expect.poll(() => state.published()?.settings.fontSizes.message).toBe(22);
  expect(state.published()?.settings.entryText.verificationTitle).toBe('欢迎，请先验证');
  expect(state.published()?.settings.chatText.dateYesterday).toBe('前一日 {time}');
  await page.reload();
  await expect(messageSize).toHaveValue('22');
  await page.locator('.chat-settings-panel summary').filter({hasText:'进入聊天与安全验证'}).click();
  await expect(page.getByRole('textbox',{name:'验证窗口标题',exact:true})).toHaveValue('欢迎，请先验证');
});
