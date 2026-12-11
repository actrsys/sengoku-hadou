/**
 * ui_map.js
 * 画面の見た目（ui.js）のうち、マップを動かす魔法だけを担当する別館です。
 */

// ★ マップのズーム設定を1箇所で管理する箱
// ここでの数字は「画面にピッタリ収まる（または覆い尽くす）最小サイズ」を『 1.0 』とした時の倍率です！
const MAP_ZOOM_CONFIG = {
    PC: {
        min: 1.0, // PCの最小サイズ（1.0でピッタリ）
        mid: 4.0, // PCの中間サイズ（4.0倍）
        max: 8.0  // PCの最大サイズ（8.0倍）
    },
    MOBILE: {
        min: 1.0, // スマホの最小サイズ（1.0で画面全体を覆います）
        mid: 3.0, // スマホの中間サイズ（3.0倍）
        max: 5.0  // スマホの最大サイズ（5.0倍）
    }
};

// ★ 看板屋さん（UIManager）に、後からマップの魔法を合体させる特別な魔法です！
//  Object.assignではそれぞれのメソッドの間に必ずカンマが必要です
Object.assign(UIManager.prototype, {

    // ★Round 13：地図の慣性をズーム開始前に必ず止めます。
    _stopMapInertia() {
        if (this.inertiaFrame) {
            cancelAnimationFrame(this.inertiaFrame);
            this.inertiaFrame = null;
        }
        this.velocityX = 0;
        this.velocityY = 0;
    },

    // PC地図ドラッグはmousemoveをrAFで間引く。mouseup・画面切替後に旧フレームを
    // 再生すると、クリック後や新しい地図の初期位置を後から動かしてしまうため破棄する。
    _cancelPendingMapDragMove() {
        if (this._mapDragMoveFrame != null) {
            cancelAnimationFrame(this._mapDragMoveFrame);
            this._mapDragMoveFrame = null;
        }
        this.isMapTicking = false;
        this._mapDragMovePosition = null;
    },

    // カメラ補正後も押下を維持し、次の描画は最後に適用した指位置から再開する。
    _rebaseMapDrag(sc) {
        if (!this.isMouseDown) return;
        this.dragStartX = this.lastDragX;
        this.dragStartY = this.lastDragY;
        this.scrollLeft = sc.scrollLeft;
        this.scrollTop = sc.scrollTop;
        this.lastDragTime = performance.now();
    },

    // PCホイール・スマホピンチ共通の入力間隔。解除予約を単一所有して、
    // 画面の切替／前操作の遅延タイマーが後発操作のロックを外さないようにする。
    _beginMapZoomCooldown() {
        if (this._mapZoomCooldownTimer) clearTimeout(this._mapZoomCooldownTimer);
        this.isZooming = true;
        this._mapZoomCooldownTimer = setTimeout(() => this._endMapZoomCooldown(), 350);
    },

    _endMapZoomCooldown() {
        if (this._mapZoomCooldownTimer != null) clearTimeout(this._mapZoomCooldownTimer);
        this._mapZoomCooldownTimer = null;
        this.isZooming = false;
    },

    // 非表示中はscroll寸法・座標が0になるため、背景停止前の論理中心を保持する。
    _rememberMapResizeCenterBeforePause(willHide = false) {
        if (!this.hasInitializedMap || !this.mapEl) return;
        const sc = document.getElementById('map-scroll-container');
        if (!sc || !sc.clientWidth || !sc.clientHeight) return;
        const center = this._mapResizePending || this._getMapResizeCenter(sc);
        this._mapPausedResizeCenter = { x: center.x, y: center.y, hidden: willHide };
    },

    _getMapResizeCenter(sc) {
        return {
            x: (sc.scrollLeft + sc.clientWidth / 2 - parseFloat(this.mapEl.style.left || 0)) / this.mapScale,
            y: (sc.scrollTop + sc.clientHeight / 2 - parseFloat(this.mapEl.style.top || 0)) / this.mapScale
        };
    },

    // 一連のサイズ変更では最初の論理中心を保存し、最後の通知から200ms後に補正する。
    // 非表示中の補正は復帰まで保留し、0寸法へのscroll書き戻しは行わない。
    _scheduleMapResize() {
        if (!this.hasInitializedMap || !this.game || (this.game.phase !== 'game' && this.game.phase !== 'daimyo_select')) return;
        const sc = document.getElementById('map-scroll-container');
        if (!sc) return;
        const hidden = !sc.clientWidth || !sc.clientHeight;
        let pending = this._mapResizePending;
        if (pending) {
            clearTimeout(pending.timer);
        } else {
            const paused = this._mapPausedResizeCenter;
            const center = (hidden || paused?.hidden) ? paused : this._getMapResizeCenter(sc);
            if (!center) return;
            pending = { x: center.x, y: center.y };
            this._mapResizePending = pending;
        }
        if (hidden || pending.deferred || this._mapPausedResizeCenter?.hidden) {
            pending.timer = null;
            pending.deferred = true;
            return;
        }
        pending.timer = setTimeout(() => this._applyPendingMapResize(), 200);
    },

    _applyPendingMapResize() {
        const pending = this._mapResizePending;
        if (!pending) return;
        const sc = document.getElementById('map-scroll-container');
        clearTimeout(pending.timer);
        pending.timer = null;
        if (!sc || !sc.clientWidth || !sc.clientHeight) {
            pending.deferred = true;
            return;
        }
        // カメラ演出中の旧倍率・途中座標で補正しない。演出終了時に同じ予約を消費する。
        if (this._cancelActiveMapFocus || this.isAnimatingZoom) return;
        this._mapResizePending = null;
        this.fitMapToScreen();
        sc.scrollLeft = pending.x * this.mapScale + parseFloat(this.mapEl.style.left || 0) - sc.clientWidth / 2;
        sc.scrollTop = pending.y * this.mapScale + parseFloat(this.mapEl.style.top || 0) - sc.clientHeight / 2;
        this._rebaseMapDrag(sc);
    },

    _finishMapCameraResize(x, y) {
        const pending = this._mapResizePending;
        if (!pending) return;
        if (Number.isFinite(x) && Number.isFinite(y)) {
            pending.x = x;
            pending.y = y;
        }
        if (!pending.deferred || !this._mapPausedResizeCenter?.hidden) this._applyPendingMapResize();
    },

    _resumeDeferredMapResize() {
        this._mapPausedResizeCenter = null;
        if (this._mapResizePending?.deferred) this._applyPendingMapResize();
    },

    // タイトル復帰・新規開始・ロードで前のカメラ状態を持ち越さないための正本。
    // initialZoomLevel は 0=最小、1=標準、2=最大。通常は標準、タイトルからの観戦だけ0を指定する。
    resetMapViewState(options = {}) {
        // ズーム診断は通常完了時に開始前checkpointへ戻しますが、ロード／タイトル復帰で
        // rAFを中断した場合も同じ終了境界を通します。旧シナリオの一時診断状態を
        // 内部へ残すと、次シナリオの正常なズーム完了時に古いcheckpointを書き戻し得ます。
        if (typeof this._endMapZoomDiagnostic === 'function') this._endMapZoomDiagnostic();
        this._stopMapInertia();
        this._cancelPendingMapDragMove();
        if (this._mapResizePending) {
            clearTimeout(this._mapResizePending.timer);
            this._mapResizePending = null;
        }
        this._mapPausedResizeCenter = null;
        this.isMouseDown = false;
        this.isDraggingMap = false;
        if (this._mapDragReleaseTimer) {
            clearTimeout(this._mapDragReleaseTimer);
            this._mapDragReleaseTimer = null;
        }
        if (typeof this.abortMapEffectsForScenarioTransition === 'function') {
            this.abortMapEffectsForScenarioTransition();
        }
        if (typeof this._cancelActiveMapFocus === 'function') this._cancelActiveMapFocus();
        this._cancelActiveMapFocus = null;
        this._mapViewResetToken = Number(this._mapViewResetToken || 0) + 1;
        // 旧画面で先行読込中の別解像度画像は、後から現画面へ差し込ませない。
        this._mapBaseImageSwapRequest = null;
        this._mapLayoutRefreshPending = false;
        if (this._mapPresentationRecoveryFrame) {
            cancelAnimationFrame(this._mapPresentationRecoveryFrame);
            this._mapPresentationRecoveryFrame = null;
        }
        // シナリオ境界では新しいrenderMap()が静的レイヤーを正規生成するため、
        // 旧画面の「復帰時に全再描画する」予約を持ち越さない。
        this._mapPresentationNeedsFullRecovery = false;
        this._mapFocusLockCount = 0;
        this._mapFocusPrevPointerEvents = '';
        this._endMapZoomCooldown();
        this._mapPinchDistance = null;
        // PCズームのrAFは画面非表示中に停止したままになることがある.
        // 旧rAFの終了待ちにせず、地図世代を切るこの窓口で入力ロックも解除する。
        this.isAnimatingZoom = false;
        this._finishActiveMapZoom = null;
        this.currentCastle = null;
        this.hasInitializedMap = false;
        this.zoomLevel = undefined;
        this._initialMapZoomLevel = Number.isInteger(options.initialZoomLevel)
            ? Math.max(0, Math.min(2, options.initialZoomLevel))
            : 1;

        const sc = document.getElementById('map-scroll-container');
        if (sc) {
            if (sc.classList) sc.classList.remove('grabbing');
            sc.style.pointerEvents = '';
            sc.scrollLeft = 0;
            sc.scrollTop = 0;
        }
    },

    // 地図全体を常時3Dレイヤー化すると、PCでも巨大な背面テクスチャが
    // 全画面モーダルとの合成切替時に破棄・再確保され、地図画像だけ一瞬白抜けする。
    // PC/スマホ共通で2D scaleを正本とし、固定のtranslateZ(0)とwill-changeを重ねない。
    _getMapScaleTransform(scale) {
        return `scale(${scale})`;
    },

    // ★Round 13：スクロール範囲用spacerを一元管理します。
    _getMapSpacer(sc) {
        let spacer = document.getElementById('map-spacer');
        if (!spacer) {
            spacer = document.createElement('div');
            spacer.id = 'map-spacer';
            spacer.style.position = 'absolute';
            spacer.style.pointerEvents = 'none';
            spacer.style.left = '0px';
            spacer.style.top = '0px';
            sc.appendChild(spacer);
            sc.style.position = 'relative';
        }
        return spacer;
    },

    _setMapSpacerSize(sc, width, height) {
        const spacer = this._getMapSpacer(sc);
        // floorだと見た目のmapよりscroll領域が最大1px弱短くなるためceilで不足を防ぎます。
        spacer.style.width = `${Math.ceil(Math.max(0, width))}px`;
        spacer.style.height = `${Math.ceil(Math.max(0, height))}px`;
    },

    // レイアウト（PC/スマホ/軽量）に応じた表示専用素材の選択はここだけで行う。
    _getMapBaseImageSource() {
        const isPC = document.body.classList.contains('is-pc');
        return isPC ? './data/images/map/japan_map.png'
            : (window.__mobileLowMemoryMode
                ? './data/images/map/japan_map_lowmem.png'
                : './data/images/map/japan_map_mobile.png');
    },

    // レイアウト切替は通常ゲーム・大名選択で到達可能。キャンバス解像度を現モードに合わせる。
    // 背景停止中は全画面Canvas再生成を避け、復帰時に1回だけ同期する。
    syncMapLayoutResources() {
        if (!this.hasInitializedMap || !this.mapEl || !this.game
            || (this.game.phase !== 'game' && this.game.phase !== 'daimyo_select')) return;
        if (this.isBackgroundPaused) {
            this._mapLayoutRefreshPending = true;
            return;
        }
        this._mapLayoutRefreshPending = false;
        this.renderMap();
    },

    // ★Round 14：地図本体をCSS backgroundではなく、常駐する画像要素として保持します。
    // 古いスマホでスクロール先の背景タイルが遅れて描画されるcheckerboardingを抑え、
    // renderMapのたびに地図画像の描画資源を捨てないようにします。
    _ensureMapBaseImage(mapW, mapH) {
        let img = this._mapBaseImage;
        // 読込失敗した要素は次の準備で再利用しない。正常な旧画像は従来どおり保持する。
        if (!img || (img.complete && (!img.naturalWidth || !img.naturalHeight))) {
            const failedImage = img;
            this._mapBaseImageSwapRequest = null;
            img = new Image();
            img.id = 'map-base-image';
            img.alt = '';
            img.draggable = false;
            img.loading = 'eager';
            img.decoding = 'async';
            try { img.fetchPriority = 'high'; } catch (e) {}

            const markReady = () => {
                if (this._mapBaseImage === img && this.mapEl && img.naturalWidth && img.naturalHeight) {
                    this.mapEl.classList.add('base-map-image-ready');
                }
            };
            img.addEventListener('load', markReady, { once: true });
            // 論理座標・城/国IDマップは端末によらず同一。表示解像度だけを切り替える。
            this._mapBaseImageAssetSource = this._getMapBaseImageSource();
            this._mapBaseImage = img;
            img.src = this._mapBaseImageAssetSource;
            if (failedImage && failedImage.parentNode === this.mapEl) failedImage.replaceWith(img);

            // preload済みでもdecode済みとは限らないので、要素を保持したままdecodeを促します。
            if (typeof img.decode === 'function') {
                img.decode().then(markReady).catch(() => {});
            } else if (img.complete && img.naturalWidth > 0) {
                markReady();
            }
        }

        img.style.width = `${mapW}px`;
        img.style.height = `${mapH}px`;

        const wantedSource = this._getMapBaseImageSource();
        if (this._mapBaseImageAssetSource === wantedSource) {
            // 回転を元に戻した場合、先行中の逆方向の画像差し替えを破棄する。
            this._mapBaseImageSwapRequest = null;
        } else if (!this._mapBaseImageSwapRequest || this._mapBaseImageSwapRequest.source !== wantedSource) {
            // 表示中の画像を直接src変更すると、decode中に地図だけ白抜けする。
            // 次の素材を裏で読み込み、表示準備ができてからDOMを入れ替える。
            const next = new Image();
            next.alt = '';
            next.draggable = false;
            next.loading = 'eager';
            next.decoding = 'async';
            const request = {
                source: wantedSource,
                resetToken: Number(this._mapViewResetToken || 0)
            };
            this._mapBaseImageSwapRequest = request;
            let settled = false;
            const finish = async () => {
                if (settled) return;
                settled = true;
                cleanup();
                if (typeof next.decode === 'function') {
                    try { await next.decode(); } catch (e) {}
                }
                if (this._mapBaseImageSwapRequest !== request) return;
                // 完了した予約は公開可否にかかわらず消費する。休止中に端末が往復しても
                // 終了済み予約によって次回の読込が抑止されないようにする。
                this._mapBaseImageSwapRequest = null;
                if (request.resetToken !== Number(this._mapViewResetToken || 0)
                    || this._mapBaseImage !== img
                    || this._getMapBaseImageSource() !== request.source
                    || !next.naturalWidth || !next.naturalHeight) return;
                next.id = 'map-base-image';
                next.style.width = img.style.width;
                next.style.height = img.style.height;
                if (img.parentNode === this.mapEl) img.replaceWith(next);
                this._mapBaseImage = next;
                this._mapBaseImageAssetSource = request.source;
            };
            const onError = () => {
                if (settled) return;
                settled = true;
                cleanup();
                if (this._mapBaseImageSwapRequest === request) this._mapBaseImageSwapRequest = null;
            };
            const cleanup = () => {
                next.removeEventListener('load', finish);
                next.removeEventListener('error', onError);
            };
            next.addEventListener('load', finish, { once: true });
            next.addEventListener('error', onError, { once: true });
            next.src = wantedSource;
            if (next.complete && next.naturalWidth > 0) void finish();
        }
        return this._mapBaseImage;
    },

    // 新規開始・ロード時に、実際に画面へ貼る地図画像そのものの読込/decode完了を待つ正規窓口。
    // DataManagerの城/国IDマップが完成していても、表示用Imageのdecodeは別の非同期処理なので、
    // ここを待たずにロード画面を閉じるとゲーム画面だけ先に出て地図が後から現れてしまう。
    async prepareMapBaseImage(mapW, mapH) {
        const img = this._ensureMapBaseImage(mapW, mapH);
        if (!img) throw new Error('表示用地図画像を準備できませんでした。');

        if (!img.complete) {
            await new Promise((resolve, reject) => {
                const onLoad = () => {
                    cleanup();
                    resolve();
                };
                const onError = () => {
                    cleanup();
                    reject(new Error(`表示用地図画像の読み込みに失敗しました: ${img.src || ''}`));
                };
                const cleanup = () => {
                    img.removeEventListener('load', onLoad);
                    img.removeEventListener('error', onError);
                };
                img.addEventListener('load', onLoad);
                img.addEventListener('error', onError);
            });
        }

        if (!img.naturalWidth || !img.naturalHeight) {
            throw new Error(`表示用地図画像の読み込みに失敗しました: ${img.src || ''}`);
        }

        // load済みでもデコード待ちのことがあるため、対応ブラウザではdecode完了まで待つ。
        // 一部WebViewではdecode()だけが失敗する場合があるので、naturalSizeが取れていればload成功を優先する。
        if (typeof img.decode === 'function') {
            try {
                await img.decode();
            } catch (error) {
                if (!img.naturalWidth || !img.naturalHeight) throw error;
            }
        }

        if (this._mapBaseImage === img && this.mapEl) this.mapEl.classList.add('base-map-image-ready');
        return img;
    },

    // 勢力色レイヤーはスマホでは内部解像度を半分にし、Canvas/ImageDataの瞬間メモリを約1/4にします。
    // CSS上の大きさは元地図と同じなので、9:16画面で見た目のサイズは変わりません。
    _getClanColorRasterSize(mapW, mapH) {
        const isPC = document.body.classList.contains('is-pc');
        const lowMemoryMobile = !isPC && !!window.__mobileLowMemoryMode;
        const scale = isPC ? 1 : (lowMemoryMobile ? 0.25 : 0.5);
        return {
            width: Math.max(1, Math.round(mapW * scale)),
            height: Math.max(1, Math.round(mapH * scale)),
            scale
        };
    },

    // 全画面エフェクトもスマホでは半解像度へ落とします。
    // CSS上は原寸地図サイズへ拡大するため、城・国の論理座標や当たり判定は変わりません。
    _getMapOverlayRasterSize(mapW, mapH) {
        const isPC = document.body.classList.contains('is-pc');
        const lowMemoryMobile = !isPC && !!window.__mobileLowMemoryMode;
        const scale = isPC ? 1 : (lowMemoryMobile ? 0.25 : 0.5);
        return {
            width: Math.max(1, Math.round(mapW * scale)),
            height: Math.max(1, Math.round(mapH * scale)),
            scale
        };
    },

    // 雪は細かな境界線ではなく規則的な水玉を見せる静的レイヤーなので、
    // 古いスマホでは専用に1/4解像度まで落として常駐メモリと再描画量を抑えます。
    // PCは従来どおり原寸を維持します。
    _getSnowOverlayRasterSize(mapW, mapH) {
        const isPC = document.body.classList.contains('is-pc');
        const scale = isPC ? 1 : 0.25;
        return {
            width: Math.max(1, Math.round(mapW * scale)),
            height: Math.max(1, Math.round(mapH * scale)),
            scale
        };
    },

    _sampleIdMap(pixelMap, mapW, mapH, rasterW, rasterH, x, y) {
        if (!pixelMap) return 0;
        if (rasterW === mapW && rasterH === mapH) return pixelMap[y * mapW + x] || 0;
        const sx = Math.min(mapW - 1, Math.floor(((x + 0.5) * mapW) / rasterW));
        const sy = Math.min(mapH - 1, Math.floor(((y + 0.5) * mapH) / rasterH));
        return pixelMap[sy * mapW + sx] || 0;
    },

    // 勢力色の元マップは黒線部分がID=0なので、表示地図との線幅差で1px程度の隙間が見えることがあります。
    // ただし単純な膨張は隣勢力や海へにじむため、元マップ上で「1 source pixelだけ」慎重に補完します。
    // 描画pixelが覆うsource領域内に1勢力だけ存在すればその勢力を採用し、領域全体が0なら外周1pxを確認します。
    // 外周候補に複数勢力が混ざる場合、または支持pixelが1点しかない場合は補完しません。
    _sampleTerritoryOwnerWithConservativeGapFill(pixelMap, castleToClanMap, mapW, mapH, rasterW, rasterH, x, y) {
        if (!pixelMap || !castleToClanMap || mapW <= 0 || mapH <= 0 || rasterW <= 0 || rasterH <= 0) return -1;

        // 戻り値は -1=地図外/未割当、0=中立領域、1以上=勢力ID。
        // r344では勢力IDだけを返していたため、中立領域(0)と地図外(0)を区別できず、
        // 従来の半透明白で表示していた中立領域まで透明化してしまっていた。
        const centerCastleId = this._sampleIdMap(pixelMap, mapW, mapH, rasterW, rasterH, x, y);
        if (centerCastleId) return Number(castleToClanMap[centerCastleId] || 0);

        const sx0 = Math.max(0, Math.min(mapW - 1, Math.floor((x * mapW) / rasterW)));
        const sy0 = Math.max(0, Math.min(mapH - 1, Math.floor((y * mapH) / rasterH)));
        const sx1 = Math.max(sx0, Math.min(mapW - 1, Math.ceil(((x + 1) * mapW) / rasterW) - 1));
        const sy1 = Math.max(sy0, Math.min(mapH - 1, Math.ceil(((y + 1) * mapH) / rasterH) - 1));

        // ownerToken は 0=候補なし、1=中立、2以上=(勢力ID+1)。
        // 中立も実在する領域として数えることで、地図外と混同しない。
        let ownerToken = 0;
        let support = 0;
        for (let sy = sy0; sy <= sy1; sy++) {
            for (let sx = sx0; sx <= sx1; sx++) {
                const castleId = pixelMap[sy * mapW + sx] || 0;
                if (!castleId) continue;
                const token = Number(castleToClanMap[castleId] || 0) + 1;
                if (!ownerToken) ownerToken = token;
                else if (ownerToken !== token) return -1;
                support++;
            }
        }
        if (support > 0) return ownerToken - 1;

        // footprintが完全に0なら、その外周「1 source pixel」だけ確認する。
        // 補完済みpixelは参照しないため、補完が連鎖して2px・3pxへ膨張しない。
        ownerToken = 0;
        support = 0;
        const rx0 = Math.max(0, sx0 - 1);
        const ry0 = Math.max(0, sy0 - 1);
        const rx1 = Math.min(mapW - 1, sx1 + 1);
        const ry1 = Math.min(mapH - 1, sy1 + 1);
        const collectRingPixel = (sx, sy) => {
            const castleId = pixelMap[sy * mapW + sx] || 0;
            if (!castleId) return true;
            const token = Number(castleToClanMap[castleId] || 0) + 1;
            if (!ownerToken) ownerToken = token;
            else if (ownerToken !== token) return false;
            support++;
            return true;
        };
        for (let sx = rx0; sx <= rx1; sx++) {
            if (ry0 < sy0 && !collectRingPixel(sx, ry0)) return -1;
            if (ry1 > sy1 && !collectRingPixel(sx, ry1)) return -1;
        }
        for (let sy = sy0; sy <= sy1; sy++) {
            if (rx0 < sx0 && !collectRingPixel(rx0, sy)) return -1;
            if (rx1 > sx1 && !collectRingPixel(rx1, sy)) return -1;
        }
        return ownerToken && support >= 2 ? ownerToken - 1 : -1;
    },

    // contextlost中の2D描画命令は例外を投げずに無作用で終わる場合がある。
    // 全面・局所描画とも成功記録を立てる前に同じ判定を通す。
    _canPaintMapCanvas(canvas, ctx) {
        if (ctx && !ctx.isContextLost?.()) return true;
        this._invalidateMapOverlayPixels(canvas.id);
        return false;
    },

    // 巨大な全画面ImageDataを1枚作らず、短い帯だけを生成して順番にCanvasへ転送します。
    // スマホでは1回の一時RGBAを数百KB以下へ抑えます。
    _paintCanvasByStrips(canvas, paintPixel, stripRows = null) {
        if (!canvas || typeof paintPixel !== 'function') return false;
        try {
            const ctx = canvas.getContext('2d', canvas.id === 'clan-color-overlay' ? { willReadFrequently: true } : undefined);
            if (!this._canPaintMapCanvas(canvas, ctx)) return false;
            const width = canvas.width;
            const height = canvas.height;
            const isPC = document.body.classList.contains('is-pc');
            const rows = Math.max(1, Number(stripRows) || (isPC ? 128 : 32));
            ctx.clearRect(0, 0, width, height);
            for (let yStart = 0; yStart < height; yStart += rows) {
                const h = Math.min(rows, height - yStart);
                const imageData = ctx.createImageData(width, h);
                const data = imageData.data;
                for (let localY = 0; localY < h; localY++) {
                    const y = yStart + localY;
                    for (let x = 0; x < width; x++) {
                        paintPixel(data, (localY * width + x) * 4, x, y, width, height);
                    }
                }
                ctx.putImageData(imageData, 0, yStart);
            }
            return this._canPaintMapCanvas(canvas, ctx);
        } catch (error) {
            // 低メモリでCanvas backing storeが失われた場合も、UI全体を例外で止めない。
            this._invalidateMapOverlayPixels(canvas.id);
            console.warn(`地図Canvas(${canvas.id || 'unknown'})の帯状描画をスキップしました:`, error);
            return false;
        }
    },

    _paintCanvasRegions(canvas, regions, paintPixel) {
        if (!canvas || !Array.isArray(regions) || regions.length === 0 || typeof paintPixel !== 'function') return false;
        try {
            const ctx = canvas.getContext('2d', canvas.id === 'clan-color-overlay' ? { willReadFrequently: true } : undefined);
            if (!this._canPaintMapCanvas(canvas, ctx)) return false;
            const width = canvas.width;
            const height = canvas.height;
            for (const region of regions) {
                const x0 = Math.max(0, Math.min(width, Math.floor(Number(region.x0) || 0)));
                const y0 = Math.max(0, Math.min(height, Math.floor(Number(region.y0) || 0)));
                const x1 = Math.max(x0, Math.min(width, Math.ceil(Number(region.x1) || 0)));
                const y1 = Math.max(y0, Math.min(height, Math.ceil(Number(region.y1) || 0)));
                const w = x1 - x0;
                const h = y1 - y0;
                if (w <= 0 || h <= 0) continue;
                const imageData = ctx.createImageData(w, h);
                const data = imageData.data;
                for (let localY = 0; localY < h; localY++) {
                    const y = y0 + localY;
                    for (let localX = 0; localX < w; localX++) {
                        const x = x0 + localX;
                        paintPixel(data, (localY * w + localX) * 4, x, y, width, height);
                    }
                }
                ctx.putImageData(imageData, x0, y0);
            }
            return this._canPaintMapCanvas(canvas, ctx);
        } catch (error) {
            this._invalidateMapOverlayPixels(canvas.id);
            console.warn(`地図Canvas(${canvas.id || 'unknown'})の局所描画をスキップしました:`, error);
            return false;
        }
    },

    _bindMapCanvasRecovery(canvas, canvasId) {
        if (!canvas || canvas.dataset.mapRecoveryBound === '1') return;
        canvas.dataset.mapRecoveryBound = '1';
        // Canvas 2Dはcontextlostを取消するとブラウザの自動復元が止まる。
        canvas.addEventListener('contextlost', () => {
            if (document.getElementById(canvasId) !== canvas) return;
            this._invalidateMapOverlayPixels(canvasId);
        });
        canvas.addEventListener('contextrestored', () => {
            if (document.getElementById(canvasId) !== canvas) return;
            this._invalidateMapOverlayPixels(canvasId);
            if (this.isBackgroundPaused) return;
            if (canvasId === 'clan-color-overlay' && typeof this.updateClanColors === 'function') this.updateClanColors();
            if (canvasId === 'snow-overlay' && typeof this.updateSnowOverlay === 'function') this.updateSnowOverlay();
        });
    },

    // ★Round 14：普段は不要な全画面Canvasは必要になった時だけ確保します。
    _ensureMapOverlayCanvas(canvasId, zIndex = 3) {
        if (!this.mapEl) return null;
        const mapW = this.game.mapWidth || 1200;
        const mapH = this.game.mapHeight || 800;
        const raster = canvasId === 'snow-overlay'
            ? this._getSnowOverlayRasterSize(mapW, mapH)
            : this._getMapOverlayRasterSize(mapW, mapH);
        let canvas = document.getElementById(canvasId);
        if (!canvas) {
            canvas = document.createElement('canvas');
            canvas.id = canvasId;
            canvas.style.position = 'absolute';
            canvas.style.left = '0px';
            canvas.style.top = '0px';
            canvas.style.pointerEvents = 'none';
            canvas.style.zIndex = String(zIndex);
            this.mapEl.appendChild(canvas);
        }
        if (canvas.width !== raster.width || canvas.height !== raster.height) {
            canvas.width = raster.width;
            canvas.height = raster.height;
            this._invalidateMapOverlayPixels(canvasId);
        }
        canvas.style.width = `${mapW}px`;
        canvas.style.height = `${mapH}px`;
        this._bindMapCanvasRecovery(canvas, canvasId);
        return canvas;
    },

    _releaseMapOverlayCanvas(canvasId) {
        const canvas = document.getElementById(canvasId);
        const cached = canvasId === 'snow-overlay' ? this._lastSnowOverlay
            : canvasId === 'clan-color-overlay' ? this._lastClanColorOverlay : null;
        // DOMから外れていても、描画キャッシュが参照していれば同じ解放処理を通す。
        if (canvas || cached) {
            for (const target of new Set([canvas, cached])) {
                if (!target) continue;
                try {
                    const ctx = target.getContext('2d');
                    if (ctx) ctx.clearRect(0, 0, target.width, target.height);
                    target.width = 1;
                    target.height = 1;
                } catch (e) {}
                target.remove();
            }
        }
        this._invalidateMapOverlayPixels(canvasId, false);
    },

    // スマホで一時的な操作レイヤーだけを解放します。
    // 勢力色と雪は地図の継続状態を表す静的レイヤーなので、AI進行やモーダル表示をまたいで保持します。
    releaseMobileTransientMapResources() {
        if (document.body.classList.contains('is-pc')) return;
        this._stopMapInertia();
        if (typeof this._cancelActiveMapFocus === 'function') this._cancelActiveMapFocus();
        ['hover-blink-overlay', 'keep-blink-overlay'].forEach(id => this._releaseMapOverlayCanvas(id));
        document.body.classList.add('mobile-memory-guard');
    },

    _getClanColorOverlayHealthProbes(overlay) {
        if (!overlay || !this.game || !Array.isArray(this.game.castles)) return [];
        const mapW = Number(this.game.mapWidth || 1200);
        const mapH = Number(this.game.mapHeight || 800);
        const sourcePixelMap = this.pixelCastleMap || (typeof DataManager !== 'undefined' ? DataManager.castlePixelMap : null);
        if (!sourcePixelMap || sourcePixelMap.length !== mapW * mapH) return [];

        // 1点だけの健全性確認では、WebViewがCanvasの一部タイルだけ失った場合を見逃す。
        // 実際に領土内にある拠点種点を候補にし、地図上の4x4アンカーへ最も近い点を選んで
        // 東西南北へ分散した最大16点を検査する。海上の固定格子点を直接検査しないので誤判定しない。
        const candidates = [];
        for (const castle of this.game.castles) {
            const sx = Math.round(Number(castle && castle.pixelX));
            const sy = Math.round(Number(castle && castle.pixelY));
            if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= mapW || sy >= mapH) continue;
            if (!sourcePixelMap[sy * mapW + sx]) continue;
            candidates.push({ sx, sy });
        }
        if (candidates.length === 0) return [];

        const probes = [];
        const used = new Set();
        const cols = 4, rows = 4;
        for (let gy = 0; gy < rows; gy++) {
            for (let gx = 0; gx < cols; gx++) {
                const tx = ((gx + 0.5) / cols) * mapW;
                const ty = ((gy + 0.5) / rows) * mapH;
                let best = null;
                let bestDist = Infinity;
                for (const point of candidates) {
                    const dx = (point.sx - tx) / mapW;
                    const dy = (point.sy - ty) / mapH;
                    const dist = dx * dx + dy * dy;
                    if (dist < bestDist) {
                        bestDist = dist;
                        best = point;
                    }
                }
                if (!best) continue;
                const x = Math.max(0, Math.min(overlay.width - 1, Math.floor((best.sx / mapW) * overlay.width)));
                const y = Math.max(0, Math.min(overlay.height - 1, Math.floor((best.sy / mapH) * overlay.height)));
                const key = `${x},${y}`;
                if (used.has(key)) continue;
                used.add(key);
                probes.push({ x, y });
            }
        }
        return probes;
    },

    _isClanColorOverlayHealthy() {
        const overlay = document.getElementById('clan-color-overlay');
        if (!overlay || overlay.width <= 1 || overlay.height <= 1) return false;
        // 旧色の不透明な画素が残っていても、失敗・資源喪失で成功記録を失った場合は再描画する。
        if (this._lastClanColorOverlay !== overlay || this.lastClanColorsHash == null) return false;
        const mapW = Number(this.game && this.game.mapWidth || 1200);
        const mapH = Number(this.game && this.game.mapHeight || 800);
        const expected = this._getClanColorRasterSize(mapW, mapH);
        if (overlay.width !== expected.width || overlay.height !== expected.height) return false;

        const probes = this._getClanColorOverlayHealthProbes(overlay);
        if (probes.length === 0) return true;
        try {
            const ctx = overlay.getContext('2d', { willReadFrequently: true });
            if (!ctx) return false;
            // 一部だけ白く抜ける症状を拾うため、分散した領土点を複数確認する。
            // 1x1 readbackだけなので全CanvasのgetImageDataは行わない。
            for (const probe of probes) {
                if (ctx.getImageData(probe.x, probe.y, 1, 1).data[3] <= 0) return false;
            }
            return true;
        } catch (e) {
            return false;
        }
    },

    // 永続描画の成功記録はここで無効化する。解放と描画失敗・復旧予約では雪dirtyの意味を区別する。
    _invalidateMapOverlayPixels(canvasId, snowDirty = true) {
        if (canvasId === 'clan-color-overlay') {
            this.lastClanColorsHash = null;
            this._lastClanColorOverlay = null;
        } else if (canvasId === 'snow-overlay') {
            this.lastSnowHash = null;
            this._snowOverlayDirty = snowDirty;
            this._lastSnowOverlay = null;
        }
    },

    _refreshPersistentMapCompositeLayers() {
        if (!this.mapEl || this.isBackgroundPaused) return false;

        // Canvas/ImageのCPU側内容が健全でも、画面切替でcompositorの一部タイルだけが
        // 白抜けするWebView/Chromium系の症状がある。全pixelを再計算する代わりに、
        // 静的3層を「同じDOM・同じ兄弟位置」のまま一度だけ付け直し、合成面を再提示する。
        // nextSiblingを保持して元の位置へ戻すため、道路SVG・城カードとの重なり順は変えない。
        const layers = [
            // PCの地図下地はCSS background。非表示のimgを付け直す必要はない。
            document.body.classList.contains('is-pc') ? null : (this._mapBaseImage || document.getElementById('map-base-image')),
            document.getElementById('clan-color-overlay'),
            document.getElementById('snow-overlay')
        ].filter(Boolean);
        let refreshed = false;
        for (const layer of layers) {
            if (layer.parentNode !== this.mapEl) continue;
            const nextSibling = layer.nextSibling;
            this.mapEl.removeChild(layer);
            this.mapEl.insertBefore(layer, nextSibling);
            refreshed = true;
        }
        return refreshed;
    },

    recoverPersistentMapPresentation(forceFull = false) {
        if (!this.game || this.game.phase === 'title' || !this.mapEl || this.isBackgroundPaused) return false;
        const forced = !!forceFull || !!this._mapPresentationNeedsFullRecovery;
        this._mapPresentationNeedsFullRecovery = false;

        const hasHeavySnow = Array.isArray(this.game.provinces) && this.game.provinces.some(
            p => p.statusEffects && p.statusEffects.includes('heavySnow')
        );
        const clanHealthy = !forced && this._isClanColorOverlayHealthy();
        let recovered = false;
        // compositor再提示はDOMのremove/insertを伴うため、通常のモーダル開閉ごとに実行しない。
        // display:none・OS復帰・実Canvas欠損など「表示面が壊れ得る境界」だけで必要とする。
        // これを毎回行うと、白抜け対策そのものがモーダル終了時の全画面フラッシュ要因になる。
        let needsCompositeRefresh = forced || !clanHealthy;

        // display:noneをまたいだ復帰・OSの画面切替後は、Canvas内容がCPU側に残っていても
        // compositor側だけ部分欠落する端末があるため、強制予約時はhash一致を信用せず全描画する。
        // 通常のモーダル復帰では16点までの軽い健全性確認に失敗した時だけ全描画する。
        if (!clanHealthy) {
            this._invalidateMapOverlayPixels('clan-color-overlay');
            if (typeof this.updateClanColors === 'function') this.updateClanColors();
            recovered = true;
            needsCompositeRefresh = true;
        }

        if (hasHeavySnow) {
            const snowOverlay = document.getElementById('snow-overlay');
            const snowRaster = this._getSnowOverlayRasterSize(this.game.mapWidth || 1200, this.game.mapHeight || 800);
            const snowMissing = !snowOverlay || snowOverlay.width !== snowRaster.width || snowOverlay.height !== snowRaster.height
                || this._lastSnowOverlay !== snowOverlay || this.lastSnowHash == null;
            if (forced || snowMissing) {
                // 初雪は新規レイヤーの追加であって、健全な既存地図の合成面欠損ではない。
                // 通常のPC地図で全レイヤーを付け直すと、災害終了時のflashを誘発する。
                const newSnowLayer = document.body.classList.contains('is-pc')
                    && !forced && clanHealthy && !snowOverlay && this._snowOverlayDirty && this.lastSnowHash == null && !this._lastSnowOverlay;
                this._invalidateMapOverlayPixels('snow-overlay');
                if (typeof this.updateSnowOverlay === 'function') this.updateSnowOverlay();
                recovered = true;
                if (!newSnowLayer) needsCompositeRefresh = true;
            }
        }

        // getImageDataでは検知できない「backing storeは健全だがcompositorだけ白抜け」は、
        // display:none・OS復帰など明示的な危険境界では同じDOMを再提示して直す。
        // 通常モーダルは地図をDOMから外していないため、健全なCanvasを毎回remove/insertしない。
        // これにより白抜け対策を維持しつつ、通常の閉じる操作でcompositorを作り直すちらつきを避ける。
        if (needsCompositeRefresh && this._refreshPersistentMapCompositeLayers()) recovered = true;
        return recovered;
    },

    _schedulePersistentMapPresentationRecovery(forceFull = false) {
        if (forceFull) this._mapPresentationNeedsFullRecovery = true;
        if (this._mapPresentationRecoveryFrame) return;
        this._mapPresentationRecoveryFrame = requestAnimationFrame(() => {
            this._mapPresentationRecoveryFrame = null;
            if (typeof document !== 'undefined' && document.hidden) return;
            if (this.isBackgroundPaused || !this.game || this.game.phase === 'title') return;
            this.recoverPersistentMapPresentation(false);
        });
    },

    recoverMobileMapResources() {
        // 休止開始時の端末モードと復帰時のモードは異なり得る。旧ガードは常に解除する。
        document.body.classList.remove('mobile-memory-guard');
        // 継続Canvasの復旧自体は端末共通のrecoverPersistentMapPresentationへ集約する。
        // ここではスマホ固有の一時資源ガードだけを解除する。
    },

    // ★Round14：ズーム中に強制リロードされた場合だけ既存の実機診断に痕跡を残します。
    // 正常終了したら直前の診断値へ戻すため、普段のAI診断を汚しません。
    _beginMapZoomDiagnostic(level) {
        if (document.body.classList.contains('is-pc')) return;
        if (this._mapZoomPreviousDiagnostic === undefined) {
            this._mapZoomPreviousDiagnostic = this.game.readSystemDiagnosticRaw();
        }
        if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
            this.game.writeSystemDiagnostic(`map_zoom:start:${level}`);
        }
    },

    _endMapZoomDiagnostic() {
        // 開始時の退避があれば、終了時の端末表示に関係なく解放する。
        if (this._mapZoomPreviousDiagnostic === undefined) return;
        this.game.restoreSystemDiagnosticRaw(this._mapZoomPreviousDiagnostic);
        this._mapZoomPreviousDiagnostic = undefined;
    },

    initMapDrag() {
        this.isDraggingMap = false;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.scrollLeft = 0;
        this.scrollTop = 0;
        this.isMouseDown = false;
        
        this.velocityX = 0;
        this.velocityY = 0;
        this.lastDragTime = 0;
        this.lastDragX = 0;
        this.lastDragY = 0;
        this.inertiaFrame = null;
        this._mapDragReleaseTimer = null;
        this._mapDragMoveFrame = null;
        this._mapDragMovePosition = null;

        const sc = document.getElementById('map-scroll-container');
        if (!sc) return;

        sc.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return; 
            
            const isPC = document.body.classList.contains('is-pc');

            this._stopMapInertia();
            if (this._mapDragReleaseTimer) {
                clearTimeout(this._mapDragReleaseTimer);
                this._mapDragReleaseTimer = null;
            }

            this.isMouseDown = true;
            this.isDraggingMap = false;
            this.dragStartX = e.pageX - sc.offsetLeft;
            this.dragStartY = e.pageY - sc.offsetTop;
            this.scrollLeft = sc.scrollLeft;
            this.scrollTop = sc.scrollTop;
            
            this.lastDragX = this.dragStartX;
            this.lastDragY = this.dragStartY;
            if (isPC) {
                this.lastDragTime = performance.now();
                this.velocityX = 0;
                this.velocityY = 0;
            }

            sc.classList.add('grabbing');
        });

        // マウス解放とブラウザの操作中断を区別する。通常解放では慣性と
        // click抑止の短い猶予を残し、blur等の中断では保留フレームを破棄して復帰後に持ち越さない。
        const endDrag = (interrupted = false) => {
            if (!this.isMouseDown) return;
            this.isMouseDown = false;
            this._cancelPendingMapDragMove();
            sc.classList.remove('grabbing');

            if (this._mapDragReleaseTimer) {
                clearTimeout(this._mapDragReleaseTimer);
                this._mapDragReleaseTimer = null;
            }
            if (interrupted) {
                this.isDraggingMap = false;
                this.velocityX = 0;
                this.velocityY = 0;
                return;
            }
            this._mapDragReleaseTimer = setTimeout(() => {
                this._mapDragReleaseTimer = null;
                this.isDraggingMap = false;
            }, 50);

            if (document.body.classList.contains('is-pc') && (Math.abs(this.velocityX) > 0.5 || Math.abs(this.velocityY) > 0.5)) {
                this.applyInertia(sc);
            }
        };

        sc.addEventListener('mouseleave', () => endDrag());
        sc.addEventListener('mouseup', () => endDrag());
        // Alt+Tabや別ウィンドウ操作ではmouseupが地図まで届かない。
        window.addEventListener('blur', () => endDrag(true));
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) endDrag(true);
        });

        // ★追加：マウスが動きすぎた時にブラウザがパンクしないよう、処理を間引くためのスイッチです
        this.isMapTicking = false;

        sc.addEventListener('mousemove', (e) => {
            if (!this.isMouseDown) return;
            // ウィンドウ外のmouseupを取り逃しても、戻ってきた時点の実ボタン状態に従う。
            if (typeof e.buttons === 'number' && (e.buttons & 1) === 0) {
                endDrag(true);
                return;
            }
            e.preventDefault();
            const x = e.pageX - sc.offsetLeft;
            const y = e.pageY - sc.offsetTop;
            const walkX = x - this.dragStartX;
            const walkY = y - this.dragStartY;

            // ドラッグかクリックかは描画待ちにせず、この入力イベントで確定する。
            // mouseupが次のrAFより早くても、拠点のclickが誤発火しないようにする。
            if (!this.isDraggingMap) {
                if (Math.abs(walkX) <= 10 && Math.abs(walkY) <= 10) return;
                this.isDraggingMap = true;
            }

            // PCズーム中は座標の所有権をズームへ渡し、押下中の最新位置だけを保持する。
            // 完了後は新しいscrollを基準に、同じドラッグを続けられる。
            if (this.isAnimatingZoom) {
                this.dragStartX = this.lastDragX = x;
                this.dragStartY = this.lastDragY = y;
                this.lastDragTime = performance.now();
                return;
            }

            // 描画は従来どおり1フレームに集約。ただし最初のイベントを閉じ込めず
            // 最新座標へ更新し、連続mousemoveで地図が指より遅れないようにする。
            this._mapDragMovePosition = { x, y };
            if (!this.isMapTicking) {
                const dragViewToken = this._mapViewResetToken;
                this._mapDragMoveFrame = window.requestAnimationFrame(() => {
                    this._mapDragMoveFrame = null;
                    const position = this._mapDragMovePosition;
                    this._mapDragMovePosition = null;
                    if (!this.isMouseDown || dragViewToken !== this._mapViewResetToken || !position) {
                        this.isMapTicking = false;
                        return;
                    }
                    // フォーカス／ズームと同様、先行resizeの補正を先に消費する。
                    // 待機中に適用したドラッグを旧論理中心で巻き戻さない。
                    if (this._mapResizePending && !this._mapResizePending.deferred) this._applyPendingMapResize();
                    const { x, y } = position;
                    const walkX = x - this.dragStartX;
                    const walkY = y - this.dragStartY;
                    sc.scrollLeft = this.scrollLeft - walkX;
                    sc.scrollTop = this.scrollTop - walkY;

                    if (document.body.classList.contains('is-pc')) {
                        const now = performance.now();
                        const dt = now - this.lastDragTime;
                        if (dt > 0) {
                            this.velocityX = (x - this.lastDragX) / dt * 15;
                            this.velocityY = (y - this.lastDragY) / dt * 15;
                        }
                        this.lastDragTime = now;
                    }
                    this.lastDragX = x;
                    this.lastDragY = y;
                    
                    this.isMapTicking = false; // ★画面を描き終わったらスイッチを戻して、次の動きを受け付けます
                });
                
                this.isMapTicking = true; // ★処理中（描画中）の目印をつけます
            }
        });
        
        this.isZooming = false;
        sc.addEventListener('wheel', (e) => {
            if (document.body.classList.contains('is-pc')) {
                e.preventDefault(); 
                if (this.isZooming) return; 
                
                this._beginMapZoomCooldown();

                if (e.deltaY < 0) this.changeMapZoom(1, e.clientX, e.clientY);       
                else if (e.deltaY > 0) this.changeMapZoom(-1, e.clientX, e.clientY); 
            }
        }, { passive: false });

        this._mapPinchDistance = null;

        const pinchDistance = touches => Math.hypot(
            touches[0].clientX - touches[1].clientX,
            touches[0].clientY - touches[1].clientY
        );
        const resetPinch = (e) => {
            if (!e || !e.touches || e.touches.length < 2) {
                this._mapPinchDistance = null;
                this._endMapZoomCooldown();
            } else if (e.touches.length === 2 && this._mapPinchDistance !== null) {
                // 3本以上から2本に戻ったら残った組で基準を更新する。
                // 地図リセットで破棄した入力はtouchendから復活させない。
                this._mapPinchDistance = pinchDistance(e.touches);
            }
        };

        sc.addEventListener('touchstart', (e) => {
            if (e.touches.length >= 2) {
                e.preventDefault();
                this._stopMapInertia();
                this._mapPinchDistance = pinchDistance(e.touches);
            }
        }, { passive: false });

        sc.addEventListener('touchmove', (e) => {
            if (e.touches.length >= 2) e.preventDefault();
            if (e.touches.length !== 2 || this._mapPinchDistance === null || this.isZooming) return;

            const t0 = e.touches[0];
            const t1 = e.touches[1];
            const currentDist = pinchDistance(e.touches);
            const diff = currentDist - this._mapPinchDistance;

            // ★Round 13：画面中央ではなく、実際に2本指でつまんでいる中点をズーム中心にします。
            const pinchCenterX = (t0.clientX + t1.clientX) / 2;
            const pinchCenterY = (t0.clientY + t1.clientY) / 2;

            if (diff > 50) {
                this._beginMapZoomCooldown();
                this.changeMapZoom(1, pinchCenterX, pinchCenterY);
                this._mapPinchDistance = currentDist;
            } else if (diff < -50) {
                this._beginMapZoomCooldown();
                this.changeMapZoom(-1, pinchCenterX, pinchCenterY);
                this._mapPinchDistance = currentDist;
            }
        }, { passive: false });

        sc.addEventListener('touchend', resetPinch, { passive: true });
        sc.addEventListener('touchcancel', resetPinch, { passive: true });

        // OSのアプリ切替・ブラウザタブ切替では、WebViewが巨大Canvasの一部だけを破棄して
        // contextlostを通知しない場合がある。非表示になった時点で全復旧予約だけ立て、
        // 復帰後の最初の描画フレームで勢力色/雪を正規描画し直す。
        if (!this._mapVisibilityRecoveryBound) {
            this._mapVisibilityRecoveryBound = true;
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) {
                    this._mapPresentationNeedsFullRecovery = true;
                    return;
                }
                this._schedulePersistentMapPresentationRecovery(false);
            });
            window.addEventListener('pageshow', () => {
                this._schedulePersistentMapPresentationRecovery(true);
            });
        }
    },

    applyInertia(sc) {
        const friction = 0.92; 
        
        const animate = () => {
            this.velocityX *= friction;
            this.velocityY *= friction;
            
            if (Math.abs(this.velocityX) < 0.5 && Math.abs(this.velocityY) < 0.5) {
                this.inertiaFrame = null;
                return;
            }
            
            // ドラッグと同じく、先行resizeを消費してから慣性の移動量を適用する。
            if (this._mapResizePending && !this._mapResizePending.deferred) this._applyPendingMapResize();
            sc.scrollLeft -= this.velocityX;
            sc.scrollTop -= this.velocityY;
            
            this.inertiaFrame = requestAnimationFrame(animate);
        };
        
        this.inertiaFrame = requestAnimationFrame(animate);
    },
    
    fitMapToScreen() {
        if (!this.mapEl) return;
        const wrapper = document.getElementById('map-wrapper');
        const container = this.mapEl;
        
        const mapW = this.game.mapWidth || 1200;
        const mapH = this.game.mapHeight || 800;
        
        container.style.width = `${mapW}px`;
        container.style.height = `${mapH}px`;
        
        const scaleX = wrapper.clientWidth / mapW;
        const scaleY = wrapper.clientHeight / mapH;
        
        const isPC = document.body.classList.contains('is-pc');
        const config = isPC ? MAP_ZOOM_CONFIG.PC : MAP_ZOOM_CONFIG.MOBILE;

        // ★ 基準となる「画面にピッタリ合わせる（または覆い尽くす）ためのスケール」を計算します
        let baseScale = isPC ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY);

        // ★追加：ブラウザの計算誤差によって、最小まで縮小した時に上下に背景（マップの外側）が見えてしまうのを防ぐ魔法です！
        // スマホ版の時は、絶対に隙間ができないようにほんの少しだけ（1%）大きめに覆い尽くすように補正します。
        if (!isPC) {
            baseScale = baseScale * 1.01;
        }

        // ★ 基準のスケールに対して、設定した倍率（min, mid, max）を掛け算してそれぞれのズームサイズを作ります！
        this.zoomStages = [
            baseScale * (config.min || 1.0),       
            baseScale * (config.mid || 1.5),    
            baseScale * (config.max || 2.5)     
        ];
        
        // 新しいゲーム/ロードでは地図リセット時に予約された初期ズームを使う。
        // 通常は1（標準）、タイトルからの観戦だけ0（最小）を指定する。
        if (this.zoomLevel === undefined || !this.hasInitializedMap) {
            const requested = Number.isInteger(this._initialMapZoomLevel) ? this._initialMapZoomLevel : 1;
            this.zoomLevel = Math.max(0, Math.min(this.zoomStages.length - 1, requested));
            this._initialMapZoomLevel = null;
        } else {
            if (this.zoomLevel >= this.zoomStages.length) {
                this.zoomLevel = this.zoomStages.length - 1;
            }
        }
        this.mapScale = this.zoomStages[this.zoomLevel];
        
        this.applyMapScale();
        this.updateZoomButtons(); 
    },
    
    applyMapScale() {
        if(this.mapEl) {
            const mapW = this.game.mapWidth || 1200; 
            const mapH = this.game.mapHeight || 800;
            const sc = document.getElementById('map-scroll-container');
            
            if (mapW && mapH && sc) {
                const scaledW = mapW * this.mapScale;
                const scaledH = mapH * this.mapScale;
                
                let marginLeft = 0;
                let marginTop = 0;
                
                if (scaledW < sc.clientWidth) marginLeft = (sc.clientWidth - scaledW) / 2;
                if (scaledH < sc.clientHeight) marginTop = (sc.clientHeight - scaledH) / 2;
                
                this.mapEl.style.position = 'absolute';
                this.mapEl.style.left = `${marginLeft}px`;
                this.mapEl.style.top = `${marginTop}px`;
                this.mapEl.style.margin = '0px'; 
                
                this.mapEl.style.transformOrigin = '0 0';
                this.mapEl.style.transform = this._getMapScaleTransform(this.mapScale);

                this._setMapSpacerSize(
                    sc,
                    scaledW + marginLeft * 2,
                    scaledH + marginTop * 2
                );
            }
        }
    },
    
    changeMapZoom(direction, cx = null, cy = null) {
        const sc = document.getElementById('map-scroll-container');
        const isPC = document.body.classList.contains('is-pc');
        // タイトル復帰／ロードでresetMapViewState()された後に、旧ズームrAFが新しい地図へ
        // transform/scrollを戻さないため、既存のmap view世代をこの1操作の寿命として使います。
        const mapViewResetToken = Number(this._mapViewResetToken || 0);
        const isCurrentMapView = () => Number(this._mapViewResetToken || 0) === mapViewResetToken;

        if (!sc || !this.mapEl || !Array.isArray(this.zoomStages) || this.zoomStages.length === 0) return;
        if (this.isAnimatingZoom) return;
        // 前回のスマホズームの補正が次の命令の座標を上書きしないよう先に完了する。
        if (this._finishActiveMapZoom) this._finishActiveMapZoom();

        // 慣性移動とズームが同時にscrollLeft/Topを書き換えないようにします。
        this._stopMapInertia();
        if (this._mapResizePending && !this._mapResizePending.deferred) this._applyPendingMapResize();

        let oldScale = this.mapScale;
        const scales = this.zoomStages;

        let closestIdx = 0;
        let minDiff = Infinity;
        scales.forEach((s, i) => {
            let diff = Math.abs(s - oldScale);
            if (diff < minDiff) { minDiff = diff; closestIdx = i; }
        });

        let nextIdx = closestIdx + direction;
        if (nextIdx < 0) nextIdx = 0;
        if (nextIdx >= scales.length) nextIdx = scales.length - 1;

        let targetScale = scales[nextIdx];
        this.zoomLevel = nextIdx;

        if (Math.abs(targetScale - oldScale) < 0.01) return;

        if (isPC && this.isMouseDown) {
            const position = this._mapDragMovePosition;
            this.dragStartX = this.lastDragX = position?.x ?? this.lastDragX;
            this.dragStartY = this.lastDragY = position?.y ?? this.lastDragY;
            this._cancelPendingMapDragMove();
        }
        this._beginMapZoomDiagnostic(this.zoomLevel);

        const rect = sc.getBoundingClientRect();
        cx = cx !== null ? cx : rect.left + rect.width / 2;
        cy = cy !== null ? cy : rect.top + rect.height / 2;
        
        const scaleX = rect.width / sc.offsetWidth || 1;
        const scaleY = rect.height / sc.offsetHeight || 1;

        const clientX = (cx - rect.left) / scaleX;
        const clientY = (cy - rect.top) / scaleY;

        const mapW = this.game.mapWidth || 1200;
        const mapH = this.game.mapHeight || 800;
        const scW = sc.clientWidth; 
        const scH = sc.clientHeight;

        const oldMarginX = parseFloat(this.mapEl.style.left || 0);
        const oldMarginY = parseFloat(this.mapEl.style.top || 0);

        let targetMarginX = 0, targetMarginY = 0;
        if (mapW * targetScale < scW) targetMarginX = (scW - mapW * targetScale) / 2;
        if (mapH * targetScale < scH) targetMarginY = (scH - mapH * targetScale) / 2;

        const logicalX = (sc.scrollLeft + clientX - oldMarginX) / oldScale;
        const logicalY = (sc.scrollTop + clientY - oldMarginY) / oldScale;

        let targetScrollLeft = (logicalX * targetScale + targetMarginX) - clientX;
        let targetScrollTop = (logicalY * targetScale + targetMarginY) - clientY;

        let maxScrollLeft = Math.max(0, mapW * targetScale - scW);
        let maxScrollTop  = Math.max(0, mapH * targetScale - scH);

        if (targetScrollLeft < 0) targetScrollLeft = 0;
        if (targetScrollTop < 0) targetScrollTop = 0;
        if (targetScrollLeft > maxScrollLeft) targetScrollLeft = maxScrollLeft;
        if (targetScrollTop > maxScrollTop) targetScrollTop = maxScrollTop;

        if (mapW * targetScale <= scW) targetScrollLeft = 0;
        if (mapH * targetScale <= scH) targetScrollTop = 0;

        // 次のカメラ命令はこの補正を先に完了させる。旧rAFは同じ世代でも無作用にする。
        const finishZoom = () => {
            if (!isCurrentMapView()) return;
            if (this._finishActiveMapZoom !== finishZoom) return;
            this._finishActiveMapZoom = null;
            if (isPC) {
                this.mapScale = targetScale;
                this.applyMapScale();
                sc.scrollLeft = targetScrollLeft;
                sc.scrollTop = targetScrollTop;
                this.updateZoomButtons();
                this.isAnimatingZoom = false;
                this._endMapZoomDiagnostic();
                this._finishMapCameraResize(
                    (targetScrollLeft + scW / 2 - targetMarginX) / targetScale,
                    (targetScrollTop + scH / 2 - targetMarginY) / targetScale
                );
                this._rebaseMapDrag(sc);
            } else {
                if (Math.abs(sc.scrollLeft - targetScrollLeft) > 0.5) sc.scrollLeft = targetScrollLeft;
                if (Math.abs(sc.scrollTop - targetScrollTop) > 0.5) sc.scrollTop = targetScrollTop;
                this._endMapZoomDiagnostic();
            }
        };
        this._finishActiveMapZoom = finishZoom;

        if (isPC) {
            this.isAnimatingZoom = true;
            
            const startScrollLeft = sc.scrollLeft;
            const startScrollTop = sc.scrollTop;
            
            const duration = 200; 
            const startTime = performance.now();

            const animate = (currentTime) => {
                // 旧rAFは新地図のズーム入力ロックを所有しない。
                // 中断時の解放はresetMapViewStateに任せ、世代失効後は一切変更しない。
                if (!isCurrentMapView()) return;
                if (this._finishActiveMapZoom !== finishZoom) return;
                let progress = (currentTime - startTime) / duration;
                if (progress < 0) progress = 0; 
                if (progress > 1) progress = 1;
                
                const easeOut = 1 - Math.pow(1 - progress, 3);
                const currentScale = oldScale + (targetScale - oldScale) * easeOut;
                
                const currentMarginX = oldMarginX + (targetMarginX - oldMarginX) * easeOut;
                const currentMarginY = oldMarginY + (targetMarginY - oldMarginY) * easeOut;
                
                const currentScrollLeft = startScrollLeft + (targetScrollLeft - startScrollLeft) * easeOut;
                const currentScrollTop = startScrollTop + (targetScrollTop - startScrollTop) * easeOut;

                this._setMapSpacerSize(
                    sc,
                    mapW * currentScale + currentMarginX * 2,
                    mapH * currentScale + currentMarginY * 2
                );

                this.mapEl.style.position = 'absolute';
                this.mapEl.style.left = `${currentMarginX}px`;
                this.mapEl.style.top = `${currentMarginY}px`;
                this.mapEl.style.transformOrigin = '0 0';
                this.mapEl.style.transform = this._getMapScaleTransform(currentScale);

                sc.scrollLeft = currentScrollLeft;
                sc.scrollTop = currentScrollTop;

                if (progress < 1) {
                    requestAnimationFrame(animate); 
                } else {
                    finishZoom();
                }
            };
            requestAnimationFrame(animate); 
        } else {
            // ★Round 13：overflowを hidden→auto と切り替えると、古いChromeで
            // scroll範囲の再作成と強制クランプが起きやすいため、常時autoのまま更新します。
            this.mapScale = targetScale;
            this.applyMapScale();

            // spacerとtransformを同じターンで更新した直後に目的位置を設定します。
            sc.scrollLeft = targetScrollLeft;
            sc.scrollTop = targetScrollTop;

            // 一部の古いWebViewはレイアウト確定前のscroll値を丸めるため、
            // 次フレームに「ずれていた時だけ」1回補正します。
            requestAnimationFrame(finishZoom);

            this.updateZoomButtons();
        }
    },
    
    // ==========================================
    // ★Round23：イベント・戦争演出で共通利用する「拠点へカメラを寄せる」魔法
    // castle / castleId / castleId配列のいずれも受け取れます。
    // transition: 'smooth' ならぬるっと移動、'instant' なら瞬時に移動します。
    // 旧 immediate オプションも互換維持（true=instant / false=smooth）。
    // ズーム倍率は変えず、現在の倍率のまま対象地点を画面中央へ寄せます。
    // ==========================================
    focusMapOnCastle(castleOrId, options = {}) {
        const sc = document.getElementById('map-scroll-container');
        if (!sc || !this.mapEl) return Promise.resolve(false);

        const rawTargets = Array.isArray(castleOrId) ? castleOrId : [castleOrId];
        const castles = rawTargets.map(target => {
            if (!target) return null;
            if (typeof target === 'object' && target.pixelX !== undefined && target.pixelY !== undefined) return target;
            return this.game && typeof this.game.getCastle === 'function' ? this.game.getCastle(Number(target)) : null;
        }).filter(c => c && Number.isFinite(Number(c.pixelX)) && Number.isFinite(Number(c.pixelY)));

        if (castles.length === 0) return Promise.resolve(false);

        // Round20のイベント地図表示中など、通常マップ自体が退避中なら無理に動かしません。
        const scStyle = window.getComputedStyle ? window.getComputedStyle(sc) : null;
        if (sc.style.display === 'none' || (scStyle && scStyle.display === 'none')) return Promise.resolve(false);
        if (sc.clientWidth <= 0 || sc.clientHeight <= 0) return Promise.resolve(false);

        this._stopMapInertia();

        // 新しいカメラ命令が有効なら、目標位置が現位置と一致していても
        // 旧smooth移動を必ず終了させる。旧rAFが後から地図を動かすのを防ぐ。
        // 旧移動の入力ロックと完了待機も、既存のcleanupで同時に解放する。
        if (typeof this._cancelActiveMapFocus === 'function') {
            this._cancelActiveMapFocus();
        }

        // 先行ズームを確定してから新しいフォーカスの倍率と座標を求める。
        if (this._finishActiveMapZoom) this._finishActiveMapZoom();

        // 新しいカメラ命令より前の可視地図のresizeを先に確定する。
        // 旧中心の遅延補正が、後発のフォーカスを上書きしないようにする。
        if (this._mapResizePending && !this._mapResizePending.deferred && !this.isAnimatingZoom) {
            this._applyPendingMapResize();
        }

        // 通常操作は城アイコン（種点）を中心にします。戦闘・制圧など領域そのものを
        // 光らせる演出だけは、起動時に計算した領域重心へ寄せて「カメラ位置」と
        // 「点滅して見える位置」がスマホでも一致するようにします。
        const focusAnchor = options.anchor === 'territory' ? 'territory' : 'castle';
        const focusPoints = castles.map(c => {
            if (focusAnchor === 'territory') {
                const center = DataManager.castlePixelCenters && DataManager.castlePixelCenters[Number(c.id)];
                if (center && Number.isFinite(Number(center.x)) && Number.isFinite(Number(center.y))) {
                    return { x: Number(center.x), y: Number(center.y) };
                }
                const bounds = DataManager.castlePixelBounds && DataManager.castlePixelBounds[Number(c.id)];
                if (bounds) {
                    return { x: (bounds.minX + bounds.maxX) / 2, y: (bounds.minY + bounds.maxY) / 2 };
                }
            }
            return { x: Number(c.pixelX), y: Number(c.pixelY) };
        });
        const avgX = focusPoints.reduce((sum, p) => sum + p.x, 0) / focusPoints.length;
        const avgY = focusPoints.reduce((sum, p) => sum + p.y, 0) / focusPoints.length;

        const currentLeft = parseFloat(this.mapEl.style.left || 0) || 0;
        const currentTop = parseFloat(this.mapEl.style.top || 0) || 0;
        const scaledX = avgX * this.mapScale + currentLeft;
        const scaledY = avgY * this.mapScale + currentTop;

        const maxLeft = Math.max(0, sc.scrollWidth - sc.clientWidth);
        const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
        const targetLeft = Math.max(0, Math.min(maxLeft, scaledX - sc.clientWidth / 2));
        const targetTop = Math.max(0, Math.min(maxTop, scaledY - sc.clientHeight / 2));

        // ほぼ目的地なら再スクロールしません。これが二重カメラ指定の見た目上の揺れも防ぎます。
        if (Math.abs(sc.scrollLeft - targetLeft) < 1 && Math.abs(sc.scrollTop - targetTop) < 1) {
            return Promise.resolve(true);
        }

        // Round23：明示的なtransitionを最優先。旧 immediate も互換維持します。
        let transition = options.transition;
        if (transition !== 'smooth' && transition !== 'instant') {
            if (options.immediate === true) transition = 'instant';
            else if (options.immediate === false) transition = 'smooth';
            else {
                const isPC = document.body.classList.contains('is-pc');
                transition = isPC ? 'smooth' : 'instant';
            }
        }

        // OS側で「動きを減らす」が指定されている場合は瞬時移動を優先します。
        if (transition === 'smooth' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            transition = 'instant';
        }

        const lockInteraction = options.lockInteraction !== false;
        if (lockInteraction) {
            if ((this._mapFocusLockCount || 0) === 0) {
                this._mapFocusPrevPointerEvents = sc.style.pointerEvents;
            }
            this._mapFocusLockCount = (this._mapFocusLockCount || 0) + 1;
            sc.style.pointerEvents = 'none';
        }

        if (this.game && typeof this.game.writeSystemDiagnostic === 'function' && options.reason && options.diagnostic !== false) {
            this.game.writeSystemDiagnostic(`map_focus:${options.reason}:${transition}:start`, castles[0]);
        }

        return new Promise(resolve => {
            let done = false;
            let rafId = 0;

            const cleanup = (result = true) => {
                if (done) return;
                done = true;
                if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);

                if (lockInteraction) {
                    this._mapFocusLockCount = Math.max(0, (this._mapFocusLockCount || 1) - 1);
                    if (this._mapFocusLockCount === 0) {
                        sc.style.pointerEvents = this._mapFocusPrevPointerEvents || '';
                        this._mapFocusPrevPointerEvents = '';
                    }
                }

                if (this._cancelActiveMapFocus === cancelSelf) {
                    this._cancelActiveMapFocus = null;
                }
                // 移動中のresizeは到達目標を優先する。取消時も期限切れの予約を残さない。
                if (this._mapResizePending && (result || !this._mapResizePending.timer)) {
                    this._finishMapCameraResize(result ? avgX : undefined, result ? avgY : undefined);
                }

                if (this.game && typeof this.game.writeSystemDiagnostic === 'function' && options.reason && options.diagnostic !== false) {
                    this.game.writeSystemDiagnostic(`map_focus:${options.reason}:${transition}:done`, castles[0]);
                }
                resolve(result);
            };

            const cancelSelf = () => cleanup(false);
            this._cancelActiveMapFocus = cancelSelf;

            if (transition === 'instant') {
                sc.scrollLeft = targetLeft;
                sc.scrollTop = targetTop;

                // spacer/transform更新直後でも確実に目的地へ置くため、次フレームに1回だけ補正します。
                if (typeof requestAnimationFrame === 'function') {
                    rafId = requestAnimationFrame(() => {
                        rafId = 0;
                        if (Math.abs(sc.scrollLeft - targetLeft) > 0.5) sc.scrollLeft = targetLeft;
                        if (Math.abs(sc.scrollTop - targetTop) > 0.5) sc.scrollTop = targetTop;
                        cleanup(true);
                    });
                } else {
                    cleanup(true);
                }
                return;
            }

            // Round23：ブラウザ依存のscroll-behavior:smoothではなく、自前のrAF補間で統一。
            // 古いAndroid/WebViewでも速度・完了タイミングをこちらで管理できます。
            const startLeft = sc.scrollLeft;
            const startTop = sc.scrollTop;
            const dx = targetLeft - startLeft;
            const dy = targetTop - startTop;
            const distance = Math.hypot(dx, dy);
            const viewportDiag = Math.max(1, Math.hypot(sc.clientWidth, sc.clientHeight));
            const distanceRatio = Math.min(3, distance / viewportDiag);
            const duration = Number.isFinite(Number(options.duration))
                ? Math.max(120, Math.min(1200, Number(options.duration)))
                : Math.round(300 + distanceRatio * 120);
            // 古い実機では最初のrAFが数百ms遅れることがあります。開始時刻との差をそのまま
            // 進捗へ使うと、最初の描画でt=1になって「ぬるっと」ではなくワープします。
            // フレーム間の実経過を積算しつつ、1フレームで進めてよい量を50msまでに制限します。
            // 高性能端末では従来どおりの所要時間、低FPS端末では少し時間をかけてでも数フレーム描画します。
            let elapsed = 0;
            let lastFrameTime = null;
            const maxFrameAdvance = 50;

            const animate = (now) => {
                if (done) return;
                const currentTime = Number.isFinite(now) ? now : ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
                if (lastFrameTime === null) {
                    lastFrameTime = currentTime;
                } else {
                    const rawDelta = Math.max(0, currentTime - lastFrameTime);
                    elapsed += Math.min(maxFrameAdvance, rawDelta);
                    lastFrameTime = currentTime;
                }
                const t = Math.max(0, Math.min(1, elapsed / duration));
                // easeOutCubic：出だしはしっかり動き、目的地では自然に止まります。
                const eased = 1 - Math.pow(1 - t, 3);
                sc.scrollLeft = startLeft + dx * eased;
                sc.scrollTop = startTop + dy * eased;

                if (t < 1) {
                    rafId = requestAnimationFrame(animate);
                } else {
                    rafId = 0;
                    sc.scrollLeft = targetLeft;
                    sc.scrollTop = targetTop;
                    cleanup(true);
                }
            };

            if (typeof requestAnimationFrame === 'function') {
                rafId = requestAnimationFrame(animate);
            } else {
                sc.scrollLeft = targetLeft;
                sc.scrollTop = targetTop;
                cleanup(true);
            }
        });
    },

    // 既存コードとの互換窓口。今後はfocusMapOnCastleを直接awaitできます。
    scrollToActiveCastle(castle = null, immediate = false) {
        const targetCastle = castle || this.currentCastle || this.game.getCurrentTurnCastle();
        return this.focusMapOnCastle(targetCastle, {
            immediate: immediate,
            reason: 'active_castle',
            // 通常のプレイヤー復帰フォーカスは後から完了して player_turn:ready を上書きしない。
            diagnostic: false
        });
    },
    
    updateZoomButtons() {
        if (!this.mapZoomInBtn || !this.mapZoomOutBtn) return;
        
        this.mapZoomInBtn.style.display = (this.zoomLevel >= 2) ? 'none' : 'flex';
        this.mapZoomOutBtn.style.display = (this.zoomLevel <= 0) ? 'none' : 'flex';
    },
    
    // シナリオ中に変化しない道路SVGは、renderMap() のたびに作り直さず同じDOMを再利用します。
    // 所有勢力・兵数・外交状態は道路レイヤーへ含めないため、ゲーム中の状態変化とは独立した静的層です。
    _getOrBuildMapRouteSvg(mapW, mapH) {
        const castles = Array.isArray(this.game.castles) ? this.game.castles : [];
        if (this._staticRouteSvg
            && this._staticRouteCastlesSource === castles
            && this._staticRouteCastlesSize === castles.length
            && this._staticRouteMapW === mapW
            && this._staticRouteMapH === mapH) {
            return this._staticRouteSvg;
        }

        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        
        svg.setAttribute("width", mapW);
        svg.setAttribute("height", mapH);
        
        svg.style.position = "absolute";
        svg.style.left = "0px";
        svg.style.top = "0px";
        svg.style.pointerEvents = "none"; 
        svg.style.zIndex = "5"; 

        const drawnLines = new Set();
        
        // ★特定の道だけ形を変えるためのリストです！

        // Ｓ字：例：["1-2"] と書くと1番と2番の城の道がS字になります
        const forceSCurve = [];
        
        // 直線：例：["3-4"] と書くと3番と4番の城の道が真っ直ぐになります
        const forceStraight = ["17-74"];
        
        // 逆転：例：["5-6"] と書くと5番と6番の城の道の曲がる向きが逆になります
        const forceReverse = ["2-95", "15-20", "17-24", "33-42", "35-186", "38-102", "47-78", "49-78", "56-102", "58-67", "62-213", "65-99", "78-178", "78-251", "79-81", "98-101", "126-155", "153-155", "154-157", "169-171"];

        // 普通カーブ：S字を強制的に「普通のカーブ」に戻すリストです
        const forceNormalCurve = ["33-42", "47-178", "126-155"];

        // 個別にカーブの角度（深さ）を調整する箱です！
        // 今の標準サイズは「0.05 ～ 0.095」くらいです。
        const customCurveSizes = {"13-100": 1.0, "17-72": 0.3, "33-42": 0.2, "35-186": 0.3, "78-178": 0.2, "87-175": 0.16, "187-219": 0.3, "191-192": 1.1};
            // 例："7-12": 0.2,   ←かなり大回りなカーブになります
            // 例："3-5": 0.02    ←かなり直線に近い浅いカーブになります

        this.game.castles.forEach(c1 => {
            const pos1X = c1.pixelX !== undefined ? c1.pixelX : 0;
            const pos1Y = c1.pixelY !== undefined ? c1.pixelY : 0;

            if (c1.adjacentCastleIds) {
                c1.adjacentCastleIds.forEach(adjId => {
                    const c2 = this.game.getCastle(adjId);
                    if (!c2) return;

                    const pairKey = c1.id < adjId ? `${c1.id}-${adjId}` : `${adjId}-${c1.id}`;

                    if (!drawnLines.has(pairKey)) {
                        drawnLines.add(pairKey);

                        const pos2X = c2.pixelX !== undefined ? c2.pixelX : 0;
                        const pos2Y = c2.pixelY !== undefined ? c2.pixelY : 0;

                        const dx = pos2X - pos1X;
                        const dy = pos2Y - pos1Y;
                        const dist = Math.hypot(dx, dy);

                        // ★追加：距離が0（スタートとゴールが同じ場所）の時は、計算が壊れてしまうので線を引くのをやめます！
                        if (dist === 0) return;

                        let curveSize = dist * (0.05 + ((c1.id * c2.id) % 10) * 0.005);
                        
                        // もし「個別に角度を調整する箱」に数字が書かれていたら、それで上書きします！
                        if (customCurveSizes[pairKey] !== undefined) {
                            curveSize = dist * customCurveSizes[pairKey];
                        }

                        let dir = ((c1.id + c2.id) % 2 === 0) ? 1 : -1;

                        // もし「曲がる向きを逆にするリスト」にこの道が入っていたら、向きを反対にします！
                        if (forceReverse.includes(pairKey)) {
                            dir = dir * -1;
                        }

                        const nx = -dy / dist;
                        const ny = dx / dist;

                        const path = document.createElementNS(svgNS, "path");

                        let lineType = "curve"; 
                        
                        if (((c1.id + c2.id) % 3 === 0)) {
                            lineType = "s-curve";
                        }
                        
                        if (forceSCurve.includes(pairKey)) lineType = "s-curve";
                        if (forceStraight.includes(pairKey)) lineType = "straight";
                        
                        // もし「強制的に普通のカーブにするリスト」に入っていたら、S字をやめてカーブに戻します！
                        if (forceNormalCurve.includes(pairKey)) {
                            lineType = "curve";
                        }

                        if (lineType === "s-curve") {
                            const cp1X = pos1X + dx * 0.33 + nx * curveSize * dir;
                            const cp1Y = pos1Y + dy * 0.33 + ny * curveSize * dir;
                            const cp2X = pos1X + dx * 0.67 + nx * curveSize * -dir; 
                            const cp2Y = pos1Y + dy * 0.67 + ny * curveSize * -dir; 
                            
                            path.setAttribute("d", `M ${pos1X} ${pos1Y} C ${cp1X} ${cp1Y}, ${cp2X} ${cp2Y}, ${pos2X} ${pos2Y}`);
                        } else if (lineType === "straight") {
                            path.setAttribute("d", `M ${pos1X} ${pos1Y} L ${pos2X} ${pos2Y}`);
                        } else {
                            const midX = (pos1X + pos2X) / 2;
                            const midY = (pos1Y + pos2Y) / 2;
                            const cpX = midX + nx * curveSize * dir;
                            const cpY = midY + ny * curveSize * dir;
                            
                            path.setAttribute("d", `M ${pos1X} ${pos1Y} Q ${cpX} ${cpY} ${pos2X} ${pos2Y}`);
                        }

                        // ★超重要な修正：念のため、お互いの出席番号を絶対に「数字」として扱ってから確認します！
                        const numAdjId = Number(adjId);
                        const numC1Id = Number(c1.id);
                        const isSeaRoute = (c1.seaRouteIds && c1.seaRouteIds.includes(numAdjId)) || 
                                           (c2.seaRouteIds && c2.seaRouteIds.includes(numC1Id));

                        path.setAttribute("fill", "transparent");
                        
                        if (isSeaRoute) {
                            // 海路の時：少し青っぽくして、透明にして、海路っぽく点線にします！
                            path.setAttribute("stroke", "rgba(100, 200, 255, 0.7)"); 
                            path.setAttribute("stroke-width", "2.0");
                            path.setAttribute("stroke-dasharray", "6, 4"); // 6ピクセル描いて4ピクセル休む「点線」の魔法です
                        } else {
                            // 普通の陸路の時：今まで通りです
                            path.setAttribute("stroke", "rgba(255, 250, 200, 0.9)"); 
                            path.setAttribute("stroke-width", "1.5");
                            path.removeAttribute("stroke-dasharray"); // 念のため点線の魔法を消しておきます
                        }
                        
                        svg.appendChild(path);
                    }
                });
            }
        });
        

        this._staticRouteSvg = svg;
        this._staticRouteCastlesSource = castles;
        this._staticRouteCastlesSize = castles.length;
        this._staticRouteMapW = mapW;
        this._staticRouteMapH = mapH;
        return svg;
    },

    // 同一シナリオ中は拠点カードDOMを保持し、renderMap() のたびに作り直さない。
    // 位置・規模・所有・城主・軍団・諸勢力など、表示に必要な状態だけを差分同期する。
    _releaseCastleCardCache() {
        if (this._castleCardCache && typeof this._castleCardCache.values === 'function') {
            for (const card of this._castleCardCache.values()) {
                if (card && card.parentNode === this.mapEl) card.remove();
            }
            this._castleCardCache.clear();
        }
        this._castleCardCache = null;
        this._castleCardCastlesSource = null;
        this._castleCardCastlesSize = -1;
        this._castleCardMapW = 0;
        this._castleCardMapH = 0;
    },

    _canReuseCastleCardLayer(mapW, mapH, baseMapImage) {
        const castles = this.game && Array.isArray(this.game.castles) ? this.game.castles : null;
        if (!castles || !(this._castleCardCache instanceof Map)) return false;
        if (this._castleCardCastlesSource !== castles) return false;
        if (this._castleCardCastlesSize !== castles.length || this._castleCardCache.size !== castles.length) return false;
        if (this._castleCardMapW !== mapW || this._castleCardMapH !== mapH) return false;
        return !!baseMapImage && baseMapImage.parentNode === this.mapEl;
    },

    _getCastleCardElements() {
        if (this._castleCardCache instanceof Map && this._castleCardCache.size > 0) {
            return Array.from(this._castleCardCache.values());
        }
        return this.mapEl ? Array.from(this.mapEl.querySelectorAll('.castle-card')) : [];
    },

    _getCastleCardVisual(castle) {
        const totalValue = (castle.kokudaka || 0) + (castle.defense || 0);
        const deficit = Math.max(0, 4000 - totalValue);
        const scaleDownPercent = Math.floor(deficit / 200);
        const scaleRatio = 1 - (scaleDownPercent * 0.01);
        const castleCardConfig = window.GameConfig.Map.CastleCard;
        const rawScale = castleCardConfig.BaseScale * scaleRatio;
        let iconTier = 1;
        if (totalValue >= castleCardConfig.Tier4MinTotal) iconTier = 4;
        else if (totalValue >= castleCardConfig.Tier3MinTotal) iconTier = 3;
        else if (totalValue >= castleCardConfig.Tier2MinTotal) iconTier = 2;
        const tierScaleMultiplier = Number(castleCardConfig.IconScaleMultipliers[iconTier]);
        return {
            totalValue,
            iconTier,
            currentScale: rawScale * tierScaleMultiplier
        };
    },

    _buildCastleCardContent(castle, isDaimyoSelect) {
        if (isDaimyoSelect) {
            return { signature: 'daimyo-select', html: '' };
        }

        const castellan = this.game.getBusho(castle.castellanId);
        const clanData = this.game.getClan(castle.ownerClan);
        const castellanName = castellan ? castellan.name : '-';
        const clanName = clanData ? clanData.name : '中立';
        // 拠点ツールチップはHTMLの装飾を保持し、セーブ由来の名称だけを表示直前に安全化する。
        // _castleContentSignature は生の名称を使い続け、変更時の差分更新を維持する。
        const escapeName = value => StatPresenter.escapePlainText(value);
        const kunishus = this.game.kunishuSystem ? this.game.kunishuSystem.getKunishusInCastle(castle.id) : [];
        let kunishuHtml = '';
        const kunishuSignature = [];

        if (kunishus && kunishus.length > 0) {
            kunishuHtml = '<div class="kunishu-icons-container">';
            kunishus.forEach(k => {
                const kLeader = this.game.getBusho(k.leaderId);
                const kLeaderName = kLeader ? kLeader.name : '頭領';
                const kName = k.getName(this.game);
                kunishuSignature.push([k.id, k.leaderId, kName, kLeaderName]);
                kunishuHtml += `
                    <div class="kunishu-icon-wrap">
                        <img src="data/images/map/kunishu_icon.webp" class="kunishu-icon-img">
                        <div class="hover-info kunishu-hover-info">
                            <div class="info-line">${escapeName(kName)}</div>
                            <div class="info-line">${escapeName(kLeaderName)}</div>
                        </div>
                    </div>
                `;
            });
            kunishuHtml += '</div>';
        }

        let legionMarkerHtml = '';
        const legionId = Number(castle.legionId || 0);
        if (legionId > 0) {
            const kanjiNumbers = ['', '一', '二', '三', '四', '五', '六', '七', '八'];
            const kanjiLegionId = kanjiNumbers[legionId] || legionId;
            legionMarkerHtml = `<div class="legion-marker-base legion-color-${legionId} hidden">${kanjiLegionId}</div>`;
        }

        const signature = JSON.stringify([
            castle.name,
            Number(castle.ownerClan || 0),
            clanName,
            Number(castle.castellanId || 0),
            castellanName,
            legionId,
            kunishuSignature
        ]);
        const html = `
            <div class="hover-info">
                <div class="info-line name">${escapeName(castle.name)}</div>
                <div class="info-line">${escapeName(clanName)}</div>
                <div class="info-line">${escapeName(castellanName)}</div>
            </div>
            ${kunishuHtml}
            ${legionMarkerHtml}
        `;
        return { signature, html };
    },

    _bindCastleCardEvents(card) {
        if (!card || card.dataset.mapEventsBound === '1') return;
        card.dataset.mapEventsBound = '1';

        card.onclick = (e) => {
            e.stopPropagation();
            if (this.isDraggingMap || !this.game) return;
            const castle = this.game.getCastle(Number(card.dataset.castleId || 0));
            if (!castle) return;

            const isSelectionMode = this.game.selectionMode !== null;
            if (this.game.phase === 'daimyo_select') {
                if (Number(castle.ownerClan) === 0) return;
                if (window.AudioManager) window.AudioManager.playSE('choice.ogg');
                this.game.handleDaimyoSelect(castle);
                return;
            }

            if (this.game.isProcessingAI && !isSelectionMode) return;
            if (isSelectionMode) {
                if (!Array.isArray(this.game.validTargets) || !this.game.validTargets.includes(castle.id)) return;
                if (window.AudioManager) window.AudioManager.playSE('choice.ogg');
                this.game.commandSystem.resolveMapSelection(castle);
                return;
            }

            if (window.AudioManager) window.AudioManager.playSE('choice.ogg');
            if (this.currentCastle && Number(this.currentCastle.id) === Number(castle.id)) {
                this.showCastleMenuModal(castle);
            } else {
                this.showControlPanel(castle);
            }
        };

        card.onmouseenter = () => {
            if (!document.body.classList.contains('is-pc') || document.body.classList.contains('is-touch-input')) return;
            const castle = this.game ? this.game.getCastle(Number(card.dataset.castleId || 0)) : null;
            if (!castle) return;
            const rect = card.getBoundingClientRect();
            const scrollContainer = document.getElementById('map-scroll-container');
            if (!scrollContainer) return;
            const containerRect = scrollContainer.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;

            card.classList.remove('tooltip-bottom', 'tooltip-left', 'tooltip-right');
            if (cy - containerRect.top < 150) card.classList.add('tooltip-bottom');
            if (cx - containerRect.left < 200) card.classList.add('tooltip-left');
            else if (containerRect.right - cx < 200) card.classList.add('tooltip-right');

            const clanId = Number(castle.ownerClan || 0);
            if (clanId !== 0) this.drawClanHighlight('hover-blink-overlay', clanId, {r: 255, g: 255, b: 255}, 120);
        };

        card.onmouseleave = () => {
            if (!document.body.classList.contains('is-pc') || document.body.classList.contains('is-touch-input')) return;
            card.classList.remove('tooltip-bottom', 'tooltip-left', 'tooltip-right');
            this.clearClanHighlight('hover-blink-overlay');
        };
    },

    _syncCastleCard(card, castle, context) {
        if (!card || !castle) return false;
        const { isDaimyoSelect, isSelectionMode, validTargetSet } = context;
        card.setAttribute('data-castle-id', String(castle.id));
        card.dataset.clan = String(castle.ownerClan);

        const posX = castle.pixelX !== undefined ? castle.pixelX : 0;
        const posY = castle.pixelY !== undefined ? castle.pixelY : 0;
        const positionSignature = `${posX},${posY}`;
        if (card._castlePositionSignature !== positionSignature) {
            card.style.left = `${posX}px`;
            card.style.top = `${posY}px`;
            card._castlePositionSignature = positionSignature;
        }

        const sizeSignature = `${castle.kokudaka || 0},${castle.defense || 0}`;
        if (card._castleSizeSignature !== sizeSignature) {
            const visual = this._getCastleCardVisual(castle);
            card.style.setProperty('--castle-scale', visual.currentScale);
            card.dataset.iconTier = String(visual.iconTier);
            for (let tier = 1; tier <= 4; tier++) {
                card.classList.toggle(`icon-tier-${tier}`, visual.iconTier === tier);
            }
            card._castleSizeSignature = sizeSignature;
        }

        card.classList.toggle('done', !!castle.isDone);

        const content = this._buildCastleCardContent(castle, isDaimyoSelect);
        if (card._castleContentSignature !== content.signature) {
            card.innerHTML = content.html;
            card._castleContentSignature = content.signature;
            card.querySelectorAll('.kunishu-icon-img').forEach(img => {
                img.addEventListener('error', () => img.classList.add('is-broken'), { once: true });
            });
        }

        card.classList.remove('dimmed', 'selectable-target');
        card.style.cursor = '';
        if (isDaimyoSelect) {
            if (Number(castle.ownerClan) === 0) {
                card.style.cursor = 'default';
                card.classList.add('dimmed');
            } else {
                card.style.cursor = 'pointer';
            }
        } else if (!this.game.isProcessingAI || isSelectionMode) {
            if (isSelectionMode) {
                if (validTargetSet && validTargetSet.has(castle.id)) {
                    card.classList.add('selectable-target');
                } else {
                    card.classList.add('dimmed');
                }
            }
        } else {
            card.style.cursor = 'default';
        }
        return true;
    },

    _syncCastleCardLayer(context) {
        if (!(this._castleCardCache instanceof Map)) this._castleCardCache = new Map();
        this._castleCardCastlesSource = this.game.castles;
        this._castleCardCastlesSize = this.game.castles.length;
        this._castleCardMapW = context.mapW;
        this._castleCardMapH = context.mapH;

        for (const castle of this.game.castles) {
            const key = String(castle.id);
            let card = this._castleCardCache.get(key);
            if (!card) {
                card = document.createElement('div');
                card.className = 'castle-card';
                this._bindCastleCardEvents(card);
                this._castleCardCache.set(key, card);
            }
            if (card.parentNode !== this.mapEl) this.mapEl.appendChild(card);
            this._syncCastleCard(card, castle, context);
        }
    },

    refreshCastlePresentations(castleIds = null) {
        if (!this.mapEl || this.isBackgroundPaused || !(this._castleCardCache instanceof Map)) return false;
        const targetIds = Array.isArray(castleIds)
            ? new Set(castleIds.map(id => Number(id)).filter(Number.isFinite))
            : null;
        if (targetIds && targetIds.size === 0) return false;

        const isSelectionMode = this.game.selectionMode !== null;
        const validTargetSet = isSelectionMode ? new Set(this.game.validTargets) : null;
        const context = {
            mapW: this.game.mapWidth || 1200,
            mapH: this.game.mapHeight || 800,
            isDaimyoSelect: this.game.phase === 'daimyo_select',
            isSelectionMode,
            validTargetSet
        };
        let changed = false;
        for (const castle of this.game.castles) {
            if (targetIds && !targetIds.has(Number(castle.id))) continue;
            const card = this._castleCardCache.get(String(castle.id));
            if (!card || card.parentNode !== this.mapEl) continue;
            this._syncCastleCard(card, castle, context);
            changed = true;
        }
        return changed;
    },

    renderMap() {
        if (!this.mapEl) return;

        const mapW = this.game.mapWidth || 1200;
        const mapH = this.game.mapHeight || 800;
        const pixelCount = mapW * mapH;
        // DataManagerがロード時に1回だけ生成したコンパクトIDマップをUIへ受け渡します。
        if (DataManager.castlePixelMap && DataManager.castlePixelMap.length === pixelCount) {
            this.pixelCastleMap = DataManager.castlePixelMap;
        }
        if (DataManager.provincePixelMap && DataManager.provincePixelMap.length === pixelCount) {
            this.pixelProvinceMap = DataManager.provincePixelMap;
        }
        const baseMapImage = this._ensureMapBaseImage(mapW, mapH);
        const canReuseCastleLayer = this._canReuseCastleCardLayer(mapW, mapH, baseMapImage);

        // ★Round14：勢力色Canvasは地図の静的コア層なので、renderMapをまたいで再利用します。
        // 毎回3.8MB級のCanvasを捨てて作り直すメモリピークを避けます。
        let persistentClanColor = document.getElementById('clan-color-overlay') || this._lastClanColorOverlay || null;

        // ★Round15：雪Canvasも「雪が存在する間」は静的表示層として再利用します。
        // renderMapごとにCanvasを捨てて、別途3.8MB級ImageDataで復元する必要をなくします。
        const hasHeavySnowForRender = Array.isArray(this.game.provinces) && this.game.provinces.some(
            p => p.statusEffects && p.statusEffects.includes('heavySnow')
        );
        let persistentSnowOverlay = hasHeavySnowForRender
            ? (document.getElementById('snow-overlay') || this._lastSnowOverlay || null)
            : null;
        if (!hasHeavySnowForRender) {
            this._releaseMapOverlayCanvas('snow-overlay');
            persistentSnowOverlay = null;
        }

        // ★Round5/14/15/16：一時エフェクトCanvasだけを縮めて解放します。
        // 同一シナリオの差分更新時はPC hover Canvasだけ再利用し、その他の一時Canvasは従来どおり破棄します。
        const keepHoverOverlay = canReuseCastleLayer
            && document.body.classList.contains('is-pc')
            && !document.body.classList.contains('is-touch-input')
            ? document.getElementById('hover-blink-overlay')
            : null;
        this.mapEl.querySelectorAll('canvas').forEach(oldCanvas => {
            if (oldCanvas === persistentClanColor || oldCanvas === persistentSnowOverlay || oldCanvas === keepHoverOverlay) return;
            try {
                const oldCtx = oldCanvas.getContext('2d');
                if (oldCtx) oldCtx.clearRect(0, 0, oldCanvas.width, oldCanvas.height);
                oldCanvas.width = 1;
                oldCanvas.height = 1;
            } catch (e) {}
            if (canReuseCastleLayer && oldCanvas.parentNode === this.mapEl) oldCanvas.remove();
        });
        if (keepHoverOverlay) this.clearClanHighlight('hover-blink-overlay');
        this.mapEl.querySelectorAll('.daimyo-name-label').forEach(label => label.remove());

        // 地図画像と拠点カードは、同一シナリオならDOMを保持したまま使います。
        // シナリオ切替・ロード等で正本配列が変わった時だけ、従来どおり静的層を作り直します。
        if (!canReuseCastleLayer) {
            this._releaseCastleCardCache();
            this.mapEl.replaceChildren(baseMapImage);
        }
        if (persistentClanColor) {
            const clanRaster = this._getClanColorRasterSize(mapW, mapH);
            if (persistentClanColor.width !== clanRaster.width || persistentClanColor.height !== clanRaster.height) {
                persistentClanColor.width = clanRaster.width;
                persistentClanColor.height = clanRaster.height;
            }
            persistentClanColor.style.width = `${mapW}px`;
            persistentClanColor.style.height = `${mapH}px`;
            if (persistentClanColor.parentNode !== this.mapEl) this.mapEl.appendChild(persistentClanColor);
        }
        if (persistentSnowOverlay) {
            const snowRaster = this._getSnowOverlayRasterSize(mapW, mapH);
            if (persistentSnowOverlay.width !== snowRaster.width || persistentSnowOverlay.height !== snowRaster.height) {
                persistentSnowOverlay.width = snowRaster.width;
                persistentSnowOverlay.height = snowRaster.height;
                this._snowOverlayDirty = true;
            }
            persistentSnowOverlay.style.width = `${mapW}px`;
            persistentSnowOverlay.style.height = `${mapH}px`;
            this._bindMapCanvasRecovery(persistentSnowOverlay, 'snow-overlay');
            if (persistentSnowOverlay.parentNode !== this.mapEl) this.mapEl.appendChild(persistentSnowOverlay);
        }
        
        // ★追加：一旦、勢力名シールが出ている合図をリセットします
        document.body.classList.remove('showing-daimyo-labels');

        const isSelectionMode = (this.game.selectionMode !== null);
        // 選択モード中は、同じvalidTargetsを全拠点カード・勢力名ラベルから何度もincludesしない。
        // Setはincludesと同じSameValueZero比較なので候補範囲・ID型の意味を変えない。
        const validTargetSet = isSelectionMode ? new Set(this.game.validTargets) : null;
        const isDaimyoSelect = (this.game.phase === 'daimyo_select');

        // ★超重要修正：マップの大きさを計算する前に、大名選択モードの目印をつけて画面を広げておきます！
        // （これをしないと、画面が広がる前の小さいサイズでマップが作られてしまい、上下に隙間ができてしまいます）
        if (isDaimyoSelect) {
            document.body.classList.add('daimyo-select-mode');
        } else {
            document.body.classList.remove('daimyo-select-mode');
        }
        
        if (!this.hasInitializedMap && this.game.castles.length > 0) {
            this.fitMapToScreen();
            this.hasInitializedMap = true;
            
            const sc = document.getElementById('map-scroll-container');
            if (sc) {
                const initToken = Number(this._mapViewResetToken || 0);
                setTimeout(() => {
                    // リセット前の古い初期フォーカス予約は、新しいゲーム/ロードへ持ち越さない。
                    if (initToken !== Number(this._mapViewResetToken || 0) || !this.hasInitializedMap) return;
                    const isPC = document.body.classList.contains('is-pc');
                    const folderName = this.game.scenarioFolder;
                    const scenario = this.game.scenarioDefinition || (typeof DataManager !== 'undefined' ? DataManager.getScenarioDefinition(folderName) : null);
                    const configuredId = scenario ? (isPC ? scenario.initialMapCenterPC : scenario.initialMapCenterMobile) : 0;
                    const centerCastleId = Number(configuredId) || 7;
                    // 初回表示は常にシナリオ既定地点。前回選択城や現在ターン城を初期中心には使わない。
                    const centerCastle = this.game.getCastle(centerCastleId);
                    if (centerCastle) {
                        // お城が見つかったら、そこを真ん中にして映します。最初は一瞬で移動させます！
                        this.scrollToActiveCastle(centerCastle, true);
                    } else {
                        // もしお城が見つからなかった時のためのお守りです（今まで通り全体の真ん中を映します）
                        sc.scrollTo({
                            left: (sc.scrollWidth - sc.clientWidth) / 2,
                            top: (sc.scrollHeight - sc.clientHeight) / 2,
                            behavior: 'auto'
                        });
                    }
                }, 0);
            }
        }

        if (this.mapGuide) {
            if(isSelectionMode) {
                this.mapGuide.classList.remove('hidden'); 
                this.mapGuide.textContent = this.game.commandSystem.getSelectionGuideMessage();
            } else if (isDaimyoSelect) {
                // ★修正：城を選んでいる時は案内板を非表示にします！
                if (this.selectedDaimyoId) {
                    this.mapGuide.classList.add('hidden');
                } else {
                    this.mapGuide.classList.remove('hidden'); 
                    this.mapGuide.textContent = "操作する勢力を選択してください";
                }
            } else {
                this.mapGuide.classList.add('hidden'); 
            }
        }
        if (this.aiGuard) { 
            // マップで対象を選んでいる最中(isSelectionMode)は、バリアを完全に消して触れるようにします
            if (isSelectionMode) {
                this.aiGuard.classList.add('hidden'); 
            } else if (this.game.isProcessingAI) {
                // AI処理中なら絶対にバリアを張ります！
                this.aiGuard.classList.remove('hidden'); 
                
            } else {
                // AI処理中でなければバリアを消します
                this.aiGuard.classList.add('hidden'); 
            }
            // 再描画・選択開始・終了でも同じ表示予約を更新する。
            this.applyAIGuardTextState();
        }

        // 変更後
        const activeCastle = this.currentCastle || this.game.getCurrentTurnCastle(); // ★今ターンが来ている城を覚えておきます
        this.updateInfoPanel(activeCastle);


        // ==========================================
        // ★最新版：勢力の色で国を塗るための画用紙を敷きます！
        // ==========================================
        let clanColorOverlay = persistentClanColor || document.getElementById('clan-color-overlay');
        if (!clanColorOverlay) {
            const clanRaster = this._getClanColorRasterSize(mapW, mapH);
            clanColorOverlay = document.createElement('canvas');
            clanColorOverlay.id = 'clan-color-overlay';
            clanColorOverlay.width = clanRaster.width;
            clanColorOverlay.height = clanRaster.height;
            clanColorOverlay.style.position = 'absolute';
            clanColorOverlay.style.left = '0px';
            clanColorOverlay.style.top = '0px';
            clanColorOverlay.style.width = `${mapW}px`;
            clanColorOverlay.style.height = `${mapH}px`;
            clanColorOverlay.style.pointerEvents = 'none'; 
            clanColorOverlay.style.zIndex = '2'; // マップのすぐ上に敷きます
        }
        this._bindMapCanvasRecovery(clanColorOverlay, 'clan-color-overlay');
        if (clanColorOverlay.parentNode !== this.mapEl) this.mapEl.appendChild(clanColorOverlay);

        // ★Round14：普段透明な全画面Canvasは常駐させません。
        // PCのhoverだけは頻繁に使うためPC時のみ先に確保し、
        // 地方ハイライト・キープ光・雪は実際に必要になった時だけ生成します。
        if (document.body.classList.contains('is-pc') && !document.body.classList.contains('is-touch-input')) {
            this._ensureMapOverlayCanvas('hover-blink-overlay', 3);
        }

        const routeSvg = this._getOrBuildMapRouteSvg(mapW, mapH);
        if (routeSvg.parentNode !== this.mapEl) this.mapEl.appendChild(routeSvg);
        
        this._syncCastleCardLayer({
            mapW,
            mapH,
            isDaimyoSelect,
            isSelectionMode,
            validTargetSet
        });

        // ==========================================
        // ★名前を絶対に手前に出して、重ならないように避ける魔法！
        // ==========================================
        // ★書き換え：大名選択の時だけじゃなく、外交などを選んでいる時(isSelectionMode)にもシールを出します！
        if (isDaimyoSelect || isSelectionMode) {
            this.renderDaimyoLabels(validTargetSet);
        }
        
        this.updateCastleGlows();
        // 同一シナリオの通常renderMapでは、健全な静的3層を毎回remove/insertしない。
        // 解像度変更と全復旧予約が重なった場合は、復旧を通常更新より先に確定する。
        // 既存の成功hashを通常更新でも共用し、直前に描いた全pixelを再描画しない。
        if (canReuseCastleLayer && this._mapPresentationNeedsFullRecovery) {
            this.recoverPersistentMapPresentation(false);
        }
        this.updateSnowOverlay(); // ★大雪の表示を更新します！
        this.updateClanColors(); // ★勢力の色で地図を塗る魔法を実行します！

        // ★追加：駆虎呑狼などで、キープして光らせる魔法を実行します！
        this.updateKeepHighlight();

        // ==========================================
        // ★大名選択モードの見た目とボタンを切り替える魔法です！
        // ==========================================
        const backToScenarioBtn = document.getElementById('btn-back-to-scenario');
        const confirmButtons = document.querySelector('.daimyo-confirm-buttons');

        if (isDaimyoSelect) {
            // まだ大名を選んでいない時
            if (!this.selectedDaimyoId) {
                // 大名情報の箱と、独立した「開始・戻る」ボタンを隠す
                if (this.daimyoConfirmModal) this.daimyoConfirmModal.classList.add('hidden');
                if (confirmButtons) confirmButtons.classList.add('hidden');
                
                // シナリオ選択に戻るボタンを出す
                if (backToScenarioBtn) {
                    backToScenarioBtn.classList.remove('hidden');
                    backToScenarioBtn.onclick = async () => {
                        // 二重に鳴るのを防ぐため、ここでの音の魔法を消します
                        document.body.classList.remove('daimyo-select-mode');
                        backToScenarioBtn.classList.add('hidden');

                        // 固定画面の可視化はreturnToTitle側が一元管理する。
                        const titleReady = await this.returnToTitle();
                        if (!titleReady) return; // 後発ロード・開始で復帰が失効した場合は何もしない。
                        if (this.game) this.game.startNewGame();
                    };
                }
            } else {
                // 大名を選んでいる時は「シナリオ選択に戻る」を隠す
                // （大名情報や開始・戻るボタンの表示は ui.js が担当してくれます）
                if (backToScenarioBtn) backToScenarioBtn.classList.add('hidden');
            }
        } else {
            if (backToScenarioBtn) backToScenarioBtn.classList.add('hidden');
            if (confirmButtons) confirmButtons.classList.add('hidden');
        }
    },
    

    /**
     * AI観戦中の所有変更を、全城DOMを作り直さず既存カードへ反映します。
     * フルrenderMap()は低メモリ端末で大きなDOM/GPUピークになるため、
     * 城所有・城主・軍団表示と勢力色だけを局所更新し、完全再描画は安全地点へ延期します。
     */
    refreshCastleOwnershipPresentation(castleIds = []) {
        if (!this.mapEl || this.isBackgroundPaused) return false;
        const targetIds = new Set((castleIds || []).map(id => Number(id)).filter(Number.isFinite));
        if (targetIds.size === 0) return false;

        // 所有変更だけの専用DOM書換を増やさず、通常の拠点差分同期を正本として使う。
        const changed = this.refreshCastlePresentations(Array.from(targetIds));
        if (!changed) return false;

        this.updateCastleGlows();
        this.updateClanColors();
        if (this.currentCastle && targetIds.has(Number(this.currentCastle.id))) {
            this.updateInfoPanel(this.currentCastle);
        }
        return true;
    },

    // ★新魔法：勢力の名前を賢く並べる魔法です
    renderDaimyoLabels(validTargetSet = null) {
        const labelsData = [];
        const selectionTargetSet = this.game.selectionMode
            ? (validTargetSet || new Set(this.game.validTargets))
            : null;

        // ★追加：諸勢力コマンドや、出陣・援軍、計略などで城を選ぶ時は大名の名前シールを出さないようにします！
        const hiddenModes = [
            'kunishu_goodwill', 'kunishu_subjugate',
            'war',
            'atk_self_reinforcement', 'atk_ally_reinforcement',
            'def_self_reinforcement', 'def_ally_reinforcement',
            'incite', 'rumor', 'headhunt', 'sabotage', 'assassinate' // 計略コマンド用
        ];
        if (hiddenModes.includes(this.game.selectionMode)) return;

        // ★ここから追加：外交や計略以外の「自国の城しか選ばないコマンド（輸送など）」の時は名前シールを出さない魔法！
        if (this.game.selectionMode) {
            // 選べる城の中に、自分の勢力以外の城があるかチェックします
            const hasOtherClanTarget = this.game.validTargets.some(castleId => {
                const c = this.game.getCastle(castleId);
                return c && c.ownerClan !== 0 && c.ownerClan !== this.game.playerClanId;
            });
            // もし自国の城しか選べないなら、名前シールは出しません
            if (!hasOtherClanTarget) {
                return;
            }
        }
        
        // ★追加：ここまで来たら名前シールを出すので、bodyに目印をつけます！
        document.body.classList.add('showing-daimyo-labels');

        // 1. 居城を持っている大名を探して、大体の大きさを計算します
        this.game.clans.forEach(clan => {
            // ★修正：滅亡した勢力や空き家の名前シールは作らないようにします
            if (clan.id === 0 || clan.isDestroyed) return;
            if (this.game.phase !== 'daimyo_select' && clan.id === this.game.playerClanId) return;
            
            const leader = this.game.getBusho(clan.leaderId);
            if (leader && leader.castleId) {
                const castle = this.game.getCastle(leader.castleId);
                if (castle) {
                    // ★ここから追加：選べない相手の時は、名前シールを「出さない」ようにする魔法！
                    // マップ上で何かを選んでいる最中（selectionMode）で、
                    // かつ、その城が「選べるリスト（validTargets）」に入っていないなら、ここでストップします。
                    if (this.game.selectionMode && !selectionTargetSet.has(castle.id)) {
                        return;
                    }
                    // ★追加ここまで！

                    const posX = castle.pixelX !== undefined ? castle.pixelX : 0;
                    const posY = castle.pixelY !== undefined ? castle.pixelY : 0;
                    
                    labelsData.push({
                        clanId: clan.id,
                        name: clan.name,
                        castle: castle, // ★ここを追加！：お城のデータを丸ごと持たせておきます！
                        x: posX,
                        y: posY - 25, 
                        width: clan.name.length * 18 + 20, 
                        height: 28, 
                        offsetY: 0
                    });
                }
            }
        });

        // 2. ぶつかり稽古！重ならないように上下に散らばらせます
        const mapW = this.game.mapWidth || 1200;
        const mapH = this.game.mapHeight || 800;
        const paddingX = 40; // 左右の余白
        const paddingY = 80; // 上下の余白（UIと被らないように少し広めに設定します）

        let iterations = 0;
        let hasCollision = true;
        while (hasCollision && iterations < 20) { 
            hasCollision = false;

            // ★追加：壁とのぶつかり稽古（画面端に寄りすぎている場合は内側に押し返します！）
            for (let i = 0; i < labelsData.length; i++) {
                const l = labelsData[i];
                
                // 左右の壁チェック
                if (l.x - l.width / 2 < paddingX) {
                    l.x = paddingX + l.width / 2;
                    hasCollision = true;
                } else if (l.x + l.width / 2 > mapW - paddingX) {
                    l.x = mapW - paddingX - l.width / 2;
                    hasCollision = true;
                }
                
                // 上下の壁チェック
                const currentTop = l.y + l.offsetY - l.height;
                const currentBottom = l.y + l.offsetY;
                
                if (currentTop < paddingY) {
                    l.offsetY += 8;
                    hasCollision = true;
                } else if (currentBottom > mapH - paddingY) {
                    l.offsetY -= 8;
                    hasCollision = true;
                }
            }

            // ラベル同士のぶつかり稽古
            for (let i = 0; i < labelsData.length; i++) {
                for (let j = i + 1; j < labelsData.length; j++) {
                    const l1 = labelsData[i];
                    const l2 = labelsData[j];
                    
                    const left1 = l1.x - l1.width / 2;
                    const right1 = l1.x + l1.width / 2;
                    const top1 = l1.y + l1.offsetY - l1.height;
                    const bottom1 = l1.y + l1.offsetY;
                    
                    const left2 = l2.x - l2.width / 2;
                    const right2 = l2.x + l2.width / 2;
                    const top2 = l2.y + l2.offsetY - l2.height;
                    const bottom2 = l2.y + l2.offsetY;

                    if (left1 < right2 + 5 && right1 + 5 > left2 &&
                        top1 < bottom2 + 5 && bottom1 + 5 > top2) {
                        hasCollision = true;
                        
                        if (top1 < top2) {
                            l1.offsetY -= 8;
                            l2.offsetY += 8;
                        } else {
                            l1.offsetY += 8;
                            l2.offsetY -= 8;
                        }
                    }
                }
            }
            iterations++;
        }

        // 3. 計算が終わったら、実際にマップの一番手前に貼り付けます！
        labelsData.forEach(l => {
            const el = document.createElement('div');
            el.className = 'daimyo-name-label';
            el.textContent = l.name;
            el.style.position = 'absolute';
            el.style.left = `${l.x}px`;
            el.style.top = `${l.y + l.offsetY}px`;
            el.style.transform = 'translate(-50%, -100%)';
            el.style.zIndex = '200';

            // ★追加：外交先などを選んでいる時で、もし選べない相手なら少し暗くします
            if (this.game.selectionMode && !selectionTargetSet.has(l.castle.id)) {
                el.classList.add('dimmed');
            }
            
            // ★ここから追加！：名前シール自体をクリックできるようにする魔法
            el.onclick = (e) => {
                e.stopPropagation(); 
                if (this.isDraggingMap) return; // スクロール中は反応しないようにします
                
                // ★選べない相手の時は反応しないようにします
                if (this.game.selectionMode && !selectionTargetSet.has(l.castle.id)) return;

                if (window.AudioManager) window.AudioManager.playSE('choice.ogg');
                
                // ★大名選択中と、マップ選択中（外交など）で魔法を使い分けます！
                if (this.game.phase === 'daimyo_select') {
                    this.game.handleDaimyoSelect(l.castle); // お城をクリックしたのと同じ魔法を発動！
                } else if (this.game.selectionMode) {
                    this.game.commandSystem.resolveMapSelection(l.castle); // 外交などの魔法を発動！
                }
            };

            // ★追加：名前シールにカーソルを合わせた時も、領土を光らせます！
            el.onmouseenter = () => {
                if (!document.body.classList.contains('is-pc') || document.body.classList.contains('is-touch-input')) return;
                this.drawClanHighlight('hover-blink-overlay', l.clanId, {r: 255, g: 255, b: 255}, 120);
            };
            el.onmouseleave = () => {
                if (!document.body.classList.contains('is-pc') || document.body.classList.contains('is-touch-input')) return;
                this.clearClanHighlight('hover-blink-overlay');
            };
            // ★追加ここまで！

            this.mapEl.appendChild(el);
        });
    },
    
    // 表示は常に現在の外交状態から投影する。クラスの所有者をここにまとめ、
    // 既に一致するDOMには書き込まない（追加の永続キャッシュは持たない）。
    _syncCastleGlowCard(card, glowClass, hideLegionMarker) {
        const classes = card.classList;
        classes.toggle('glow-blue', glowClass === 'glow-blue');
        classes.toggle('glow-red', glowClass === 'glow-red');
        classes.toggle('glow-green', glowClass === 'glow-green');
        const marker = card.querySelector('.legion-marker-base');
        if (marker) marker.classList.toggle('hidden', hideLegionMarker);
    },

    updateCastleGlows() {
        if (this.isBackgroundPaused || !this.mapEl) return;

        const isDaimyoSelect = this.game.phase === 'daimyo_select';
        let baseClanId = this.game.playerClanId;
        if (!isDaimyoSelect && this.currentCastle && this.currentCastle.ownerClan !== 0) {
            baseClanId = this.currentCastle.ownerClan;
        }
        // 外交関係は同じ同期描画内だけ共用し、別の月・設定・勢力変更へ持ち越さない。
        const relationByClan = isDaimyoSelect ? null : new Map();
        for (const card of this._getCastleCardElements()) {
            const clanId = parseInt(card.dataset.clan, 10);
            let glowClass = '';
            if (isDaimyoSelect) {
                if (this.selectedDaimyoId && clanId === this.selectedDaimyoId) glowClass = 'glow-blue';
            } else if (clanId !== 0) {
                if (clanId === baseClanId) {
                    glowClass = 'glow-blue';
                } else {
                    let rel = relationByClan.get(clanId);
                    if (!relationByClan.has(clanId)) {
                        rel = this.game.getRelation(baseClanId, clanId);
                        relationByClan.set(clanId, rel || null);
                    }
                    if (rel) {
                        if (rel.status === '敵対') glowClass = 'glow-red';
                        else if (window.DiplomacyRules.isFriendly(rel.status)) glowClass = 'glow-green';
                    }
                }
            }
            // 大名選択ではすべての軍団マーカーを隠す。通常画面は基準勢力だけ表示。
            this._syncCastleGlowCard(card, glowClass,
                isDaimyoSelect || clanId === 0 || clanId !== baseClanId);
        }
    },

    // ==========================================
    // ★大雪の国のマップ上に、白い水玉模様を描く魔法です！
    // ==========================================
    updateSnowOverlay() {
        // モーダル等で背景更新を止めている間だけ描画を延期します。
        // AI進行中も雪は地図の継続状態なので、消したり更新を止めたりしません。
        if (this.isBackgroundPaused) {
            this._snowOverlayDirty = true;
            return;
        }

        const hasHeavySnow = Array.isArray(this.game.provinces) && this.game.provinces.some(
            p => p.statusEffects && p.statusEffects.includes('heavySnow')
        );
        if (!hasHeavySnow) {
            this._releaseMapOverlayCanvas('snow-overlay');
            return;
        }

        const existingOverlay = document.getElementById('snow-overlay');
        const overlay = this._ensureMapOverlayCanvas('snow-overlay', 4);
        if (!overlay) return;
        const canReusePixels = existingOverlay === overlay && this._lastSnowOverlay === overlay;
        const mapW = Number(this.game.mapWidth || 1200);
        const mapH = Number(this.game.mapHeight || 800);
        if (!this.pixelProvinceMap || this.pixelProvinceMap.length !== mapW * mapH) {
            this._snowOverlayDirty = true;
            return;
        }

        const currentSnowHash = this.game.provinces
            .map(p => p.statusEffects && p.statusEffects.includes('heavySnow') ? '1' : '0')
            .join('');
        if (canReusePixels && this.lastSnowHash === currentSnowHash && !this._snowOverlayDirty) return;

        const targetProvIds = new Set(
            this.game.provinces
                .filter(p => p.statusEffects && p.statusEffects.includes('heavySnow'))
                .map(p => Number(p.id))
        );

        const isPC = document.body.classList.contains('is-pc');
        // スマホは1/4解像度なので、4px周期・1px水玉にしてCSS拡大後の見た目を
        // 従来の半解像度時（約16px周期・約4px水玉）とほぼ揃えます。PCは従来値を維持します。
        const snowPatternStep = isPC ? 8 : 4;
        const snowDotSize = isPC ? 2 : 1;
        const snowPatternHalf = snowPatternStep / 2;
        const painted = this._paintCanvasByStrips(overlay, (data, i, x, y, width, height) => {
            // 水玉以外は必ず透明なので、国IDの参照は水玉候補だけに限定する。
            const modX = x % snowPatternStep;
            const modY = y % snowPatternStep;
            const firstDot = modX < snowDotSize && modY < snowDotSize;
            const secondDot = modX >= snowPatternHalf && modX < snowPatternHalf + snowDotSize
                && modY >= snowPatternHalf && modY < snowPatternHalf + snowDotSize;
            if (!(firstDot || secondDot)) return;
            const provinceId = this._sampleIdMap(this.pixelProvinceMap, mapW, mapH, width, height, x, y);
            if (!targetProvIds.has(Number(provinceId))) return;
            data[i] = 255;
            data[i + 1] = 255;
            data[i + 2] = 255;
            data[i + 3] = 210;
        });

        // 描画失敗時に「成功済みhash」を記録すると、以後ずっと再描画されなくなるため、
        // 失敗時はキャッシュを無効のまま維持します。
        if (!painted) {
            this._invalidateMapOverlayPixels('snow-overlay');
            return;
        }

        this.lastSnowHash = currentSnowHash;
        this._lastSnowOverlay = overlay;
        this._snowOverlayDirty = false;
    },

    // ==========================================
    // ★新魔法：国を勢力の色で塗りつぶす魔法です！
    // ==========================================
    updateClanColors() {
        const overlay = document.getElementById('clan-color-overlay');
        if (!overlay) return;

        const mapW = Number(this.game.mapWidth || 1200);
        const mapH = Number(this.game.mapHeight || 800);
        const sourcePixelMap = this.pixelCastleMap || DataManager.castlePixelMap;
        if (!sourcePixelMap || sourcePixelMap.length !== mapW * mapH) return;
        this.pixelCastleMap = sourcePixelMap;
        if (this.game && this.game.isSuspendingColorUpdate) return;

        const width = overlay.width;
        const height = overlay.height;
        if (width <= 0 || height <= 0) return;

        // 所有者一覧を毎回map→joinして巨大文字列化せず、CastleManagerが更新する所有versionを使う。
        const currentOwnerHash = `${width}x${height}:${Number(this.game.castleOwnershipVersion || 0)}:${this.game.castles.length}`;
        if (this.lastClanColorsHash === currentOwnerHash && this._lastClanColorOverlay === overlay) return;

        const clanColors = new Map();
        for (const clan of this.game.clans) {
            if (clan.id !== 0 && clan.color) clanColors.set(Number(clan.id), DataManager.hexToRgb(clan.color));
        }

        let maxCastleId = 0, maxClanId = 0;
        for (const c of this.game.castles) {
            maxCastleId = Math.max(maxCastleId, Number(c.id) || 0);
            maxClanId = Math.max(maxClanId, Number(c.ownerClan) || 0);
        }
        const ClanArray = maxClanId <= 255 ? Uint8Array : (maxClanId <= 65535 ? Uint16Array : Uint32Array);
        const castleToClanMap = new ClanArray(maxCastleId + 1);
        for (const c of this.game.castles) castleToClanMap[Number(c.id)] = Number(c.ownerClan) || 0;

        const sampleOwnerClanId = (x, y) => this._sampleTerritoryOwnerWithConservativeGapFill(sourcePixelMap, castleToClanMap, mapW, mapH, width, height, x, y);
        // 境界判定は一方向で成立すれば十分。中立(0)と領域外(-1)の扱いは従来と同じ。
        const isDifferentOwner = (clanId, x, y) => {
            const id = sampleOwnerClanId(x, y);
            return id !== 0 && id !== clanId;
        };
        const paintPixel = (data, i, x, y) => {
            const clanId = sampleOwnerClanId(x, y);
            if (clanId < 0) return;
            const rgb = clanId !== 0 ? clanColors.get(clanId) : null;
            if (rgb) {
                data[i] = rgb.r; data[i + 1] = rgb.g; data[i + 2] = rgb.b;
            } else {
                data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
            }
            data[i + 3] = 100;

            if (x <= 0 || y <= 0 || x >= width - 1 || y >= height - 1 || !clanId) return;
            if (!(isDifferentOwner(clanId, x - 1, y)
                || isDifferentOwner(clanId, x + 1, y)
                || isDifferentOwner(clanId, x, y - 1)
                || isDifferentOwner(clanId, x, y + 1))) return;
            data[i] = Math.max(0, data[i] - 50);
            data[i + 1] = Math.max(0, data[i + 1] - 50);
            data[i + 2] = Math.max(0, data[i + 2] - 50);
            data[i + 3] = 160;
        };

        // 初回描画・Canvas復旧・大量変更では従来どおり全画面を描く。
        // 通常の落城/譲渡のように変更拠点が少数なら、その外接矩形だけを更新する。
        const dirtyIds = this.game._castleColorDirtyIds instanceof Set ? this.game._castleColorDirtyIds : null;
        const boundsByCastleId = DataManager.castlePixelBounds || null;
        // 回転などでCanvasの内部解像度を変更すると、同じDOMでも全pixelが消える。
        // 旧解像度の描画hashを持つ状態でdirty拠点だけ描き直すと、他領域が透明のまま残る。
        const canPartialPaint = typeof this.lastClanColorsHash === 'string'
            && this.lastClanColorsHash.startsWith(`${width}x${height}:`)
            && this._lastClanColorOverlay === overlay
            && dirtyIds && dirtyIds.size > 0 && dirtyIds.size <= 12
            && boundsByCastleId;
        let painted = false;
        if (canPartialPaint) {
            const regions = [];
            let allBoundsKnown = true;
            for (const castleId of dirtyIds) {
                const bounds = boundsByCastleId[Number(castleId)];
                if (!bounds) {
                    allBoundsKnown = false;
                    break;
                }
                // 1拠点の所有変更は、その領域だけでなく隣接領域側の境界色も変える。
                // source→raster変換後に2px余分に広げて、境界の両側を確実に再描画する。
                regions.push({
                    x0: Math.floor((bounds.minX * width) / mapW) - 2,
                    y0: Math.floor((bounds.minY * height) / mapH) - 2,
                    x1: Math.ceil(((bounds.maxX + 1) * width) / mapW) + 2,
                    y1: Math.ceil(((bounds.maxY + 1) * height) / mapH) + 2
                });
            }
            if (allBoundsKnown && regions.length > 0) {
                painted = this._paintCanvasRegions(overlay, regions, paintPixel);
            }
        }

        if (!painted) painted = this._paintCanvasByStrips(overlay, paintPixel);
        if (!painted) return;

        this.lastClanColorsHash = currentOwnerHash;
        this._lastClanColorOverlay = overlay;
        if (dirtyIds) dirtyIds.clear();
    },

    // ==========================================
    // ★新魔法：特定の勢力の領土（色がついているところ）だけを光らせる魔法です！
    // ==========================================
    drawClanHighlight(canvasId, clanId, colorRGB = {r: 255, g: 255, b: 255}, alpha = 100) {
        if (!this.pixelCastleMap || clanId === 0) return;
        const overlay = this._ensureMapOverlayCanvas(canvasId, 3);
        if (!overlay) return;
        const mapW = Number(this.game.mapWidth || 1200);
        const mapH = Number(this.game.mapHeight || 800);

        const targetCastleIds = this.game.getClanCastles(clanId).map(c => Number(c.id));
        const targetIdsSet = new Set(targetCastleIds);
        if (targetIdsSet.size === 0) {
            overlay.style.filter = 'none';
            overlay.classList.remove('anim-map-glow', 'anim-map-glow-fast');
            try {
                const ctx = overlay.getContext('2d');
                if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
            } catch (e) {}
            return;
        }

        overlay.style.filter = `drop-shadow(0px 0px 15px rgba(${colorRGB.r}, ${colorRGB.g}, ${colorRGB.b}, 1)) blur(3px)`;
        overlay.classList.remove('anim-map-glow', 'anim-map-glow-fast');
        overlay.classList.add(canvasId === 'keep-blink-overlay' ? 'anim-map-glow-fast' : 'anim-map-glow');

        const paintPixel = (data, i, x, y, width, height) => {
            const castleId = this._sampleIdMap(this.pixelCastleMap, mapW, mapH, width, height, x, y);
            if (!targetIdsSet.has(Number(castleId))) return;
            data[i] = colorRGB.r;
            data[i + 1] = colorRGB.g;
            data[i + 2] = colorRGB.b;
            data[i + 3] = alpha;
        };

        // hoverのたびに地図全画素を走査せず、対象勢力の拠点領域だけ描く。
        // 前回別勢力を光らせた画素はclearRectで一度消し、boundsが不足・対象領域が広すぎる時だけ従来の全描画へ戻す。
        let painted = false;
        const boundsByCastleId = DataManager.castlePixelBounds || null;
        if (boundsByCastleId && overlay.width > 0 && overlay.height > 0) {
            const regions = [];
            let coveredArea = 0;
            let allBoundsKnown = true;
            for (const castleId of targetIdsSet) {
                const bounds = boundsByCastleId[Number(castleId)];
                if (!bounds) {
                    allBoundsKnown = false;
                    break;
                }
                const region = {
                    x0: Math.floor((bounds.minX * overlay.width) / mapW) - 1,
                    y0: Math.floor((bounds.minY * overlay.height) / mapH) - 1,
                    x1: Math.ceil(((bounds.maxX + 1) * overlay.width) / mapW) + 1,
                    y1: Math.ceil(((bounds.maxY + 1) * overlay.height) / mapH) + 1
                };
                regions.push(region);
                const rw = Math.max(0, Math.min(overlay.width, region.x1) - Math.max(0, region.x0));
                const rh = Math.max(0, Math.min(overlay.height, region.y1) - Math.max(0, region.y0));
                coveredArea += rw * rh;
            }
            // 大勢力で矩形の重なり総面積が画面の大半を超える場合は、帯状全描画の方が安定して軽い。
            if (allBoundsKnown && regions.length > 0 && coveredArea <= overlay.width * overlay.height * 0.7) {
                try {
                    const ctx = overlay.getContext('2d');
                    if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
                } catch (e) {}
                painted = this._paintCanvasRegions(overlay, regions, paintPixel);
            }
        }
        if (!painted) this._paintCanvasByStrips(overlay, paintPixel);
    },

    // 光をサッと消す魔法
    clearClanHighlight(canvasId) {
        const overlay = document.getElementById(canvasId);
        if (!overlay) return;
        
        // ★追加：光のフィルター効果も忘れずにリセット（消去）します！
        overlay.style.filter = 'none';
        overlay.classList.remove('anim-map-glow', 'anim-map-glow-fast');
        
        try {
            const ctx = overlay.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
        } catch (e) {}
    },

    // 駆虎呑狼の計などで、1つ目の勢力をキープして光らせる魔法
    updateKeepHighlight() {
        if (this.isBackgroundPaused) return;
        // もし駆虎呑狼の「2つ目の勢力選択中」で、1つ目の勢力が記録されていれば…
        if (this.game.selectionMode === 'kuko_target_b' && this.game.tempKukoData && this.game.tempKukoData.clanAId) {
            // ★色を「黄色」にして光らせます！
            // （ぼやける光の魔法は drawClanHighlight の中で自動的にかかるようになりました！）
            this.drawClanHighlight('keep-blink-overlay', this.game.tempKukoData.clanAId, {r: 255, g: 255, b: 0}, 160);
        } else {
            // ★Round14：使っていない間は1200x800の透明Canvas自体を持たないようにします。
            this._releaseMapOverlayCanvas('keep-blink-overlay');
        }
    },

    // ==========================================
    // ★追加：マップを操作できなくする透明なバリアを張る/消す魔法！
    // ==========================================
    showMapGuard() {
        this.mapGuardCount = (this.mapGuardCount || 0) + 1;
        let guard = document.getElementById('battle-blink-guard');
        if (!guard) {
            guard = document.createElement('div');
            guard.id = 'battle-blink-guard';
            guard.style.position = 'fixed';
            guard.style.top = '0';
            guard.style.left = '0';
            guard.style.width = '100vw';
            guard.style.height = '100vh';
            guard.style.zIndex = '5900';
            guard.style.pointerEvents = 'all';
            document.body.appendChild(guard);
        }
        guard.style.display = 'block';
        this.applyAIGuardTextState();
    },
    
    hideMapGuard(force = false) {
        if (force) {
            this.mapGuardCount = 0;
        } else {
            this.mapGuardCount = Math.max(0, (this.mapGuardCount || 0) - 1);
        }
        
        if (this.mapGuardCount === 0) {
            let guard = document.getElementById('battle-blink-guard');
            if (guard) {
                guard.style.display = 'none';
            }
        }
        this.applyAIGuardTextState();
    },

    // 戦闘点滅・制圧発光は固定マップDOM上の非同期Viewです。
    // ロード／タイトル復帰／新規開始では保留rAFを同期的に完了扱いへせず「中断」として解放し、
    // 旧演出のonHalfwayや後続処理が新シナリオへ戻るための入口を残しません。
    abortMapEffectsForScenarioTransition() {
        this._mapEffectGeneration = Number(this._mapEffectGeneration || 0) + 1;
        if (this._activeMapEffectCancels && this._activeMapEffectCancels.size > 0) {
            [...this._activeMapEffectCancels].forEach(cancel => {
                try { cancel(); } catch (e) {}
            });
            this._activeMapEffectCancels.clear();
        }
        ['battle-blink-overlay', 'capture-effect-overlay'].forEach(id => {
            const canvas = document.getElementById(id);
            if (!canvas) return;
            try {
                const ctx = canvas.getContext('2d');
                if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
                canvas.style.filter = 'none';
                canvas.width = 1;
                canvas.height = 1;
            } catch (e) {}
            if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
        });
        this.hideMapGuard(true);
    },
    
    // ==========================================
    // ★追加：AIの「思考中...」の文字を一時的に透明にする魔法を一元管理（スタック式）します！
    // ※元の「ガード自体を消す魔法(hideAIGuardTemporarily)」と名前が被らないように変更！
    // ==========================================
    hideAIGuardText() {
        this.guardTextHiddenCount = (this.guardTextHiddenCount || 0) + 1;
        this.applyAIGuardTextState();
    },

    restoreAIGuardText(force = false) {
        if (force) {
            this.guardTextHiddenCount = 0;
        } else {
            this.guardTextHiddenCount = Math.max(0, (this.guardTextHiddenCount || 0) - 1);
        }
        this.applyAIGuardTextState();
    },

    applyAIGuardTextState() {
        const guard = this.aiGuard || document.getElementById('ai-guard');
        if (!guard) return;
        
        const eligible = () => !!(this.game && this.game.isProcessingAI && !this.game.isRestoringSave
            && !guard.classList.contains('hidden') && guard.style.opacity !== '0'
            && !((this.guardTextHiddenCount || 0) > 0 || (this.mapGuardCount || 0) > 0)
            && !(this.guardHiddenCount > 0) && !this.game.selectionMode
            && !(typeof this._hasAIProgressBlockingUI === 'function' && this._hasAIProgressBlockingUI()));
        this._syncTransientThinking('progress', guard, 'hide-text', eligible);
    },

    // 表示専用。AI処理・操作ロックとは独立して表示開始時刻を管理する。
    _thinkingNow() {
        return typeof performance !== 'undefined' ? performance.now() : Date.now();
    },

    _resetTransientThinking(key) {
        const state = this._transientThinking?.[key];
        if (!state) return;
        if (state.frameId != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.frameId);
        state.element.classList.add(state.hiddenClass);
        delete this._transientThinking[key];
        // 強制切替後に古い表示待機タイマーを残さない。呼出側の既存世代照合で進行も止める。
        for (const finish of state.waiters) finish();
    },

    _syncTransientThinking(key, element, hiddenClass, eligible) {
        if (!this._transientThinking) this._transientThinking = Object.create(null);
        let state = this._transientThinking[key];
        if (!eligible()) {
            this._resetTransientThinking(key);
            element.classList.add(hiddenClass);
            return;
        }
        if (state && state.element === element && state.hiddenClass === hiddenClass
            && !element.classList.contains(hiddenClass)) {
            state.eligible = eligible;
            return; // 連続したカウント更新で表示開始時刻をリセットしない
        }
        this._resetTransientThinking(key);
        element.classList.remove(hiddenClass);
        state = this._transientThinking[key] = { element, hiddenClass, eligible, shownAt: this._thinkingNow(), frameId: null, waiters: new Set() };
        // 長い同期処理でDOM公開後の最初の描画が遅れても、表示時間を使い切らない。
        if (typeof requestAnimationFrame === 'function' && !document.hidden) {
            state.frameId = requestAnimationFrame(() => {
                state.frameId = null;
                if (this._transientThinking?.[key] === state && state.eligible()) {
                    state.shownAt = this._thinkingNow();
                }
            });
        }
    },

    // 通常の表示引継ぎ境界でだけ、実際に表示された時間の不足分を待つ。
    // 処理時間や拠点数に比例した固定ウェイトは入れない。
    waitForTransientThinkingMinimum(key) {
        const state = this._transientThinking?.[key];
        const isVisible = () => !!(state && this._transientThinking?.[key] === state
            && state.eligible() && !state.element.classList.contains(state.hiddenClass));
        if (!isVisible()) return null;
        // まだ最初の描画が来ていない場合は、この境界から最低時間を確保する。
        if (state.frameId != null) state.shownAt = this._thinkingNow();
        const remaining = () => Math.max(0, 300 - (this._thinkingNow() - state.shownAt));
        const ms = remaining();
        if (ms <= 0) return null;
        return new Promise(resolve => {
            let timer = null;
            const finish = () => {
                if (timer != null) clearTimeout(timer);
                state.waiters.delete(finish);
                resolve();
            };
            const check = () => {
                timer = null;
                if (!isVisible() || remaining() <= 0) { finish(); return; }
                timer = setTimeout(check, Math.ceil(remaining()));
            };
            state.waiters.add(finish);
            timer = setTimeout(check, Math.ceil(ms));
        });
    },

    waitForAIProgressMinimum() {
        return this.waitForTransientThinkingMinimum('progress');
    },

    waitForThinkingPresentationMinimum() {
        const waits = ['progress', 'war'].map(key => this.waitForTransientThinkingMinimum(key)).filter(Boolean);
        return waits.length ? Promise.all(waits) : null;
    },

    // 会話から通常地図への引継ぎ。月次の会話holdは後続会話のため維持し、
    // 完了済みの旧会話と暗幕だけをカメラ移動・点滅・制圧より前に閉じる。
    // 既存の地図guardで入力と進捗文字を演出の全区間保護する。
    async withMapEffectPresentation(task) {
        const generation = Number(this._mapEffectGeneration || 0);
        const presentationWait = this.waitForThinkingPresentationMinimum();
        if (presentationWait) {
            await presentationWait;
            if (generation !== Number(this._mapEffectGeneration || 0)) return false;
        }
        this.showMapGuard();
        try {
            const closed = this.completeDialogToViewHandoff();
            this._syncModalHandoffBackdrop(true);
            if (closed) await this.waitForCoveredMapPaint();
            if (generation !== Number(this._mapEffectGeneration || 0)) return false;
            return await task();
        } finally {
            if (generation === Number(this._mapEffectGeneration || 0)) this.hideMapGuard();
        }
    },

    // ==========================================
    // ★追加：指定したお城の領地だけをチカチカ点滅させる魔法です！
    // ==========================================
    /**
     * Round7: 城領域エフェクト用の軽量マスクを作ります。
     * 以前はマップ全体(例:1200x800)の ImageData / Canvas を複数枚同時生成していました。
     * 対象城が占める範囲だけを切り抜くことで、古いスマホの瞬間メモリ/GPU負荷を抑えます。
     */
    _buildCastleEffectMask(castleIdOrIds, expandSteps = 0, glowPadding = 24) {
        const mapWidth = Number(this.game.mapWidth || 1200);
        const mapHeight = Number(this.game.mapHeight || 800);
        const pixelMap = this.pixelCastleMap;

        if (!pixelMap || pixelMap.length < mapWidth * mapHeight) return null;

        const targetIdsArray = Array.isArray(castleIdOrIds) ? castleIdOrIds : [castleIdOrIds];
        const targetIds = new Set(targetIdsArray.map(id => Number(id)).filter(id => Number.isFinite(id)));
        if (targetIds.size === 0) return null;

        let minX = mapWidth, minY = mapHeight, maxX = -1, maxY = -1;

        // 起動時の領域構築で外接矩形も一緒に作ってあります。
        // 以前は戦闘点滅のたびに地図全766万pixelを同期走査していたため、
        // 古いスマホではここが強制リロードの大きな候補になっていました。
        const boundsByCastleId = DataManager.castlePixelBounds || null;
        if (boundsByCastleId) {
            targetIds.forEach(id => {
                const b = boundsByCastleId[Number(id)];
                if (!b) return;
                if (b.minX < minX) minX = b.minX;
                if (b.maxX > maxX) maxX = b.maxX;
                if (b.minY < minY) minY = b.minY;
                if (b.maxY > maxY) maxY = b.maxY;
            });
        }

        // 現行データは必ず起動時にboundsを作る。古いセーブ互換の全地図走査fallbackは持たない。
        if (maxX < minX || maxY < minY) return null;

        // blur / drop-shadow が切れないように余白を持たせます。
        const margin = Math.max(0, Number(expandSteps) || 0) + Math.max(0, Number(glowPadding) || 0);
        const left = Math.max(0, minX - margin);
        const top = Math.max(0, minY - margin);
        const right = Math.min(mapWidth - 1, maxX + margin);
        const bottom = Math.min(mapHeight - 1, maxY + margin);
        const width = right - left + 1;
        const height = bottom - top + 1;

        const targetPixels = new Uint8Array(width * height);

        for (let y = minY; y <= maxY; y++) {
            const srcRow = y * mapWidth;
            const dstRow = (y - top) * width;
            for (let x = minX; x <= maxX; x++) {
                if (targetIds.has(pixelMap[srcRow + x])) {
                    targetPixels[dstRow + (x - left)] = 1;
                }
            }
        }

        // 点滅用の少し太い縁取り。切り抜き領域内だけで行うので非常に小さく済みます。
        const steps = Math.max(0, Number(expandSteps) || 0);
        for (let step = 0; step < steps; step++) {
            const before = new Uint8Array(targetPixels);
            for (let y = 1; y < height - 1; y++) {
                const row = y * width;
                for (let x = 1; x < width - 1; x++) {
                    const i = row + x;
                    if (before[i] !== 0) continue;
                    if (before[i - width] === 1 || before[i + width] === 1 ||
                        before[i - 1] === 1 || before[i + 1] === 1) {
                        targetPixels[i] = 1;
                    }
                }
            }
        }

        const maskCanvas = document.createElement('canvas');
        maskCanvas.width = width;
        maskCanvas.height = height;
        try {
            const maskCtx = maskCanvas.getContext('2d');
            if (!maskCtx) {
                // 低メモリ等で2D contextを確保できない時は演出を省略し、巨大Canvasを残さない。
                try { maskCanvas.width = 1; maskCanvas.height = 1; } catch (ignore) {}
                return null;
            }
            const maskData = maskCtx.createImageData(width, height);

            for (let i = 0; i < targetPixels.length; i++) {
                if (targetPixels[i] !== 1) continue;
                const idx = i * 4;
                maskData.data[idx] = 255;
                maskData.data[idx + 1] = 255;
                maskData.data[idx + 2] = 255;
                maskData.data[idx + 3] = 255;
            }
            maskCtx.putImageData(maskData, 0, 0);
        } catch (error) {
            // ImageData確保・転送まで含め、演出用Canvas失敗は本処理を止めない。
            console.warn('戦闘領域マスクCanvasの生成を省略しました:', error);
            try { maskCanvas.width = 1; maskCanvas.height = 1; } catch (ignore) {}
            return null;
        }

        return {
            left, top, width, height, canvas: maskCanvas,
            release() {
                // Canvasのサイズを1x1に戻すと、多くのWebViewでGPUバッファも早く解放されます。
                maskCanvas.width = 1;
                maskCanvas.height = 1;
            }
        };
    },

    _createCroppedEffectOverlay(id, maskInfo, zIndex) {
        const oldOverlay = document.getElementById(id);
        if (oldOverlay) {
            try {
                oldOverlay.width = 1;
                oldOverlay.height = 1;
            } catch (e) {}
            if (oldOverlay.parentNode) oldOverlay.parentNode.removeChild(oldOverlay);
        }

        const overlay = document.createElement('canvas');
        overlay.id = id;
        overlay.width = maskInfo.width;
        overlay.height = maskInfo.height;
        overlay.style.position = 'absolute';
        overlay.style.left = `${maskInfo.left}px`;
        overlay.style.top = `${maskInfo.top}px`;
        overlay.style.pointerEvents = 'none';
        overlay.style.zIndex = String(zIndex);
        try {
            this.mapEl.appendChild(overlay);
            return overlay;
        } catch (error) {
            // DOM追加の途中で失敗しても一時Canvasを残さない。
            try {
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                overlay.width = 1;
                overlay.height = 1;
            } catch (ignore) {}
            throw error;
        }
    },

    _releaseEffectOverlay(overlay, maskInfo) {
        if (overlay) {
            try {
                const ctx = overlay.getContext('2d');
                if (ctx) ctx.clearRect(0, 0, overlay.width, overlay.height);
                overlay.style.filter = 'none';
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                overlay.width = 1;
                overlay.height = 1;
            } catch (e) {}
        }
        if (maskInfo && typeof maskInfo.release === 'function') {
            maskInfo.release();
        }
    },

    async playBattleBlink(castleIdOrIds, colorA, colorB, durationMs, options = {}) {
        return this.withMapEffectPresentation(async () => {
        const effectGeneration = Number(this._mapEffectGeneration || 0);
        const isCurrentEffect = () => Number(this._mapEffectGeneration || 0) === effectGeneration;
        // 戦争中は開戦時に確定した戦場カメラを維持します。
        // 開始/終了点滅のたびに同じ地点を再計算すると、スマホではモーダル開閉による
        // viewport差で数pxずれるため、戦場ロック中は再フォーカスしません。
        const warState = this.game && this.game.warManager ? this.game.warManager.state : null;
        const firstId = Array.isArray(castleIdOrIds) ? Number(castleIdOrIds[0]) : Number(castleIdOrIds);
        const usesLockedBattleCamera = !!(warState && warState.battleCameraLocked && Number(warState.battleFocusCastleId) === firstId);
        if (options.focus !== false && !usesLockedBattleCamera) {
            await this.focusMapOnCastle(castleIdOrIds, { transition: options.transition || 'smooth', reason: options.reason || 'battle_blink', anchor: 'territory' });
        }
        if (!isCurrentEffect()) return false;
        return new Promise(resolve => {


            // Round7: 対象城の周囲だけの小さなCanvasを使います。
            const maskInfo = this._buildCastleEffectMask(castleIdOrIds, 2, 24);
            if (!maskInfo) {

                resolve();
                return;
            }
            if (this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                const firstId = Array.isArray(castleIdOrIds) ? castleIdOrIds[0] : castleIdOrIds;
                this.game.writeSystemDiagnostic('battle_blink:mask_ready', this.game.getCastle(Number(firstId)) || null);
            }

            let overlay = null;
            let ctx = null;
            try {
                overlay = this._createCroppedEffectOverlay('battle-blink-overlay', maskInfo, 6);
                ctx = overlay.getContext('2d');
            } catch (error) {
                console.warn('戦闘点滅Canvasの準備を省略しました:', error);
                this._releaseEffectOverlay(overlay, maskInfo);

                resolve();
                return;
            }
            if (!ctx) {
                this._releaseEffectOverlay(overlay, maskInfo);

                resolve();
                return;
            }
            const width = overlay.width;
            const height = overlay.height;

            const colorA_RGB = colorA || { r: 255, g: 255, b: 255 };
            const colorB_RGB = colorB || { r: 255, g: 255, b: 255 };

            // 2色分の巨大ImageData/Canvasを持たず、同じ1枚のマスクを色だけ変えて使います。
            const paintColor = (color) => {
                ctx.clearRect(0, 0, width, height);
                ctx.save();
                ctx.fillStyle = `rgba(${color.r}, ${color.g}, ${color.b}, 0.78)`;
                ctx.fillRect(0, 0, width, height);
                ctx.globalCompositeOperation = 'destination-in';
                ctx.drawImage(maskInfo.canvas, 0, 0);
                ctx.restore();
                overlay.style.filter = `drop-shadow(0px 0px 15px rgba(${color.r}, ${color.g}, ${color.b}, 1)) blur(3px)`;
            };

            const startTime = performance.now();
            let isA = true;
            const blinkInterval = 250;
            let lastSwitchTime = startTime;

            let finished = false;
            const cancelEffect = () => finish(false);
            const finish = (completed = true) => {
                if (finished) return;
                finished = true;
                if (this._activeMapEffectCancels) this._activeMapEffectCancels.delete(cancelEffect);
                this._releaseEffectOverlay(overlay, maskInfo);

                if (completed && this.game && typeof this.game.writeSystemDiagnostic === 'function') {
                    const firstId = Array.isArray(castleIdOrIds) ? castleIdOrIds[0] : castleIdOrIds;
                    this.game.writeSystemDiagnostic('battle_blink:done', this.game.getCastle(Number(firstId)) || null);
                }
                resolve(completed);
            };
            if (!this._activeMapEffectCancels) this._activeMapEffectCancels = new Set();
            this._activeMapEffectCancels.add(cancelEffect);

            try {
                paintColor(colorA_RGB);
            } catch (error) {
                console.warn('戦闘点滅Canvasの描画を省略しました:', error);
                finish();
                return;
            }

            const animate = (currentTime) => {
                if (finished) return;
                if (!isCurrentEffect()) {
                    finish(false);
                    return;
                }
                try {
                    if (currentTime - startTime > durationMs) {
                        finish();
                        return;
                    }

                    if (currentTime - lastSwitchTime > blinkInterval) {
                        isA = !isA;
                        lastSwitchTime = currentTime;
                        paintColor(isA ? colorA_RGB : colorB_RGB);
                    }

                    requestAnimationFrame(animate);
                } catch (error) {
                    // context喪失等で演出だけ失敗しても戦争進行を止めない。
                    console.warn('戦闘点滅Canvasの描画を途中で終了しました:', error);
                    finish();
                }
            };

            requestAnimationFrame(animate);
        });
        });
    },

    // ==========================================
    // ★城が落ちた時の、フワッと白く光る魔法！
    // ==========================================
    async playCaptureEffect(castleIdOrIds, onHalfway, options = {}) {
        return this.withMapEffectPresentation(async () => {
        const effectGeneration = Number(this._mapEffectGeneration || 0);
        const isCurrentEffect = () => Number(this._mapEffectGeneration || 0) === effectGeneration;
        // 戦争中は開始時から同じ戦場カメラを維持し、制圧演出でも再フォーカスしません。
        const warState = this.game && this.game.warManager ? this.game.warManager.state : null;
        const firstId = Array.isArray(castleIdOrIds) ? Number(castleIdOrIds[0]) : Number(castleIdOrIds);
        const usesLockedBattleCamera = !!(warState && warState.battleCameraLocked && Number(warState.battleFocusCastleId) === firstId);
        if (options.focus !== false && !usesLockedBattleCamera) {
            await this.focusMapOnCastle(castleIdOrIds, { transition: options.transition || 'smooth', reason: options.reason || 'capture_effect', anchor: 'territory' });
        }
        if (!isCurrentEffect()) return false;
        return new Promise((resolve, reject) => {


            // Round7: こちらも対象城周辺だけに限定します。
            const maskInfo = this._buildCastleEffectMask(castleIdOrIds, 0, 24);
            if (!maskInfo) {

                try {
                    if (typeof onHalfway === 'function') onHalfway();
                    resolve();
                } catch (error) {
                    reject(error);
                }
                return;
            }

            let overlay = null;
            let ctx = null;
            try {
                overlay = this._createCroppedEffectOverlay('capture-effect-overlay', maskInfo, 7);
                ctx = overlay.getContext('2d');
            } catch (error) {
                // 制圧演出の準備だけ失敗した場合も、所有変更等の中間処理は必ず一度進める。
                console.warn('制圧Canvasの準備を省略しました:', error);
                this._releaseEffectOverlay(overlay, maskInfo);

                try {
                    if (typeof onHalfway === 'function') onHalfway();
                    resolve();
                } catch (halfwayError) {
                    reject(halfwayError);
                }
                return;
            }
            const width = overlay.width;
            const height = overlay.height;

            let halfwayDone = false;
            let finished = false;
            const runHalfway = () => {
                if (halfwayDone || !isCurrentEffect()) return;
                halfwayDone = true;
                if (typeof onHalfway === 'function') onHalfway();
            };
            const cancelEffect = () => finish(false);
            const finish = (completed = true) => {
                if (finished) return;
                finished = true;
                if (this._activeMapEffectCancels) this._activeMapEffectCancels.delete(cancelEffect);
                this._releaseEffectOverlay(overlay, maskInfo);

                resolve(completed);
            };
            const fail = (error) => {
                if (finished) return;
                finished = true;
                if (this._activeMapEffectCancels) this._activeMapEffectCancels.delete(cancelEffect);
                this._releaseEffectOverlay(overlay, maskInfo);

                reject(error);
            };
            if (!this._activeMapEffectCancels) this._activeMapEffectCancels = new Set();
            this._activeMapEffectCancels.add(cancelEffect);

            if (!ctx) {
                // 所有変更などの本処理は演出より重要。演出だけ省略して中間処理を実行する。
                try {
                    runHalfway();
                    finish();
                } catch (error) {
                    fail(error);
                }
                return;
            }

            overlay.style.filter = 'drop-shadow(0px 0px 15px rgba(255, 255, 255, 1)) blur(3px)';

            const drawWhiteMask = (alpha) => {
                ctx.clearRect(0, 0, width, height);
                ctx.save();
                ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.globalCompositeOperation = 'destination-in';
                ctx.drawImage(maskInfo.canvas, 0, 0);
                ctx.restore();
            };

            const startTime = performance.now();
            const durationRise = 800;
            const durationFlash = 600;
            const totalDuration = durationRise + durationFlash;

            const animate = (currentTime) => {
                if (finished) return;
                if (!isCurrentEffect()) {
                    finish(false);
                    return;
                }
                try {
                    const elapsed = currentTime - startTime;

                    if (elapsed < durationRise) {
                        const progress = elapsed / durationRise;
                        drawWhiteMask(progress * 0.9);
                    } else if (elapsed < totalDuration) {
                        runHalfway();
                        const progress = (elapsed - durationRise) / durationFlash;
                        drawWhiteMask(1.0 - progress);
                    }

                    if (elapsed < totalDuration) {
                        requestAnimationFrame(animate);
                    } else {
                        runHalfway();
                        finish();
                    }
                } catch (error) {
                    // Canvasだけ失敗した場合は所有変更等の中間処理を落とさず演出を終了する。
                    try {
                        runHalfway();
                        console.warn('制圧Canvasの描画を途中で終了しました:', error);
                        finish();
                    } catch (halfwayError) {
                        // 本処理自体の例外は隠さず、資源を解放して呼び出し元へ返す。
                        fail(halfwayError);
                    }
                }
            };

            requestAnimationFrame(animate);
        });
        });
    }
});