// Popup UI controller for SoundCloud & TikTok Downloader Pro

import {
  DEFAULT_SETTINGS,
  detectPlatform,
  extractSupportedUrlsFromText,
  formatBytes,
  formatDuration,
  isSupportedUrl,
  stripHashtagsFromTitle,
} from '../lib/utils.js';

const PLACEHOLDER_ART = '../icons/icon128.png';

let currentSettings = { ...DEFAULT_SETTINGS };
let currentResolved = null;
let selectedFormatOverride = 'mp3';
let queueState = [];
let historyState = [];
let renameBaseline = { title: '', artist: '' };
let historyPlatformFilter = 'all';
let historySearchQuery = '';
let activeDetectedPlatform = null;
let currentSettingsSubTab = 'general';
let latestUpdateInfo = null;
let appVersion = '';

// DOM References
const els = {
  appRoot: document.getElementById('appRoot'),
  platformPill: document.getElementById('platformPill'),
  platformDot: document.getElementById('platformDot'),
  platformText: document.getElementById('platformText'),
  authStatusDot: document.getElementById('authStatusDot'),
  authStatusText: document.getElementById('authStatusText'),
  headerSfwBtn: document.getElementById('headerSfwBtn'),
  sfwIconEye: document.getElementById('sfwIconEye'),
  sfwIconEyeOff: document.getElementById('sfwIconEyeOff'),
  sfwBtnLabel: document.getElementById('sfwBtnLabel'),
  apiStatusDetail: document.getElementById('apiStatusDetail'),
  activeCountBadge: document.getElementById('activeCountBadge'),
  statusBanner: document.getElementById('statusBanner'),
  updateBanner: document.getElementById('updateBanner'),
  updateBannerTitle: document.getElementById('updateBannerTitle'),
  updateBannerDesc: document.getElementById('updateBannerDesc'),
  updateDownloadBtn: document.getElementById('updateDownloadBtn'),
  updateDismissBtn: document.getElementById('updateDismissBtn'),

  urlForm: document.getElementById('urlForm'),
  urlInput: document.getElementById('urlInput'),
  clearUrlBtn: document.getElementById('clearUrlBtn'),
  resolveBtn: document.getElementById('resolveBtn'),
  batchToggleBtn: document.getElementById('batchToggleBtn'),
  batchCard: document.getElementById('batchCard'),
  batchTextarea: document.getElementById('batchTextarea'),
  batchCountLabel: document.getElementById('batchCountLabel'),
  batchFormatSelect: document.getElementById('batchFormatSelect'),
  batchEnqueueBtn: document.getElementById('batchEnqueueBtn'),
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
  downloadTikTokMp4Label: document.getElementById('downloadTikTokMp4Label'),
  downloadTikTokMp3Btn: document.getElementById('downloadTikTokMp3Btn'),
  downloadTikTokZipBtn: document.getElementById('downloadTikTokZipBtn'),
  downloadTikTokCoverBtn: document.getElementById('downloadTikTokCoverBtn'),
  tiktokSlideshowBox: document.getElementById('tiktokSlideshowBox'),
  tiktokSlideshowTitle: document.getElementById('tiktokSlideshowTitle'),
  tiktokSlideshowGrid: document.getElementById('tiktokSlideshowGrid'),

  // Quick Rename Bar
  quickRenameBar: document.getElementById('quickRenameBar'),
  renameToggleBtn: document.getElementById('renameToggleBtn'),
  renamePreviewText: document.getElementById('renamePreviewText'),
  renameChevron: document.getElementById('renameChevron'),
  renameBody: document.getElementById('renameBody'),
  renameTitleInput: document.getElementById('renameTitleInput'),
  renameArtistInput: document.getElementById('renameArtistInput'),
  stripHashtagsNowBtn: document.getElementById('stripHashtagsNowBtn'),
  resetRenameBtn: document.getElementById('resetRenameBtn'),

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

  // YouTube video card
  youtubeCard: document.getElementById('youtubeCard'),
  youtubeArt: document.getElementById('youtubeArt'),
  youtubeBadges: document.getElementById('youtubeBadges'),
  youtubeTitle: document.getElementById('youtubeTitle'),
  youtubeArtist: document.getElementById('youtubeArtist'),
  youtubeDuration: document.getElementById('youtubeDuration'),
  youtubeQualityHint: document.getElementById('youtubeQualityHint'),
  ytQualitySelect: document.getElementById('ytQualitySelect'),
  ytQualityChips: document.getElementById('ytQualityChips'),
  ytSelectedSizeHint: document.getElementById('ytSelectedSizeHint'),
  downloadYouTubeMp4Btn: document.getElementById('downloadYouTubeMp4Btn'),
  downloadYouTubeMp4Label: document.getElementById('downloadYouTubeMp4Label'),
  downloadYouTubeMp3Btn: document.getElementById('downloadYouTubeMp3Btn'),
  downloadYouTubeM4aBtn: document.getElementById('downloadYouTubeM4aBtn'),
  downloadYouTubeCoverBtn: document.getElementById('downloadYouTubeCoverBtn'),
  toggleYouTubeSubBtn: document.getElementById('toggleYouTubeSubBtn'),
  toggleYouTubeSubLabel: document.getElementById('toggleYouTubeSubLabel'),
  youtubeSubtitleRow: document.getElementById('youtubeSubtitleRow'),
  ytSubtitleSelect: document.getElementById('ytSubtitleSelect'),
  downloadYouTubeSrtBtn: document.getElementById('downloadYouTubeSrtBtn'),
  downloadYouTubeTxtBtn: document.getElementById('downloadYouTubeTxtBtn'),
  ytQuickHideAdsBtn: document.getElementById('ytQuickHideAdsBtn'),
  ytQuickAutoHdBtn: document.getElementById('ytQuickAutoHdBtn'),
  ytQuickKeepPlayingBtn: document.getElementById('ytQuickKeepPlayingBtn'),

  // SoundCloud playlist
  playlistCard: document.getElementById('playlistCard'),
  playlistArt: document.getElementById('playlistArt'),
  playlistTitle: document.getElementById('playlistTitle'),
  playlistMeta: document.getElementById('playlistMeta'),
  selectAllTracks: document.getElementById('selectAllTracks'),
  selectedCount: document.getElementById('selectedCount'),
  skipSavedTracksBtn: document.getElementById('skipSavedTracksBtn'),
  downloadPlaylistBtn: document.getElementById('downloadPlaylistBtn'),
  playlistTrackList: document.getElementById('playlistTrackList'),

  // Queue & History
  queueSummary: document.getElementById('queueSummary'),
  queueList: document.getElementById('queueList'),
  queueEmpty: document.getElementById('queueEmpty'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),
  historyPlatformFilters: document.getElementById('historyPlatformFilters'),
  historySearchInput: document.getElementById('historySearchInput'),

  // Settings
  refreshClientIdBtn: document.getElementById('refreshClientIdBtn'),
  openShortcutsBtn: document.getElementById('openShortcutsBtn'),
  appVersionLabel: document.getElementById('appVersionLabel'),
  updateStatusDetail: document.getElementById('updateStatusDetail'),
  checkUpdatesBtn: document.getElementById('checkUpdatesBtn'),
  reloadExtBtn: document.getElementById('reloadExtBtn'),
  settingYouTubeFormat: document.getElementById('settingYouTubeFormat'),
  settingFormat: document.getElementById('settingFormat'),
  settingTikTokFormat: document.getElementById('settingTikTokFormat'),
  settingFacebookFormat: document.getElementById('settingFacebookFormat'),
  settingFilename: document.getElementById('settingFilename'),
  settingFolder: document.getElementById('settingFolder'),
  settingConcurrent: document.getElementById('settingConcurrent'),
  settingEmbedMeta: document.getElementById('settingEmbedMeta'),
  settingEmbedCover: document.getElementById('settingEmbedCover'),
  settingStripHashtags: document.getElementById('settingStripHashtags'),
  settingHideCovers: document.getElementById('settingHideCovers'),
  settingShowButtons: document.getElementById('settingShowButtons'),
  settingYtEnhancer: document.getElementById('settingYtEnhancer'),
  settingYtHideAds: document.getElementById('settingYtHideAds'),
  settingYtAutoQuality: document.getElementById('settingYtAutoQuality'),
  settingYtAutoKeepPlaying: document.getElementById('settingYtAutoKeepPlaying'),
  settingYtRememberSpeed: document.getElementById('settingYtRememberSpeed'),
  settingYtHideShorts: document.getElementById('settingYtHideShorts'),
  settingYtRedirectShorts: document.getElementById('settingYtRedirectShorts'),
  settingsSubTabs: document.getElementById('settingsSubTabs'),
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

function switchSettingsSubTab(tabName) {
  const valid = new Set(['general', 'youtube', 'soundcloud', 'tiktok', 'facebook']);
  const next = valid.has(tabName) ? tabName : 'general';
  currentSettingsSubTab = next;
  document.querySelectorAll('.settings-subtab').forEach((btn) => {
    const active = btn.dataset.settingsTab === next;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.settings-pane').forEach((pane) => {
    pane.classList.toggle('is-active', pane.id === `settings-pane-${next}`);
  });
}

function updateHeaderPlatformPill(platform) {
  if (!els.platformText || !els.platformPill) return;
  const labels = {
    youtube: 'YouTube',
    soundcloud: 'SoundCloud',
    tiktok: 'TikTok',
    facebook: 'Facebook',
  };
  els.platformText.textContent = labels[platform] || '4 Sites';
  els.platformPill.title = labels[platform]
    ? `Active platform: ${labels[platform]}`
    : 'Supports YouTube, SoundCloud, TikTok & Facebook';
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
  if (tabName === 'settings') {
    switchSettingsSubTab(activeDetectedPlatform || currentSettingsSubTab || 'general');
  }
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
  els.youtubeCard?.classList.toggle('hidden', view !== 'youtube');
  els.playlistCard.classList.toggle('hidden', view !== 'playlist');
  // Show SoundCloud format & MP3 cover controls ONLY when viewing SoundCloud content
  if (els.scControls) {
    els.scControls.classList.toggle('hidden', view !== 'track' && view !== 'playlist');
  }
  // Show Quick Rename bar on single-item preview cards
  if (els.quickRenameBar) {
    const showRename = view === 'track' || view === 'tiktok' || view === 'facebook' || view === 'youtube';
    els.quickRenameBar.classList.toggle('hidden', !showRename);
  }
  // Adaptive ambient glow & header pill matching the active platform
  const platAttr =
    view === 'youtube'
      ? 'youtube'
      : view === 'tiktok'
      ? 'tiktok'
      : view === 'facebook'
      ? 'facebook'
      : view === 'track' || view === 'playlist'
      ? 'soundcloud'
      : activeDetectedPlatform || 'default';
  if (view === 'youtube' || view === 'tiktok' || view === 'facebook') {
    activeDetectedPlatform = view;
  } else if (view === 'track' || view === 'playlist') {
    activeDetectedPlatform = 'soundcloud';
  }
  if (els.appRoot) {
    els.appRoot.dataset.platform = platAttr;
  }
  updateHeaderPlatformPill(platAttr === 'default' ? null : platAttr);
}

function normalizeUrlKey(url) {
  return String(url || '').trim().split('#')[0].split('?')[0].replace(/\/+$/, '').toLowerCase();
}

function findSavedHistoryEntries(item) {
  if (!item || !historyState.length) return [];
  const itemId = item.id ? String(item.id) : '';
  const itemUrl = normalizeUrlKey(item.permalinkUrl);
  const itemPlat = item.platform || '';

  return historyState.filter((h) => {
    if (itemId && h.trackId && String(h.trackId) === itemId && (!itemPlat || !h.platform || h.platform === itemPlat)) {
      return true;
    }
    if (itemUrl && h.permalinkUrl && normalizeUrlKey(h.permalinkUrl) === itemUrl) {
      return true;
    }
    return false;
  });
}

function buildSavedBadge(item) {
  const hits = findSavedHistoryEntries(item);
  if (hits.length === 0) return null;
  const fmts = Array.from(
    new Set(hits.map((h) => (h.formatLabel || h.formatKey || '').toUpperCase()).filter(Boolean))
  ).slice(0, 3);
  return {
    label: fmts.length ? `✓ Saved (${fmts.join(', ')})` : '✓ Saved',
    cls: 'badge--saved',
    title: `Already saved in History (${hits[0].filename || fmts.join(', ')})`,
  };
}

function updateRenameActionButtons() {
  if (!els.renameTitleInput || !els.renameArtistInput) return;
  const curTitle = els.renameTitleInput.value;
  const curArtist = els.renameArtistInput.value;
  const hasHashtag = /#[\p{L}\p{N}_-]+/u.test(curTitle);
  const isModified = curTitle !== renameBaseline.title || curArtist !== renameBaseline.artist;
  els.stripHashtagsNowBtn?.classList.toggle('hidden', !hasHashtag);
  els.resetRenameBtn?.classList.toggle('hidden', !isModified);
  if (els.renamePreviewText) {
    els.renamePreviewText.textContent = curTitle.trim() || 'Edit filename & tags';
  }
}

function setRenameDrawerOpen(open) {
  if (!els.renameBody || !els.renameToggleBtn || !els.renameChevron) return;
  els.renameBody.classList.toggle('hidden', !open);
  els.renameToggleBtn.setAttribute('aria-expanded', String(open));
  els.renameChevron.textContent = open ? 'Done' : 'Edit';
}

function populateQuickRename(track) {
  if (!els.renameTitleInput || !els.renameArtistInput || !track) return;
  const rawTitle = track.title || '';
  const suggestedTitle =
    currentSettings.stripHashtags !== false ? stripHashtagsFromTitle(rawTitle) || rawTitle : rawTitle;
  const artist = track.artist || '';
  renameBaseline = { title: rawTitle, artist };
  els.renameTitleInput.value = suggestedTitle;
  els.renameArtistInput.value = artist;
  setRenameDrawerOpen(false);
  updateRenameActionButtons();
}

function getTrackWithRenameOverrides(track) {
  if (!track) return track;
  const editedTitle = els.renameTitleInput?.value?.trim();
  const editedArtist = els.renameArtistInput?.value?.trim();
  return {
    ...track,
    title: editedTitle || track.title,
    artist: editedArtist || track.artist,
    customFilenameTitle: Boolean(editedTitle),
  };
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
  else if (currentResolved.kind === 'youtube_video') renderYouTubeVideo(currentResolved.track);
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
  if (els.settingYouTubeFormat) {
    els.settingYouTubeFormat.value = currentSettings.youtubeFormatPreference || 'mp4_1080';
  }
  els.settingFilename.value = currentSettings.filenameTemplate;
  els.settingFolder.value = currentSettings.downloadFolder;
  els.settingConcurrent.value = String(currentSettings.concurrentDownloads || 2);
  els.settingEmbedMeta.checked = currentSettings.embedMetadata !== false;
  els.settingEmbedCover.checked = currentSettings.embedCoverArt !== false;
  if (els.settingStripHashtags) {
    els.settingStripHashtags.checked = currentSettings.stripHashtags !== false;
  }
  els.settingHideCovers.checked = Boolean(currentSettings.hideCoverPreviews);
  els.settingShowButtons.checked = currentSettings.showPageButtons !== false;
  if (els.settingYtEnhancer) els.settingYtEnhancer.checked = currentSettings.ytEnhancerEnabled !== false;
  if (els.settingYtHideAds) els.settingYtHideAds.checked = currentSettings.ytHideAds !== false;
  if (els.settingYtAutoQuality) els.settingYtAutoQuality.checked = currentSettings.ytAutoMaxQuality !== false;
  if (els.settingYtAutoKeepPlaying) els.settingYtAutoKeepPlaying.checked = currentSettings.ytAutoKeepPlaying !== false;
  if (els.settingYtRememberSpeed) els.settingYtRememberSpeed.checked = Boolean(currentSettings.ytRememberSpeed);
  if (els.settingYtHideShorts) els.settingYtHideShorts.checked = Boolean(currentSettings.ytHideShorts);
  if (els.settingYtRedirectShorts) els.settingYtRedirectShorts.checked = Boolean(currentSettings.ytRedirectShorts);

  // Sync YouTube 1-click quick toggles on Home card
  const ytAdsOn = currentSettings.ytHideAds !== false;
  const ytHdOn = currentSettings.ytAutoMaxQuality !== false;
  const ytKeepOn = currentSettings.ytAutoKeepPlaying !== false;
  if (els.ytQuickHideAdsBtn) {
    els.ytQuickHideAdsBtn.classList.toggle('is-active', ytAdsOn);
    els.ytQuickHideAdsBtn.setAttribute('aria-pressed', String(ytAdsOn));
  }
  if (els.ytQuickAutoHdBtn) {
    els.ytQuickAutoHdBtn.classList.toggle('is-active', ytHdOn);
    els.ytQuickAutoHdBtn.setAttribute('aria-pressed', String(ytHdOn));
  }
  if (els.ytQuickKeepPlayingBtn) {
    els.ytQuickKeepPlayingBtn.classList.toggle('is-active', ytKeepOn);
    els.ytQuickKeepPlayingBtn.setAttribute('aria-pressed', String(ytKeepOn));
  }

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
  const savedBadge = buildSavedBadge(track);
  if (savedBadge) badges.push(savedBadge);

  els.trackBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    if (b.title) span.title = b.title;
    els.trackBadges.appendChild(span);
  }

  els.downloadArtworkBtn.disabled = !track.artworkUrl;
  populateQuickRename(track);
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

  const photoCount = Array.isArray(item.images) ? item.images.length : 0;
  const hasVideo = (item.videoUrls?.length || 0) > 0;
  const hasPhotos = photoCount > 0;

  els.tiktokDuration.textContent = item.duration
    ? formatDuration(item.duration)
    : hasPhotos && !hasVideo
    ? `${photoCount} Photos`
    : 'Video';
  els.tiktokMusic.textContent = item.musicTitle ? `• ♪ ${item.musicTitle}` : '';

  const badges = [{ label: 'TikTok', cls: 'badge--tiktok' }];
  if (hasVideo) {
    badges.push({
      label: item.height >= 1080 ? 'MP4 1080p • No-WM' : 'MP4 • No-WM',
      cls: 'badge--green',
    });
  }
  if (hasPhotos) {
    badges.push({ label: `${photoCount} Photos • Slideshow`, cls: 'badge--amber' });
  }
  if (item.audioUrls?.length > 0 || hasVideo) {
    badges.push({ label: 'MP3 Audio', cls: 'badge--cyan' });
  }
  const savedBadge = buildSavedBadge(item);
  if (savedBadge) badges.push(savedBadge);

  els.tiktokBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    if (b.title) span.title = b.title;
    els.tiktokBadges.appendChild(span);
  }

  // Primary action: Save MP4 for video, or Save Photos (.zip) for photo-only slideshow
  if (hasVideo) {
    els.downloadTikTokMp4Label.textContent = 'Save MP4';
    els.downloadTikTokMp4Btn.disabled = false;
    els.downloadTikTokZipBtn.classList.toggle('hidden', !hasPhotos);
  } else if (hasPhotos) {
    els.downloadTikTokMp4Label.textContent = `Save ${photoCount} Photos (.zip)`;
    els.downloadTikTokMp4Btn.disabled = false;
    els.downloadTikTokZipBtn.classList.add('hidden');
  } else {
    els.downloadTikTokMp4Label.textContent = 'Save MP4';
    els.downloadTikTokMp4Btn.disabled = true;
    els.downloadTikTokZipBtn.classList.add('hidden');
  }

  // Render slideshow thumbnail strip when photos exist
  if (els.tiktokSlideshowBox && els.tiktokSlideshowGrid) {
    els.tiktokSlideshowBox.classList.toggle('hidden', !hasPhotos);
    els.tiktokSlideshowGrid.innerHTML = '';
    if (hasPhotos) {
      els.tiktokSlideshowTitle.textContent = `Slideshow (${photoCount} photos)`;
      item.images.forEach((imgUrl, idx) => {
        const thumbBtn = document.createElement('button');
        thumbBtn.type = 'button';
        thumbBtn.className = 'slideshow-thumb';
        thumbBtn.title = `Save photo #${idx + 1}`;

        const img = document.createElement('img');
        img.src = resolvePreviewArt(imgUrl);
        img.alt = `Photo ${idx + 1}`;
        img.onerror = () => {
          img.src = PLACEHOLDER_ART;
        };

        const idxBadge = document.createElement('span');
        idxBadge.className = 'slideshow-thumb__idx';
        idxBadge.textContent = String(idx + 1).padStart(2, '0');

        thumbBtn.appendChild(img);
        thumbBtn.appendChild(idxBadge);
        thumbBtn.addEventListener('click', async () => {
          const track = getTrackWithRenameOverrides(item);
          const res = await sendMessage({
            type: 'DOWNLOAD_SINGLE_IMAGE',
            imageUrl: imgUrl,
            track,
            index: idx + 1,
          });
          if (!res.ok) {
            showBanner(res.error || 'Could not save photo.', 'error');
          } else {
            showBanner(`Saved photo #${idx + 1}!`, 'success', 2200);
          }
        });
        els.tiktokSlideshowGrid.appendChild(thumbBtn);
      });
    }
  }

  els.downloadTikTokMp3Btn.disabled = !(item.audioUrls?.length > 0 || hasVideo);
  els.downloadTikTokCoverBtn.disabled = !item.artworkUrl;
  populateQuickRename(item);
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
  const savedBadge = buildSavedBadge(item);
  if (savedBadge) badges.push(savedBadge);

  els.facebookBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    if (b.title) span.title = b.title;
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
  populateQuickRename(item);
  showDownloadView('facebook');
}

function renderYouTubeVideo(item) {
  els.youtubeArt.src = resolvePreviewArt(item.artworkUrl);
  els.youtubeArt.onerror = () => {
    els.youtubeArt.src = PLACEHOLDER_ART;
  };
  els.youtubeTitle.textContent = item.title || `YouTube ${item.id || ''}`;
  els.youtubeArtist.textContent = item.artist || 'YouTube';
  els.youtubeDuration.textContent = item.duration ? formatDuration(item.duration) : 'Video';

  const hasProg = (item.progressiveStreams?.length || 0) > 0;
  const hasDashV = (item.dashVideoStreams?.some((v) => v.isAvcMp4) || false);
  const hasDashA = (item.dashAudioStreams?.length || 0) > 0;
  const hasM4a = (item.dashAudioStreams?.some((a) => a.isMp4Audio) || false);
  const qualities =
    Array.isArray(item.availableQualities) && item.availableQualities.length > 0
      ? item.availableQualities
      : [1080, 720, 480, 360];
  const maxHeight = qualities[0] || 1080;

  els.youtubeQualityHint.textContent =
    maxHeight >= 1080
      ? `• Up to ${maxHeight}p HD`
      : maxHeight >= 720
      ? `• ${maxHeight}p HD`
      : `• ${maxHeight}p MP4`;

  const badges = [{ label: 'YouTube', cls: 'badge--youtube' }];
  if (hasProg || (hasDashV && hasM4a)) {
    badges.push({
      label: maxHeight >= 720 ? `MP4 ${maxHeight}p HD` : `MP4 ${maxHeight}p`,
      cls: 'badge--green',
    });
  }
  if (hasDashA || hasProg) {
    badges.push({ label: 'MP3 / M4A', cls: 'badge--cyan' });
  }
  if (item.captions?.length > 0) {
    badges.push({ label: `${item.captions.length} Sub`, cls: 'badge--amber' });
  }
  const savedBadge = buildSavedBadge(item);
  if (savedBadge) badges.push(savedBadge);

  els.youtubeBadges.innerHTML = '';
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `badge ${b.cls}`;
    span.textContent = b.label;
    if (b.title) span.title = b.title;
    els.youtubeBadges.appendChild(span);
  }

  // Populate 1-click video quality chips (synced with hidden ytQualitySelect)
  if (els.ytQualitySelect && els.ytQualityChips) {
    els.ytQualitySelect.innerHTML = '';
    els.ytQualityChips.innerHTML = '';

    const options =
      Array.isArray(item.qualityOptions) && item.qualityOptions.length > 0
        ? item.qualityOptions
        : Array.from(new Set(qualities))
            .filter((h) => h >= 144)
            .sort((a, b) => b - a)
            .map((h) => ({ height: h, fps: 30, sizeBytes: 0, value: `mp4_${h}` }));
    const list =
      options.length > 0
        ? options
        : [1080, 720, 480, 360].map((h) => ({ height: h, fps: 30, sizeBytes: 0, value: `mp4_${h}` }));

    const pref = currentSettings.youtubeFormatPreference || 'mp4_1080';
    let selectedVal = list.some((q) => (q.value || `mp4_${q.height}`) === pref)
      ? pref
      : list[0].value || `mp4_${list[0].height}`;

    const applyQualitySelection = (val) => {
      els.ytQualitySelect.value = val;
      const picked = list.find((q) => (q.value || `mp4_${q.height}`) === val) || list[0];
      els.ytQualityChips.querySelectorAll('.quality-chip').forEach((c) => {
        c.classList.toggle('is-active', c.dataset.value === val);
      });
      if (els.downloadYouTubeMp4Label && picked) {
        els.downloadYouTubeMp4Label.textContent = `Save ${picked.height}p MP4`;
      }
      if (els.ytSelectedSizeHint && picked) {
        const tier =
          picked.height >= 2160
            ? '4K'
            : picked.height >= 1440
            ? '2K'
            : picked.height >= 1080
            ? 'Full HD'
            : picked.height >= 720
            ? 'HD'
            : 'SD';
        els.ytSelectedSizeHint.textContent =
          picked.sizeBytes > 0 ? `${tier} • ~${formatBytes(picked.sizeBytes)}` : `${tier} MP4`;
      }
    };

    for (const q of list) {
      const val = q.value || `mp4_${q.height}`;
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = `${q.height}p`;
      els.ytQualitySelect.appendChild(opt);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'quality-chip';
      chip.dataset.value = val;

      const resEl = document.createElement('span');
      resEl.className = 'quality-chip__res';
      resEl.textContent = q.fps >= 50 ? `${q.height}p${q.fps}` : `${q.height}p`;

      const subEl = document.createElement('span');
      subEl.className = 'quality-chip__sub';
      subEl.textContent =
        q.sizeBytes > 0
          ? formatBytes(q.sizeBytes)
          : q.height >= 1080
          ? 'Full HD'
          : q.height >= 720
          ? 'HD'
          : 'MP4';

      chip.appendChild(resEl);
      chip.appendChild(subEl);
      chip.addEventListener('click', () => applyQualitySelection(val));
      els.ytQualityChips.appendChild(chip);
    }

    applyQualitySelection(selectedVal);
  }

  // Populate collapsible Subtitles drawer when captions exist
  const caps = Array.isArray(item.captions) ? item.captions : [];
  if (els.toggleYouTubeSubBtn && els.youtubeSubtitleRow && els.ytSubtitleSelect) {
    els.toggleYouTubeSubBtn.classList.toggle('hidden', caps.length === 0);
    els.toggleYouTubeSubBtn.classList.remove('is-active');
    els.toggleYouTubeSubBtn.setAttribute('aria-expanded', 'false');
    els.youtubeSubtitleRow.classList.add('hidden');
    if (els.toggleYouTubeSubLabel) {
      els.toggleYouTubeSubLabel.textContent = caps.length > 1 ? `Subtitles (${caps.length})` : 'Subtitles';
    }
    els.ytSubtitleSelect.innerHTML = '';
    caps.forEach((c, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${c.name}${c.isAuto ? ' (Auto)' : ''}`;
      els.ytSubtitleSelect.appendChild(opt);
    });
  }

  const hasAnyVideo = hasProg || (hasDashV && hasM4a);
  const hasAnyAudio = hasDashA || hasProg;
  els.downloadYouTubeMp4Btn.disabled = !hasAnyVideo && !item.id;
  els.downloadYouTubeMp3Btn.disabled = !hasAnyAudio && !item.id;
  els.downloadYouTubeM4aBtn.disabled = !hasAnyAudio && !item.id;
  els.downloadYouTubeCoverBtn.disabled = !item.artworkUrl && !item.id;
  populateQuickRename(item);
  showDownloadView('youtube');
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
  let savedInPlaylist = 0;
  playlist.tracks.forEach((track, index) => {
    const isSaved = findSavedHistoryEntries(track).length > 0;
    if (isSaved) savedInPlaylist++;

    const row = document.createElement('label');
    row.className = 'track-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true;
    cb.dataset.index = String(index);
    cb.dataset.saved = isSaved ? '1' : '0';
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

    row.appendChild(cb);
    row.appendChild(info);

    if (isSaved) {
      const savedTag = document.createElement('span');
      savedTag.className = 'track-row__saved';
      savedTag.textContent = '✓ Saved';
      row.appendChild(savedTag);
    }

    const dur = document.createElement('span');
    dur.className = 'track-row__dur';
    dur.textContent = formatDuration(track.duration);

    row.appendChild(dur);
    els.playlistTrackList.appendChild(row);
  });

  if (els.skipSavedTracksBtn) {
    els.skipSavedTracksBtn.classList.toggle('hidden', savedInPlaylist === 0);
    els.skipSavedTracksBtn.textContent = `Skip saved (${savedInPlaylist})`;
  }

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
  if (res.resolved.kind === 'youtube_video') {
    renderYouTubeVideo(res.resolved.track);
  } else if (res.resolved.kind === 'tiktok_video') {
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

  const filtered = combined.filter((job) => {
    const plat = job.platform || 'soundcloud';
    if (historyPlatformFilter !== 'all' && plat !== historyPlatformFilter) return false;
    if (historySearchQuery) {
      const hay = `${job.track?.title || ''} ${job.track?.artist || ''} ${job.formatLabel || ''}`.toLowerCase();
      if (!hay.includes(historySearchQuery)) return false;
    }
    return true;
  });

  els.queueList.innerHTML = '';
  els.queueEmpty.classList.toggle('hidden', filtered.length > 0);
  if (filtered.length === 0 && combined.length > 0) {
    els.queueEmpty.textContent = 'No matching downloads for this filter.';
  } else if (combined.length === 0) {
    els.queueEmpty.innerHTML =
      'No saved files yet. Pick a YouTube, SoundCloud, TikTok, or Facebook item from <strong>Home</strong>.';
  }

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

  for (const job of filtered) {
    const item = document.createElement('div');
    item.className = 'job-item';
    item.dataset.platform = job.platform || 'soundcloud';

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
          : job.stage === 'zipping'
          ? `Packing ZIP ${job.progress || 0}%`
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
      job.platform === 'youtube'
        ? 'YT'
        : job.platform === 'tiktok'
        ? 'TikTok'
        : job.platform === 'facebook'
        ? 'FB'
        : 'SC';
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
  activeDetectedPlatform = platform || null;
  if (els.appRoot) {
    els.appRoot.dataset.platform = platform || 'default';
  }
  updateHeaderPlatformPill(platform || null);
  if (!platform) {
    showDownloadView('empty');
    return;
  }

  // YouTube tab detection (Watch, Shorts, YouTube Music)
  if (platform === 'youtube') {
    let ytCtx = null;
    try {
      ytCtx = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
    } catch {
      ytCtx = null;
    }
    const targetUrl = ytCtx?.activeVideoUrl || tab.url;
    if (/(?:[?&]v=|\/(?:shorts|embed|live)\/|youtu\.be\/)[A-Za-z0-9_-]{11}/.test(targetUrl)) {
      els.urlInput.value = targetUrl;
      els.clearUrlBtn.classList.remove('hidden');
      await resolveAndRenderUrl(targetUrl, 'Loading YouTube video...', {
        domMeta: ytCtx?.domMeta || null,
        tabId: tab.id,
      });
      return;
    }

    showDownloadView('empty');
    els.emptyTitle.textContent = 'Open a YouTube video or Short';
    els.emptyDesc.textContent =
      'Play any video on youtube.com or music.youtube.com, or paste a YouTube link above.';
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
    showBanner('Enter a valid YouTube, SoundCloud, TikTok, or Facebook URL.', 'error');
    return;
  }
  const plat = detectPlatform(raw);
  const label =
    plat === 'youtube'
      ? 'Inspecting YouTube video...'
      : plat === 'tiktok'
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

// Batch URL drawer helpers
function toggleBatchDrawer(forceOpen) {
  if (!els.batchCard || !els.batchToggleBtn) return;
  const open =
    typeof forceOpen === 'boolean' ? forceOpen : els.batchCard.classList.contains('hidden');
  els.batchCard.classList.toggle('hidden', !open);
  els.batchToggleBtn.classList.toggle('is-active', open);
  els.batchToggleBtn.setAttribute('aria-expanded', String(open));
  if (open) els.batchTextarea?.focus();
}

function updateBatchSummary() {
  if (!els.batchTextarea || !els.batchCountLabel || !els.batchEnqueueBtn) return;
  const items = extractSupportedUrlsFromText(els.batchTextarea.value);
  const count = items.length;
  els.batchEnqueueBtn.disabled = count === 0;
  els.batchCountLabel.classList.toggle('has-links', count > 0);
  if (count === 0) {
    els.batchCountLabel.textContent = '0 valid links';
    els.batchEnqueueBtn.textContent = 'Queue All';
    return;
  }
  const counts = { youtube: 0, soundcloud: 0, tiktok: 0, facebook: 0 };
  for (const it of items) counts[it.platform]++;
  const parts = [];
  if (counts.youtube) parts.push(`${counts.youtube} YT`);
  if (counts.tiktok) parts.push(`${counts.tiktok} TT`);
  if (counts.soundcloud) parts.push(`${counts.soundcloud} SC`);
  if (counts.facebook) parts.push(`${counts.facebook} FB`);
  els.batchCountLabel.textContent = `${count} link${count > 1 ? 's' : ''} (${parts.join(' • ')})`;
  els.batchEnqueueBtn.textContent = `Queue ${count}`;
}

els.batchToggleBtn?.addEventListener('click', () => toggleBatchDrawer());
els.batchTextarea?.addEventListener('input', updateBatchSummary);

els.batchEnqueueBtn?.addEventListener('click', async () => {
  const parsed = extractSupportedUrlsFromText(els.batchTextarea?.value || '');
  if (parsed.length === 0) return;
  els.batchEnqueueBtn.disabled = true;
  els.batchEnqueueBtn.textContent = 'Queueing...';
  const res = await sendMessage({
    type: 'ENQUEUE_BATCH',
    urls: parsed.map((p) => p.url),
    formatMode: els.batchFormatSelect?.value || 'default',
  });
  els.batchEnqueueBtn.disabled = false;
  updateBatchSummary();
  if (!res.ok) {
    showBanner(res.error || 'Batch queue failed.', 'error');
    return;
  }
  els.batchTextarea.value = '';
  updateBatchSummary();
  toggleBatchDrawer(false);
  const summary =
    res.failedCount > 0
      ? `Queued ${res.queuedCount} item(s) (${res.failedCount} failed).`
      : `Queued ${res.queuedCount} item(s) for download!`;
  showBanner(summary, res.queuedCount > 0 ? 'success' : 'error', 3500);
  if (res.queuedCount > 0) switchTab('queue');
});

// Auto-open Batch drawer when user pastes 2+ URLs into the single URL box
els.urlInput.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text') || '';
  const multi = extractSupportedUrlsFromText(text);
  if (multi.length >= 2) {
    e.preventDefault();
    els.batchTextarea.value = text;
    updateBatchSummary();
    toggleBatchDrawer(true);
    showBanner(`Detected ${multi.length} links — switched to Batch Queue!`, 'success', 2600);
  }
});

// Quick Rename toggle, inputs & tools
els.renameToggleBtn?.addEventListener('click', () => {
  const isOpen = els.renameBody && !els.renameBody.classList.contains('hidden');
  setRenameDrawerOpen(!isOpen);
  if (!isOpen) els.renameTitleInput?.focus();
});
els.renameTitleInput?.addEventListener('input', updateRenameActionButtons);
els.renameArtistInput?.addEventListener('input', updateRenameActionButtons);

// YouTube Subtitles drawer toggle
els.toggleYouTubeSubBtn?.addEventListener('click', () => {
  if (!els.youtubeSubtitleRow) return;
  const open = els.youtubeSubtitleRow.classList.contains('hidden');
  els.youtubeSubtitleRow.classList.toggle('hidden', !open);
  els.toggleYouTubeSubBtn.classList.toggle('is-active', open);
  els.toggleYouTubeSubBtn.setAttribute('aria-expanded', String(open));
});

// History platform filters & search
els.historyPlatformFilters?.querySelectorAll('.filter-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    historyPlatformFilter = btn.dataset.filter || 'all';
    els.historyPlatformFilters.querySelectorAll('.filter-pill').forEach((b) => {
      b.classList.toggle('is-active', b === btn);
    });
    renderQueueAndHistory();
  });
});
els.historySearchInput?.addEventListener('input', () => {
  historySearchQuery = (els.historySearchInput.value || '').trim().toLowerCase();
  renderQueueAndHistory();
});
els.stripHashtagsNowBtn?.addEventListener('click', () => {
  if (!els.renameTitleInput) return;
  els.renameTitleInput.value = stripHashtagsFromTitle(els.renameTitleInput.value);
  updateRenameActionButtons();
});
els.resetRenameBtn?.addEventListener('click', () => {
  if (!els.renameTitleInput || !els.renameArtistInput) return;
  els.renameTitleInput.value = renameBaseline.title;
  els.renameArtistInput.value = renameBaseline.artist;
  updateRenameActionButtons();
});

// SoundCloud Single Track actions
els.downloadTrackBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'track') return;
  const track = getTrackWithRenameOverrides(currentResolved.track);
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track,
    formatOverride: selectedFormatOverride,
  });
  if (!res.ok) {
    showBanner(res.error || 'Failed to enqueue download.', 'error');
    return;
  }
  showBanner(`Downloading "${track.title}"...`, 'success', 2500);
  switchTab('queue');
});

els.downloadArtworkBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'track') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: getTrackWithRenameOverrides(currentResolved.track),
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download artwork.', 'error');
  } else {
    showBanner('High-resolution cover artwork saved!', 'success');
  }
});

// TikTok Video & Slideshow actions (MP4 / ZIP / MP3 / Cover)
async function enqueueTikTokFormat(fmt) {
  if (!currentResolved || currentResolved.kind !== 'tiktok_video') return;
  const track = getTrackWithRenameOverrides(currentResolved.track);
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track,
    formatOverride: fmt,
  });
  if (!res.ok) {
    showBanner(res.error || `Failed to start TikTok ${fmt.toUpperCase()} download.`, 'error');
    return;
  }
  const label = fmt === 'zip' ? 'Photos ZIP' : fmt.toUpperCase();
  showBanner(`Downloading TikTok ${label}...`, 'success', 2500);
  switchTab('queue');
}

els.downloadTikTokMp4Btn.addEventListener('click', () => {
  if (!currentResolved || currentResolved.kind !== 'tiktok_video') return;
  const item = currentResolved.track;
  const hasVideo = (item.videoUrls?.length || 0) > 0;
  const hasPhotos = (item.images?.length || 0) > 0;
  enqueueTikTokFormat(!hasVideo && hasPhotos ? 'zip' : 'mp4');
});
els.downloadTikTokZipBtn?.addEventListener('click', () => enqueueTikTokFormat('zip'));
els.downloadTikTokMp3Btn.addEventListener('click', () => enqueueTikTokFormat('mp3'));
els.downloadTikTokCoverBtn.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'tiktok_video') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: getTrackWithRenameOverrides(currentResolved.track),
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
  const track = getTrackWithRenameOverrides(currentResolved.track);
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track,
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
    track: getTrackWithRenameOverrides(currentResolved.track),
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download Facebook thumbnail.', 'error');
  } else {
    showBanner('Facebook thumbnail saved!', 'success');
  }
});

// YouTube Video actions (MP4 / MP3 / M4A / Subtitles / Thumbnail)
async function enqueueYouTubeFormat(fmt) {
  if (!currentResolved || currentResolved.kind !== 'youtube_video') return;
  const track = getTrackWithRenameOverrides(currentResolved.track);
  const res = await sendMessage({
    type: 'ENQUEUE_DOWNLOAD',
    track,
    formatOverride: fmt,
  });
  if (!res.ok) {
    showBanner(res.error || `Failed to start YouTube ${fmt.toUpperCase()} download.`, 'error');
    return;
  }
  const label = fmt === 'mp3' ? 'MP3' : fmt === 'm4a' ? 'M4A' : fmt.toUpperCase().replace('_', ' ');
  showBanner(`Downloading YouTube ${label}...`, 'success', 2500);
  switchTab('queue');
}

els.downloadYouTubeMp4Btn?.addEventListener('click', () => {
  const quality = els.ytQualitySelect?.value || 'mp4_1080';
  enqueueYouTubeFormat(quality);
});
els.downloadYouTubeMp3Btn?.addEventListener('click', () => enqueueYouTubeFormat('mp3'));
els.downloadYouTubeM4aBtn?.addEventListener('click', () => enqueueYouTubeFormat('m4a'));
els.downloadYouTubeCoverBtn?.addEventListener('click', async () => {
  if (!currentResolved || currentResolved.kind !== 'youtube_video') return;
  const res = await sendMessage({
    type: 'DOWNLOAD_ARTWORK',
    track: getTrackWithRenameOverrides(currentResolved.track),
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download YouTube thumbnail.', 'error');
  } else {
    showBanner('YouTube HD thumbnail saved!', 'success');
  }
});

async function downloadSelectedYouTubeSubtitle(format) {
  if (!currentResolved || currentResolved.kind !== 'youtube_video') return;
  const caps = currentResolved.track?.captions || [];
  const idx = Number(els.ytSubtitleSelect?.value || 0);
  const captionTrack = caps[idx];
  if (!captionTrack) return;
  const res = await sendMessage({
    type: 'DOWNLOAD_YOUTUBE_SUBTITLE',
    captionTrack,
    track: getTrackWithRenameOverrides(currentResolved.track),
    format,
  });
  if (!res.ok) {
    showBanner(res.error || 'Could not download subtitles.', 'error');
  } else {
    showBanner(`Saved ${format.toUpperCase()} subtitles (${captionTrack.languageCode})!`, 'success');
  }
}

els.downloadYouTubeSrtBtn?.addEventListener('click', () => downloadSelectedYouTubeSubtitle('srt'));
els.downloadYouTubeTxtBtn?.addEventListener('click', () => downloadSelectedYouTubeSubtitle('txt'));

// SoundCloud Playlist actions
els.selectAllTracks.addEventListener('change', () => {
  const checked = els.selectAllTracks.checked;
  els.playlistTrackList
    .querySelectorAll('input[type="checkbox"]')
    .forEach((cb) => (cb.checked = checked));
  updateSelectedPlaylistCount();
});

els.skipSavedTracksBtn?.addEventListener('click', () => {
  let unchecked = 0;
  els.playlistTrackList.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (cb.dataset.saved === '1' && cb.checked) {
      cb.checked = false;
      unchecked++;
    }
  });
  updateSelectedPlaylistCount();
  if (unchecked > 0) {
    showBanner(`Skipped ${unchecked} already-saved track(s).`, 'success', 2200);
  }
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

els.settingYouTubeFormat?.addEventListener('change', () => {
  saveSettingsPatch({ youtubeFormatPreference: els.settingYouTubeFormat.value });
});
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
els.settingStripHashtags?.addEventListener('change', () => {
  saveSettingsPatch({ stripHashtags: els.settingStripHashtags.checked });
  if (currentResolved?.track) populateQuickRename(currentResolved.track);
});
els.settingHideCovers.addEventListener('change', () => {
  saveSettingsPatch({ hideCoverPreviews: els.settingHideCovers.checked });
});
els.openShortcutsBtn?.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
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
els.settingYtEnhancer?.addEventListener('change', () => {
  saveSettingsPatch({ ytEnhancerEnabled: els.settingYtEnhancer.checked });
});
els.settingYtHideAds?.addEventListener('change', () => {
  saveSettingsPatch({ ytHideAds: els.settingYtHideAds.checked });
});
els.settingYtAutoQuality?.addEventListener('change', () => {
  saveSettingsPatch({ ytAutoMaxQuality: els.settingYtAutoQuality.checked });
});
els.settingYtAutoKeepPlaying?.addEventListener('change', () => {
  saveSettingsPatch({ ytAutoKeepPlaying: els.settingYtAutoKeepPlaying.checked });
});
els.settingYtRememberSpeed?.addEventListener('change', () => {
  saveSettingsPatch({ ytRememberSpeed: els.settingYtRememberSpeed.checked });
});
els.settingYtHideShorts?.addEventListener('change', () => {
  saveSettingsPatch({ ytHideShorts: els.settingYtHideShorts.checked });
});
els.settingYtRedirectShorts?.addEventListener('change', () => {
  saveSettingsPatch({ ytRedirectShorts: els.settingYtRedirectShorts.checked });
});

// YouTube 1-click quick toggles on Home card
els.ytQuickHideAdsBtn?.addEventListener('click', () => {
  const next = currentSettings.ytHideAds === false;
  saveSettingsPatch({ ytHideAds: next });
});
els.ytQuickAutoHdBtn?.addEventListener('click', () => {
  const next = currentSettings.ytAutoMaxQuality === false;
  saveSettingsPatch({ ytAutoMaxQuality: next });
});
els.ytQuickKeepPlayingBtn?.addEventListener('click', () => {
  const next = currentSettings.ytAutoKeepPlaying === false;
  saveSettingsPatch({ ytAutoKeepPlaying: next });
});

// Categorized Settings sub-tabs
els.settingsSubTabs?.querySelectorAll('.settings-subtab').forEach((btn) => {
  btn.addEventListener('click', () => switchSettingsSubTab(btn.dataset.settingsTab));
});

// Clickable platform quick-launch chips on empty state
document.querySelectorAll('.plat-chip[data-open-url]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const url = chip.dataset.openUrl;
    if (url) chrome.tabs.create({ url });
  });
});

function renderUpdateInfo(updateInfo, versionOverride = '') {
  latestUpdateInfo = updateInfo || null;
  if (versionOverride) appVersion = versionOverride;
  const ver = appVersion || updateInfo?.currentVersion || '1.4.0';

  if (els.appVersionLabel) {
    els.appVersionLabel.textContent = `Media Saver v${ver}`;
  }

  if (els.updateStatusDetail) {
    if (updateInfo?.hasUpdate) {
      els.updateStatusDetail.textContent = `New version v${updateInfo.latestVersion} available on GitHub`;
    } else if (updateInfo?.checkedAt) {
      const checkedTime = new Date(updateInfo.checkedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      els.updateStatusDetail.textContent = `Up to date (checked ${checkedTime})`;
    } else {
      els.updateStatusDetail.textContent = 'Checks GitHub Releases automatically every 12h';
    }
  }

  const showBannerNow = Boolean(
    updateInfo?.hasUpdate && updateInfo.dismissedVersion !== updateInfo.latestVersion
  );
  if (els.updateBanner) {
    els.updateBanner.classList.toggle('hidden', !showBannerNow);
    if (showBannerNow) {
      if (els.updateBannerTitle) {
        els.updateBannerTitle.textContent = `Update available: v${updateInfo.latestVersion}`;
      }
      if (els.updateBannerDesc) {
        els.updateBannerDesc.textContent =
          updateInfo.notes || 'Download from GitHub and unpack over your folder (auto-reloads).';
      }
    }
  }
}

// Live queue, history & update notifications
chrome.runtime.onMessage.addListener((message) => {
  if (!message) return;
  if (message.type === 'QUEUE_UPDATED') {
    queueState = Array.isArray(message.queue) ? message.queue : [];
    renderQueueAndHistory();
  } else if (message.type === 'HISTORY_UPDATED') {
    historyState = Array.isArray(message.history) ? message.history : [];
    rerenderActivePreview();
    renderQueueAndHistory();
  } else if (message.type === 'UPDATE_INFO_CHANGED') {
    renderUpdateInfo(message.updateInfo);
  }
});

els.updateDownloadBtn?.addEventListener('click', () => {
  const url =
    latestUpdateInfo?.downloadUrl ||
    latestUpdateInfo?.releaseUrl ||
    'https://github.com/Chanhpd/extension/releases/latest';
  chrome.tabs.create({ url });
});

els.updateDismissBtn?.addEventListener('click', async () => {
  els.updateBanner?.classList.add('hidden');
  if (latestUpdateInfo?.latestVersion) {
    await sendMessage({ type: 'DISMISS_UPDATE', version: latestUpdateInfo.latestVersion });
  }
});

els.checkUpdatesBtn?.addEventListener('click', async () => {
  els.checkUpdatesBtn.disabled = true;
  els.checkUpdatesBtn.textContent = '...';
  const res = await sendMessage({ type: 'CHECK_FOR_UPDATES' });
  els.checkUpdatesBtn.disabled = false;
  els.checkUpdatesBtn.textContent = 'Check';
  if (!res?.ok) {
    showBanner(res?.error || 'Could not check for updates.', 'error');
    return;
  }
  renderUpdateInfo(res.updateInfo);
  if (res.updateInfo?.hasUpdate) {
    showBanner(`New version v${res.updateInfo.latestVersion} available!`, 'success', 4000);
  } else {
    showBanner(`You are on the latest version (v${appVersion || res.updateInfo?.currentVersion}).`, 'success', 3000);
  }
});

els.reloadExtBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'RELOAD_EXTENSION' });
  window.close();
});

// Bootstrap popup
(async function init() {
  const state = await sendMessage({ type: 'GET_STATE' });
  if (state.ok) {
    applySettingsToUi(state.settings);
    queueState = Array.isArray(state.queue) ? state.queue : [];
    historyState = Array.isArray(state.history) ? state.history : [];
    renderAuthStatus(state.authStatus);
    renderUpdateInfo(state.updateInfo, state.appVersion);
    renderQueueAndHistory();
  }
  await detectActiveTab();
})();
