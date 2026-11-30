// Core writes these errors directly into the Custom connection status or native toasts.
const CUSTOM_CONNECTION_MESSAGES = {
    'Choose a stored key for this connection before connecting.': '连接前，请先为此连接选择一个已保存的密钥。',
    'Choose a stored key before making this request.': '发送请求前，请先选择一个已保存的密钥。',
    'Choose an existing eligible Chat Completion key.': '请选择一个已保存且适用的聊天补全密钥。',
    'Choose an eligible Chat Completion key.': '请选择一个适用的聊天补全密钥。',
    'The API root changed. Select a key again to approve the new root.': 'API 基础地址已更改，请重新选择密钥以确认新地址。',
    'The connection changed. Select its key again.': '连接已更改，请重新选择密钥。',
    'The key is not approved for this exact API root. Select it again.': '此密钥未绑定到当前 API 基础地址，请重新选择。',
    'The profile key is not approved for this API root.': '此方案的密钥未绑定到当前 API 基础地址。',
    'The selected key no longer exists. Choose a stored key.': '所选密钥已不存在，请重新选择一个已保存的密钥。',
    'The profile key no longer exists. Choose a stored key.': '此方案保存的密钥已不存在，请重新选择。',
    'The captured Custom key no longer exists.': '此前保存的自定义连接密钥已不存在。',
    'The captured Custom key no longer exists. Choose a stored key.': '此前保存的自定义连接密钥已不存在，请重新选择。',
    'This provider requires a key.': '此服务商需要 API 密钥。',
    'This connection does not accept a key.': '此连接不接受密钥。',
    'This setup does not accept a key.': '此连接配置不接受密钥。',
    'Could not save the connection key.': '无法保存连接密钥。',
    'No managed Custom connection is selected.': '未选择受管理的自定义连接。',
    'Select Chat Completion → Custom before choosing a provider setup.': '请先选择“聊天补全 → 自定义”，再选择服务商配置。',
    'This provider has neither a registration nor a saved connection.': '此服务商未注册，也没有已保存的连接配置。',
    'Unsupported Custom provider state version.': '不支持此版本的自定义服务商配置。',
    'Unsupported Custom provider state version. Keep this record and use a supporting build.': '不支持此版本的自定义服务商配置。请保留这条记录，并使用支持该配置的酒馆版本。',
    'Unsupported Custom authentication envelope.': '不支持此自定义连接的认证配置格式。',
    'Use an HTTP(S) API root without credentials, a query, or a fragment.': '请输入 HTTP(S) API 基础地址，不要包含用户名、密码、查询参数或片段。',
    'Use the API root, not the /chat/completions URL.': '请输入 API 基础地址，不要包含 /chat/completions 路径。',
    'Credential headers are reserved for the core key picker.': '认证请求头由密钥选择器管理，请勿在附加参数中设置。',
    'The key header of this connection is reserved for the core key picker.': '此连接的密钥请求头由密钥选择器管理，请勿在附加参数中设置。',
    'Local connection metadata cannot be included in the upstream body.': '不能在发往 API 的请求体中包含本地连接元数据。',
    'Invalid YAML in custom_include_headers.': '附加请求头的 YAML 格式无效。',
    'Invalid YAML in custom_include_body.': '附加请求体参数的 YAML 格式无效。',
    'Invalid YAML in custom_exclude_body.': '要排除的请求体参数的 YAML 格式无效。',
    'custom_include_headers must be YAML text.': '附加请求头必须使用 YAML 文本。',
    'custom_include_body must be YAML text.': '附加请求体参数必须使用 YAML 文本。',
    'custom_exclude_body must be YAML text.': '要排除的请求体参数必须使用 YAML 文本。',
    'custom_include_headers must be a YAML mapping or an array of mappings.': '附加请求头必须是 YAML 映射或由映射组成的列表。',
    'custom_include_body must be a YAML mapping or an array of mappings.': '附加请求体参数必须是 YAML 映射或由映射组成的列表。',
    'custom_exclude_body must contain field names.': '请填写要从请求体中排除的字段名。',
};

const API_LOCALE = {
    ...CUSTOM_CONNECTION_MESSAGES,
    'Not checked; use Test Message': '尚未检查连接，请使用“发送测试消息”验证。',
    'API': 'API 来源',
    'OpenAI-compatible': '兼容 OpenAI',
    'Other Providers': '其他服务商',
    'SiliconFlow Endpoint': '硅基流动接入点',
    'Global (siliconflow.com)': '国际站（siliconflow.com）',
    'China (siliconflow.cn)': '中国站（siliconflow.cn）',
    'MiniMax API Key': 'MiniMax API 密钥',
    'MiniMax Endpoint': 'MiniMax 接入点',
    'Global (minimax.io)': '国际站（minimax.io）',
    'China (minimaxi.com)': '中国站（minimaxi.com）',
    'MiniMax Model': 'MiniMax 模型',
    'Force NanoGPT pay-as-you-go billing for this request.': '强制本次请求使用 NanoGPT 按量计费。',
    'Use pay-as-you-go billing': '使用按量计费',
    'Cloudflare Workers AI API Key': 'Cloudflare Workers AI API 密钥',
    'Cloudflare Account ID': 'Cloudflare 账户 ID',
    'e.g. 023e105f4ecef8ad9ca31a8372d0c353': '例如 023e105f4ecef8ad9ca31a8372d0c353',
    'Workers AI Model': 'Workers AI 模型',
    'Documentation': '文档',
    'Support': '技术支持',
    'Added by the extension': '由扩展提供',
    'Pollinations Endpoint': 'Pollinations 接入点',
    'Anonymous (No Key)': '匿名使用（无需密钥）',
    'Authenticated (API Key)': '身份验证（需要 API 密钥）',
    'Model Sorting': '模型排序',
    'Prompt Price (cheapest)': '输入价格（由低到高）',
    'Completion Price (cheapest)': '输出价格（由低到高）',
    'Unlabeled': '未命名',
    'Reset provider defaults?': '恢复服务商默认设置？',
    'This replaces the connection fields. Your stored keys are kept.': '此操作会覆盖当前连接设置，已保存的密钥将保留。',
    'Forget saved setup?': '清理已保存的服务商设置？',
    'Please provide a name for the new connection profile.': '请输入新连接方案的名称。',
    'No profile selected.': '未选择连接方案。',
};

const PROVIDER_WARNING = 'Deselect inapplicable provider(s) or select an applicable provider to avoid a 404 error.';
const ATTRIBUTES = [
    ['#openrouter_provider_warning_text, #openrouter_provider_warning_chat, #nanogpt_provider_warning', 'title', PROVIDER_WARNING, '取消选择不适用的服务商，或选择适用的服务商，以避免 404 错误。'],
    ['#vertexai_express_project_id', 'placeholder', 'Enter your Project ID', '请输入项目 ID'],
    ['#vertexai_region', 'placeholder', 'e.g., global, us-central1, europe-west1, asia-northeast1', '例如 global、us-central1、europe-west1、asia-northeast1'],
];

const STATIC_TEXT = [
    ['#koboldcpp_hint', 'KoboldCpp works better when you select the Text Completion API and then KoboldCpp as a type!', '建议使用“文本补全”API，并将类型设为 KoboldCpp，以获得更好的兼容性。'],
    ['#siliconflow_form > h4', 'SiliconFlow API Key', '硅基流动 API 密钥'],
    ['#siliconflow_form > h4', 'SiliconFlow Model', '硅基流动模型'],
];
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

// These messages bypass the host's translation API. Match whole strings only.
const POPUP_MESSAGES = {
    'Preset name already exists. Overwrite?': '预设名称已存在，要覆盖吗？',
};
const TOAST_MESSAGES = {
    'Connection profile reloaded': '已重新加载连接方案',
    'Connection profile updated': '已更新连接方案',
    'Connection profile renamed.': '已重命名连接方案。',
    'Name cannot be empty.': '名称不能为空。',
    'A profile with the same name already exists.': '已存在同名连接方案。',
    'Included settings list updated': '已更新随方案保存的设置',
    'Press "Update" to record them into the profile.': '点击“更新”将这些设置保存到连接方案。',
    'Connection profile no longer exists.': '此连接方案已不存在。',
    'Please provide a name for the new connection profile.': API_LOCALE['Please provide a name for the new connection profile.'],
    'No profile selected.': API_LOCALE['No profile selected.'],
};

export { API_LOCALE };

export function installApiLocalization(locale) {
    if (locale !== 'zh-cn') return () => {};

    const restored = [];
    function localizeAttribute(node, attribute, original, localized) {
        if (node.getAttribute(attribute) !== original) return;
        node.setAttribute(attribute, localized);
        restored.push(() => {
            if (node.getAttribute(attribute) === localized) node.setAttribute(attribute, original);
        });
    }
    for (const [selector, attribute, original, localized] of ATTRIBUTES) {
        for (const node of document.querySelectorAll(selector)) localizeAttribute(node, attribute, original, localized);
    }
    for (const [selector, original, localized] of STATIC_TEXT) {
        for (const node of document.querySelectorAll(selector)) {
            for (const text of node.childNodes) {
                if (text.nodeType !== 3 || text.data.trim() !== original) continue;
                const before = text.data;
                const after = before.replace(original, localized);
                text.data = after;
                restored.push(() => { if (text.data === after) text.data = before; });
            }
        }
    }
    const groupSelector = '#rm_api_block select:is([id^="model_"][id$="_select"], #custom_prompt_post_processing) > optgroup[label]:not([data-i18n])';
    for (const group of document.querySelectorAll(groupSelector)) {
        const original = group.label;
        if (Object.hasOwn(GROUP_LABELS, original)) localizeAttribute(group, 'label', original, GROUP_LABELS[original]);
    }

    const inlineSelector = '#custom_provider_error';
    const toastSelector = '#toast-container :is(.toast-title, .toast-message)';
    const errorToastSelector = '#toast-container .toast-error .toast-message';
    const selector = `${inlineSelector}, ${toastSelector}, dialog.popup .popup-content, #dialogue_popup_text`;
    const inlineRestores = new WeakMap();
    function localize(node) {
        const inline = node.matches(inlineSelector);
        // Watch in-place text edits only for the status field, not for the entire page.
        if (inline) observer.observe(node, { characterData: true, subtree: true });
        if (node.children.length) return;
        const original = node.textContent;
        const text = original.trim();
        const dictionary = inline ? CUSTOM_CONNECTION_MESSAGES : node.matches(toastSelector) ? TOAST_MESSAGES : POPUP_MESSAGES;
        let localized = Object.hasOwn(dictionary, text) ? dictionary[text] : null;
        if (localized === null && node.matches(errorToastSelector) && Object.hasOwn(CUSTOM_CONNECTION_MESSAGES, text)) {
            localized = CUSTOM_CONNECTION_MESSAGES[text];
        }
        if (localized === null) return;
        node.textContent = localized;
        if (inline) inlineRestores.set(node, { original, localized });
    }
    const observer = new MutationObserver(records => {
        for (const { target, addedNodes } of records) {
            const element = target.nodeType === 3 ? target.parentElement : target;
            if (element?.matches?.(selector)) localize(element);
            for (const node of addedNodes) {
                if (node.nodeType !== 1 || !node.isConnected) continue;
                if (node.matches(selector)) localize(node);
                node.querySelectorAll(selector).forEach(localize);
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll(selector).forEach(localize);
    return () => {
        observer.disconnect();
        for (const node of document.querySelectorAll(inlineSelector)) {
            const entry = inlineRestores.get(node);
            if (entry && node.textContent === entry.localized) node.textContent = entry.original;
        }
        restored.forEach(restore => restore());
    };
}
