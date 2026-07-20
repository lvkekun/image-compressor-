/**
 * 图像压缩工具 — 纯前端实现
 * 优先使用 browser-image-compression（Web Worker），Canvas 作为 fallback
 * JSZip 打包下载
 */

// ==================== DOM 引用 ====================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
  dropZone: $('#dropZone'),
  fileInput: $('#fileInput'),
  settingsPanel: $('#settingsPanel'),
  imageGrid: $('#imageGrid'),
  emptyState: $('#emptyState'),
  compressAllBtn: $('#compressAllBtn'),
  downloadAllBtn: $('#downloadAllBtn'),
  clearAllBtn: $('#clearAllBtn'),
  qualityGroup: $('#qualityGroup'),
  targetSizeGroup: $('#targetSizeGroup'),
  qualitySlider: $('#qualitySlider'),
  qualityValue: $('#qualityValue'),
  targetSizeInput: $('#targetSizeInput'),
  maxWidthSlider: $('#maxWidthSlider'),
  maxWidthValue: $('#maxWidthValue'),
  progressBar: $('#progressBar'),
  progressText: $('#progressText'),
  progressCount: $('#progressCount'),
  progressFill: $('#progressFill'),
  toast: $('#toast'),
  toastIcon: $('#toastIcon'),
  toastMsg: $('#toastMsg'),
  themeToggle: $('#themeToggle'),
  sunIcon: $('#sunIcon'),
  moonIcon: $('#moonIcon'),
};

// ==================== 状态管理 ====================
const state = {
  images: [],       // { id, file, originalSize, originalUrl, compressedBlob, compressedSize, status, error }
  settings: {
    mode: 'quality',          // 'quality' | 'targetSize'
    quality: 0.8,             // 0.1 - 1.0
    targetSizeKB: 200,        // KB
    format: 'auto',           // 'auto' | 'image/jpeg' | 'image/webp' | 'image/png'
    maxWidth: 1920,           // px
  },
  compressing: false,
};

let toastTimer = null;

// ==================== 工具函数 ====================

/** 格式化文件大小 */
function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

/** 计算压缩百分比 */
function calcRatio(original, compressed) {
  if (!compressed || original === 0) return 0;
  return Math.round((1 - compressed / original) * 100);
}

/** 生成唯一 ID */
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** 根据 MIME 决定输出格式 */
function resolveFormat(originalType, setting) {
  if (setting !== 'auto') return setting;
  if (originalType === 'image/png') return 'image/webp'; // PNG 转 WebP 压缩更好且支持透明
  if (originalType === 'image/webp') return 'image/webp';
  return 'image/jpeg'; // JPEG 及其他格式默认输出 JPEG
}

/** 获取文件扩展名 */
function getExtension(mimeType) {
  const map = {
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/png': '.png',
  };
  return map[mimeType] || '.jpg';
}

// ==================== Toast 通知 ====================
function showToast(message, type = 'info') {
  clearTimeout(toastTimer);
  const icons = {
    success: '✅',
    error: '❌',
    info: '💡',
    warning: '⚠️',
  };
  dom.toastIcon.textContent = icons[type] || icons.info;
  dom.toastMsg.textContent = message;
  dom.toast.classList.add('show');
  toastTimer = setTimeout(() => {
    dom.toast.classList.remove('show');
  }, 2500);
}

// ==================== 暗黑模式 ====================
function getTheme() {
  const stored = localStorage.getItem('theme');
  if (stored) return stored;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
    dom.sunIcon.classList.remove('hidden');
    dom.moonIcon.classList.add('hidden');
  } else {
    document.documentElement.classList.remove('dark');
    dom.sunIcon.classList.add('hidden');
    dom.moonIcon.classList.remove('hidden');
  }
}

function toggleTheme() {
  const current = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  localStorage.setItem('theme', next);
  applyTheme(next);
}

dom.themeToggle.addEventListener('click', toggleTheme);

// 初始化主题
applyTheme(getTheme());

// 监听系统主题变化
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (!localStorage.getItem('theme')) {
    applyTheme(e.matches ? 'dark' : 'light');
  }
});

// ==================== 压缩核心 ====================

/** browser-image-compression 懒加载（失败时 fallback 到 Canvas） */
let imageCompressionLib = null;

async function getCompressionLib() {
  if (imageCompressionLib) return imageCompressionLib;
  // 优先使用静态 CDN 提供的全局 imageCompression（更稳定）
  if (typeof imageCompression !== 'undefined') {
    imageCompressionLib = imageCompression;
    console.log('✅ browser-image-compression 已就绪（静态 CDN）');
    return imageCompressionLib;
  }
  // fallback：动态 import
  try {
    const mod = await import('https://cdn.jsdelivr.net/npm/browser-image-compression@2.0.2/+esm');
    imageCompressionLib = mod.default;
    console.log('✅ browser-image-compression 已加载（动态 import）');
    return imageCompressionLib;
  } catch (err) {
    console.warn('⚠️ browser-image-compression 加载失败，使用 Canvas fallback:', err.message);
    return null;
  }
}

/**
 * 使用 browser-image-compression 压缩（Web Worker，不阻塞主线程）
 * 返回压缩后的 File 对象，失败返回 null 触发 Canvas fallback
 */
async function compressWithLib(file, options) {
  const lib = await getCompressionLib();
  if (!lib) return null;

  const libOptions = {
    maxWidthOrHeight: options.maxWidth,
    useWebWorker: true,
  };

  if (options.format && options.format !== 'auto') {
    libOptions.fileType = options.format;
  }

  // 目标大小模式：使用 maxSizeMB
  if (options.targetSizeMB) {
    libOptions.maxSizeMB = options.targetSizeMB;
  } else {
    libOptions.initialQuality = options.quality;
  }

  // 30 秒超时保护（大图可能耗时较久）
  const compressPromise = lib(file, libOptions);
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('压缩超时（30s），尝试 Canvas fallback')), 30000)
  );

  try {
    const result = await Promise.race([compressPromise, timeoutPromise]);
    return new Blob([result], { type: result.type || 'image/jpeg' });
  } catch (err) {
    console.warn('browser-image-compression 失败:', err.message);
    return null; // 触发 Canvas fallback
  }
}

/** Canvas fallback：加载图片 */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片加载失败')); };
    img.src = url;
  });
}

/** Canvas fallback：压缩图片 */
function compressWithCanvas(img, quality, format, maxWidth) {
  let { width, height } = img;
  const MAX_DIM = 4096;
  if (maxWidth && width > maxWidth) {
    height = Math.round(height * (maxWidth / width));
    width = maxWidth;
  }
  if (width > MAX_DIM) { height = Math.round(height * (MAX_DIM / width)); width = MAX_DIM; }
  if (height > MAX_DIM) { width = Math.round(width * (MAX_DIM / height)); height = MAX_DIM; }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      blob ? resolve(blob) : reject(new Error('Canvas 转换失败'));
    }, format, quality);
  });
}

/** Canvas fallback：二分查找（目标大小模式） */
async function compressByTargetSizeCanvas(img, targetBytes, format, maxWidth) {
  const minBlob = await compressWithCanvas(img, 0.01, format, maxWidth);
  if (minBlob.size >= targetBytes) return minBlob;

  const maxBlob = await compressWithCanvas(img, 1.0, format, maxWidth);
  if (maxBlob.size <= targetBytes) return maxBlob;

  let lo = 0.01, hi = 1.0, bestBlob = maxBlob;
  for (let i = 0; i < 8; i++) {
    const mid = (lo + hi) / 2;
    const blob = await compressWithCanvas(img, mid, format, maxWidth);
    if (blob.size <= targetBytes) { bestBlob = blob; lo = mid; }
    else { hi = mid; }
  }
  return bestBlob;
}

/**
 * 单张图片压缩入口
 * 优先 browser-image-compression (Web Worker)，失败 fallback Canvas
 */
async function compressOne(imageData, settings) {
  const format = resolveFormat(imageData.file.type, settings.format);
  const maxWidth = settings.maxWidth >= 4096 ? undefined : settings.maxWidth;

  // 1) 尝试 browser-image-compression
  const libResult = await compressWithLib(imageData.file, {
    quality: settings.quality,
    maxWidth,
    format: settings.format,
    targetSizeMB: settings.mode === 'targetSize' ? settings.targetSizeKB / 1024 : undefined,
  });

  if (libResult) return libResult;

  // 2) Canvas fallback
  const img = await loadImage(imageData.file);
  if (settings.mode === 'targetSize') {
    return compressByTargetSizeCanvas(img, settings.targetSizeKB * 1024, format, maxWidth);
  }
  return compressWithCanvas(img, settings.quality, format, maxWidth);
}

// ==================== 图片管理 ====================

/** 添加图片到列表 */
function addImages(files) {
  const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff'];
  let addedCount = 0;

  for (const file of files) {
    if (!validTypes.includes(file.type)) {
      // 有些图片可能没有正确的 MIME（如从相机来的），尝试从扩展名判断
      const ext = file.name.split('.').pop().toLowerCase();
      if (!['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff', 'tif'].includes(ext)) {
        continue;
      }
    }

    // 大文件警告（单张 > 50MB）
    if (file.size > 50 * 1024 * 1024) {
      showToast(`⚠️ ${file.name} 超过 50MB，压缩可能需要较长时间`, 'warning');
    }

    const id = uid();
    const imageData = {
      id,
      file,
      originalSize: file.size,
      originalUrl: URL.createObjectURL(file),
      compressedBlob: null,
      compressedSize: null,
      status: 'pending',
      error: null,
    };

    state.images.push(imageData);
    addedCount++;
  }

  if (addedCount > 0) {
    showToast(`已添加 ${addedCount} 张图片`, 'success');
    renderAll();
    dom.settingsPanel.classList.remove('hidden');
    dom.downloadAllBtn.disabled = true;
  } else if (files.length > 0) {
    showToast('不支持的文件格式，请上传 JPG / PNG / WebP / BMP 图片', 'warning');
  }
}

/** 移除单张图片 */
function removeImage(id) {
  const idx = state.images.findIndex((img) => img.id === id);
  if (idx === -1) return;

  const img = state.images[idx];
  if (img.originalUrl) URL.revokeObjectURL(img.originalUrl);

  state.images.splice(idx, 1);
  renderAll();

  if (state.images.length === 0) {
    dom.settingsPanel.classList.add('hidden');
    dom.downloadAllBtn.disabled = true;
  }
}

/** 清空所有图片 */
function clearAll() {
  for (const img of state.images) {
    if (img.originalUrl) URL.revokeObjectURL(img.originalUrl);
  }
  state.images = [];
  renderAll();
  dom.settingsPanel.classList.add('hidden');
  dom.downloadAllBtn.disabled = true;
}

// ==================== 批量压缩 ====================

async function compressAll() {
  if (state.compressing) return;
  if (state.images.length === 0) {
    showToast('请先添加图片', 'warning');
    return;
  }

  state.compressing = true;
  dom.compressAllBtn.disabled = true;
  dom.compressAllBtn.querySelector('span').textContent = '压缩中...';
  dom.progressBar.classList.remove('hidden');
  dom.downloadAllBtn.disabled = true;

  const pendingImages = state.images.filter((img) => img.status !== 'done');
  const total = pendingImages.length;
  let completed = 0;

  updateProgress(0, total, '正在压缩...');

  // 逐张压缩（避免内存峰值）
  for (const imageData of pendingImages) {
    imageData.status = 'compressing';
    renderImageCard(imageData);

    try {
      const blob = await compressOne(imageData, state.settings);
      imageData.compressedBlob = blob;
      imageData.compressedSize = blob.size;
      imageData.status = 'done';
    } catch (err) {
      console.error('压缩失败:', imageData.file.name, err);
      imageData.status = 'error';
      imageData.error = err.message || '压缩失败';
    }

    completed++;
    updateProgress(completed, total, '正在压缩...');
    renderImageCard(imageData);
  }

  // 完成
  state.compressing = false;
  dom.compressAllBtn.disabled = false;
  dom.compressAllBtn.querySelector('span').textContent = '一键压缩全部';
  dom.progressBar.classList.add('hidden');

  const doneCount = state.images.filter((img) => img.status === 'done').length;
  const errorCount = state.images.filter((img) => img.status === 'error').length;

  if (doneCount > 0) {
    dom.downloadAllBtn.disabled = false;
  }

  if (errorCount > 0) {
    showToast(`压缩完成：${doneCount} 张成功，${errorCount} 张失败`, 'warning');
  } else {
    // 计算总压缩比
    const totalOrig = state.images.reduce((s, i) => s + i.originalSize, 0);
    const totalComp = state.images.reduce((s, i) => s + (i.compressedSize || i.originalSize), 0);
    const ratio = calcRatio(totalOrig, totalComp);
    showToast(`全部压缩完成！节省了 ${ratio}% 的空间`, 'success');
  }

  renderAll();
}

// ==================== 下载 ====================

/** 下载单张图片 */
function downloadSingle(imageData) {
  if (!imageData.compressedBlob) return;

  const format = resolveFormat(imageData.file.type, state.settings.format);
  const ext = getExtension(format);
  const originalName = imageData.file.name.replace(/\.[^.]+$/, '');
  const fileName = `${originalName}_compressed${ext}`;

  const url = URL.createObjectURL(imageData.compressedBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 打包下载全部 */
async function downloadAll() {
  const doneImages = state.images.filter((img) => img.status === 'done' && img.compressedBlob);
  if (doneImages.length === 0) {
    showToast('没有可下载的压缩图片', 'warning');
    return;
  }

  if (doneImages.length === 1) {
    downloadSingle(doneImages[0]);
    return;
  }

  try {
    showToast('正在打包...', 'info');
    const zip = new JSZip();
    const format = resolveFormat('image/jpeg', state.settings.format);
    const ext = getExtension(format);

    for (const img of doneImages) {
      const originalName = img.file.name.replace(/\.[^.]+$/, '');
      const actualFormat = resolveFormat(img.file.type, state.settings.format);
      const actualExt = getExtension(actualFormat);
      const fileName = `${originalName}_compressed${actualExt}`;
      zip.file(fileName, img.compressedBlob);
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(zipBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'compressed_images.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    showToast(`已打包下载 ${doneImages.length} 张图片`, 'success');
  } catch (err) {
    console.error('打包失败:', err);
    showToast('打包下载失败，请重试', 'error');
  }
}

// ==================== 进度更新 ====================

function updateProgress(current, total, text) {
  dom.progressText.textContent = text;
  dom.progressCount.textContent = `${current}/${total}`;
  dom.progressFill.style.width = total > 0 ? `${(current / total) * 100}%` : '0%';
}

// ==================== UI 渲染 ====================

/** 渲染单张图片卡片 */
function renderImageCard(imageData) {
  const card = document.getElementById(`card-${imageData.id}`);
  if (!card) return; // 卡片还没创建（不应该发生）

  const ratio = imageData.compressedSize
    ? calcRatio(imageData.originalSize, imageData.compressedSize)
    : 0;

  const ratioColor =
    ratio >= 70 ? 'text-emerald-500' :
    ratio >= 40 ? 'text-amber-500' :
    ratio > 0 ? 'text-orange-500' : 'text-slate-400';

  const statusBadge = {
    pending:   '<span class="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 dark:bg-slate-700 text-slate-500">待压缩</span>',
    compressing: '<span class="px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 animate-pulse">压缩中...</span>',
    done:      '<span class="px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">已完成</span>',
    error:     '<span class="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400">失败</span>',
  }[imageData.status] || '';

  const actionBtn =
    imageData.status === 'done'
      ? `<button onclick="downloadSingleById('${imageData.id}')" class="flex-1 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg transition-colors flex items-center justify-center gap-1">
           <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
           下载
         </button>`
      : `<button disabled class="flex-1 px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-400 text-xs font-medium rounded-lg cursor-not-allowed flex items-center justify-center gap-1">
           <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
           待压缩
         </button>`;

  card.innerHTML = `
    <div class="preview-container rounded-t-xl">
      <img src="${imageData.originalUrl}" alt="${imageData.file.name}" loading="lazy">
    </div>
    <div class="p-3 space-y-2">
      <div class="flex items-start justify-between gap-2">
        <p class="text-sm font-medium truncate flex-1" title="${imageData.file.name}">${imageData.file.name}</p>
        ${statusBadge}
      </div>

      <div class="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>原图 ${formatSize(imageData.originalSize)}</span>
        ${imageData.compressedSize ? `
          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
          <span>${formatSize(imageData.compressedSize)}</span>
          <span class="font-semibold ${ratioColor}">-${ratio}%</span>
        ` : ''}
      </div>

      ${imageData.status === 'done' ? `
        <div class="compress-bar">
          <div class="compress-bar-fill" style="width: ${Math.max(100 - ratio, 2)}%"></div>
        </div>
      ` : ''}

      ${imageData.status === 'error' ? `
        <p class="text-xs text-red-500">${imageData.error || '压缩失败'}</p>
      ` : ''}

      <div class="flex gap-2 pt-1">
        ${actionBtn}
        <button onclick="removeImageById('${imageData.id}')" class="px-2 py-1.5 bg-red-50 dark:bg-red-500/10 text-red-500 hover:bg-red-100 dark:hover:bg-red-500/20 text-xs font-medium rounded-lg transition-colors flex items-center justify-center" title="移除">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
        </button>
      </div>
    </div>
  `;
}

/** 渲染全部 */
function renderAll() {
  if (state.images.length === 0) {
    dom.imageGrid.innerHTML = '';
    dom.imageGrid.classList.add('hidden');
    dom.emptyState.classList.remove('hidden');
    return;
  }

  dom.emptyState.classList.add('hidden');
  dom.imageGrid.classList.remove('hidden');

  dom.imageGrid.innerHTML = state.images
    .map(
      (img) => `
    <div id="card-${img.id}" class="image-card bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden animate-fade-in transition-colors duration-300">
    </div>
  `
    )
    .join('');

  // 渲染每张卡片的详细内容
  for (const img of state.images) {
    renderImageCard(img);
  }
}

// ==================== 全局函数（供 HTML onclick 调用） ====================
window.downloadSingleById = function (id) {
  const img = state.images.find((i) => i.id === id);
  if (img) downloadSingle(img);
};

window.removeImageById = function (id) {
  removeImage(id);
};

// ==================== 设置面板事件 ====================

// 压缩模式切换
$$('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const mode = btn.dataset.mode;
    state.settings.mode = mode;

    if (mode === 'quality') {
      dom.qualityGroup.classList.remove('hidden');
      dom.targetSizeGroup.classList.add('hidden');
    } else {
      dom.qualityGroup.classList.add('hidden');
      dom.targetSizeGroup.classList.remove('hidden');
    }
  });
});

// 输出格式切换
$$('.format-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $$('.format-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.settings.format = btn.dataset.format;
  });
});

// 质量滑块
dom.qualitySlider.addEventListener('input', () => {
  state.settings.quality = parseInt(dom.qualitySlider.value) / 100;
  dom.qualityValue.textContent = dom.qualitySlider.value + '%';
});

// 目标大小输入
dom.targetSizeInput.addEventListener('input', () => {
  const val = parseInt(dom.targetSizeInput.value);
  if (val > 0) state.settings.targetSizeKB = val;
});

// 最大宽度滑块
dom.maxWidthSlider.addEventListener('input', () => {
  const val = parseInt(dom.maxWidthSlider.value);
  state.settings.maxWidth = val;
  dom.maxWidthValue.textContent = val >= 4096 ? '原始尺寸' : val;
});

// ==================== 上传事件 ====================

// 文件选择
dom.fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    addImages(Array.from(e.target.files));
    dom.fileInput.value = '';
  }
});

// 拖拽事件（用 Tailwind class 动态高亮）
const HIGHLIGHT = ['border-indigo-500', 'bg-indigo-50/60', 'dark:bg-indigo-500/10'];
const RESTORE  = ['border-slate-300', 'dark:border-slate-600'];

dom.dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dom.dropZone.classList.add(...HIGHLIGHT);
  dom.dropZone.classList.remove(...RESTORE);
});

dom.dropZone.addEventListener('dragleave', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dom.dropZone.classList.remove(...HIGHLIGHT);
  dom.dropZone.classList.add(...RESTORE);
});

dom.dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  e.stopPropagation();
  dom.dropZone.classList.remove(...HIGHLIGHT);
  dom.dropZone.classList.add(...RESTORE);

  if (e.dataTransfer.files.length > 0) {
    addImages(Array.from(e.dataTransfer.files));
  }
});

// 全局拖拽（防止浏览器打开图片）
document.addEventListener('dragover', (e) => {
  e.preventDefault();
});

document.addEventListener('drop', (e) => {
  e.preventDefault();
});

// ==================== 按钮事件 ====================
dom.compressAllBtn.addEventListener('click', compressAll);
dom.downloadAllBtn.addEventListener('click', downloadAll);
dom.clearAllBtn.addEventListener('click', clearAll);

// ==================== 键盘快捷键 ====================
document.addEventListener('keydown', (e) => {
  // Ctrl+Enter 触发压缩
  if (e.ctrlKey && e.key === 'Enter') {
    e.preventDefault();
    compressAll();
  }
});

// ==================== 初始化 ====================
// 初始状态：空列表 + 隐藏设置面板
dom.settingsPanel.classList.add('hidden');
dom.imageGrid.classList.add('hidden');
dom.emptyState.classList.remove('hidden');

console.log('🖼️  图像压缩工具已就绪');
console.log('   - 拖拽图片到上传区域或点击选择');
console.log('   - 支持 JPG / PNG / WebP / BMP');
console.log('   - 所有处理均在本地浏览器完成');
console.log('   - 按 Ctrl+Enter 快速压缩');
