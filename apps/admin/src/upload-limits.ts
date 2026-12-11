import {onMounted, readonly, ref} from 'vue';
import {uploadLimitsSchema, type UploadLimits} from '@yp666/shared';
import {api} from './api';

const limits = ref<UploadLimits>();
const error = ref('');
type LimitRequest = {controller: AbortController; promise: Promise<UploadLimits>; revision: number; waiting: number; canceled: boolean};
let pending: LimitRequest | undefined;
let revision = 0;
const unavailableMessage = '无法读取上传限制，请重新选择文件重试';
const canceledError = () => new DOMException('上传已取消', 'AbortError');

export function setPublishedUploadLimits(value: UploadLimits) {
  limits.value = uploadLimitsSchema.parse(value);
  error.value = '';
  revision++;
  const previous = pending;
  pending = undefined;
  previous?.controller.abort();
}

function requestLimits(): LimitRequest {
  const request: LimitRequest = {controller: new AbortController(), promise: undefined!, revision, waiting: 0, canceled: false};
  pending = request;
  // AbortSignal.timeout is unavailable in some otherwise supported browsers.
  const timer = setTimeout(() => request.controller.abort(), 15000);
  request.promise = (async () => {
    try {
      const result = await api<UploadLimits>('/admin/uploads/limits', {cache: 'no-store', signal: request.controller.signal});
      if (request.revision !== revision && limits.value) return limits.value;
      if (request.canceled) throw canceledError();
      if (typeof result?.imageMaxUploadMb !== 'number' || typeof result?.videoMaxUploadMb !== 'number') throw new Error('Invalid upload limits');
      limits.value = uploadLimitsSchema.parse(result);
      error.value = '';
      return limits.value;
    } catch {
      // A saved/published document takes precedence over a request started earlier.
      if (request.revision !== revision && limits.value) return limits.value;
      if (request.canceled) throw canceledError();
      if (pending === request) {limits.value = undefined; error.value = unavailableMessage;}
      throw new Error(unavailableMessage);
    } finally {
      clearTimeout(timer);
      if (pending === request) pending = undefined;
    }
  })();
  return request;
}

export function refreshUploadLimits(signal?: AbortSignal): Promise<UploadLimits> {
  if (signal?.aborted) return Promise.reject(canceledError());
  const request = pending || requestLimits();
  request.waiting++;
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return false;
      settled = true;
      signal?.removeEventListener('abort', abort);
      request.waiting--;
      return true;
    };
    const abort = () => {
      if (!finish()) return;
      if (!request.waiting && pending === request) {
        request.canceled = true;
        pending = undefined;
        request.controller.abort();
      }
      reject(canceledError());
    };
    signal?.addEventListener('abort', abort, {once: true});
    request.promise.then(value => {if (finish()) resolve(value);}, reason => {if (finish()) reject(reason);});
  });
}

export function useUploadLimits() {
  onMounted(() => {void refreshUploadLimits().catch(() => {});});
  return {uploadLimits: readonly(limits), uploadLimitsError: readonly(error), refreshUploadLimits};
}
