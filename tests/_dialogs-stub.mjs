/**
 * Test-only stub of `js/ui/dialogs.js`, loaded via the Node ESM loader hook
 * in `tests/test-settings-export-redaction.mjs` (module.register).
 *
 * Why a loader stub instead of an in-test monkeypatch: ESM namespace objects
 * are frozen (`dialogs.showConfirm = fn` throws ERR_UNSUPPORTED_DIR_IMPORT-
 * style "Cannot assign to read only property"), and production code imports
 * showConfirm as a static binding. The seam has to move to resolution time.
 *
 * Shape mirrors the real module's public surface so any dynamic import from
 * js/settings/persistence.js keeps working; unused exports are inert.
 */

/** @type {{ message: string, opts: any }[]} */
export const calls = [];

/** @type {boolean | ((msg: string, opts: any) => boolean)} */
export let answer = false;

export function setAnswer(next) {
    answer = next;
}

export function resetCalls() {
    calls.length = 0;
}

export async function showConfirm(message, opts = {}) {
    calls.push({ message, opts });
    return typeof answer === 'function' ? Boolean(answer(message, opts)) : Boolean(answer);
}

export async function showAlert(message, opts = {}) {
    calls.push({ message, opts });
    return true;
}

export async function showPrompt(message, opts = {}) {
    calls.push({ message, opts });
    return null;
}

export function closeDialog() {}
