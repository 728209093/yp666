import {chatTextDefaults, formatChatText, type ChatText} from '@yp666/shared';

const shanghaiDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const shanghaiTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function dateParts(date: Date) {
  const parts = shanghaiDate.formatToParts(date);
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}

export function formatChatTime(value: string, now = new Date(), texts: Partial<ChatText> = {}): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(now.getTime())) return '';
  const day = dateParts(date);
  const current = dateParts(now);
  const clock = shanghaiTime.format(date);
  const copy = {...chatTextDefaults, ...texts};
  const values = {time: clock, year: Number(day.year), month: Number(day.month), day: Number(day.day)};
  if (day.year === current.year && day.month === current.month && day.day === current.day) return formatChatText(copy.dateToday, values);
  const yesterday = dateParts(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  if (day.year === yesterday.year && day.month === yesterday.month && day.day === yesterday.day) return formatChatText(copy.dateYesterday, values);
  return formatChatText(day.year === current.year ? copy.dateThisYear : copy.dateOtherYear, values);
}

export function needsTimeSeparator(current: string, previous?: string): boolean {
  const date = new Date(current);
  if (!Number.isFinite(date.getTime())) return false;
  const before = previous ? new Date(previous) : undefined;
  if (!before || !Number.isFinite(before.getTime())) return true;
  return shanghaiDate.format(date) !== shanghaiDate.format(before) || date.getTime() - before.getTime() >= 5 * 60 * 1000;
}
