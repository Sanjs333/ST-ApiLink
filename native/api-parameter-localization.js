// Only repair mapping separators in the native zh-cn YAML examples, not the surrounding prose.
const EXAMPLES = {
    custom_include_body: /^(top_k|repetition_penalty)：[ \t]*/gm,
    custom_include_headers: /^(CustomHeader|AnotherHeader)：[ \t]*/gm,
};
const SELECTOR = Object.keys(EXAMPLES)
    .map(id => `textarea#${id}[data-i18n="[placeholder]${id}_desc"]`)
    .join(', ');

/**
 * @param {string} locale The current host locale.
 * @returns {() => void} Disconnects the observer and restores any placeholders still owned by this patch.
 */
export function installApiParameterLocalization(locale) {
    if (locale !== 'zh-cn') return () => {};

    const patched = new Map();

    function restore(node) {
        const entry = patched.get(node);
        if (!entry) return;
        patched.delete(node);
        if (node.getAttribute('placeholder') === entry.corrected) {
            node.setAttribute('placeholder', entry.original);
        }
    }

    function correct(node) {
        if (!document.contains(node) || !node.matches(SELECTOR)) {
            restore(node);
            return;
        }

        const original = node.getAttribute('placeholder');
        if (original === patched.get(node)?.corrected) return;
        patched.delete(node);
        if (original === null) return;

        const corrected = original.replace(EXAMPLES[node.id], '$1: ');
        if (corrected === original) return;
        patched.set(node, { original, corrected });
        node.setAttribute('placeholder', corrected);
    }

    // The host may translate before insertion or rewrite the placeholder afterward.
    // Leave data-i18n intact so our writes do not retrigger host translation.
    const observer = new MutationObserver(records => {
        const candidates = new Set();
        let removed = false;
        for (const record of records) {
            if (record.type === 'attributes') {
                if (patched.has(record.target) || record.target.matches(SELECTOR)) candidates.add(record.target);
                continue;
            }
            removed ||= record.removedNodes.length > 0;
            for (const node of record.addedNodes) {
                if (node.nodeType !== 1 || !document.contains(node)) continue;
                if (node.matches(SELECTOR)) candidates.add(node);
                node.querySelectorAll(SELECTOR).forEach(field => candidates.add(field));
            }
        }
        candidates.forEach(correct);
        if (removed) {
            // Avoid retaining fields from closed dialogs. Moves within the document are fine.
            for (const node of patched.keys()) {
                if (!document.contains(node)) restore(node);
            }
        }
    });
    observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['placeholder', 'data-i18n', 'id'],
    });
    document.querySelectorAll(SELECTOR).forEach(correct);

    return () => {
        observer.disconnect();
        for (const node of patched.keys()) restore(node);
    };
}
