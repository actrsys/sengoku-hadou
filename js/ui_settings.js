/**
 * ui_settings.js
 * 設定画面の見た目と操作を担当する。
 * 設定値の保存・正本は UserSettings、音量反映は AudioManager に任せる。
 */

function initializeSettingsUi() {
    const settings = window.UserSettings;

    // スマホ設定画面は表示だけを2タブに分ける。設定値の正本・保存処理は従来どおりUserSettingsに委譲する。
    const settingsTabButtons = Array.from(document.querySelectorAll('[data-settings-tab]'));
    const settingsPanels = Array.from(document.querySelectorAll('.settings-panel'));
    const settingsPanelContainer = document.querySelector('#settings-modal .settings-panels');
    const setSettingsTab = (tabName) => {
        const normalized = tabName === 'game' ? 'game' : 'audio-display';
        if (settingsPanelContainer) settingsPanelContainer.scrollTop = 0;
        settingsTabButtons.forEach(button => {
            const active = button.dataset.settingsTab === normalized;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        const isPcLayout = document.body.classList.contains('is-pc');
        settingsPanels.forEach(panel => {
            const active = panel.id === `settings-panel-${normalized}`;
            panel.classList.toggle('active', active);
            panel.setAttribute('aria-hidden', isPcLayout || active ? 'false' : 'true');
        });
    };

    settingsTabButtons.forEach(button => {
        button.addEventListener('click', () => setSettingsTab(button.dataset.settingsTab));
    });
    setSettingsTab('game');
    window.addEventListener('game-layout-mode-change', () => {
        const activeButton = settingsTabButtons.find(button => button.classList.contains('active'));
        setSettingsTab(activeButton ? activeButton.dataset.settingsTab : 'game');
    });

    const updateSettingSlider = (type, value) => {
        const range = document.getElementById(`setting-${type}-volume`);
        const text = document.getElementById(`setting-${type}-text`);
        if (range && text) {
            text.textContent = value;
            range.style.setProperty('--value', value + '%');
        }
    };

    // 音量スライダー: UserSettings の保存値を画面へ反映する。
    ['bgm', 'se'].forEach(type => {
        const range = document.getElementById(`setting-${type}-volume`);
        if (!range) return;

        const ratio = type === 'bgm'
            ? (settings ? settings.bgmVolume : 1)
            : (settings ? settings.seVolume : 1);
        range.value = Math.round(ratio * 100);
        updateSettingSlider(type, range.value);

        range.addEventListener('input', (e) => {
            updateSettingSlider(type, e.target.value);
        });
        range.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        range.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true });
    });

    const updateToggleSetting = (type, isTrue, persist = true) => {
        const btnTrue = document.getElementById(`btn-${type}-true`);
        const btnFalse = document.getElementById(`btn-${type}-false`);

        if (btnTrue && btnFalse) {
            btnTrue.classList.toggle('active', isTrue);
            btnFalse.classList.toggle('active', !isTrue);
        }

        if (!persist || !settings) return;
        if (type === 'notify') settings.setAiWarNotify(isTrue);
        else if (type === 'historical') settings.setHistoricalEvent(isTrue);
        else if (type === 'autosave') settings.setAutoSave(isTrue);
    };

    ['notify', 'historical', 'autosave'].forEach(type => {
        const btnTrue = document.getElementById(`btn-${type}-true`);
        const btnFalse = document.getElementById(`btn-${type}-false`);

        if (btnTrue) {
            btnTrue.addEventListener('click', () => {
                updateToggleSetting(type, true);
            });
        }
        if (btnFalse) {
            btnFalse.addEventListener('click', () => {
                updateToggleSetting(type, false);
            });
        }
    });


    const updateDisplayModeSetting = (mode, persist = true) => {
        const normalized = ['auto', 'normal', 'light'].includes(mode) ? mode : 'auto';
        ['auto', 'normal', 'light'].forEach(value => {
            const btn = document.getElementById(`btn-display-mode-${value}`);
            if (btn) btn.classList.toggle('active', value === normalized);
        });
        if (persist && settings) settings.setDisplayMode(normalized);
    };

    ['auto', 'normal', 'light'].forEach(mode => {
        const btn = document.getElementById(`btn-display-mode-${mode}`);
        if (btn) btn.addEventListener('click', () => updateDisplayModeSetting(mode));
    });

    updateDisplayModeSetting(settings ? settings.displayMode : 'auto', false);

    // 選択結果は保存の正本から読み直す。画面を開くだけで設定を書き換えない。
    const bindThreeWaySetting = (prefix, values, readValue, writeValue) => {
        const buttons = values.map(value => ({ value, button: document.getElementById(`btn-${prefix}-${value}`) }));
        const render = () => {
            buttons.forEach(({value, button}) => {
                if (!button) return;
                const active = value === readValue();
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            });
        };
        buttons.forEach(({value, button}) => {
            if (!button) return;
            button.addEventListener('click', () => {
                writeValue(value);
                render();
            });
        });
        render();
        return render;
    };
    const renderDifficultySetting = bindThreeWaySetting('difficulty', window.UserSettingsManager.DIFFICULTIES,
        () => settings.difficulty, value => settings.setDifficulty(value));
    const messageRange = document.getElementById('setting-message-speed');
    const renderMessageSpeedSetting = () => {
        if (!messageRange) return;
        const { min, max } = window.UserSettingsManager.MESSAGE_DELAY;
        const seconds = settings.messageSpeed;
        messageRange.value = seconds;
        messageRange.style.setProperty('--value', `${(seconds - min) / (max - min) * 100}%`);
        messageRange.setAttribute('aria-valuetext', `${seconds.toFixed(2)}秒`);
    };
    if (messageRange) {
        const { min, max, step } = window.UserSettingsManager.MESSAGE_DELAY;
        Object.assign(messageRange, { min, max, step });
        messageRange.addEventListener('input', () => {
            settings.setMessageSpeed(messageRange.value);
            renderMessageSpeedSetting();
        });
        messageRange.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
        messageRange.addEventListener('touchmove', e => e.stopPropagation(), { passive: true });
    }
    renderMessageSpeedSetting();

    // UserSettings は user_settings.js の読込時に localStorage から復元済み。
    updateToggleSetting('notify', settings ? settings.aiWarNotify : true, false);
    updateToggleSetting('historical', settings ? settings.historicalEvent : true, false);
    updateToggleSetting('autosave', settings ? settings.autoSave : true, false);

    const closeBtn = document.getElementById('settings-close-btn');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            const modal = document.getElementById('settings-modal');
            if (modal) modal.classList.add('hidden');
        });
    }

    const settingsModal = document.getElementById('settings-modal');
    if (settingsModal) {
        const observer = new MutationObserver(() => {
            if (settingsModal.classList.contains('hidden')) return;
            // 設定画面は開くたびに基準タブへ戻す。前回閉じたタブ状態は持ち越さない。
            setSettingsTab('game');
            renderDifficultySetting();
            renderMessageSpeedSetting();
            ['bgm', 'se'].forEach(type => {
                const range = document.getElementById(`setting-${type}-volume`);
                if (range) updateSettingSlider(type, range.value);
            });
        });
        observer.observe(settingsModal, { attributes: true, attributeFilter: ['class'] });
    }
 }
if (document.readyState === 'interactive' || document.readyState === 'complete') initializeSettingsUi();
else document.addEventListener('DOMContentLoaded', initializeSettingsUi, { once: true });
