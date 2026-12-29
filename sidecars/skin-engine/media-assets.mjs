import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { getScenePoster } from './scene-pkg.mjs';
import { isSubPath } from './wallpaper-library.mjs';
import {
  PLUGIN_ROOT,
  SCRIPTS_DIR,
  VIDEOS_DIR,
  WALLPAPER_VIDEOS_DIR,
  BOOT_VIDEOS_DIR,
  readConfig,
  writeConfig,
  toBase64Url
} from './config.mjs';

const VALID_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv']);

export function resolveVideoPath(videoPath, preferredSubdir = '') {
  if (!videoPath) return null;
  if (path.isAbsolute(videoPath)) {
    return fs.existsSync(videoPath) ? videoPath : null;
  }
  const rel = path.resolve(PLUGIN_ROOT, videoPath);
  if (fs.existsSync(rel)) return rel;

  const baseName = path.basename(videoPath);
  const searchDirs = [
    ...(preferredSubdir ? [path.join(VIDEOS_DIR, preferredSubdir)] : []),
    WALLPAPER_VIDEOS_DIR,
    BOOT_VIDEOS_DIR,
    VIDEOS_DIR
  ];
  for (const dir of searchDirs) {
    const candidate = path.join(dir, baseName);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function resolveScriptPath(scriptPath) {
  if (!scriptPath) return path.join(SCRIPTS_DIR, 'default-boot.js');
  if (path.isAbsolute(scriptPath) && fs.existsSync(scriptPath)) return scriptPath;
  const rel = path.resolve(PLUGIN_ROOT, scriptPath);
  if (fs.existsSync(rel)) return rel;
  const inScripts = path.join(SCRIPTS_DIR, path.basename(scriptPath));
  if (fs.existsSync(inScripts)) return inScripts;
  return path.join(SCRIPTS_DIR, 'default-boot.js');
}

// Losslessly move MP4 moov atom to front so Chromium starts playback immediately.
export function ensureFastStart(filePath) {
  if (!filePath || !fs.existsSync(filePath) || !filePath.toLowerCase().endsWith('.mp4')) return false;
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.statSync(filePath);
    let pos = 0;
    const buf = Buffer.alloc(8);
    let moovBeforeMdat = false;
    let foundMdat = false;

    while (pos < stat.size) {
      if (fs.readSync(fd, buf, 0, 8, pos) < 8) break;
      const size = buf.readUInt32BE(0);
      const type = buf.toString('ascii', 4, 8);
      if (type === 'moov') {
        if (!foundMdat) moovBeforeMdat = true;
        break;
      }
      if (type === 'mdat') foundMdat = true;
      if (size === 0 || size === 1) break;
      pos += size;
    }
    fs.closeSync(fd);
    fd = undefined;

    if (moovBeforeMdat) return true;

    const tmpOut = `${filePath}.faststart.tmp.mp4`;
    execFileSync('ffmpeg', ['-v', 'error', '-i', filePath, '-c', 'copy', '-movflags', '+faststart', tmpOut, '-y'], {
      timeout: 30000,
      stdio: 'ignore'
    });
    if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0) {
      fs.unlinkSync(filePath);
      fs.renameSync(tmpOut, filePath);
      console.log(`[Skin Engine] FastStart optimized: ${path.basename(filePath)}`);
      return true;
    }
  } catch (_) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (__) {}
    }
  }
  return false;
}

export function listVideosFromDir(dirPath, relPrefix) {
  if (!fs.existsSync(dirPath)) {
    try { fs.mkdirSync(dirPath, { recursive: true }); } catch (_) {}
    return [];
  }
  const list = [];
  for (const file of fs.readdirSync(dirPath)) {
    if (!VALID_VIDEO_EXTS.has(path.extname(file).toLowerCase())) continue;
    const fullPath = path.join(dirPath, file);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isFile()) {
        list.push({
          name: file,
          displayName: `🎬 ${file}`,
          relPath: `${relPrefix}/${file}`,
          size: stat.size,
          isDefault: false
        });
      }
    } catch (_) {}
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

export function optimizeVideoAssets() {
  try {
    for (const dir of [WALLPAPER_VIDEOS_DIR, BOOT_VIDEOS_DIR, VIDEOS_DIR]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (f.toLowerCase().endsWith('.mp4')) {
          ensureFastStart(path.join(dir, f));
        }
      }
    }
  } catch (_) {}
}

export function ensureScenePoster(folder, forceRefresh = false) {
  if (!folder || typeof folder !== 'string') return;
  try {
    if (!forceRefresh) {
      for (const lp of ['scene-poster.jpg', 'scene-poster.png', 'scene-poster.webp']) {
        if (fs.existsSync(path.join(folder, lp))) return;
      }
    }
    const wpId = path.basename(folder).replace(/[^a-zA-Z0-9_\-]/g, '_');
    const cacheDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'antigravity-skin', 'cache');
    if (!forceRefresh) {
      for (const ext of ['.jpg', '.png', '.webp']) {
        if (fs.existsSync(path.join(cacheDir, `poster-${wpId}${ext}`))) return;
      }
    }
    const pkgPath = path.resolve(folder, 'scene.pkg');
    if (!fs.existsSync(pkgPath)) return;
    const poster = getScenePoster(pkgPath, { refresh: forceRefresh });
    if (poster && poster.buffer && poster.buffer.length) {
      const ext = poster.mime === 'image/jpeg' ? '.jpg' : '.png';
      try { fs.writeFileSync(path.join(folder, `scene-poster${ext}`), poster.buffer); } catch (_) {}
      try {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(path.join(cacheDir, `poster-${wpId}${ext}`), poster.buffer);
      } catch (_) {}
    }
  } catch (err) {
    console.warn('[Skin Engine] ensureScenePoster failed:', err.message);
  }
}

export function decorateWallpaper(w) {
  if (!w) return w;
  const enc = encodeURIComponent;
  const folder = w.folderPath || '';
  return {
    ...w,
    previewUrl: w.previewFile ? `/api/wallpaper-library/preview?folder=${enc(folder)}&file=${enc(w.previewFile)}` : '',
    posterUrl: w.type === 'scene' ? `/api/wallpaper-library/scene-poster?folder=${enc(folder)}` : '',
    audioUrl: w.audioFile ? `/api/wallpaper-library/audio?folder=${enc(folder)}&file=${enc(w.audioFile)}` : '',
    fileUrl: w.entryFile ? `/api/wallpaper-library/file?folder=${enc(folder)}&file=${enc(w.entryFile)}` : '',
    streamUrl: (w.type === 'video' && w.entryFile) ? `/api/video?path=${enc(path.join(folder, w.entryFile))}` : '',
    webUrl: (w.type === 'web' && w.entryFile)
      ? `/api/wallpaper-library/web-proxy/${toBase64Url(folder)}/${String(w.entryFile).split('/').map(enc).join('/')}`
      : ''
  };
}

function getVideoMimeType(filePath) {
  switch (path.extname(filePath || '').toLowerCase()) {
    case '.webm': return 'video/webm';
    case '.mov': return 'video/quicktime';
    case '.mkv': return 'video/x-matroska';
    case '.mp4':
    default: return 'video/mp4';
  }
}

export function streamVideoFile(req, res, vidPath, contentType = '') {
  if (!vidPath || !fs.existsSync(vidPath)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Video not found');
    return;
  }

  const mime = contentType || getVideoMimeType(vidPath);
  try {
    const stat = fs.statSync(vidPath);
    const fileSize = stat.size;
    const mtime = stat.mtime.toUTCString();
    const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304);
      res.end();
      return;
    }

    const commonHeaders = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'ETag': etag,
      'Last-Modified': mtime
    };

    if (req.method === 'HEAD') {
      res.writeHead(200, { ...commonHeaders, 'Content-Length': fileSize });
      res.end();
      return;
    }

    const attachStreamLifecycle = (fileStream) => {
      const destroyStream = () => {
        try { fileStream.destroy(); } catch (_) {}
      };
      fileStream.on('error', () => {
        destroyStream();
        try { if (!res.writableEnded) res.end(); } catch (_) {}
      });
      req.on('close', destroyStream);
      res.on('close', destroyStream);
      fileStream.pipe(res);
    };

    const range = req.headers.range;
    if (range && /^bytes=/i.test(range)) {
      const parts = String(range).replace(/bytes=/i, '').split('-');
      let start;
      let end;
      if (parts[0] === '') {
        const suffixLen = parseInt(parts[1], 10);
        start = Number.isFinite(suffixLen) && suffixLen > 0 ? Math.max(0, fileSize - suffixLen) : 0;
        end = fileSize - 1;
      } else {
        start = parseInt(parts[0], 10);
        end = parts[1] !== undefined && parts[1] !== '' ? parseInt(parts[1], 10) : fileSize - 1;
      }
      if (isNaN(start)) start = 0;
      if (isNaN(end) || end >= fileSize) end = fileSize - 1;
      if (start < 0 || start > end || start >= fileSize) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
      const chunkSize = (end - start) + 1;
      res.writeHead(206, {
        ...commonHeaders,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': chunkSize
      });
      attachStreamLifecycle(fs.createReadStream(vidPath, { start, end, highWaterMark: 1024 * 512 }));
    } else {
      res.writeHead(200, { ...commonHeaders, 'Content-Length': fileSize });
      attachStreamLifecycle(fs.createReadStream(vidPath, { highWaterMark: 1024 * 512 }));
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Streaming error: ' + err.message);
  }
}

// =========================================================================
// Unified Video / Script Built-in Asset CRUD (eliminates wallpaper/boot duplication)
// =========================================================================
export const VIDEO_BUCKETS = {
  wallpaper: {
    dir: WALLPAPER_VIDEOS_DIR,
    relPrefix: 'assets/videos/wallpaper',
    crossDir: BOOT_VIDEOS_DIR,
    crossPrefix: 'assets/videos/boot',
    defaultPrefix: 'custom_wall',
    label: '动态壁纸',
    configGetter: cfg => cfg.features?.dynamicWallpaper,
    configKey: 'videoPath'
  },
  boot: {
    dir: BOOT_VIDEOS_DIR,
    relPrefix: 'assets/videos/boot',
    crossDir: WALLPAPER_VIDEOS_DIR,
    crossPrefix: 'assets/videos/wallpaper',
    defaultPrefix: 'custom_boot',
    label: '开机短视频',
    configGetter: cfg => cfg.features?.bootAnimationConfig,
    configKey: 'videoPath'
  }
};

export function listBucketVideos(bucketKey) {
  const b = VIDEO_BUCKETS[bucketKey];
  const videos = listVideosFromDir(b.dir, b.relPrefix);
  for (const rv of listVideosFromDir(VIDEOS_DIR, 'assets/videos')) {
    if (!videos.some(v => v.name === rv.name)) videos.push(rv);
  }
  const crossVideos = listVideosFromDir(b.crossDir, b.crossPrefix);
  return { ok: true, videos, crossVideos };
}

export function uploadBucketVideo(req, url, bucketKey, sendJson) {
  const b = VIDEO_BUCKETS[bucketKey];
  try {
    let fileNameParam = url.searchParams.get('name') || `${b.defaultPrefix}_${Date.now()}.mp4`;
    try { fileNameParam = decodeURIComponent(fileNameParam); } catch (_) {}
    const cleanFileName = path.basename(fileNameParam).replace(/[^\w\d.\-_\u4e00-\u9fa5]/g, '_');
    fs.mkdirSync(b.dir, { recursive: true });

    const parsedPath = path.parse(cleanFileName);
    let targetFileName = parsedPath.base;
    let destPath = path.join(b.dir, targetFileName);
    if (fs.existsSync(destPath)) {
      targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext || '.mp4'}`;
      destPath = path.join(b.dir, targetFileName);
    }

    const ws = fs.createWriteStream(destPath);
    req.pipe(ws);
    ws.on('finish', () => {
      try { ensureFastStart(destPath); } catch (_) {}
      const relPath = `${b.relPrefix}/${targetFileName}`;
      console.log(`[Skin Engine] Uploaded ${bucketKey} video: ${relPath}`);
      sendJson(200, {
        ok: true,
        relPath,
        fileName: targetFileName,
        message: `已成功上传并保存到${b.label}素材库`
      });
    });
    ws.on('error', (err) => {
      console.error(`[Skin Engine] Failed to write uploaded ${bucketKey} video:`, err);
      sendJson(500, { ok: false, error: '写入文件失败: ' + err.message });
    });
  } catch (err) {
    sendJson(500, { ok: false, error: err.message });
  }
}

export function importBucketVideo(sourcePathRaw, bucketKey) {
  const b = VIDEO_BUCKETS[bucketKey];
  let sourcePath = String(sourcePathRaw || '').trim();
  if (!sourcePath) return { status: 400, payload: { ok: false, error: '请提供有效的源视频文件路径' } };

  if (!path.isAbsolute(sourcePath)) {
    const inCwd = path.resolve(process.cwd(), sourcePath);
    if (fs.existsSync(inCwd)) sourcePath = inCwd;
  }
  if (!fs.existsSync(sourcePath)) {
    return { status: 400, payload: { ok: false, error: `源视频文件未找到，请确认本地路径是否正确：${sourcePath}` } };
  }

  fs.mkdirSync(b.dir, { recursive: true });
  const parsedPath = path.parse(sourcePath);
  let targetFileName = parsedPath.base;
  let destPath = path.join(b.dir, targetFileName);

  if (fs.existsSync(destPath)) {
    if (fs.statSync(sourcePath).size !== fs.statSync(destPath).size) {
      targetFileName = `${parsedPath.name}_${Date.now()}${parsedPath.ext}`;
      destPath = path.join(b.dir, targetFileName);
      fs.copyFileSync(sourcePath, destPath);
    }
  } else {
    fs.copyFileSync(sourcePath, destPath);
  }

  try { ensureFastStart(destPath); } catch (_) {}
  const relPath = `${b.relPrefix}/${targetFileName}`;
  return {
    status: 200,
    payload: {
      ok: true,
      relPath,
      fileName: targetFileName,
      message: `已成功导入${b.label}素材库`
    }
  };
}

export function deleteBucketVideo(targetRelPath, bucketKey) {
  const b = VIDEO_BUCKETS[bucketKey];
  if (!targetRelPath) return { status: 400, payload: { ok: false, error: '缺少要删除的文件路径参数' } };

  const baseName = path.basename(targetRelPath);
  let targetFullPath = path.join(b.dir, baseName);
  if (!fs.existsSync(targetFullPath)) {
    targetFullPath = path.join(VIDEOS_DIR, baseName);
  }
  if (!isSubPath(VIDEOS_DIR, targetFullPath)) {
    return { status: 403, payload: { ok: false, error: '非法路径，禁止访问素材库以外的文件' } };
  }
  if (fs.existsSync(targetFullPath)) {
    fs.unlinkSync(targetFullPath);
    console.log(`[Skin Engine] Deleted ${bucketKey} video: ${targetFullPath}`);
  }

  const config = readConfig();
  let configChanged = false;
  const section = b.configGetter(config);
  const currentVal = section?.[b.configKey];
  if (currentVal && (currentVal.includes(baseName) || currentVal === targetRelPath)) {
    section[b.configKey] = '';
    configChanged = true;
    writeConfig(config);
  }

  return {
    status: 200,
    payload: {
      ok: true,
      message: `已成功删除${b.label}素材：${baseName}`,
      fallbackPath: '',
      configReset: configChanged
    }
  };
}

export function listBootScripts() {
  fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
  const scripts = [];
  for (const file of fs.readdirSync(SCRIPTS_DIR)) {
    if (!file.toLowerCase().endsWith('.js')) continue;
    const fullPath = path.join(SCRIPTS_DIR, file);
    const stat = fs.statSync(fullPath);
    const isDefault = file === 'default-boot.js';
    scripts.push({
      name: file,
      displayName: isDefault ? '🌟 默认极客科技动效 (default-boot.js)' : `💻 ${file}`,
      relPath: `assets/scripts/${file}`,
      size: stat.size,
      isDefault
    });
  }
  scripts.sort((a, b) => (a.isDefault ? -1 : b.isDefault ? 1 : a.name.localeCompare(b.name)));
  return { ok: true, scripts };
}

export function uploadBootScript(req, url, sendJson) {
  try {
    let fileNameParam = url.searchParams.get('name') || `custom_boot_${Date.now()}.js`;
    try { fileNameParam = decodeURIComponent(fileNameParam); } catch (_) {}
    let cleanFileName = path.basename(fileNameParam).replace(/[^\w\d.\-_\u4e00-\u9fa5]/g, '_');
    if (!cleanFileName.toLowerCase().endsWith('.js')) cleanFileName += '.js';
    fs.mkdirSync(SCRIPTS_DIR, { recursive: true });

    const parsedPath = path.parse(cleanFileName);
    let targetFileName = parsedPath.base;
    let destPath = path.join(SCRIPTS_DIR, targetFileName);
    if (fs.existsSync(destPath)) {
      targetFileName = `${parsedPath.name}_${Date.now()}.js`;
      destPath = path.join(SCRIPTS_DIR, targetFileName);
    }

    const ws = fs.createWriteStream(destPath);
    req.pipe(ws);
    ws.on('finish', () => {
      const relPath = `assets/scripts/${targetFileName}`;
      console.log(`[Skin Engine] Uploaded boot script: ${relPath}`);
      sendJson(200, { ok: true, relPath, fileName: targetFileName, message: '已成功上传并保存到动效脚本库' });
    });
    ws.on('error', (err) => {
      console.error('[Skin Engine] Failed to write uploaded script:', err);
      sendJson(500, { ok: false, error: '写入文件失败: ' + err.message });
    });
  } catch (err) {
    sendJson(500, { ok: false, error: err.message });
  }
}

export function deleteBootScript(targetRelPath) {
  if (!targetRelPath) return { status: 400, payload: { ok: false, error: '缺少要删除的文件路径参数' } };
  const baseName = path.basename(targetRelPath);
  if (baseName === 'default-boot.js') {
    return { status: 403, payload: { ok: false, error: '默认动效脚本受系统保护，不可删除' } };
  }
  const targetFullPath = path.join(SCRIPTS_DIR, baseName);
  if (!isSubPath(SCRIPTS_DIR, targetFullPath)) {
    return { status: 403, payload: { ok: false, error: '非法路径，禁止访问动效库以外的文件' } };
  }
  if (fs.existsSync(targetFullPath)) {
    fs.unlinkSync(targetFullPath);
    console.log(`[Skin Engine] Deleted boot script: ${targetFullPath}`);
  }
  const config = readConfig();
  let configChanged = false;
  if (config.features?.bootAnimationConfig?.customCodePath &&
      (config.features.bootAnimationConfig.customCodePath.includes(baseName) || config.features.bootAnimationConfig.customCodePath === targetRelPath)) {
    config.features.bootAnimationConfig.customCodePath = 'assets/scripts/default-boot.js';
    configChanged = true;
    writeConfig(config);
  }
  return {
    status: 200,
    payload: {
      ok: true,
      message: `已成功删除动效方案：${baseName}`,
      fallbackPath: 'assets/scripts/default-boot.js',
      configReset: configChanged
    }
  };
}
