import {test, expect, type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {defaultDocument, type MediaPresentation, type SiteDocument} from '../../packages/shared/src/index';

const video = readFileSync('tests/fixtures/browser-recorded.webm');
const poster = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320"><rect width="640" height="320" fill="#53745a"/></svg>';
const videoPresentation: MediaPresentation = {width: 160, height: 120, posterUrl: '/uploads/clip.poster.webp', playbackUrl: '/uploads/clip.playback.mp4'};
function block(type: 'image' | 'video' | 'text', id: string, title = id): SiteDocument['blocks'][number] {
  return {id, type, title, content: '', contentFormat: 'plain', imageUrl: '', videoUrl: '', url: '', buttonText: '', enabled: true, sortOrder: 0};
}
async function mock(page: Page, document: SiteDocument) {
  document.settings.verificationEnabled = false; document.settings.welcomeMessage = ''; document.faqs = [];
  const requests: string[] = [];
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/public/bootstrap') return route.fulfill({json: {site: document.settings, verified: true, verificationRequired: false, captchaProvider: 'local'}});
    if (path === '/api/public/content') return route.fulfill({json: document});
    if (path === '/api/visitor/messages') return route.fulfill({json: []});
    return route.fulfill({status: 500, json: {message: 'Unexpected API call'}});
  });
  await page.route('**/uploads/**', route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    return path.endsWith('.webp') ? route.fulfill({contentType: 'image/svg+xml', body: poster}) : route.fulfill({contentType: 'video/webm', body: video});
  });
  return {requests};
}

test('聊天页按屏幕选择小图，查看大图才加载高清主图', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const document = structuredClone(defaultDocument);
  document.blocks = [{...block('image', 'photo'), imageUrl: '/uploads/master.webp'}];
  document.media = {'/uploads/master.webp': {width: 2400, height: 1200, sources: [{url: '/uploads/photo-640.webp', width: 640}, {url: '/uploads/photo-1280.webp', width: 1280}]}};
  const state = await mock(page, document);
  await page.goto('http://127.0.0.1:5273');
  const image = page.locator('img.content-card-image');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).currentSrc)).toContain('/photo-640.webp');
  await expect(image).toHaveAttribute('width', '2400');
  await expect(image).toHaveAttribute('height', '1200');
  expect(state.requests).not.toContain('/uploads/master.webp');
  await page.locator('.content-image-button').click();
  await expect(page.locator('.lightbox-content img')).toHaveAttribute('src', '/uploads/master.webp');
  await expect.poll(() => state.requests.includes('/uploads/master.webp')).toBe(true);
});

test('离屏旧视频不读取数据，有封面的视频点击后才请求播放副本', async ({page}) => {
  const document = structuredClone(defaultDocument);
  document.blocks = [
    {...block('video', 'near'), videoUrl: '/uploads/original.webm'},
    {...block('text', 'spacer'), content: '长内容\n'.repeat(120), sortOrder: 1},
    {...block('video', 'far'), videoUrl: '/uploads/far.webm', sortOrder: 2},
  ];
  document.media = {'/uploads/original.webm': videoPresentation};
  const state = await mock(page, document);
  await page.goto('http://127.0.0.1:5273');
  const near = page.locator('.video-player').first(), far = page.locator('.video-player').last();
  await expect(near.locator('video')).toHaveAttribute('poster', '/uploads/clip.poster.webp');
  await expect(near.locator('video')).not.toHaveAttribute('src');
  await expect(far.locator('video')).not.toHaveAttribute('src');
  expect(state.requests.filter(path => /\.(mp4|webm)$/.test(path))).toEqual([]);
  await near.locator('video').evaluate(node => {(node as HTMLVideoElement).loop = true;});
  await near.getByRole('button').click();
  await expect(near.locator('video')).toHaveAttribute('src', '/uploads/clip.playback.mp4');
  await expect.poll(() => near.locator('video').evaluate(node => (node as HTMLVideoElement).paused)).toBe(false);
  expect(state.requests).not.toContain('/uploads/original.webm');
  await far.scrollIntoViewIfNeeded();
  await expect(far.locator('video')).toHaveAttribute('src', '/uploads/far.webm');
});

test('播放副本不可用时回退原视频，后台优化完成不会中断当前播放', async ({page}) => {
  const document = structuredClone(defaultDocument);
  document.blocks = [{...block('video', 'clip'), videoUrl: '/uploads/original.webm'}];
  document.media = {'/uploads/original.webm': videoPresentation};
  const state = await mock(page, document);
  await page.route('**/uploads/clip.playback.mp4', route => {state.requests.push('/uploads/clip.playback.mp4'); return route.fulfill({status: 404});});
  await page.goto('http://127.0.0.1:5273');
  const player = page.locator('.video-player'), element = player.locator('video');
  await element.evaluate(node => {(node as HTMLVideoElement).loop = true;});
  await player.getByRole('button').click();
  await expect(element).toHaveAttribute('src', '/uploads/original.webm');
  await expect.poll(() => element.evaluate(node => (node as HTMLVideoElement).paused)).toBe(false);
  expect(state.requests.filter(path => path === '/uploads/clip.playback.mp4').length).toBe(1);
  const before = await element.evaluate(node => (node as HTMLVideoElement).currentSrc);
  document.media['/uploads/original.webm'] = {...videoPresentation, playbackUrl: '/uploads/finished.playback.mp4'};
  await page.clock.install();
  await page.clock.runFor(16000);
  expect(await element.evaluate(node => (node as HTMLVideoElement).currentSrc)).toBe(before);
  expect(state.requests).not.toContain('/uploads/finished.playback.mp4');
});

test('衍生小图不存在时恢复高清图片，旧图片仍使用原地址', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const document = structuredClone(defaultDocument);
  document.blocks = [{...block('image', 'new'), imageUrl: '/uploads/master.webp'}, {...block('image', 'legacy'), imageUrl: '/uploads/legacy.webp', sortOrder: 1}];
  document.media = {'/uploads/master.webp': {width: 2400, height: 1200, sources: [{url: '/uploads/missing.webp', width: 640}]}};
  const state = await mock(page, document);
  await page.route('**/uploads/missing.webp', route => route.fulfill({status: 404}));
  await page.goto('http://127.0.0.1:5273');
  const image = page.locator('img.content-card-image').first();
  await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).currentSrc)).toContain('/master.webp');
  await expect(image).not.toHaveAttribute('srcset');
  await expect(page.locator('img.content-card-image').last()).not.toHaveAttribute('srcset');
  expect(state.requests).toContain('/uploads/master.webp');
});

test('元信息已加载但尚未播放时，点击会采用后台刚完成的播放副本', async ({page}) => {
  const document = structuredClone(defaultDocument);
  document.blocks = [{...block('video', 'clip'), videoUrl: '/uploads/original.webm'}];
  await mock(page, document);
  await page.goto('http://127.0.0.1:5273');
  const player = page.locator('.video-player'), element = player.locator('video');
  await expect(element).toHaveAttribute('src', '/uploads/original.webm');
  document.media = {'/uploads/original.webm': videoPresentation};
  await page.clock.install();
  await page.clock.runFor(16000);
  await expect(element).toHaveAttribute('poster', '/uploads/clip.poster.webp');
  await element.evaluate(node => {(node as HTMLVideoElement).loop = true;});
  await player.getByRole('button').click();
  await expect(element).toHaveAttribute('src', '/uploads/clip.playback.mp4');
  await expect.poll(() => element.evaluate(node => (node as HTMLVideoElement).paused)).toBe(false);
});
