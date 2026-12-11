import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatTextDefaults, entryTextDefaults, defaultDocument, formatChatText, siteDocumentSchema} from '@yp666/shared';
import {formatChatTime} from '../../web/src/chat-time.js';
import {normalizeSiteDocument} from '../src/site-content.js';

test('old documents receive independent chat defaults and partial settings merge safely', () => {
  const original = JSON.parse(JSON.stringify(defaultDocument));
  delete original.settings.chatText;
  delete original.settings.chatHintFontSize;
  const first = normalizeSiteDocument(original);
  assert.deepEqual(first.settings.chatText, chatTextDefaults);
  assert.equal(first.settings.chatHintFontSize, 12);
  first.settings.chatText.sent = '送达';
  assert.equal(normalizeSiteDocument(original).settings.chatText.sent, '已发送');
  original.settings.chatText = {sent: '  已送达  '};
  assert.equal(normalizeSiteDocument(original).settings.chatText.sent, '已送达');
  assert.equal(normalizeSiteDocument(original).settings.chatText.uploading, chatTextDefaults.uploading);
});

test('entry defaults and date templates stay compatible and require their date components', () => {
  const legacy = JSON.parse(JSON.stringify(defaultDocument));
  delete legacy.settings.entryText;
  assert.deepEqual(normalizeSiteDocument(legacy).settings.entryText, entryTextDefaults);
  for (const [key, value] of [['dateToday','今天'], ['dateThisYear','{month}/{day}'], ['dateOtherYear','{year}/{month}/{day} {time} {unknown}']]) {
    const document = structuredClone(defaultDocument);
    Object.assign(document.settings.chatText, {[key!]: value});
    assert.equal(siteDocumentSchema.safeParse(document).success, false);
  }
  const copy = {...chatTextDefaults, dateToday:'今日 {time}', dateYesterday:'前一天 {time}', dateThisYear:'{month}/{day} {time}', dateOtherYear:'{year}/{month}/{day} {time}'};
  const now = new Date('2026-12-11T17:00:00Z'); // Shanghai is already December 12.
  assert.equal(formatChatTime('2026-12-11T16:30:00Z', now, copy), '今日 00:30');
  assert.equal(formatChatTime('2026-12-11T15:30:00Z', now, copy), '前一天 23:30');
  assert.equal(formatChatTime('2026-11-10T04:05:00Z', now, copy), '11/10 12:05');
  assert.equal(formatChatTime('2025-11-10T04:05:00Z', now, copy), '2025/11/10 12:05');
  assert.equal(formatChatTime('invalid', now, copy), '');
});

test('chat copy requires its dynamic tokens and constrains hint size', () => {
  for (const [field, value] of [['imageHint', '最高 999 MB'], ['uploading', '已上传 {size}'], ['unreadReplies', '有新消息'], ['sent', ' '], ['sent', '字'.repeat(41)]]) {
    const document = structuredClone(defaultDocument);
    Object.assign(document.settings.chatText, {[field!]: value});
    assert.equal(siteDocumentSchema.safeParse(document).success, false);
  }
  for (const size of [9, 21, 12.5]) {
    const document = structuredClone(defaultDocument);
    document.settings.chatHintFontSize = size;
    assert.equal(siteDocumentSchema.safeParse(document).success, false);
  }
  assert.equal(formatChatText('最高 {size} MB，进度 {progress}%', {size: 80, progress: 42}), '最高 80 MB，进度 42%');
  assert.equal(formatChatText('{count} 条待阅读，{count} 条待阅读', {count: 3}), '3 条待阅读，3 条待阅读');
});
