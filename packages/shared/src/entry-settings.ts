import {z} from 'zod';

export const entryTextDefaults = {
  verificationTitle: '安全验证', verificationSubtitle: '完成验证后进入聊天', enterChat: '进入聊天',
  connectionTitle: '暂时无法连接', reconnect: '重新连接', loadFailed: '页面加载失败，请重试',
  sliderTitle: '拼合这一小片风景', sliderPreparing: '正在准备风景…', sliderSuccess: '验证通过，即将为你开启',
  sliderSuccessShort: '验证成功', verifying: '正在验证…', sliderInstruction: '向右滑动，拼合完整风景',
  sliderHelp: '松开滑块即可验证，键盘用户可用方向键调整后按回车。', sliderCaption: 'A LITTLE MOMENT OF CALM',
  refreshChallenge: '刷新验证图片', challengeLoadFailed: '验证图片加载失败，请重试',
  verificationFailed: '验证未通过或已经失效，请刷新后重试',
  turnstileLoading: '正在连接安全验证…', retryVerification: '重新验证',
  serviceUnavailable: '验证服务暂时无法加载，请重试。', serviceLoadFailed: '验证服务加载失败，请检查网络后刷新页面。',
  serviceTimeout: '验证服务连接超时，请刷新页面后重试。', verificationExpired: '验证已过期，请重新完成。',
};
export type EntryText = typeof entryTextDefaults;
type EntryTextKey = keyof EntryText;
export const entryTextFields: readonly {key: EntryTextKey; label: string; maxLength: number}[] = [
  {key:'verificationTitle',label:'验证窗口标题',maxLength:40},
  {key:'verificationSubtitle',label:'验证窗口说明',maxLength:120},
  {key:'enterChat',label:'进入聊天按钮',maxLength:40},
  {key:'connectionTitle',label:'连接失败标题',maxLength:40},
  {key:'reconnect',label:'重新连接按钮',maxLength:40},
  {key:'loadFailed',label:'页面加载失败提示',maxLength:120},
  {key:'sliderTitle',label:'拼图验证标题',maxLength:60},
  {key:'sliderPreparing',label:'拼图加载提示',maxLength:80},
  {key:'sliderSuccess',label:'拼图验证通过提示',maxLength:120},
  {key:'sliderSuccessShort',label:'滑块验证成功文字',maxLength:40},
  {key:'verifying',label:'正在验证提示',maxLength:60},
  {key:'sliderInstruction',label:'滑块操作提示',maxLength:80},
  {key:'sliderHelp',label:'滑块键盘操作说明',maxLength:160},
  {key:'sliderCaption',label:'拼图底部说明',maxLength:80},
  {key:'refreshChallenge',label:'刷新拼图按钮说明',maxLength:40},
  {key:'challengeLoadFailed',label:'拼图加载失败提示',maxLength:120},
  {key:'verificationFailed',label:'验证失败提示',maxLength:120},
  {key:'turnstileLoading',label:'第三方验证加载提示',maxLength:80},
  {key:'retryVerification',label:'重新验证按钮',maxLength:40},
  {key:'serviceUnavailable',label:'验证服务不可用提示',maxLength:120},
  {key:'serviceLoadFailed',label:'验证服务加载失败提示',maxLength:120},
  {key:'serviceTimeout',label:'验证服务超时提示',maxLength:120},
  {key:'verificationExpired',label:'验证过期提示',maxLength:120},
];
const shape = Object.fromEntries(entryTextFields.map(field => [field.key,
  z.string().trim().min(1, '提示文字不能为空').max(field.maxLength).default(entryTextDefaults[field.key]),
])) as {[Key in EntryTextKey]: z.ZodDefault<z.ZodString>};
export const entryTextSchema = z.object(shape);
