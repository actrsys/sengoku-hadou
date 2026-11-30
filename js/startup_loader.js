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

    if (retry) retry.addEventListener('click', () => window.location.reload());

    // requestAnimationFrame 内で大量の同期処理を始めない。少なくとも最初の
    // ロード画面のpaint機会を渡してから、大きなCSSとJSを読み始める。
    const givePaintOpportunity = () => new Promise(resolve => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
    });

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
        await Promise.all([
            loadStylesheet('css/style.css?v=1021'),
            loadStylesheet('css/animation.css')
        ]);
        await givePaintOpportunity();

        // 連続で約70本を実行すると低速端末の描画が長く停止する。
        // 複数本の取得は並行しつつ、その実行はasync=falseで元の順番を守り、
        // まとまりごとにブラウザへ描画・入力機会を渡す。
        const batchSize = 8;
        for (let start = 0; start < sources.length; start += batchSize) {
            const batch = sources.slice(start, start + batchSize);
            await Promise.all(batch.map(loadScript));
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
