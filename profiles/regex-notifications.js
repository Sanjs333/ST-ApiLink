/** Suppress only the native regex reload notice for an unchanged preset during a connection switch. */
export function suppressUnchangedPresetRegexNotice({ toasts, readContext }) {
    let before;
    try { before = readContext(); } catch { return () => {}; }
    if (!before || typeof toasts?.info !== 'function') return () => {};

    const original = toasts.info;
    let active = true;
    function info(message, title, ...args) {
        if (active && title === before.title) {
            try {
                if (readContext()?.fingerprint === before.fingerprint) return;
            } catch { /* Keep the native notice if the current preset cannot be inspected. */ }
        }
        return Reflect.apply(original, this, [message, title, ...args]);
    }
    toasts.info = info;
    return () => {
        active = false;
        if (toasts.info === info) toasts.info = original;
    };
}
