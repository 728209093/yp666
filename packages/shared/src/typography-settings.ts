import {z} from 'zod';

/** Null means the category follows the existing chat hint size. */
export const chatFontSizeDefaults = {
  message: 15, welcome: 15, announcement: 13, composer: 16, placeholder: null,
  visitorName: 11, date: 11, contentTitle: 17, contentBody: 14,
  faqTitle: null, faqQuestion: null, button: null, mediaCaption: 12,
  verificationTitle: 24, verificationBody: 12, verificationHint: 12, puzzleCaption: 9,
  loading: 28, emoji: 24,
} satisfies Record<string, number | null>;
export type ChatFontSizeKey = keyof typeof chatFontSizeDefaults;
export type ChatFontSizes = Record<ChatFontSizeKey, number | null>;
export const chatFontSizeGroups = ['聊天与内容', '按钮与辅助文字', '进入聊天与验证'] as const;
type FontSizeField = {
  key: ChatFontSizeKey; label: string; group: typeof chatFontSizeGroups[number];
  min: number; max: number; variable: string; description: string; inheritHint?: boolean;
};
export const chatFontSizeFields: readonly FontSizeField[] = [
  {key:'message',label:'聊天消息正文字号',group:'聊天与内容',min:12,max:32,variable:'--message-size',description:'访客消息、自动回复及人工回复的默认字号。'},
  {key:'welcome',label:'欢迎语字号',group:'聊天与内容',min:12,max:32,variable:'--welcome-size',description:'进入聊天后最上方的欢迎消息。'},
  {key:'announcement',label:'滚动公告字号',group:'聊天与内容',min:10,max:24,variable:'--announcement-size',description:'聊天页顶部滚动公告。'},
  {key:'composer',label:'输入消息字号',group:'聊天与内容',min:12,max:28,variable:'--composer-size',description:'访客在输入框中键入的文字；手机建议至少 16 px。'},
  {key:'contentTitle',label:'内容模块标题字号',group:'聊天与内容',min:12,max:32,variable:'--content-title-size',description:'文字、图片、视频及链接模块的标题。'},
  {key:'contentBody',label:'内容模块正文字号',group:'聊天与内容',min:12,max:32,variable:'--content-body-size',description:'内容模块的正文；富文本中单独设置的字号优先。'},
  {key:'faqTitle',label:'常见问题标题字号',group:'聊天与内容',min:10,max:24,variable:'--faq-title-size',description:'常见问题区域及帮助窗口的标题。',inheritHint:true},
  {key:'faqQuestion',label:'常见问题按钮字号',group:'聊天与内容',min:10,max:24,variable:'--faq-question-size',description:'访客可以点击的问题文字。',inheritHint:true},
  {key:'visitorName',label:'访客称呼字号',group:'按钮与辅助文字',min:10,max:24,variable:'--visitor-name-size',description:'访客消息上方的自身称呼；客服称呼使用客服名称字号。'},
  {key:'date',label:'消息时间字号',group:'按钮与辅助文字',min:10,max:24,variable:'--date-size',description:'消息之间的时间分隔文字。'},
  {key:'placeholder',label:'输入框提示字号',group:'按钮与辅助文字',min:10,max:24,variable:'--placeholder-size',description:'输入框为空时显示的引导文字。',inheritHint:true},
  {key:'button',label:'操作按钮字号',group:'按钮与辅助文字',min:10,max:24,variable:'--button-size',description:'发送图片、发送视频、链接、回到最新消息、进入聊天和重试按钮。',inheritHint:true},
  {key:'mediaCaption',label:'图片预览说明字号',group:'按钮与辅助文字',min:10,max:24,variable:'--media-caption-size',description:'点击图片查看大图时显示的标题或文件名。'},
  {key:'emoji',label:'表情符号字号',group:'按钮与辅助文字',min:16,max:36,variable:'--emoji-size',description:'表情选择面板中的表情符号大小。'},
  {key:'verificationTitle',label:'验证窗口标题字号',group:'进入聊天与验证',min:16,max:36,variable:'--verification-title-size',description:'安全验证及连接失败窗口的主标题。'},
  {key:'verificationBody',label:'验证窗口说明字号',group:'进入聊天与验证',min:10,max:24,variable:'--verification-body-size',description:'验证窗口副标题及页面加载错误说明。'},
  {key:'verificationHint',label:'验证操作与状态字号',group:'进入聊天与验证',min:10,max:20,variable:'--verification-hint-size',description:'拼图标题、操作说明、加载、成功、失败及第三方验证的外围提示。'},
  {key:'puzzleCaption',label:'拼图底部说明字号',group:'进入聊天与验证',min:7,max:18,variable:'--puzzle-caption-size',description:'拼图图片底部的装饰说明文字。'},
  {key:'loading',label:'页面加载文字字号',group:'进入聊天与验证',min:16,max:40,variable:'--loading-size',description:'全屏加载遮罩中的文字。'},
];

const shape = Object.fromEntries(chatFontSizeFields.map(field => {
  const size = z.number().int().min(field.min).max(field.max);
  const defaultSize = chatFontSizeDefaults[field.key];
  return [field.key, field.inheritHint ? size.nullable().default(defaultSize) : size.default(defaultSize ?? 12)];
})) as Record<ChatFontSizeKey, z.ZodDefault<z.ZodNumber> | z.ZodDefault<z.ZodNullable<z.ZodNumber>>>;
export const chatFontSizesSchema = z.object(shape);

/** CSS values are derived only from bounded numbers, including legacy documents. */
export function chatTypographyStyle(fontSizes?: Partial<ChatFontSizes>, hintSize = 12): Record<string, string> {
  const safeHint = Number.isFinite(hintSize) ? Math.min(20, Math.max(10, hintSize)) : 12;
  return Object.fromEntries(chatFontSizeFields.map(field => {
    const configured = fontSizes?.[field.key];
    const fallback = chatFontSizeDefaults[field.key] ?? safeHint;
    const size = configured === null && field.inheritHint ? safeHint : typeof configured === 'number' && Number.isFinite(configured) ? configured : fallback;
    return [field.variable, `${Math.min(field.max, Math.max(field.min, size))}px`];
  }));
}
