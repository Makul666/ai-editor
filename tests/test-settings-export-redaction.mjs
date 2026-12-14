// @ts-check
/**
 * Node contract tests for the settings-export credential redaction
 * (`js/settings/persistence.js`, export format 1.2).
 *
 * Origin: docs/SECURITY.md "Settings export" boundary — `exportSettings()`
 * requires an explicit opt-in before plaintext tokens reach a downloadable
 * file, and `collectSecretPaths()` is the single source of truth shared by
 * the confirmation-dialog preview and the redaction pass. If that
 * enumeration drifts (misses a populated field, or reports phantom secrets
 * for empty/malformed ones), the dialog under-reports what leaves the
 * machine. This file pins the failure matrix explicitly:
 *
 *   - null connections / mcpServers arrays and null array entries must not
 *     throw (corrupted saved blobs)
 *   - non-string token values count as credentials via the Boolean() rule
 *     (conservative over-report direction)
 *   - unicode whitespace-only tokens (\u00A0, \u2003) count as ABSENT —
 *     matches hasCredential's String.trim() semantics so the dialog never
 *     claims "secrets removed" for fields that hold nothing
 *
 * The end-to-end redaction assertions drive the REAL `exportSettings()`
 * against a stubbed `showConfirm` (ESM namespaces are frozen, so the seam
 * lives in a module.register loader hook: ./_dialogs-loader.mjs →
 * ./_dialogs-stub.mjs). Captured blob = exactly what would be downloaded.
 *
 * Import-side compatibility claim from the change notes is pinned statically:
 * v1.1 files (no `secretsIncluded`) flow through `importSettings` with no
 * version gate; the only "Import anyway" affordance belongs to the
 * invisible-Unicode scan. Full browser dialog-selection coverage remains a
 * tracked follow-up (browser harness / Playwright).
 *
 * @since 2.94.x (redaction-export hardening)
 */
import './_node-shim.mjs';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register('./_dialogs-loader.mjs', pathToFileURL('./tests/'));

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { State } = await import('../js/core.js');
const persistence = await import('../js/settings/persistence.js');
const dialogsStub = await import('./_dialogs-stub.mjs');
const { collectSecretPaths } = persistence;

// ---------------------------------------------------------------------------
// collectSecretPaths — failure matrix (pure function, direct calls)
// ---------------------------------------------------------------------------

test('collectSecretPaths: returns zero for an empty settings object', () => {
    assert.deepEqual(collectSecretPaths({}), { paths: [], count: 0 });
});

test('collectSecretPaths: tolerates null connections/mcpServers arrays', () => {
    assert.equal(collectSecretPaths({ connections: null }).count, 0);
    assert.equal(collectSecretPaths({ mcpServers: null }).count, 0);
    assert.equal(collectSecretPaths({}).count, 0);
});

test('collectSecretPaths: skips null/undefined array entries without throwing', () => {
    const r = collectSecretPaths({ connections: [null, undefined, { token: 'gpt-live' }] });
    assert.deepEqual(r.paths, ['connections[2].token']);
    assert.equal(r.count, 1);

    const m = collectSecretPaths({ mcpServers: [null, { token: 'mcp-secret' }, {}] });
    assert.deepEqual(m.paths, ['mcpServers[1].token']);
});

test('collectSecretPaths: empty and plain-whitespace tokens count as absent', () => {
    const r = collectSecretPaths({
        connections: [{ token: '' }, { token: '   ' }, { token: '\t\n' }],
        llmApiKey: '',
        embeddingApiKey: '   ',
    });
    assert.deepEqual(r.paths, []);
    assert.equal(r.count, 0);
});

test('collectSecretPaths: unicode-whitespace-only tokens count as absent', () => {
    // String.prototype.trim() strips NBSP (\u00A0) and EM space (\u2003) —
    // hasCredential relies on that. Pinned so a future switch to a custom
    // whitespace check does not silently start reporting these as secrets.
    const r = collectSecretPaths({
        connections: [{ token: '\u00A0\u2003 \t' }],
        llmApiKey: '\u00A0',
    });
    assert.deepEqual(r.paths, []);
});

test('collectSecretPaths: non-string token values count as credentials (Boolean rule)', () => {
    // hasCredential falls back to Boolean(value) for non-strings. A stray
    // object/number token is treated as populated — conservative direction
    // (over-report rather than leak). Pinned so nobody narrows this to
    // typeof === 'string' without auditing the redaction side too.
    const r = collectSecretPaths({
        connections: [{ token: { raw: 'nested-secret' } }, { token: 42 }, { token: false }, { token: null }],
    });
    assert.deepEqual(r.paths, ['connections[0].token', 'connections[1].token']);
});

test('collectSecretPaths: enumerates all four secret families with stable dot-paths', () => {
    const r = collectSecretPaths({
        connections: [{ id: 'a', token: 'git-token' }],
        llmApiKey: 'sk-llm',
        embeddingApiKey: 'sk-embed',
        mcpServers: [{ name: 'srv', token: 'mcp-token' }],
    });
    assert.deepEqual(r.paths, [
        'connections[0].token',
        'llmApiKey',
        'embeddingApiKey',
        'mcpServers[0].token',
    ]);
    assert.equal(r.count, 4);
});

test('collectSecretPaths: defaults to live State.settings when called without an argument', () => {
    const prev = State.settings;
    try {
        State.settings = { llmApiKey: 'state-key' };
        assert.deepEqual(collectSecretPaths().paths, ['llmApiKey']);
    } finally {
        State.settings = prev;
    }
});

// ---------------------------------------------------------------------------
// exportSettings end-to-end — redaction observed in the downloaded blob
// ---------------------------------------------------------------------------

globalThis.Blob = class {
    /** @param {any[]} parts */
    constructor(parts) { globalThis.__lastBlobText = String(parts[0]); }
};
globalThis.URL.createObjectURL = () => 'blob:stub';
globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.document.body) globalThis.document.body = { appendChild() {}, removeChild() {} };
else { globalThis.document.body.appendChild = () => {}; globalThis.document.body.removeChild = () => {}; }

async function runExport(settings, answer) {
    const prevSettings = State.settings;
    dialogsStub.setAnswer(answer);
    dialogsStub.resetCalls();
    globalThis.__lastBlobText = null;
    try {
        State.settings = settings;
        await persistence.exportSettings();
        return {
            blob: globalThis.__lastBlobText ? JSON.parse(globalThis.__lastBlobText) : null,
            call: dialogsStub.calls[0] || null,
        };
    } finally {
        State.settings = prevSettings;
        dialogsStub.setAnswer(false);
    }
}

const richSettings = () => ({
    connections: [
        { id: 'c1', provider: 'github', url: 'https://github.com', token: 'ghp_live_secret' },
        null,
        { id: 'c2', provider: 'gitea', url: 'http://localhost:3000', token: '   ' },
    ],
    llmApiKey: 'sk-llm-secret',
    llmEndpoint: 'https://api.example.com/v1',
    embeddingApiKey: '\u00A0',
    mcpServers: [
        { name: 'srv-a', url: 'http://127.0.0.1:9', token: 'mcp_bearer' },
        { name: 'srv-b', url: 'http://127.0.0.1:8', headers: { Authorization: 'Bearer x' } },
    ],
    theme: 'refined',
});

test('exportSettings (decline): blanks every populated token, preserves structure + metadata', async () => {
    const { blob } = await runExport(richSettings(), false);
    assert.ok(blob, 'a settings blob must have been produced');

    // Secrets gone…
    assert.equal(blob.connections[0].token, '');
    assert.equal(blob.llmApiKey, '');
    assert.equal(blob.mcpServers[0].token, '');
    // …structure preserved for import migrations (entry order, sibling keys).
    assert.equal(blob.connections.length, 3);
    assert.equal(blob.connections[0].id, 'c1');
    assert.equal(blob.connections[0].url, 'https://github.com');
    assert.equal(blob.mcpServers.length, 2);
    // Non-secret config survives untouched.
    assert.equal(blob.llmEndpoint, 'https://api.example.com/v1');
    assert.equal(blob.theme, 'refined');
    // Provenance metadata per format 1.2.
    assert.equal(blob.version, '1.2');
    assert.equal(blob.secretsIncluded, false);
});

test('exportSettings (accept): keeps tokens verbatim and marks secretsIncluded=true', async () => {
    const { blob } = await runExport(richSettings(), true);
    assert.ok(blob);
    assert.equal(blob.connections[0].token, 'ghp_live_secret');
    assert.equal(blob.llmApiKey, 'sk-llm-secret');
    assert.equal(blob.mcpServers[0].token, 'mcp_bearer');
    assert.equal(blob.secretsIncluded, true);
});

test('exportSettings: dialog previews exactly the populated paths (whitespace/null entries excluded)', async () => {
    const { call } = await runExport(richSettings(), false);
    assert.ok(call, 'a confirmation dialog must have been shown');
    // richSettings has two populated secrets: connections[0].token + mcpServers[0].token.
    assert.match(call.message, /2 stored credential/);
    assert.match(call.message, /connections\[0\]\.token/);
    assert.match(call.message, /mcpServers\[0\]\.token/);
    assert.doesNotMatch(call.message, /connections\[2\]|embeddingApiKey|llmApiKey\b.*•/,
        'whitespace-only / absent fields must not appear in the preview');
    // Decline means "secret-free export", not "abort".
    assert.equal(call.opts.okLabel, 'Export with credentials');
    assert.equal(call.opts.cancelLabel, 'Export without credentials');
    assert.equal(call.opts.variant, 'danger');
});

test('exportSettings: no-credentials state shows a Cancel prompt and downloads nothing on decline', async () => {
    const { blob, call } = await runExport(
        { connections: [], llmApiKey: '', mcpServers: [] },
        false,
    );
    assert.equal(blob, null, 'declining the plain export prompt must abort entirely');
    assert.equal(call.opts.cancelLabel, 'Cancel');
});

// ---------------------------------------------------------------------------
// Import compatibility (static pin — full UI flow lives in the browser suite)
// ---------------------------------------------------------------------------

test('importSettings: no version gate exists — v1.1 files import unchanged (static pin)', () => {
    const src = fs.readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), '../js/settings/persistence.js'),
        'utf8',
    );
    // There is exactly one "Import anyway" affordance in the module and it is
    // the invisible-Unicode danger dialog, NOT a version/secrets warning.
    const importAnywayCount = (src.match(/Import anyway/g) || []).length;
    assert.equal(importAnywayCount, 1,
        'v1.1 exports (no secretsIncluded field) must flow through import with no extra prompt; ' +
        'if a second "Import anyway" appears, re-verify which gate owns it.');
    assert.ok(!/version\s*[=!]==?\s*['"]1\.[01]['"]/.test(src),
        'importSettings must not hard-gate on export format version');
});
