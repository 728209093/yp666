<script setup lang="ts">
import {computed, onBeforeUnmount, ref} from 'vue';
import {ElMessage} from 'element-plus';
import {ImagePlus, Upload, X} from 'lucide-vue-next';
import {api} from '../api';
import {assetUrl} from '../utils';
import {useUploadLimits} from '../upload-limits';
import MediaPreview from './MediaPreview.vue';
const props = withDefaults(defineProps<{modelValue: string; label?: string; round?: boolean}>(), {label: '图片链接'});
const emit = defineEmits<{(e: 'update:modelValue', value: string): void}>();
const input = ref<HTMLInputElement>();
const busy = ref(false);
const enlarged = ref('');
const preview = computed(() => assetUrl(props.modelValue));
const {uploadLimits, uploadLimitsError, refreshUploadLimits} = useUploadLimits();
let controller: AbortController | undefined;
let disposed = false;
onBeforeUnmount(() => {disposed = true; controller?.abort();});
async function upload(event: Event) {
  if (busy.value) return;
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  busy.value = true;
  controller = new AbortController();
  try {
    const limits = await refreshUploadLimits(controller.signal);
    if (disposed || controller.signal.aborted) return;
    if (file.size > limits.imageMaxUploadMb * 1024 * 1024) {ElMessage.warning(`图片大小不能超过 ${limits.imageMaxUploadMb} MB`); return;}
    const data = new FormData(); data.append('file', file);
    const result = await api<{url: string}>('/admin/uploads', {method: 'POST', body: data, signal: controller.signal});
    if (disposed) return;
    emit('update:modelValue', result.url); ElMessage.success('图片上传成功，发布后前台生效');
  } catch (error) {if (!disposed && (error as Error).name !== 'AbortError') ElMessage.error((error as Error).message);}
  finally {busy.value = false; controller = undefined; if (input.value) input.value.value = '';}
}
</script>
<template><div class="image-input"><div v-if="modelValue" class="image-preview" :class="{round}"><button type="button" class="image-preview-open" aria-label="查看配置图片大图" @click="enlarged=preview"><img :src="preview" :alt="label"/></button><button type="button" class="image-remove" aria-label="移除图片" @click="emit('update:modelValue', '')"><X :size="13"/></button></div><div class="image-input-fields"><el-input :model-value="modelValue" :aria-label="label" :placeholder="label" maxlength="2000" @update:model-value="emit('update:modelValue', $event)"/><div class="image-upload-actions"><el-button :loading="busy" @click="input?.click()"><Upload :size="14"/>上传图片</el-button><span class="field-hint">{{uploadLimits ? `JPG / PNG / WebP / AVIF，最大 ${uploadLimits.imageMaxUploadMb} MB` : uploadLimitsError || '正在读取上传限制…'}}</span></div></div><input ref="input" type="file" accept="image/jpeg,image/png,image/webp,image/avif" hidden @change="upload"/><MediaPreview :src="enlarged" @close="enlarged=''"/></div></template>
