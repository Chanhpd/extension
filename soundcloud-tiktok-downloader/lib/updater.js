// Lightweight GitHub update checker & disk manifest watcher for Load-Unpacked installs.
// Monorepo-safe: filters GitHub Releases strictly by `<extension-folder>-v<version>` tag prefix.
// Repository: https://github.com/Chanhpd/extension

export const GITHUB_REPO = 'Chanhpd/extension';
export const GITHUB_BRANCH = 'main';
export const EXTENSION_SUBDIR = 'soundcloud-tiktok-downloader';
export const EXTENSION_ID = EXTENSION_SUBDIR;
export const TAG_PREFIX = `${EXTENSION_ID}-v`;
export const RELEASES_LIST_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=30`;
export const RELEASES_API_URL = RELEASES_LIST_API_URL;
export const RAW_MANIFEST_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/${EXTENSION_SUBDIR}/manifest.json`;
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases`;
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

/**
 * Extract version string from a monorepo release tag matching `<prefix><semver>`.
 * Returns empty string if the tag belongs to another extension or does not match.
 */
export function extractVersionFromTag(tagName, tagPrefix = TAG_PREFIX) {
  if (!tagName || !tagPrefix) return '';
  const escaped = tagPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+(?:\\.\\d+)*(?:-[^\\s]+)?)$`, 'i');
  const m = String(tagName).trim().match(re);
  return m ? m[1] : '';
}

/**
 * Find the highest-version non-draft, non-prerelease GitHub Release belonging to `extensionId`.
 */
export function findLatestReleaseForExtension(releases, extensionId = EXTENSION_ID) {
  if (!Array.isArray(releases) || !extensionId) return null;
  const prefix = `${extensionId}-v`;
  const lowerId = extensionId.toLowerCase();
  let best = null;

  for (const rel of releases) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const version = extractVersionFromTag(rel.tag_name, prefix);
    if (!version) continue;

    if (!best || compareSemver(version, best.version) > 0) {
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const exactZip = assets.find(
        (a) =>
          typeof a?.name === 'string' &&
          a.name.toLowerCase().startsWith(lowerId) &&
          a.name.toLowerCase().endsWith('.zip') &&
          a?.browser_download_url
      );
      const anyZip = assets.find(
        (a) =>
          typeof a?.name === 'string' &&
          a.name.toLowerCase().endsWith('.zip') &&
          a?.browser_download_url
      );
      best = {
        release: rel,
        version,
        downloadUrl:
          exactZip?.browser_download_url ||
          anyZip?.browser_download_url ||
          rel.html_url ||
          RELEASES_PAGE_URL,
        releaseUrl: rel.html_url || RELEASES_PAGE_URL,
      };
    }
  }

  return best;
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
 * Check GitHub Releases list filtered strictly by `${EXTENSION_ID}-v<version>` tag prefix,
 * falling back to raw manifest.json in this extension's subdirectory on `main`.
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

  // 1. Check GitHub Releases list and filter strictly by this extension's tag prefix
  try {
    const res = await fetch(RELEASES_LIST_API_URL, {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (res.ok) {
      const releases = await res.json();
      const latest = findLatestReleaseForExtension(releases, EXTENSION_ID);
      if (latest) {
        return {
          currentVersion: baseResult.currentVersion,
          latestVersion: latest.version,
          hasUpdate: compareSemver(latest.version, baseResult.currentVersion) > 0,
          releaseName: latest.release?.name || `${EXTENSION_ID}-v${latest.version}`,
          notes: extractShortNote(latest.release?.body),
          downloadUrl: latest.downloadUrl,
          releaseUrl: latest.releaseUrl,
          source: 'release',
          checkedAt: now,
        };
      }
    }
  } catch {
    // Fall back to raw manifest.json below
  }

  // 2. Fallback: raw manifest.json inside this extension's own directory on main branch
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
          releaseName: `${EXTENSION_ID}-v${latestVersion}`,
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
