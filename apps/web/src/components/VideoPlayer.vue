<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';
import {Play} from 'lucide-vue-next';
import type {MediaPresentation} from '@yp666/shared';

const props = withDefaults(defineProps<{src: string; label?: string; errorText?: string; presentation?: MediaPresentation}>(), {errorText: '视频暂时无法播放，请重试'});
const emit = defineEmits<{(event: 'loadedmetadata', value: Event): void}>();
const frame = ref<HTMLElement>();
const video = ref<HTMLVideoElement>();
const playing = ref(false);
const hasStarted = ref(false);
const playbackError = ref(false);
const nearViewport = ref(false);
const metadataSize = ref<{width: number; height: number}>();
const loadedSource = ref('');
let observer: IntersectionObserver | undefined;
let disposed = false;
let originalFallback = false;
let playbackRequested = false;
let generation = 0;

function safeAsset(value?: string) {
  return value && (/^https?:\/\//i.test(value) || /^\/(?:uploads|assets)\/[\w./-]+$/.test(value)) ? value : undefined;
}
const original = computed(() => safeAsset(props.src));
const optimized = computed(() => safeAsset(props.presentation?.playbackUrl));
const poster = computed(() => safeAsset(props.presentation?.posterUrl));
const dimensions = computed(() => {
  if (metadataSize.value) return metadataSize.value;
  const {width, height} = props.presentation || {};
  return width && height && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? {width, height} : {width: 16, height: 9};
});
const playerStyle = computed(() => ({aspectRatio: `${dimensions.value.width}/${dimensions.value.height}`}));

function loadSource(source: string) {
  const player = video.value;
  if (!player || disposed || loadedSource.value === source) return;
  loadedSource.value = source;
  // Set the source synchronously so play() stays in the user's gesture on Safari.
  player.src = source;
  player.load();
}
function prepare() {
  if (!nearViewport.value || loadedSource.value || poster.value) return;
  const source = optimized.value || original.value;
  if (source) loadSource(source);
}
function observe() {
  observer?.disconnect();
  nearViewport.value = false;
  if (!frame.value) return;
  if (typeof IntersectionObserver === 'undefined') {nearViewport.value = true; prepare(); return;}
  const observedGeneration = generation;
  observer = new IntersectionObserver(entries => {
    if (disposed || generation !== observedGeneration) return;
    if (entries.some(entry => entry.isIntersecting)) {
      nearViewport.value = true; observer?.disconnect(); prepare();
    }
  }, {rootMargin: '120px'});
  observer.observe(frame.value);
}
function reset() {
  generation++; playing.value = false; hasStarted.value = false; playbackError.value = false;
  originalFallback = false; playbackRequested = false; metadataSize.value = undefined; loadedSource.value = '';
  const player = video.value;
  if (player) {player.pause(); player.removeAttribute('src'); player.load();}
}
async function requestPlayback() {
  const player = video.value;
  if (!player || disposed) return;
  const attempt = generation;
  const source = loadedSource.value;
  try {await player.play();}
  catch {
    if (disposed || attempt !== generation || source !== loadedSource.value) return;
    if (!fallbackToOriginal(true)) {playing.value = false; playbackError.value = true;}
  }
}
function fallbackToOriginal(resume: boolean): boolean {
  if (originalFallback || !original.value || loadedSource.value === original.value) return false;
  originalFallback = true;
  loadSource(original.value);
  if (resume) void requestPlayback();
  return true;
}
function play() {
  const player = video.value;
  if (!player || disposed) return;
  nearViewport.value = true; playbackRequested = true;
  playbackError.value = false;
  if (!loadedSource.value || (!hasStarted.value && !originalFallback)) {
    const source = optimized.value || original.value;
    if (source) loadSource(source);
  }
  if (player.error && loadedSource.value) player.load();
  if (player.ended) player.currentTime = 0;
  void requestPlayback();
}
function mediaError() {
  playing.value = false;
  if (!fallbackToOriginal(playbackRequested) && playbackRequested) playbackError.value = true;
}
function metadata(event: Event) {
  const player = event.target as HTMLVideoElement;
  if (player.videoWidth && player.videoHeight) metadataSize.value = {width: player.videoWidth, height: player.videoHeight};
  emit('loadedmetadata', event);
}
watch(() => props.src, () => {reset(); observe();});
// A background optimization finishing must not interrupt a video already loaded or playing.
watch([poster, optimized], prepare);
onMounted(observe);
onBeforeUnmount(() => {disposed = true; generation++; observer?.disconnect(); const player = video.value; if (player) {player.pause(); player.removeAttribute('src'); player.load();}});
</script>

<template>
  <div ref="frame" class="video-player">
    <video ref="video" :poster="nearViewport ? poster : undefined" :style="playerStyle" :aria-label="label || '视频'" :controls="hasStarted" playsinline preload="metadata"
      @play="hasStarted = true; playing = true; playbackError = false" @pause="playing = false" @ended="playing = false"
      @emptied="hasStarted = false; playing = false" @error="mediaError"
      @loadedmetadata="metadata"></video>
    <button v-if="!playing" class="video-play-button" type="button" :aria-label="`播放${label || '视频'}`" @click="play">
      <Play :size="27" :stroke-width="1.8" fill="currentColor" aria-hidden="true"/>
    </button>
    <span v-if="playbackError" class="video-play-error" role="status" tabindex="0">{{ errorText }}</span>
  </div>
</template>

<style scoped>
.video-player{position:relative;display:block;max-width:100%;background:#17201a;overflow:hidden;isolation:isolate}
.video-player>video{display:block;width:100%;max-width:100%;height:auto;max-height:var(--video-max-height,none);object-fit:contain}
/* Keep the native seek/volume controls after playback starts, with one central play button. */
.video-player>video::-webkit-media-controls-start-playback-button,.video-player>video::-webkit-media-controls-overlay-play-button{display:none!important;-webkit-appearance:none}
.video-play-button{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:1;display:flex;align-items:center;justify-content:center;width:58px;height:58px;padding:0;border:1px solid #ffffffa6;border-radius:50%;background:#14231bc7;color:#fff;cursor:pointer;box-shadow:0 3px 15px #0003;touch-action:manipulation}
.video-play-button:hover{background:#21392deb}
.video-play-button:focus-visible{outline:3px solid #fff;outline-offset:4px}
.video-play-button>svg{margin-left:3px;flex-shrink:0}
.video-play-error{position:absolute;left:8px;right:8px;bottom:40px;max-height:calc(100% - 48px);overflow:auto;text-align:center;font-size:var(--chat-hint-size,12px);line-height:1.5;color:#fff;background:#14231bde;border-radius:4px;padding:4px;overflow-wrap:anywhere}
@media(max-width:680px){.video-play-button{width:52px;height:52px}}
</style>
