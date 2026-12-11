import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatFontSizeDefaults, chatFontSizesSchema, chatTypographyStyle, defaultDocument, siteDocumentSchema} from '@yp666/shared';

test('legacy and partially configured documents keep independent typography defaults', () => {
  const document = JSON.parse(JSON.stringify(defaultDocument));
  delete document.settings.fontSizes;
  const first = siteDocumentSchema.parse(document);
  assert.deepEqual(first.settings.fontSizes, chatFontSizeDefaults);
  first.settings.fontSizes.message = 24;
  assert.equal(siteDocumentSchema.parse(document).settings.fontSizes.message, 15);
  document.settings.fontSizes = {message: 22, button: null};
  const parsed = siteDocumentSchema.parse(document);
  assert.equal(parsed.settings.fontSizes.message, 22);
  assert.equal(parsed.settings.fontSizes.verificationTitle, 24);
  assert.equal(chatTypographyStyle(parsed.settings.fontSizes, 18)['--button-size'], '18px');
});

test('typography bounds reject unsafe values and explicit sizes override inherited hints', () => {
  for (const value of [{message: 33}, {message: 15.5}, {message: null}, {loading: 41}, {placeholder: '18px'}]) {
    assert.equal(chatFontSizesSchema.safeParse(value).success, false);
  }
  const sizes = chatTypographyStyle({button: 22, placeholder: null, message: 20}, 18);
  assert.equal(sizes['--button-size'], '22px');
  assert.equal(sizes['--placeholder-size'], '18px');
  assert.equal(sizes['--message-size'], '20px');
  assert.equal(chatTypographyStyle({message: Infinity}, NaN)['--message-size'], '15px');
  assert.equal(chatTypographyStyle({message: -1})['--message-size'], '12px');
});
