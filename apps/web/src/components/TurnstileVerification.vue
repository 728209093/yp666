<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { LoaderCircle, RefreshCw } from 'lucide-vue-next';
import { entryTextDefaults, type EntryText } from '@yp666/shared';
import { api, ApiError } from '../api';

type Turnstile = {
  render: (container: HTMLElement, options: {sitekey: string; theme: string; language: string; callback: (token: string) => void; 'error-callback': () => void; 'expired-callback': () => void}) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};
declare global { interface Window { turnstile?: Turnstile } }
const props = defineProps<{ siteKey: string; texts?: Partial<EntryText> }>();
const texts = computed(() => ({...entryTextDefaults, ...props.texts}));
const emit = defineEmits<{ verified: [] }>();
const mount = ref<HTMLElement>();
const loading = ref(true);
const error = ref<keyof EntryText | ''>('');
let widget: string | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let disposed = false;

async function onToken(token: string) {
  loading.value = true;
  error.value = '';
  try {
    await api('/verification/verify', {method: 'POST', body: JSON.stringify({token})});
    emit('verified');
  } catch (e) {
    error.value = e instanceof ApiError && (e.status === 0 || e.status >= 500) ? 'serviceUnavailable' : 'verificationFailed';
    reset();
  } finally { loading.value = false; }
}

function render() {
  if (disposed || !window.turnstile || !mount.value || widget) return;
  loading.value = false;
  widget = window.turnstile.render(mount.value, {
    sitekey: props.siteKey, theme: 'light', language: 'zh-cn', callback: token => void onToken(token),
    'error-callback': () => { error.value = 'serviceUnavailable'; loading.value = false; },
    'expired-callback': () => { error.value = 'verificationExpired'; reset(); },
  });
}
function reset() { if (widget) window.turnstile?.reset(widget); }
function retry() { error.value = ''; reset(); }

onMounted(() => {
  if (window.turnstile) { render(); return; }
  if (!document.querySelector('script[data-turnstile]')) {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true; script.defer = true; script.dataset.turnstile = 'true';
    script.onerror = () => { if (disposed) return; if (timer) clearInterval(timer); error.value = 'serviceLoadFailed'; loading.value = false; };
    document.head.append(script);
  }
  const started = Date.now();
  timer = setInterval(() => {
    if (window.turnstile) { if (timer) clearInterval(timer); render(); }
    else if (Date.now() - started > 20000) { if (timer) clearInterval(timer); loading.value = false; error.value = 'serviceTimeout'; }
  }, 150);
});
onBeforeUnmount(() => { disposed = true; if (timer) clearInterval(timer); if (widget) window.turnstile?.remove(widget); });
</script>

<template>
  <div class="turnstile-verification">
    <div ref="mount"></div>
    <p v-if="loading" class="turnstile-loading"><LoaderCircle class="spinning" :size="18" /> {{ texts.turnstileLoading }}</p>
    <p v-if="error" class="verification-feedback error" role="alert">{{ texts[error] }}</p>
    <button v-if="error && widget" type="button" class="text-button" @click="retry"><RefreshCw :size="15" /> {{ texts.retryVerification }}</button>
  </div>
</template>
