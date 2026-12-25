/**
 * audio.js (Web Audio API ネイティブ直結版 ＋ BGM・SEカタログ機能＋ユーザー設定つき)
 */
class AudioManager {
    constructor() {
        this.bgmPlayer = null;
        this.currentBgmName = null; // 場面が最後に要求した曲名（明示停止後も参照用に維持）
        this.memoBgmName = null;    // 元の曲を覚えておくためのメモ帳
        // 短いSEは一度だけロード／decodeし、再生ごとにHowlを作り直さない。
        // 長いBGMは全曲のPCMを常駐させず、ゲーム本編の曲だけdecode保持する。
        this._preparedSe = new Map();
        // 音量0で処理中の音声も解放する。個別の終了処理を同じ窓口で取消可能にする。
        this._pendingSeCleanup = new Set();
        this._cancelPreparedMain = null;
        this._bgmWarmAbort = null;
        this._requestedBgm = null; // 無音中も場面の再生要求を維持。明示停止とは区別する。
        this._preparedGameBgm = null;
        this._preparedGameAudioPromise = null;
        this._gameBgmWarmComplete = false;
        this._bgmUsesBakedBaseVolume = false; // mobile AACは基本音量を音源へ焼き込んでいる
        // iOS/iPadOSではゲーム音をambient audio sessionとして明示し、
        // Ring/Silent（マナーモード）に従わせる。HTML5 BGM経路でも同じ方針を使う。
        this._applySystemSilentModePolicy();
        // min版の読込失敗時だけAudioManager自身が通常版を補います。HTMLへinline onerrorを置かないための正規窓口です。
        this._howlerReadyPromise = this._ensureHowlerReady();
        // Howler 2.2.4 の標準モバイルunlockは touchstart/touchend/click の複数イベントで
        // scratch buffer をdestinationへ直結する。古い実機では最初の数タップだけ擦過ノイズに
        // 聞こえる場合があるため、タッチ端末だけ1回限り・ゼロGain経由の安定版へ差し替える。
        this._installStableTouchAudioUnlock();
        
        // ★ユーザーが設定した音量（最初は1.0＝100%）を覚えておきます。
        // ブラウザに記憶があればそれを読み込みます！
        this.userBgmVolume = window.UserSettings ? window.UserSettings.bgmVolume : 1.0;
        this.userSeVolume = window.UserSettings ? window.UserSettings.seVolume : 1.0;
        // 旧端末の安全モードでは短いUIクリック音を鳴らさない。
        // 音声経路を複雑化してノイズやmedia/WebAudio初期化を増やすより、
        // BGM・戦闘/イベントSEを残して操作音だけ省く方を安定性優先の仕様とする。
        this._lowMemoryMutedUiSeNames = new Set(['decision.ogg', 'cancel.ogg', 'choice.ogg', 'window.ogg']);

        // ==========================================
        // ★ BGMのカタログ（個別の音量調整つき！）
        // ==========================================
        this.bgmList = {
            // タイトル画面
            'SC_ex_Town1_Castle.ogg': { 
                start: 0,
                end: 3428642 / 44100,
                baseVolume: 0.05 
            },
            // メインBGM
            'SC_ex_Town2_Fortress.ogg': { 
                start: 36603 / 44100, 
                end: (36603 + 5733088) / 44100,
                baseVolume: 0.05 
            },
            // イベントBGM1
            '06_Snowy Sacred Approach.ogg': {
                start: 807703 / 44100, 
                end: (807703 + 2538065) / 44100,
                baseVolume: 0.06
            },
            // イベントBGM2
            'SC_ex_Scene1_Duel.ogg': {
                start: 0,
                end: 3841330 / 44100,
                baseVolume: 0.05
            },
            // イベントBGM3
            'SC_ex_Scene6_Fate.ogg': {
                start: 604787 / 44100,
                end: (604787 + 6350355) / 44100,
                baseVolume: 0.05
            },
            // イベントBGM4/外交
            'SC_ex_Scene3_Odyssey.ogg': {
                start: 0,
                end: 3924855 / 44100,
                baseVolume: 0.05
            },
            // イベントBGM5
            'SC_ex_Field1_Cruising1.ogg': {
                start: 0,
                end: 4639937 / 44100,
                baseVolume: 0.05
            },
            // 攻城戦BGM
            '07_Underworld dance.ogg': {
                start: 4943179 / 44100, 
                end: (4943179 + 3587798) / 44100,
                baseVolume: 0.05
            },
            // 野戦BGM
            '08_Legend of bear slaying.ogg': {
                start: 671034 / 44100, 
                end: (671034 + 5327048) / 44100,
                baseVolume: 0.06
            },
        };

        // ==========================================
        // ★ SEのカタログ（個別の音量調整つき！）
        // ==========================================
        this.seList = {
            'decision.ogg': { baseVolume: 0.06 },
            'cancel.ogg': { baseVolume: 0.05 },
            'choice.ogg': { baseVolume: 0.06 },
            'window.ogg': { baseVolume: 0.1 },
            'damage001.ogg': { baseVolume: 0.1 },
            'bow001.mp3': { baseVolume: 0.3 },
            'bow_hit001.mp3': { baseVolume: 0.3 },
            'fire001.mp3': { baseVolume: 0.1 },
            'slash.ogg': { baseVolume: 0.1 },
            'miss.ogg': { baseVolume: 0.07 },
            'myturn.ogg': { baseVolume: 0.05 },
            'event001.ogg': { baseVolume: 0.15 },
            'victory.ogg': { baseVolume: 0.1 },
            'katana001.ogg': { baseVolume: 0.04 },
            'katana002.ogg': { baseVolume: 0.05 },
            'zangeki001.ogg': { baseVolume: 0.06 },
        };
        
        // もしカタログに書いていない音が呼ばれたときの「とりあえずの音量」
        this.fallbackBgmVolume = 0.05;
        this.fallbackSeVolume = 0.1;
    }


    _ensureHowlerReady() {
        if (window.Howl) return Promise.resolve(true);

        return new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'js/howler.js';
            script.onload = () => {
                if (window.Howl) resolve(true);
                else reject(new Error('Howler fallback loaded but Howl is unavailable.'));
            };
            script.onerror = () => reject(new Error('Howler fallback could not be loaded.'));
            document.head.appendChild(script);
        });
    }

    _retryWhenHowlerReady(action) {
        if (window.Howl) return false;
        this._howlerReadyPromise
            .then(() => action())
            .catch(error => console.error('【AudioManager】Howlerの読み込みに失敗しました。', error));
        return true;
    }

    _isTouchAudioDevice() {
        if (typeof window === 'undefined') return false;
        const nav = window.navigator || {};
        const ua = String(nav.userAgent || '');
        const maxTouchPoints = Number(nav.maxTouchPoints || 0);
        return maxTouchPoints > 0 || /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
    }

    _isAppleMobileAudioDevice() {
        if (typeof window === 'undefined') return false;
        const nav = window.navigator || {};
        const ua = String(nav.userAgent || '');
        const platform = String(nav.platform || '');
        const maxTouchPoints = Number(nav.maxTouchPoints || 0);
        // iPadOS 13以降はMacIntelを名乗るため、タッチ点数も合わせて判定する。
        return /iPhone|iPad|iPod/i.test(ua)
            || /iPhone|iPad|iPod/i.test(platform)
            || (platform === 'MacIntel' && maxTouchPoints > 1);
    }

    _applySystemSilentModePolicy() {
        if (!this._isAppleMobileAudioDevice()) return false;
        const nav = window.navigator || {};
        const audioSession = nav.audioSession;
        if (!audioSession || !('type' in audioSession)) return false;
        try {
            // WebKitのautoはHTMLMediaElement再生時にplaybackへ寄り、
            // Ring/Silentを無視し得る。ゲーム音はambientとして明示する。
            if (audioSession.type !== 'ambient') audioSession.type = 'ambient';
            return audioSession.type === 'ambient';
        } catch (_) {
            // Audio Session APIが部分実装のWebViewでも、音声再生そのものは従来経路を継続する。
            return false;
        }
    }

    _isMobileLowMemoryAudioMode() {
        if (typeof window === 'undefined') return false;
        if (window.__mobileLowMemoryMode === true) return true;
        const root = typeof document !== 'undefined' ? document.documentElement : null;
        return !!(root && root.classList && root.classList.contains('mobile-low-memory'));
    }

    _installStableTouchAudioUnlock() {
        const install = () => {
            const howler = window.Howler;
            if (!howler || !this._isTouchAudioDevice() || howler.__sengokuStableUnlockInstalled) return;
            const lowMemoryMode = this._isMobileLowMemoryAudioMode();
            howler.__sengokuStableUnlockInstalled = true;

            // Howler本体は変更せず、このアプリ内だけunlock手順を置き換える。
            // 重要なのは「同じタップのtouchstart/touchend/clickで複数回走らせない」ことと、
            // unlock用の極短bufferを直接destinationへ流さないこと。
            howler._unlockAudio = function stableSengokuUnlock() {
                const self = this || howler;
                if (self._audioUnlocked || !self.ctx || self.__sengokuUnlockListenerInstalled) return self;

                self._audioUnlocked = false;
                self.autoUnlock = false;
                self.__sengokuUnlockListenerInstalled = true;

                let handled = false;
                let finished = false;
                const removeListeners = () => {
                    document.removeEventListener('touchstart', unlock, true);
                    document.removeEventListener('pointerdown', unlock, true);
                    document.removeEventListener('click', unlock, true);
                    document.removeEventListener('keydown', unlock, true);
                    self.__sengokuUnlockListenerInstalled = false;
                };
                const finishUnlock = () => {
                    if (finished) return;
                    finished = true;
                    self._audioUnlocked = true;
                    removeListeners();
                    for (let i = 0; i < self._howls.length; i++) self._howls[i]._emit('unlock');
                };

                const unlock = () => {
                    if (handled) return;
                    handled = true;
                    // touchend/clickが同じ物理タップから続いても再入しないよう、最初に外す。
                    removeListeners();

                    // HTML5 Audio(BGM)側はHowler標準unlockと同じく、既存nodeを使用可能状態へ寄せる。
                    for (let i = 0; i < self._howls.length; i++) {
                        if (self._howls[i]._webAudio) continue;
                        const ids = self._howls[i]._getSoundIds();
                        for (let j = 0; j < ids.length; j++) {
                            const sound = self._howls[i]._soundById(ids[j]);
                            if (sound && sound._node && !sound._node._unlocked) {
                                sound._node._unlocked = true;
                                try { sound._node.load(); } catch (_) {}
                            }
                        }
                    }

                    let fallbackStarted = false;
                    const startSilentFallback = () => {
                        if (finished || fallbackStarted) return;
                        fallbackStarted = true;
                        if (lowMemoryMode) {
                            // 問題端末ではscratch buffer自体を一切鳴らさない。resumeに失敗した場合は
                            // 次の実タッチで再試行し、擦過ノイズよりSEの一時欠落を優先する。
                            handled = false;
                            fallbackStarted = false;
                            self.__sengokuUnlockListenerInstalled = true;
                            document.addEventListener('touchstart', unlock, true);
                            document.addEventListener('pointerdown', unlock, true);
                            document.addEventListener('keydown', unlock, true);
                            return;
                        }
                        try {
                            const source = self.ctx.createBufferSource();
                            const silentGain = typeof self.ctx.createGain === 'function' ? self.ctx.createGain() : null;
                            source.buffer = self.ctx.createBuffer(1, 1, Math.max(22050, Number(self.ctx.sampleRate) || 44100));
                            if (silentGain) {
                                // resume()だけでは解除できない古いWebView向けの最終fallback。必ずゼロGainを通す。
                                silentGain.gain.setValueAtTime(0, self.ctx.currentTime);
                                source.connect(silentGain);
                                silentGain.connect(self.ctx.destination);
                            } else {
                                source.connect(self.ctx.destination);
                            }
                            source.onended = () => {
                                try { source.disconnect(0); } catch (_) {}
                                if (silentGain) {
                                    try { silentGain.disconnect(0); } catch (_) {}
                                }
                                finishUnlock();
                            };
                            if (typeof source.start === 'undefined') source.noteOn(0);
                            else source.start(0);
                            setTimeout(finishUnlock, 80);
                        } catch (_) {
                            finishUnlock();
                        }
                    };

                    try {
                        // 現行iOS/WebKitではユーザー操作中のresume()だけで解除できるため、まず無音bufferを一切再生しない。
                        // r323でも最初の数回だけ擦過ノイズが残った実機があるため、buffer再生は本当に必要な旧WebViewだけへ限定する。
                        const resumeResult = typeof self.ctx.resume === 'function' ? self.ctx.resume() : null;
                        if (resumeResult && typeof resumeResult.then === 'function') {
                            resumeResult.then(() => {
                                if (self.ctx.state === 'running') finishUnlock();
                                else startSilentFallback();
                            }).catch(startSilentFallback);
                            setTimeout(() => {
                                if (finished) return;
                                if (self.ctx.state === 'running') finishUnlock();
                                else startSilentFallback();
                            }, 80);
                        } else if (self.ctx.state === 'running') {
                            finishUnlock();
                        } else {
                            startSilentFallback();
                        }
                    } catch (_) {
                        startSilentFallback();
                    }
                };

                // タッチ端末ではtouchstartを主経路にし、pointer/click/keyboardは代替入力用。
                document.addEventListener('touchstart', unlock, true);
                document.addEventListener('pointerdown', unlock, true);
                if (!lowMemoryMode) document.addEventListener('click', unlock, true);
                document.addEventListener('keydown', unlock, true);
                return self;
            };
        };

        if (window.Howler) install();
        else this._howlerReadyPromise.then(install).catch(() => {});
    }

    _isAudioCodecSupported(extension) {
        // 表示モードと音声互換性は別責務。通常表示を強制した旧Safariでも、
        // Howler/HTMLAudioが再生できる形式を選べるようcodec判定だけをここへ集約する。
        const howler = typeof window !== 'undefined' ? window.Howler : null;
        if (!howler || typeof howler.codecs !== 'function') return true;
        try {
            return howler.codecs(String(extension || '').toLowerCase()) === true;
        } catch (_) {
            // 判定API自体が使えない環境は従来形式を試し、実loaderror時のfallbackへ委ねる。
            return true;
        }
    }

    _shouldUseCompatibleBgmStreaming() {
        // 軽量モードはメモリ都合で従来どおりAAC/HTML5を使う。
        // 通常モードでもOGG/Vorbis非対応端末なら、表示品質を落とさず音声だけAACへfallbackする。
        return this._isMobileLowMemoryAudioMode() || !this._isAudioCodecSupported('ogg');
    }

    _getCompatibleBgmSource(fileName) {
        const name = String(fileName || '');
        return `data/music/bgm_mobile/${name.replace(/\.[^.]+$/, '')}.m4a`;
    }

    _getCompatibleSeSource(fileName) {
        const name = String(fileName || '');
        if (!/\.ogg$/i.test(name)) return null;
        return `data/music/se_compat/${name.replace(/\.ogg$/i, '')}.mp3`;
    }

    _playCompatibleBgm(fileName, loopStart, loopEnd) {
        // 互換AACは各曲のbaseVolumeを焼き込み済みなので、HTMLMediaElementには
        // ユーザー音量だけを渡す。旧iOSのOGG非対応時も低メモリ時も同じ経路を使う。
        const hasLoopWindow = Number.isFinite(loopStart) && loopStart >= 0
            && Number.isFinite(loopEnd) && loopEnd > loopStart;
        let compatiblePlayer = null;
        const options = {
            src: [this._getCompatibleBgmSource(fileName), `data/music/bgm/${fileName}`],
            volume: this.userBgmVolume,
            html5: true,
            preload: 'metadata'
        };
        if (hasLoopWindow && loopStart > 0) {
            options.onend = (id) => {
                if (!compatiblePlayer || this.bgmPlayer !== compatiblePlayer) return;
                try {
                    compatiblePlayer.seek(loopStart, id);
                    compatiblePlayer.play(id);
                } catch (_) {
                    // HTML5 Audio側のseek/replayが失敗してもゲーム処理は止めない。
                }
            };
        } else {
            // loopStart=0 の曲はloopEndで切った互換音源をnative loopするだけで同じ範囲になる。
            options.loop = true;
        }
        compatiblePlayer = new window.Howl(options);
        this.bgmPlayer = compatiblePlayer;
        this._bgmUsesBakedBaseVolume = true;
        compatiblePlayer.play();
        return compatiblePlayer;
    }

    // ゲーム開始前の共通ロード幕から呼ぶ素材準備窓口。
    // UI/ゲーム側は音声形式・Howlerインスタンスを管理しない。
    async prepareGameAudio(onProgress = () => {}, isCurrent = () => true) {
        // 旧ゲームの準備が失効した場合、後から始まったロードは旧Promiseを
        // そのまま成功扱いせず、残りを自分の寿命で再試行する。
        if (this._preparedGameAudioPromise) {
            await this._preparedGameAudioPromise;
            if (!isCurrent()) return false;
        }
        const task = this._prepareGameAudioOnce(onProgress, isCurrent);
        this._preparedGameAudioPromise = task;
        try { return await task; }
        finally { if (this._preparedGameAudioPromise === task) this._preparedGameAudioPromise = null; }
    }

    // 短尺SEはページ寿命。初回と開始時の失敗復旧に同じ窓口を使う。
    // タッチ端末ではユーザー操作前のAudioContext/HTML5音声準備を増やさない。
    async prepareCommonSe(onProgress = () => {}, isCurrent = () => true, beforeGesture = false) {
        if (!isCurrent()) return false;
        if (!(this.userSeVolume > 0)) { onProgress(1); return true; }
        if (beforeGesture && this._isTouchAudioDevice()) return false;
        try { await this._howlerReadyPromise; }
        catch (error) { console.warn('効果音の事前読込を実行できません:', error); return false; }
        if (!isCurrent()) return false;
        if (!(this.userSeVolume > 0)) { onProgress(1); return true; }
        const names = Object.keys(this.seList).filter(name => !this._preparedSe.has(name));
        const batchSize = this._isMobileLowMemoryAudioMode() ? 2 : 4;
        for (let i = 0; i < names.length; i += batchSize) {
            if (!isCurrent()) return false;
            if (!(this.userSeVolume > 0)) { onProgress(1); return true; }
            await Promise.all(names.slice(i, i + batchSize).map(name => this._prepareSingleSe(name)));
            if (!isCurrent()) return false;
            onProgress(Math.min(1, (i + batchSize) / names.length));
        }
        if (!names.length) onProgress(1);
        return isCurrent();
    }

    async _prepareGameAudioOnce(onProgress, isCurrent) {
        if (!await this.prepareCommonSe(fraction => onProgress(0.55 * fraction), isCurrent)) return false;
        // メインBGMは開始後すぐ鳴らすのでここで一度decodeする。
        // HTML5ストリーミングが必要な端末では従来どおり常駐decodeを行わない。
        await this._prepareMainBgm(isCurrent);
        if (!isCurrent()) return false;
        onProgress(0.72);
        if (!(this.userBgmVolume > 0) || this._shouldUseCompatibleBgmStreaming() || typeof fetch !== 'function') {
            onProgress(1);
            return true;
        }
        // 戦闘・イベント用BGMは圧縮データだけをブラウザのHTTPキャッシュへ。
        // 全曲をPCM化して常駐させると数百MiBに達するため禁止。
        // 保持するArrayBufferは作らず、曲ごとに読み終えて手放す。
        if (this._gameBgmWarmComplete) { onProgress(1); return true; }
        const namesToFetch = Object.keys(this.bgmList).filter(name => name !== 'SC_ex_Town2_Fortress.ogg');
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        this._bgmWarmAbort = controller;
        try {
            for (let i = 0; i < namesToFetch.length; i++) {
                if (!isCurrent()) return false;
                if (!(this.userBgmVolume > 0) || controller?.signal.aborted) { onProgress(1); return true; }
                try {
                    const options = { cache: 'force-cache' };
                    if (controller) options.signal = controller.signal;
                    const response = await fetch(`data/music/bgm/${namesToFetch[i]}`, options);
                    if (!response.ok) throw new Error(String(response.status));
                    await response.arrayBuffer();
                } catch (error) {
                    if (!controller?.signal.aborted) console.warn('BGMの先行取得に失敗しました（再生時に再試行します）:', namesToFetch[i], error);
                }
                if (!isCurrent()) return false;
                if (!(this.userBgmVolume > 0) || controller?.signal.aborted) { onProgress(1); return true; }
                onProgress(0.72 + 0.28 * (i + 1) / namesToFetch.length);
            }
            if (isCurrent()) this._gameBgmWarmComplete = true;
            return true;
        } finally {
            if (this._bgmWarmAbort === controller) this._bgmWarmAbort = null;
        }
    }

    _prepareSingleSe(fileName) {
        if (!(this.userSeVolume > 0)) return Promise.resolve(false);
        if (this._preparedSe.has(fileName)) return Promise.resolve(true);
        return new Promise(resolve => {
            const original = `data/music/se/${fileName}`;
            const compatible = this._getCompatibleSeSource(fileName);
            const preferOriginal = !compatible || this._isAudioCodecSupported('ogg');
            const sources = compatible
                ? (preferOriginal ? [original, compatible] : [compatible, original])
                : [original];
            let sound = null;
            let settled = false;
            const finish = (success) => {
                if (settled) return;
                settled = true;
                this._pendingSeCleanup.delete(cancel);
                const usable = success && this.userSeVolume > 0;
                if (usable) this._preparedSe.set(fileName, sound);
                else { try { sound && sound.unload(); } catch (_) {} }
                resolve(usable);
            };
            const cancel = () => finish(false);
            this._pendingSeCleanup.add(cancel);
            try {
                sound = new window.Howl({
                    src: sources, preload: true, volume: 0,
                    onload: () => finish(true),
                    onloaderror: () => finish(false)
                });
                // Howlerが同期ロード済みのものを返した場合もresolveする。
                if (sound.state && sound.state() === 'loaded') finish(true);
            } catch (_) { finish(false); }
        });
    }

    _createPreparedMainBgm() {
        const fileName = 'SC_ex_Town2_Fortress.ogg';
        const bgm = this.bgmList[fileName];
        let sound = null;
        sound = new window.Howl({
            src: [`data/music/bgm/${fileName}`], preload: true,
            volume: bgm.baseVolume * this.userBgmVolume, loop: true,
            onplay: id => {
                if (this.bgmPlayer !== sound) return;
                const active = sound._soundById(id);
                const source = active && active._node && active._node.bufferSource;
                if (source) { source.loopStart = bgm.start; source.loopEnd = bgm.end; }
            }
        });
        return sound;
    }

    async _prepareMainBgm(isCurrent = () => true) {
        if (!isCurrent()) return false;
        if (!(this.userBgmVolume > 0) || this._shouldUseCompatibleBgmStreaming()) return true;
        if (this._preparedGameBgm && this._preparedGameBgm.state() === 'loaded') return true;
        return new Promise(resolve => {
            let sound;
            let settled = false;
            const onLoad = () => finish(true);
            const onLoadError = () => finish(false);
            const finish = ok => {
                if (settled) return;
                settled = true;
                if (sound) {
                    sound.off('load', onLoad);
                    sound.off('loaderror', onLoadError);
                }
                // タイトル復帰後に旧ロードの完了が届いてもPCMを再保持しない。
                if (this._cancelPreparedMain === cancel) this._cancelPreparedMain = null;
                const usable = ok && isCurrent() && this.userBgmVolume > 0;
                if (usable) this._preparedGameBgm = sound;
                else { try { sound && sound.unload(); } catch (_) {} }
                resolve(usable);
            };
            const cancel = () => finish(false);
            this._cancelPreparedMain = cancel;
            try {
                sound = this._createPreparedMainBgm();
                sound.once('load', onLoad);
                sound.once('loaderror', onLoadError);
                if (sound.state() === 'loaded') finish(true);
            } catch (_) { finish(false); }
        });
    }

    // BGMを鳴らす魔法
    playBGM(fileName, fallbackStart = 0, fallbackEnd = 0) {
        // 前の曲名を保持したまま停止し、場面の要求を更新する。無音時は取得・再生しない。
        this.stopBGM();
        this.currentBgmName = fileName;
        const request = { fallbackStart, fallbackEnd };
        this._requestedBgm = request;
        if (!(this.userBgmVolume > 0)) return;
        if (this._retryWhenHowlerReady(() => {
            if (this._requestedBgm === request && this.userBgmVolume > 0) this.playBGM(fileName, fallbackStart, fallbackEnd);
        })) return;
        // HTML5 Audioを使う互換BGMでも、再生直前にambient方針を再確認する。
        this._applySystemSilentModePolicy();

        const bgmData = this.bgmList[fileName];
        const loopStart = bgmData && bgmData.start !== undefined ? bgmData.start : fallbackStart;
        const loopEnd = bgmData && bgmData.end !== undefined ? bgmData.end : fallbackEnd;
        const baseVol = bgmData && bgmData.baseVolume !== undefined ? bgmData.baseVolume : this.fallbackBgmVolume;
        const finalVolume = baseVol * this.userBgmVolume;

        // 表示モードは音声形式を決めない。軽量モード、またはOGG非対応端末だけAAC/HTML5へ切り替える。
        if (bgmData && this._shouldUseCompatibleBgmStreaming()) {
            this._playCompatibleBgm(fileName, loopStart, loopEnd);
            return;
        }

        // OGG/Vorbisを使える通常端末は従来どおりWeb Audioを使い、
        // サンプル単位のloopStart/loopEndと元音源の品質を維持する。
        this._bgmUsesBakedBaseVolume = false;
        if (fileName === 'SC_ex_Town2_Fortress.ogg' && this._preparedGameBgm
            && this._preparedGameBgm.state() === 'loaded') {
            const ready = this._preparedGameBgm;
            this._preparedGameBgm = null;
            ready.volume(finalVolume);
            this.bgmPlayer = ready;
            ready.play();
            return;
        }
        let oggPlayer = null;
        let compatibilityFallbackStarted = false;
        const fallbackToCompatibleBgm = () => {
            // canPlayTypeが誤ってOGG対応を返してもdecodeに失敗する旧WebKitがある。
            // その場合だけAAC/HTML5へ1回だけ切り替える。別の曲へ遷移済みなら何もしない。
            if (compatibilityFallbackStarted || !bgmData || !oggPlayer || this.bgmPlayer !== oggPlayer) return;
            compatibilityFallbackStarted = true;
            try { oggPlayer.unload(); } catch (_) {}
            this.bgmPlayer = null;
            this._playCompatibleBgm(fileName, loopStart, loopEnd);
        };

        oggPlayer = new window.Howl({
            src: [`data/music/bgm/${fileName}`],
            volume: finalVolume,
            loop: true,
            onloaderror: fallbackToCompatibleBgm,
            onplay: (id) => {
                if (!this.bgmPlayer || this.bgmPlayer !== oggPlayer) return;
                const sound = this.bgmPlayer._soundById(id);
                const source = sound && sound._node ? sound._node.bufferSource : null;
                if (!source) return;
                if (Number.isFinite(loopStart) && loopStart >= 0) source.loopStart = loopStart;
                if (Number.isFinite(loopEnd) && loopEnd > loopStart) source.loopEnd = loopEnd;
            }
        });
        this.bgmPlayer = oggPlayer;
        oggPlayer.play();
    }

    stopBGM() {
        this._requestedBgm = null;
        this._stopBgmPlayer();
    }

    _stopBgmPlayer() {
        const previous = this.bgmPlayer;
        if (previous) {
            // 停止した曲の所有権を先に外して、古いfade等が新しい曲へ干渉しないようにする。
            this.bgmPlayer = null;
            previous.stop();
            const wasPreparedMain = this.currentBgmName === 'SC_ex_Town2_Fortress.ogg'
                && !this._bgmUsesBakedBaseVolume
                && typeof previous.state === 'function' && previous.state() === 'loaded';
            if (wasPreparedMain && this.userBgmVolume > 0) {
                // ゲーム開始前にdecode済みの本編曲は、合戦・イベント中だけ休止する。
                // ここでunloadすると平時復帰のたびに再decodeされてしまう。
                if (this._preparedGameBgm && this._preparedGameBgm !== previous) {
                    this._preparedGameBgm.unload();
                }
                this._preparedGameBgm = previous;
            } else {
                previous.unload();
            }
        }
        this._bgmUsesBakedBaseVolume = false;
    }

    // タイトル復帰とBGM音量0では長尺PCMを常駐させない。
    releaseGameAudioCache() {
        if (!this._preparedGameBgm) return;
        const cached = this._preparedGameBgm;
        this._preparedGameBgm = null;
        cached.stop();
        cached.unload();
    }

    // BGMをゆっくり消す魔法（指定した秒数かけてフェードアウトします）
    fadeOutBgm(durationInSeconds = 1) {
        this._requestedBgm = null;
        if (this.bgmPlayer) {
            const fadingPlayer = this.bgmPlayer;
            const currentVol = fadingPlayer.volume();
            // 秒数をミリ秒（1000倍）に直して、今の音量から 0（無音）へフェードアウト
            fadingPlayer.fade(currentVol, 0, durationInSeconds * 1000);

            // 古いfade完了通知が曲切替後に届いても、新しいBGMを停止しない。
            fadingPlayer.once('fade', () => {
                if (this.bgmPlayer === fadingPlayer) this.stopBGM();
            });
        }
    }
    
    // BGMの音量を変える（設定画面から呼ばれる魔法です）
    setBgmVolume(ratio) {
        const wasSilent = !(this.userBgmVolume > 0);
        this.userBgmVolume = ratio;
        if (window.UserSettings) window.UserSettings.setBgmVolume(ratio);
        if (!(this.userBgmVolume > 0)) {
            this._stopBgmPlayer();
            if (this._cancelPreparedMain) this._cancelPreparedMain();
            if (this._bgmWarmAbort) this._bgmWarmAbort.abort();
            this.releaseGameAudioCache();
            this._suspendIfSilent();
            return;
        }
        if (wasSilent && this._requestedBgm) {
            const {fallbackStart, fallbackEnd} = this._requestedBgm;
            this.playBGM(this.currentBgmName, fallbackStart, fallbackEnd);
            return;
        }
        // 今鳴っているBGMがあれば、リアルタイムに音量を変えます
        if (this.bgmPlayer) {
            // Howler内部の _src は読込後に配列から文字列へ変わり得るため参照しない。
            // AudioManager自身が保持する正規の曲名を使う。
            const bgmData = this.bgmList[this.currentBgmName];
            const baseVol = bgmData && bgmData.baseVolume !== undefined ? bgmData.baseVolume : this.fallbackBgmVolume;
            const runtimeBaseVol = this._bgmUsesBakedBaseVolume ? 1 : baseVol;
            if (this._bgmUsesBakedBaseVolume && typeof this.bgmPlayer.mute === 'function') {
                this.bgmPlayer.mute(!(this.userBgmVolume > 0));
            }
            this.bgmPlayer.volume(runtimeBaseVol * this.userBgmVolume);
        }
    }

    // SEの音量を変える（設定画面から呼ばれる魔法です）
    setSeVolume(ratio) {
        this.userSeVolume = ratio;
        if (window.UserSettings) window.UserSettings.setSeVolume(ratio);
        if (!(this.userSeVolume > 0)) {
            for (const cancel of this._pendingSeCleanup) cancel();
            for (const [name, sound] of this._preparedSe) {
                this._preparedSe.delete(name);
                try { sound.unload(); } catch (_) {}
            }
            this._suspendIfSilent();
        }
    }

    _suspendIfSilent() {
        if (this.userBgmVolume > 0 || this.userSeVolume > 0) return;
        // AudioContextの再開競合を増やさず、Howler既存のアイドル休止に委ねる。
        const howler = window.Howler;
        if (howler && typeof howler._autoSuspend === 'function') howler._autoSuspend();
    }
    
    // SEを鳴らす魔法
    playSE(fileName) {
        if (!(this.userSeVolume > 0)) return;
        if (this._isMobileLowMemoryAudioMode() && this._lowMemoryMutedUiSeNames.has(fileName)) return;
        if (!window.Howl) {
            const cancel = () => this._pendingSeCleanup.delete(cancel);
            this._pendingSeCleanup.add(cancel);
            this._retryWhenHowlerReady(() => {
                if (this._pendingSeCleanup.delete(cancel)) this.playSE(fileName);
            });
            this._howlerReadyPromise.catch(cancel);
            return;
        }
        this._applySystemSilentModePolicy();

        const seData = this.seList[fileName];
        const baseVol = seData && seData.baseVolume !== undefined ? seData.baseVolume : this.fallbackSeVolume;
        const finalVolume = baseVol * this.userSeVolume;
        if (!(finalVolume > 0)) return;

        const prepared = this._preparedSe.get(fileName);
        if (prepared && typeof prepared.state === 'function' && prepared.state() === 'loaded') {
            try {
                prepared.volume(finalVolume);
                prepared.play();
                return;
            } catch (_) {
                // 端末側のdecode資源が失われた場合だけ通常の再生経路へfallback。
                try { prepared.unload(); } catch (_) {}
                this._preparedSe.delete(fileName);
            }
        }

        const originalSource = `data/music/se/${fileName}`;
        const compatibleSource = this._getCompatibleSeSource(fileName);
        const oggPreferred = !!compatibleSource && this._isAudioCodecSupported('ogg');
        const firstSources = compatibleSource
            ? (oggPreferred ? [originalSource, compatibleSource] : [compatibleSource, originalSource])
            : [originalSource];

        const playAttempt = (sources, allowCompatibleRetry) => {
            if (!(this.userSeVolume > 0)) return;
            let se = null;
            let safetyTimer = null;
            let cleaned = false;
            const cleanup = () => {
                if (cleaned) return;
                cleaned = true;
                this._pendingSeCleanup.delete(cleanup);
                if (safetyTimer) {
                    clearTimeout(safetyTimer);
                    safetyTimer = null;
                }
                if (!se) return;
                try { se.unload(); } catch (_) {}
                se = null;
            };
            const onLoadError = () => {
                if (cleaned) return;
                cleanup();
                // codec判定が誤陽性でも、OGG読み込み失敗時だけ互換MP3を1回試す。
                if (allowCompatibleRetry && compatibleSource) playAttempt([compatibleSource], false);
            };

            this._pendingSeCleanup.add(cleanup);
            se = new window.Howl({
                src: sources,
                volume: finalVolume,
                onend: cleanup,
                onloaderror: onLoadError,
                onplayerror: cleanup
            });
            se.play();
            // 全SEは約11秒以下。古いWebViewで終了通知が欠けても一時Howlを永久保持しない。
            if (se) safetyTimer = setTimeout(cleanup, 15000);
        };

        playAttempt(firstSources, oggPreferred);
    }

    // 今のBGMをメモ帳に書き写す魔法（上書き禁止バージョン！）
    memorizeCurrentBgm() {
        // ★追加：メモ帳が「白紙」の時だけ書き込みます！
        if (!this.memoBgmName) {
            this.memoBgmName = this.currentBgmName;
        }
    }

    // 記憶したBGMへ戻す。同じ曲が再生中・読み込み中なら再起動しない。
    // stopBGM()は曲名を残すため、曲名だけでなくプレイヤーの有無も確認する。
    restoreMemorizedBgm() {
        const target = this.memoBgmName || 'SC_ex_Town2_Fortress.ogg';
        const player = this.bgmPlayer;
        const alreadyRequested = player && this.currentBgmName === target && (
            (typeof player.playing === 'function' && player.playing()) ||
            (typeof player.state === 'function' && player.state() === 'loading')
        );
        this.memoBgmName = null;
        if (!alreadyRequested) this.playBGM(target);
    }
    
}

window.AudioManager = new AudioManager();