// The Firefox build's manifest, made from Chrome's (src/manifest.json),
// so the two can't drift. See docs/firefox.md#the-manifest.

// Firefox's sandboxed extension pages, which the parse check needs,
// arrived in 154.
const MIN_FIREFOX = '154.0';
const FIREFOX_ID = 'sourcemonkey@jshute96.github.io';

// Chrome-only permissions: Firefox has no such APIs.
const CHROME_ONLY = ['favicon', 'offscreen'];

export function firefoxManifest(chromeManifest) {
  const {
    key: _key, minimum_chrome_version: _min, permissions, content_security_policy: csp, ...shared
  } = chromeManifest;
  return {
    ...shared,
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: MIN_FIREFOX,
        data_collection_permissions: { required: ['none'] },
      },
    },
    permissions: permissions.filter((p) => !CHROME_ONLY.includes(p) && p !== 'userScripts'),
    // Firefox grants this one only when the extension asks at run time.
    optional_permissions: ['userScripts'],
    content_security_policy: {
      ...csp,
      // Firefox's own default adds `upgrade-insecure-requests`, which
      // would turn every http:// read into https://.
      extension_pages: "script-src 'self'; object-src 'self'",
    },
    background: { page: 'background.html' },
  };
}
