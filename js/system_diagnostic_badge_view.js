/** 停止診断バッジの表示・閉鎖を管理する。保存値の取得・解放は呼出元に委ねる。 */
const SYSTEM_DIAGNOSTIC_BADGE_IDS = Object.freeze({
    title: 'mobile-transition-checkpoint-badge',
    game: 'ai-last-checkpoint-badge'
});
const SystemDiagnosticBadgeView = {
    show(source, data, onClose = null) {
        if (document.getElementById(SYSTEM_DIAGNOSTIC_BADGE_IDS.title) || document.getElementById(SYSTEM_DIAGNOSTIC_BADGE_IDS.game)) return;
        // タイトルは永続画面操作の診断だけを表示し、ゲーム側は処理種類・拠点・進捗も表示する。
        let checkpointText = '画面操作';
        let castleText = '';
        if (source === 'game') {
            castleText = data.castleId ? `　${data.castleName || '城'}(ID:${data.castleId})` : '';
            checkpointText = '処理中';
            if (Number(data.total) > 0) checkpointText = `${data.index || '?'} / ${data.total}`;
            else if (String(data.phase || '').startsWith('month')) checkpointText = '月次処理';
            else if (String(data.phase || '').startsWith('ui:')) checkpointText = '画面操作';
        }
        const el = document.createElement('div');
        el.id = SYSTEM_DIAGNOSTIC_BADGE_IDS[source];
        el.textContent = `前回停止位置: ${checkpointText}${castleText}　${data.phase || '不明'}`;
        el.title = 'タップすると閉じます';
        el.addEventListener('click', () => {
            el.remove();
            if (onClose) onClose();
        }, { once: true });
        document.body.appendChild(el);
    },

    // 新しい処理記録で旧ゲーム内表示だけを消す。ユーザーによる閉鎖とは異なり保存値を解放しない。
    dismissGameBadge() {
        const el = document.getElementById(SYSTEM_DIAGNOSTIC_BADGE_IDS.game);
        if (el) el.remove();
    }
};
