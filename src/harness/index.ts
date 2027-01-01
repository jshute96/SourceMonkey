// Public entry point of the development harness: what another repo
// gets from `import … from 'sourcemonkey/harness'`. See
// docs/user-guide/writing-tests.md for the user-facing description and
// docs/harness-design.md for the design.

export {
  prepareScript,
  explainMatch,
  type PrepareOptions,
  type PreparedScript,
  type MatchExplanation,
  type InjectionWorld,
} from './prepare.js';
export type { StoredScript, ScriptMatching, StartupLog } from '../script-build.js';
export type { DiagnosticLocation } from '../diagnostic-location.js';
export { checkParseNode } from './parse-check-node.js';
export {
  HarnessHost,
  type PageLink,
  type HostReports,
  type HostEventMap,
  type StartReport,
  type ErrorReport,
  type SkipReport,
  type XhrRecord,
  type TabRecord,
  type MenuCommandRecord,
  type NotificationRecord,
  type DownloadRecord,
  type RequestInterceptor,
} from './host.js';
export { hasSourceMonkey } from './extension-backend.js';
export { ExtensionHost } from './extension-host.js';
export { attachPage, PageAttachment, type InjectOptions } from './page-watch.js';
export { test, expect, type GmApi, type ReportsApi, type LoadOptions, type HarnessFixtures } from './fixture.js';
