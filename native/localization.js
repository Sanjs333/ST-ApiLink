

const DETAILS_SELECTOR = '#connection_profile_details_content';
const LABELS = {
    'Custom connection': '自定义连接',
    'API': 'API 来源',
    'Server URL': 'API 地址',
    'Settings Preset': '参数预设',
    'Model': '模型',
    'Proxy Preset': '反向代理预设',
    'Use System Prompt': '使用系统提示词',
    'System Prompt Name': '系统提示词预设',
    'Instruct Mode': '指令模式',
    'Instruct Template': '指令模板',
    'Context Template': '上下文模板',
    'Tokenizer': '分词器',
    'Custom Stopping Strings': '自定义停止字符串',
    'Start Reply With': '回复起始内容',
    'Reasoning Template': '推理模板',
    'Prompt Post-Processing': '提示词后处理',
    'Secret': 'API 密钥',
    'Regex Preset': '正则预设',
    'Omitted Settings:': '未随方案保存的设置',
};
const EXCLUDED_CONNECTION = 'Excluded: keep the current connection. Background requests require a complete override.';
const UNAVAILABLE_SUFFIX = ' (extension unavailable)';

const isZhCn = locale => typeof locale === 'string' && locale.toLowerCase() === 'zh-cn';
const readText = node => node.data;
const writeText = (node, data) => { node.data = data; };

function translateValue(key, value, profile) {
    // The host uses <Empty> for a saved empty string, but the same literal can be user input.
    const emptyField = key === 'Custom Stopping Strings' ? 'stop-strings' : key === 'Start Reply With' ? 'start-reply-with' : null;
    if (emptyField && value === '<Empty>' && profile?.[emptyField] === '') return '（空）';
    if ((key === 'Use System Prompt' || key === 'Instruct Mode') && (value === 'true' || value === 'false')) return value === 'true' ? '启用' : '关闭';
    if (key !== 'Custom connection') return value;
    const snapshot = profile?.['custom-connection'];
    if (snapshot?.excluded === true && value === EXCLUDED_CONNECTION) return '未保存连接设置：沿用当前连接。后台请求需要提供完整的连接配置。';
    if (!snapshot?.settings) return value;

    const base = `${snapshot.provider?.label ?? 'Manual'} · ${snapshot.settings.custom_url} · ${snapshot.settings.custom_model}`;
    if (!snapshot.provider && value === base.trim()) return `手动配置${value.slice('Manual'.length)}`;
    if (snapshot.provider && value === `${base}${UNAVAILABLE_SUFFIX}`.trim()) {
        return `${value.slice(0, -UNAVAILABLE_SUFFIX.length)}（服务商扩展未启用）`;
    }
    return value;
}

function singleTextChild(element) {
    const text = [...element.childNodes].filter(node => node.nodeType === 3 && node.data.trim());
    return text.length === 1 ? text[0] : null;
}

function translateDetails(details, profile, read = readText, write = writeText) {
    const replace = (node, translate) => {
        if (node?.nodeType !== 3) return;
        const [, leading, value, trailing] = read(node).match(/^(\s*)([\s\S]*?)(\s*)$/);
        const translated = translate(value);
        if (translated !== value) write(node, leading + translated + trailing);
    };

    if (!details.children.length) {
        replace(singleTextChild(details), value => value === 'No profile selected' ? '未选择连接方案' : value);
        return;
    }
    for (const label of details.querySelectorAll('strong[data-i18n]')) {
        const key = label.getAttribute('data-i18n');
        if (!Object.hasOwn(LABELS, key)) continue;
        replace(singleTextChild(label), () => `${LABELS[key]}：`);
        if (key === 'Omitted Settings:') {
            const omitted = label.nextElementSibling;
            if (omitted?.tagName !== 'SPAN' || omitted.children.length) continue;
            replace(singleTextChild(omitted), value => {
                const names = value.split(', ');
                // The host emits a list of fixed setting labels, not saved setting values.
                return names.every(name => name !== key && Object.hasOwn(LABELS, name))
                    ? names.map(name => LABELS[name]).join('、') : value;
            });
        } else {
            // In view.html the setting value is the text immediately after its label.
            replace(label.nextSibling, value => translateValue(key, value, profile));
        }
    }
}

/** Translate a single native details render without changing saved or user-entered values. */
export function localizeConnectionDetails(details, profile = null, locale = details?.ownerDocument.documentElement?.lang) {
    if (details && isZhCn(locale)) translateDetails(details, profile);
}

/** Pass the host locale explicitly, or fall back to the root document's language at install time. */
export function installConnectionDetailsLocalization({
    root = document,
    getProfile = () => null,
    locale = (root.ownerDocument ?? root).documentElement?.lang,
} = {}) {
    if (!isZhCn(locale)) return () => {};

    const documentRef = root.ownerDocument ?? root;
    const findDetails = scope => scope.matches?.(DETAILS_SELECTOR) ? scope : scope.querySelector(DETAILS_SELECTOR);
    const drawer = root.querySelector('#sys-settings-button') ?? root.querySelector('#rm_api_block');
    const initialDetails = findDetails(root);
    // Watch the drawer's mount for replacements, but limit text observation to the details.
    const mount = drawer?.parentNode;
    const scope = mount && (!initialDetails || mount.contains(initialDetails)) ? mount : root;
    let details = null;
    let changed = new Map();

    function restoreUntracked(next) {
        for (const [node, { original, translated }] of changed) {
            if (!next.has(node) && node.data === translated) node.data = original;
        }
        changed = next;
    }

    function forgetHostEdits(records) {
        // A host write owns the text again, even if it wrote the same visible string.
        for (const record of records) if (record.type === 'characterData') changed.delete(record.target);
    }

    function refresh() {
        const nextDetails = findDetails(scope);
        if (nextDetails !== details) {
            detailsObserver.disconnect();
            details = nextDetails;
            if (details) detailsObserver.observe(details, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-i18n'] });
        }
        const next = new Map();
        if (details) {
            const read = node => {
                const entry = changed.get(node);
                return entry?.translated === node.data ? entry.original : node.data;
            };
            translateDetails(details, getProfile(), read, (node, translated) => {
                next.set(node, { original: read(node), translated });
                if (node.data !== translated) writeText(node, translated);
            });
        }
        restoreUntracked(next);
        // Only our synchronous Text.data writes are queued here; don't reprocess them.
        detailsObserver.takeRecords();
    }

    const detailsObserver = new documentRef.defaultView.MutationObserver(records => {
        forgetHostEdits(records);
        refresh();
    });
    const mountObserver = new documentRef.defaultView.MutationObserver(records => {
        if ((details && !scope.contains(details)) || records.some(record => !details?.contains(record.target)
            && [...record.addedNodes].some(node => node.nodeType === 1 && findDetails(node)))) {
            forgetHostEdits(detailsObserver.takeRecords());
            refresh();
        }
    });
    if (!scope.matches?.(DETAILS_SELECTOR)) mountObserver.observe(scope, { childList: true, subtree: true });
    refresh();
    return () => {
        mountObserver.disconnect();
        forgetHostEdits(detailsObserver.takeRecords());
        detailsObserver.disconnect();
        restoreUntracked(new Map());
    };
}

/** Translate only this extension's keys, preserving controls inserted into native headings. */
export function localizeOwnNodes(root, dictionary, translate) {
    for (const node of root.querySelectorAll('[data-i18n]')) {
        for (const token of node.getAttribute('data-i18n').split(';')) {
            const attribute = token.match(/^\[([^\]]+)\](.+)$/);
            const key = attribute ? attribute[2] : token;
            if (!Object.hasOwn(dictionary, key)) continue;
            const value = translate(key, key);
            if (value === key) continue;
            if (attribute) { node.setAttribute(attribute[1], value); continue; }
            const text = [...node.childNodes].find(child => child.nodeType === 3 && child.textContent.trim());
            if (text) text.nodeValue = value;
            else if (!node.children.length) node.textContent = value;
        }
    }
}
