import {z} from 'zod';

export const uploadLimitBounds = {image: 20, video: 200} as const;
export const defaultUploadLimits = {imageMaxUploadMb: 5, videoMaxUploadMb: 50};
export const uploadLimitsSchema = z.object({
  imageMaxUploadMb: z.number().int().min(1).max(uploadLimitBounds.image).default(defaultUploadLimits.imageMaxUploadMb),
  videoMaxUploadMb: z.number().int().min(1).max(uploadLimitBounds.video).default(defaultUploadLimits.videoMaxUploadMb),
});
export type UploadLimits = z.infer<typeof uploadLimitsSchema>;

export const chatTextDefaults = {
  assistantName: '服务助手', adminName: '客服回复', visitorName: '你',
  faqTitle: '常见问题', helpEmpty: '请在聊天窗口中留言，客服回复会自动显示。', learnMore: '了解更多',
  newReply: '客服有新回复', unreadReplies: '{count} 条新回复', latestMessage: '回到最新消息',
  sent: '已发送', sending: '正在发送…', uploading: '正在上传 {progress}%', emojiTitle: '选择表情',
  imageHint: 'JPG / PNG / WebP · {size} MB', videoHint: 'MP4 / WebM · {size} MB',
  imageTooLarge: '图片最大支持 {size} MB', videoTooLarge: '视频最大支持 {size} MB',
  imageTypeError: '请选择图片文件', videoTypeError: '请选择视频文件',
  uploadFailed: '上传失败，请重试', networkError: '网络连接中断，请重试', uploadTimeout: '上传超时，请重试',
  uploadCanceled: '上传已取消', sendFailed: '发送失败，请重试',
  imageSent: '图片已发送', videoSent: '视频已发送', messageSent: '消息已发送',
  sessionExpired: '访问验证已过期，重新验证后可继续对话。', videoPlaybackError: '视频暂时无法播放，请重试',
  notificationTitle: '收到新回复',
  imageReceived: '客服发来了一张图片', videoReceived: '客服发来了一段视频', messageTooLong: '每条消息最多 {count} 个字符',
  rateLimited: '操作太频繁，请稍后再试', serviceBusy: '服务暂时不可用，请稍后重试',
  invalidMedia: '文件无效或格式不受支持，请使用 JPG、PNG、WebP、AVIF 图片或 MP4、WebM 视频',
  contentImageName: '服务介绍图片', contentVideoName: '服务介绍视频', messageImageName: '消息图片', messageVideoName: '消息视频',
  dateToday: '{time}', dateYesterday: '昨天 {time}', dateThisYear: '{month}月{day}日 {time}', dateOtherYear: '{year}年{month}月{day}日 {time}',
};
export type ChatText = typeof chatTextDefaults;
type ChatTextKey = keyof ChatText;
type ChatTextField = {key: ChatTextKey; label: string; group: '常用文字' | '发送与提醒' | '上传与错误' | '日期与媒体'; maxLength: number; token?: 'size' | 'count' | 'progress'; tokens?: readonly string[]};
export const chatTextFields: readonly ChatTextField[] = [
  {key:'assistantName',label:'服务助手称呼',group:'常用文字',maxLength:20},
  {key:'adminName',label:'人工客服称呼',group:'常用文字',maxLength:20},
  {key:'visitorName',label:'访客自身称呼',group:'常用文字',maxLength:20},
  {key:'faqTitle',label:'常见问题标题',group:'常用文字',maxLength:40},
  {key:'helpEmpty',label:'无常见问题时的提示',group:'常用文字',maxLength:120},
  {key:'learnMore',label:'默认链接按钮文字',group:'常用文字',maxLength:20},
  {key:'emojiTitle',label:'表情面板标题',group:'常用文字',maxLength:40},
  {key:'sent',label:'消息已发送状态',group:'发送与提醒',maxLength:40},
  {key:'sending',label:'正在发送提示',group:'发送与提醒',maxLength:60},
  {key:'messageSent',label:'文字发送完成提示',group:'发送与提醒',maxLength:60},
  {key:'imageSent',label:'图片发送完成提示',group:'发送与提醒',maxLength:60},
  {key:'videoSent',label:'视频发送完成提示',group:'发送与提醒',maxLength:60},
  {key:'newReply',label:'客服新回复提示',group:'发送与提醒',maxLength:60},
  {key:'notificationTitle',label:'浏览器回复通知标题',group:'发送与提醒',maxLength:60},
  {key:'unreadReplies',label:'未读回复数量提示',group:'发送与提醒',maxLength:60,token:'count'},
  {key:'latestMessage',label:'返回最新消息按钮',group:'发送与提醒',maxLength:40},
  {key:'imageReceived',label:'收到图片的消息摘要',group:'发送与提醒',maxLength:60},
  {key:'videoReceived',label:'收到视频的消息摘要',group:'发送与提醒',maxLength:60},
  {key:'messageTooLong',label:'消息字数超限提示',group:'发送与提醒',maxLength:120,token:'count'},
  {key:'imageHint',label:'图片上传说明',group:'上传与错误',maxLength:120,token:'size'},
  {key:'videoHint',label:'视频上传说明',group:'上传与错误',maxLength:120,token:'size'},
  {key:'uploading',label:'上传进度提示',group:'上传与错误',maxLength:60,token:'progress'},
  {key:'imageTooLarge',label:'图片大小超限提示',group:'上传与错误',maxLength:120,token:'size'},
  {key:'videoTooLarge',label:'视频大小超限提示',group:'上传与错误',maxLength:120,token:'size'},
  {key:'imageTypeError',label:'图片类型错误提示',group:'上传与错误',maxLength:120},
  {key:'videoTypeError',label:'视频类型错误提示',group:'上传与错误',maxLength:120},
  {key:'uploadFailed',label:'上传失败提示',group:'上传与错误',maxLength:120},
  {key:'networkError',label:'上传网络中断提示',group:'上传与错误',maxLength:120},
  {key:'uploadTimeout',label:'上传超时提示',group:'上传与错误',maxLength:120},
  {key:'uploadCanceled',label:'上传取消提示',group:'上传与错误',maxLength:120},
  {key:'sendFailed',label:'发送失败提示',group:'上传与错误',maxLength:120},
  {key:'sessionExpired',label:'会话过期提示',group:'上传与错误',maxLength:120},
  {key:'videoPlaybackError',label:'视频播放失败提示',group:'上传与错误',maxLength:120},
  {key:'rateLimited',label:'操作频繁提示',group:'上传与错误',maxLength:120},
  {key:'serviceBusy',label:'服务暂不可用提示',group:'上传与错误',maxLength:120},
  {key:'invalidMedia',label:'文件无效或格式不支持提示',group:'上传与错误',maxLength:160},
  {key:'contentImageName',label:'介绍图片默认名称',group:'日期与媒体',maxLength:80},
  {key:'contentVideoName',label:'介绍视频默认名称',group:'日期与媒体',maxLength:80},
  {key:'messageImageName',label:'消息图片默认名称',group:'日期与媒体',maxLength:80},
  {key:'messageVideoName',label:'消息视频默认名称',group:'日期与媒体',maxLength:80},
  {key:'dateToday',label:'今天的时间格式',group:'日期与媒体',maxLength:100,tokens:['time']},
  {key:'dateYesterday',label:'昨天的时间格式',group:'日期与媒体',maxLength:100,tokens:['time']},
  {key:'dateThisYear',label:'今年的日期格式',group:'日期与媒体',maxLength:100,tokens:['month','day','time']},
  {key:'dateOtherYear',label:'往年的日期格式',group:'日期与媒体',maxLength:100,tokens:['year','month','day','time']},
];

const chatTextShape = Object.fromEntries(chatTextFields.map(field => {
  const tokens = (field.tokens || (field.token ? [field.token] : [])).map(token => `{${token}}`);
  return [field.key, z.string().trim().min(1, '提示文字不能为空').max(field.maxLength)
    .refine(value => tokens.every(token => value.includes(token)), `请保留 ${tokens.join('、')} 占位符`)
    .refine(value => (value.match(/\{[^{}]*\}/g) || []).every(part => tokens.includes(part)), '提示中包含不支持的占位符')
    .default(chatTextDefaults[field.key])];
})) as {[Key in ChatTextKey]: z.ZodDefault<z.ZodString>};
export const chatTextSchema = z.object(chatTextShape);

export function formatChatText(template: string, values: Record<string, string | number> = {}): string {
  return template.replace(/\{(size|count|progress|year|month|day|time)\}/g, (match, key: string) => Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match);
}
