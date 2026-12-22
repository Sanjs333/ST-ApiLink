import { createPickerPositioner } from './picker-position.js';

const DEFAULT_SELECTORS = [
    '#connection_profiles',
    '#custom_credential_select',
    '#openai_api select[id^="model_"][id$="_select"]',
];
const WINDOW_SIZE = 80;
const OVERSCAN = 20;
let nextId = 0;
const installedPickers = new WeakMap();
const openedPickers = new WeakMap();
const CONTROL_APPEARANCE = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-indent',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'box-shadow', 'text-shadow'];

function colorChannels(value) {
    const match = value?.match(/^rgba?\(([^)]+)\)$/);
    return match ? match[1].split(/[,\s/]+/).filter(Boolean).map(Number) : null;
}

function colorLuminance(value) {
    const channels = colorChannels(value);
    if (!channels) return null;
    return channels.slice(0, 3).reduce((sum, channel, index) => {
        const normalized = channel / 255;
        return sum + (normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
    }, 0);
}

function hasVisibleColor(value) {
    return Boolean(value) && value !== 'transparent' && colorChannels(value)?.[3] !== 0
        && !/\/\s*0(?:\.0+)?%?\s*\)$/.test(value);
}

function readableSurface(color, backgrounds, minimumAlpha = .88) {
    const foreground = colorLuminance(color);
    const contrasting = foreground !== null && foreground < .179 ? [255, 255, 255] : [0, 0, 0];
    let channels = backgrounds.filter(hasVisibleColor).map(colorChannels).find(Boolean) ?? contrasting;
    const luminance = colorLuminance(`rgb(${channels.slice(0, 3).join(',')})`);
    if (foreground !== null && (Math.max(foreground, luminance) + .05) / (Math.min(foreground, luminance) + .05) < 4.5) {
        channels = contrasting;
    }
    return `rgba(${channels.slice(0, 3).join(',')},${Math.max(channels[3] ?? 1, minimumAlpha)})`;
}

function readableText(color, background) {
    const foreground = colorLuminance(color), luminance = colorLuminance(background);
    if (foreground === null || luminance === null || (Math.max(foreground, luminance) + .05) / (Math.min(foreground, luminance) + .05) >= 4.5) return color;
    return luminance > .18 ? 'rgb(0,0,0)' : 'rgb(255,255,255)';
}

export function syncPickerTheme(panel, control, { trigger, search } = {}) {
    const documentRef = control.ownerDocument;
    const windowRef = documentRef.defaultView;
    if (!documentRef.documentElement) return;
    const drawer = control.closest('.drawer-content') ?? documentRef.querySelector('.drawer-content');
    const sampleRoot = control.parentElement ?? drawer ?? documentRef.body;
    const probes = [];
    const probe = (tag, className, type) => {
        const node = documentRef.createElement(tag);
        node.className = className;
        if (type) node.type = type;
        node.dataset.cwUi = '';
        node.style.cssText = 'position:absolute!important;left:-9999px!important;top:-9999px!important;visibility:hidden!important;pointer-events:none!important;';
        probes.push(node);
        sampleRoot.append(node);
        return node;
    };
    try {
        const controlStyle = windowRef.getComputedStyle(control);
        const drawerStyle = windowRef.getComputedStyle(drawer ?? documentRef.body);
        const inputProbe = probe('input', 'text_pole', 'text');
        const buttonProbe = probe('div', 'menu_button');
        const colorProbe = probe('span', '');
        const inputStyle = windowRef.getComputedStyle(inputProbe);
        const buttonStyle = windowRef.getComputedStyle(buttonProbe);
        const resolvedColors = new Map();
        const resolve = value => {
            if (!value || !windowRef.CSS.supports('color', value)) return '';
            if (resolvedColors.has(value)) return resolvedColors.get(value);
            colorProbe.style.setProperty('color', value, 'important');
            const color = windowRef.getComputedStyle(colorProbe).color;
            resolvedColors.set(value, color);
            return color;
        };
        const variable = name => resolve(controlStyle.getPropertyValue(name).trim());
        const backdrop = [...documentRef.querySelectorAll('.drawer-content')].map(node => windowRef.getComputedStyle(node)).find(style => style.backgroundImage !== 'none');
        const panelBackground = variable('--gr-panel-bg');
        let foreground = variable('--gr-panel-text') || drawerStyle.color || controlStyle.color;
        let background = readableSurface(foreground, [panelBackground, variable('--SmartThemeBlurTintColor'), drawerStyle.backgroundColor]);
        const controlFill = colorChannels(controlStyle.backgroundColor);
        const controlLuminance = colorLuminance(controlStyle.backgroundColor);
        const panelLuminance = colorLuminance(background);
        // Some custom CSS recolors controls without updating the panel theme variables.
        // Follow an opaque control only across a light/dark mismatch; keep explicit panel themes and images.
        const useControlSurface = !hasVisibleColor(panelBackground) && !backdrop && controlFill && (controlFill[3] ?? 1) === 1
            && controlLuminance !== null && panelLuminance !== null && (controlLuminance < .179) !== (panelLuminance < .179);
        if (useControlSurface) {
            background = controlStyle.backgroundColor;
            // Match the control's actual text color as well as its custom background.
            foreground = variable('--gr-panel-text') || controlStyle.color || foreground;
        }
        const inputColor = inputStyle.color || foreground;
        const selectColor = controlStyle.color || foreground;
        // `background` can paint an image or gradient while leaving the color layer transparent.
        const controlBackground = (color, fill) => hasVisibleColor(fill) ? fill : readableSurface(color, [background], 1);
        const inputBackground = controlBackground(inputColor, inputStyle.backgroundColor);
        const selectBackground = controlBackground(selectColor, controlStyle.backgroundColor);
        const hoverBackground = variable('--gr-hover-bg') || variable('--SmartThemeQuoteColor') || buttonStyle.backgroundColor || background;
        const selectedBackground = variable('--gr-selected-bg') || hoverBackground;
        const hoverColor = readableText(variable('--gr-primary-accent') || foreground, hoverBackground);
        const selectedColor = readableText(variable('--gr-primary-accent') || foreground, selectedBackground);
        const headingColor = variable('--SmartThemeQuoteColor') || foreground;
        const variables = {
            '--cw-picker-panel-fg': foreground,
            '--cw-picker-panel-bg': background,
            '--cw-picker-panel-border': variable('--gr-panel-border') || controlStyle.borderColor || drawerStyle.borderColor,
            '--cw-picker-heading-fg': headingColor,
            '--cw-picker-input-fg': inputColor,
            '--cw-picker-input-bg': inputBackground,
            '--cw-picker-control-fg': selectColor,
            '--cw-picker-control-bg': selectBackground,
            '--cw-picker-hover-fg': hoverColor,
            '--cw-picker-hover-bg': readableSurface(hoverColor, [hoverBackground, background], 1),
            '--cw-picker-selected-fg': selectedColor,
            '--cw-picker-selected-bg': readableSurface(selectedColor, [selectedBackground, background], 1),
        };
        // Computed styles are live; finish reading before applying the copies.
        const appearances = {
            control: Object.fromEntries(CONTROL_APPEARANCE.map(property => [property, controlStyle.getPropertyValue(property)])),
            input: Object.fromEntries(CONTROL_APPEARANCE.map(property => [property, inputStyle.getPropertyValue(property)])),
        };
        const inputHeight = search ? inputProbe.offsetHeight : 0;
        const arrowStyle = Object.fromEntries(['backgroundImage', 'backgroundSize', 'backgroundPosition', 'borderTopWidth', 'borderRightWidth',
            'borderBottomWidth', 'borderLeftWidth', 'paddingRight'].map(property => [property, controlStyle[property]]));
        const backdropStyle = Object.fromEntries(['background-image', 'background-size', 'background-position', 'background-repeat']
            .map(property => [property, backdrop?.getPropertyValue(property)]));
        for (const target of [panel, trigger, search].filter(Boolean)) {
            for (const [name, value] of Object.entries(variables)) target.style.setProperty(name, value);
        }
        panel.style.setProperty('color', foreground, 'important');
        panel.style.setProperty('background-color', background, 'important');
        panel.style.setProperty('border-color', variables['--cw-picker-panel-border'], 'important');
        panel.style.setProperty('background-clip', 'border-box', 'important');
        for (const [target, kind] of [[trigger, 'control'], [search, 'input']]) {
            if (!target) continue;
            target.style.setProperty('color', variables[`--cw-picker-${kind}-fg`], 'important');
            target.style.setProperty('background-color', variables[`--cw-picker-${kind}-bg`], 'important');
            target.style.setProperty('background-image', 'none', 'important');
            target.style.setProperty('background-clip', 'border-box', 'important');
            for (const [property, value] of Object.entries(appearances[kind])) target.style.setProperty(property, value, 'important');
        }
        if (search) {
            if (inputHeight > 0) search.style.setProperty('height', `${inputHeight}px`, 'important');
            else search.style.removeProperty('height');
        }
        if (trigger) {
            const imageUrl = arrowStyle.backgroundImage.match(/^url\((?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^)]*))\)$/)?.slice(1).find(value => value !== undefined)?.trim();
            const fixedSvgArrow = imageUrl && (/^data:image\/svg\+xml[;,]/i.test(imageUrl) || /\.svg(?:[?#].*)?$/i.test(imageUrl))
                && /^\d+(?:\.\d+)?px\s+\d+(?:\.\d+)?px$/.test(arrowStyle.backgroundSize);
            const customArrow = imageUrl && (control.hasAttribute('data-st-select-styler-processed') || fixedSvgArrow);
            trigger.style.setProperty('--cw-picker-arrow-image', customArrow ? arrowStyle.backgroundImage : 'url("/img/down-arrow.svg")');
            trigger.style.setProperty('--cw-picker-arrow-size', customArrow ? arrowStyle.backgroundSize : '8px 5px');
            trigger.style.setProperty('--cw-picker-arrow-position', customArrow ? arrowStyle.backgroundPosition : 'right 6px center');
            trigger.style.setProperty('--cw-picker-arrow-inset', [arrowStyle.borderTopWidth, arrowStyle.borderRightWidth, arrowStyle.borderBottomWidth, arrowStyle.borderLeftWidth].join(' '));
            const arrowWidth = customArrow ? parseFloat(arrowStyle.backgroundSize) || 8 : 8;
            const caption = trigger.querySelector('.cw-picker-caption');
            if (caption) caption.style.paddingInlineEnd = `${Math.max(0, arrowWidth + 6 - (parseFloat(arrowStyle.paddingRight) || 0))}px`;
        }
        panel.style.setProperty('background-image', backdropStyle['background-image'] || 'none', 'important');
        for (const property of ['background-size', 'background-position', 'background-repeat']) {
            if (backdrop) panel.style.setProperty(property, backdropStyle[property], 'important');
            else panel.style.removeProperty(property);
        }
    } finally {
        probes.forEach(node => node.remove());
    }
}

function hasOtherPicker(select) {
    return select.classList.contains('select2-hidden-accessible')
        || select.hasAttribute('data-select2-id')
        || select.nextElementSibling?.classList.contains('select2-container')
        || select.hasAttribute('data-st-select-styler-processed');
}

function selectLabel(select) {
    const ariaLabel = select.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel;
    const filter = select.ownerDocument.defaultView.NodeFilter;
    const labels = Array.from(select.labels ?? []).map(item => {
        const walker = select.ownerDocument.createTreeWalker(item, filter.SHOW_ELEMENT | filter.SHOW_TEXT, {
            acceptNode: node => node.nodeType === 3 ? filter.FILTER_ACCEPT
                : node.tagName === 'SELECT' || node.classList.contains('cw-picker') ? filter.FILTER_REJECT : filter.FILTER_SKIP,
        });
        let text = '';
        for (let node = walker.nextNode(); node; node = walker.nextNode()) text += node.textContent;
        return text.trim();
    }).filter(Boolean);
    return labels.join(' ') || select.title || '选择选项';
}

function select2Containers(select) {
    const containers = new Set();
    const rendered = select.id ? select.ownerDocument.getElementById(`select2-${select.id}-container`) : null;
    const labelled = rendered?.closest('.select2-container');
    if (labelled) return [labelled];
    for (const direction of ['nextElementSibling']) {
        let node = select[direction];
        for (let index = 0; node && index < 3; index++, node = node[direction]) {
            if (node.tagName === 'SELECT') break;
            if (node.classList.contains('select2-container')) containers.add(node);
            if (!node.classList.contains('cw-picker') && !node.classList.contains('select2-container')) break;
        }
    }
    return [...containers];
}

/** Retain native options and events. Only opted-in dialogs use the multi-select picker. */
export function installSearchableSelects({ root = document, selectors = DEFAULT_SELECTORS, autoGroup = false, replaceExisting = false, nativeControl = false, allowMultiple = false, onError = console.error } = {}) {
    const documentRef = root.ownerDocument ?? root;
    const windowRef = documentRef.defaultView;
    const selector = Array.isArray(selectors) ? selectors.join(',') : selectors;
    const pickers = new Map();
    let opened = null;
    let scanTimer = null;
    let destroyed = false;

    function report(error) {
        try { onError?.(error); } catch { /* An error reporter cannot interrupt the UI. */ }
    }

    function createPicker(select) {
        const multiple = select.multiple;
        const superseded = new Map();
        let select2Visibility = null;
        let existingHeight = 0;
        const concealExisting = () => {
            if (!replaceExisting) return;
            for (const container of select2Containers(select)) {
                const selection = container.querySelector('.select2-selection') ?? container;
                const height = selection.offsetHeight || parseFloat(windowRef.getComputedStyle(selection).height);
                if (height > 1) existingHeight = height;
                if (!superseded.has(container)) superseded.set(container, container.classList.contains('cw-picker-superseded'));
                if (!container.classList.contains('cw-picker-superseded')) container.classList.add('cw-picker-superseded');
            }
            if (nativeControl && select.classList.contains('select2-hidden-accessible')) {
                select2Visibility ??= { tabIndex: select.getAttribute('tabindex'), ariaHidden: select.getAttribute('aria-hidden') };
                select.classList.remove('select2-hidden-accessible');
                if (select.tabIndex < 0) select.tabIndex = 0;
                if (select.getAttribute('aria-hidden') === 'true') select.removeAttribute('aria-hidden');
            }
        };
        const previousSize = { width: select.offsetWidth, height: select.offsetHeight };
        const previousContainer = replaceExisting ? select2Containers(select)[0] : null;
        const initialSize = previousContainer?.offsetWidth > 1 ? { width: previousContainer.offsetWidth, height: previousContainer.offsetHeight } : previousSize;
        const savedTabIndex = select.getAttribute('tabindex');
        const savedAriaHidden = select.getAttribute('aria-hidden');
        const savedTriggerAttributes = new Map(['aria-haspopup', 'aria-expanded', 'aria-controls'].map(name => [name, select.getAttribute(name)]));
        if (nativeControl) select.setAttribute('data-cw-picker-native-control', '');
        else select.classList.add('cw-picker-native');
        concealExisting();
        const initialStyle = windowRef.getComputedStyle(select);
        const parentStyle = windowRef.getComputedStyle(select.parentElement);
        const parentWidth = select.parentElement.clientWidth - (parseFloat(parentStyle.paddingLeft) || 0) - (parseFloat(parentStyle.paddingRight) || 0);
        const id = `cw-picker-${++nextId}`;
        const wrapper = nativeControl ? select : documentRef.createElement('div');
        const trigger = nativeControl ? select : documentRef.createElement('button');
        if (!nativeControl) {
            wrapper.className = 'cw-picker';
            wrapper.style.margin = initialStyle.margin;
            if (select.classList.contains('flex1')) wrapper.classList.add('flex1');
            else wrapper.style.width = select.style.width || (!initialSize.width || Math.abs(initialSize.width - parentWidth) < 2 ? '100%' : `${initialSize.width}px`);
            wrapper.dataset.cwUi = '';
            trigger.type = 'button';
            trigger.className = 'cw-picker-trigger text_pole';
        }
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', `${id}-results`);
        const caption = nativeControl ? null : documentRef.createElement('span');
        if (caption) {
            caption.className = 'cw-picker-caption';
            trigger.append(caption);
            wrapper.append(trigger);
        }

        const panel = documentRef.createElement('div');
        panel.className = 'cw-picker-panel';
        panel.dataset.cwUi = '';
        panel.hidden = true;
        const search = documentRef.createElement('input');
        search.className = 'cw-picker-search text_pole';
        search.type = 'search';
        search.placeholder = '搜索名称…';
        search.autocomplete = 'off';
        search.setAttribute('aria-label', '搜索下拉选项');
        search.setAttribute('role', 'combobox');
        search.setAttribute('aria-autocomplete', 'list');
        search.setAttribute('aria-expanded', 'false');
        search.setAttribute('aria-controls', `${id}-results`);
        const searchRow = documentRef.createElement('div');
        searchRow.className = 'cw-picker-search-row';
        const groupState = documentRef.createElement('button');
        groupState.type = 'button';
        groupState.className = 'cw-picker-group-state';
        groupState.hidden = true;
        groupState.setAttribute('aria-controls', `${id}-results`);
        const groupStateIcon = documentRef.createElement('i');
        groupStateIcon.className = 'fa-solid fa-compress';
        groupStateIcon.setAttribute('aria-hidden', 'true');
        groupState.append(groupStateIcon);
        searchRow.append(search, groupState);
        const list = documentRef.createElement('div');
        list.className = 'cw-picker-results';
        list.id = `${id}-results`;
        list.setAttribute('role', 'listbox');
        if (multiple) list.setAttribute('aria-multiselectable', 'true');
        const footer = documentRef.createElement('div');
        footer.className = 'cw-picker-footer';
        const status = documentRef.createElement('span');
        status.className = 'cw-picker-status';
        status.setAttribute('aria-live', 'polite');
        footer.append(status);
        if (multiple) {
            const done = documentRef.createElement('button');
            done.type = 'button';
            done.className = 'cw-picker-done';
            const check = documentRef.createElement('i');
            check.className = 'fa-solid fa-check';
            check.setAttribute('aria-hidden', 'true');
            done.append(check, '完成');
            done.addEventListener('click', () => close({ focus: true }));
            footer.append(done);
        }
        panel.append(searchRow, list, footer);
        const positioning = createPickerPositioner(panel, trigger);
        (select.closest('dialog') ?? documentRef.body).append(panel);
        if (!nativeControl) {
            select.after(wrapper);
            select.setAttribute('tabindex', '-1');
            select.setAttribute('aria-hidden', 'true');
        }

        let entries = [];
        let entriesDirty = true;
        let entryGroupKeys = new Set();
        let matches = [];
        let filteredCount = 0;
        const collapsedGroups = new Set();
        let lastGroupKey = null;
        let rows = [];
        let rowForMatch = [];
        let renderedRows = null;
        let renderedStart = -1;
        let renderedEnd = -1;
        let rowHeight = existingHeight || (initialSize.height > 1 ? initialSize.height : 0) || parseFloat(initialStyle.height) || (parseFloat(initialStyle.fontSize) || 15) * 1.5;
        let metricsSignature = '';
        let themeSignature = '';
        let highlighted = -1;
        let lastValue = null;
        let lastIndex = null;
        let lastDisabled = null;
        let lastHidden = null;
        let lastConnected = null;
        let nativeHidden = false;
        let stopped = false;
        let updateTimer = null;
        let scrollFrame = null;
        const listeners = [];
        const listen = (target, event, callback, options) => {
            target.addEventListener(event, callback, options);
            listeners.push(() => target.removeEventListener(event, callback, options));
        };

        function syncMetrics() {
            const style = windowRef.getComputedStyle(select);
            // The hidden native select retains its natural height, font and padding.
            const measuredHeight = select.offsetHeight;
            const height = existingHeight || measuredHeight || parseFloat(style.height) || rowHeight;
            const signature = [height, Boolean(measuredHeight), style.margin, ...CONTROL_APPEARANCE.map(property => style.getPropertyValue(property)),
                style.color, style.backgroundColor, style.backgroundImage, style.backgroundSize, style.backgroundPosition, select.hasAttribute('data-st-select-styler-processed')].join('|');
            if (signature === metricsSignature) return;
            metricsSignature = signature;
            const metrics = { margin: style.margin, fontFamily: style.fontFamily, fontSize: style.fontSize, padding: style.padding };
            const previousHeight = rowHeight;
            rowHeight = height;
            groupState.style.height = `${height}px`;
            groupState.style.width = `${height}px`;
            if (!nativeControl) trigger.style.setProperty('height', `${height}px`, 'important');
            // Most API sources start in hidden panels; sample their theme when they become visible.
            if (measuredHeight > 0) syncTheme({ style });
            if (!nativeControl) wrapper.style.margin = metrics.margin;
            panel.style.fontFamily = metrics.fontFamily;
            panel.style.fontSize = metrics.fontSize;
            panel.style.setProperty('--cw-picker-row-height', `${rowHeight}px`);
            panel.style.setProperty('--cw-picker-option-padding', metrics.padding);
            if (!panel.hidden) {
                list.scrollTop = previousHeight ? list.scrollTop / previousHeight * rowHeight : 0;
                render();
                position();
            }
        }

        function syncTheme({ style = windowRef.getComputedStyle(select) } = {}) {
            const ancestors = [];
            for (let node = select.parentElement; node; node = node.parentElement) {
                ancestors.push(node.id, node.getAttribute('class'), node.getAttribute('style'));
            }
            const signature = [style.color, style.backgroundColor, style.borderColor, style.backgroundImage, style.backgroundSize, style.backgroundPosition,
                ...CONTROL_APPEARANCE.map(property => style.getPropertyValue(property)),
                ...['--gr-panel-text', '--gr-panel-bg', '--gr-panel-border', '--gr-hover-bg', '--gr-selected-bg', '--gr-primary-accent',
                    '--SmartThemeBlurTintColor', '--SmartThemeQuoteColor'].map(property => style.getPropertyValue(property)), ...ancestors].join('|');
            if (signature === themeSignature) return;
            themeSignature = signature;
            syncPickerTheme(panel, select, { trigger: nativeControl ? undefined : trigger, search });
        }

        function position() {
            positioning.position();
        }

        function close({ focus = false } = {}) {
            if (panel.hidden) return;
            positioning.hide();
            updateGroupState();
            trigger.setAttribute('aria-expanded', 'false');
            search.setAttribute('aria-expanded', 'false');
            search.removeAttribute('aria-activedescendant');
            if (opened === picker) opened = null;
            if (openedPickers.get(documentRef) === picker) openedPickers.delete(documentRef);
            if (focus && select.isConnected) trigger.focus();
        }

        function sync({ metrics = true } = {}) {
            if (stopped) return;
            if (!root.contains(select) || !select.matches(selector) || !replaceExisting && hasOtherPicker(select) || select.multiple !== multiple) {
                destroy();
                return;
            }
            if (metrics) {
                concealExisting();
                syncMetrics();
                nativeHidden = windowRef.getComputedStyle(select).display === 'none';
            }
            if (lastValue !== select.value || lastIndex !== select.selectedIndex || lastDisabled !== select.disabled) {
                const option = select.selectedOptions[0];
                if (caption) {
                    const count = select.selectedOptions.length;
                    caption.textContent = multiple && count > 1 ? `已选 ${count} 项` : option?.label || select.dataset.placeholder || '请选择';
                    trigger.title = caption.textContent;
                    const label = selectLabel(select);
                    trigger.setAttribute('aria-label', label);
                    trigger.setAttribute('aria-description', caption.textContent);
                    trigger.disabled = select.disabled;
                }
                lastValue = select.value;
                lastIndex = select.selectedIndex;
                lastDisabled = select.disabled;
                if (!panel.hidden) {
                    const current = matches.findIndex(entry => entry.option.selected);
                    if (!multiple && current >= 0) setHighlight(current);
                    else render();
                }
            }
            if (!nativeControl) wrapper.hidden = !select.isConnected || select.hidden || nativeHidden;
            lastHidden = select.hidden;
            lastConnected = select.isConnected;
            if (trigger.disabled || wrapper.hidden || nativeHidden || !panel.hidden && !trigger.getClientRects().length) close();
        }

        function rebuild() {
            if (stopped) return;
            const groupKeys = new Map(), labels = new Map();
            for (const group of select.querySelectorAll('optgroup')) {
                const ordinal = labels.get(group.label) ?? 0;
                labels.set(group.label, ordinal + 1);
                const stableId = group.dataset.cwConnectionGroup || group.dataset.cwModelGroup || group.id;
                groupKeys.set(group, stableId ? `id:${stableId}` : `label:${group.label}:${ordinal}`);
            }
            entries = Array.from(select.options, (option, index) => {
                const group = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement : null;
                const label = option.label;
                const parentId = group?.dataset.cwParentGroup;
                return { option, index, label, group: group?.dataset.cwChildName ?? group?.label ?? '', groupNode: group, groupKey: groupKeys.get(group) ?? null,
                    parentKey: parentId ? `id:${parentId}` : null, parentName: group?.dataset.cwParentName,
                    disabled: option.disabled || Boolean(group?.disabled), hidden: option.hidden || Boolean(group?.hidden),
                    searchable: `${label} ${option.value} ${group?.label ?? ''} ${option.dataset.cwSearch ?? ''}`.toLocaleLowerCase() };
            }).filter(entry => !entry.hidden);
            if (autoGroup && !/^model_.*_select$/.test(select.id)) entries = groupSelectEntries(entries).map(entry => ({ ...entry,
                searchable: `${entry.label} ${entry.option.value} ${entry.group} ${entry.parentName ?? ''}`.toLocaleLowerCase() }));
            entryGroupKeys = new Set(entries.filter(entry => entry.group).map(entry => entry.groupKey));
            for (const entry of entries) if (entry.parentKey) entryGroupKeys.add(entry.parentKey);
            entriesDirty = false;
        }

        function setHighlight(index, scrollOnly = false) {
            highlighted = index;
            const rowIndex = rowForMatch[index];
            if (rowIndex !== undefined) {
                const top = rowIndex * rowHeight;
                if (top < list.scrollTop) list.scrollTop = top;
                else if (top + rowHeight > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top + rowHeight - list.clientHeight);
            }
            render(scrollOnly);
        }

        function render(scrollOnly = false) {
            const start = Math.max(0, Math.floor(list.scrollTop / rowHeight) - OVERSCAN);
            const end = Math.min(rows.length, start + Math.max(WINDOW_SIZE, Math.ceil(list.clientHeight / rowHeight) + OVERSCAN * 2));
            if (scrollOnly && renderedRows === rows && start === renderedStart && end === renderedEnd) return;
            renderedRows = rows; renderedStart = start; renderedEnd = end;
            const fragment = documentRef.createDocumentFragment();
            const spacer = height => {
                const node = documentRef.createElement('div');
                node.className = 'cw-picker-spacer';
                node.style.height = `${height}px`;
                node.setAttribute('role', 'presentation');
                node.setAttribute('aria-hidden', 'true');
                return node;
            };
            if (start) fragment.append(spacer(start * rowHeight));
            for (let index = start; index < end; index++) {
                const item = rows[index];
                if (item.group !== undefined) {
                    const heading = documentRef.createElement('button');
                    heading.type = 'button';
                    heading.className = 'cw-picker-group cw-picker-group-toggle';
                    if (item.nested) heading.classList.add('cw-picker-nested');
                    heading.dataset.groupKey = item.groupKey;
                    heading.setAttribute('aria-expanded', String(item.expanded));
                    heading.setAttribute('aria-label', `${item.expanded ? '收起' : '展开'} ${item.group} (${item.count})`);
                    heading.title = search.value.trim() ? '搜索时自动展开，清空搜索后恢复折叠状态' : heading.getAttribute('aria-label');
                    heading.disabled = select.disabled || Boolean(search.value.trim());
                    const arrow = documentRef.createElement('span');
                    arrow.className = 'cw-picker-group-arrow';
                    const arrowIcon = documentRef.createElement('i');
                    arrowIcon.className = 'fa-solid fa-angle-right';
                    arrow.append(arrowIcon);
                    arrow.setAttribute('aria-hidden', 'true');
                    const label = documentRef.createElement('span');
                    label.className = 'cw-picker-group-label';
                    label.textContent = item.group;
                    const count = documentRef.createElement('span');
                    count.className = 'cw-picker-group-count';
                    count.textContent = String(item.count);
                    count.setAttribute('aria-hidden', 'true');
                    heading.append(arrow, label, count);
                    fragment.append(heading);
                    continue;
                }
                const entry = matches[item.matchIndex];
                const row = documentRef.createElement('div');
                row.className = 'cw-picker-option' + (entry.group ? ' cw-picker-group-child' : '') + (item.matchIndex === highlighted ? ' cw-picker-highlighted' : '');
                if (entry.parentKey) row.classList.add('cw-picker-nested');
                row.id = `${id}-option-${entry.index}`;
                row.dataset.matchIndex = String(item.matchIndex);
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', String(entry.option.selected));
                row.setAttribute('aria-disabled', String(entry.disabled));
                row.setAttribute('aria-posinset', String(item.matchIndex + 1));
                row.setAttribute('aria-setsize', String(matches.length));
                row.textContent = entry.label || '（空）';
                if (entry.option.hasAttribute('data-cw-folder')) {
                    const icon = documentRef.createElement('i');
                    icon.className = 'fa-solid fa-folder';
                    icon.setAttribute('aria-hidden', 'true');
                    row.prepend(icon, ' ');
                }
                row.title = entry.label;
                fragment.append(row);
            }
            if (end < rows.length) fragment.append(spacer((rows.length - end) * rowHeight));
            if (!rows.length) {
                const empty = documentRef.createElement('div');
                empty.className = 'cw-picker-empty';
                empty.textContent = '没有匹配的选项';
                fragment.append(empty);
            }
            list.replaceChildren(fragment);
            updateGroupState();
            status.textContent = multiple ? `已选 ${select.selectedOptions.length} 项`
                : matches.length === filteredCount ? `${filteredCount} 项` : `${filteredCount} 项 · 显示 ${matches.length} 项`;
            const activeRow = list.querySelector(`[data-match-index="${highlighted}"]`);
            if (activeRow) search.setAttribute('aria-activedescendant', activeRow.id);
            else search.removeAttribute('aria-activedescendant');
        }

        function filter({ reset = true, preferredOption = null, focusedGroup = null } = {}) {
            if (entriesDirty) rebuild();
            const terms = search.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
            const filtered = entries.filter(entry => terms.every(term => entry.searchable.includes(term)));
            filteredCount = filtered.length;
            const counts = new Map();
            for (const entry of filtered) {
                if (entry.groupKey) counts.set(entry.groupKey, (counts.get(entry.groupKey) ?? 0) + 1);
                if (entry.parentKey) counts.set(entry.parentKey, (counts.get(entry.parentKey) ?? 0) + 1);
            }
            const searching = terms.length > 0;
            matches = [];
            rows = [];
            rowForMatch = [];
            let rootKey = null, childKey = null;
            const isExpanded = key => searching || !collapsedGroups.has(key);
            for (const entry of filtered) {
                const key = entry.parentKey ?? entry.groupKey;
                if (key !== rootKey) {
                    rootKey = key;
                    childKey = null;
                    if (key) rows.push({ group: entry.parentName ?? entry.group, groupKey: key, expanded: isExpanded(key), count: counts.get(key) });
                }
                if (!isExpanded(key)) continue;
                if (entry.parentKey && childKey !== entry.groupKey) {
                    childKey = entry.groupKey;
                    rows.push({ group: entry.group, groupKey: childKey, expanded: isExpanded(childKey), count: counts.get(childKey), nested: true });
                }
                if (!isExpanded(entry.groupKey)) continue;
                const matchIndex = matches.length;
                matches.push(entry);
                rowForMatch.push(rows.length);
                rows.push({ matchIndex });
            }
            highlighted = preferredOption ? matches.findIndex(entry => entry.option === preferredOption && !entry.disabled) : -1;
            if (highlighted < 0) highlighted = matches.findIndex(entry => !entry.disabled);
            list.scrollTop = reset ? 0 : Math.max(0, Math.min(list.scrollTop, rows.length * rowHeight - list.clientHeight));
            render();
            position();
            if (focusedGroup) [...list.querySelectorAll('[data-group-key]')].find(node => node.dataset.groupKey === focusedGroup)?.focus({ preventScroll: true });
        }

        function toggleGroup(key, { focusHeading = false, expanded } = {}) {
            if (!key || select.disabled || search.value.trim()) return;
            const preferredOption = matches[highlighted]?.option ?? null;
            lastGroupKey = key;
            const nextExpanded = expanded ?? collapsedGroups.has(key);
            if (nextExpanded) collapsedGroups.delete(key); else collapsedGroups.add(key);
            filter({ reset: false, preferredOption, focusedGroup: focusHeading ? key : null });
        }

        function updateGroupState() {
            const keys = entryGroupKeys;
            const allExpanded = ![...keys].some(key => collapsedGroups.has(key));
            const searching = !panel.hidden && Boolean(search.value.trim());
            groupState.hidden = !keys.size;
            groupState.disabled = select.disabled || searching;
            const title = allExpanded || searching ? '全部收起' : '全部展开';
            groupState.title = title;
            groupState.setAttribute('aria-label', title);
            groupState.setAttribute('aria-expanded', String(allExpanded || searching));
            groupStateIcon.className = `fa-solid ${allExpanded || searching ? 'fa-compress' : 'fa-expand'}`;
        }

        function toggleAllGroups() {
            if (groupState.disabled || stopped) return;
            const keys = entryGroupKeys;
            const expand = [...keys].some(key => collapsedGroups.has(key));
            const preferredOption = matches[highlighted]?.option ?? null;
            for (const key of keys) { if (expand) collapsedGroups.delete(key); else collapsedGroups.add(key); }
            lastGroupKey = null;
            filter({ reset: false, preferredOption });
        }

        function open() {
            sync();
            if (stopped || trigger.disabled || wrapper.hidden || nativeHidden) return;
            openedPickers.get(documentRef)?.close();
            opened = picker;
            openedPickers.set(documentRef, picker);
            const panelOwner = select.closest('dialog') ?? documentRef.body;
            if (panel.parentElement !== panelOwner) panelOwner.append(panel);
            syncTheme();
            positioning.show();
            trigger.setAttribute('aria-expanded', 'true');
            search.setAttribute('aria-expanded', 'true');
            search.value = '';
            position();
            filter({ preferredOption: select.selectedOptions[0] });
            if (highlighted >= 0) setHighlight(highlighted, true);
            search.focus({ preventScroll: true });
        }

        function choose(index) {
            const entry = matches[index];
            if (!entry || entry.disabled || entry.hidden || select.disabled) return;
            // Options can be replaced by another extension while the picker is open.
            if (!entry.option.isConnected || entry.option.closest('select') !== select) { entriesDirty = true; filter(); return; }
            if (multiple) {
                entry.option.selected = !entry.option.selected;
                highlighted = index;
            } else {
                select.selectedIndex = entry.option.index;
                close({ focus: true });
            }
            select.dispatchEvent(new windowRef.CustomEvent('change', { bubbles: true, detail: { connectionWorkbenchUserSelection: true } }));
            if (!multiple) {
                lastValue = null;
                sync();
            }
        }

        function move(direction) {
            let index = highlighted;
            if (index < 0) index = direction > 0 ? -1 : matches.length;
            do { index += direction; } while (index >= 0 && index < matches.length && matches[index].disabled);
            if (index < 0 || index >= matches.length) return;
            setHighlight(index);
        }

        if (nativeControl) {
            const activate = event => {
                if (select.disabled || event.type === 'mousedown' && event.button !== 0) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                if (panel.hidden) open(); else close({ focus: true });
            };
            listen(trigger, 'mousedown', activate, true);
            listen(trigger, 'touchstart', event => { event.preventDefault(); event.stopImmediatePropagation(); }, { capture: true, passive: false });
            listen(trigger, 'touchend', activate, { capture: true, passive: false });
            listen(trigger, 'click', event => {
                event.preventDefault();
                event.stopImmediatePropagation();
                if (event.detail === 0) { if (panel.hidden) open(); else close({ focus: true }); }
            }, true);
        } else listen(trigger, 'click', () => panel.hidden ? open() : close());
        // The portal is outside its owning drawer. Core listens on html and would
        // treat its pointer/touch presses as outside presses; keep their defaults.
        for (const type of ['mousedown', 'touchstart']) listen(panel, type, event => event.stopPropagation());
        // Mouse presses keep the search input focused; Tab can still reach each heading.
        listen(list, 'mousedown', event => {
            if (event.target.closest('[data-group-key], [data-match-index]')) event.preventDefault();
        });
        listen(trigger, 'keydown', event => {
            if (['ArrowDown', 'ArrowUp'].includes(event.key) || nativeControl && ['Enter', ' ', 'F4'].includes(event.key)) {
                event.preventDefault();
                if (nativeControl) event.stopImmediatePropagation();
                open();
            }
        }, nativeControl);
        if (!nativeControl) listen(select, 'focus', () => { if (!stopped) trigger.focus(); });
        listen(select, 'change', () => { lastValue = null; sync({ metrics: false }); });
        listen(search, 'input', filter);
        listen(groupState, 'mousedown', event => event.preventDefault());
        listen(groupState, 'click', event => { event.preventDefault(); event.stopPropagation(); if (panel.hidden) open(); toggleAllGroups(); });
        listen(groupState, 'keydown', event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ focus: true }); }
        });
        listen(panel, 'keydown', event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ focus: true }); }
            else if (event.target.closest?.('[data-group-key]') && ['Enter', ' '].includes(event.key) && !event.isComposing) {
                event.preventDefault(); event.stopPropagation();
                toggleGroup(event.target.closest('[data-group-key]').dataset.groupKey, { focusHeading: true });
            }
            else if (event.target === search && event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
                const key = event.key === 'ArrowRight' && lastGroupKey && collapsedGroups.has(lastGroupKey)
                    ? lastGroupKey : matches[highlighted]?.groupKey;
                if (key) { event.preventDefault(); toggleGroup(key, { expanded: event.key === 'ArrowRight' }); }
            }
            else if (event.target === search && event.key === 'ArrowDown') { event.preventDefault(); move(1); }
            else if (event.target === search && event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
            else if (event.target === search && event.key === 'Enter' && !event.isComposing) { event.preventDefault(); choose(highlighted); }
        });
        listen(list, 'click', event => {
            const heading = event.target.closest('[data-group-key]');
            if (heading && list.contains(heading)) {
                event.preventDefault(); event.stopPropagation();
                toggleGroup(heading.dataset.groupKey, { focusHeading: documentRef.activeElement === heading });
                return;
            }
            const row = event.target.closest('[data-match-index]');
            if (row && list.contains(row)) choose(Number(row.dataset.matchIndex));
        });
        listen(list, 'scroll', () => {
            if (scrollFrame !== null) return;
            scrollFrame = windowRef.requestAnimationFrame(() => { scrollFrame = null; if (!stopped && !panel.hidden) render(true); });
        });

        let metricsDirty = false;
        const observer = new windowRef.MutationObserver(records => {
            if (records.some(record => record.target !== select || record.type === 'childList')) entriesDirty = true;
            if (records.some(record => record.type === 'attributes' && record.target === select)) metricsDirty = true;
            if (updateTimer !== null) return;
            updateTimer = windowRef.setTimeout(() => {
                updateTimer = null;
                try {
                    lastValue = null;
                    const metrics = metricsDirty;
                    metricsDirty = false;
                    sync({ metrics });
                    if (!panel.hidden && entriesDirty) filter({ reset: !multiple, preferredOption: multiple ? matches[highlighted]?.option : select.selectedOptions[0] });
                } catch (error) { report(error); destroy(); }
            }, 0);
        });
        observer.observe(select, { attributes: true, childList: true, subtree: true, characterData: true });
        const resizeObserver = typeof windowRef.ResizeObserver === 'function' ? new windowRef.ResizeObserver(() => {
            if (stopped) return;
            try { sync(); } catch (error) { report(error); destroy(); }
        }) : null;
        resizeObserver?.observe(select);
        if (select.parentElement) resizeObserver?.observe(select.parentElement);

        function destroy() {
            if (stopped) return;
            stopped = true;
            close();
            positioning.cleanup();
            observer.disconnect();
            resizeObserver?.disconnect();
            if (updateTimer !== null) windowRef.clearTimeout(updateTimer);
            if (scrollFrame !== null) windowRef.cancelAnimationFrame(scrollFrame);
            for (const remove of listeners) remove();
            if (!nativeControl) wrapper.remove();
            panel.remove();
            for (const [container, wasHidden] of superseded) if (!wasHidden) container.classList.remove('cw-picker-superseded');
            if (nativeControl) {
                select.removeAttribute('data-cw-picker-native-control');
                for (const [name, value] of savedTriggerAttributes) {
                    if (value === null) select.removeAttribute(name); else select.setAttribute(name, value);
                }
                if (select2Visibility && [...superseded.keys()].some(container => container.isConnected) && select.hasAttribute('data-select2-id')) {
                    select.classList.add('select2-hidden-accessible');
                    for (const [name, value] of [['tabindex', select2Visibility.tabIndex], ['aria-hidden', select2Visibility.ariaHidden]]) {
                        if (value === null) select.removeAttribute(name); else select.setAttribute(name, value);
                    }
                }
            } else select.classList.remove('cw-picker-native');
            if (!nativeControl && select.getAttribute('tabindex') === '-1') {
                if (savedTabIndex === null) select.removeAttribute('tabindex');
                else select.setAttribute('tabindex', savedTabIndex);
            }
            if (!nativeControl && select.getAttribute('aria-hidden') === 'true') {
                if (savedAriaHidden === null) select.removeAttribute('aria-hidden');
                else select.setAttribute('aria-hidden', savedAriaHidden);
            }
            pickers.delete(select);
            if (installedPickers.get(select) === picker) installedPickers.delete(select);
        }

        const picker = {
            sync,
            poll: () => {
                // Selection changes without a native event still reach the caption.
                // Option edits are observed separately, so unchanged indices do not need a value lookup.
                if (lastIndex !== select.selectedIndex || lastDisabled !== select.disabled
                    || !root.contains(select) || select.hidden !== lastHidden || select.isConnected !== lastConnected) sync({ metrics: select.hidden !== lastHidden });
            },
            syncTheme: () => { metricsSignature = ''; themeSignature = ''; syncMetrics(); },
            close, destroy, position, wrapper, panel,
        };
        pickers.set(select, picker);
        installedPickers.set(select, picker);
        sync();
        return picker;
    }

    function scan() {
        if (destroyed) return;
        for (const [select, picker] of [...pickers]) {
            if (!root.contains(select) || !select.matches(selector)) picker.destroy();
            else picker.sync();
        }
        const candidates = Array.from(root.querySelectorAll(selector));
        if (root.matches?.(selector)) candidates.unshift(root);
        for (const select of candidates) {
            if (select.tagName !== 'SELECT' || (select.multiple && (!allowMultiple || nativeControl)) || installedPickers.has(select) || select.classList.contains('cw-picker-native') || !replaceExisting && hasOtherPicker(select)) continue;
            try { createPicker(select); } catch (error) { report(error); pickers.get(select)?.destroy(); }
        }
    }

    const observer = new windowRef.MutationObserver(records => {
        if (destroyed || scanTimer !== null) return;
        const relevant = records.some(record => record.type === 'attributes' && record.target.tagName === 'SELECT'
            && (!pickers.has(record.target) || !record.target.matches(selector))
            || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1
                && !node.closest?.('[data-cw-ui]') && (node.tagName === 'SELECT' || node.classList.contains('select2-container') || node.querySelector?.('select'))));
        if (!relevant) return;
        scanTimer = windowRef.setTimeout(() => { scanTimer = null; try { scan(); } catch (error) { report(error); } }, 0);
    });
    let themeTimer = null;
    const themeObserver = new windowRef.MutationObserver(() => {
        if (themeTimer !== null) windowRef.clearTimeout(themeTimer);
        themeTimer = windowRef.setTimeout(() => {
            themeTimer = null;
            for (const picker of pickers.values()) {
                try { picker.syncTheme(); } catch (error) { report(error); }
            }
        }, 150);
    });
    themeObserver.observe(documentRef.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    if (documentRef.body) themeObserver.observe(documentRef.body, { attributes: true, attributeFilter: ['style', 'class'] });
    if (documentRef.head) themeObserver.observe(documentRef.head, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'media', 'disabled'] });
    const onOutside = event => {
        if (opened && !opened.wrapper.contains(event.target) && !opened.panel.contains(event.target)) opened.close();
    };
    const onFocus = event => {
        if (opened && !opened.wrapper.contains(event.target) && !opened.panel.contains(event.target)) opened.close();
    };
    documentRef.addEventListener('pointerdown', onOutside, true);
    documentRef.addEventListener('focusin', onFocus);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'id', 'multiple', 'style'] });
    const poll = windowRef.setInterval(() => {
        if (documentRef.hidden) return;
        for (const picker of pickers.values()) {
            try { picker.poll(); } catch (error) { report(error); picker.destroy(); }
        }
    }, 500);
    try { scan(); } catch (error) { report(error); }

    return () => {
        if (destroyed) return;
        destroyed = true;
        observer.disconnect();
        themeObserver.disconnect();
        if (themeTimer !== null) windowRef.clearTimeout(themeTimer);
        windowRef.clearInterval(poll);
        if (scanTimer !== null) windowRef.clearTimeout(scanTimer);
        documentRef.removeEventListener('pointerdown', onOutside, true);
        documentRef.removeEventListener('focusin', onFocus);
        for (const picker of [...pickers.values()]) picker.destroy();
    };
}

/** Find repeated name prefixes without changing options, values or their order. */
export function groupSelectEntries(entries) {
    const candidates = entries.map(entry => {
        if (entry.group || !String(entry.option?.value ?? entry.value ?? '').trim()) return null;
        const text = String(entry.label ?? '').trim();
        const bracket = text.match(/^(?:\[([^\]\r\n]{1,64})\]|【([^】\r\n]{1,64})】|\(([^)\r\n]{1,64})\)|（([^）\r\n]{1,64})）)\s*(\S.*)$/);
        const separated = text.match(/^([^/:：|｜\r\n]{1,64})\s*[/:：|｜]\s*(\S.*)$/);
        const spaced = text.match(/^(.{1,64}?)\s+[-–—_]\s+(\S.*)$/);
        const named = text.match(/^([\p{L}\p{N}][\p{L}\p{N} .]{1,48})[-_]([\p{L}][\p{L}\p{N} ._-]*)$/u);
        const match = bracket || separated || spaced || named;
        const prefix = bracket ? (bracket[1] ?? bracket[2] ?? bracket[3] ?? bracket[4]) : match?.[1];
        const suffix = bracket ? bracket[5] : match?.[2];
        if (!prefix || !suffix || /^(?:https?|models?)$/i.test(prefix.trim())) return null;
        return { label: prefix.trim(), key: prefix.trim().toLocaleLowerCase() };
    });
    const members = new Map();
    entries.forEach((entry, index) => {
        const candidate = candidates[index];
        if (!candidate) return;
        if (!members.has(candidate.key)) members.set(candidate.key, new Set());
        members.get(candidate.key).add(String(entry.option?.value ?? entry.value ?? entry.label));
    });
    return entries.map((entry, index) => {
        const candidate = candidates[index];
        if (!candidate || members.get(candidate.key).size < 2) return entry;
        return { ...entry, group: candidate.label, groupKey: `prefix:${candidate.key}` };
    });
}
