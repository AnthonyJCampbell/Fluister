// Test-only page (test mode only, excluded from packaged builds): a bundled script that marks the page ready,
// so the security e2e suite knows scripts from 'self' run under the CSP while inline ones do not.
document.documentElement.dataset['probeReady'] = '1';
