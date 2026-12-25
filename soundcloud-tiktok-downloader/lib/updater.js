// Lightweight GitHub update checker & disk manifest watcher for Load-Unpacked installs.
// Repository: https://github.com/Chanhpd/extension

export const GITHUB_REPO = 'Chanhpd/extension';
export const GITHUB_BRANCH = 'main';
export const EXTENSION_SUBDIR = 'soundcloud-tiktok-downloader';
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RAW_MANIFEST_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/${EXTENSION_SUBDIR}/manifest.json`;
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const REPO_URL = `https://github.com/${GITHUB_REPO}`;
export const MAIN_ZIP_URL = `https://github.com/${GITHUB_REPO}/archive/refs/heads/${GITHUB_BRANCH}.zip`;

/**
 * Compare two semver-like strings (e.g., "v1.4.2" vs "1.4.0").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const parse = (val) =>
    String(val || '0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      });

  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function extractShortNote(body) {
  if (!body || typeof body !== 'string') return '';
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s]+/, '').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  const first = lines[0];
  return first.length > 110 ? `${first.slice(0, 107)}...` : first;
}

/**
 * Check GitHub Releases API (preferred) and fall back to raw manifest.json on main branch.
 */
export async function checkForRemoteUpdate(currentVersion) {
  const now = Date.now();
  const baseResult = {
    currentVersion: String(currentVersion || '0.0.0'),
    latestVersion: String(currentVersion || '0.0.0'),
    hasUpdate: false,
    releaseName: '',
    notes: '',
    downloadUrl: RELEASES_PAGE_URL,
    releaseUrl: RELEASES_PAGE_URL,
    source: 'none',
    checkedAt: now,
  };

  // 1. Check latest GitHub Release first
  try {
    const res = await fetch(RELEASES_API_URL, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const data = await res.json();
      const rawTag = data?.tag_name || data?.name || '';
      const latestVersion = String(rawTag).trim().replace(/^v/i, '');
      if (latestVersion && /^\d+(?:\.\d+)*/.test(latestVersion)) {
        const assets = Array.isArray(data?.assets) ? data.assets : [];
        const zipAsset = assets.find(
          (a) => typeof a?.name === 'string' && a.name.toLowerCase().endsWith('.zip') && a?.browser_download_url
        );
        return {
          currentVersion: baseResult.currentVersion,
          latestVersion,
          hasUpdate: compareSemver(latestVersion, baseResult.currentVersion) > 0,
          releaseName: data?.name || `v${latestVersion}`,
          notes: extractShortNote(data?.body),
          downloadUrl: zipAsset?.browser_download_url || data?.html_url || RELEASES_PAGE_URL,
          releaseUrl: data?.html_url || RELEASES_PAGE_URL,
          source: 'release',
          checkedAt: now,
        };
      }
    }
  } catch {
    // Fall back to raw manifest.json below
  }

  // 2. Fallback: raw manifest.json on main branch (works before first GitHub Release is published)
  try {
    const res = await fetch(`${RAW_MANIFEST_URL}?t=${now}`, { cache: 'no-store' });
    if (res.ok) {
      const manifest = await res.json();
      const latestVersion = String(manifest?.version || '').trim().replace(/^v/i, '');
      if (latestVersion && /^\d+(?:\.\d+)*/.test(latestVersion)) {
        return {
          currentVersion: baseResult.currentVersion,
          latestVersion,
          hasUpdate: compareSemver(latestVersion, baseResult.currentVersion) > 0,
          releaseName: `v${latestVersion}`,
          notes: 'New version available on GitHub main branch.',
          downloadUrl: MAIN_ZIP_URL,
          releaseUrl: REPO_URL,
          source: 'branch',
          checkedAt: now,
        };
      }
    }
  } catch {
    // Offline or blocked
  }

  return baseResult;
}

/**
 * Compare the manifest.json currently on disk with the version running in memory.
 * When a user or background updater unpacks a newer release over the extension folder,
 * needsReload becomes true so background.js can call chrome.runtime.reload().
 */
export async function checkDiskManifestForReload(loadedVersion) {
  try {
    const manifestUrl = chrome.runtime.getURL('manifest.json');
    const res = await fetch(`${manifestUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return { diskVersion: loadedVersion, needsReload: false };
    const manifest = await res.json();
    const diskVersion = String(manifest?.version || loadedVersion).trim();
    return {
      diskVersion,
      needsReload: compareSemver(diskVersion, loadedVersion) > 0,
    };
  } catch {
    return { diskVersion: loadedVersion, needsReload: false };
  }
}
