// Which form the install and update page (src/welcome.html) shows, from its
// URL: `?updated` for an update, and nothing for an install. The page loads
// this ahead of welcome.ts, and it imports nothing, so the page doesn't
// first draw as the other form.

export {};

if (new URLSearchParams(location.search).has('updated')) {
  document.getElementById('heading')!.textContent = `SourceMonkey extension updated to ${chrome.runtime.getManifest().version}`;
  document.getElementById('whats-new')!.hidden = false;
}
document.title = document.getElementById('heading')!.textContent!;
