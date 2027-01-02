// Firefox's banner while no tab can read local files
// (docs/firefox.md#local-files).
//
// Apart from file-access.ts, which the pop-up loads, so the pop-up
// doesn't load the copy button too.

import { NEEDS_FILE_TAB } from '../file-tab-reader.js';
import { makeCopyButton } from './copy-button.js';

export function renderNoFileTabBanner(): HTMLElement {
  const div = document.createElement('div');
  div.className = 'banner';
  const heading = document.createElement('strong');
  heading.textContent = 'Local scripts can\'t be updated now.';
  const explain = document.createElement('p');
  const address = document.createElement('code');
  address.textContent = 'file:///';
  explain.append(
    `${NEEDS_FILE_TAB} Open `, address,
    makeCopyButton({ label: 'Copy address to clipboard', text: () => 'file:///' }),
    ' in a tab. (You can pin that tab.)',
  );
  div.append(heading, explain);
  return div;
}
