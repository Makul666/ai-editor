/**
 * Node ESM resolve-hook: redirects `js/ui/dialogs.js` to the test stub so
 * browser-dialog code paths can be driven under `node --test`.
 *
 * Loaded via `module.register()` from tests/test-settings-export-redaction.mjs.
 * Scoped deliberately: only files under js/settings/ see the redirect, and
 * only for the dialogs specifier — everything else resolves normally.
 */
import { pathToFileURL } from 'node:url';

const DIALOGS_URL = pathToFileURL(new URL('../js/ui/dialogs.js', import.meta.url).pathname).href;
const STUB_URL = pathToFileURL(new URL('./_dialogs-stub.mjs', import.meta.url).pathname).href;

export async function resolve(specifier, context, nextResolve) {
    const resolved = await nextResolve(specifier, context);
    if (resolved.url === DIALOGS_URL && (context.parentURL || '').includes('/js/settings/')) {
        return { ...resolved, url: STUB_URL, shortCircuit: true };
    }
    return resolved;
}
