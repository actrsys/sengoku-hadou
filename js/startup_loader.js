/**
 * 初回ページの軽量ロード幕専用。
 * 本編CSS・スクリプトと書体が揃う前でも状態を見せるため、
 * 起動処理を描画フレームの後へ送る。ゲームルール・本編ロード幕は扱わない。
 * スクリプトの順序と対象は index.html の template を正本とする。
 */
(function startInitialPageLoading() {
    'use strict';
    const overlay = document.getElementById('startup-loading-screen');
    const errorPanel = document.getElementById('startup-error');
    const retry = document.getElementById('startup-retry');
    const manifest = document.getElementById('startup-script-manifest');
    if (!overlay || !manifest) return;

    // requestAnimationFrame 内で大量の同期処理を始めない。少なくとも最初の
    // ロード画面のpaint機会を渡してから、大きなCSSとJSを読み始める。
    const givePaintOpportunity = () => new Promise(resolve => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
    });

    // index.html の設定scriptの版指定は GameConfig.Meta.Version と配布検査で照合する。
    // 独立した最新版番号ファイルは作らず、公開中の入口そのものを照会する。
    const releaseMarker = '__sh_release';
    if (retry) retry.addEventListener('click', () => {
        const url = new URL(window.location.href);
        if (url.searchParams.has(releaseMarker)) {
            // 手動再試行では一度だけの自動切替制限を解除する。
            url.searchParams.delete(releaseMarker);
            window.location.replace(url.href);
        } else {
            window.location.reload();
        }
    });
    const releaseFromSource = src => /^js\/config\.js\?v=([1-9]\d*)$/.exec(src)?.[1];

    async function confirmWebRelease(currentRelease) {
        // パッケージ版はHTMLの属性を省けば通信確認を一切行わない。
        if (document.documentElement?.dataset?.releaseCheck !== 'web') return true;
        const currentUrl = new URL(window.location.href);
        if (!['http:', 'https:'].includes(currentUrl.protocol)) return true;

        const checkUrl = new URL(currentUrl);
        checkUrl.searchParams.delete(releaseMarker);
        checkUrl.hash = '';
        const response = await window.fetch(checkUrl.href, { cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
        if (!response.ok) throw new Error(`最新版の確認に失敗: HTTP ${response.status}`);
        // HTMLを実行・挿入しない。配布正本のtemplate内にある設定scriptのみ参照する。
        const html = await response.text();
        const template = /<template id="startup-script-manifest">([\s\S]*?)<\/template>/.exec(html);
        const releaseSources = template ? [...template[1].matchAll(/<script src="([^"]+)"><\/script>/g)] : [];
        const releases = releaseSources.map(match => releaseFromSource(match[1])).filter(Boolean);
        if (releases.length !== 1) throw new Error('公開版の起動版番号が正しくありません');
        const publishedRelease = releases[0];
        if (publishedRelease !== currentRelease) {
            // 版付きの別URLへ置換して古いHTMLの再利用を防ぐ。自動切替は一度まで。
            if (currentUrl.searchParams.has(releaseMarker)) {
                throw new Error('公開版へ切り替えられませんでした');
            }
            currentUrl.searchParams.set(releaseMarker, publishedRelease);
            window.location.replace(currentUrl.href);
            return false;
        }
        if (currentUrl.searchParams.has(releaseMarker)) {
            currentUrl.searchParams.delete(releaseMarker);
            window.history.replaceState(window.history.state, '', currentUrl.href);
        }
        return true;
    }

    function loadStylesheet(src) {
        return new Promise((resolve, reject) => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = src;
            link.onload = resolve;
            link.onerror = () => reject(new Error(`CSSの読込に失敗: ${src}`));
            document.head.appendChild(link);
        });
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const element = document.createElement('script');
            // 動的追加のscriptは既定でasync。明示的にfalseとして
            // manifestに記された旧来の同期script順を維持する。
            element.async = false;
            element.src = src;
            element.onload = resolve;
            element.onerror = () => reject(new Error(`JavaScriptの読込に失敗: ${src}`));
            document.body.appendChild(element);
        });
    }

    async function run() {
        const sources = Array.from(manifest.content.querySelectorAll('script[src]'),
            element => element.getAttribute('src'));
        if (!sources.length || sources[sources.length - 1].split('?')[0] !== 'js/game.js') {
            throw new Error('起動用スクリプト一覧が正しくありません');
        }
        // 最初のpaint。ゲーム用font-faceや複雑なCSSはまだ存在しない。
        await givePaintOpportunity();
        const releases = sources.map(releaseFromSource).filter(Boolean);
        if (releases.length !== 1) throw new Error('起動版番号が正しくありません');
        const release = releases[0];
        if (!await confirmWebRelease(release)) return;
        // 更新のたびに個別の ?v を管理せず、既存の版指定から本編CSS/JSのURLを一元生成。
        const releaseSource = src => `${src.split('?')[0]}?v=${release}`;
        await Promise.all([
            loadStylesheet(releaseSource('css/style.css')),
            loadStylesheet(releaseSource('css/animation.css'))
        ]);
        await givePaintOpportunity();

        // 連続で約70本を実行すると低速端末の描画が長く停止する。
        // 複数本の取得は並行しつつ、その実行はasync=falseで元の順番を守り、
        // まとまりごとにブラウザへ描画・入力機会を渡す。
        const batchSize = 8;
        for (let start = 0; start < sources.length; start += batchSize) {
            const batch = sources.slice(start, start + batchSize).map(releaseSource);
            await Promise.all(batch.map(loadScript));
            if (batch.includes(`js/config.js?v=${release}`) && window.GameConfig?.Meta?.Version !== `r${release}`) {
                throw new Error('起動版とゲーム設定の版番号が一致しません');
            }
            await givePaintOpportunity();
        }
        if (typeof window.__refreshTitleVersion === 'function') window.__refreshTitleVersion();
        if (!window.GameApp || !window.GameApp.ui) {
            throw new Error('ゲーム本体の初期化が完了していません');
        }
        if (window.__titleFontLoadPromise) await window.__titleFontLoadPromise;
        // 初回幕を開ける前に共通BINと不変の地理データを準備する。
        await window.DataManager.prepareInitialData();
        await window.GameApp.prepareCommonAssets();
        // タッチ端末の音声解禁はAudioManagerの方針で従来境界に残す。
        if (window.AudioManager) await window.AudioManager.prepareCommonSe(undefined, undefined, true);
        // 専用フォントの配置確定（または固定した代替書体への移行）後に
        // 2回の描画機会を渡す。表示後のフォント切替を起こさない。
        await givePaintOpportunity();
        await givePaintOpportunity();
        overlay.hidden = true;
    }

    run().catch(error => {
        console.error('【StartupLoader】初回起動に失敗:', error);
        overlay.classList.add('is-error');
        overlay.setAttribute('aria-label', '起動に失敗しました');
        if (errorPanel) errorPanel.hidden = false;
    });
})();
