<script setup lang="ts">
import {computed, ref} from 'vue';
import DOMPurify from 'dompurify';
import {marked} from 'marked';
import {ArrowUpRight, BookOpen, CircleHelp, MessageCircle, PanelTop, Search, Settings2, X} from 'lucide-vue-next';
import guideMarkdown from '../../../../docs/用户操作指南.md?raw';

const emit = defineEmits<{navigate: [section: string]}>();
const query = ref('');
const activeChapter = ref('guide-chapter-1');
const source = guideMarkdown.replace(/\r\n?/g, '\n');
const headings = Array.from(source.matchAll(/^## (.+)$/gm));

function render(markdown: string): string {
  const html = marked.parse(markdown, {async: false, gfm: true});
  return DOMPurify.sanitize(html
    .replace(/<table>/g, '<div class="guide-table-scroll" tabindex="0" role="region" aria-label="操作说明表格"><table>')
    .replace(/<\/table>/g, '</table></div>'), {USE_PROFILES: {html: true}});
}

const introduction = render(source.slice(0, headings[0]?.index ?? source.length).replace(/^# .+\n/, ''));
const chapters = headings.map((heading, index) => {
  const bodyStart = heading.index! + heading[0].length;
  const body = source.slice(bodyStart, headings[index + 1]?.index ?? source.length);
  return {
    id: `guide-chapter-${index + 1}`,
    title: heading[1],
    html: render(body),
    searchText: `${heading[1]}\n${body}`.toLocaleLowerCase(),
  };
});
const keywords = computed(() => query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean));
const visibleChapters = computed(() => chapters.filter(chapter => keywords.value.every(word => chapter.searchText.includes(word))));
const shortcuts = [
  {section: 'settings', label: '页面设置', detail: '文字、字号和上传限制', icon: Settings2},
  {section: 'content', label: '内容管理', detail: '介绍卡片、图片和视频', icon: PanelTop},
  {section: 'faq', label: '常见问题', detail: '快捷问题和自动回答', icon: CircleHelp},
  {section: 'messages', label: '访客咨询', detail: '人工回复和聊天附件', icon: MessageCircle},
];

function goToChapter(id: string) {
  activeChapter.value = id;
  const chapter = document.getElementById(id);
  chapter?.focus({preventScroll: true});
  chapter?.scrollIntoView({behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'});
}
</script>

<template>
  <div class="user-guide-page">
    <div class="page-heading">
      <div><div class="eyebrow">使用帮助</div><h1>操作指南<span class="heading-dot">.</span></h1><p>对照页面找到设置，按步骤完成修改与发布。</p></div>
      <BookOpen class="guide-heading-icon" :size="30" :stroke-width="1.4" aria-hidden="true"/>
    </div>

    <nav class="guide-shortcuts" aria-label="设置快捷入口">
      <button v-for="item in shortcuts" :key="item.section" type="button" @click="emit('navigate', item.section)">
        <component :is="item.icon" :size="20" aria-hidden="true"/>
        <span><strong>{{item.label}}</strong><small>{{item.detail}}</small></span>
        <ArrowUpRight :size="17" aria-hidden="true"/>
      </button>
    </nav>

    <div class="panel guide-search-panel">
      <label for="guide-search">查找操作说明</label>
      <div class="guide-search-field">
        <Search :size="18" aria-hidden="true"/>
        <input id="guide-search" v-model="query" type="search" placeholder="例如：视频、字号、昨天、保存草稿" autocomplete="off" @keydown.esc="query = ''"/>
        <button v-if="query" type="button" class="guide-clear" aria-label="清除搜索" @click="query = ''"><X :size="17" aria-hidden="true"/></button>
      </div>
      <p class="guide-search-status" role="status">{{keywords.length ? `找到 ${visibleChapters.length} 个相关章节，显示章节完整内容。` : '输入关键词可筛选章节；多个关键词用空格分隔。'}}</p>
    </div>

    <div class="guide-layout">
      <aside class="panel guide-directory">
        <h2>指南目录</h2>
        <nav v-if="visibleChapters.length" aria-label="操作指南目录">
          <button v-for="chapter in visibleChapters" :key="chapter.id" type="button" :class="{active: activeChapter === chapter.id}" :aria-controls="chapter.id" @click="goToChapter(chapter.id)">{{chapter.title}}</button>
        </nav>
        <p v-else>没有匹配的章节</p>
      </aside>

      <div class="guide-content">
        <div v-if="!keywords.length && introduction" class="panel guide-introduction guide-markdown" v-html="introduction"></div>
        <section v-for="chapter in visibleChapters" :key="chapter.id" class="panel guide-chapter" :aria-labelledby="chapter.id">
          <h2 :id="chapter.id" tabindex="-1">{{chapter.title}}</h2>
          <div class="guide-markdown" v-html="chapter.html"></div>
        </section>
        <div v-if="!visibleChapters.length" class="panel guide-no-results">
          <Search :size="30" aria-hidden="true"/>
          <h2>没有找到相关说明</h2>
          <p>试试更短的关键词，例如“视频”“字体”或“发布”。</p>
          <button type="button" class="guide-reset" @click="query = ''">清除搜索，查看全部指南</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.user-guide-page{min-width:0;color:#344637}
.guide-heading-icon{flex-shrink:0;color:#78916c;margin-top:9px}
.guide-shortcuts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:20px}
.guide-shortcuts button{display:flex;align-items:center;gap:11px;min-width:0;padding:17px 14px;background:#fff;border:1px solid #e2e7dc;border-radius:10px;color:#547861;text-align:left;cursor:pointer}
.guide-shortcuts button:hover{border-color:#9caf8b;background:#f7faf3}
.guide-shortcuts button>svg{flex-shrink:0}
.guide-shortcuts button>svg:last-child{margin-left:auto}
.guide-shortcuts span{min-width:0;overflow-wrap:anywhere}
.guide-shortcuts strong{display:block;font-size:13px;font-weight:600}
.guide-shortcuts small{display:block;margin-top:5px;font-size:11px;line-height:1.6;color:#768371}
.guide-search-panel{padding:20px 22px;margin-bottom:22px}
.guide-search-panel>label{display:block;font-size:13px;font-weight:600;margin-bottom:10px}
.guide-search-field{display:flex;align-items:center;gap:10px;min-width:0;border:1px solid #d7dfcf;border-radius:8px;padding:0 12px;background:#fff;color:#7c8d72}
.guide-search-field:focus-within{outline:2px solid #b7c9a7;outline-offset:2px}
.guide-search-field>svg{flex-shrink:0}
.guide-search-field input{width:100%;min-width:0;height:43px;padding:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#344637}
.guide-search-field input::-webkit-search-cancel-button{-webkit-appearance:none}
.guide-clear{display:flex;align-items:center;justify-content:center;flex-shrink:0;width:32px;height:32px;border:0;border-radius:5px;background:transparent;color:#74866a;cursor:pointer}
.guide-clear:hover{background:#eef3e8}
.guide-search-status{margin:10px 0 0;font-size:12px;line-height:1.7;color:#728168}
.guide-layout{display:grid;grid-template-columns:220px minmax(0,1fr);align-items:start;gap:22px}
.guide-directory{position:sticky;top:20px;padding:18px 12px}
.guide-directory h2{font-size:14px;font-weight:600;margin:0 8px 13px}
.guide-directory nav{display:flex;flex-direction:column;gap:5px}
.guide-directory nav button{width:100%;padding:10px;border:0;border-radius:7px;background:transparent;color:#617457;text-align:left;font:inherit;font-size:12px;line-height:1.7;cursor:pointer;overflow-wrap:anywhere}
.guide-directory nav button:hover,.guide-directory nav button.active{background:#edf3e7;color:#3c593c}
.guide-directory>p{font-size:12px;color:#728168;padding:0 8px}
.guide-content{min-width:0;display:flex;flex-direction:column;gap:20px}
.guide-introduction,.guide-chapter{min-width:0;padding:25px 28px}
.guide-chapter>h2{font-size:20px;line-height:1.55;font-weight:600;margin:0 0 20px;color:#344d35;scroll-margin-top:24px;overflow-wrap:anywhere}
.guide-chapter>h2:focus{outline:2px solid #9caf8b;outline-offset:6px;border-radius:2px}
.guide-markdown{font-size:14px;line-height:1.85;overflow-wrap:anywhere;color:#4f5e48}
.guide-markdown :deep(p){margin:0 0 15px}
.guide-markdown :deep(p:last-child){margin-bottom:0}
.guide-markdown :deep(h3){font-size:17px;font-weight:600;line-height:1.6;margin:28px 0 13px;color:#3d563a}
.guide-markdown :deep(h3:first-child){margin-top:0}
.guide-markdown :deep(h4){font-size:15px;font-weight:600;margin:23px 0 12px}
.guide-markdown :deep(ul),.guide-markdown :deep(ol){padding-left:24px;margin:0 0 18px}
.guide-markdown :deep(li){padding-left:3px;margin-bottom:7px}
.guide-markdown :deep(strong){font-weight:600;color:#354c35}
.guide-markdown :deep(code){padding:2px 5px;border-radius:4px;background:#eff3e9;color:#486242;font-size:.92em;overflow-wrap:anywhere}
.guide-markdown :deep(blockquote){border-left:3px solid #a1b391;padding:12px 16px;margin:18px 0;background:#f5f8f0}
.guide-markdown :deep(a){color:#3b7554;text-decoration:underline;text-underline-offset:3px}
.guide-markdown :deep(.guide-table-scroll){max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;margin:14px 0 22px;border:1px solid #dfe6d7;border-radius:7px}
.guide-markdown :deep(.guide-table-scroll:focus-visible){outline:2px solid #9caf8b;outline-offset:3px}
.guide-markdown :deep(table){width:100%;min-width:500px;border-collapse:collapse;font-size:13px;line-height:1.75}
.guide-markdown :deep(table code){white-space:nowrap}
.guide-markdown :deep(th),.guide-markdown :deep(td){padding:11px 13px;text-align:left;vertical-align:top;border-bottom:1px solid #e4eadc}
.guide-markdown :deep(th){font-weight:600;background:#f1f5eb;color:#40563b}
.guide-markdown :deep(tbody tr:last-child td){border-bottom:0}
.guide-markdown :deep(tbody tr:nth-child(even)){background:#fbfcf8}
.guide-no-results{text-align:center;padding:48px 20px;color:#7b8c71}
.guide-no-results>h2{font-size:18px;color:#42583e;margin:15px 0 10px}
.guide-no-results>p{font-size:13px;line-height:1.8;margin-bottom:20px}
.guide-reset{padding:10px 15px;border:1px solid #c3d1b6;border-radius:7px;background:#eff5e9;color:#45653d;font:inherit;font-size:13px;cursor:pointer}
.guide-reset:hover{background:#e5eedb}
@media(max-width:1150px){.guide-shortcuts{grid-template-columns:repeat(2,minmax(0,1fr))}.guide-layout{grid-template-columns:185px minmax(0,1fr);gap:16px}.guide-introduction,.guide-chapter{padding:22px}}
@media(max-width:850px){.guide-layout{grid-template-columns:minmax(0,1fr)}.guide-directory{position:static}.guide-directory nav{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.guide-search-panel{padding:18px}.guide-chapter>h2{font-size:19px}}
@media(max-width:500px){.guide-shortcuts{gap:9px}.guide-shortcuts button{padding:13px 10px;gap:8px}.guide-shortcuts button>svg:last-child{display:none}.guide-shortcuts small{font-size:10px}.guide-search-panel{padding:15px}.guide-search-field{padding:0 9px;gap:8px}.guide-search-field input{font-size:16px}.guide-introduction,.guide-chapter{padding:20px 16px}.guide-directory nav{grid-template-columns:minmax(0,1fr)}.guide-markdown{font-size:13px}.guide-markdown :deep(h3){font-size:16px}.guide-chapter>h2{font-size:18px}.guide-heading-icon{display:none}}
</style>
