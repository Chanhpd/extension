// Popup UI controller for SoundCloud & TikTok Downloader Pro

import {
  DEFAULT_SETTINGS,
  detectPlatform,
  formatBytes,
  formatDuration,
  isSupportedUrl,
} from '../lib/utils.js';

const PLACEHOLDER_ART = '../icons/icon128.png';

let currentSettings = { ...DEFAULT_SETTINGS };
let currentResolved = null;
let selectedFormatOverride = 'mp3';
let queueState = [];
let historyState = [];

// DOM References
const els = {
  authStatusDot: document.getElementById('authStatusDot'),
  authStatusText: document.getElementById('authStatusText'),
  headerSfwBtn: document.getElementById('headerSfwBtn'),
  sfwIconEye: document.getElementById('sfwIconEye'),
  sfwIconEyeOff: document.getElementById('sfwIconEyeOff'),
  sfwBtnLabel: document.getElementById('sfwBtnLabel'),
  apiStatusDetail: document.getElementById('apiStatusDetail'),
  activeCountBadge: document.getElementById('activeCountBadge'),
  statusBanner: document.getElementById('statusBanner'),

  urlForm: document.getElementById('urlForm'),
  urlInput: document.getElementById('urlInput'),
  clearUrlBtn: document.getElementById('clearUrlBtn'),
  resolveBtn: document.getElementById('resolveBtn'),
  scControls: document.getElementById('scControls'),
  scFormatBar: document.getElementById('scFormatBar'),
  formatSegmented: document.getElementById('formatSegmented'),
  mp3CoverRow: document.getElementById('mp3CoverRow'),
  quickEmbedCover: document.getElementById('quickEmbedCover'),
  formatQualityHint: document.getElementById('formatQualityHint'),

  loadingCard: document.getElementById('loadingCard'),
  loadingText: document.getElementById('loadingText'),
  emptyCard: document.getElementById('emptyCard'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),

  // SoundCloud single track
  trackCard: document.getElementById('trackCard'),
  trackArt: document.getElementById('trackArt'),
  trackBadges: document.getElementById('trackBadges'),
  trackTitle: document.getElementById('trackTitle'),
  trackArtist: document.getElementById('trackArtist'),
  trackDuration: document.getElementById('trackDuration'),
  trackGenre: document.getElementById('trackGenre'),
  downloadTrackBtn: document.getElementById('downloadTrackBtn'),
  downloadTrackBtnLabel: document.getElementById('downloadTrackBtnLabel'),
  downloadArtworkBtn: document.getElementById('downloadArtworkBtn'),

  // TikTok video card
  tiktokCard: document.getElementById('tiktokCard'),
  tiktokArt: document.getElementById('tiktokArt'),
  tiktokBadges: document.getElementById('tiktokBadges'),
  tiktokTitle: document.getElementById('tiktokTitle'),
  tiktokArtist: document.getElementById('tiktokArtist'),
  tiktokDuration: document.getElementById('tiktokDuration'),
  tiktokMusic: document.getElementById('tiktokMusic'),
  downloadTikTokMp4Btn: document.getElementById('downloadTikTokMp4Btn'),
  downloadTikTokMp3Btn: document.getElementById('downloadTikTokMp3Btn'),
  downloadTikTokCoverBtn: document.getElementById('downloadTikTokCoverBtn'),

  // Facebook video card
  facebookCard: document.getElementById('facebookCard'),
  facebookArt: document.getElementById('facebookArt'),
  facebookBadges: document.getElementById('facebookBadges'),
  facebookTitle: document.getElementById('facebookTitle'),
  facebookArtist: document.getElementById('facebookArtist'),
  facebookDuration: document.getElementById('facebookDuration'),
  facebookQualityHint: document.getElementById('facebookQualityHint'),
  downloadFacebookHdBtn: document.getElementById('downloadFacebookHdBtn'),
  downloadFacebookHdLabel: document.getElementById('downloadFacebookHdLabel'),
  downloadFacebookMp3Btn: document.getElementById('downloadFacebookMp3Btn'),
  downloadFacebookSdBtn: document.getElementById('downloadFacebookSdBtn'),
  downloadFacebookCoverBtn: document.getElementById('downloadFacebookCoverBtn'),

  // SoundCloud playlist
  playlistCard: document.getElementById('playlistCard'),
  playlistArt: document.getElementById('playlistArt'),
  playlistTitle: document.getElementById('playlistTitle'),
  playlistMeta: document.getElementById('playlistMeta'),
  selectAllTracks: document.getElementById('selectAllTracks'),
  selectedCount: document.getElementById('selectedCount'),
  downloadPlaylistBtn: document.getElementById('downloadPlaylistBtn'),
  playlistTrackList: document.getElementById('playlistTrackList'),

  // Queue & History
  queueSummary: document.getElementById('queueSummary'),
  queueList: document.getElementById('queueList'),
  queueEmpty: document.getElementById('queueEmpty'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),

  // Settings
  refreshClientIdBtn: document.getElementById('refreshClientIdBtn'),
  settingFormat: document.getElementById('settingFormat'),
  settingTikTokFormat: document.getElementById('settingTikTokFormat'),
  settingFacebookFormat: document.getElementById('settingFacebookFormat'),
  settingFilename: document.getElementById('settingFilename'),
  settingFolder: document.getElementById('settingFolder'),
  settingConcurrent: document.getElementById('settingConcurrent'),
  settingEmbedMeta: document.getElementById('settingEmbedMeta'),
  settingEmbedCover: document.getElementById('settingEmbedCover'),
  settingHideCovers: document.getElementById('settingHideCovers'),
  settingShowButtons: document.getElementById('settingShowButtons'),
};

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(res || { ok: false, error: 'No response from background service.' });
      }
    });
  });
}

let bannerTimer = null;
function showBanner(text, type = 'success', autoHideMs = 3500) {
  clearTimeout(bannerTimer);
  els.statusBanner.textContent = text;
  els.statusBanner.className = `banner is-${type}`;
  if (autoHideMs > 0) {
    bannerTimer = setTimeout(() => {
      els.statusBanner.classList.add('hidden');
    }, autoHideMs);
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `panel-${tabName}`);
  });
}

function setFormatSegment(format) {
  selectedFormatOverride = format === 'auto' ? 'mp3' : format || 'mp3';
  els.formatSegmented.querySelectorAll('.seg-btn').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.format === selectedFormatOverride);
  });

  // Dynamically update primary CTA label & cover-embed applicability
  if (els.downloadTrackBtnLabel) {
    if (selectedFormatOverride === 'aac') els.downloadTrackBtnLabel.textContent = 'Save as M4A';
    else if (selectedFormatOverride === 'original') els.downloadTrackBtnLabel.textContent = 'Save Original';
    else els.downloadTrackBtnLabel.textContent = 'Save as MP3';
  }
  if (els.formatQualityHint) {
    if (selectedFormatOverride === 'aac') els.formatQualityHint.textContent = 'Native AAC 160k';
    else if (selectedFormatOverride === 'original') els.formatQualityHint.textContent = 'Artist file';
    else els.formatQualityHint.textContent = '192kbps MP3';
  }
  if (els.mp3CoverRow) {
    const isMp3 = selectedFormatOverride === 'mp3';
    els.mp3CoverRow.classList.toggle('is-disabled', !isMp3);
    if (els.quickEmbedCover) els.quickEmbedCover.disabled = !isMp3;
  }
}

function showDownloadView(view) {
  els.loadingCard.classList.toggle('hidden', view !== 'loading');
  els.emptyCard.classList.toggle('hidden', view !== 'empty');
  els.trackCard.classList.toggle('hidden', view !== 'track');
  els.tiktokCard.classList.toggle('hidden', view !== 'tiktok');
  els.facebookCard.classList.toggle('hidden', view !== 'facebook');
  els.playlistCard.classList.toggle('hidden', view !== 'playlist');
  // Show SoundCloud format & MP3 cover controls ONLY when viewing SoundCloud content
  if (els.scControls) {
    els.scControls.classList.toggle('hidden', view !== 'track' && view !== 'playlist');
  }
}

function renderAuthStatus(authStatus) {
  const hasClientId = Boolean(authStatus?.hasClientId);
  const hasOAuth = Boolean(authStatus?.hasOAuth);

  els.authStatusDot.classList.toggle('is-ok', hasClientId);
  els.authStatusText.textContent = hasOAuth
    ? 'Signed In'
    : hasClientId
    ? 'Connected'
    : 'Ready';

  els.apiStatusDetail.textContent = hasClientId
    ? hasOAuth
      ? 'Client ID + SoundCloud OAuth active (HQ & Original supported)'
      : 'Client ID active (log in to soundcloud.com for Go+ HQ / private tracks)'
    : 'Auto-discovers SoundCloud client_id on first download';
}

function resolvePreviewArt(artworkUrl) {
  if (currentSettings.hideCoverPreviews) return PLACEHOLDER_ART;
  return artworkUrl || PLACEHOLDER_ART;
}

function rerenderActivePreview() {
  if (!currentResolved) return;
  if (currentResolved.kind === 'track') renderSingleTrack(currentResolved.track);
  else if (currentResolved.kind === 'tiktok_video') renderTikTokVideo(currentResolved.track);
  else if (currentResolved.kind === 'facebook_video') renderFacebookVideo(currentResolved.track);
  else if (currentResolved.kind === 'playlist') renderPlaylist(currentResolved);
}

function applySettingsToUi(settings) {
  const prevHide = currentSettings.hideCoverPreviews;
  currentSettings = { ...DEFAULT_SETTINGS, ...settings };
  const normalizedFmt =
    currentSettings.formatPreference === 'auto' ? 'mp3' : currentSettings.formatPreference || 'mp3';
  setFormatSegment(normalizedFmt);
  els.settingFormat.value = normalizedFmt;
  els.settingTikTokFormat.value = currentSettings.tiktokFormatPreference || 'mp4';
  if (els.settingFacebookFormat) {
    els.settingFacebookFormat.value = currentSettings.facebookFormatPreference || 'mp4_hd';
  }
  els.settingFilename.value = currentSettings.filenameTemplate;
  els.settingFolder.value = currentSettings.downloadFolder;
  els.settingConcurrent.value = String(currentSettings.concurrentDownloads || 2);
  els.settingEmbedMeta.checked = currentSettings.embedMetadata !== false;
  els.settingEmbedCover.checked = currentSettings.embedCoverArt !== false;
  els.settingHideCovers.checked = Boolean(currentSettings.hideCoverPreviews);
  els.settingShowButtons.checked = currentSettings.showPageButtons !== false;

  if (els.quickEmbedCover) els.quickEmbedCover.checked = currentSettings.embedCoverArt !== false;

  // Update global header SFW cover button
  const hideCovers = Boolean(currentSettings.hideCoverPreviews);
  if (els.headerSfwBtn) {
    els.headerSfwBtn.classList.toggle('is-active', hideCovers);
    els.headerSfwBtn.setAttribute('aria-pressed', String(hideCovers));
    els.headerSfwBtn.title = hideCovers
      ? 'Thumbnails hidden (SFW mode ON) — click to show'
      : 'Hide cover thumbnails (SFW mode)';
  }
  if (els.sfwIconEye) els.sfwIconEye.classList.toggle('hidden', hideCovers);
  if (els.sfwIconEyeOff) els.sfwIconEyeOff.classList.toggle('hidden', !hideCovers);
  if (els.sfwBtnLabel) els.sfwBtnLabel.textContent = hideCovers ? 'SFW' : 'Covers';

  if (prevHide !== currentSettings.hideCoverPreviews) {
    rerenderActivePreview();
    renderQueueAndHistory();
  }
}

function renderSingleTrack(track) {
  els.trackArt.src = resolvePreviewArt(track.artworkUrl);
  els.trackArt.onerror = () => {
    els.trackArt.src = PLACEHOLDER_ART;
  };
  els.trackTitle.textContent = track.title || 'Untitled Track';
  els.trackArtist.textContent = track.artist || 'Unknown Artist';
  els.trackDuration.textContent = formatDuration(track.duration);
  els.trackGenre.textContent = track.genre ? `• ${track.genre}` : '';

  const badges = [{ label: 'SoundCloud', cls: 'badge--orange' }];
  const hasMp3 = track.transcodings?.some((t) => (t.mimeType || '').includes('mpeg'));
  const hasAac = track.transcodings?.some(
    (t) => (t.mimeType || '').includes('mp4') || (t.mimeType || '').includes('aac')
  );
  const allSnipped =
    track.transcodings?.length > 0 && track.transcodings.every((t) => t.snipped);

  if (track.downloadable) badges.push({ label: 'Original', cls: 'badge--green' });
  if (hasMp3) badges.push({ label: 'MP3', cls: '' });
  if (hasAac) badges.push({ label: 'AAC', cls: '' });
  if (allSnipped) badges.push({ label: '30s Preview (Go+)', cls: 'badge--amber' });

  els.trackBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    els.trackBadges.appendChild(span);
  }

  els.downloadArtworkBtn.disabled = !track.artworkUrl;
  showDownloadView('track');
}

function renderTikTokVideo(item) {
  els.tiktokArt.src = resolvePreviewArt(item.artworkUrl);
  els.tiktokArt.onerror = () => {
    els.tiktokArt.src = PLACEHOLDER_ART;
  };
  els.tiktokTitle.textContent = item.title || `TikTok ${item.id || ''}`;
  els.tiktokArtist.textContent = item.username
    ? `${item.artist} (@${item.username})`
    : item.artist || 'TikTok';
  els.tiktokDuration.textContent = item.duration ? formatDuration(item.duration) : 'Video';
  els.tiktokMusic.textContent = item.musicTitle ? `• ♪ ${item.musicTitle}` : '';

  const badges = [{ label: 'TikTok', cls: 'badge--tiktok' }];
  if (item.videoUrls?.length > 0) {
    badges.push({
      label: item.height >= 1080 ? 'MP4 1080p • No-WM' : 'MP4 • No-WM',
      cls: 'badge--green',
    });
  } else if (item.isSlideshow) {
    badges.push({ label: 'Photo Post', cls: 'badge--amber' });
  }
  if (item.audioUrls?.length > 0 || item.videoUrls?.length > 0) {
    badges.push({ label: 'MP3 Audio', cls: 'badge--cyan' });
  }

  els.tiktokBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    els.tiktokBadges.appendChild(span);
  }

  els.downloadTikTokMp4Btn.disabled = !(item.videoUrls?.length > 0);
  els.downloadTikTokMp3Btn.disabled = !(item.audioUrls?.length > 0 || item.videoUrls?.length > 0);
  els.downloadTikTokCoverBtn.disabled = !item.artworkUrl;
  showDownloadView('tiktok');
}

function renderFacebookVideo(item) {
  els.facebookArt.src = resolvePreviewArt(item.artworkUrl);
  els.facebookArt.onerror = () => {
    els.facebookArt.src = PLACEHOLDER_ART;
  };
  els.facebookTitle.textContent = item.title || `Facebook Video ${item.id || ''}`;
  els.facebookArtist.textContent = item.artist || 'Facebook';
  els.facebookDuration.textContent = item.duration ? formatDuration(item.duration) : 'Video';

  const hasProgHd = (item.hdUrls?.length || 0) > 0;
  const hasProgSd = (item.sdUrls?.length || 0) > 0;
  const hasDash = (item.dashVideoStreams?.length || 0) > 0;
  const hasDashAudio = (item.dashAudioStreams?.length || 0) > 0;
  const bestDash = item.dashVideoStreams?.[0] || null;
  const maxHeight = Math.max(item.height || 0, bestDash?.height || 0);

  const qualityText =
    maxHeight >= 1080
      ? `• ${maxHeight}p Full HD`
      : hasProgHd || maxHeight >= 720
      ? '• HD Ready'
      : hasProgSd
      ? '• SD MP4'
      : '';
  els.facebookQualityHint.textContent = qualityText;

  const badges = [{ label: 'Facebook', cls: 'badge--facebook' }];
  if (maxHeight >= 1080 && hasDashAudio) {
    badges.push({ label: `MP4 ${maxHeight}p HD`, cls: 'badge--green' });
  } else if (hasProgHd || (hasDash && hasDashAudio)) {
    badges.push({ label: 'MP4 HD', cls: 'badge--green' });
  } else if (hasProgSd) {
    badges.push({ label: 'MP4 SD', cls: 'badge--green' });
  }
  if (hasDashAudio || hasProgSd || hasProgHd) {
    badges.push({ label: 'MP3 Audio', cls: 'badge--cyan' });
  }

  els.facebookBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    els.facebookBadges.appendChild(span);
  }

  const hasAnyVideo = hasProgHd || hasProgSd || hasDash;
  const hasAnyAudio = hasDashAudio || hasProgSd || hasProgHd;
  els.downloadFacebookHdLabel.textContent =
    maxHeight >= 1080 && hasDashAudio
      ? `Save ${maxHeight}p`
      : hasProgHd || (hasDash && hasDashAudio)
      ? 'Save MP4 HD'
      : 'Save MP4';
  els.downloadFacebookHdBtn.disabled = !hasAnyVideo;
  els.downloadFacebookMp3Btn.disabled = !hasAnyAudio;
  els.downloadFacebookSdBtn.classList.toggle('hidden', !(hasProgSd && (hasProgHd || maxHeight >= 720)));
  els.downloadFacebookCoverBtn.disabled = !item.artworkUrl;
  showDownloadView('facebook');
}

function updateSelectedPlaylistCount() {
  const checkboxes = els.playlistTrackList.querySelectorAll('input[type="checkbox"]');
  const checked = Array.from(checkboxes).filter((cb) => cb.checked).length;
  els.selectedCount.textContent = String(checked);
  els.downloadPlaylistBtn.disabled = checked === 0;
  els.selectAllTracks.checked = checkboxes.length > 0 && checked === checkboxes.length;
}

function renderPlaylist(playlist) {
  els.playlistArt.src = resolvePreviewArt(playlist.artworkUrl);
  els.playlistArt.onerror = () => {
    els.playlistArt.src = PLACEHOLDER_ART;
  };
  els.playlistTitle.textContent = playlist.title || 'SoundCloud Playlist';
  els.playlistMeta.textContent = `${playlist.artist || 'SoundCloud'} • ${playlist.tracks.length} tracks`;

  els.playlistTrackList.innerHTML = '';
  playlist.tracks.forEach((track, index) => {
    const row = document.createElement('label');
    row.className = 'track-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.dataset.index = String(index);
    cb.addEventListener('change', updateSelectedPlaylistCount);

    const info = document.createElement('div');
    info.className = 'track-row__info';

    const titleEl = document.createElement('div');
    titleEl.className = 'track-row__title';
    titleEl.textContent = `${index + 1}. ${track.title}`;

    const artistEl = document.createElement('div');
    artistEl.className = 'track-row__artist';
    artistEl.textContent = track.artist;

    info.appendChild(titleEl);
    info.appendChild(artistEl);

    const dur = document.createElement('span');
    dur.className = 'track-row__dur';
    dur.textContent = formatDuration(track.duration);

    row.appendChild(cb);
    row.appendChild(info);
    row.appendChild(dur);
    els.playlistTrackList.appendChild(row);
  });

  updateSelectedPlaylistCount();
  showDownloadView('playlist');
}

async function resolveAndRenderUrl(url, label = 'Inspecting link...', extra = {}) {
  currentResolved = null;
  els.loadingText.textContent = label;
  showDownloadView('loading');
  els.resolveBtn.disabled = true;

  const res = await sendMessage({
    type: 'RESOLVE_URL',
    url,
    fallbackVideoUrl: extra.fallbackVideoUrl || '',
    domMeta: extra.domMeta || null,
    tabId: extra.tabId,
  });
  els.resolveBtn.disabled = false;

  if (!res.ok || !res.resolved) {
    showDownloadView('empty');
    showBanner(res.error || 'Could not resolve this URL.', 'error', 9000);
    return;
  }

  currentResolved = res.resolved;
  if (res.resolved.kind === 'tiktok_video') {
    renderTikTokVideo(res.resolved.track);
  } else if (res.resolved.kind === 'facebook_video') {
    renderFacebookVideo(res.resolved.track);
  } else if (res.resolved.kind === 'track') {
    renderSingleTrack(res.resolved.track);
  } else if (res.resolved.kind === 'playlist') {
    renderPlaylist(res.resolved);
  } else {
    showDownloadView('empty');
  }
}

function renderQueueAndHistory() {
  const activeCount = queueState.filter(
    (j) => j.status === 'queued' || j.status === 'resolving' || j.status === 'downloading'
  ).length;

  els.activeCountBadge.textContent = String(activeCount);
  els.activeCountBadge.classList.toggle('hidden', activeCount === 0);

  const seenIds = new Set();
  const combined = [];
  for (const job of queueState) {
    seenIds.add(job.id);
    combined.push(job);
  }
  for (const h of historyState) {
    if (seenIds.has(h.id)) continue;
    combined.push({
      id: h.id,
      platform: h.platform || 'soundcloud',
      track: {
        title: h.title,
        artist: h.artist,
        artworkUrl: h.artworkUrl,
        permalinkUrl: h.permalinkUrl,
      },
      status: 'completed',
      progress: 100,
      size: h.size,
      formatLabel: h.formatLabel,
      filename: h.filename,
      chromeDownloadId: h.chromeDownloadId,
      snipped: h.snipped,
    });
  }

  els.queueList.innerHTML = '';
  els.queueEmpty.classList.toggle('hidden', combined.length > 0);

  const clearableCount = combined.filter(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled'
  ).length;
  els.clearHistoryBtn.classList.toggle('hidden', clearableCount === 0);

  if (els.queueSummary) {
    const savedCount = combined.filter((j) => j.status === 'completed').length;
    if (activeCount > 0 && savedCount > 0) {
      els.queueSummary.textContent = `${activeCount} active • ${savedCount} saved`;
    } else if (activeCount > 0) {
      els.queueSummary.textContent = `${activeCount} active`;
    } else if (savedCount > 0) {
      els.queueSummary.textContent = `${savedCount} saved`;
    } else {
      els.queueSummary.textContent = 'Recent Saves';
    }
  }

  for (const job of combined) {
    const item = document.createElement('div');
    item.className = 'job-item';

    const top = document.createElement('div');
    top.className = 'job-item__top';

    const art = document.createElement('img');
    art.className = 'job-item__art';
    art.src = resolvePreviewArt(job.track?.artworkUrl);
    art.onerror = () => {
      art.src = PLACEHOLDER_ART;
    };

    const info = document.createElement('div');
    info.className = 'job-item__info';

    const title = document.createElement('div');
    title.className = 'job-item__title';
    title.textContent = job.track?.title || 'Media Download';

    const sub = document.createElement('div');
    sub.className = 'job-item__sub';

    const statusLabel =
      job.status === 'downloading'
        ? job.stage === 'converting'
          ? `Converting to MP3 ${job.progress || 0}%`
          : job.stage === 'muxing'
          ? `Muxing HD MP4 ${job.progress || 0}%`
          : `Downloading ${job.progress || 0}%`
        : job.status === 'resolving'
        ? 'Resolving...'
        : job.status === 'queued'
        ? 'Queued'
        : job.status === 'completed'
        ? `Saved${job.size ? ` • ${formatBytes(job.size)}` : ''}`
        : job.status === 'cancelled'
        ? 'Cancelled'
        : 'Failed';

    const platTag =
      job.platform === 'tiktok' ? 'TikTok' : job.platform === 'facebook' ? 'FB' : 'SC';
    const metaParts = [platTag, job.track?.artist || '', statusLabel];
    if (job.formatLabel) metaParts.push(job.formatLabel);
    if (job.snipped) metaParts.push('30s Preview');
    sub.textContent = metaParts.filter(Boolean).join(' • ');

    info.appendChild(title);
    info.appendChild(sub);

    const actions = document.createElement('div');
    actions.className = 'job-item__actions';

    if (job.status === 'queued' || job.status === 'resolving' || job.status === 'downloading') {
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'mini-btn';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => {
        sendMessage({ type: 'CANCEL_DOWNLOAD', jobId: job.id });
      });
      actions.appendChild(cancelBtn);
    } else if (job.status === 'completed' && job.chromeDownloadId) {
      const folderBtn = document.createElement('button');
      folderBtn.className = 'mini-btn';
      folderBtn.textContent = 'Folder';
      folderBtn.addEventListener('click', () => {
        sendMessage({ type: 'SHOW_IN_FOLDER', chromeDownloadId: job.chromeDownloadId });
      });
      actions.appendChild(folderBtn);
    } else if (job.status === 'failed' || job.status === 'cancelled') {
      const retryBtn = document.createElement('button');
      retryBtn.className = 'mini-btn';
      retryBtn.textContent = 'Retry';
      retryBtn.addEventListener('click', () => {
        sendMessage({ type: 'RETRY_DOWNLOAD', jobId: job.id });
      });
      actions.appendChild(retryBtn);
    }

    top.appendChild(art);
    top.appendChild(info);
    top.appendChild(actions);
    item.appendChild(top);

    if (job.status === 'downloading' || job.status === 'resolving') {
      const trackBar = document.createElement('div');
      trackBar.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${Math.max(4, Math.min(100, job.progress || 4))}%`;
      trackBar.appendChild(fill);
      item.appendChild(trackBar);
    }

    if (job.status === 'failed' && job.error) {
      const errEl = document.createElement('div');
      errEl.className = 'job-item__error';
      errEl.textContent = job.error;
      item.appendChild(errEl);
    }

    els.queueList.appendChild(item);
  }
}

async function detectActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs[0];
  if (!tab || !tab.url) {
    showDownloadView('empty');
    return;
  }

  const platform = detectPlatform(tab.url);
  if (!platform) {
    showDownloadView('empty');
    return;
  }

  // TikTok tab detection (works on both single video pages AND For You / Following feed!)
  if (platform === 'tiktok') {
    try {
      const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
      if (ctx?.cachedItem) {
        currentResolved = { kind: 'tiktok_video', track: ctx.cachedItem };
        els.urlInput.value = ctx.cachedItem.permalinkUrl || tab.url;
        els.clearUrlBtn.classList.remove('hidden');
        renderTikTokVideo(ctx.cachedItem);
        return;
      }
      if (ctx?.activeVideoUrl || ctx?.fallbackVideoUrl) {
        const target = ctx.activeVideoUrl || tab.url;
        els.urlInput.value = target;
        els.clearUrlBtn.classList.remove('hidden');
        await resolveAndRenderUrl(target, 'Loading TikTok video...', {
          fallbackVideoUrl: ctx.fallbackVideoUrl || '',
          domMeta: ctx.domMeta || null,
          tabId: tab.id,
        });
        return;
      }
    } catch {
      // Fall back to resolving tab.url directly
    }

    if (/\/(?:video|photo)\/\d+/.test(tab.url)) {
      els.urlInput.value = tab.url;
      els.clearUrlBtn.classList.remove('hidden');
      await resolveAndRenderUrl(tab.url, 'Loading TikTok video...', { tabId: tab.id });
      return;
    }

    showDownloadView('empty');
    els.emptyTitle.textContent = 'Play or open a TikTok video';
    els.emptyDesc.textContent =
      'Scroll to any TikTok video, click the MP4 / MP3 buttons on the video, or paste a TikTok link above.';
    return;
  }

  // Facebook tab detection (works on Feed, Watch, Reels, Groups & single video pages!)
  if (platform === 'facebook') {
    try {
      const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
      const cachedHasH264 = Boolean(
        ctx?.cachedItem &&
          ((ctx.cachedItem.hdUrls?.length || 0) > 0 ||
            (ctx.cachedItem.sdUrls?.length || 0) > 0 ||
            ctx.cachedItem.dashVideoStreams?.some((s) => s.isAvcMp4 === true))
      );
      if (cachedHasH264) {
        currentResolved = { kind: 'facebook_video', track: ctx.cachedItem };
        els.urlInput.value = ctx.cachedItem.permalinkUrl || tab.url;
        els.clearUrlBtn.classList.remove('hidden');
        renderFacebookVideo(ctx.cachedItem);
        return;
      }
      if (ctx?.activeVideoUrl || ctx?.fallbackVideoUrl) {
        const target = ctx.activeVideoUrl || tab.url;
        els.urlInput.value = target;
        els.clearUrlBtn.classList.remove('hidden');
        await resolveAndRenderUrl(target, 'Loading Facebook video...', {
          fallbackVideoUrl: ctx.fallbackVideoUrl || '',
          domMeta: ctx.domMeta || null,
          tabId: tab.id,
        });
        return;
      }
    } catch {
      // Fall back to resolving tab.url directly
    }

    if (
      /\/(?:reels?|videos|share\/[rv])\//i.test(tab.url) ||
      /[?&]v=\d{6,22}/.test(tab.url) ||
      /fb\.watch\//i.test(tab.url)
    ) {
      els.urlInput.value = tab.url;
      els.clearUrlBtn.classList.remove('hidden');
      await resolveAndRenderUrl(tab.url, 'Loading Facebook video...', { tabId: tab.id });
      return;
    }

    showDownloadView('empty');
    els.emptyTitle.textContent = 'Play or open a Facebook video';
    els.emptyDesc.textContent =
      'Scroll to any Facebook video/Reel, click the MP4 / MP3 buttons on the video, or paste a Facebook link above.';
    return;
  }

  // SoundCloud tab detection
  const genericRoots = new Set([
    'discover',
    'feed',
    'stream',
    'library',
    'you',
    'search',
    'charts',
    'stations',
    'upload',
    'messages',
    'notifications',
    'settings',
  ]);
  const tabPath = new URL(tab.url).pathname.split('/').filter(Boolean);
  const isGenericPage =
    tabPath.length < 2 || genericRoots.has((tabPath[0] || '').toLowerCase());

  let playingTrackUrl = '';
  let playingTrackTitle = '';

  try {
    const ctx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
    if (ctx?.playingTrackUrl) {
      playingTrackUrl = ctx.playingTrackUrl;
      playingTrackTitle = ctx.playingTrackTitle || '';
    }
  } catch {
    // Content script may need a page refresh after extension reload; fall back to webRequest tracker below
  }

  if (isGenericPage) {
    // 1. Live playing track detected directly from SoundCloud DOM / Playbar
    if (playingTrackUrl) {
      els.urlInput.value = playingTrackUrl;
      els.clearUrlBtn.classList.remove('hidden');
      await resolveAndRenderUrl(
        playingTrackUrl,
        `Loading playing track${playingTrackTitle ? `: ${playingTrackTitle}` : ''}...`
      );
      return;
    }

    // 2. Fallback: track ID passively captured by background webRequest when SoundCloud started playing
    const lastPlayed = await sendMessage({ type: 'GET_LAST_PLAYED_SC', tabId: tab.id });
    if (lastPlayed?.ok && lastPlayed.trackId) {
      currentResolved = null;
      els.loadingText.textContent = 'Loading currently playing track...';
      showDownloadView('loading');
      const res = await sendMessage({ type: 'RESOLVE_TRACK_ID', trackId: lastPlayed.trackId });
      if (res?.ok && res.resolved?.kind === 'track') {
        currentResolved = res.resolved;
        els.urlInput.value = res.resolved.track.permalinkUrl || '';
        els.clearUrlBtn.classList.toggle('hidden', !els.urlInput.value);
        renderSingleTrack(res.resolved.track);
        return;
      }
    }

    showDownloadView('empty');
    els.emptyTitle.textContent = 'Play or open a SoundCloud track';
    els.emptyDesc.textContent =
      'Play any song on SoundCloud (or F5 the tab once after reloading the extension) to auto-detect it here.';
    return;
  }

  els.urlInput.value = tab.url;
  els.clearUrlBtn.classList.remove('hidden');
  await resolveAndRenderUrl(tab.url, 'Loading SoundCloud page...');
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.urlInput.addEventListener('input', () => {
  els.clearUrlBtn.classList.toggle('hidden', !els.urlInput.value.trim());
});

els.clearUrlBtn.addEventListener('click', () => {
  els.urlInput.value = '';
  els.clearUrlBtn.classList.add('hidden');
  els.urlInput.focus();
});

els.urlForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = els.urlInput.value.trim();
  if (!raw) return;
  if (!isSupportedUrl(raw)) {
    showBanner('Enter a valid SoundCloud, TikTok, or Facebook URL.', 'error');
    return;
  }
  const plat = detectPlatform(raw);
  const label =
    plat === 'tiktok'
      ? 'Inspecting TikTok video...'
      : plat === 'facebook'
      ? 'Inspecting Facebook video...'
      : 'Inspecting SoundCloud link...';
  await resolveAndRenderUrl(raw, label);
});

els.formatSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const fmt = btn.dataset.format;
    setFormatSegment(fmt);
    saveSettingsPatch({ formatPreference: fmt });
  });
});

// SoundCloud Single Track actions
els.downloadTrackBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'track') return;
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track: currentResolved.track,
    formatOverride: selectedFormatOverride,
  });
  if (!res.ok) {
    showBanner(res.error || 'Failed to enqueue download.', 'error');
    return;
  }
  showBanner(`Downloading "${currentResolved.track.title}"...`, 'success', 2500);
  switchTab('queue');
});

els.downloadArtworkBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'track') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: currentResolved.track,
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download artwork.', 'error');
  } else {
    showBanner('High-resolution cover artwork saved!', 'success');
  }
});

// TikTok Video actions (MP4 / MP3 / Cover)
async function enqueueTikTokFormat(fmt) {
  if (!currentResolved || currentResolved.kind !== 'tiktok_video') return;
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track: currentResolved.track,
    formatOverride: fmt,
  });
  if (!res.ok) {
    showBanner(res.error || `Failed to start TikTok ${fmt.toUpperCase()} download.`, 'error');
    return;
  }
  showBanner(`Downloading TikTok ${fmt.toUpperCase()}...`, 'success', 2500);
  switchTab('queue');
}

els.downloadTikTokMp4Btn.addEventListener('click', () => enqueueTikTokFormat('mp4'));
els.downloadTikTokMp3Btn.addEventListener('click', () => enqueueTikTokFormat('mp3'));
els.downloadTikTokCoverBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'tiktok_video') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: currentResolved.track,
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download TikTok cover.', 'error');
  } else {
    showBanner('TikTok cover thumbnail saved!', 'success');
  }
});

// Facebook Video actions (MP4 HD / MP4 SD / MP3 / Thumbnail)
async function enqueueFacebookFormat(fmt) {
  if (!currentResolved || currentResolved.kind !== 'facebook_video') return;
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track: currentResolved.track,
    formatOverride: fmt,
  });
  if (!res.ok) {
    showBanner(res.error || `Failed to start Facebook ${fmt.toUpperCase()} download.`, 'error');
    return;
  }
  const label = fmt === 'mp3' ? 'MP3' : fmt === 'mp4_sd' ? 'SD MP4' : 'HD MP4';
  showBanner(`Downloading Facebook ${label}...`, 'success', 2500);
  switchTab('queue');
}

els.downloadFacebookHdBtn.addEventListener('click', () => enqueueFacebookFormat('mp4_hd'));
els.downloadFacebookSdBtn.addEventListener('click', () => enqueueFacebookFormat('mp4_sd'));
els.downloadFacebookMp3Btn.addEventListener('click', () => enqueueFacebookFormat('mp3'));
els.downloadFacebookCoverBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'facebook_video') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: currentResolved.track,
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download Facebook thumbnail.', 'error');
  } else {
    showBanner('Facebook thumbnail saved!', 'success');
  }
});

// SoundCloud Playlist actions
els.selectAllTracks.addEventListener('change', () => {
  const checked = els.selectAllTracks.checked;
  els.playlistTrackList
    .querySelectorAll('input[type="checkbox"]')
    .forEach((cb) => (cb.checked = checked));
  updateSelectedPlaylistCount();
});

els.downloadPlaylistBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'playlist') return;
  const selectedIndices = Array.from(
    els.playlistTrackList.querySelectorAll('input[type="checkbox"]:checked')
  ).map((cb) => Number(cb.dataset.index));

  const tracks = selectedIndices
    .map((idx) => currentResolved.tracks[idx])
    .filter(Boolean);

  if (tracks.length === 0) return;

  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    tracks,
    formatOverride: selectedFormatOverride,
  });
  if (!res.ok) {
    showBanner(res.error || 'Failed to queue playlist.', 'error');
    return;
  }
  showBanner(`Queued ${tracks.length} tracks for download!`, 'success', 3000);
  switchTab('queue');
});

els.clearHistoryBtn.addEventListener('click', async () => {
  await sendMessage({ type: 'CLEAR_HISTORY' });
  historyState = [];
  renderQueueAndHistory();
});

els.refreshClientIdBtn.addEventListener('click', async () => {
  els.refreshClientIdBtn.disabled = true;
  els.refreshClientIdBtn.textContent = '...';
  const res = await sendMessage({ type: 'REFRESH_CLIENT_ID' });
  els.refreshClientIdBtn.disabled = false;
  els.refreshClientIdBtn.textContent = 'Refresh';
  if (res.ok) {
    showBanner('SoundCloud client_id refreshed successfully!', 'success');
    const state = await sendMessage({ type: 'GET_STATE' });
    if (state.ok) renderAuthStatus(state.authStatus);
  } else {
    showBanner(res.error || 'Failed to refresh client_id.', 'error');
  }
});

// Settings auto-save
async function saveSettingsPatch(patch) {
  const res = await sendMessage({ type: 'UPDATE_SETTINGS', settings: patch });
  if (res.ok && res.settings) {
    applySettingsToUi(res.settings);
  }
}

els.settingFormat.addEventListener('change', () => {
  saveSettingsPatch({ formatPreference: els.settingFormat.value });
});
els.settingTikTokFormat.addEventListener('change', () => {
  saveSettingsPatch({ tiktokFormatPreference: els.settingTikTokFormat.value });
});
els.settingFacebookFormat?.addEventListener('change', () => {
  saveSettingsPatch({ facebookFormatPreference: els.settingFacebookFormat.value });
});
els.settingFilename.addEventListener('change', () => {
  saveSettingsPatch({ filenameTemplate: els.settingFilename.value });
});
els.settingFolder.addEventListener('change', () => {
  saveSettingsPatch({ downloadFolder: els.settingFolder.value.trim() });
});
els.settingConcurrent.addEventListener('change', () => {
  saveSettingsPatch({ concurrentDownloads: Number(els.settingConcurrent.value) || 2 });
});
els.settingEmbedMeta.addEventListener('change', () => {
  saveSettingsPatch({ embedMetadata: els.settingEmbedMeta.checked });
});
els.settingEmbedCover.addEventListener('change', () => {
  saveSettingsPatch({ embedCoverArt: els.settingEmbedCover.checked });
});
els.settingHideCovers.addEventListener('change', () => {
  saveSettingsPatch({ hideCoverPreviews: els.settingHideCovers.checked });
});
els.quickEmbedCover.addEventListener('change', () => {
  saveSettingsPatch({ embedCoverArt: els.quickEmbedCover.checked });
});
els.headerSfwBtn.addEventListener('click', () => {
  saveSettingsPatch({ hideCoverPreviews: !currentSettings.hideCoverPreviews });
});
els.settingShowButtons.addEventListener('change', () => {
  saveSettingsPatch({ showPageButtons: els.settingShowButtons.checked });
});

// Live queue updates
chrome.runtime.onMessage.addListener((message) => {
  if (!message) return;
  if (message.type === 'QUEUE_UPDATED') {
    queueState = Array.isArray(message.queue) ? message.queue : [];
    renderQueueAndHistory();
  }
});

// Bootstrap popup
(async function init() {
  const state = await sendMessage({ type: 'GET_STATE' });
  if (state.ok) {
    applySettingsToUi(state.settings);
    queueState = Array.isArray(state.queue) ? state.queue : [];
    historyState = Array.isArray(state.history) ? state.history : [];
    renderAuthStatus(state.authStatus);
    renderQueueAndHistory();
  }
  await detectActiveTab();
})();
