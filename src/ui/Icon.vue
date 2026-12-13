<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 18 });

const icons: Record<string, string[]> = {
  close: ['M6 6l12 12', 'M18 6L6 18'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'M21 21l-4.3-4.3'],
  heart: ['M20.8 8.6c0 4.4-8.8 10.4-8.8 10.4S3.2 13 3.2 8.6a4.8 4.8 0 0 1 8.8-2.7 4.8 4.8 0 0 1 8.8 2.7Z'],
  download: ['M12 3v12', 'M7 11l5 5 5-5', 'M4 20h16'],
  upload: ['M12 15V3', 'M7 8l5-5 5 5', 'M4 20h16'],
  sortAsc: ['M11 6h9', 'M11 12h6', 'M11 18h3', 'M6 18V6', 'M3 9l3-3 3 3'],
  sortDesc: ['M11 6h9', 'M11 12h6', 'M11 18h3', 'M6 6v12', 'M3 15l3 3 3-3'],
  copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
  settings: ['M4 7h10', 'M18 7h2', 'M4 17h2', 'M10 17h10', 'M14 7a2.5 2.5 0 1 0 0 .01', 'M6 17a2.5 2.5 0 1 0 0 .01'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.6', 'M20 4v5h-5'],
  undo: ['M4 12a8 8 0 1 0 2.3-5.6', 'M4 4v5h5'],
  grid: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  masonry: ['M4 4h6v9H4z', 'M14 4h6v5h-6z', 'M4 17h6v3H4z', 'M14 13h6v7h-6z'],
  image: ['M4 5h16v14H4z', 'M8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M4 16l5-4 4 3 3-2 4 4'],
  photos: [
    'M8 4h9a2 2 0 0 1 2 2v9',
    'M6 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z',
    'M7.5 17l2.6-2.6 2 2 1.9-1.9 2.5 2.5',
  ],
  sparkles: ['M12 3l1.6 4.8L18 9.4l-4.4 1.6L12 16l-1.6-5L6 9.4l4.4-1.6L12 3Z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z'],
  chevronLeft: ['M15 6l-6 6 6 6'],
  chevronRight: ['M9 6l6 6-6 6'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronUp: ['M6 15l6-6 6 6'],
  // 阅读方式：单页（翻页）/ 条漫（上下连续长条）
  page: ['M6 3h12v18H6z', 'M6 9h12', 'M6 15h12'],
  strip: ['M5 3h14v5H5z', 'M5 10h14v4H5z', 'M5 16h14v5H5z'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v6', 'M12 8h.01'],
  alert: ['M12 3 2.8 20h18.4L12 3Z', 'M12 9v5', 'M12 17h.01'],
  check: ['M5 12l5 5L20 7'],
  more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
  jump: ['M14 4h6v6', 'M20 4l-9 9', 'M19 14v5H5V5h5'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4.5 20a7.5 7.5 0 0 1 15 0'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7v5l3 2'],
  wand: ['M4 20L15 9', 'M14 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z'],
  brush: ['M4 20c3 0 4-2 4-4 0-1.1-.9-2-2-2s-2 .9-2 2c0 1.5-1 2-2 2 0 0 0 2 2 2Z', 'M9.5 14.5 19 5a1.8 1.8 0 0 0-2.5-2.5L7 12'],
  play: ['M8 5l11 7-11 7V5Z'],
  sun: [
    'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
    'M12 2v2',
    'M12 20v2',
    'M4.9 4.9l1.4 1.4',
    'M17.7 17.7l1.4 1.4',
    'M2 12h2',
    'M20 12h2',
    'M4.9 19.1l1.4-1.4',
    'M17.7 6.3l1.4-1.4',
  ],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z'],
  // 画卷的标识：一枚印章，不是画笔/调色板/书本。
  seal: ['M7 3h10v4H7z', 'M5 7h14v14H5z', 'M9 12h6', 'M9 16h4'],
  // 留声：唱片 + 声波。
  record: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M12 3v2', 'M4.6 7.5l1.7 1', 'M19.4 7.5l-1.7 1'],
  headphones: ['M4 14v-2a8 8 0 0 1 16 0v2', 'M4 14h3v6H5a1 1 0 0 1-1-1v-5Z', 'M20 14h-3v6h2a1 1 0 0 0 1-1v-5Z'],
  pause: ['M9 5v14', 'M15 5v14'],
  skipBack: ['M19 5l-10 7 10 7V5Z', 'M6 5v14'],
  skipForward: ['M5 5l10 7-10 7V5Z', 'M18 5v14'],
  mic: ['M12 15a4 4 0 0 0 4-4V6a4 4 0 1 0-8 0v5a4 4 0 0 0 4 4Z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v3'],
  drag: ['M9 5h.01', 'M15 5h.01', 'M9 12h.01', 'M15 12h.01', 'M9 19h.01', 'M15 19h.01'],
  imagePlus: ['M4 5h16v14H4z', 'M8.5 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M4 16l5-4 4 3 3-2 4 4', 'M17 5v4', 'M15 7h4'],
};

const paths = (name: string): string[] => icons[name] || icons.image;
</script>

<template>
  <svg
    class="bba-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, i) in paths(name)" :key="i" :d="d" />
  </svg>
</template>
