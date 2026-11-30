const ATTRIBUTE_FIELDS = [
    ['#openrouter_provider_warning_text, #openrouter_provider_warning_chat, #nanogpt_provider_warning', 'title', {
        'Deselect inapplicable provider(s) or select an applicable provider to avoid a 404 error.': '取消选择不适用的服务商，或选择适用的服务商，以避免 404 错误。',
    }],
    ['#vertexai_express_project_id', 'placeholder', { 'Enter your Project ID': '请输入项目 ID' }],
    ['#vertexai_region', 'placeholder', {
        'e.g., global, us-central1, europe-west1, asia-northeast1': '例如 global、us-central1、europe-west1、asia-northeast1',
    }],
    ['#azure_deployment_name', 'placeholder', { 'your-deployment-name': '请输入部署名称' }],
];

const AZURE_MODEL_OPTION = '#azure_openai_model > option';
const TEXT_FIELDS = [
    ['#title_api', { 'API': 'API 连接' }],
    ['#koboldcpp_hint', {
        'KoboldCpp works better when you select the Text Completion API and then KoboldCpp as a type!': '建议使用“文本补全”API，并将类型设为 KoboldCpp，以获得更好的兼容性。',
    }],
    ['#siliconflow_form > h4', { 'SiliconFlow API Key': '硅基流动 API 密钥', 'SiliconFlow Model': '硅基流动模型' }],
    [AZURE_MODEL_OPTION, { 'None': '无' }],
];

// Only these selects define the labels below in core. Other model selects may
// group by upstream vendor name, which is not UI copy even if it matches a label.
const GROUP_SELECTOR = 'select:is(#model_openai_select, #model_claude_select, #model_ai21_select, #model_google_select, #model_perplexity_select, #model_cohere_select, #custom_prompt_post_processing) > optgroup';
const GROUP_LABELS = {
    'GPT-4 Turbo and GPT-4': 'GPT-4 Turbo 和 GPT-4',
    'Other': '其他',
    'External': '外部模型',
    'Versions': '版本',
    'Jamba (Latest)': 'Jamba（最新版）',
    'Jamba 1.6 (Deprecated)': 'Jamba 1.6（已弃用）',
    'Jamba 1.5 (Deprecated)': 'Jamba 1.5（已弃用）',
    'Jamba-Instruct (Deprecated)': 'Jamba-Instruct（已弃用）',
    'Perplexity Sonar Models': 'Perplexity Sonar 模型',
    'Offline Models': '离线模型',
    'Deprecated Models': '已弃用的模型',
    'Stable': '稳定版',
    'Nightly': '每日构建版',
    'With Tools': '使用工具',
    'No Tools': '不使用工具',
};

const TEXT_SELECTOR = TEXT_FIELDS.map(([selector]) => selector).join(', ');
const FIELD_SELECTOR = [...ATTRIBUTE_FIELDS.map(([selector]) => selector), TEXT_SELECTOR, GROUP_SELECTOR].join(', ');

/** Supplement missing zh-CN labels inside the native API drawer. */
export function installApiFieldLocalization(locale) {
    if (locale?.toLowerCase() !== 'zh-cn') return () => {};

    let drawer = null;
    // One owned write per field attribute or text node, not one entry per redraw.
    const changes = new Map();
    const read = (node, attribute) => attribute ? node.getAttribute(attribute) : node.data;
    function write(node, attribute, value) {
        if (attribute) node.setAttribute(attribute, value);
        else node.data = value;
    }
    function restore(node) {
        const change = changes.get(node);
        if (!change) return;
        changes.delete(node);
        const { attribute, original, localized } = change;
        if (read(node, attribute) === localized) write(node, attribute, original);
    }
    function localize(node, attribute, dictionary) {
        if (!dictionary) {
            restore(node);
            return;
        }
        const original = read(node, attribute);
        const change = changes.get(node);
        if (change?.localized === original) return;
        if (change) changes.delete(node);
        const key = attribute ? original : original.trim();
        if (key === null || !Object.hasOwn(dictionary, key)) return;
        const localized = attribute ? dictionary[key] : original.replace(key, () => dictionary[key]);
        changes.set(node, { attribute, original, localized });
        write(node, attribute, localized);
    }

    function localizeField(element) {
        for (const [selector, attribute, dictionary] of ATTRIBUTE_FIELDS) {
            if (element.matches(selector)) localize(element, attribute, dictionary);
        }
        if (element.matches(GROUP_SELECTOR)) {
            localize(element, 'label', element.hasAttribute('data-i18n') ? null : GROUP_LABELS);
        }
        for (const [selector, dictionary] of TEXT_FIELDS) {
            if (!element.matches(selector)) continue;
            // Azure inserts new Option(modelId || 'None', modelId || ''). An
            // explicit empty value is required, since an option without value
            // derives its value from the very text we would be changing.
            const isOption = selector === AZURE_MODEL_OPTION;
            const canTranslate = !isOption || (element.getAttribute('value') === ''
                && !element.hasAttribute('label') && element.childNodes.length === 1);
            const wrappers = isOption ? [] : element.querySelectorAll(':scope > span');
            for (const container of [element, ...wrappers]) {
                const ownedText = canTranslate && (container === element || !container.hasAttribute('data-i18n'));
                for (const node of container.childNodes) {
                    if (node.nodeType === Node.TEXT_NODE) localize(node, null, ownedText ? dictionary : null);
                }
            }
        }
    }

    const fieldsObserver = new MutationObserver(records => {
        if (!drawer?.isConnected) return;
        const candidates = new Set();
        const removed = [];
        for (const record of records) {
            const { target, type } = record;
            const element = type === 'characterData' ? target.parentElement : target;
            if (type === 'attributes') {
                if (element.matches(FIELD_SELECTOR)) candidates.add(element);
                else if (record.attributeName === 'data-i18n') {
                    const field = element.closest(TEXT_SELECTOR);
                    if (field) candidates.add(field);
                }
                continue;
            }
            const field = element?.closest(TEXT_SELECTOR);
            if (field) candidates.add(field);
            for (const node of record.addedNodes) {
                if (node.nodeType !== Node.ELEMENT_NODE || !drawer.contains(node)) continue;
                if (node.matches(FIELD_SELECTOR)) candidates.add(node);
                if (node.firstElementChild) node.querySelectorAll(FIELD_SELECTOR).forEach(field => candidates.add(field));
            }
            removed.push(...record.removedNodes);
        }
        // Release translated nodes removed from the drawer; also revert moved
        // nodes before reconsidering them in their new field context.
        if (removed.length) {
            for (const node of changes.keys()) {
                if (!drawer.contains(node) || removed.some(root => root.contains(node))) restore(node);
            }
        }
        for (const field of candidates) {
            if (drawer.contains(field)) localizeField(field);
        }
    });

    function syncDrawer() {
        const next = document.getElementById('rm_api_block');
        if (next !== drawer) {
            fieldsObserver.disconnect();
            for (const node of changes.keys()) restore(node);
            drawer = next;
            if (drawer) {
                fieldsObserver.observe(drawer, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                    attributeFilter: ['placeholder', 'title', 'label', 'value', 'data-i18n'],
                });
                drawer.querySelectorAll(FIELD_SELECTOR).forEach(localizeField);
            }
        }
        mountObserver.disconnect();
        if (!drawer) {
            // A temporary fallback for late insertion. Once mounted, no
            // page-wide subtree observation is needed.
            mountObserver.observe(document, { childList: true, subtree: true });
            return;
        }
        for (let ancestor = drawer.parentNode; ancestor; ancestor = ancestor.parentNode) {
            mountObserver.observe(ancestor, { childList: true });
        }
    }

    const mountObserver = new MutationObserver(syncDrawer);
    syncDrawer();
    return () => {
        fieldsObserver.disconnect();
        mountObserver.disconnect();
        for (const node of changes.keys()) restore(node);
        drawer = null;
    };
}
