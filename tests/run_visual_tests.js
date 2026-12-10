#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TIMEOUT_MS = 12000;

function findBrowser() {
    const candidates = [];
    if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
    if (process.platform === 'win32') {
        const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
        const pfx86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
        const local = process.env.LOCALAPPDATA || '';
        candidates.push(
            path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            path.join(pfx86, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
        );
    } else if (process.platform === 'darwin') {
        candidates.push(
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium'
        );
    }
    candidates.push('chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome', 'msedge');
    for (const candidate of candidates) {
        if (!candidate) continue;
        if (candidate.includes(path.sep) && !fs.existsSync(candidate)) continue;
        const result = spawnSync(candidate, ['--version'], { stdio: 'ignore', timeout: 3000 });
        if (!result.error && result.status === 0) return candidate;
    }
    return null;
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            server.close(error => error ? reject(error) : resolve(port));
        });
    });
}

async function waitForJson(url, timeout = TIMEOUT_MS) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        try {
            const data = await new Promise((resolve, reject) => {
                http.get(url, res => {
                    let body = '';
                    res.setEncoding('utf8');
                    res.on('data', chunk => { body += chunk; });
                    res.on('end', () => {
                        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
                    });
                }).on('error', reject).setTimeout(500, function () { this.destroy(); });
            });
            return data;
        } catch (_) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
    throw new Error(`Chrome DevTools endpoint timeout (${timeout}ms)`);
}

class CDPClient {
    constructor(wsUrl) {
        if (typeof WebSocket !== 'function') {
            throw new Error('Visual tests require Node.js with built-in WebSocket support (Node 22+ recommended).');
        }
        this.ws = new WebSocket(wsUrl);
        this.nextId = 1;
        this.pending = new Map();
    }
    async open() {
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('WebSocket open timeout')), 5000);
            this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
            this.ws.addEventListener('error', event => { clearTimeout(timer); reject(event.error || new Error('WebSocket error')); }, { once: true });
        });
        this.ws.addEventListener('message', event => {
            const msg = JSON.parse(event.data);
            if (!msg.id || !this.pending.has(msg.id)) return;
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
            else resolve(msg.result || {});
        });
    }
    call(method, params = {}) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    close() { try { this.ws.close(); } catch (_) {} }
}

function fixtureHtml(name = 'busho_gauge.html') {
    const fixture = fs.readFileSync(path.join(ROOT, 'tests', 'visual', name), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    return fixture.replace('<!-- APP_CSS -->', `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`);
}

function approx(actual, expected, tolerance, message) {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected} ± ${tolerance}, got ${actual}`);
}

function validate(rows) {
    assert.strictEqual(rows.length, 4);
    const byValue = new Map(rows.map(row => [row.value, row]));
    for (const value of [80, 100, 110, 120]) {
        const row = byValue.get(value);
        assert.ok(row, `${value}の行がありません`);
        assert.ok(row.wrapper.width > 140, `${value}: ゲージ領域が短すぎます (${row.wrapper.width}px)`);
        assert.ok(row.wrapper.height >= 10, `${value}: ゲージ領域の高さが潰れています (${row.wrapper.height}px)`);
        assert.ok(row.base.height >= 10, `${value}: 基準ゲージの高さが潰れています (${row.base.height}px)`);
        assert.ok(row.fill.height >= 8, `${value}: 塗りゲージの高さが潰れています (${row.fill.height}px)`);
        approx(row.base.width / row.wrapper.width, 100 / 120, 0.015, `${value}: 100の基準枠比率`);
        approx(row.fill.width / row.wrapper.width, value / 120, 0.018, `${value}: 能力値に対する描画幅`);
        assert.ok(row.fill.right <= row.rightColumnLeft - 5, `${value}: 右側情報欄へ侵入しています`);
        assert.ok(row.fill.right <= row.row.right + 0.5, `${value}: 能力値行の外へ侵入しています`);
    }
    const v80 = byValue.get(80), v100 = byValue.get(100), v110 = byValue.get(110), v120 = byValue.get(120);
    assert.ok(v80.fill.right < v80.base.right - 2, '80は100枠内に収まる必要があります');
    approx(v100.fill.right, v100.base.right, 1.5, '100は通常枠右端に一致する必要があります');
    assert.ok(v110.fill.right > v110.base.right + 2, '110は100枠を突き破る必要があります');
    assert.ok(v110.fill.right < v110.wrapper.right - 2, '110は120最大端より手前で止まる必要があります');
    approx(v120.fill.right, v120.wrapper.right, 2.0, '120は予約領域の右端に到達する必要があります');
}


async function validateLegionCouncil(cdp) {
    const html = fixtureHtml('legion_council.html');

    const loadAt = async (width, height, mobile, isPc) => {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${isPc});
                const screen = document.getElementById('game-screen');
                const windowW = ${width};
                const windowH = ${height};
                let canvasW, canvasH, scale;
                if (${isPc}) {
                    canvasW = 1280; canvasH = 720;
                    scale = Math.min(windowW / canvasW, windowH / canvasH);
                } else {
                    const targetRatio = 9 / 16;
                    const currentRatio = windowW / windowH;
                    let finalW, finalH;
                    if (currentRatio > targetRatio) { finalH = windowH; finalW = windowH * targetRatio; }
                    else { finalW = windowW; finalH = windowW / targetRatio; }
                    const minMobileWidth = 360;
                    canvasW = finalW; canvasH = finalH; scale = 1;
                    if (finalW < minMobileWidth) {
                        canvasW = minMobileWidth; canvasH = minMobileWidth / targetRatio; scale = finalW / minMobileWidth;
                    }
                }
                const scaledW = canvasW * scale;
                const scaledH = canvasH * scale;
                screen.style.width = canvasW + 'px';
                screen.style.height = canvasH + 'px';
                screen.style.position = 'absolute';
                screen.style.left = ((windowW - scaledW) / 2) + 'px';
                screen.style.top = ((windowH - scaledH) / 2) + 'px';
                screen.style.transformOrigin = 'top left';
                screen.style.transform = Math.abs(scale - 1) < 0.000001 ? 'none' : 'scale(' + scale + ')';
                screen.style.overflow = 'hidden';
                return true;
            })()`,
            returnByValue: true,
            awaitPromise: true
        });
        await new Promise(resolve => setTimeout(resolve, 100));
    };

    await loadAt(1200, 850, false, true);
    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const contentEl = document.querySelector('.legion-council-content');
            const content = contentEl.getBoundingClientRect();
            const contentStyle = getComputedStyle(contentEl);
            const stage = document.querySelector('.legion-council-stage').getBoundingClientRect();
            const left = document.getElementById('legion-council-left').getBoundingClientRect();
            const center = document.querySelector('.legion-council-center').getBoundingClientRect();
            const right = document.getElementById('legion-council-right').getBoundingClientRect();
            const seats = [...document.querySelectorAll('.legion-council-seat')].map(x => x.getBoundingClientRect());
            const chips = [...document.querySelectorAll('.legion-council-policy-chip')].map(x => x.getBoundingClientRect());
            const bulk = document.getElementById('legion-council-bulk-btn').getBoundingClientRect();
            return {
                innerWidth: window.innerWidth, innerHeight: window.innerHeight,
                content:{left:content.left,right:content.right,top:content.top,bottom:content.bottom,width:content.width,height:content.height,clientHeight:document.querySelector('.legion-council-content').clientHeight,scrollHeight:document.querySelector('.legion-council-content').scrollHeight,overflowY:getComputedStyle(document.querySelector('.legion-council-content')).overflowY},
                stage:{width:stage.width}, left:{left:left.left,right:left.right,width:left.width}, center:{left:center.left,right:center.right,width:center.width}, right:{left:right.left,right:right.right,width:right.width},
                seats:seats.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height})),
                chips:chips.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height})),
                bulk:{top:bulk.top,bottom:bulk.bottom,left:bulk.left,right:bulk.right,height:bulk.height},
                bulkText:(() => {
                    const el = document.getElementById('legion-council-bulk-btn');
                    const cs = getComputedStyle(el);
                    return {scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,fontSize:parseFloat(cs.fontSize),lineHeight:parseFloat(cs.lineHeight)};
                })(),
                contentBorderBottom: parseFloat(getComputedStyle(document.querySelector('#legion-council-modal .legion-council-content')).borderBottomWidth) || 0,
                bulkBottomGap: content.bottom - bulk.bottom
            };
        })()`, returnByValue: true
    });
    const pc = result.result.value;
    assert.strictEqual(pc.seats.length, 8, 'PC評定は8席を描画できる必要があります');
    assert.ok(pc.content.left >= -1 && pc.content.right <= pc.innerWidth + 1, 'PC評定モーダルが画面外へはみ出しています');
    assert.ok(pc.left.right < pc.center.left, 'PC評定の左席と中央装飾が重なっています');
    assert.ok(pc.center.right < pc.right.left, 'PC評定の中央装飾と右席が重なっています');
    assert.ok(pc.seats.every(r => r.height >= 100), 'PC評定の国主席が潰れています');
    assert.ok(pc.chips.every(c => c.width > 0 && c.height >= 12), 'PC評定の方針表示が潰れています');
    const bulkTopGap = pc.bulk.top - pc.seats[7].bottom;
    const bulkBottomInnerGap = pc.bulkBottomGap - pc.contentBorderBottom;
    assert.ok(bulkTopGap >= 5, `PC評定の第八国主席と一括ボタンの間隔が狭すぎます (${bulkTopGap})`);
    assert.ok(bulkBottomInnerGap >= 5, `PC評定の一括ボタン下と内容枠内側の隙間が狭すぎます (${bulkBottomInnerGap})`);
    approx(bulkTopGap, bulkBottomInnerGap, 1.0, 'PC評定の一括ボタン上下の視覚上の隙間を揃える');
    assert.ok(pc.bulkText.scrollHeight <= pc.bulkText.clientHeight, `PC評定の一括ボタン文字が内側へ収まっていません (${pc.bulkText.scrollHeight}/${pc.bulkText.clientHeight})`);
    assert.ok(pc.bulkText.lineHeight <= pc.bulk.height - 8, `PC評定の一括ボタン文字が内側装飾枠へ近すぎます (line-height ${pc.bulkText.lineHeight}, height ${pc.bulk.height})`);
    const bulkCenterX = (pc.bulk.left + pc.bulk.right) / 2;
    const bulkCenterY = (pc.bulk.top + pc.bulk.bottom) / 2;
    await cdp.call('Input.dispatchMouseEvent', { type:'mouseMoved', x:bulkCenterX, y:bulkCenterY });
    await new Promise(resolve => setTimeout(resolve, 40));
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => { const r = document.getElementById('legion-council-bulk-btn').getBoundingClientRect(); return {top:r.top,bottom:r.bottom}; })()`,
        returnByValue: true
    });
    const hoveredBulk = result.result.value;
    approx(hoveredBulk.top, pc.bulk.top, 0.2, 'PC評定の一括ボタンはhover時に上へ逃がさない');
    approx(hoveredBulk.bottom, pc.bulk.bottom, 0.2, 'PC評定の一括ボタンはhover時に位置を変えない');
    assert.ok(pc.content.scrollHeight <= pc.content.clientHeight + 1, `PC評定一覧に縦スクロールが発生しています (${pc.content.scrollHeight} > ${pc.content.clientHeight})`);
    assert.strictEqual(pc.content.overflowY, 'hidden', 'PC評定一覧はスクロール領域にしてはいけません');

    // PCは物理ウインドウが縦長・小型でも、内部1280×720を崩さず等比縮小し、上下の黒帯で吸収する。
    await loadAt(720, 620, false, true);
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const screen = document.getElementById('game-screen').getBoundingClientRect();
            const content = document.querySelector('.legion-council-content').getBoundingClientRect();
            const centerEl = document.querySelector('.legion-council-center');
            const center = getComputedStyle(centerEl).display;
            const centerRect = centerEl.getBoundingClientRect();
            const left = document.getElementById('legion-council-left').getBoundingClientRect();
            const right = document.getElementById('legion-council-right').getBoundingClientRect();
            const seats = [...document.querySelectorAll('.legion-council-seat')].map(x => x.getBoundingClientRect());
            return { innerWidth:window.innerWidth, innerHeight:window.innerHeight, scrollWidth:document.documentElement.scrollWidth,
                screen:{left:screen.left,right:screen.right,top:screen.top,bottom:screen.bottom,width:screen.width,height:screen.height},
                content:{left:content.left,right:content.right,top:content.top,bottom:content.bottom,width:content.width,height:content.height}, center,
                centerRect:{left:centerRect.left,right:centerRect.right}, left:{left:left.left,right:left.right}, right:{left:right.left,right:right.right},
                seats:seats.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height})) };
        })()`, returnByValue: true
    });
    const smallPc = result.result.value;
    approx(smallPc.screen.width / smallPc.screen.height, 16 / 9, 0.002, '小型PCでもゲーム画面は16:9を維持');
    assert.ok(smallPc.screen.top > 1 && smallPc.screen.bottom < smallPc.innerHeight - 1, '縦長PCウインドウでは上下黒帯で16:9を維持する必要があります');
    assert.ok(smallPc.scrollWidth <= smallPc.innerWidth + 2, `小型PC評定が物理画面を横にはみ出しています (${smallPc.scrollWidth} > ${smallPc.innerWidth})`);
    assert.strictEqual(smallPc.center, 'flex', 'PC評定は物理ウインドウ幅で中央装飾を畳んではいけません');
    assert.ok(smallPc.content.left >= smallPc.screen.left - 1 && smallPc.content.right <= smallPc.screen.right + 1, '小型PCでも評定は16:9ゲーム画面内に収まる必要があります');
    assert.ok(smallPc.left.right < smallPc.centerRect.left && smallPc.centerRect.right < smallPc.right.left, '小型PCでも左右4席＋中央装飾の論理配置を維持する必要があります');

    // 横長ウインドウでは左右黒帯を使い、同じ16:9論理レイアウトを維持する。
    await loadAt(1000, 500, false, true);
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const screen = document.getElementById('game-screen').getBoundingClientRect();
            const center = getComputedStyle(document.querySelector('.legion-council-center')).display;
            return { innerWidth:window.innerWidth, screen:{left:screen.left,right:screen.right,top:screen.top,bottom:screen.bottom,width:screen.width,height:screen.height}, center };
        })()`, returnByValue: true
    });
    const widePc = result.result.value;
    approx(widePc.screen.width / widePc.screen.height, 16 / 9, 0.002, '横長PCでもゲーム画面は16:9を維持');
    assert.ok(widePc.screen.left > 1 && widePc.screen.right < widePc.innerWidth - 1, '横長PCウインドウでは左右黒帯で16:9を維持する必要があります');
    assert.strictEqual(widePc.center, 'flex', '横長PCでも評定レイアウトを物理ウインドウ幅で変更してはいけません');

    await loadAt(360, 800, true, false);
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const modal = document.getElementById('legion-council-modal');
            const screen = document.getElementById('game-screen').getBoundingClientRect();
            const contentEl = document.querySelector('.legion-council-content');
            const content = contentEl.getBoundingClientRect();
            const contentStyle = getComputedStyle(contentEl);
            const stage = document.querySelector('.legion-council-stage').getBoundingClientRect();
            const footer = document.querySelector('.legion-council-footer').getBoundingClientRect();
            const actions = document.querySelector('.legion-council-actions').getBoundingClientRect();
            const bulk = document.getElementById('legion-council-bulk-btn').getBoundingClientRect();
            const center = getComputedStyle(document.querySelector('.legion-council-center')).display;
            const seats = [...document.querySelectorAll('.legion-council-seat')].map(x => x.getBoundingClientRect());
            const firstSeat = document.querySelector('.legion-council-seat');
            const heading = firstSeat.querySelector('.legion-council-seat-heading').getBoundingClientRect();
            const name = firstSeat.querySelector('.legion-council-name').getBoundingClientRect();
            const policy = firstSeat.querySelector('.legion-council-policy-summary').getBoundingClientRect();
            const hintDisplay = getComputedStyle(firstSeat.querySelector('.legion-council-seat-hint')).display;
            const orderButtons = [...document.querySelectorAll('.legion-council-order-btn')];
            return { innerWidth:window.innerWidth, innerHeight:window.innerHeight, scrollWidth:document.documentElement.scrollWidth, center,
                screen:{left:screen.left,right:screen.right,top:screen.top,bottom:screen.bottom,width:screen.width,height:screen.height},
                content:{left:content.left,right:content.right,top:content.top,bottom:content.bottom,borderBottom:parseFloat(contentStyle.borderBottomWidth)||0,clientHeight:contentEl.clientHeight,scrollHeight:contentEl.scrollHeight,overflowY:contentStyle.overflowY},
                stage:{top:stage.top,bottom:stage.bottom}, actions:{left:actions.left,right:actions.right,top:actions.top,bottom:actions.bottom}, bulk:{left:bulk.left,right:bulk.right,top:bulk.top,bottom:bulk.bottom}, footer:{top:footer.top,bottom:footer.bottom}, footerOutside:document.querySelector('.legion-council-footer').parentElement === modal,
                seats:seats.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height})),
                firstText:{headingBottom:heading.bottom,nameTop:name.top,nameBottom:name.bottom,policyTop:policy.top,hintDisplay},
                orderButtonCount: orderButtons.length, modalWidth:modal.getBoundingClientRect().width };
        })()`, returnByValue: true
    });
    const mobile = result.result.value;
    assert.strictEqual(mobile.seats.length, 8, 'スマホ評定でも8席を描画できる必要があります');
    assert.ok(mobile.scrollWidth <= mobile.innerWidth + 2, `スマホ評定が横にはみ出しています (${mobile.scrollWidth} > ${mobile.innerWidth})`);
    assert.strictEqual(mobile.center, 'none', 'スマホ評定では中央装飾を一覧から外す必要があります');
    assert.strictEqual(mobile.orderButtonCount, 0, 'スマホ評定の国主席に個別命令ボタンを重ねてはいけません');
    const first = mobile.seats[0], second = mobile.seats[1];
    assert.ok(Math.abs(first.top - second.top) <= 2 && second.left > first.left, 'スマホ評定の国主席が2列配置になっていません');
    assert.ok(mobile.seats.every(r => r.left >= mobile.screen.left - 1 && r.right <= mobile.screen.right + 1), 'スマホ評定の国主席が9:16ゲーム画面外へ見切れています');
    approx(mobile.screen.width / mobile.screen.height, 9 / 16, 0.002, 'スマホ評定でもゲーム画面は9:16を維持');
    assert.ok(mobile.screen.top > 1 && mobile.screen.bottom < mobile.innerHeight - 1, '縦長スマホでは上下黒帯で9:16を維持する必要があります');
    assert.ok(mobile.content.scrollHeight <= mobile.content.clientHeight + 4, `スマホ評定一覧の内部内容が枠を超えています (${mobile.content.scrollHeight} > ${mobile.content.clientHeight})`);
    assert.strictEqual(mobile.content.overflowY, 'hidden', 'スマホ評定一覧はスクロール領域にしてはいけません');
    assert.strictEqual(mobile.footerOutside, true, '評定を終えるボタンは標準モーダルと同じく内容枠の外側へ置く');
    assert.ok(mobile.stage.bottom <= mobile.content.bottom + 1, 'スマホ評定の8席が内容枠からはみ出しています');
    assert.ok(mobile.actions.top >= mobile.stage.bottom - 1, '一括操作帯は軍団カード群の下側に置く');
    assert.ok(mobile.bulk.right <= mobile.content.right + 1 && mobile.bulk.right >= mobile.content.right - 20, '一括ボタンは評定内容枠の右下へ寄せる');
    assert.ok(mobile.bulk.bottom <= mobile.content.bottom + 1, '一括ボタンが評定内容枠からはみ出しています');
    const mobileBulkTopGap = mobile.bulk.top - mobile.stage.bottom;
    const mobileBulkBottomGap = (mobile.content.bottom - mobile.content.borderBottom) - mobile.bulk.bottom;
    approx(mobileBulkTopGap, mobileBulkBottomGap, 1.0, 'スマホ評定のカード→一括と一括→枠内側の隙間を揃える');
    assert.ok(mobile.content.bottom <= mobile.footer.top + 1, 'スマホ評定の内容枠と終了ボタンが重なっています');
    assert.ok(mobile.footer.top - mobile.content.bottom >= 12, `スマホ評定の内容枠と終了ボタンの隙間が標準モーダルより狭すぎます (${mobile.footer.top - mobile.content.bottom})`);
    assert.ok(mobile.footer.bottom <= mobile.screen.bottom + 1, 'スマホ評定の終了ボタンが9:16ゲーム画面外へ見切れています');
    assert.ok(mobile.firstText.nameTop - mobile.firstText.headingBottom <= 8, 'スマホ国主席の上段と名前が不自然に離れています');
    assert.ok(mobile.firstText.policyTop - mobile.firstText.nameBottom <= 8, 'スマホ国主席の名前と方針が不自然に離れています');
    assert.strictEqual(mobile.firstText.hintDisplay, 'none', 'スマホ国主席の補助文は高さを圧迫しないよう非表示にします');
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const seat = document.querySelector('.legion-council-seat');
            const before = seat.getBoundingClientRect().top;
            seat.focus();
            const after = seat.getBoundingClientRect().top;
            return { before, after };
        })()`, returnByValue: true
    });
    const focusSeat = result.result.value;
    approx(focusSeat.after, focusSeat.before, 0.1, '軍団カードはfocus時にも上へ動かして見切れさせない');

    // 幅の広いスマホでも論理9:16が高くなった分だけカード内文字間隔を引き伸ばさない。
    await loadAt(430, 932, true, false);
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const modal = document.getElementById('legion-council-modal');
            const screen = document.getElementById('game-screen').getBoundingClientRect();
            const contentEl = document.querySelector('.legion-council-content');
            const content = contentEl.getBoundingClientRect();
            const contentStyle = getComputedStyle(contentEl);
            const stage = document.querySelector('.legion-council-stage').getBoundingClientRect();
            const footerEl = document.querySelector('.legion-council-footer');
            const footer = footerEl.getBoundingClientRect();
            const actions = document.querySelector('.legion-council-actions').getBoundingClientRect();
            const bulk = document.getElementById('legion-council-bulk-btn').getBoundingClientRect();
            const firstSeat = document.querySelector('.legion-council-seat');
            const heading = firstSeat.querySelector('.legion-council-seat-heading').getBoundingClientRect();
            const name = firstSeat.querySelector('.legion-council-name').getBoundingClientRect();
            const policy = firstSeat.querySelector('.legion-council-policy-summary').getBoundingClientRect();
            const seats = [...document.querySelectorAll('.legion-council-seat')].map(x => x.getBoundingClientRect());
            return { screen:{bottom:screen.bottom}, content:{right:content.right,bottom:content.bottom,borderBottom:parseFloat(contentStyle.borderBottomWidth)||0}, stage:{bottom:stage.bottom}, actions:{top:actions.top,bottom:actions.bottom}, bulk:{top:bulk.top,right:bulk.right,bottom:bulk.bottom}, footer:{top:footer.top,bottom:footer.bottom}, footerOutside:footerEl.parentElement === modal,
                gaps:{a:name.top-heading.bottom,b:policy.top-name.bottom}, seatHeight:firstSeat.getBoundingClientRect().height,
                seatHeights:seats.map(r=>r.height) };
        })()`, returnByValue: true
    });
    const wideMobile = result.result.value;
    assert.strictEqual(wideMobile.footerOutside, true, '幅広スマホでも終了ボタンは内容枠の外側へ置く');
    assert.ok(wideMobile.stage.bottom <= wideMobile.content.bottom + 1, '幅広スマホでも国主席が内容枠からはみ出しています');
    assert.ok(wideMobile.actions.top >= wideMobile.stage.bottom - 1, '幅広スマホでも一括操作帯はカード群の下に置く');
    assert.ok(wideMobile.bulk.right <= wideMobile.content.right + 1 && wideMobile.bulk.right >= wideMobile.content.right - 24, '幅広スマホでも一括ボタンは右下に寄せる');
    assert.ok(wideMobile.bulk.bottom <= wideMobile.content.bottom + 1, '幅広スマホで一括ボタンが内容枠からはみ出しています');
    const wideMobileBulkTopGap = wideMobile.bulk.top - wideMobile.stage.bottom;
    const wideMobileBulkBottomGap = (wideMobile.content.bottom - wideMobile.content.borderBottom) - wideMobile.bulk.bottom;
    approx(wideMobileBulkTopGap, wideMobileBulkBottomGap, 1.0, '幅広スマホでもカード→一括と一括→枠内側の隙間を揃える');
    assert.ok(wideMobile.content.bottom <= wideMobile.footer.top + 1, '幅広スマホでも内容枠と終了ボタンが重なっています');
    assert.ok(wideMobile.footer.top - wideMobile.content.bottom >= 12, `幅広スマホでも内容枠と終了ボタンに標準相当の隙間が必要です (${wideMobile.footer.top - wideMobile.content.bottom})`);
    assert.ok(wideMobile.footer.bottom <= wideMobile.screen.bottom + 1, '幅広スマホでも終了ボタンが9:16ゲーム画面外へ見切れています');
    assert.ok(wideMobile.gaps.a <= 8 && wideMobile.gaps.b <= 8, `幅広スマホでカード内文字が縦に引き伸ばされています (${wideMobile.gaps.a}, ${wideMobile.gaps.b})`);
    assert.ok(wideMobile.seatHeights.every(h => h <= 84), `幅広スマホで軍団カード自体が縦に伸びています (${wideMobile.seatHeights.join(', ')})`);

    // 命令編集は別モーダルで、スマホでも一覧カードへ重ならず全幅で安全に表示する。
    await loadAt(360, 800, true, false);
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const main = document.getElementById('legion-council-modal');
            const order = document.getElementById('legion-council-order-modal');
            order.classList.remove('hidden');
            const contentEl = order.querySelector('.legion-council-order-content');
            const content = contentEl.getBoundingClientRect();
            const rows = [...order.querySelectorAll('.legion-council-order-row')].map(x => x.getBoundingClientRect());
            const buttons = [...order.querySelectorAll('.legion-council-toggle button')].map(x => x.getBoundingClientRect());
            const footerEl = order.querySelector('.legion-council-order-footer');
            const footer = footerEl.getBoundingClientRect();
            const actionButtons = [...footerEl.querySelectorAll('button')].map(x => ({text:x.textContent.trim(), rect:x.getBoundingClientRect()}));
            return { innerWidth:window.innerWidth, mainVisible:!main.classList.contains('hidden'), orderVisible:!order.classList.contains('hidden'),
                footerOutside: footerEl.parentElement === order,
                content:{left:content.left,right:content.right,top:content.top,bottom:content.bottom,width:content.width,height:content.height,clientHeight:contentEl.clientHeight,scrollHeight:contentEl.scrollHeight,overflowY:getComputedStyle(contentEl).overflowY},
                rows:rows.map(r=>({top:r.top,bottom:r.bottom,width:r.width,height:r.height})), buttons:buttons.map(r=>({width:r.width,height:r.height})),
                footer:{top:footer.top,bottom:footer.bottom}, actionButtons:actionButtons.map(b=>({text:b.text,width:b.rect.width,height:b.rect.height})), text:contentEl.textContent };
        })()`, returnByValue: true
    });
    const orderMobile = result.result.value;
    assert.ok(orderMobile.mainVisible && orderMobile.orderVisible, '命令編集は評定を保持したまま別モーダルとして開く必要があります');
    assert.strictEqual(orderMobile.footerOutside, true, '命令画面の確定/戻るは他の標準モーダルと同じく内容枠の外側へ置く');
    assert.ok(orderMobile.content.left >= -1 && orderMobile.content.right <= orderMobile.innerWidth + 1, 'スマホ命令モーダルが横にはみ出しています');
    assert.ok(orderMobile.rows.every(r => r.height >= 70), 'スマホ命令項目が潰れています');
    assert.ok(orderMobile.buttons.every(b => b.height >= 40), 'スマホ命令ボタンが小さすぎます');
    assert.deepStrictEqual(orderMobile.actionButtons.map(b => b.text).sort(), ['戻る', '確定'], '命令画面は確定と戻るの2ボタンにします');
    assert.ok(orderMobile.actionButtons.every(b => b.height >= 36), 'スマホ命令画面の確定/戻るボタンが小さすぎます');
    assert.ok(orderMobile.actionButtons.every(b => b.width <= 128), `スマホ命令画面の確定/戻るボタンが横へ伸びすぎています (${orderMobile.actionButtons.map(b => b.width).join(', ')})`);
    assert.ok(orderMobile.footer.top - orderMobile.content.bottom >= 12, `スマホ命令画面の枠と外側ボタンの隙間が標準モーダルより狭すぎます (${orderMobile.footer.top - orderMobile.content.bottom})`);
    assert.ok(orderMobile.rows.length === 0 || orderMobile.footer.top - orderMobile.rows[orderMobile.rows.length - 1].bottom <= 60, 'スマホ命令画面の本文と外側ボタンが不自然に離れています');
    assert.ok(orderMobile.content.scrollHeight <= orderMobile.content.clientHeight + 4, `スマホ命令画面の内部内容が枠を超えています (${orderMobile.content.scrollHeight} > ${orderMobile.content.clientHeight})`);
    assert.strictEqual(orderMobile.content.overflowY, 'hidden', 'スマホ命令画面はスクロール領域にしてはいけません');
    assert.ok(!orderMobile.text.includes('※'), '命令画面に不要な※注意書きが残っています');
    assert.ok(!orderMobile.text.includes('「敵対」'), '敵対の表示に不要な鉤括弧が残っています');

    console.log('✓ 国主評定 固定16:9/9:16・非スクロール visual/layout regression');
    console.log('  PC 16:9／スマホ9:16の固定画面内に、評定一覧・命令画面ともスクロールなしで収まることを確認しました');
}


async function validateCommandAndInterviewStates(cdp) {
    const html = fixtureHtml('command_interview_states.html');
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    await cdp.call('Runtime.evaluate', {
        expression: `document.open();document.write(${JSON.stringify(html)});document.close();true`,
        returnByValue: true,
        awaitPromise: true
    });
    await new Promise(resolve => setTimeout(resolve, 80));

    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const normal = document.getElementById('cmd-normal');
            const active = document.getElementById('cmd-active');
            const normalStyle = getComputedStyle(normal);
            const activeStyle = getComputedStyle(active);
            const arrow = getComputedStyle(active, '::after');
            const content = document.getElementById('interview-session-content');
            const footer = document.getElementById('interview-session-footer');
            const inline = document.querySelector('.interview-choice-btn');
            const inlineBox = document.getElementById('interview-session-inline-actions').getBoundingClientRect();
            const interviewModal = document.getElementById('interview-modal');
            const conversation = document.getElementById('interview-session-dialog');
            const conversationRect = conversation.getBoundingClientRect();
            const modalRect = interviewModal.getBoundingClientRect();
            const nameRect = document.getElementById('interview-session-dialog-name').getBoundingClientRect();
            const hintRect = document.getElementById('interview-session-hint').getBoundingClientRect();
            const summaryRect = document.getElementById('interview-session-summary-panel').getBoundingClientRect();
            const r = content.getBoundingClientRect();
            const fr = footer.getBoundingClientRect();
            const cs = getComputedStyle(content);
            return {
                normalBg: normalStyle.backgroundImage,
                activeBg: activeStyle.backgroundImage,
                activeShadow: activeStyle.boxShadow,
                activeArrowTop: arrow.borderTopColor,
                activeArrowRight: arrow.borderRightColor,
                rect: {width:r.width,height:r.height,left:r.left,top:r.top,right:r.right,bottom:r.bottom},
                footer: {top:fr.top,bottom:fr.bottom,left:fr.left,right:fr.right},
                footerOutside: footer.parentElement === document.getElementById('interview-modal') && !content.contains(footer),
                standardInsideButtons: content.querySelectorAll('.btn-primary, .btn-secondary, .btn-danger').length,
                inlineUsesDedicatedChoiceButton: inline && inline.classList.contains('interview-choice-btn') && !inline.classList.contains('daimyo-detail-action-btn'),
                inlineButtons: [...document.querySelectorAll('.interview-choice-btn')].map(b => { const br=b.getBoundingClientRect(); return ({width:br.width,height:br.height,left:br.left,right:br.right,top:br.top,bottom:br.bottom,bg:getComputedStyle(b).backgroundImage}); }),
                inlineBox: {top:inlineBox.top,bottom:inlineBox.bottom},
                conversation: {top:conversationRect.top,bottom:conversationRect.bottom},
                modal: {top:modalRect.top,bottom:modalRect.bottom},
                name: {top:nameRect.top,bottom:nameRect.bottom,left:nameRect.left},
                hint: {top:hintRect.top,bottom:hintRect.bottom}, summary: {top:summaryRect.top,bottom:summaryRect.bottom},
                overflowY: cs.overflowY,
                scrollHeight: content.scrollHeight,
                clientHeight: content.clientHeight
            };
        })()`,
        returnByValue: true
    });
    const pc = result.result.value;
    assert.notStrictEqual(pc.activeBg, pc.normalBg, 'PCの選択中親コマンドは通常状態と背景を明確に変える');
    assert.ok(pc.activeShadow.includes('rgb(212, 175, 55)') || pc.activeShadow.includes('rgba(212, 175, 55'), 'PCの選択中親コマンドは金帯を持つ');
    assert.strictEqual(pc.activeArrowTop, 'rgb(255, 215, 90)', '選択中の階層矢印を金色にする');
    assert.strictEqual(pc.activeArrowRight, 'rgb(255, 215, 90)', '選択中の階層矢印を金色にする');
    assert.strictEqual(pc.overflowY, 'hidden', 'PC面談枠をスクロール領域にしない');
    assert.ok(pc.scrollHeight <= pc.clientHeight + 3, 'PC面談内容が枠をはみ出している');
    assert.strictEqual(pc.footerOutside, true, 'PC面談の戻る/決定系ボタンは内容枠の外へ置く');
    assert.strictEqual(pc.standardInsideButtons, 0, 'PC面談の内容枠内に標準決定/キャンセルボタンを置かない');
    assert.strictEqual(pc.inlineUsesDedicatedChoiceButton, true, 'PC面談の会話選択肢は詳細画面ボタンを流用せず専用ボタンを使う');
    assert.strictEqual(pc.inlineButtons.length, 4, 'PC面談メニューは4選択肢を2×2で描画する');
    assert.ok(pc.inlineButtons.every(b => b.width >= 240 && b.height >= 38), 'PC面談の選択肢は戻るボタンに負けない十分な大きさを持つ');
    assert.ok(pc.inlineButtons.every(b => b.bg && b.bg !== 'none'), 'PC面談の選択肢は不透明な専用背景を持つ');
    assert.ok(pc.inlineButtons.every(b => b.bg.includes('rgb(88, 105, 121)')), 'PC面談の選択肢は緑の情報枠と分離した藍鉄系を使う');
    assert.ok(Math.abs(pc.inlineButtons[0].top - pc.inlineButtons[1].top) <= 1, 'PC面談の1・2個目は同じ上段へ置く');
    assert.ok(Math.abs(pc.inlineButtons[0].left - pc.inlineButtons[2].left) <= 1 && pc.inlineButtons[2].top > pc.inlineButtons[0].bottom, 'PC面談の3個目は2段目左へ置く');
    assert.ok(Math.abs(pc.inlineButtons[1].left - pc.inlineButtons[3].left) <= 1 && Math.abs(pc.inlineButtons[2].top - pc.inlineButtons[3].top) <= 1, 'PC面談の4個目は2段目右へ置き2×2にする');
    assert.ok(pc.inlineButtons[0].top >= pc.inlineBox.top + 1 && pc.inlineButtons[2].bottom <= pc.inlineBox.bottom - 1, 'PC面談の上下段ボタン枠を操作帯内で見切らせない');
    assert.ok(pc.rect.width >= 1000, `PC会話開始時も上部情報ウインドウの横幅を維持する (${pc.rect.width})`);
    assert.ok(pc.hint.bottom < pc.summary.top, 'PC面談の案内文が情報枠へかぶらない');
    assert.ok(pc.inlineBox.bottom <= pc.footer.top + 1, 'PC面談は選択肢の下に戻るボタンを置く');
    assert.ok(pc.footer.bottom < pc.conversation.top, 'PC面談の戻るボタンは下段会話より上へ置く');
    assert.ok(pc.conversation.top - pc.footer.bottom >= 10, `PC面談は戻るボタンと会話の間に余白を取る (${pc.conversation.top - pc.footer.bottom})`);
    assert.ok(pc.name.top < pc.conversation.top && pc.name.bottom > pc.conversation.top, 'PC面談の人物名は通常会話と同じく会話枠上辺へ重ねる');
    assert.ok(pc.modal.bottom - pc.conversation.bottom >= 19 && pc.modal.bottom - pc.conversation.bottom <= 21, `PC面談の会話枠は通常会話と同じく画面下端20px基準 (${pc.modal.bottom - pc.conversation.bottom})`);
    const pcUpperCenter = (pc.modal.top + pc.inlineBox.top) / 2;
    const pcContentCenter = (pc.rect.top + pc.rect.bottom) / 2;
    assert.ok(Math.abs(pcContentCenter - pcUpperCenter) <= 18, `PC面談の情報ウインドウは上側空間の中央付近に置く (${pcContentCenter} / ${pcUpperCenter})`);

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
    await cdp.call('Runtime.evaluate', {
        expression: `document.body.classList.remove('is-pc'); const g=document.getElementById('game-screen'); g.style.width='360px';g.style.height='640px';true`,
        returnByValue: true
    });
    await new Promise(resolve => setTimeout(resolve, 80));
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const interviewModal = document.getElementById('interview-modal');
            const content = document.getElementById('interview-session-content');
            const footer = document.getElementById('interview-session-footer');
            const modalRect = interviewModal.getBoundingClientRect();
            const r = content.getBoundingClientRect();
            const fr = footer.getBoundingClientRect();
            const cs = getComputedStyle(content);
            const actionBox = document.getElementById('interview-session-inline-actions').getBoundingClientRect();
            const action = document.querySelector('.interview-choice-btn').getBoundingClientRect();
            const actionButtons = [...document.querySelectorAll('.interview-choice-btn')].map(b => { const br=b.getBoundingClientRect(); return ({left:br.left,top:br.top,bottom:br.bottom}); });
            const conversation = document.getElementById('interview-session-dialog').getBoundingClientRect();
            const name = document.getElementById('interview-session-dialog-name').getBoundingClientRect();
            const message = document.getElementById('interview-session-dialog-message').getBoundingClientRect();
            const hint = document.getElementById('interview-session-hint').getBoundingClientRect();
            const summary = document.getElementById('interview-session-summary-panel').getBoundingClientRect();
            const footerButton = footer.querySelector('button').getBoundingClientRect();
            const metaAlign = getComputedStyle(document.querySelector('.interview-session-meta-row')).textAlign;
            return {
                innerWidth: 360, innerHeight: 640,
                modal:{top:modalRect.top,bottom:modalRect.bottom},
                rect:{width:r.width,height:r.height,left:r.left,top:r.top,right:r.right,bottom:r.bottom},
                footer:{top:fr.top,bottom:fr.bottom,left:fr.left,right:fr.right},
                footerOutside:footer.parentElement === document.getElementById('interview-modal') && !content.contains(footer),
                standardInsideButtons:content.querySelectorAll('.btn-primary, .btn-secondary, .btn-danger').length,
                overflowY:cs.overflowY,
                scrollHeight:content.scrollHeight,
                clientHeight:content.clientHeight,
                actionHeight:action.height,
                actionButtons,
                actionTop:actionBox.top, actionBottom:actionBox.bottom,
                conversationTop:conversation.top, conversationBottom:conversation.bottom,
                nameTop:name.top, nameBottom:name.bottom,
                messageTop:message.top, metaAlign,
                hintBottom:hint.bottom, summaryTop:summary.top,
                footerButtonHeight:footerButton.height
            };
        })()`,
        returnByValue: true
    });
    const mobile = result.result.value;
    assert.ok(mobile.rect.left >= -1 && mobile.rect.right <= mobile.innerWidth + 1, 'スマホ面談枠が横にはみ出している');
    assert.ok(mobile.rect.top >= -1 && mobile.rect.bottom <= mobile.innerHeight + 1, 'スマホ面談枠が縦にはみ出している');
    assert.strictEqual(mobile.overflowY, 'hidden', 'スマホ面談枠をスクロール領域にしない');
    assert.ok(mobile.scrollHeight <= mobile.clientHeight + 3, 'スマホ面談内容が枠をはみ出している');
    assert.ok(mobile.actionHeight >= 27, 'スマホ面談内操作ボタンが小さすぎる');
    assert.ok(Math.abs(mobile.actionButtons[0].top - mobile.actionButtons[1].top) <= 1, 'スマホ面談の1・2個目も同じ上段へ置く');
    assert.ok(Math.abs(mobile.actionButtons[0].left - mobile.actionButtons[2].left) <= 1 && mobile.actionButtons[2].top > mobile.actionButtons[0].bottom, 'スマホ面談の3個目は2段目左へ置く');
    assert.ok(Math.abs(mobile.actionButtons[1].left - mobile.actionButtons[3].left) <= 1 && Math.abs(mobile.actionButtons[2].top - mobile.actionButtons[3].top) <= 1, 'スマホ面談の4個目は2段目右へ置き2×2にする');
    assert.ok(mobile.hintBottom < mobile.summaryTop, 'スマホ面談の「話したい内容」案内が情報枠へかぶらない');
    assert.ok(mobile.actionBottom <= mobile.footer.top + 1, 'スマホ面談は選択肢の下に戻るボタンを置く');
    assert.ok(mobile.footer.bottom < mobile.conversationTop, 'スマホ面談の戻るボタンは下段会話より上へ置く');
    assert.ok(mobile.conversationTop - mobile.footer.bottom >= 10, `スマホ面談は戻るボタンと会話の間に余白を取る (${mobile.conversationTop - mobile.footer.bottom})`);
    assert.ok(mobile.nameTop < mobile.conversationTop && mobile.nameBottom > mobile.conversationTop, 'スマホ面談の人物名は会話枠上辺へ重ねる');
    assert.ok(mobile.actionBottom <= mobile.messageTop + 1, '面談の会話選択肢は会話本文より上に置く');
    assert.ok(mobile.modal.bottom - mobile.conversationBottom >= 19 && mobile.modal.bottom - mobile.conversationBottom <= 21, `スマホ面談の会話枠は通常会話と同じく画面下端20px基準 (${mobile.modal.bottom - mobile.conversationBottom})`);
    assert.strictEqual(mobile.metaAlign, 'left', '面談相手の所在・身分・年齢は左揃えにする');
    assert.strictEqual(mobile.footerOutside, true, 'スマホ面談の戻る/決定系ボタンは内容枠の外へ置く');
    assert.strictEqual(mobile.standardInsideButtons, 0, 'スマホ面談の内容枠内に標準決定/キャンセルボタンを置かない');
    const mobileUpperCenter = (mobile.modal.top + mobile.actionTop) / 2;
    const mobileContentCenter = (mobile.rect.top + mobile.rect.bottom) / 2;
    assert.ok(Math.abs(mobileContentCenter - mobileUpperCenter) <= 18, `スマホ面談の情報ウインドウは上側空間の中央付近に置く (${mobileContentCenter} / ${mobileUpperCenter})`);
    assert.ok(mobile.footer.bottom <= mobile.innerHeight + 1, 'スマホ面談の外側ボタンが9:16画面からはみ出している');
    assert.ok(mobile.footerButtonHeight >= 36, 'スマホ面談の外側ボタンが小さすぎる');

    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const content = document.getElementById('interview-session-content');
            const footer = document.getElementById('interview-session-footer');
            const inline = document.getElementById('interview-session-inline-actions');
            const dialog = document.getElementById('interview-session-dialog');
            const before = {contentTop:content.getBoundingClientRect().top, contentHeight:content.getBoundingClientRect().height, dialogTop:dialog.getBoundingClientRect().top};
            inline.classList.add('hidden');
            footer.classList.add('hidden');
            const after = {contentTop:content.getBoundingClientRect().top, contentHeight:content.getBoundingClientRect().height, dialogTop:dialog.getBoundingClientRect().top, footerDisplay:getComputedStyle(footer).display, footerVisibility:getComputedStyle(footer).visibility};
            return {before, after};
        })()`,
        returnByValue: true
    });
    const fixedConversation = result.result.value;
    assert.ok(Math.abs(fixedConversation.before.contentTop - fixedConversation.after.contentTop) < 1, '選択肢/外側ボタンの有無で面談枠を上下移動させない');
    assert.ok(Math.abs(fixedConversation.before.contentHeight - fixedConversation.after.contentHeight) < 1, '選択肢/外側ボタンの有無で面談枠の高さを変えない');
    assert.ok(Math.abs(fixedConversation.before.dialogTop - fixedConversation.after.dialogTop) < 1, '選択肢の有無で下段会話を上下移動させない');
    assert.strictEqual(fixedConversation.after.footerDisplay, 'flex', '面談外側フッターは非表示時も予約領域を維持する');
    assert.strictEqual(fixedConversation.after.footerVisibility, 'hidden', '面談外側フッターは予約時に見えない');

    // 最も狭いスマホ9:16で、初回の面談相手選択14人（2列×7行）がスクロールなしで収まるか確認する。
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const content = document.getElementById('interview-session-content');
            document.getElementById('interview-modal').classList.remove('interview-conversation-mode');
            content.classList.add('speaker-hidden');
            content.classList.remove('interview-conversation-active');
            document.getElementById('interview-session-summary-panel').classList.add('hidden');
            document.getElementById('interview-session-inline-actions').classList.add('hidden');
            document.getElementById('interview-session-dialog').classList.add('hidden');
            const pager = document.getElementById('interview-session-pager');
            pager.classList.remove('hidden');
            pager.innerHTML = '<button class=\"daimyo-detail-action-btn\">前へ</button><span class=\"interview-session-page-label\">1 / 3</span><button class=\"daimyo-detail-action-btn\">次へ</button>';
            const body = document.getElementById('interview-session-body');
            body.className = 'interview-session-body interview-session-list-view interviewer-list-view';
            body.innerHTML = '<div class=\"interview-session-list-tools\"><input class=\"interview-session-search\" placeholder=\"名前で探す\"><select class=\"interview-session-sort-select\"><option>身分</option></select><button class=\"daimyo-detail-action-btn interview-session-sort-direction\">降順</button><span class=\"interview-session-list-count\">32人</span></div><div class=\"interview-session-person-grid\">' + Array.from({length:14},(_,i)=>'<button class=\"interview-session-person\"><span class=\"interview-session-person-face\"></span><span class=\"interview-session-person-text\"><span class=\"interview-session-person-name\">武将'+(i+1)+'</span><span class=\"interview-session-person-rank\">武将</span></span></button>').join('') + '</div>';
            const cr = content.getBoundingClientRect();
            const br = body.getBoundingClientRect();
            const gr = body.querySelector('.interview-session-person-grid').getBoundingClientRect();
            const tr = body.querySelector('.interview-session-list-tools').getBoundingClientRect();
            return {
                contentScroll: content.scrollHeight, contentClient: content.clientHeight,
                bodyScroll: body.scrollHeight, bodyClient: body.clientHeight,
                contentBottom: cr.bottom, bodyBottom: br.bottom, gridBottom: gr.bottom, toolsHeight: tr.height,
                firstHeight: body.querySelector('.interview-session-person')?.getBoundingClientRect().height || 0,
                headerBottom: document.querySelector('.interview-session-header').getBoundingClientRect().bottom, toolsTop: tr.top,
                sortWritingMode: getComputedStyle(body.querySelector('.interview-session-sort-direction')).writingMode,
                sortWhiteSpace: getComputedStyle(body.querySelector('.interview-session-sort-direction')).whiteSpace,
                overflowY: getComputedStyle(body).overflowY, width: cr.width, left: cr.left, right: cr.right
            };
        })()`,
        returnByValue: true
    });
    const mobileList = result.result.value;
    assert.ok(mobileList.width >= 346 && mobileList.left >= 5 && mobileList.right <= 355, `スマホ武将選択は9:16論理画面の左右を広く使う (${mobileList.width}, ${mobileList.left}-${mobileList.right})`);
    assert.strictEqual(mobileList.overflowY, 'hidden', 'スマホ面談一覧をスクロール領域にしない');
    assert.ok(mobileList.contentScroll <= mobileList.contentClient + 3, '検索・ソート付きスマホ面談一覧が内容枠をはみ出している');
    assert.ok(mobileList.bodyScroll <= mobileList.bodyClient + 3, '検索・ソート付きスマホ武将一覧が内部ではみ出している');
    assert.ok(mobileList.gridBottom <= mobileList.bodyBottom + 1, 'スマホ面談の初回14人（7行）武将カードが一覧領域からはみ出している');
    assert.ok(mobileList.toolsHeight >= 28, 'スマホ面談の検索・ソート帯が潰れている');
    assert.ok(mobileList.headerBottom <= mobileList.toolsTop - 2, `スマホ面談の案内文と検索帯が重なっている (${mobileList.headerBottom}/${mobileList.toolsTop})`);
    assert.strictEqual(mobileList.sortWritingMode, 'horizontal-tb', 'スマホ面談の昇順/降順は横書きに固定する');
    assert.strictEqual(mobileList.sortWhiteSpace, 'nowrap', 'スマホ面談の昇順/降順を途中改行しない');

    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const content = document.getElementById('interview-session-content');
            content.classList.remove('speaker-hidden');
            document.getElementById('interview-session-summary-panel').classList.remove('hidden');
            const body = document.getElementById('interview-session-body');
            body.className = 'interview-session-body interview-session-list-view target-list-view';
            body.innerHTML = '<div class="interview-session-list-tools"><input class="interview-session-search" placeholder="名前で探す"><select class="interview-session-sort-select"><option>身分</option></select><button class="daimyo-detail-action-btn interview-session-sort-direction">降順</button><span class="interview-session-list-count">24人</span></div><div class="interview-session-person-grid">' + Array.from({length:10},(_,i)=>'<button class="interview-session-person"><span class="interview-session-person-face"></span><span class="interview-session-person-text"><span class="interview-session-person-name">武将'+(i+1)+'</span><span class="interview-session-person-rank">武将</span></span></button>').join('') + '</div>';
            const br = body.getBoundingClientRect();
            const gr = body.querySelector('.interview-session-person-grid').getBoundingClientRect();
            const cards = Array.from(body.querySelectorAll('.interview-session-person'));
            const first = cards[0] ? cards[0].getBoundingClientRect() : null;
            const last = cards[cards.length - 1] ? cards[cards.length - 1].getBoundingClientRect() : null;
            return {
                bodyScroll:body.scrollHeight, bodyClient:body.clientHeight, bodyBottom:br.bottom, gridBottom:gr.bottom,
                firstHeight:first ? first.height : 0, lastBottom:last ? last.bottom : 0, remaining:last ? br.bottom - last.bottom : 0,
                summaryHeight: document.getElementById('interview-session-summary-panel').getBoundingClientRect().height
            };
        })()`,
        returnByValue: true
    });
    const mobileTargetList = result.result.value;
    assert.ok(mobileTargetList.bodyScroll <= mobileTargetList.bodyClient + 3, 'スマホの他者選択10人一覧が内部ではみ出している');
    assert.ok(mobileTargetList.gridBottom <= mobileTargetList.bodyBottom + 1, 'スマホの他者選択10人カードを一覧下端に収める');
    assert.ok(mobileTargetList.lastBottom <= mobileTargetList.bodyBottom + 1, 'スマホの他者選択5行目が一覧下端からはみ出している');
    assert.ok(mobileTargetList.firstHeight >= 40, 'スマホの他者選択カードが5行化で潰れすぎている');
    assert.ok(mobileTargetList.summaryHeight >= mobileList.firstHeight * 1.8 && mobileTargetList.summaryHeight <= mobileList.firstHeight * 2.3, `スマホ他者選択の情報欄は通常カード約2行分を使う (${mobileTargetList.summaryHeight}/${mobileList.firstHeight})`);

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.body.classList.add('is-pc');
            const g=document.getElementById('game-screen'); g.style.width='1280px'; g.style.height='720px';
            const content = document.getElementById('interview-session-content');
            content.classList.add('speaker-hidden');
            document.getElementById('interview-session-summary-panel').classList.add('hidden');
            const body = document.getElementById('interview-session-body');
            body.className = 'interview-session-body interview-session-list-view interviewer-list-view';
            body.innerHTML = '<div class="interview-session-list-tools"><input class="interview-session-search" placeholder="名前で探す"><select class="interview-session-sort-select"><option>身分</option></select><button class="daimyo-detail-action-btn interview-session-sort-direction">降順</button><span class="interview-session-list-count">30人</span></div><div class="interview-session-person-grid">' + Array.from({length:20},(_,i)=>'<button class="interview-session-person"><span class="interview-session-person-face"></span><span class="interview-session-person-text"><span class="interview-session-person-name">武将'+(i+1)+'</span><span class="interview-session-person-rank">武将</span></span></button>').join('') + '</div>';
            const cr=content.getBoundingClientRect(), br=body.getBoundingClientRect(), gr=body.querySelector('.interview-session-person-grid').getBoundingClientRect();
            const cards=[...body.querySelectorAll('.interview-session-person')].map(el=>el.getBoundingClientRect()); return {contentScroll:content.scrollHeight,contentClient:content.clientHeight,bodyScroll:body.scrollHeight,bodyClient:body.clientHeight,bodyBottom:br.bottom,gridBottom:gr.bottom,contentBottom:cr.bottom,contentWidth:cr.width, firstWidth:cards[0]?.width||0, fifthTop:cards[4]?.top||0, firstTop:cards[0]?.top||0};
        })()`,
        returnByValue: true
    });
    const pcList = result.result.value;
    assert.ok(pcList.contentScroll <= pcList.contentClient + 3, 'PC面談20人（4列×5行）一覧が内容枠をはみ出している');
    assert.ok(pcList.bodyScroll <= pcList.bodyClient + 3, 'PC面談20人一覧が内部ではみ出している');
    assert.ok(pcList.gridBottom <= pcList.bodyBottom + 1, 'PC面談20人カードを一覧下端に収める');
    assert.ok(Math.abs(pcList.contentWidth - pc.rect.width) <= 1, `PC面談の武将選択時と個別会話時で上部枠幅を統一する (${pcList.contentWidth}/${pc.rect.width})`);
    assert.ok(pcList.fifthTop > pcList.firstTop + 10, 'PC通常面談一覧は4列で折り返す');

    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const content=document.getElementById('interview-session-content');
            content.classList.remove('speaker-hidden');
            const summary=document.getElementById('interview-session-summary-panel'); summary.classList.remove('hidden');
            const body=document.getElementById('interview-session-body');
            body.className='interview-session-body interview-session-list-view target-list-view';
            body.innerHTML='<div class="interview-session-list-tools"><input class="interview-session-search"><select class="interview-session-sort-select"><option>身分</option></select><button class="daimyo-detail-action-btn interview-session-sort-direction">降順</button><span class="interview-session-list-count">30人</span></div><div class="interview-session-person-grid">'+Array.from({length:15},(_,i)=>'<button class="interview-session-person"><span class="interview-session-person-face"></span><span class="interview-session-person-text"><span class="interview-session-person-name">武将'+(i+1)+'</span><span class="interview-session-person-rank">武将</span></span></button>').join('')+'</div>';
            const sr=summary.getBoundingClientRect(), cards=[...body.querySelectorAll('.interview-session-person')].map(el=>el.getBoundingClientRect());
            const stage=document.querySelector('.interview-session-stage').getBoundingClientRect();
            return {summaryWidth:sr.width, firstWidth:cards[0]?.width||0, firstLeft:cards[0]?.left||0, stageLeft:stage.left, fourthTop:cards[3]?.top||0, firstTop:cards[0]?.top||0};
        })()`, returnByValue:true
    });
    const pcTarget=result.result.value;
    assert.ok(Math.abs(pcTarget.summaryWidth - pcTarget.firstWidth) <= 12, `PC他者選択の左情報列と候補カード列幅を揃える (${pcTarget.summaryWidth}/${pcTarget.firstWidth})`);
    assert.ok(Math.abs(pcTarget.firstLeft - pcTarget.stageLeft) <= 1, 'PC他者選択は左情報1列の右隣から候補を開始する');
    assert.ok(pcTarget.fourthTop > pcTarget.firstTop + 10, 'PC他者選択は右側3列で折り返す');

    console.log('✓ PC入れ子コマンド選択状態・面談下端会話・中央情報枠・スマホ全幅一覧 visual regression');
}

async function validateFloatingStatusLayout(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><div id="map-wrapper"><div id="map-floating-status"><div id="mobile-floating-info"><div class="floating-time">1560年 5月</div></div><div id="mobile-floating-market"><div class="floating-market">浪人 12人</div><div class="floating-market">米相場＝2.0</div></div></div></div></body></html>`;

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.add('is-pc');
            const map = document.getElementById('map-wrapper');
            map.style.position='relative'; map.style.width='1280px'; map.style.height='720px';
            const boxes=[...document.querySelectorAll('.floating-time,.floating-market')].map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,text:el.textContent};});
            const group=document.getElementById('map-floating-status').getBoundingClientRect();
            const mr=map.getBoundingClientRect();
            return {boxes, group:{left:group.left,right:group.right,top:group.top}, map:{left:mr.left,right:mr.right,top:mr.top}};
        })()`,
        returnByValue: true,
        awaitPromise: true
    });
    const pc = result.result.value;
    assert.strictEqual(pc.boxes.length, 3, 'PC上部表示は年月・浪人・米相場の3項目');
    approx(pc.boxes[1].left - pc.boxes[0].right, 15, 0.6, 'PC 年月↔浪人 gap');
    approx(pc.boxes[2].left - pc.boxes[1].right, 15, 0.6, 'PC 浪人↔米相場 gap');
    approx(pc.map.right - pc.group.right, 30, 0.6, 'PC 上部情報グループの右余白');
    assert.ok(pc.boxes[0].right < pc.boxes[1].left && pc.boxes[1].right < pc.boxes[2].left, 'PC上部3項目が重ならない');

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.body.classList.remove('is-pc');
            const map=document.getElementById('map-wrapper'); map.style.width='360px'; map.style.height='640px';
            const info=document.getElementById('mobile-floating-info').getBoundingClientRect();
            const market=document.getElementById('mobile-floating-market').getBoundingClientRect();
            const mr=map.getBoundingClientRect();
            return {info:{left:info.left,bottom:info.bottom},market:{top:market.top,right:market.right},map:{left:mr.left,right:mr.right,top:mr.top,bottom:mr.bottom}};
        })()`,
        returnByValue: true
    });
    const mobile = result.result.value;
    approx(mobile.info.left - mobile.map.left, 10, 0.6, 'スマホ年月の左余白を維持');
    approx(mobile.map.bottom - mobile.info.bottom, 20, 0.6, 'スマホ年月の下余白を維持');
    approx(mobile.market.top - mobile.map.top, 10, 0.6, 'スマホ浪人・相場の上余白を維持');
    approx(mobile.map.right - mobile.market.right, 10, 0.6, 'スマホ浪人・相場の右余白を維持');
    console.log('✓ PC上部年月・浪人・米相場 flex-gap / スマホ配置維持 visual regression');
}

async function validateEndingAndWatchStates(cdp) {
    const html = fixtureHtml('ending_watch_states.html');
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await cdp.call('Runtime.evaluate', {
        expression: `document.open();document.write(${JSON.stringify(html)});document.close();true`,
        returnByValue: true,
        awaitPromise: true
    });
    await new Promise(resolve => setTimeout(resolve, 80));

    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const screen = document.getElementById('game-screen').getBoundingClientRect();
            const notice = document.getElementById('watch-return-reserved-notice').getBoundingClientRect();
            const ending = getComputedStyle(document.getElementById('ending-screen'));
            const btn = document.getElementById('under-button').getBoundingClientRect();
            return {screen:{top:screen.top,bottom:screen.bottom,left:screen.left,right:screen.right},notice:{top:notice.top,bottom:notice.bottom,left:notice.left,right:notice.right},pointerEvents:ending.pointerEvents,btn:{x:(btn.left+btn.right)/2,y:(btn.top+btn.bottom)/2}};
        })()`,
        returnByValue: true
    });
    const state = result.result.value;
    assert.ok(state.notice.top >= state.screen.top && state.notice.bottom <= state.screen.bottom, '観戦帰還予約は黒帯ではなくgame-screen内に収める');
    assert.ok(state.notice.left >= state.screen.left && state.notice.right <= state.screen.right, '観戦帰還予約はgame-screen横幅からはみ出さない');
    assert.strictEqual(state.pointerEvents, 'auto', '透明な暗転開始直後でもending-screenが入力を捕捉する');

    await cdp.call('Input.dispatchMouseEvent', { type:'mousePressed', x:state.btn.x, y:state.btn.y, button:'left', clickCount:1 });
    await cdp.call('Input.dispatchMouseEvent', { type:'mouseReleased', x:state.btn.x, y:state.btn.y, button:'left', clickCount:1 });
    await new Promise(resolve => setTimeout(resolve, 30));
    result = await cdp.call('Runtime.evaluate', { expression:'window.__underClicks', returnByValue:true });
    assert.strictEqual(result.result.value, 0, '暗転レイヤーが透明な開始フレームでも背面ボタンを押せてはいけない');
    console.log('✓ game-over input guard / watch-return logical-screen visual regression');
}


async function validateWatchReturnNoticeLayer(cdp) {
    const html = fixtureHtml('dialog_confirm.html');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const gameSource = fs.readFileSync(path.join(ROOT, 'js', 'game.js'), 'utf8').split('function initializeGameApp()')[0];
    for (const [width,height,pc] of [[1280,720,true],[360,640,false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:!pc});
        const init = await cdp.call('Runtime.evaluate',{expression:`(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});
            const screen=document.getElementById('game-screen');screen.style.cssText='position:absolute;inset:0;background:#314c35';
            const dialog=document.getElementById('dialog-modal');dialog.classList.add('hidden');dialog.classList.remove('event-choices-active');dialog.querySelector('.modal-footer').classList.add('hidden');
            document.getElementById('dialog-message').textContent='大名が独立を宣言しました。';
            for(const [id,classes] of [['modal-handoff-backdrop','hidden'],['war-result-modal','modal hidden'],['cutin-overlay','cutin-overlay hidden'],['ending-screen','hidden'],['global-loading-screen','hidden']]) {const el=document.createElement('div');el.id=id;el.className=classes;screen.appendChild(el);}
            const UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
            const Game=(new Function(${JSON.stringify(gameSource+'\nreturn GameManager;')}))();
            const game=Object.create(Game.prototype);const ui=Object.create(UI.prototype);game.ui=ui;ui.game=game;game.isWatchMode=true;game.writeSystemDiagnostic=()=>{};
            window.__watchTest={game,ui,dialog,screen};
            if(!game.requestWatchReturn())throw Error('予約できない');
            const notice=document.getElementById('watch-return-reserved-notice');
            window.__watchVisible=()=>getComputedStyle(notice).visibility==='visible'&&getComputedStyle(notice).display!=='none';
            const initial=window.__watchVisible();const rect=notice.getBoundingClientRect();dialog.classList.remove('hidden');
            return {initial,visible:window.__watchVisible(),overlap:rect.bottom>dialog.querySelector('.modal-content').getBoundingClientRect().top};
        })()`,returnByValue:true});
        if(init.exceptionDetails)throw Error(JSON.stringify(init.exceptionDetails));
        const data=init.result.value;
        if(process.env.WATCH_PREVIEW_DIR){const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});fs.writeFileSync(path.join(process.env.WATCH_PREVIEW_DIR,`event_${pc?'PC':'SP'}.png`),Buffer.from(shot.data,'base64'));}
        const result=await cdp.call('Runtime.evaluate',{expression:`(() => {
            const {game,ui,dialog,screen}=window.__watchTest;const visible=window.__watchVisible;
            const notice=document.getElementById('watch-return-reserved-notice');const states=[];
            const record=label=>states.push([label,visible(),game._watchReturnRequested,notice.isConnected]);
            record('event');dialog.classList.add('event-choices-active');dialog.querySelector('.modal-footer').classList.remove('hidden');record('choices');
            const backdrop=document.getElementById('modal-handoff-backdrop');backdrop.classList.remove('hidden');dialog.classList.add('hidden');record('handoff');
            dialog.classList.remove('hidden');backdrop.classList.add('hidden');record('next dialogue');
            dialog.classList.add('hidden');record('map');
            for(const id of ['war-result-modal','cutin-overlay','ending-screen','global-loading-screen']) {const el=document.getElementById(id);el.classList.remove('hidden');record(id);el.classList.add('hidden');record('map');}
            const disaster=document.createElement('div');disaster.className='event-map-overlay';document.body.appendChild(disaster);record('disaster');disaster.remove();record('map');
            game._resetWatchReturnState();dialog.classList.remove('hidden');const accepted=game.requestWatchReturn();const next=document.getElementById('watch-return-reserved-notice');const during=getComputedStyle(next).visibility==='visible';const duplicate=game.requestWatchReturn();dialog.classList.add('hidden');const after=getComputedStyle(next).visibility==='visible';game._resetWatchReturnState();
            return {states,accepted,during,duplicate,after,cleared:!document.getElementById('watch-return-reserved-notice')&&!game._watchReturnRequested};
        })()`,returnByValue:true});
        if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));
        const r=result.result.value;console.log('  watch notice '+(pc?'PC':'SP')+' '+JSON.stringify({data,...r}));
        assert.ok(data.initial&&data.overlap&&!data.visible,JSON.stringify(data));
        for(const [label,shown,reserved,connected] of r.states){assert.strictEqual(shown,label==='map',label);assert.ok(reserved&&connected,label+' reservation preserved');}
        assert.ok(r.accepted&&!r.during&&!r.duplicate&&r.after&&r.cleared,JSON.stringify(r));
    }
    console.log('✓ 観戦終了予約の会話・暗幕・戦況・災害表示との共存と復帰 (PC/SP)');
}

async function validateGuideLayout(cdp) {
    const html = fixtureHtml('guide.html');
    const loadAt = async (width, height, mobile, isPc) => {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${isPc});
                const screen = document.getElementById('game-screen');
                const windowW = ${width}, windowH = ${height};
                let canvasW, canvasH, scale;
                if (${isPc}) {
                    canvasW = 1280; canvasH = 720; scale = Math.min(windowW / canvasW, windowH / canvasH);
                } else {
                    const targetRatio = 9 / 16, currentRatio = windowW / windowH;
                    let finalW, finalH;
                    if (currentRatio > targetRatio) { finalH = windowH; finalW = windowH * targetRatio; }
                    else { finalW = windowW; finalH = windowW / targetRatio; }
                    const minMobileWidth = 360;
                    canvasW = finalW; canvasH = finalH; scale = 1;
                    if (finalW < minMobileWidth) { canvasW = minMobileWidth; canvasH = minMobileWidth / targetRatio; scale = finalW / minMobileWidth; }
                }
                screen.style.width = canvasW + 'px'; screen.style.height = canvasH + 'px';
                screen.style.position = 'absolute'; screen.style.left = ((windowW - canvasW * scale) / 2) + 'px';
                screen.style.top = ((windowH - canvasH * scale) / 2) + 'px'; screen.style.transformOrigin = 'top left';
                screen.style.transform = Math.abs(scale - 1) < 0.000001 ? 'none' : 'scale(' + scale + ')'; screen.style.overflow = 'hidden';
                return true;
            })()`, returnByValue: true, awaitPromise: true
        });
        await new Promise(resolve => setTimeout(resolve, 80));
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                const screen = document.getElementById('game-screen').getBoundingClientRect();
                const contentEl = document.querySelector('.guide-content');
                const content = contentEl.getBoundingClientRect();
                const nav = document.querySelector('.guide-nav');
                const article = document.querySelector('.guide-article');
                const lead = document.querySelector('.guide-article-lead');
                const commandList = document.querySelector('.guide-command-list');
                const commandTopBefore = commandList.getBoundingClientRect().top;
                const firstOverview = document.querySelector('.guide-article-body .guide-section p');
                if (firstOverview) firstOverview.textContent += ' 追加の説明は本文側へ入るため、見出し下の項目一覧位置には影響しません。';
                const commandTopAfter = commandList.getBoundingClientRect().top;

                const guideLayoutRect = document.querySelector('.guide-layout').getBoundingClientRect();
                const guideFooter = document.querySelector('#guide-modal .modal-footer');
                const guideClose = guideFooter.querySelector('.btn-secondary').getBoundingClientRect();
                const guideGap = guideClose.top - guideLayoutRect.bottom;

                document.getElementById('guide-modal').classList.add('hidden');
                const scenarioModal = document.getElementById('scenario-modal');
                scenarioModal.classList.remove('hidden');
                const scenarioDesc = document.getElementById('scenario-desc-box');
                scenarioDesc.style.display = 'flex';
                const scenarioContentEl = scenarioModal.querySelector('.start-content');
                const scenarioListEl = document.getElementById('scenario-list');
                const scenarioFooter = scenarioModal.querySelector('.modal-footer');

                const captureScenarioLayout = () => {
                    const scenarioContent = scenarioContentEl.getBoundingClientRect();
                    const scenarioListRect = scenarioListEl.getBoundingClientRect();
                    const scenarioDescRect = scenarioDesc.getBoundingClientRect();
                    const scenarioClose = scenarioFooter.querySelector('.btn-secondary').getBoundingClientRect();
                    const scenarioMainBottom = Math.max(scenarioListRect.bottom, scenarioDescRect.bottom);
                    const cards = [...scenarioListEl.querySelectorAll('.clan-btn')].map(el => {
                        const r = el.getBoundingClientRect();
                        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};
                    });
                    return {
                        gap: scenarioClose.top - scenarioMainBottom,
                        content:{left:scenarioContent.left,top:scenarioContent.top,right:scenarioContent.right,bottom:scenarioContent.bottom,clientHeight:scenarioContentEl.clientHeight,scrollHeight:scenarioContentEl.scrollHeight},
                        list:{clientHeight:scenarioListEl.clientHeight,scrollHeight:scenarioListEl.scrollHeight,clientWidth:scenarioListEl.clientWidth,scrollWidth:scenarioListEl.scrollWidth},
                        cards
                    };
                };

                const scenarioMany = captureScenarioLayout();

                // 4件以下の従来密度も同じfixtureで再確認する。
                [...scenarioListEl.children].slice(4).forEach(el => el.remove());
                scenarioContentEl.classList.remove('scenario-layout-many');
                scenarioListEl.classList.remove('scenario-list-many');
                const scenarioFew = captureScenarioLayout();

                return {
                    screen:{left:screen.left,top:screen.top,right:screen.right,bottom:screen.bottom},
                    content:{left:content.left,top:content.top,right:content.right,bottom:content.bottom,clientHeight:contentEl.clientHeight,scrollHeight:contentEl.scrollHeight},
                    nav:{clientHeight:nav.clientHeight,scrollHeight:nav.scrollHeight},
                    article:{clientHeight:article.clientHeight,scrollHeight:article.scrollHeight},
                    leadExists: !!lead, commandTopBefore, commandTopAfter,
                    guideGap, scenarioMany, scenarioFew
                };
            })()`, returnByValue: true
        });
        return result.result.value;
    };

    for (const cfg of [
        { width: 1280, height: 720, mobile: false, isPc: true, label: 'PC' },
        { width: 390, height: 844, mobile: true, isPc: false, label: 'mobile' },
        { width: 820, height: 1180, mobile: true, isPc: false, label: 'tablet-mobile' }
    ]) {
        const state = await loadAt(cfg.width, cfg.height, cfg.mobile, cfg.isPc);
        assert.ok(state.content.left >= state.screen.left - 1 && state.content.right <= state.screen.right + 1, `${cfg.label}: 指南書が横にはみ出す`);
        assert.ok(state.content.top >= state.screen.top - 1 && state.content.bottom <= state.screen.bottom + 1, `${cfg.label}: 指南書が縦にはみ出す`);
        assert.ok(state.content.scrollHeight <= state.content.clientHeight + 1, `${cfg.label}: 指南書外枠がスクロールを要求する`);
        assert.ok(state.nav.scrollHeight <= state.nav.clientHeight + 1, `${cfg.label}: 指南書ナビが見切れる`);
        assert.ok(state.article.scrollHeight <= state.article.clientHeight + 1, `${cfg.label}: 指南書記事が見切れる`);
        assert.strictEqual(state.leadExists, false, `${cfg.label}: 見出し下の説明専用エリアを残さない`);
        assert.ok(Math.abs(state.commandTopBefore - state.commandTopAfter) <= 0.5, `${cfg.label}: 本文の説明量でコマンド一覧の位置が動く`);
        for (const [density, scenario] of [['9件', state.scenarioMany], ['4件', state.scenarioFew]]) {
            assert.ok(scenario.content.left >= state.screen.left - 1 && scenario.content.right <= state.screen.right + 1, `${cfg.label}/${density}: シナリオ選択が横にはみ出す`);
            assert.ok(scenario.content.top >= state.screen.top - 1 && scenario.content.bottom <= state.screen.bottom + 1, `${cfg.label}/${density}: シナリオ選択が縦にはみ出す`);
            assert.ok(scenario.content.scrollHeight <= scenario.content.clientHeight + 1, `${cfg.label}/${density}: シナリオ選択外枠がスクロールを要求する`);
            assert.ok(scenario.list.scrollHeight <= scenario.list.clientHeight + 1, `${cfg.label}/${density}: シナリオ一覧が縦スクロールを要求する (${scenario.list.scrollHeight}/${scenario.list.clientHeight})`);
            assert.ok(scenario.list.scrollWidth <= scenario.list.clientWidth + 1, `${cfg.label}/${density}: シナリオ一覧が横スクロールを要求する`);
            assert.ok(Math.abs(state.guideGap - scenario.gap) <= 1.5, `${cfg.label}/${density}: 指南書とシナリオ選択で閉じるボタン上の余白感が揃っていない (${state.guideGap} vs ${scenario.gap})`);
        }
        assert.strictEqual(state.scenarioMany.cards.length, 9, `${cfg.label}: 増加確認用は実シナリオ1件＋ダミー8件を表示する`);
        assert.strictEqual(state.scenarioFew.cards.length, 4, `${cfg.label}: 少数時の4件確認ができる`);
        assert.ok(Math.abs(state.scenarioMany.cards[0].top - state.scenarioMany.cards[1].top) <= 3, `${cfg.label}: 5件以上では先頭2件を同じ行に置いて複数列化する`);
        assert.ok(state.scenarioFew.cards[1].top - state.scenarioFew.cards[0].top >= 30, `${cfg.label}: 4件以下では先頭2件を縦に並べて一列表示を保つ`);
    }
    console.log('✓ 指南書 PC16:9 / スマホ9:16・非スクロール / シナリオ・観戦footer余白 visual/layout regression');
}



// 正規の部隊分割Viewをブラウザで開き、兵数0の非総大将を手動で増減できるか確認する。
// 兵数0の部隊は野戦側では登場しないため、UIでも0を表示・再選択できなければならない。
async function validateUnitDivideZeroAllocation(cdp) {
    const configSrc = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
    const troopSrc = fs.readFileSync(path.join(ROOT, 'js/troop_allocation.js'), 'utf8');
    const sliderSrc = fs.readFileSync(path.join(ROOT, 'js/ui_slider.js'), 'utf8');
    const html = '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="unit-divide-modal" class="modal hidden"><div id="divide-stock-container"></div><div id="divide-list"></div><button id="divide-confirm-btn">決定</button><button class="btn-secondary">戻る</button></div></body></html>';
    for (const isPc of [true, false]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {
            width: isPc ? 1280 : 360, height: isPc ? 720 : 640,
            deviceScaleFactor: 1, mobile: !isPc
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                document.open(); document.write(${JSON.stringify(html)}); document.close();
                document.body.classList.toggle('is-pc', ${isPc});
                window.SkillManager = { getAptitudeLevel: () => 0 };
                window.StatPresenter = {
                    toAptitudeHTML: rank => '<span>' + rank + '</span>',
                    escapePlainText: value => String(value)
                };
                window.eval(${JSON.stringify(configSrc)});
                window.eval(${JSON.stringify(troopSrc)});
                window.eval(${JSON.stringify(sliderSrc + '\nwindow.UISliderManager = UISliderManager;')});
                const bushos = Array.from({length:5}, (_, index) => ({
                    id: index + 1, name:'武将'+(index+1), leadership: 70, strength:70,
                    aptAshigaru:'C', aptKiba:'C', aptYumi:'C', aptTeppo:'C'
                }));
                const ui = {
                    unitDivideModal: document.getElementById('unit-divide-modal'),
                    hideAIGuardTemporarily() {}, restoreAIGuard() {},
                    prepareCoveredViewForOpen(modal) { modal.classList.remove('hidden'); },
                    updateCustomScrollbars() {}, showDialog(message) { throw new Error(message); }
                };
                const game = {
                    playerClanId:1, getClanGunshi:() => null, getClanDaimyo:() => null,
                    warManager:{ state:{isSeaBattle:false},
                        autoDivideSoldiers:(chosen, total, horses, guns, sea, player) =>
                            TroopAllocationService.autoDivideSoldiers({bushos:chosen, totalSoldiers:total,
                                totalHorses:horses,totalGuns:guns,isSeaBattle:sea,isPlayerUI:player}) }
                };
                const slider = new UISliderManager(ui, game);
                let confirmed = null;
                slider.showUnitDivideModal(bushos, 5, 0, 0, rows => { confirmed=rows.map(r=>r.soldiers); });
                const row = id => ({
                    range:document.getElementById('div-range-'+id),
                    number:document.getElementById('div-num-'+id),
                    min:document.getElementById('div-btn-min-'+id),
                    max:document.getElementById('div-btn-max-'+id)
                });
                const initial = [row(1),row(2)].map(r => ({
                    min:r.range.min, max:r.range.max, rangeValue:r.range.value,
                    numberMin:r.number.min, numberValue:r.number.value
                }));
                const input = (id,value) => {
                    const el=row(id).number;
                    el.value=String(value); el.dispatchEvent(new Event('input',{bubbles:true}));
                };
                const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                input(1,4); await paint();
                const increaseAvailable = getComputedStyle(row(2).max).display !== 'none' && !row(2).max.disabled;
                if (increaseAvailable) row(2).max.click();
                await paint();
                const afterIncrease = row(2).number.value;
                document.getElementById('div-btn-half-2').click(); await paint();
                const afterDecrease = row(2).number.value;
                input(1,5); await paint();
                document.getElementById('divide-confirm-btn').click();
                const zeroConfirmed = confirmed;
                const equipmentCases = [];
                for (const [type, horses, guns, sea] of [['kiba',1,0,false], ['teppo',0,1,false], ['teppo',1,1,true]]) {
                    game.warManager.state.isSeaBattle = sea;
                    game.warManager.autoDivideSoldiers = chosen => chosen.map((busho,i) => ({busho,soldiers:i===0?1:0,troopType:'ashigaru'}));
                    confirmed = null;
                    slider.showUnitDivideModal(bushos.slice(0,2), 2, horses, guns, rows => { confirmed=rows.map(r=>[r.troopType,r.soldiers]); });
                    const choose = id => document.querySelector('#troop-type-group-'+id+( ${isPc} ? ' [data-type="'+type+'"]' : ' .troop-type-cycle-btn')).click();
                    // Same frame: second officer consumes the last item before the general's selection.
                    choose(2); choose(1); await paint();
                    document.getElementById('divide-confirm-btn').click();
                    equipmentCases.push({type,confirmed});
                }
                return {initial,increaseAvailable,afterIncrease,afterDecrease,confirmed:zeroConfirmed,equipmentCases};
            })()`,
            returnByValue: true, awaitPromise: true
        });
        assert.ok(!result.exceptionDetails, `${isPc ? 'PC' : 'スマホ'}: 部隊分割コードが例外を起こした`);
        const data = result.result.value;
        const label = isPc ? 'PC' : 'スマホ';
        assert.strictEqual(data.initial[0].min, '1', `${label}: 総大将の最低兵数は1人`);
        assert.strictEqual(data.initial[1].min, '0', `${label}: 非総大将の最低兵数は0人`);
        assert.strictEqual(data.initial[1].numberMin, '0', `${label}: 数値入力も0人を許可`);
        assert.strictEqual(data.initial[1].rangeValue, '0', `${label}: 初期スライダーと数値の0が一致`);
        assert.strictEqual(data.initial[1].numberValue, '0', `${label}: 自動配分0人をそのまま表示`);
        assert.ok(data.increaseAvailable, `${label}: 0→1の際は表示中の最大ボタンを利用できる`);
        assert.strictEqual(data.afterIncrease, '1', `${label}: 0人から1人へ再配分できる`);
        assert.strictEqual(data.afterDecrease, '0', `${label}: 1人から0人へ戻せる`);
        assert.deepStrictEqual(data.confirmed, [5,0,0,0,0], `${label}: 総大将5人/他0人で確定できる`);
        for (const entry of data.equipmentCases) assert.deepStrictEqual(entry.confirmed, [['ashigaru',1],[entry.type,1]], `${label}: ${entry.type}の同一フレーム変更で在庫を超えない`);
    }
    console.log('✓ 部隊分割の兵士0人：PC・スマホで値表示・再配分・再確定が一致');
}

async function validateWarAptitudeLayout(cdp) {
    const html = fixtureHtml('war_aptitude_layout.html');
    for (const cfg of [
        { width: 1280, height: 720, mobile: false, isPc: true, label: 'PC' },
        { width: 390, height: 844, mobile: true, isPc: false, label: 'mobile' }
    ]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width: cfg.width, height: cfg.height, deviceScaleFactor: 1, mobile: cfg.mobile });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const screen = document.getElementById('game-screen');
                const windowW = ${cfg.width}, windowH = ${cfg.height};
                let canvasW, canvasH, scale;
                if (${cfg.isPc}) { canvasW=1280; canvasH=720; scale=Math.min(windowW/canvasW,windowH/canvasH); }
                else {
                    const targetRatio=9/16, currentRatio=windowW/windowH; let finalW,finalH;
                    if(currentRatio>targetRatio){finalH=windowH;finalW=windowH*targetRatio;}else{finalW=windowW;finalH=windowW/targetRatio;}
                    const minMobileWidth=360; canvasW=finalW; canvasH=finalH; scale=1;
                    if(finalW<minMobileWidth){canvasW=minMobileWidth;canvasH=minMobileWidth/targetRatio;scale=finalW/minMobileWidth;}
                }
                screen.style.width=canvasW+'px';screen.style.height=canvasH+'px';screen.style.position='absolute';
                screen.style.left=((windowW-canvasW*scale)/2)+'px';screen.style.top=((windowH-canvasH*scale)/2)+'px';
                screen.style.transformOrigin='top left';screen.style.transform=Math.abs(scale-1)<0.000001?'none':'scale('+scale+')';
                const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,cx:(r.left+r.right)/2,cy:(r.top+r.bottom)/2};};
                const rowEls=[1,2,3,4,5].map(i=>document.getElementById('row-'+i));
                const rows=rowEls.map(rect);
                const content=rect(document.querySelector('#unit-divide-modal .modal-content'));
                const list=rect(document.getElementById('divide-list'));
                const visibleSelector = row => [...row.querySelectorAll('.troop-type-selector')].find(el => getComputedStyle(el).display !== 'none');
                const selectors=rowEls.map(row=>visibleSelector(row));
                const selectorRects=selectors.map(rect);
                const buttonCounts=selectors.map(sel=>sel.querySelectorAll('button.troop-type-btn').length);
                const firstButtons=[...selectors[0].querySelectorAll('button.troop-type-btn')].map(rect);
                const cardInfos=rowEls.map(row=>row.querySelector('.divide-card-info')).filter(el=>el && getComputedStyle(el).display !== 'none');
                const cardInfoRects=cardInfos.map(rect);
                const firstPcAptLabels=cardInfos[0] ? [...cardInfos[0].querySelectorAll('.troop-aptitude-label')].map(el=>el.textContent.trim()) : [];
                const firstPcGrades=cardInfos[0] ? cardInfos[0].querySelectorAll('.grade-container').length : 0;
                const firstAbilities=cardInfos[0] ? [...cardInfos[0].querySelectorAll('.divide-info-label')].map(el=>el.textContent.trim()) : [];
                const seaPcSelector=rowEls[3].querySelector('.is-pc-selector');
                const seaPcButtons=seaPcSelector && getComputedStyle(seaPcSelector).display !== 'none' ? seaPcSelector.querySelectorAll('button').length : 0;
                const firstHeader=rowEls[0].querySelector('.divide-row-header');
                const mobileButton=firstHeader.querySelector('.troop-type-cycle-btn');
                const mobileName=firstHeader.querySelector('.slider-row-label');
                const mobileSummary=firstHeader.querySelector('.troop-aptitude-summary');
                const firstShortcut=rowEls[0].querySelector('.qty-shortcut-btn');
                const seaSummary=rowEls[3].querySelector('.troop-aptitude-summary');
                const mobileLabels=mobileSummary ? [...mobileSummary.querySelectorAll('.troop-aptitude-label')].map(el=>el.textContent.trim()) : [];
                const seaMobileLabels=seaSummary ? [...seaSummary.querySelectorAll('.troop-aptitude-label')].map(el=>el.textContent.trim()) : [];
                const infoEl=document.getElementById('fw-unit-info');
                const info=rect(infoEl);
                const infoLabels=[...document.querySelectorAll('#fw-unit-info .fw-unit-aptitude-label')].map(el=>el.textContent.trim());
                const infoType=document.querySelector('#fw-unit-info .fw-unit-type-value');
                const infoName=document.querySelector('#fw-unit-info .fw-unit-name');
                const infoAffiliation=document.querySelector('#fw-unit-info .fw-unit-affiliation');
                if(infoType) infoType.textContent='鉄砲';
                if(infoName) infoName.textContent='とても長い武将姓名表示確認用';
                if(infoAffiliation) infoAffiliation.textContent='とても長い勢力名称表示確認用';
                const infoAfterContentChange=rect(infoEl);
                return {
                    rows, content, list, selectorRects, buttonCounts, firstButtons, cardInfoRects,
                    firstPcAptLabels, firstPcGrades, firstAbilities, seaPcButtons,
                    mobileButton: mobileButton && getComputedStyle(mobileButton).display !== 'none' ? rect(mobileButton) : null,
                    mobileName: mobileName ? rect(mobileName) : null,
                    mobileSummary: mobileSummary && getComputedStyle(mobileSummary).display !== 'none' ? rect(mobileSummary) : null,
                    firstShortcut: firstShortcut ? rect(firstShortcut) : null,
                    mobileLabels, seaMobileLabels, info, infoLabels, infoAfterContentChange,
                    listClientHeight: document.getElementById('divide-list').clientHeight,
                    listScrollHeight: document.getElementById('divide-list').scrollHeight
                };
            })()`, returnByValue: true, awaitPromise: true
        });
        const st=result.result.value;
        assert.ok(st.content.left >= -1 && st.content.right <= cfg.width + 1, `${cfg.label}: 編成モーダルが横にはみ出す`);
        assert.ok(st.selectorRects.every((sel, i) => sel.right <= st.rows[i].right + 1 && sel.left >= st.rows[i].left - 1), `${cfg.label}: 兵科欄が武将行からはみ出す`);
        assert.ok(st.info.right <= st.content.right + 1, `${cfg.label}: 適性付き個別部隊情報が画面外へはみ出す`);
        assert.deepStrictEqual(st.infoLabels, ['足軽','馬術','弓術','砲術','操船'], `${cfg.label}: 個別部隊情報は全適性を固定順で表示する`);
        assert.ok(Math.abs(st.info.width - st.infoAfterContentChange.width) <= 0.5 && Math.abs(st.info.height - st.infoAfterContentChange.height) <= 0.5, `${cfg.label}: 兵科・武将名・勢力名の長さで個別部隊情報の寸法を変えない`);

        if (cfg.isPc) {
            assert.ok(Math.abs(st.rows[0].left - st.rows[1].left) <= 1 && Math.abs(st.rows[1].left - st.rows[2].left) <= 1, 'PC: 先頭3人を左列へ配置する');
            assert.ok(st.rows[3].left > st.rows[0].right, 'PC: 4人目を右列へ配置する');
            assert.ok(Math.abs(st.rows[3].left - st.rows[4].left) <= 1, 'PC: 4・5人目を同じ右列へ配置する');
            assert.ok(Math.abs(st.rows[0].top - st.rows[3].top) <= 1, 'PC: 右列1人目は左列1人目と同じ高さに置く');
            assert.ok(Math.abs(st.rows[1].top - st.rows[4].top) <= 1, 'PC: 右列2人目は左列2人目と同じ高さに置く');
            assert.ok(st.rows.every(r=>r.height >= 108), 'PC: 各武将を十分な高さのカードとして表示する');
            assert.ok(st.rows[2].bottom <= st.list.bottom + 1, 'PC: 3段のカードが縦に収まる');
            assert.strictEqual(st.buttonCounts[0], 3, 'PC: 陸戦は3兵科ボタンを直接選択できる');
            assert.strictEqual(st.seaPcButtons, 2, 'PC海戦: 選択可能な足軽・鉄砲の2ボタンだけ表示する');
            assert.ok(st.firstButtons.length === 3 && Math.max(...st.firstButtons.map(x=>x.width)) - Math.min(...st.firstButtons.map(x=>x.width)) <= 1, 'PC: 兵科変更ボタンの幅を揃える');
            assert.ok(st.firstAbilities.includes('統率') && st.firstAbilities.includes('武勇') && st.firstAbilities.includes('智謀'), 'PC: 統率・武勇・智謀を独立情報として表示する');
            assert.deepStrictEqual(st.firstPcAptLabels.slice(0,4), ['足軽','馬術','弓術','砲術'], 'PC: 適性名を正式名称で独立表示する');
            assert.ok(st.firstPcGrades >= 4, 'PC: 適性に共通ランク文字を使う');
            assert.ok(st.cardInfoRects.every((info,i)=>info.right <= st.rows[i].right + 1), 'PC: 情報欄がカード内に収まる');
        } else {
            assert.ok(st.buttonCounts.every(count => count === 1), 'mobile: 各武将の兵科ボタンは1個だけにする');
            assert.ok(st.mobileButton && st.mobileName && st.mobileSummary, 'mobile: 兵科・武将名・適性を同じヘッダーへ置く');
            assert.ok(st.mobileButton.right <= st.mobileName.left + 1, 'mobile: 兵科ボタンを武将名の左側へ置く');
            assert.ok(Math.abs(st.mobileButton.height - st.firstShortcut.height) <= 0.5 && Math.abs(st.mobileButton.width - st.firstShortcut.width) <= 0.5, 'mobile: 兵科ボタンを最小/半分/最大ボタンと同じ大きさにする');
            assert.ok(Math.abs(st.mobileButton.cy - st.mobileName.cy) <= 2 && Math.abs(st.mobileButton.cy - st.mobileSummary.cy) <= 2, 'mobile: 兵科・武将名・適性の縦位置を揃える');
            assert.deepStrictEqual(st.mobileLabels, ['足軽','弓術'], 'mobile: 適性名を省略しない');
            assert.ok(st.seaMobileLabels.includes('操船'), 'mobile海戦: 操船適性を同じ情報欄へ表示する');
            assert.ok(st.rows.every((row, i, arr) => i === 0 || row.top >= arr[i-1].bottom - 1), 'mobile: 武将行は縦一列を維持する');
        }
    }
    console.log('✓ 部隊編成 PC情報カード / スマホ左兵科＋正式適性名 visual/layout regression');
}



async function validateDialogConfirmPlacement(cdp) {
    const html = fixtureHtml('dialog_confirm.html');
    const cases = [
        { label:'PC', width:1280, height:720, mobile:false, isPc:true },
        { label:'mobile', width:360, height:640, mobile:true, isPc:false }
    ];

    for (const cfg of cases) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const screen=document.getElementById('game-screen');
                screen.style.position='absolute';screen.style.left='0px';screen.style.top='0px';
                screen.style.width='${cfg.width}px';screen.style.height='${cfg.height}px';screen.style.overflow='hidden';
                const rect=(sel)=>{const r=document.querySelector(sel).getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
                return {
                    content:rect('#dialog-modal .modal-content'),
                    footer:rect('#dialog-modal .modal-footer'),
                    body:rect('#dialog-modal .dialog-body-container'),
                    message:rect('#dialog-modal .message-area'),
                    name:rect('#dialog-left-name'),
                    ok:rect('#dialog-btn-ok'),
                    cancel:rect('#dialog-btn-cancel')
                };
            })()`,
            returnByValue: true,
            awaitPromise: true
        });
        const st=result.result.value;
        assert.ok(st.content.bottom >= cfg.height - 25 && st.content.bottom <= cfg.height + 1, `${cfg.label}: 下部会話枠を画面下端付近に置く`);
        assert.ok(st.footer.bottom <= st.content.top + 0.5, `${cfg.label}: 選択肢を会話枠より上に置く`);
        // 見た目の間隔はfooter下端→会話枠上端で測る。bodyには枠内paddingがあるため、
        // body.topを使うと実際の見た目より約7px広く計測される。
        const gap=st.content.top-st.footer.bottom;
        if (cfg.isPc) {
            approx(gap, 18, 1.5, 'PC: 名前札の張り出しを避ける会話専用18px間隔にする');
            assert.ok(st.footer.height >= 59, `PC: 標準footer寸法を維持する (${st.footer.height})`);
        } else {
            approx(gap, 18, 1.5, 'mobile: 名前札の張り出しを避ける会話専用18px間隔にする');
            assert.ok(st.footer.height >= 59, `mobile: 他の標準モーダルと同じ60px操作列を維持する (${st.footer.height})`);
            assert.ok(st.footer.bottom >= cfg.height * 0.70, `mobile: はい/いいえ操作列を下部会話の近傍へ置く (${st.footer.bottom})`);
            assert.ok(st.ok.bottom <= st.name.top + 0.5 && st.cancel.bottom <= st.name.top + 0.5, `mobile: はい/いいえを武将名札へ重ねない (button=${Math.max(st.ok.bottom, st.cancel.bottom)}, name=${st.name.top})`);
            assert.ok(st.message.top >= cfg.height * 0.75, `mobile: 本文は従来どおり下部へ置く (${st.message.top})`);
        }
    }
    console.log('✓ 会話確認 はい/いいえ PC維持 / スマホ下部配置 visual/layout regression');
}

async function validateFieldWarTroopOverlay(cdp) {
    const html = fixtureHtml('field_war_fullscreen.html');
    for (const cfg of [
        { label:'PC', width:1280, height:720, mobile:false, isPc:true },
        { label:'mobile', width:360, height:640, mobile:true, isPc:false }
    ]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const rect = (el) => {
                    const r=el.getBoundingClientRect();
                    return {x:r.x,y:r.y,w:r.width,h:r.height,cx:r.x+r.width/2,bottom:r.bottom};
                };
                const records=[];
                for (const [type,size] of [['ashigaru',16],['kiba',24],['teppo',31]]) {
                    for (const preview of [false,true]) {
                        const u=document.createElement('div');
                        u.className=preview?'fw-unit preview attacker':'fw-unit attacker';
                        u.style.cssText='left:100px;top:100px;width:'+size+'px;height:'+size+'px;transition:none';
                        u.innerHTML='<div class="fw-unit-icon" style="transition:none"></div>'+
                            '<div class="fw-unit-status-wrap"><div class="fw-troop-icon" data-type="'+type+'"></div>'+
                            '<div class="fw-unit-soldiers">5000</div></div>';
                        document.body.appendChild(u);
                        const overlay=u.querySelector('.fw-unit-status-wrap');
                        const troop=u.querySelector('.fw-troop-icon');
                        const soldiers=u.querySelector('.fw-unit-soldiers');
                        const visual=u.querySelector('.fw-unit-icon');
                        const directions=[];
                        for(let d=0;d<6;d++) {
                            u.style.setProperty('--fw-dir', d*60+'deg');
                            directions.push({overlay:rect(overlay),troop:rect(troop),soldiers:rect(soldiers),
                                background:getComputedStyle(troop).backgroundColor,
                                border:getComputedStyle(troop).borderTopWidth,
                                backgroundImage:getComputedStyle(troop,'::after').backgroundImage,
                                soldierStack:getComputedStyle(soldiers).zIndex,
                                stroke:getComputedStyle(soldiers).webkitTextStrokeWidth,
                                shadow:getComputedStyle(soldiers).textShadow,
                                markerTransform:getComputedStyle(visual).transform,
                                marker:rect(visual),unitZ:getComputedStyle(u).zIndex,markerZ:getComputedStyle(visual).zIndex,overlayZ:getComputedStyle(overlay).zIndex});
                        }
                        records.push({type,size,preview,directions});
                        u.remove();
                    }
                }
                return records;
            })()`, returnByValue:true, awaitPromise:true
        });
        const records=result.result.value;
        assert.strictEqual(records.length,6, `${cfg.label}: 兵科3種×実部隊/プレビューを検査`);
        for(const record of records) {
            const base=record.directions[0];
            assert.ok(base.soldiers.y < base.troop.bottom - 2, `${cfg.label}/${record.type}: 兵数が兵科画像の下部に完全に重なる`);
            assert.ok(base.soldiers.bottom <= base.troop.bottom + 0.6, `${cfg.label}/${record.type}: 兵数が兵科画像の下端を越えない`);
            assert.ok(base.troop.bottom <= base.marker.y + 3.5, `${cfg.label}/${record.type}: 兵科画像は凸の上端をわずかに覆うだけ`);
            assert.ok(Math.abs(base.troop.cx-base.marker.cx)<0.6, `${cfg.label}/${record.type}: 兵科画像と凸の中心軸が一致する`);
            assert.strictEqual(base.soldierStack,'1', `${cfg.label}/${record.type}: 兵数が兵科画像の前面にある`);
            assert.ok(parseFloat(base.stroke)>0, `${cfg.label}/${record.type}: 黒縁が設定されている`);
            assert.strictEqual(base.shadow,'none', `${cfg.label}/${record.type}: 左右にずれる黒い影を廃止する`);
            assert.ok(Math.abs(base.troop.cx-base.soldiers.cx)<0.6, `${cfg.label}/${record.type}: 兵科画像と兵数を中央揃えにする`);
            assert.ok(Math.abs(base.troop.h - 19.2) < 0.2 && Math.abs(base.troop.w - 19.2) < 0.2, `${cfg.label}/${record.type}: 兵科画像は24pxの約0.8倍`);
            assert.strictEqual(base.unitZ, record.preview ? '24' : 'auto', `${cfg.label}/${record.type}: 通常部隊は階層を作らず、半透明プレビューだけの表示順を保つ`);
            assert.strictEqual(base.markerZ, '20', `${cfg.label}/${record.type}: 凸は共通階層`);
            assert.strictEqual(base.overlayZ, '25', `${cfg.label}/${record.type}: 別部隊の凸より兵科画像が前面`);
            assert.strictEqual(base.border,'0px', `${cfg.label}/${record.type}: 兵科画像を枠線で囲わない`);
            assert.strictEqual(base.background,'rgba(0, 0, 0, 0)', `${cfg.label}/${record.type}: 背景色を付けない`);
            assert.ok(base.backgroundImage.includes(`${record.type}.webp`), `${cfg.label}/${record.type}: 対応する兵科画像を使う`);
            for(const [dir,state] of record.directions.entries()) {
                for(const part of ['overlay','troop','soldiers']) {
                    for(const metric of ['x','y','w','h']) {
                        assert.ok(Math.abs(state[part][metric]-base[part][metric])<0.1,
                            `${cfg.label}/${record.type}/${record.preview?'preview':'unit'}/${dir*60}度: ${part}.${metric}が向きで変わらない`);
                    }
                }
            }
        }
    }
    console.log('✓ 野戦兵科・兵数 PC/スマホ 6方向固定/プレビュー visual/layout regression');
}

async function validateFieldWarTopEdge(cdp) {
    // 実際のFieldWarManagerに最上段の部隊を描画させ、クリップとカメラ座標を検査する。
    const fieldSource = fs.readFileSync(path.join(ROOT, 'js', 'field_war.js'), 'utf8');
    const html = fixtureHtml('field_war_top_edge.html')
        .replace('<script src="../../js/field_war.js"></script>', `<script>${fieldSource.replace(/<\/script/gi, '<\\/script')}</script>`);
    for (const cfg of [
        { label: 'PC', width: 1280, height: 720, mobile: false, isPc: true },
        { label: 'mobile', width: 360, height: 640, mobile: true, isPc: false }
    ]) {
        for (const zoom of ['out', 'in']) {
            await cdp.call('Emulation.setDeviceMetricsOverride', {width:cfg.width,height:cfg.height,deviceScaleFactor:1,mobile:cfg.mobile});
            const result = await cdp.call('Runtime.evaluate', {
                expression: `(() => {
                    document.open(); document.write(${JSON.stringify(html)}); document.close();
                    const war = window.createTopEdgeFixture(${cfg.isPc}, ${JSON.stringify(zoom)});
                    war.mapEl.style.transition='none';
                    war.scrollToUnit(war.units[0], {instant:true,force:true});
                    const scroll=document.getElementById('fw-map-scroll');
                    const unit=document.getElementById('fw-unit-el-1');
                    const preview=document.getElementById('fw-preview-unit');
                    preview.style.cssText=unit.style.cssText;
                    preview.className='fw-unit preview attacker';
                    preview.querySelector('.fw-troop-icon').dataset.type=war.units[0].troopType;
                    preview.querySelector('.fw-unit-soldiers').textContent=String(war.units[0].soldiers);
                    const r=el=>{const v=el.getBoundingClientRect();return {top:v.top,bottom:v.bottom,left:v.left,right:v.right};};
                    const initial={scroll:r(scroll),unit:r(unit),overlay:r(unit.querySelector('.fw-unit-status-wrap')),
                        preview:r(preview.querySelector('.fw-unit-status-wrap')), scale:war.currentMapScale};
                    war.scrollToUnit({x:10,y:12},{instant:true,force:true});
                    const expectedY=(12*war.hexH/2+war.hexH/2+20)*war.currentMapScale;
                    initial.follow={scrollTop:scroll.scrollTop,expectedScrollTop:Math.max(0,Math.min(scroll.scrollHeight-scroll.clientHeight,expectedY-scroll.clientHeight/2))};
                    // フィールド地図から独立した兵科・兵数の見た目を動かさず、ズーム中心を保持する。
                    const midX=scroll.clientWidth/2, midY=scroll.clientHeight/2;
                    const logicalY=(scroll.scrollTop+midY-20*war.currentMapScale)/war.currentMapScale;
                    war.changeFwMapZoom(${zoom==='in'?-1:1},midX,midY+scroll.getBoundingClientRect().top);
                    const nextY=logicalY*war.currentMapScale+20*war.currentMapScale-scroll.scrollTop;
                    const targetTop=logicalY*war.currentMapScale+20*war.currentMapScale-midY;
                    // マップ全高が画面より小さい倍率ではスクロールできず、中心固定は物理的に不可能。
                    const maxScroll=Math.max(0,scroll.scrollHeight-scroll.clientHeight);
                    initial.zoomFocalDelta=(targetTop>=0 && targetTop<=maxScroll) ? Math.abs(nextY-midY) : null;
                    return initial;
                })()`, returnByValue:true, awaitPromise:true
            });
            const state = result.result.value;
            assert.ok(state.overlay.top >= state.scroll.top - 0.7,
                `${cfg.label}/${zoom}: 最上段の兵科と兵数がマップ上端で見切れています (${state.overlay.top} < ${state.scroll.top})`);
            assert.ok(state.preview.top >= state.scroll.top - 0.7,
                `${cfg.label}/${zoom}: 移動プレビューの兵科と兵数が見切れています`);
            assert.ok(state.unit.top >= state.scroll.top - 0.7,
                `${cfg.label}/${zoom}: 凸本体が上端で欠けています`);
            assert.ok(Math.abs(state.follow.scrollTop-state.follow.expectedScrollTop) < 1.5,
                `${cfg.label}/${zoom}: 上余白を含むカメラ追従の中央配置がずれています`);
            assert.ok(state.zoomFocalDelta === null || state.zoomFocalDelta <= 2.0,
                `${cfg.label}/${zoom}: ズーム中心の保存がずれています (${state.zoomFocalDelta}px)`);
        }
    }
    console.log('✓ 野戦最上段 兵科・兵数・凸／プレビュー／カメラ追従／ズーム PC・スマホ visual regression');
}

async function validateFieldWarCombatLayering(cdp) {
    // 交戦点滅で親のfilterがstacking contextを作り、他部隊の凸が兵科の前に出ないか実ブラウザで検査。
    const animationCss = fs.readFileSync(path.join(ROOT, 'css', 'animation.css'), 'utf8');
    const html = fixtureHtml('field_war_fullscreen.html').replace('</head>', `<style>${animationCss.replace(/<\/style/gi, '<\\/style')}</style></head>`);
    for (const cfg of [
        { label:'PC', width:1280, height:720, mobile:false },
        { label:'mobile', width:360, height:640, mobile:true }
    ]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile});
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.innerHTML = '<div id="fw-layer-test" style="position:relative;width:260px;height:220px"></div>';
                const map = document.getElementById('fw-layer-test');
                const makeUnit = (id, top) => {
                    const unit = document.createElement('div');
                    unit.className = 'fw-unit attacker';
                    unit.id = id;
                    unit.style.cssText = 'left:100px;top:'+top+'px;width:31px;height:31px;transition:none';
                    unit.innerHTML = '<div class="fw-unit-shadow"></div><div class="fw-unit-icon"></div>' +
                        '<div class="fw-unit-status-wrap"><div class="fw-troop-icon" data-type="ashigaru"></div>' +
                        '<div class="fw-unit-soldiers">5000</div></div>';
                    map.appendChild(unit);
                    return unit;
                };
                const a = makeUnit('unit-a', 110);
                const b = makeUnit('unit-b', 93);
                a.querySelector('.fw-unit-status-wrap').style.pointerEvents = 'auto';
                b.querySelector('.fw-unit-icon').style.pointerEvents = 'auto';
                const overlayRect = a.querySelector('.fw-unit-status-wrap').getBoundingClientRect();
                const checkX = overlayRect.left + overlayRect.width / 2;
                const checkY = overlayRect.top + overlayRect.height / 2;
                const hit = () => document.elementFromPoint(checkX, checkY)?.closest('.fw-unit')?.id || null;
                const before = hit();
                a.classList.add('active', 'anim-battle-flash');
                const during = {
                    hit:hit(), rootFilter:getComputedStyle(a).filter,
                    iconFilter:getComputedStyle(a.querySelector('.fw-unit-icon')).filter,
                    unitZ:getComputedStyle(a).zIndex,
                    iconZ:getComputedStyle(a.querySelector('.fw-unit-icon')).zIndex,
                    overlayZ:getComputedStyle(a.querySelector('.fw-unit-status-wrap')).zIndex
                };
                a.style.filter = 'brightness(2)'; // 旧バグの再現: 親へfilterを掛けると他部隊の凸が前面に来る
                const brokenOrder = hit();
                a.style.removeProperty('filter');
                a.classList.remove('anim-battle-flash');
                const after = {
                    hit:hit(), rootFilter:getComputedStyle(a).filter,
                    iconFilter:getComputedStyle(a.querySelector('.fw-unit-icon')).filter
                };
                return {before,during,brokenOrder,after};
            })()`, returnByValue:true, awaitPromise:true
        });
        const state = result.result.value;
        assert.strictEqual(state.before, 'unit-a', `${cfg.label}: 通常時に兵科・兵数が別部隊の凸より前面にある`);
        assert.strictEqual(state.during.hit, 'unit-a', `${cfg.label}: 点滅時も兵科・兵数が別部隊の凸より前面に残る`);
        assert.strictEqual(state.during.rootFilter, 'none', `${cfg.label}: 点滅で部隊親にfilterを掛けない`);
        assert.ok(state.during.iconFilter.includes('brightness(2)') && state.during.iconFilter.includes('drop-shadow'), `${cfg.label}: 凸画像の明滅は維持する`);
        assert.strictEqual(state.during.unitZ, 'auto', `${cfg.label}: 点滅中の親z-indexはauto`);
        assert.strictEqual(state.during.iconZ, '20', `${cfg.label}: 凸本体の階層は20`);
        assert.strictEqual(state.during.overlayZ, '25', `${cfg.label}: 兵科・兵数の階層は25`);
        assert.strictEqual(state.brokenOrder, 'unit-b', `${cfg.label}: 親filterによる旧バグの重なり逆転を再現できる`);
        assert.strictEqual(state.after.hit, 'unit-a', `${cfg.label}: 点滅終了後に重なり順が元に戻る`);
        assert.strictEqual(state.after.rootFilter, 'none', `${cfg.label}: 点滅終了後も親filterは付かない`);
    }
    console.log('✓ 野戦交戦点滅 PC/スマホ 兵科・兵数の重なり順 visual/layout regression');
}

async function validateFieldWarDamagePopup(cdp) {
    // ダメージ表示の初回フレームで静止せず、水平位置を保って上昇することを実ブラウザで確認する。
    const css = fs.readFileSync(path.join(ROOT, 'css', 'animation.css'), 'utf8');
    const html = fixtureHtml('field_war_fullscreen.html').replace('</head>', `<style>${css.replace(/<\/style/gi, '<\\/style')}</style></head>`);
    for (const cfg of [
        { label:'PC', width:1280, height:720, mobile:false, isPc:true },
        { label:'mobile', width:360, height:640, mobile:true, isPc:false }
    ]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile });
        const result=await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const map=document.createElement('div');map.id='fw-map';
                map.style.cssText='position:relative;width:700px;height:500px;';
                document.querySelector('.fw-main-area').appendChild(map);
                const popup=document.createElement('div');popup.className='fw-damage-popup';popup.textContent='-1200';
                popup.style.left='300px';popup.style.top='150px';map.appendChild(popup);
                const rect=() => { const r=popup.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,center:r.x+r.width/2,opacity:getComputedStyle(popup).opacity}; };
                const initial=rect();
                await new Promise(resolve=>setTimeout(resolve,90));
                const moving=rect();
                await new Promise(resolve=>setTimeout(resolve,100));
                const later=rect();
                return {initial,moving,later,name:popup.getAnimations()[0]?.animationName||'',duration:getComputedStyle(popup).animationDuration};
            })()`, returnByValue:true, awaitPromise:true
        });
        const v=result.result.value;
        assert.strictEqual(v.name,'fw-popup',`${cfg.label}: 表示開始からダメージ数字をアニメーションする`);
        assert.ok(v.moving.y < v.initial.y - 1,`${cfg.label}: 表示後90msで既に上昇している (${v.initial.y} -> ${v.moving.y})`);
        assert.ok(v.later.y < v.moving.y - 1,`${cfg.label}: 数字が途中で静止しない (${v.moving.y} -> ${v.later.y})`);
        assert.ok(Math.abs(v.initial.center-v.moving.center)<0.6 && Math.abs(v.moving.center-v.later.center)<0.6,
            `${cfg.label}: 左右へ跳ばない`);
    }
    console.log('✓ 野戦ダメージ数字 PC/スマホ 出現直後から上昇・左右位置固定 visual regression');
}

async function validateFieldWarFullscreen(cdp) {
    const html = fixtureHtml('field_war_fullscreen.html');
    const cases = [
        { label:'PC', width:1280, height:720, mobile:false, isPc:true },
        { label:'mobile', width:360, height:640, mobile:true, isPc:false }
    ];
    for (const cfg of cases) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const screen=document.getElementById('game-screen');
                screen.style.left='0px';screen.style.top='0px';screen.style.width='${cfg.width}px';screen.style.height='${cfg.height}px';screen.style.transform='none';
                const sr=screen.getBoundingClientRect();
                const modal=document.getElementById('field-war-modal');
                const content=document.querySelector('#field-war-modal .fw-fullscreen-content');
                const mr=modal.getBoundingClientRect();
                const cr=content.getBoundingClientRect();
                const cs=getComputedStyle(content);
                return {
                    screen:{left:sr.left,top:sr.top,right:sr.right,bottom:sr.bottom,width:sr.width,height:sr.height},
                    modal:{left:mr.left,top:mr.top,right:mr.right,bottom:mr.bottom,width:mr.width,height:mr.height},
                    content:{left:cr.left,top:cr.top,right:cr.right,bottom:cr.bottom,width:cr.width,height:cr.height},
                    borderTop:parseFloat(cs.borderTopWidth)||0,borderRight:parseFloat(cs.borderRightWidth)||0,
                    radius:cs.borderTopLeftRadius,
                    marginTop:parseFloat(cs.marginTop)||0,marginLeft:parseFloat(cs.marginLeft)||0
                };
            })()`, returnByValue:true, awaitPromise:true
        });
        const st=result.result.value;
        assert.ok(st.content.left <= st.screen.left + 1 && st.content.top <= st.screen.top + 1, `${cfg.label}: 野戦画面の左上に元画面が見える隙間があります`);
        assert.ok(st.content.right >= st.screen.right - 1 && st.content.bottom >= st.screen.bottom - 1, `${cfg.label}: 野戦画面の右下に元画面が見える隙間があります`);
        assert.strictEqual(st.borderTop, 0, `${cfg.label}: 野戦全画面に外枠を付けない`);
        assert.strictEqual(st.borderRight, 0, `${cfg.label}: 野戦全画面に外枠を付けない`);
        assert.ok(st.radius === '0px' || st.radius === '0', `${cfg.label}: 野戦全画面は角丸にしない (${st.radius})`);
        assert.ok(Math.abs(st.marginTop) <= 0.1 && Math.abs(st.marginLeft) <= 0.1, `${cfg.label}: 野戦全画面に外側余白を残さない`);
    }
    console.log('✓ 野戦 PC/スマホ full-screen visual/layout regression');
}

async function validateBushoBiographyLayout(cdp) {
    const html = fixtureHtml('busho_detail_biography.html');
    const cases = [
        { label:'PC', width:1280, height:720, mobile:false, isPc:true, tab:'列伝' },
        { label:'mobile', width:360, height:640, mobile:true, isPc:false, tab:'伝' }
    ];
    for (const cfg of cases) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width:cfg.width, height:cfg.height, deviceScaleFactor:1, mobile:cfg.mobile });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${cfg.isPc});
                const screen=document.getElementById('game-screen');
                screen.style.width='${cfg.width}px';screen.style.height='${cfg.height}px';screen.style.transform='none';
                document.getElementById('fixture-biography-tab').textContent=${JSON.stringify(cfg.tab)};
                const rect=id=>{const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
                const text=document.getElementById('fixture-biography-text');
                const tab=document.getElementById('fixture-biography-tab');
                const tabs=tab.parentElement.getBoundingClientRect();
                const tr=tab.getBoundingClientRect();
                const ts=getComputedStyle(text);
                return {
                    layout:rect('fixture-biography-layout'), placeholder:rect('fixture-placeholder'), reference:rect('fixture-status-reference'), panel:rect('fixture-biography-panel'), right:rect('fixture-right'),
                    text:{...rect('fixture-biography-text'),clientHeight:text.clientHeight,scrollHeight:text.scrollHeight,overflowY:ts.overflowY,fontSize:parseFloat(ts.fontSize),lineHeight:parseFloat(ts.lineHeight)},
                    tab:{text:tab.textContent,left:tr.left,right:tr.right,top:tr.top,bottom:tr.bottom}, tabs:{left:tabs.left,right:tabs.right}
                };
            })()`, returnByValue:true, awaitPromise:true
        });
        const st=result.result.value;
        approx(st.layout.height, st.placeholder.height, 0.5, `${cfg.label}: 列伝レイアウト高は基本参照高と一致する`);
        approx(st.placeholder.height, st.reference.height, 0.5, `${cfg.label}: 透明参照枠は基本タブ高をそのまま確保する`);
        approx(st.panel.height, st.placeholder.height, 0.5, `${cfg.label}: 列伝本文枠は基本タブと同じ高さにする`);
        approx(st.panel.width, st.placeholder.width, 0.5, `${cfg.label}: 列伝本文枠は基本タブと同じ幅にする`);
        assert.ok(st.panel.left >= st.right.left - 0.5 && st.panel.right <= st.right.right + 0.5, `${cfg.label}: 列伝本文が右側表示範囲からはみ出す`);
        assert.strictEqual(st.text.overflowY, 'auto', `${cfg.label}: 長い列伝は本文枠内だけでスクロールする`);
        assert.ok(st.text.clientHeight <= st.panel.height + 1, `${cfg.label}: 列伝本文の表示高が本文枠を越える`);
        assert.strictEqual(st.tab.text, cfg.tab, `${cfg.label}: 列伝タブ表記が違う`);
        assert.ok(st.tab.left >= st.tabs.left - 0.5 && st.tab.right <= st.tabs.right + 0.5, `${cfg.label}: 列伝タブがタブ列からはみ出す`);
        if (!cfg.isPc) assert.ok(st.text.fontSize >= 12, `mobile: 列伝文字が小さすぎます (${st.text.fontSize})`);
    }
    console.log('✓ 武将詳細 列伝タブ PC/スマホ同一表示範囲 visual/layout regression');
}

async function validateFieldTerrainLayout(cdp) {
    const html = fixtureHtml('field_terrain.html');
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 720, height: 420, deviceScaleFactor: 1, mobile: false });
    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            const map=document.getElementById('terrain-map');
            const tiles=[...map.querySelectorAll('.fw-hex')];
            const rects=tiles.map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};});
            const styleFor=t=>{const el=document.querySelector('.hex-'+t);const cs=getComputedStyle(el);return {bg:cs.backgroundImage,color:cs.backgroundColor,anim:cs.animationName};};
            return {count:tiles.length,rects,plain:styleFor('plain'),forest:styleFor('forest'),mountain:styleFor('mountain'),river:styleFor('river'),sea:styleFor('sea')};
        })()`, returnByValue: true, awaitPromise: true
    });
    const st=result.result.value;
    assert.strictEqual(st.count, 240, '野戦地形fixtureは240HEXを描画する');
    assert.ok(st.rects.every(r=>r.width >= 29 && r.height >= 25), '地形チップ寸法が潰れている');
    for (const [name,data] of Object.entries({plain:st.plain,forest:st.forest,mountain:st.mountain,river:st.river,sea:st.sea})) {
        assert.ok(data.bg && data.bg !== 'none', `${name}: 静的な地形模様が必要`);
    }
    assert.strictEqual(st.river.anim, 'none', '川チップは常時アニメーションしない');
    const colors=new Set([st.plain.color,st.forest.color,st.mountain.color,st.river.color,st.sea.color]);
    assert.strictEqual(colors.size,5,'5地形は基調色だけでも識別できる必要がある');
    if (process.env.KEEP_VISUAL_SCREENSHOT === '1') {
        const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});
        const keep=path.join(ROOT,'tests','visual','last_field_terrain.png');
        fs.writeFileSync(keep,Buffer.from(shot.data,'base64'));
        console.log(`  terrain screenshot: ${keep}`);
    }
    console.log('✓ 野戦地形チップ static visual/layout regression');
}


async function validateSettingsTabsLayout(cdp) {
    const settingsJs = fs.readFileSync(path.join(ROOT, 'js', 'ui_settings.js'), 'utf8');
    const settingsSource = fs.readFileSync(path.join(ROOT, 'js', 'user_settings.js'), 'utf8');
    const settingsStub = `<script>${settingsSource.replace(/<\/script/gi, '<\\/script')}<\/script>`;
    const settingsScript = `<script>${settingsJs.replace(/<\/script/gi, '<\\/script')}<\/script>`;
    const production = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const settingsMarkup = production.slice(production.indexOf('<div id="settings-modal"'), production.indexOf('<div id="saveload-modal"')).replace('class="modal hidden"', 'class="modal"');
    const fixture = fixtureHtml('settings_tabs.html');
    const html = fixture.slice(0, fixture.indexOf('<div id="settings-modal"')) + settingsMarkup + '</div>' + settingsStub + settingsScript + '</body></html>';

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
    let result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.remove('is-pc');
            const screen=document.getElementById('game-screen');
            screen.style.width='360px';screen.style.height='640px';screen.style.transform='none';
            const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
            const content=document.querySelector('#settings-modal .modal-content');
            const tabs=document.getElementById('settings-tabs');
            const audio=document.getElementById('settings-panel-audio-display');
            const game=document.getElementById('settings-panel-game');
            const footer=document.querySelector('#settings-modal .modal-footer');
            const cs=getComputedStyle(content);
            return {
                screen:rect(screen), content:rect(content), tabs:rect(tabs), audio:rect(audio), footer:rect(footer),
                tabsDisplay:getComputedStyle(tabs).display,
                audioDisplay:getComputedStyle(audio).display,
                gameDisplay:getComputedStyle(game).display,
                audioVisibility:getComputedStyle(audio).visibility,
                gameVisibility:getComputedStyle(game).visibility,
                overflowY:cs.overflowY,
                clientHeight:content.clientHeight, scrollHeight:content.scrollHeight,
                firstTab:getComputedStyle(document.getElementById('settings-tab-game')).display
            };
        })()`, returnByValue:true, awaitPromise:true
    });
    let st=result.result.value;
    assert.notStrictEqual(st.tabsDisplay, 'none', 'スマホ設定タブが表示されていない');
    assert.notStrictEqual(st.firstTab, 'none', 'スマホ設定タブボタンが表示されていない');
    const verifyDifficultyInput = async (mobile) => {
        for (const value of ['beginner', 'intermediate', 'advanced']) {
            const id = `btn-difficulty-${value}`;
            const result = await cdp.call('Runtime.evaluate', {expression: `(() => {
                const el = document.getElementById(${JSON.stringify(id)});
                const r = el.getBoundingClientRect(), x = r.x+r.width/2, y = r.y+r.height/2;
                return {x,y,hit:document.elementFromPoint(x,y)===el};
            })()`, returnByValue:true});
            const {x,y,hit} = result.result.value;
            assert.ok(hit, `${id} の中心を別要素が覆っている`);
            if (mobile) {
                await cdp.call('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x,y}]});
                await cdp.call('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
            } else {
                await cdp.call('Input.dispatchMouseEvent', {type:'mousePressed', x,y,button:'left',clickCount:1});
                await cdp.call('Input.dispatchMouseEvent', {type:'mouseReleased', x,y,button:'left',clickCount:1});
            }
            const state = await cdp.call('Runtime.evaluate', {expression: `(() => ({value:window.UserSettings.difficulty, pressed:[...document.querySelectorAll('[id^=btn-difficulty-][aria-pressed=true]')].map(b=>b.id)}))()`, returnByValue:true});
            assert.strictEqual(state.result.value.value, value, `${id} の実入力で設定値が変わらない`);
            assert.deepStrictEqual(state.result.value.pressed, [id]);
        }
    };
    await verifyDifficultyInput(true);
    assert.notStrictEqual(st.audioDisplay, 'none', 'スマホ設定の音・表示パネルがレイアウトから消えている');
    assert.notStrictEqual(st.gameDisplay, 'none', 'スマホ設定は両パネルを同じgridセルで高さ計算へ参加させる');
    assert.strictEqual(st.audioVisibility, 'hidden', 'スマホ設定の非選択音・表示パネルが初期表示されている');
    assert.strictEqual(st.gameVisibility, 'visible', 'スマホ設定のゲームパネルが初期表示されていない');
    assert.strictEqual(st.overflowY, 'hidden', 'スマホ設定モーダルは内容を外へ逃がさない');
    assert.ok(st.content.top >= st.screen.top - 1 && st.content.bottom <= st.screen.bottom + 1, 'スマホ設定モーダルが画面外へはみ出す');
    assert.ok(st.tabs.top >= st.content.top - 1 && st.tabs.bottom <= st.content.bottom + 1, 'スマホ設定タブがモーダル外へはみ出す');
    assert.ok(st.audio.top >= st.tabs.bottom - 1 && st.audio.bottom <= st.footer.top + 1, '設定パネルがタブ/閉じる領域へはみ出す');
    assert.ok(st.footer.bottom <= st.content.bottom + 1, 'スマホ設定の閉じるボタン領域がモーダル外へはみ出す');
    assert.ok(st.scrollHeight <= st.clientHeight + 1, `スマホ設定に隠れた縦はみ出しがある (${st.scrollHeight} > ${st.clientHeight})`);
    const initialSettingsLayout = { content: st.content, tabs: st.tabs, footer: st.footer };

    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const audio=document.getElementById('settings-panel-audio-display');
            const game=document.getElementById('settings-panel-game');
            const aTab=document.getElementById('settings-tab-audio-display');
            const gTab=document.getElementById('settings-tab-game');
            aTab.click();
            const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};
            const content=document.querySelector('#settings-modal .modal-content');
            const footer=document.querySelector('#settings-modal .modal-footer');
            return {
                audioDisplay:getComputedStyle(audio).display,
                gameDisplay:getComputedStyle(game).display,
                audioVisibility:getComputedStyle(audio).visibility,
                gameVisibility:getComputedStyle(game).visibility,
                tabs:rect(document.getElementById('settings-tabs')),
                audioSelected:aTab.getAttribute('aria-selected'),
                gameSelected:gTab.getAttribute('aria-selected'),
                audioHidden:audio.getAttribute('aria-hidden'),
                gameHidden:game.getAttribute('aria-hidden'),
                game:rect(game),footer:rect(footer),content:rect(content),
                clientHeight:content.clientHeight,scrollHeight:content.scrollHeight
            };
        })()`, returnByValue:true, awaitPromise:true
    });
    st=result.result.value;
    assert.notStrictEqual(st.audioDisplay, 'none', '非選択パネルをdisplay:noneにすると基準高さが変わる');
    assert.notStrictEqual(st.gameDisplay, 'none', 'ゲームタブのパネルがレイアウトから消えている');
    assert.strictEqual(st.audioVisibility, 'visible', '音・表示タブへ切替後も音・表示パネルが見えない');
    assert.strictEqual(st.gameVisibility, 'hidden', '音・表示タブへ切替後もゲームパネルが見えている');
    assert.strictEqual(st.audioSelected, 'true', '音・表示タブ切替後のaria-selectedが更新されない');
    assert.strictEqual(st.gameSelected, 'false', '音・表示タブ切替後のaria-selectedがゲームに残っている');
    assert.strictEqual(st.audioHidden, 'false', '表示パネルのaria-hiddenが更新されない');
    assert.strictEqual(st.gameHidden, 'true', '非表示パネルのaria-hiddenが更新されない');
    assert.ok(st.game.bottom <= st.footer.top + 1, '設定パネルが閉じる領域へはみ出す');
    assert.ok(st.scrollHeight <= st.clientHeight + 1, `音・表示タブで設定内容がモーダル外へあふれる (${st.scrollHeight} > ${st.clientHeight})`);
    approx(st.content.top, initialSettingsLayout.content.top, 0.2, '設定タブ切替でモーダル上端を動かさない');
    approx(st.content.height, initialSettingsLayout.content.height, 0.2, '設定タブ切替でモーダル高を変えない');
    approx(st.tabs.top, initialSettingsLayout.tabs.top, 0.2, '設定タブ切替でタブボタン位置を上下させない');
    approx(st.tabs.bottom, initialSettingsLayout.tabs.bottom, 0.2, '設定タブ切替でタブ列の基準線を動かさない');
    approx(st.footer.top, initialSettingsLayout.footer.top, 0.2, '設定タブ切替で閉じる領域を上下させない');

    // 前回どちらのタブを見ていたかに関係なく、設定を開き直した時はゲームへ戻す。
    result = await cdp.call('Runtime.evaluate', {
        expression: `(async () => {
            const modal=document.getElementById('settings-modal');
            const audio=document.getElementById('settings-panel-audio-display');
            const game=document.getElementById('settings-panel-game');
            const aTab=document.getElementById('settings-tab-audio-display');
            const gTab=document.getElementById('settings-tab-game');
            modal.classList.add('hidden');
            await Promise.resolve();
            modal.classList.remove('hidden');
            await Promise.resolve();
            return {
                audioVisibility:getComputedStyle(audio).visibility,
                gameVisibility:getComputedStyle(game).visibility,
                audioSelected:aTab.getAttribute('aria-selected'),
                gameSelected:gTab.getAttribute('aria-selected')
            };
        })()`, returnByValue:true, awaitPromise:true
    });
    st=result.result.value;
    assert.strictEqual(st.audioVisibility, 'hidden', '設定を開き直した時に音・表示タブを持ち越している');
    assert.strictEqual(st.gameVisibility, 'visible', '設定を開き直した時にゲームタブへ戻らない');
    assert.strictEqual(st.audioSelected, 'false', '設定再表示時の音・表示aria-selectedが残っている');
    assert.strictEqual(st.gameSelected, 'true', '設定再表示時のゲームaria-selectedが更新されない');

    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const restartRow=document.getElementById('settings-restart-row');
            const restart=document.getElementById('settings-restart-btn');
            const note=document.getElementById('setting-display-mode-note');
            restartRow.classList.remove('hidden');
            note.textContent='変更は次回起動時に反映されます。［再起動］ですぐ反映できます。';
            document.getElementById('settings-tab-audio-display').click();
            const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
            const content=document.querySelector('#settings-modal .modal-content');
            const audioPanel=document.getElementById('settings-panel-audio-display');
            const footer=document.querySelector('#settings-modal .modal-footer');
            const restartStyle=getComputedStyle(restart);
            return {
                restartDisplay:restartStyle.display,
                restartBackground:restartStyle.backgroundImage,
                restart:rect(restart), restartRow:rect(restartRow), audioPanel:rect(audioPanel),
                close:rect(document.getElementById('settings-close-btn')),
                footer:rect(footer), content:rect(content),
                restartInsideAudio:audioPanel.contains(restart),
                restartInsideFooter:footer.contains(restart),
                clientHeight:content.clientHeight, scrollHeight:content.scrollHeight
            };
        })()`, returnByValue:true, awaitPromise:true
    });
    st=result.result.value;
    assert.notStrictEqual(st.restartDisplay, 'none', 'タイトル用再起動ボタンが表示できない');
    assert.strictEqual(st.restartInsideAudio, true, '再起動ボタンが設定内容パネル内にない');
    assert.strictEqual(st.restartInsideFooter, false, '再起動ボタンを設定footerへ置いている');
    assert.ok(st.restart.top >= st.restartRow.top - 1 && st.restart.bottom <= st.restartRow.bottom + 1, '再起動ボタンが設定行からはみ出す');
    assert.ok(st.restart.top >= st.audioPanel.top - 1 && st.restart.bottom <= st.audioPanel.bottom + 1, '再起動ボタンが音・表示パネルからはみ出す');
    assert.ok(st.restartBackground.includes('linear-gradient'), '再起動ボタンに設定項目用の赤系背景が適用されていない');
    assert.ok(st.close.top >= st.footer.top - 1 && st.close.bottom <= st.footer.bottom + 1, '閉じるボタンが設定footerからはみ出す');
    assert.ok(st.footer.bottom <= st.content.bottom + 1, '再起動表示時に設定footerがモーダル外へはみ出す');
    assert.ok(st.scrollHeight <= st.clientHeight + 1, `再起動案内表示時にスマホ設定へ隠れた縦はみ出しがある (${st.scrollHeight} > ${st.clientHeight})`);

    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.add('is-pc');
            const screen=document.getElementById('game-screen');
            screen.style.width='1280px';screen.style.height='720px';screen.style.transform='none';
            const content=document.querySelector('#settings-modal .modal-content');
            const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};};
            return {
                screen:rect(screen),content:rect(content),
                tabsDisplay:getComputedStyle(document.getElementById('settings-tabs')).display,
                audioDisplay:getComputedStyle(document.getElementById('settings-panel-audio-display')).display,
                gameDisplay:getComputedStyle(document.getElementById('settings-panel-game')).display,
                displayModeDisplay:getComputedStyle(document.querySelector('.setting-display-mode-row')).display
            };
        })()`, returnByValue:true, awaitPromise:true
    });
    st=result.result.value;
    assert.strictEqual(st.tabsDisplay, 'none', 'PC設定にスマホ用タブを表示しない');
    assert.notStrictEqual(st.audioDisplay, 'none', 'PC設定では音関連設定を従来どおり表示する');
    assert.notStrictEqual(st.gameDisplay, 'none', 'PC設定ではゲーム設定を従来どおり同じ画面に表示する');
    assert.strictEqual(st.displayModeDisplay, 'none', 'PCでは表示モード設定自体を非表示にする');
    assert.ok(st.content.top >= st.screen.top - 1 && st.content.bottom <= st.screen.bottom + 1, 'PC設定モーダルが画面外へはみ出す');
    // 本番のUIManagerが行う標準フッターの外出しを再現して、画面上の入力と位置を検査する。
    await cdp.call('Runtime.evaluate', {expression: `document.getElementById('settings-modal').appendChild(document.querySelector('#settings-modal .modal-footer')); true`,returnByValue:true});
    await verifyDifficultyInput(false);
    console.log('✓ 設定画面 ゲーム左・毎回ゲーム初期表示 / スマホ2タブ/PC単一画面 visual/layout regression');
}

async function validateLowMemoryPagerLayout(cdp) {
    const selectorViewJs = fs.readFileSync(path.join(ROOT, 'js', 'selector_modal_view.js'), 'utf8');
    const selectorScript = `<script>${selectorViewJs.replace(/<\/script/gi, '<\\/script')}<\/script>`;
    const html = fixtureHtml('low_memory_pager.html').replace('<!-- SELECTOR_VIEW_JS -->', selectorScript);
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
    const result = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            const view = new SelectorModalView(null);
            // 複数選択時の表示状態は製品の共通Viewで設定する。固定HTMLの初期hiddenは維持。
            view.setAssistState({ visible: true });
            const fit = view.fitListViewportToWholeRows(document.getElementById('selector-list'));
            const rect=id=>{const r=document.getElementById(id).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
            const pager=document.getElementById('selector-list-pager');
            const modal=document.querySelector('#selector-modal .modal-content').getBoundingClientRect();
            const footer=document.querySelector('#selector-modal .modal-footer').getBoundingClientRect();
            const list=document.getElementById('selector-list').getBoundingClientRect();
            const next=pager.querySelector('.low-memory-page-next').getBoundingClientRect();
            const prev=pager.querySelector('.low-memory-page-prev').getBoundingClientRect();
            const cs=getComputedStyle(pager);
            const confirm=document.getElementById('selector-confirm-btn').getBoundingClientRect();
            const assist=document.getElementById('selector-assist-btn').getBoundingClientRect();
            const back=document.getElementById('selector-back-btn').getBoundingClientRect();
            const pageBtnStyle=getComputedStyle(pager.querySelector('.low-memory-page-prev'));
            const rows=[...document.querySelectorAll('#selector-list .select-item')];
            const lastVisible=rows[Math.max(0, fit.itemRows - 1)].getBoundingClientRect();
            return {pager:rect('selector-list-pager'),modal:{top:modal.top,bottom:modal.bottom},footer:{top:footer.top,bottom:footer.bottom,left:footer.left,right:footer.right},list:{top:list.top,bottom:list.bottom,height:list.height},next:{width:next.width,height:next.height},prev:{width:prev.width,height:prev.height},display:cs.display,visibility:cs.visibility,confirm:{left:confirm.left,right:confirm.right},assist:{left:assist.left,right:assist.right},back:{left:back.left,right:back.right},pageBtn:{borderRadius:pageBtnStyle.borderRadius,filter:pageBtnStyle.filter,boxShadow:pageBtnStyle.boxShadow},fit,lastVisibleBottom:lastVisible.bottom};
        })()`, returnByValue:true, awaitPromise:true
    });
    const st=result.result.value;
    assert.notStrictEqual(st.display, 'none', '軽量一覧のページャーがdisplay:noneになっている');
    assert.notStrictEqual(st.visibility, 'hidden', '軽量一覧のページャーが非表示になっている');
    assert.ok(st.pager.height >= 34, `ページャーが潰れています (${st.pager.height}px)`);
    assert.ok(st.pager.top >= st.list.bottom - 1, 'ページャーはスクロール一覧の外側・直下に置く');
    assert.ok(st.pager.bottom <= st.footer.top + 1, 'ページャーは共通footerより上に収める');
    assert.ok(st.pager.top >= st.modal.top && st.pager.bottom <= st.modal.bottom, 'ページャーがモーダル外へはみ出す');
    assert.ok(st.prev.width >= 60 && st.next.width >= 60 && st.prev.height >= 28 && st.next.height >= 28, '前/次ボタンのタップ領域が小さすぎる');
    assert.ok(st.pageBtn.borderRadius === '4px', `モーダル内ページボタンは単純な矩形系にする (${st.pageBtn.borderRadius})`);
    assert.ok(st.pageBtn.filter === 'none' && st.pageBtn.boxShadow === 'none', 'モーダル内ページボタンへ外側装飾用の影/フィルタを持ち込まない');
    assert.ok(st.assist.right > st.assist.left, '補助ボタンが表示されていること');
    assert.ok(st.back.right <= st.assist.left + 1 && st.assist.right <= st.confirm.left + 1, 'スマホfooterでは戻る/閉じる・補助・決定の順で補助ボタンを中央に置く');
    assert.ok(st.back.left >= st.footer.left - 1 && st.confirm.right <= st.footer.right + 1, '3ボタンfooterが画面幅からはみ出さない');
    assert.ok(st.fit && st.fit.itemRows >= 1, '軽量一覧の完全表示行数を算出できていない');
    approx(st.lastVisibleBottom, st.list.bottom, 0.6, '軽量ページ送り一覧の最下段をviewport下端へ一致させる');

    const normalResult = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            const view=new SelectorModalView(null);
            const list=document.getElementById('selector-list');
            const pager=document.getElementById('selector-list-pager');
            document.documentElement.classList.remove('mobile-low-memory');
            list.classList.remove('low-memory-paged-list');
            list.classList.add('hide-native-scroll');
            pager.classList.add('hidden');
            while (list.querySelectorAll('.select-item').length < 20) {
                const src=list.querySelector('.select-item');
                list.querySelector('.list-inner-wrapper').appendChild(src.cloneNode(true));
            }
            view.resetListRowFit();
            const fit=view.fitListViewportToWholeRows(list);
            const rows=[...list.querySelectorAll('.select-item')];
            const lr=rows[Math.max(0,fit.itemRows-1)].getBoundingClientRect();
            const vr=list.getBoundingClientRect();
            return {fit,lastVisibleBottom:lr.bottom,listBottom:vr.bottom};
        })()`, returnByValue:true, awaitPromise:true
    });
    const normal=normalResult.result.value;
    assert.ok(normal.fit && normal.fit.itemRows >= 1, '通常スクロール一覧の完全表示行数を算出できていない');
    approx(normal.lastVisibleBottom, normal.listBottom, 0.6, '通常スクロール一覧の最下段をviewport下端へ一致させる');

    // PC固定論理画面は物理ウインドウに合わせて #game-screen 自体をtransform縮小する。
    // 一覧の収容行数は論理CSS pxで決め、表示倍率が変わっても増減してはならない。
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
    const scaledResult = await cdp.call('Runtime.evaluate', {
        expression: `(() => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.documentElement.classList.remove('mobile-low-memory');
            document.body.classList.add('is-pc');
            document.body.classList.remove('is-touch-input');
            const screen=document.getElementById('game-screen');
            screen.style.width='1280px';screen.style.height='720px';screen.style.position='absolute';screen.style.left='0';screen.style.top='0';screen.style.transformOrigin='top left';screen.style.transform='none';
            const pager=document.getElementById('selector-list-pager');
            pager.classList.add('hidden');
            const list=document.getElementById('selector-list');
            list.classList.remove('low-memory-paged-list');
            const view=new SelectorModalView(null);
            view.resetListRowFit();
            const normalFit=view.fitListViewportToWholeRows(list);
            const normalPhysicalRowHeight=list.querySelector('.select-item').getBoundingClientRect().height;
            view.resetListRowFit();
            screen.style.transform='scale(0.5)';
            const scaledFit=view.fitListViewportToWholeRows(list);
            const scaledPhysicalRowHeight=list.querySelector('.select-item').getBoundingClientRect().height;
            return {normalFit,scaledFit,normalPhysicalRowHeight,scaledPhysicalRowHeight};
        })()`, returnByValue:true, awaitPromise:true
    });
    const scaled=scaledResult.result.value;
    assert.ok(scaled.normalFit && scaled.scaledFit, 'PC一覧の倍率別行数を算出できていない');
    assert.strictEqual(scaled.scaledFit.itemRows, scaled.normalFit.itemRows, 'PC一覧の表示行数が物理ウインドウ倍率で変化する');
    approx(scaled.scaledFit.rowHeight, scaled.normalFit.rowHeight, 0.01, 'PC一覧の論理行高が物理ウインドウ倍率で変化する');
    assert.ok(scaled.scaledPhysicalRowHeight < scaled.normalPhysicalRowHeight * 0.75, 'テスト上でgame-screenの物理縮小が反映されていない');

    console.log('✓ 共通一覧 完全行フィット + PC論理行高倍率不変 + 軽量ページ送り操作・複数選択補助footer visual/layout regression');
}


async function validateSiegeLayout(cdp) {
    const html = fixtureHtml('siege_layout.html');
    const loadAt = async (width, height, isPc) => {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !isPc });
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();true`,
            returnByValue: true,
            awaitPromise: true
        });
        await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.body.classList.toggle('is-pc', ${isPc});
                const screen = document.getElementById('game-screen');
                screen.style.width = '${width}px';
                screen.style.height = '${height}px';
                screen.style.position = 'absolute';
                screen.style.left = '0';
                screen.style.top = '0';
                screen.style.transform = 'none';
                return true;
            })()`,
            returnByValue: true,
            awaitPromise: true
        });
        await new Promise(resolve => setTimeout(resolve, 80));
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                const rect = el => { const r = el.getBoundingClientRect(); return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}; };
                const style = el => { const s = getComputedStyle(el); return {display:s.display,overflow:s.overflow,padding:s.padding,gap:s.gap,minHeight:s.minHeight,fontSize:s.fontSize}; };
                const modalEl = document.getElementById('war-modal');
                const visualEl = document.getElementById('war-visual-area');
                const controlsEl = document.getElementById('war-controls');
                const buttonEl = document.querySelector('.war-controls-buttons .cmd-btn');
                const mainEl = document.querySelector('.main-army-box');
                const reinf = [...document.querySelectorAll('.war-reinf-card')].map(el => ({rect:rect(el),style:style(el)}));
                return {
                    modal: rect(modalEl),
                    visual: {rect:rect(visualEl),style:style(visualEl)},
                    controls: {rect:rect(controlsEl),style:style(controlsEl)},
                    button: {rect:rect(buttonEl),style:style(buttonEl)},
                    main: {rect:rect(mainEl),style:style(mainEl)},
                    reinf
                };
            })()`,
            returnByValue: true
        });
        return result.result.value;
    };

    const pc = await loadAt(1280, 720, true);
    approx(pc.modal.width, 1280, 0.5, 'PC攻城戦モーダル幅');
    approx(pc.modal.height, 720, 0.5, 'PC攻城戦モーダル高');
    approx(pc.controls.rect.height, 146, 0.75, 'PC攻城戦下部操作領域高');
    assert.ok(parseFloat(pc.button.style.minHeight) >= 48, 'PC攻城戦コマンドの最低高を維持する');
    assert.strictEqual(pc.main.style.display, 'grid', 'PC攻城戦本隊カードはgrid配置を維持する');
    assert.ok(pc.reinf.every(item => item.style.display === 'grid'), 'PC攻城戦援軍カードはgrid配置を維持する');
    assert.ok(pc.reinf.every(item => item.rect.left >= pc.modal.left - 1 && item.rect.right <= pc.modal.right + 1), 'PC攻城戦援軍カードを画面外へ出さない');
    assert.ok(pc.visual.rect.bottom <= pc.controls.rect.top + 1, 'PC攻城戦の戦場と操作領域を重ねない');
    assert.ok(pc.controls.rect.bottom <= pc.modal.bottom + 1, 'PC攻城戦操作領域を画面内へ収める');

    const mobile = await loadAt(360, 640, false);
    approx(mobile.modal.width, 360, 0.5, 'スマホ攻城戦モーダル幅');
    approx(mobile.modal.height, 640, 0.5, 'スマホ攻城戦モーダル高');
    approx(mobile.controls.rect.height, 92, 0.75, 'スマホ攻城戦下部操作領域高');
    assert.strictEqual(mobile.controls.style.overflow, 'hidden', 'スマホ攻城戦下部操作領域は固定高内へ収める');
    assert.ok(parseFloat(mobile.button.style.minHeight) >= 38, 'スマホ攻城戦コマンドの最低高を維持する');
    assert.strictEqual(mobile.main.style.display, 'flex', 'スマホ攻城戦本隊カードは既存flex配置を維持する');
    assert.ok(mobile.reinf.every(item => item.style.display === 'flex'), 'スマホ攻城戦援軍カードは既存flex配置を維持する');
    assert.ok(mobile.reinf.every(item => item.rect.left >= mobile.modal.left - 1 && item.rect.right <= mobile.modal.right + 1), 'スマホ攻城戦援軍カードを画面外へ出さない');
    assert.ok(mobile.visual.rect.bottom <= mobile.controls.rect.top + 4, 'スマホ攻城戦の戦場と操作領域を大きく重ねない');
    assert.ok(mobile.controls.rect.bottom <= mobile.modal.bottom + 1, 'スマホ攻城戦操作領域を画面内へ収める');

    console.log('✓ 攻城戦 PC/スマホ最終computed layout visual regression');
}


async function validateTitleMenuStability(cdp) {
    const html = fixtureHtml('title_menu.html');
    const checkAt = async (width, height, isPc) => {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !isPc });
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc', ${isPc});true`,
            returnByValue: true,
            awaitPromise: true
        });
        await new Promise(resolve => setTimeout(resolve, 80));
        const read = async () => {
            const result = await cdp.call('Runtime.evaluate', {
                expression: `(() => {
                    const rect = el => { const r = el.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,height:r.height,left:r.left}; };
                    return {
                        brand: rect(document.querySelector('.title-brand')),
                        content: rect(document.querySelector('.title-content')),
                        menu: rect(document.querySelector('.title-menu')),
                        main: rect(document.getElementById('menu-buttons')),
                        info: rect(document.getElementById('title-info-menu')),
                        start: rect(document.getElementById('start-btn')),
                        terms: rect(document.getElementById('title-terms-btn')),
                        credit: rect(document.getElementById('title-credit-btn'))
                    };
                })()`,
                returnByValue: true
            });
            return result.result.value;
        };
        const before = await read();
        await cdp.call('Runtime.evaluate', {
            expression: `document.getElementById('menu-buttons').classList.add('hidden');document.getElementById('title-info-menu').classList.remove('hidden');true`,
            returnByValue: true
        });
        const after = await read();
        approx(after.brand.top, before.brand.top, 0.25, `${isPc ? 'PC' : 'スマホ'}: 情報切替後もロゴ領域Y位置を固定する`);
        approx(after.content.top, before.content.top, 0.25, `${isPc ? 'PC' : 'スマホ'}: タイトル外枠Y位置を固定する`);
        approx(after.menu.top, before.menu.top, 0.25, `${isPc ? 'PC' : 'スマホ'}: メニュー領域Y位置を固定する`);
        approx(after.info.height, before.main.height, 0.25, `${isPc ? 'PC' : 'スマホ'}: 情報メニューと通常メニューの総高さを一致させる`);
        approx(after.terms.top, before.start.top, 0.25, `${isPc ? 'PC' : 'スマホ'}: 利用規約とはじめからの先頭位置を一致させる`);
        assert.ok(after.credit.top >= after.terms.bottom, `${isPc ? 'PC' : 'スマホ'}: 利用規約とクレジットを重ねない`);
        assert.ok(after.credit.bottom <= after.info.bottom + 0.5, `${isPc ? 'PC' : 'スマホ'}: クレジットを情報メニュー内に収める`);
    };
    await checkAt(1200, 800, true);
    await checkAt(390, 844, false);
    console.log('✓ タイトル 通常/情報メニュー差し替え時のロゴ・先頭ボタン位置固定 visual/layout regression');
}

async function validateMapCompositor(cdp) {
    // 実物の3140x2440地図画像、共通CSS、勢力Canvas、城カード、coverを使って
    // PC・スマホ・低メモリスマホそれぞれの合成下地が残ることを確認する。
    // テストランナーはabout:blank上にfixtureを描画するため、外部URLへの遷移を使わず
    // 実画像をdata URIで埋め込む。HTTP/fileの権限差でブラウザ試験が揺れないようにする。
    const imgUrl = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'data', 'images', 'map', 'japan_map.png')).toString('base64');
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8')
        .replace("url('../data/images/map/japan_map.png')", `url('${imgUrl}')`);
    const html = fs.readFileSync(path.join(ROOT, 'tests', 'visual', 'map_compositor.html'), 'utf8')
        .replace('<link rel="stylesheet" href="../../css/style.css">', `<style>${css}</style>`)
        .replace('src="../../data/images/map/japan_map.png"', `src="${imgUrl}"`);
    await cdp.call('Runtime.evaluate', {
        expression: `document.open(); document.write(${JSON.stringify(html)}); document.close(); true`,
        returnByValue: true
    });
    const cases = [
        { width: 1280, height: 720, pc: true, low: false },
        { width: 390, height: 844, pc: false, low: false },
        { width: 360, height: 640, pc: false, low: true }
    ];
    for (const c of cases) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {
            width: c.width, height: c.height, deviceScaleFactor: 1, mobile: !c.pc
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `new Promise(async (resolve, reject) => {
                const start = Date.now();
                while(typeof window.verifyMapLayers !== 'function' && Date.now() - start < 8000) await new Promise(r => setTimeout(r, 30));
                if(typeof window.verifyMapLayers !== 'function') { reject(Error('map fixture did not load')); return; }
                try { resolve(await window.verifyMapLayers(${c.pc}, ${c.low})); }
                catch(e) { reject(e); }
            })`,
            returnByValue: true, awaitPromise: true
        });
        assert.ok(result.result && !result.exceptionDetails, '地図の実ブラウザ描画テストが例外終了しました: ' + JSON.stringify(result));
        const row = result.result.value;
        assert.strictEqual(row.pc, c.pc);
        assert.strictEqual(row.imgNaturalWidth, 3140, '原寸地図画像のロードが成功する');
        assert.strictEqual(row.imgDisplay, c.pc ? 'none' : 'block', 'PCはCSS下地、スマホはImage下地');
        assert.strictEqual(row.background.startsWith('url("data:image/png;base64,'), c.pc, 'PCだけmap-containerの背景画像を使用');
        assert.strictEqual(row.scrollDisplay, 'flex', '最終coverを閉じた際に地図スクロールを復旧');
        assert.ok(row.castlePresent, 'cover切替を繰り返しても城カードDOMは消失しない');
        assert.strictEqual(row.scrollLeft, 100, 'スクロールX座標を保持する');
        assert.strictEqual(row.scrollTop, 100, 'スクロールY座標を保持する');
        const shot = await cdp.call('Page.captureScreenshot', { format: 'png', fromSurface: true });
        assert.ok(Buffer.from(shot.data, 'base64').length > 18000, '地図が単色背景のみになっていない');
    }
    console.log('✓ PC・スマホ・低メモリスマホ 実画像/Canvas/城カード + モーダル20回切替 visual regression');
}


// 実ブラウザでも共通ロード幕の完了条件を検証する。
// PC・スマホとも「ロード幕解除後にモーダル外形が変化する」回帰を防ぐ。
async function validateLoadingPresentation(cdp) {
    const source = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const start = source.indexOf('    showLoadingScreen(');
    const end = source.indexOf('    // タイトル画面の「続きから／ロード」', start);
    const classSource = `class TestLoadingUI {${source.slice(start, end)}} window.TestLoadingUI = TestLoadingUI;`;
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body class="is-pc">
        <div id="game-screen" style="width:1280px;height:720px;position:relative;">
            <div id="global-loading-screen" class="hidden"><div class="loading-stage">NOW LOADING</div></div>
            <div id="test-modal" class="modal hidden"><div class="modal-content" id="test-modal-content" style="width:280px;">
                <h3>準備中</h3><div id="later-child"></div></div><div class="modal-footer">決定</div></div>
        </div></body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();${classSource}\ntrue;`,
            returnByValue: true, awaitPromise: true
        });
        const init = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.body.classList.toggle('is-pc', ${pc});
                const ui = new TestLoadingUI();
                ui.globalLoadingScreen = document.getElementById('global-loading-screen');
                window.testLoadingUI = ui;
                window.dismissResult = undefined;
                ui.showLoadingScreen('準備中', 5);
                let release;
                ui.trackLoadingTask(new Promise(resolve => { release = resolve; }));
                window.releaseModal = release;
                ui.hideLoadingScreen().then(result => { window.dismissResult = result; });
                return !ui.globalLoadingScreen.classList.contains('hidden');
            })()`, returnByValue: true
        });
        assert.strictEqual(init.result.value, true, '準備が完了するまではロード幕を表示');
        await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                const modal = document.getElementById('test-modal');
                const inner = document.getElementById('test-modal-content');
                modal.classList.remove('hidden');
                inner.style.width = '420px';
                document.getElementById('later-child').textContent = 'あとから追加された説明と操作';
                return true;
            })()`, returnByValue: true
        });
        // 画面変更後でも非同期部品生成が終わる前にロード幕が消えてはいけない。
        await new Promise(resolve => setTimeout(resolve, 100));
        const stillCovered = await cdp.call('Runtime.evaluate', {
            expression: `!document.getElementById('global-loading-screen').classList.contains('hidden')`, returnByValue: true
        });
        assert.strictEqual(stillCovered.result.value, true, '非同期のモーダル生成中はロード幕を保持する');
        await cdp.call('Runtime.evaluate', { expression: 'window.releaseModal();true', returnByValue: true });
        const final = await cdp.call('Runtime.evaluate', {
            expression: `new Promise(resolve => {
                const done = () => {
                    if (window.dismissResult !== undefined) {
                        const rect = document.getElementById('test-modal-content').getBoundingClientRect();
                        resolve({ closed: document.getElementById('global-loading-screen').classList.contains('hidden'),
                            width: rect.width, text: document.getElementById('later-child').textContent, result: window.dismissResult });
                    } else requestAnimationFrame(done);
                };
                done();
            })`, returnByValue: true, awaitPromise: true
        });
        assert.strictEqual(final.result.value.closed, true, 'モーダル完成後だけ幕が閉じる');
        assert.strictEqual(final.result.value.result, true);
        assert.ok(final.result.value.width >= (pc ? 400 : 310), '追加後のモーダルの寸法が確定している');
        assert.ok(final.result.value.text.includes('あとから追加'), '追加要素もロード幕の内側で生成済み');
    }
    console.log('✓ r490 ロード画面終了はPC/スマホの追加モーダル完成・レイアウト安定後 (実ブラウザ)');
}

// r492: CSS ::before背景画像はDOMの<img>に現れない。実ブラウザのcomputedStyleで
// 城アイコンを拾い、load/decodeを終える前にロード幕が開かないことを検証する。
async function validateCastleIconLoading(cdp) {
    const source = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const start = source.indexOf('    showLoadingScreen(');
    const end = source.indexOf('    // タイトル画面の「続きから／ロード」', start);
    const dataSource = fs.readFileSync(path.join(ROOT, 'js', 'data_manager.js'), 'utf8');
    const classSource = `window.TestLoadingUI = class TestLoadingUI {${source.slice(start, end)}};`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        const html = `<!doctype html><html><head><style>
          .hidden{display:none!important}#game-screen{position:relative;width:100%;height:100%}
          .castle-card{width:40px;height:40px;position:relative}
          .castle-card::before{content:"";position:absolute;inset:0;background-image:var(--icon-bg);background-size:contain}
          #global-loading-screen{position:absolute;inset:0;background:#111;z-index:900}
          </style></head><body><div id="game-screen">
          <div id="test-castle" class="castle-card"></div><div id="global-loading-screen" class="hidden"></div>
          </div></body></html>`;
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();${`(new Function(${JSON.stringify(dataSource)}))();`}${classSource}true`, returnByValue: true
        });
        const started = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle r="8" cx="8" cy="8" fill="red"/></svg>'],{type:'image/svg+xml'});
                const url = URL.createObjectURL(svg);
                document.documentElement.style.setProperty('--icon-bg', 'url("'+url+'")');
                window.pendingIcons=[];
                window.Image = class {
                    set src(value) { if (value) window.pendingIcons.push(this); this._src=value; }
                    get src() { return this._src; }
                    decode() { return new Promise(resolve => { this.finishDecode=resolve; }); }
                };
                const ui = new TestLoadingUI();
                ui.globalLoadingScreen = document.getElementById('global-loading-screen');
                window.ui=ui;window.done=undefined;
                ui.showLoadingScreen();
                ui.hideLoadingScreen().then(ok=>{window.done=ok;});
                return {covered:!ui.globalLoadingScreen.classList.contains('hidden')};
            })()`, returnByValue: true
        });
        assert.ok(started.result.value.covered);
        await new Promise(resolve => setTimeout(resolve, 150));
        const before = await cdp.call('Runtime.evaluate', {
            expression: `({covered:!ui.globalLoadingScreen.classList.contains('hidden'),
                imageCount:pendingIcons.length, iconCount:document.querySelectorAll('.castle-card').length, html:document.body.innerHTML.slice(0,400), css:document.querySelector('.castle-card') ? getComputedStyle(document.querySelector('.castle-card'),'::before').backgroundImage : 'missing'})`, returnByValue: true
        });
        assert.ok(before.result && before.result.value, '実ブラウザの取得に失敗: '+JSON.stringify(before));
        assert.strictEqual(before.result.value.imageCount, 1, 'CSS擬似要素のアイコン画像を抽出');
        assert.strictEqual(before.result.value.covered, true, '城アイコン読み込み中はロード幕を保持');
        assert.ok(before.result.value.css.includes('blob:'), 'CSSから実際の背景画像URLを取得');
        await cdp.call('Runtime.evaluate', { expression: 'pendingIcons[0].onload();true', returnByValue: true });
        await new Promise(resolve => setTimeout(resolve, 70));
        const still = await cdp.call('Runtime.evaluate', {
            expression: '(!ui.globalLoadingScreen.classList.contains("hidden") && pendingIcons[0].onload === null && pendingIcons[0].onerror === null)', returnByValue: true
        });
        assert.strictEqual(still.result.value, true, '画像decode中もロード幕を保持');
        await cdp.call('Runtime.evaluate', { expression: 'pendingIcons[0].finishDecode();true', returnByValue: true });
        const complete = await cdp.call('Runtime.evaluate', {
            expression: `new Promise(resolve=>{let frames=0;const tick=()=>{
                if(window.done!==undefined)resolve({done:window.done,covered:!ui.globalLoadingScreen.classList.contains('hidden')});
                else if(++frames>100)resolve({timeout:true});else requestAnimationFrame(tick);
            };tick();})`, returnByValue: true, awaitPromise: true
        });
        assert.deepStrictEqual(complete.result.value, { done: true, covered: false });
    }
    console.log('✓ r492 PC/スマホ CSS擬似要素の拠点アイコン読込・decode完了後にロード幕解除 (実ブラウザ)');
}

// r493: 通常の<img>はcomplete=trueでもdecodeが未完了の場合がある。
// 画面が安定していても画像デコード完了前に幕が消えないことを実ブラウザで確認する。
async function validateDomImageDecode(cdp) {
    const source = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const start = source.indexOf('    showLoadingScreen(');
    const end = source.indexOf('    // タイトル画面の「続きから／ロード」', start);
    const classSource = `window.TestLoadingUI = class TestLoadingUI {${source.slice(start, end)}};`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        const html = `<!doctype html><html><head><style>.hidden{display:none!important}
            #game-screen{width:100%;height:100%}img{display:block;width:80px;height:80px}
            #global-loading-screen{position:fixed;inset:0;background:#111;z-index:999}</style></head>
            <body><div id="game-screen"><img id="preview"><div id="global-loading-screen" class="hidden"></div></div></body></html>`;
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();${classSource}true`, returnByValue: true
        });
        const started = await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                const img=document.getElementById('preview');
                const svg='<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="red"/></svg>';
                img.src='data:image/svg+xml,'+encodeURIComponent(svg);
                await new Promise((resolve,reject)=>{if(img.complete && img.naturalWidth) return resolve(); img.onload=resolve;img.onerror=reject;});
                img.decode=()=>new Promise(resolve=>{window.releaseDecode=resolve;});
                const ui=new TestLoadingUI();ui.globalLoadingScreen=document.getElementById('global-loading-screen');
                window.ui=ui;window.dismissResult=undefined;
                ui.showLoadingScreen();ui.hideLoadingScreen().then(ok=>{window.dismissResult=ok;});
                return {complete:img.complete,loaded:img.naturalWidth>0,covered:!ui.globalLoadingScreen.classList.contains('hidden')};
            })()`, returnByValue: true, awaitPromise: true
        });
        assert.ok(started.result.value.complete && started.result.value.loaded && started.result.value.covered);
        await new Promise(resolve => setTimeout(resolve, 140));
        const before = await cdp.call('Runtime.evaluate', {
            expression: `({covered:!ui.globalLoadingScreen.classList.contains('hidden'), pending:typeof releaseDecode==='function'})`, returnByValue: true
        });
        assert.strictEqual(before.result.value.covered, true, '通常imgのdecode完了前に幕を閉じない');
        assert.strictEqual(before.result.value.pending, true, '既読の通常imgにもdecodeを適用する');
        await cdp.call('Runtime.evaluate', { expression: 'releaseDecode();true', returnByValue: true });
        const finished = await cdp.call('Runtime.evaluate', {
            expression: `new Promise(resolve=>{let n=0;const tick=()=>{if(window.dismissResult!==undefined)
                resolve({done:window.dismissResult,covered:!ui.globalLoadingScreen.classList.contains('hidden')});
                else if(++n>100)resolve({timeout:true});else requestAnimationFrame(tick);};tick();})`,
            returnByValue: true, awaitPromise: true
        });
        assert.deepStrictEqual(finished.result.value, {done:true,covered:false});
    }
    console.log('✓ r493 PC/スマホ 通常imgのdecode完了後にロード幕解除 (実ブラウザ)');
}


// r602: 連続台詞で同じ顔画像を張り替えない。スマホWebViewでの画像の再合成を避ける。
// 共通会話・面談の両方を実ブラウザDOMの要素同一性で検証する。
async function validateDialogPortraitReuse(cdp) {
    const settingsSource = fs.readFileSync(path.join(ROOT, 'js', 'user_settings.js'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const interviewSource = fs.readFileSync(path.join(ROOT, 'js', 'interview_view.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
        <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
        <div id="dialog-message" class="message-area"></div>
        <div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div></div>
        </div><div class="modal-footer"><button id="dialog-btn-ok">進む</button></div></div></div>
        <div id="interview-face-test"><div id="interview-name"></div><div id="interview-face"></div></div>
        </body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        const loaded = await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${pc});
                (()=>{${settingsSource}\n${uiSource}\n${interviewSource}\nwindow.DialogPortraitTestClasses={UIManager,InterviewView};})(); true`, returnByValue: true
        });
        if (loaded.exceptionDetails) throw new Error('連続会話fixture読み込み失敗: '+JSON.stringify(loaded.exceptionDetails));
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                const portrait=(color)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="85" height="85"><rect width="85" height="85" fill="'+color+'"/></svg>');
                const img1=document.createElement('img');img1.src=portrait('red');
                const img2=document.createElement('img');img2.src=portrait('blue');await new Promise(r=>setTimeout(r,120));
                const ui=Object.create(window.DialogPortraitTestClasses.UIManager.prototype);
                ui.game={isWatchMode:false};ui.dialogQueue=[];ui.isDialogShowing=false;
                ui._dialogGeneration=0;ui._dialogGuardHeld=false;
                ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};ui.completeVisualHandoff=()=>{};
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:(ui._testFace || img1).cloneNode(false),rightImg:null});
                const opts={isEvent:true,leftName:'武将甲',leftFace:'portrait'};
                const yieldQueue=()=>new Promise(r=>setTimeout(r,35));
                ui.showDialog('最初の文章',false,()=>{},null,opts);await yieldQueue();
                const modal=document.getElementById('dialog-modal');
                const faceRoot=document.getElementById('dialog-left-face');
                const start=faceRoot.querySelector('img');
                const changes=[];const mo=new MutationObserver(list=>{for(const x of list){if(x.type==='childList')changes.push([x.addedNodes.length,x.removedNodes.length]);}});
                mo.observe(faceRoot,{childList:true});
                modal.dispatchEvent(new MouseEvent('click',{bubbles:true}));
                ui.showDialog('続く文章',false,()=>{},null,opts);
                await yieldQueue();
                const sameFace=start===faceRoot.querySelector('img');
                const sameText=document.getElementById('dialog-message').textContent;
                const sameVisibility=!modal.classList.contains('hidden');
                const changesOnSame=changes.length;
                ui._testFace=img2;
                modal.dispatchEvent(new MouseEvent('click',{bubbles:true}));
                ui.showDialog('別の話者',false,()=>{},null,{...opts,leftName:'武将乙',leftFace:'different'});
                await yieldQueue();
                const changedFace=start!==faceRoot.querySelector('img');
                const changedSrc=faceRoot.querySelector('img')?.getAttribute('src');
                mo.disconnect();
                const interview=Object.create(window.DialogPortraitTestClasses.InterviewView.prototype);
                interview.dialogFace=document.getElementById('interview-face');
                interview.dialogName=document.getElementById('interview-name');
                interview.dialogName.classList.add('hidden');
                window.StatPresenter={safeFaceIconPath:v=>v};
                const b={name:'武将甲',faceIcon:portrait('red')};
                interview._renderConversationFace(b);
                const first=interview.dialogFace.querySelector('img');
                let mutations=0;
                const im=new MutationObserver(list=>{mutations+=list.length});
                im.observe(interview.dialogFace,{childList:true});
                interview._renderConversationFace(b);
                const interviewSame=interview.dialogFace.querySelector('img')===first;
                await Promise.resolve();
                const mutationsSame=mutations;
                interview._renderConversationFace({name:'武将乙',faceIcon:portrait('blue')});
                const interviewChanged=interview.dialogFace.querySelector('img')!==first;
                interview._renderConversationFace(null,true);
                const interviewCleared=interview.dialogFace.querySelector('img')===null;
                im.disconnect();
                return {sameFace,sameText,sameVisibility,changesOnSame,changedFace,changedSrc,
                    interviewSame,mutationsSame,interviewChanged,interviewCleared};
            })()`, returnByValue: true, awaitPromise: true
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' '+JSON.stringify(result.exceptionDetails.exception));
        const r = result.result?.value;
        assert.ok(r, '共通会話の比較結果を取得');
        assert.strictEqual(r.sameFace, true, '同じ顔の台詞送りはimg要素を保持');
        assert.strictEqual(r.sameText, '続く文章', '文章は切り替わる');
        assert.strictEqual(r.sameVisibility, true, '会話画面を閉じずに文章を更新');
        assert.strictEqual(r.changesOnSame, 0, '同じ顔のDOM張替えなし');
        assert.strictEqual(r.changedFace, true, '話者の顔が変わったときだけ画像を更新');
        assert.ok(r.changedSrc.includes('blue'), '別の顔へ切り替わる');
        assert.strictEqual(r.interviewSame, true, '面談でも同じ顔DOMを維持');
        assert.strictEqual(r.mutationsSame, 0, '面談でも同じ顔のDOM張替えなし');
        assert.strictEqual(r.interviewChanged, true, '面談で異なる顔は切り替わる');
        assert.strictEqual(r.interviewCleared, true, '面談のナレーションは顔を消す');
    }
    console.log('✓ r602 PC/スマホ 連続会話・面談の同一顔画像DOMを保持する visual regression');
}


// r943: 端末負荷で年初の各段階が長引いても、通知の表示開始までに全件を
// 既存UIキューへ登録し、会話と会話の間に背景の空白フレームを出さない。
async function validateAnnualNotificationBatchHandoff(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const lifeSource = fs.readFileSync(path.join(ROOT, 'js', 'life_system.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
            <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
            <div id="dialog-message" class="message-area"></div>
            <div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div>
        </div></div><div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div>
        </body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        const loaded = await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${pc});
                (()=>{ ${uiSource}\n${lifeSource}\nwindow.AnnualBatchTestClasses={UIManager,LifeSystem}; })(); true`, returnByValue: true
        });
        if (loaded.exceptionDetails) throw new Error('年初通知fixture読み込み失敗: '+JSON.stringify(loaded.exceptionDetails));
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                const ui=Object.create(window.AnnualBatchTestClasses.UIManager.prototype);
                ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
                ui._dialogGuardHeld=false;
                ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
                ui.completeVisualHandoff=()=>{};
                ui.prepareCoveredViewForOpen=modal=>modal.classList.remove('hidden');
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
                const game={phase:'game',year:1560,month:1,ui,bushos:[],princesses:[],isWatchMode:false,
                    turnManager:{captureTurnFlowGeneration:()=>1,isTurnFlowGenerationCurrent:n=>n===1}};
                ui.game=game;
                const life=new window.AnnualBatchTestClasses.LifeSystem(game);
                const trace=[];
                life.updateAllBushosAgeCooperatively=async()=>{};
                life._yieldToBrowserForLife=()=>new Promise(resolve=>setTimeout(resolve,350));
                life.checkBirth=async queue=>{trace.push('birth');queue.push('元服のお知らせ');};
                life.checkNameChange=async queue=>{trace.push('rename');queue.push('改名のお知らせ');};
                life.checkFaceChange=()=>{};
                life.checkRandomPrincessAppearance=async queue=>{trace.push('princess');queue.push('姫誕生のお知らせ');};
                const run=life.processStartMonth();
                const modal=document.getElementById('dialog-modal');
                const text=document.getElementById('dialog-message');
                const frames=[];
                let record=false;
                const sample=()=>{
                    if(!record)return;
                    frames.push({visible:!modal.classList.contains('hidden'), text:text.textContent});
                    requestAnimationFrame(sample);
                };
                const waitFor=async expected=>{
                    for(let i=0;i<350;i++){
                        if(!modal.classList.contains('hidden') && text.textContent===expected)return true;
                        await new Promise(resolve=>setTimeout(resolve,10));
                    }
                    return false;
                };
                const names=['元服のお知らせ','改名のお知らせ','姫誕生のお知らせ'];
                const seen=[];
                if(!await waitFor(names[0]))return {error:'最初の年初通知が表示されない',trace};
                record=true;requestAnimationFrame(sample);
                for(let i=0;i<names.length;i++){
                    // 各通知を実際に少なくとも1フレーム表示し、空白paint監視を空集合にしない。
                    await new Promise(resolve=>requestAnimationFrame(resolve));
                    seen.push(text.textContent);
                    const btn=document.getElementById('dialog-btn-ok');
                    if(!btn) return {error:'会話操作ボタン欠落',trace};
                    btn.click();
                    if(i+1<names.length && !await waitFor(names[i+1]))return {error:'次の年初通知が表示されない',trace};
                }
                record=false;
                await run;
                return {trace,seen,gapFrames:frames.filter(f=>!f.visible).length,frames:frames.length};
            })()`, returnByValue: true, awaitPromise: true
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception));
        const r = result.result?.value;
        assert.ok(r && !r.error, `年初通知 ${pc?'PC':'スマホ'}: ${JSON.stringify(r)}`);
        assert.deepStrictEqual(r.trace, ['birth','rename','princess'], '年初判定順序');
        assert.deepStrictEqual(r.seen, ['元服のお知らせ','改名のお知らせ','姫誕生のお知らせ'], '通知の文字列と順序');
        assert.strictEqual(r.gapFrames, 0, `${pc?'PC':'スマホ'}: 年初通知間の空白paint`);
        assert.ok(r.frames >= 3, '各通知中の実paintを最低3フレーム監視する');
    }
    console.log('✓ r943 年初の処理待機700msでも元服→改名→姫誕生の会話間0空白paint (PC/スマホ)');
}

async function validateMonthEndDeathDialogHandoff(cdp) {
    // 月末の死亡は後継者選定・史実イベントを挟むため先行一括計算しない。
    // 通知の間に350msの処理があっても会話枠を見せたまま後続へ引き渡す。
    const html = fixtureHtml('dialog_confirm.html');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const lifeSource = fs.readFileSync(path.join(ROOT, 'js', 'life_system.js'), 'utf8');
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:!pc});
        const loaded = await cdp.call('Runtime.evaluate', {expression:`document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.toggle('is-pc', ${pc});
            document.getElementById('dialog-modal').classList.add('hidden');
            (()=>{ ${uiSource}\n${lifeSource}\nwindow.MonthEndTestClasses={UIManager,LifeSystem}; })(); true`, returnByValue:true});
        if (loaded.exceptionDetails) throw new Error('月末通知fixture読み込み失敗: '+JSON.stringify(loaded.exceptionDetails));
        const result = await cdp.call('Runtime.evaluate', {expression:`(async () => {
            const ui=Object.create(window.MonthEndTestClasses.UIManager.prototype);
            ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;ui._dialogGuardHeld=false;
            ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
            ui.completeVisualHandoff=()=>{};
            ui.prepareCoveredViewForOpen=modal=>modal.classList.remove('hidden');
            ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
            const game={phase:'game',year:1575,month:12,ui,isWatchMode:false,
                turnManager:{captureTurnFlowGeneration:()=>1,isTurnFlowGenerationCurrent:n=>n===1}};
            ui.game=game;
            const life=new window.MonthEndTestClasses.LifeSystem(game);
            const trace=[];
            life.checkDeath=async()=>{
                trace.push('deathA');
                await ui.showDialogAsync('武将Aが死亡しました');
                trace.push('succession-and-event');
                await new Promise(resolve=>setTimeout(resolve,350));
                trace.push('deathB');
                await ui.showDialogAsync('武将Bが死亡しました');
            };
            const run=life.processEndMonth();
            const modal=document.getElementById('dialog-modal');
            const body=document.getElementById('dialog-message');
            const waitFor=async label=>{
                for(let i=0;i<350;i++){
                    if(!modal.classList.contains('hidden')&&body.textContent===label)return true;
                    await new Promise(resolve=>setTimeout(resolve,10));
                }
                return false;
            };
            if(!await waitFor('武将Aが死亡しました'))return {error:'最初の死亡通知が出ない',trace};
            const frames=[];
            let recording=true;
            const sample=()=>{
                if(!recording)return;
                frames.push({visible:!modal.classList.contains('hidden'),text:body.textContent});
                requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
            await new Promise(resolve=>requestAnimationFrame(resolve));
            const first=document.getElementById('dialog-btn-ok');
            if(!first)return {error:'最初の決定ボタンがない',trace};
            first.click();
            if(!await waitFor('武将Bが死亡しました'))return {error:'後続の死亡通知が出ない',trace};
            await new Promise(resolve=>requestAnimationFrame(resolve));
            recording=false;
            const holdCountBeforeFinalClick=ui._dialogHandoffHoldCount;
            document.getElementById('dialog-btn-ok').click();
            await run;
            return {trace,frames:frames.length,gapFrames:frames.filter(x=>!x.visible).length,
                holdCountBeforeFinalClick,holdCountFinal:ui._dialogHandoffHoldCount};
        })()`,returnByValue:true,awaitPromise:true});
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text+' '+JSON.stringify(result.exceptionDetails.exception));
        const r=result.result?.value;
        assert.ok(r && !r.error, `月末死亡通知 ${pc?'PC':'スマホ'}: ${JSON.stringify(r)}`);
        assert.deepStrictEqual(r.trace,['deathA','succession-and-event','deathB'],'死亡・後続判定の実行順序');
        assert.strictEqual(r.gapFrames,0,`${pc?'PC':'スマホ'}: 月末死亡通知間の空白paint`);
        assert.ok(r.frames>=8,`通知間350msの実paintを監視した: ${r.frames}`);
        assert.strictEqual(r.holdCountBeforeFinalClick,1);
        assert.strictEqual(r.holdCountFinal,0);
    }
    console.log('✓ r944 月末の死亡2通知間に350msの後続処理があっても空白paint 0 (PC/スマホ)');
}

async function validateDiplomacyQuantityHandoff(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const sliderSource = fs.readFileSync(path.join(ROOT, 'js', 'ui_slider.js'), 'utf8');
    const settingsSource = fs.readFileSync(path.join(ROOT, 'js', 'user_settings.js'), 'utf8');
    const start = sliderSource.indexOf('this.ui.quantityConfirmBtn.onclick = async () => {');
    const end = sliderSource.indexOf('\n        const cancelBtn = this.ui.quantityModal.querySelector', start);
    assert.ok(start >= 0 && end > start);
    const handler = sliderSource.slice(start, end);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="quantity-modal" class="modal"><div class="modal-content quantity-content"><button id="qty-confirm">金額を決定</button></div></div>
        <div id="selector-modal" class="modal hidden"></div>
        <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
        <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
        <div id="dialog-message" class="message-area"></div>
        <div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div></div>
        </div><div class="modal-footer"><button id="dialog-btn-ok">進む</button></div></div></div></body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc', ${pc});new Function(${JSON.stringify(settingsSource)})();window.__r603UIManager=(new Function(${JSON.stringify(uiSource + '\nreturn UIManager;')}))();true`,
            returnByValue: true
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(async () => {
                const ui=Object.create(window.__r603UIManager.prototype);
                ui.game={isWatchMode:false};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
                ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
                ui._prepareDialogFaces=()=>new Promise(r=>setTimeout(()=>r({leftImg:null,rightImg:null}),80));
                ui.quantityModal=document.getElementById('quantity-modal');
                if(!ui.quantityModal) throw new Error('no qty DOM: '+document.body.innerHTML.slice(0,170));
                ui.quantityConfirmBtn=document.getElementById('qty-confirm');
                if(!ui.quantityConfirmBtn) throw new Error('no button DOM: '+document.body.innerHTML.slice(0,170));
                ui.info={closeCommonModal(){}};
                ui.cancelCoveredClose=()=>{};
                ui.closeCoveredViewAfterRecovery=(_el, opts)=>{if(opts.afterHide)opts.afterHide();return Promise.resolve(true)};
                const events=[];
                const game={commandSystem:{handleQuantitySelection(){events.push('command');setTimeout(()=>ui.showDialog('交渉が始まりました',false,()=>{},null,{leftName:'使者'}),70)}}};
                const self={ui,game};
                const deps={type:'goodwill',extraData:{returnToParentSelector:true},selectionExtraData:{},parentSelectorSuspended:true,quantityOwnsAIGuardHide:false,
                    inputs:{gold:{num:{value:'500'}}},targetId:2,data:[1],checkValidQuantity(){},cancelQuantityUIUpdate(){},
                    finishQuantityModalClose(){ui.quantityModal.classList.add('hidden');},closeQuantityModal(){ui.quantityModal.classList.add('hidden');}};
                const handler=${JSON.stringify(handler)};
                const build=new Function('deps','const {type,extraData,selectionExtraData,parentSelectorSuspended,quantityOwnsAIGuardHide,inputs,targetId,data,checkValidQuantity,cancelQuantityUIUpdate,finishQuantityModalClose,closeQuantityModal}=deps;let confirming=false;const quantityContent=this.ui.quantityModal.querySelector(".quantity-content");'+handler+';return this.ui.quantityConfirmBtn.onclick;');
                const onConfirm=build.call(self,deps);
                let running=true;let blanks=0;let observed=0;let changed=false;
                const poll=()=>{if(!running)return;
                    const quantityVisible=!ui.quantityModal.classList.contains('hidden');
                    const dialogVisible=!document.getElementById('dialog-modal').classList.contains('hidden');
                    observed++;if(!quantityVisible&&!dialogVisible)blanks++;
                    if(dialogVisible&&!quantityVisible)changed=true;
                    requestAnimationFrame(poll);
                };
                requestAnimationFrame(poll);
                await onConfirm();
                const keptBefore= !ui.quantityModal.classList.contains('hidden');
                await new Promise(r=>setTimeout(r,340));running=false;
                return {keptBefore,blanks,observed,changed,dialogVisible:!document.getElementById('dialog-modal').classList.contains('hidden'),
                    quantityHidden:ui.quantityModal.classList.contains('hidden'),text:document.getElementById('dialog-message').textContent,events};
            })()`, returnByValue: true, awaitPromise: true
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception));
        const r = result.result?.value;
        assert.ok(r && r.keptBefore, '外交会話の顔画像decode待ちでは金額画面を保持する');
        assert.strictEqual(r.blanks, 0, '外交開始中、画面を覆うモーダルが一枚もないframeを作らない');
        assert.ok(r.changed && r.dialogVisible && r.quantityHidden, '次の会話画面が可視になってから数量画面を閉じる');
        assert.strictEqual(r.text, '交渉が始まりました');
    }
    console.log('✓ r603 PC/スマホ 親善の金額決定→顔画像準備→外交会話の全画面coverを連続保持 (実ブラウザ)');
}

async function validateBreakAllianceResultTransition(cdp) {
  const css = fs.readFileSync(path.join(ROOT, 'css','style.css'),'utf8');
  const uiSource=fs.readFileSync(path.join(ROOT,'js','ui.js'),'utf8');
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi,'<\\/style')}</style></head><body>
  <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
  <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
  <div id="dialog-message" class="message-area"></div><div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div></div></div>
  <div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div>
  <div id="result-modal" class="modal hidden"><div class="modal-content"><div id="result-body"></div><div class="modal-footer" id="result-footer"></div></div></div></body></html>`;
  for (const [width,height,pc] of [[1280,720,true],[390,844,false]]) {
    await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
    await cdp.call('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});window.__dUI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();true`,returnByValue:true});
    const result=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
      const ui=Object.create(window.__dUI.prototype);ui.game={isWatchMode:false,phase:'play'};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
      ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};ui.pauseBackgroundUpdates=()=>{};ui.resumeBackgroundUpdates=()=>{};
      ui._prepareDialogFaces=()=>new Promise(r=>setTimeout(()=>r({leftImg:null,rightImg:null}),120));
      ui.resultBody=document.getElementById('result-body');ui.resultModal=document.getElementById('result-modal');
      const dialog=document.getElementById('dialog-modal');let gaps=0,total=0,started=false,finish=false;const frame=()=>{if(finish)return;if(started){total++;if(ui.resultModal.classList.contains('hidden')&&dialog.classList.contains('hidden'))gaps++;}requestAnimationFrame(frame);};requestAnimationFrame(frame);
      ui.showResultModal('断交しました',()=>ui.showDialogAsync('人質として預けていた武将が帰還しました',false,0,{leftFace:'test'}),null,null,{handoffToNextDialog:true});
      await new Promise(r=>setTimeout(r,35));started=true;ui.closeResultModal();await new Promise(r=>setTimeout(r,480));finish=true;
      return{gaps,total,dialogVisible:!dialog.classList.contains('hidden'),resultVisible:!ui.resultModal.classList.contains('hidden')};
    })()`,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.text+' '+JSON.stringify(result.exceptionDetails.exception));
    console.log('✓ r604 断交→人質帰還の結果画面handoff',pc?'PC':'mobile',JSON.stringify(result.result.value));
    assert.strictEqual(result.result.value.gaps,0,'結果画面から脱走人質の会話まで、地図だけが露出するframeなし');
    assert.strictEqual(result.result.value.dialogVisible,true,'脱走人質の会話は表示される');
    assert.strictEqual(result.result.value.resultVisible,false,'会話が表示された後だけ結果を閉じる');
  }
}


// A-038: PC/スマホ/低メモリ端末の実DOMで、終端会話のcoverが2paintまで維持されるか。
async function validateTerminalDialogCoveredPaint(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="map-container" style="position:absolute;width:100%;height:100%;background:#496248"></div>
        <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
          <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
          <div id="dialog-message" class="message-area"></div>
          <div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div></div>
        </div><div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div>
        </body></html>`;
    for (const [width,height,pc,lowmem] of [[1280,720,true,false],[390,844,false,false],[360,640,false,true]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});document.documentElement.classList.toggle('mobile-low-memory',${lowmem});window.__testDialogUI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();true`,
            returnByValue: true
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(async()=>{
                const ui=Object.create(window.__testDialogUI.prototype);
                ui.game={isWatchMode:false,phase:'game'};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
                ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
                const modal=document.getElementById('dialog-modal');
                let frame=0,coverStarted=-1,coverEnded=-1,watch=true;
                const original=ui.closeCoveredViewAfterRecovery.bind(ui);
                ui.closeCoveredViewAfterRecovery=(el,opts)=>{coverStarted=frame;return original(el,opts);};
                const sample=()=>{frame++;if(coverStarted>=0&&modal.classList.contains('hidden')&&coverEnded<0)coverEnded=frame;if(watch)requestAnimationFrame(sample);};
                requestAnimationFrame(sample);
                const done=ui.showDialogAsync('謀反の決着');
                await new Promise(r=>setTimeout(r,40));
                const visibleBefore=!modal.classList.contains('hidden');
                document.getElementById('dialog-btn-ok').click();await done;
                await new Promise(r=>setTimeout(r,280));watch=false;
                return {visibleBefore,coverStarted,coverEnded,hiddenAfter:modal.classList.contains('hidden'),frames:coverEnded-coverStarted};
            })()`, returnByValue:true, awaitPromise:true
        });
        if (result.exceptionDetails) throw Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception));
        const data = result.result?.value;
        assert.ok(data && data.visibleBefore && data.hiddenAfter, '会話表示と終了の状態が正しい');
        assert.ok(data.coverStarted >= 0 && data.frames >= 2, `最終会話の背景描画は2フレーム待つ: ${JSON.stringify(data)}`);
    }
    console.log('✓ r720 終端会話のcoverをPC・スマホ・低メモリスマホで2描画境界まで保持 (実ブラウザ)');
}


// r868: 動的生成ゲージの幅だけでなく、CSS整理で色が透明になる回帰も検出する。
async function validateListGaugeColors(cdp) {
    const html = fixtureHtml('list_gauges.html');
    for (const [width, height, isPc] of [[1280, 720, true], [360, 640, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {
            width, height, deviceScaleFactor: 1, mobile: !isPc
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${isPc});
                return [...document.querySelectorAll('[data-gauge]')].map(row => {
                    const bg = row.querySelector('.bar-bg');
                    const fill = row.querySelector('.bar-fill');
                    const bgStyle = getComputedStyle(bg);
                    const fillStyle = getComputedStyle(fill);
                    const bgRect = bg.getBoundingClientRect();
                    const fillRect = fill.getBoundingClientRect();
                    return {type:row.dataset.gauge, percent:Number(row.dataset.percent),
                        background:bgStyle.backgroundColor,
                        fillBackground:fillStyle.backgroundImage,
                        bgWidth:bgRect.width,fillWidth:fillRect.width,
                        bgHeight:bgRect.height,fillHeight:fillRect.height};
                });
            })()`, returnByValue: true, awaitPromise: true
        });
        if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
        const rows = result.result?.value;
        assert.ok(Array.isArray(rows) && rows.length === 4, '一覧ゲージのブラウザ描画を取得する');
        for (const row of rows) {
            assert.ok(row.background && row.background !== 'rgba(0, 0, 0, 0)',
                `${isPc?'PC':'スマホ'} ${row.type}のゲージ背景が透明ではない`);
            assert.ok(row.fillBackground && row.fillBackground.includes('linear-gradient('),
                `${isPc?'PC':'スマホ'} ${row.type}のゲージ塗りが透明ではない`);
            assert.ok(row.bgWidth > 80 && row.bgHeight >= 10 && row.fillHeight >= 9,
                `${isPc?'PC':'スマホ'} ${row.type}ゲージの寸法を維持する`);
            approx(row.fillWidth / (row.bgWidth - 2), row.percent / 100, 0.04,
                `${isPc?'PC':'スマホ'} ${row.type}ゲージの幅率`);
        }
    }
    console.log('✓ 外交・大名一覧 威信/友好度ゲージの色と幅 PC/スマホ visual regression');
}

// r910: 実DOMの選択肢を開き、背景タップを第一選択肢の押下と誤認しない。
async function validateDialogChoiceBackdrop(cdp) {
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><head><style>.hidden{display:none!important}</style></head><body>
        <div id="game-screen"><div id="dialog-modal" class="modal hidden">
        <div class="modal-content"><div id="dialog-message"></div>
        <div><div id="dialog-left-face"></div><div id="dialog-left-name"></div></div>
        <div><div id="dialog-right-face"></div><div id="dialog-right-name"></div></div></div>
        <div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div>
        </body></html>`;
    for (const isPc of [true, false]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width:isPc?1280:360,height:isPc?720:640,deviceScaleFactor:1,mobile:!isPc});
        const result=await cdp.call('Runtime.evaluate',{
            expression:`(async()=>{
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc',${isPc});
                for(const key of ['UIInfoManager','UISliderManager','GuideView','SaveLoadView','LegionCouncilView','InterviewView'])window[key]=class{constructor(){}};
                const UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
                UI.prototype.initMapDrag=function(){};UI.prototype.initContextMenu=function(){};
                const ui=new UI({phase:'game',isWatchMode:false});
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
                ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
                const actions=[];
                ui.showDialog('選択をお願いします',false,null,null,{isEvent:true,choices:[
                    {label:'承諾',onClick:()=>actions.push('accept')},
                    {label:'拒否',onClick:()=>actions.push('reject')}
                ]});
                await new Promise(r=>setTimeout(r,20));
                const modal=document.getElementById('dialog-modal');
                const initialButtons=[...modal.querySelectorAll('.modal-footer button')].map(b=>b.textContent);
                modal.click();
                const afterBackdrop=actions.slice();
                if(actions.length===0)modal.querySelectorAll('.modal-footer button')[1].click();
                const afterSecond=actions.slice();
                // 選択肢のないイベント会話は、従来どおり背景タップ1回で次へ進む。
                ui.showDialog('次の台詞',false,()=>actions.push('advance'),null,{isEvent:true});
                await new Promise(r=>setTimeout(r,20));
                modal.click();
                const afterPlainEvent=actions.slice();
                // 二択確認の背景も［はい］扱いにしてはならない。
                ui.showDialog('確認しますか',true,()=>actions.push('yes'),()=>actions.push('no'),{isEvent:true});
                await new Promise(r=>setTimeout(r,20));
                modal.click();
                const afterConfirmBackdrop=actions.slice();
                return {initialButtons,afterBackdrop,afterSecond,afterPlainEvent,afterConfirmBackdrop};
            })()`,returnByValue:true,awaitPromise:true
        });
        if(result.exceptionDetails)throw Error(result.exceptionDetails.text+' '+JSON.stringify(result.exceptionDetails.exception));
        const d=result.result?.value;
        assert.deepStrictEqual(d.initialButtons,['承諾','拒否'],'会話選択肢を本番UIで生成する');
        assert.deepStrictEqual(d.afterBackdrop,[],`${isPc?'PC':'スマホ'}: 背景タップで決定しない ${JSON.stringify(d)}`);
        assert.deepStrictEqual(d.afterSecond,['reject'],`${isPc?'PC':'スマホ'}: 正しい選択肢のみ実行する`);
        assert.deepStrictEqual(d.afterPlainEvent,['reject','advance'],`${isPc?'PC':'スマホ'}: 選択肢なしの背景タップは1回だけ進む`);
        assert.deepStrictEqual(d.afterConfirmBackdrop,['reject','advance'],`${isPc?'PC':'スマホ'}: 確認の背景タップも無効`);
    }
    console.log('✓ r910 会話の選択肢はPC/スマホとも背景タップで誤決定しない（実ブラウザ）');
}

// r911: 結果の後続会話を待つ間も同じ「閉じる」を連打できるため、画面寿命を一度だけ終了する。
async function validateResultModalDoubleClose(cdp) {
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><head><style>.hidden{display:none!important}</style></head><body>
        <div id="game-screen"><div id="result-modal" class="modal hidden">
        <div id="result-body"></div><div id="result-footer"></div></div></div></body></html>`;
    for (const isPc of [true, false]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width:isPc?1280:360,height:isPc?720:640,deviceScaleFactor:1,mobile:!isPc});
        const result = await cdp.call('Runtime.evaluate', {
            expression:`(async()=>{
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc',${isPc});
                const UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
                const ui=Object.create(UI.prototype);
                ui.resultModal=document.getElementById('result-modal');
                ui.resultBody=document.getElementById('result-body');
                ui.hideAIGuardTemporarily=()=>{};
                ui.restoreAIGuard=()=>{};
                ui.prepareCoveredViewForOpen=el=>el.classList.remove('hidden');
                ui.pauseBackgroundUpdates=()=>{};
                ui.resumeBackgroundUpdates=()=>{};
                let progresses=0,actions=0,normalCloses=0;
                ui.game={checkAllActionsDone(){progresses++;}};
                ui.closeCoveredViewAfterRecovery=(el,opts)=>{normalCloses++;opts.recoverUnderCover?.();el.classList.add('hidden');opts.afterHide?.();return Promise.resolve(true);};
                let finish;
                const pending=new Promise(resolve=>{finish=resolve;});
                ui.showResultModal('断交しました',()=>{actions++;return pending;},null,null,{handoffToNextDialog:true});
                document.querySelector('#result-footer button').click();
                document.querySelector('#result-footer button').click();
                await new Promise(resolve=>setTimeout(resolve,65));
                const held=!ui.resultModal.classList.contains('hidden');
                const during={held,progresses,actions,normalCloses};
                finish();await new Promise(resolve=>setTimeout(resolve,20));
                const firstClosed=ui.resultModal.classList.contains('hidden');
                ui.showResultModal('次の結果');
                document.querySelector('#result-footer button').click();
                const secondClosed=ui.resultModal.classList.contains('hidden');
                return{during,firstClosed,secondClosed,progresses,normalCloses};
            })()`,returnByValue:true,awaitPromise:true
        });
        if (result.exceptionDetails) throw Error(result.exceptionDetails.text+' '+JSON.stringify(result.exceptionDetails.exception));
        const d=result.result?.value;
        assert.deepStrictEqual(d.during,{held:true,progresses:0,actions:1,normalCloses:0},
            `${isPc?'PC':'スマホ'}: 結果の二重終了を防ぐ: ${JSON.stringify(d)}`);
        assert.ok(d.firstClosed&&d.secondClosed&&d.progresses===1&&d.normalCloses===1,
            `${isPc?'PC':'スマホ'}: 後続完了と次の結果の通常終了は維持する: ${JSON.stringify(d)}`);
    }
    console.log('✓ r911 結果画面の連打はPC/スマホとも会話引継ぎを壊さない（実ブラウザ）');
}

// r916: 通常会話から別レイヤーの結果モーダルへ移る際、旧ダイアログを同時描画しない。
// 同期コールバックと非同期結果の両方で、実ブラウザの各paintを監視する。
async function validateDialogToResultNoOverlap(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
       <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div class="dialog-body-container">
       <div class="dialog-face-column"><div id="dialog-left-name" class="dialog-name-label hidden"></div><div id="dialog-left-face" class="dialog-face-space"></div></div>
       <div id="dialog-message" class="message-area"></div>
       <div class="dialog-face-column"><div id="dialog-right-name" class="dialog-name-label hidden"></div><div id="dialog-right-face" class="dialog-face-space"></div></div>
       </div><div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div>
       <div id="result-modal" class="modal hidden"><div class="modal-content"><div id="result-body"></div><div class="modal-footer" id="result-footer"></div></div></div>
       </body></html>`;
    for (const [width, height, pc] of [[1280,720,true], [390,844,false]]) {
        for (const deferred of [false, true]) {
            await cdp.call('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:!pc});
            await cdp.call('Runtime.evaluate', {expression:`document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc', ${pc});window.__r916UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();true`, returnByValue:true});
            const res = await cdp.call('Runtime.evaluate', {expression:`(async()=>{
                const ui=Object.create(window.__r916UI.prototype);
                ui.game={isWatchMode:false};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
                ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};ui.pauseBackgroundUpdates=()=>{};
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
                ui.resultBody=document.getElementById('result-body');ui.resultModal=document.getElementById('result-modal');
                const dialog=document.getElementById('dialog-modal'),result=document.getElementById('result-modal');
                let overlap=0, gaps=0, total=0, watch=true, started=false;
                const sample=()=>{if(!watch)return;if(started){const d=!dialog.classList.contains('hidden'),r=!result.classList.contains('hidden');if(d&&r)overlap++;if(!d&&!r)gaps++;total++;}requestAnimationFrame(sample);};requestAnimationFrame(sample);
                ui.showDialog('外交交渉中',false,()=>${deferred}
                  ? new Promise(resolve=>setTimeout(()=>{ui.showResultModal('外交結果');resolve();},120))
                  : ui.showResultModal('外交結果'));
                await new Promise(resolve=>setTimeout(resolve,70));
                if(dialog.classList.contains('hidden'))throw Error('先行会話が開かない');
                started=true;
                document.getElementById('dialog-btn-ok').click();
                await new Promise(resolve=>setTimeout(resolve,${deferred?310:150}));
                watch=false;
                return {overlap,gaps,total,dialogHidden:dialog.classList.contains('hidden'),resultVisible:!result.classList.contains('hidden')};
            })()`, returnByValue:true, awaitPromise:true});
            if (res.exceptionDetails) throw Error(res.exceptionDetails.text+' '+JSON.stringify(res.exceptionDetails.exception));
            const data = res.result?.value;
            assert.ok(data && data.total > 3, '会話→結果の描画境界を取得');
            assert.strictEqual(data.overlap, 0, `結果と旧会話の同時可視は禁止 (${pc?'PC':'スマホ'}/${deferred?'非同期':'同期'}): ${JSON.stringify(data)}`);
            assert.strictEqual(data.gaps, 0, '結果までに無モーダルの描画境界を作らない');
            assert.ok(data.dialogHidden && data.resultVisible, '結果が残り、会話は閉じる');
        }
    }
    console.log('✓ r916 会話→外交結果の同期/非同期引渡し PC/スマホ paint監視 (同時可視0、空白0)');
}


// r918: 守備側援軍会話→迎撃専用モーダル、および武将一覧→迎撃への戻り。
// 旧来の直接公開ではダイアログ(9900)が迎撃(6000)より前面に残ることを同じfixtureで確認する。
async function validateInterceptModalHandoff(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const infoSource = fs.readFileSync(path.join(ROOT, 'js', 'ui_info.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="game-screen" style="position:absolute;inset:0;background:#405944">
        <div id="modal-handoff-backdrop" class="hidden"></div>
        <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small">
        <div id="dialog-left-name" class="hidden"></div><div id="dialog-left-face"></div>
        <div id="dialog-message" class="message-area"></div><div id="dialog-right-name" class="hidden"></div>
        <div id="dialog-right-face"></div><div class="modal-footer"><button id="dialog-btn-ok">進む</button></div></div></div>
        <div id="selector-modal" class="modal hidden"><div class="modal-content"><button>戻る</button></div></div>
        <div id="intercept-confirm-modal" class="modal hidden"><div class="modal-content"><div id="intercept-msg">迎撃しますか？</div></div></div>
        </div></body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        for (const legacyOpen of [true, false]) {
            await cdp.call('Runtime.evaluate', { expression: `document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc',${pc});
                window.__r918UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))(); true`, returnByValue: true });
            const result = await cdp.call('Runtime.evaluate', { expression: `(async()=>{
                const ui=Object.create(window.__r918UI.prototype);
                ui.game={isWatchMode:false,phase:'game'};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
                ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
                ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
                ui._initModalHandoffBackdrop();
                const dialog=document.getElementById('dialog-modal'),target=document.getElementById('intercept-confirm-modal');
                const action=ui.showDialogAsync('援軍が到着しました');
                await new Promise(resolve=>setTimeout(resolve,50));
                if(dialog.classList.contains('hidden'))throw Error('援軍会話の表示に失敗');
                let overlap=0,gaps=0,total=0,watch=true;
                const sample=()=>{if(!watch)return;const d=!dialog.classList.contains('hidden'),t=!target.classList.contains('hidden');
                    if(d&&t)overlap++;if(!d&&!t)gaps++;total++;requestAnimationFrame(sample);};
                requestAnimationFrame(sample);
                document.getElementById('dialog-btn-ok').click();await action;
                if(${legacyOpen})target.classList.remove('hidden');else ui.prepareCoveredViewForOpen(target);
                await new Promise(resolve=>setTimeout(resolve,190));watch=false;
                return {overlap,gaps,total,targetVisible:!target.classList.contains('hidden'),dialogClosed:dialog.classList.contains('hidden')};
            })()`, returnByValue: true, awaitPromise: true });
            if (result.exceptionDetails) throw Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception));
            const d = result.result?.value;
            assert.ok(d && d.total > 3 && d.targetVisible, 'PC/スマホの迎撃表示paintを取得');
            if (legacyOpen) {
                assert.ok(d.overlap > 0, `旧来の直接公開は会話との重なりを再現 (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
            } else {
                assert.strictEqual(d.overlap, 0, `共通公開なら会話との重なりなし (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
                assert.strictEqual(d.gaps, 0, '会話→迎撃で無モーダルフレームなし');
                assert.ok(d.dialogClosed, '旧会話の完全閉鎖');
            }
        }
        await cdp.call('Runtime.evaluate', { expression: `document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.toggle('is-pc',${pc});
            window.__r918UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
            window.__r918Info=(new Function(${JSON.stringify(infoSource+'\nreturn UIInfoManager;')}))();true`, returnByValue: true });
        const returned = await cdp.call('Runtime.evaluate', { expression: `(async()=>{
            const ui=Object.create(window.__r918UI.prototype);ui._initModalHandoffBackdrop();
            ui.resumeBackgroundUpdates=()=>{};
            const selector=document.getElementById('selector-modal'),target=document.getElementById('intercept-confirm-modal');
            selector.classList.remove('hidden');
            const info=Object.create(window.__r918Info.prototype);
            info.ui=ui;info.game={phase:'title'};info._commonModalOwnsAIGuardHide=false;
            info._cancelDeferredModalTransition=()=>{};info._stopActiveListRendering=()=>{};
            info.selectorView={getElements:()=>({modal:selector}),close:({hide})=>{if(hide)selector.classList.add('hidden');}};
            let overlap=0,gaps=0,total=0,watch=true;
            const sample=()=>{if(!watch)return;const a=!selector.classList.contains('hidden'),b=!target.classList.contains('hidden');
                if(a&&b)overlap++;if(!a&&!b)gaps++;total++;requestAnimationFrame(sample);};requestAnimationFrame(sample);
            ui.prepareCoveredViewForOpen(target);info.closeCommonModal();
            await new Promise(resolve=>setTimeout(resolve,100));watch=false;
            return {overlap,gaps,total,selectorClosed:selector.classList.contains('hidden'),targetVisible:!target.classList.contains('hidden')};
        })()`, returnByValue: true, awaitPromise: true });
        if (returned.exceptionDetails) throw Error(returned.exceptionDetails.text + ' ' + JSON.stringify(returned.exceptionDetails.exception));
        const d = returned.result?.value;
        assert.ok(d && d.total>3 && d.selectorClosed && d.targetVisible, '迎撃復帰のDOM状態');
        assert.strictEqual(d.overlap, 0, `迎撃復帰で空の武将一覧を重ねない (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
        assert.strictEqual(d.gaps, 0, '武将一覧→迎撃の空白フレームなし');
    }
    console.log('✓ r918 PC/スマホ 迎撃確認の旧会話重複再現→解消、武将一覧復帰の重複/空白0paint');
}

// r919: 一覧を閉じる際の「空の外枠」描画をPC/スマホでpaint単位で観測。
async function validateSelectorCloseContentHandoff(cdp) {
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const infoSource = fs.readFileSync(path.join(ROOT, 'js', 'ui_info.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        .hidden{display:none!important}
        #game-screen{position:absolute;inset:0;background:#385444}
        #selector-modal{position:absolute;inset:15%;z-index:10;background:#f4e3c2;border:4px solid #64452b}
        #selector-list{padding:30px;color:#281d12}
    </style></head><body><div id="game-screen"><div id="map-background">復帰後の全国地図</div>
        <div id="selector-modal"><div id="selector-tabs">自国／全国</div>
        <div id="selector-list">武将一覧／旧画面の表示内容</div></div></div></body></html>`;
    for (const [width, height, pc] of [[1280, 720, true], [390, 844, false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !pc });
        for (const legacy of [true, false]) {
            await cdp.call('Runtime.evaluate', { expression: `document.open();document.write(${JSON.stringify(html)});document.close();
                window.__r919UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
                window.__r919Info=(new Function(${JSON.stringify(infoSource+'\nreturn UIInfoManager;')}))();true`, returnByValue: true });
            const answer = await cdp.call('Runtime.evaluate', { expression: `(async()=>{
                const modal=document.getElementById('selector-modal');
                const content=document.getElementById('selector-list');
                const tabs=document.getElementById('selector-tabs');
                const ui=Object.create(window.__r919UI.prototype);
                ui._modalBackdropModals=[modal];
                let resumed=0, released=0;
                ui.resumeBackgroundUpdates=()=>{resumed++};
                const selectorView={getElements:()=>({modal}),close:({hide}={})=>{
                    if(hide!==false)modal.classList.add('hidden');
                    content.textContent='';tabs.textContent='';released++;
                }};
                const info=Object.create(window.__r919Info.prototype);
                Object.assign(info,{ui,game:{phase:'title'},selectorView,
                    _cancelDeferredModalTransition:()=>{},_stopActiveListRendering:()=>{},
                    _releaseCommonModalAIGuardHide:()=>{}});
                let visibleEmpty=0,visibleFull=0,hidden=0,total=0,watch=true;
                function sample(){if(!watch)return;
                    if(modal.classList.contains('hidden')) hidden++;
                    else if(content.textContent.trim())visibleFull++;else visibleEmpty++;
                    total++;requestAnimationFrame(sample);
                }
                requestAnimationFrame(sample);
                if(${legacy}){
                    // r918の旧順序：先に内容だけ消してから、共通の背景復帰paintを待つ。
                    selectorView.close({hide:false});
                    await ui.closeCoveredViewAfterRecovery(modal,{recoverUnderCover:()=>ui.resumeBackgroundUpdates()});
                }else{
                    const result=info.closeCommonModal();
                    if(result&&typeof result.then==='function')await result;
                }
                await new Promise(resolve=>setTimeout(resolve,75));watch=false;
                return {visibleEmpty,visibleFull,hidden,total,resumed,released,
                    isHidden:modal.classList.contains('hidden'),isEmpty:!content.textContent.trim(),inert:modal.inert};
            })()`, returnByValue: true, awaitPromise: true });
            if (answer.exceptionDetails) throw Error(answer.exceptionDetails.text + ' ' + JSON.stringify(answer.exceptionDetails.exception));
            const result = answer.result?.value;
            assert.ok(result && result.total >= 2 && result.isHidden && result.isEmpty && result.released === 1,
                `一覧終了を完了しDOMを解放 (${pc?'PC':'スマホ'}): ${JSON.stringify(result)}`);
            assert.strictEqual(result.resumed, 1, '背景復旧は一度だけ');
            if (legacy) assert.ok(result.visibleEmpty > 0,
                `旧方式の空枠を実paintで再現 (${pc?'PC':'スマホ'}): ${JSON.stringify(result)}`);
            else {
                assert.strictEqual(result.visibleEmpty, 0,
                    `新方式で空の枠は一切描画しない (${pc?'PC':'スマホ'}): ${JSON.stringify(result)}`);
                assert.ok(result.visibleFull > 0, '新方式は次の地図が復帰するまで旧内容を維持');
                assert.strictEqual(result.inert, false, '終了後に入力遮断を残さない');
            }
        }
    }
    console.log('✓ r919 PC/スマホ 共通一覧の旧空枠paint再現→修正後0paint、DOM解放とinert復旧');
}

// r920: 一覧を閉じた直後に別の専用画面を開く際、旧coverが2paint重ならないことを検査。
async function validateCoveredCloseSuccessorHandoff(cdp) {
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        .hidden{display:none!important}
        #game-screen{position:absolute;inset:0;background:#334b38}
        .modal{position:absolute;inset:15%;background:#e2c8a3}
        #selector-modal{z-index:20;border:5px solid #523f31}
        #quantity-modal{z-index:10;border:5px solid #274a6c}
    </style></head><body><div id="game-screen">
        <div id="selector-modal" class="modal"><div id="old-content">旧一覧の内容</div></div>
        <div id="quantity-modal" class="modal hidden"><div>後続の数量選択</div></div>
    </div></body></html>`;
    for (const [width,height,pc] of [[1280,720,true],[390,844,false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
        for (const legacy of [true,false]) {
            await cdp.call('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(html)});document.close();
                window.__r920UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();true`,returnByValue:true});
            const answer=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
                const ui=Object.create(window.__r920UI.prototype);
                ui.completeDialogToViewHandoff=()=>false;
                const old=document.getElementById('selector-modal'),next=document.getElementById('quantity-modal');
                const content=document.getElementById('old-content');old.inert=true;
                let released=0,overlap=0,gaps=0,frames=0,watch=true;
                const sample=()=>{if(!watch)return;
                    const a=!old.classList.contains('hidden'),b=!next.classList.contains('hidden');
                    if(a&&b)overlap++;if(!a&&!b)gaps++;frames++;requestAnimationFrame(sample);
                };requestAnimationFrame(sample);
                const closing=ui.closeCoveredViewAfterRecovery(old,{recoverUnderCover:()=>{},afterHide:()=>{
                    released++;content.textContent='';old.inert=false;
                }});
                if(${legacy})next.classList.remove('hidden');
                else ui.prepareCoveredViewForOpen(next);
                const result=await closing;
                await new Promise(resolve=>setTimeout(resolve,70));watch=false;
                return {result,released,overlap,gaps,frames,hidden:old.classList.contains('hidden'),
                    newVisible:!next.classList.contains('hidden'),empty:!content.textContent,inert:old.inert,
                    pending:ui._coveredClosePending?.size||0};
            })()`,returnByValue:true,awaitPromise:true});
            if(answer.exceptionDetails)throw Error(answer.exceptionDetails.text+' '+JSON.stringify(answer.exceptionDetails.exception));
            const d=answer.result?.value;
            assert.ok(d&&d.frames>=2&&d.hidden&&d.newVisible&&d.empty&&d.released===1&&d.inert===false&&d.pending===0,
                `r920 画面遷移と解放 (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
            assert.strictEqual(d.gaps,0,'後続画面が開く際に切れ目を見せない');
            if(legacy)assert.ok(d.overlap>=1,`従来の旧一覧の重なりを再現 (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
            else assert.strictEqual(d.overlap,0,`共通引継ぎ後の重複0paint (${pc?'PC':'スマホ'}): ${JSON.stringify(d)}`);
        }
    }
    console.log('✓ r920 PC/スマホ 旧一覧の重複paint再現→共通引継ぎ後0paint、0空白、終了後参照解放');
}

// r917: 実イベントの地図shellを使い、会話→地図の公開/閉鎖をPC・スマホで実paint監視。
async function validateDisasterMapHandoff(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const uiSource = fs.readFileSync(path.join(ROOT, 'js', 'ui.js'), 'utf8');
    const eventSource = fs.readFileSync(path.join(ROOT, 'js', 'event', 'common_events.js'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
       <div id="game-screen" style="position:absolute;inset:0"><div id="map-scroll-container" style="position:absolute;inset:0;background:#334c33"></div>
       <div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div id="dialog-message" class="message-area"></div>
       <div id="dialog-left-name" class="hidden"></div><div id="dialog-left-face"></div>
       <div id="dialog-right-name" class="hidden"></div><div id="dialog-right-face"></div>
       <div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div></div></body></html>`;
    const mapSvg = 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#c8d8cb"/></svg>');
    for (const [width, height, pc] of [[1280,720,true],[390,844,false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:!pc});
        await cdp.call('Runtime.evaluate', {expression:`document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});window.GameEvents=[];window.Image=function(){return document.createElement('img');};
            window.__r917UI=(new Function(${JSON.stringify(uiSource+'\nreturn UIManager;')}))();
            (new Function(${JSON.stringify(eventSource)}))();true`,returnByValue:true});
        const r=await cdp.call('Runtime.evaluate', {expression:`(async()=>{
            const ui=Object.create(window.__r917UI.prototype);
            const game={ui,phase:'game',isWatchMode:false};ui.game=game;ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;
            ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};
            ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});
            ui.pauseBackgroundUpdates=()=>{ui.isBackgroundPaused=true;};
            ui.resumeBackgroundUpdates=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{ui.isBackgroundPaused=false;resolve();})));
            ui.waitForCoveredMapPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const dialog=document.getElementById('dialog-modal');let overlap=0,gaps=0,total=0,watch=false;
            let overlay=null,completed=false;
            const sample=()=>{if(watch){const d=!dialog.classList.contains('hidden'), v=!!overlay&&overlay.style.visibility==='visible'&&overlay.isConnected;
                if(d&&v)overlap++;if(!d&&!v)gaps++;total++;}if(!completed)requestAnimationFrame(sample);};requestAnimationFrame(sample);
            const ready=new Promise((resolve,reject)=>{
                ui.showDialog('災害の知らせ',false,()=>{
                    const task=window.EventMapEffects.createOverlay(game,{forceImageBase:true,mapSrc:${JSON.stringify(mapSvg)}});
                    overlay=document.querySelector('.event-map-overlay');
                    task.then(resolve,reject);return task;
                });
            });
            await new Promise(resolve=>setTimeout(resolve,60));
            if(dialog.classList.contains('hidden'))throw Error('会話が表示されていない');
            watch=true;document.getElementById('dialog-btn-ok').click();
            const rendered=await ready;
            await new Promise(resolve=>requestAnimationFrame(resolve));
            watch=false;
            const before={overlap,gaps,total,dialogClosed:dialog.classList.contains('hidden'),overlayReady:rendered.mapOverlay.style.visibility==='visible'};
            await window.EventMapEffects.cleanupOverlay(rendered.mapOverlay);
            completed=true;
            return {...before,removed:!rendered.mapOverlay.isConnected,scrollVisible:document.getElementById('map-scroll-container').style.display!=='none',holdCount:ui._dialogHandoffHoldCount};
        })()`,returnByValue:true,awaitPromise:true});
        if(r.exceptionDetails) throw Error(r.exceptionDetails.text+' '+JSON.stringify(r.exceptionDetails.exception));
        const data=r.result?.value;
        assert.ok(data&&data.total>=1,`地図表示のpaintを取得 (${pc?'PC':'スマホ'})`);
        assert.strictEqual(data.overlap,0,`災害地図と旧会話の同時表示禁止: ${JSON.stringify(data)}`);
        assert.strictEqual(data.gaps,0,`会話→地図の空白フレーム禁止: ${JSON.stringify(data)}`);
        assert.ok(data.dialogClosed&&data.overlayReady&&data.removed&&data.scrollVisible&&data.holdCount===0,`後始末と背景復帰: ${JSON.stringify(data)}`);
    }
    console.log('✓ r917 災害イベント地図 PC/スマホ 会話→地図公開・旧会話閉鎖・復帰/DOM解放 paint監視');
}

async function validateAIThinkingPresentation(cdp) {
    const css=fs.readFileSync(path.join(ROOT,'css/style.css'),'utf8');
    const source=fs.readFileSync(path.join(ROOT,'js/ui.js'),'utf8')+'\n'+fs.readFileSync(path.join(ROOT,'js/ui_map.js'),'utf8');
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="game-screen" style="position:absolute;inset:0;background:#334438"><div id="ai-guard" class="hide-text"><div class="loading-spinner"></div><div>思考中...</div></div><div id="dialog-modal" class="hidden"></div></div></body></html>`;
    for(const [width,height,pc] of [[1280,720,true],[390,844,false]]){
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
        const r=await cdp.call('Runtime.evaluate',{expression:`(async()=>{document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});const UI=new Function(${JSON.stringify(source+'\nreturn UIManager;')})();const ui=Object.create(UI.prototype);ui.game={isProcessingAI:true};ui.aiGuard=document.getElementById('ai-guard');const g=ui.aiGuard,sleep=ms=>new Promise(r=>setTimeout(r,ms));const visible=()=>!g.classList.contains('hide-text');ui.updateAIProgress(1,100);const immediate=visible()&&getComputedStyle(g).pointerEvents==='auto';await sleep(35);const short=visible();const shortAt=performance.now();await ui.waitForAIProgressMinimum();const shortWait=performance.now()-shortAt;ui.game.isProcessingAI=false;ui.clearProcessingStatus();await sleep(130);const cancelled=!visible();ui.game.isProcessingAI=true;ui.updateAIProgress(2,100);await sleep(50);ui.updateAIProgress(3,100);await sleep(75);const shown=visible(),count=g.querySelector('[data-ai-progress-current]').textContent;const at=performance.now();await ui.waitForAIProgressMinimum();const waited=performance.now()-at,held=visible();ui.hideAIGuardTemporarily();const hiddenImmediately=!visible();ui.restoreAIGuard();const restoredImmediately=visible();await sleep(30);const restored=visible();ui.game.isProcessingAI=false;ui.clearProcessingStatus();const stopped=!visible();return {immediate,short,shortWait,cancelled,shown,count,waited,held,hiddenImmediately,restoredImmediately,restored,stopped};})()`,awaitPromise:true,returnByValue:true});
        if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));const v=r.result.value;console.log('  AI thinking '+(pc?'PC':'SP')+' '+JSON.stringify(v));assert.ok(v.immediate&&v.short&&v.shortWait>=200&&v.shortWait<380&&v.cancelled&&v.shown&&v.count==='3'&&v.held&&v.hiddenImmediately&&v.restoredImmediately&&v.restored&&v.stopped&&v.waited>=100&&v.waited<350,JSON.stringify(v));
    }
    console.log('✓ r992 AI進捗の即時表示・連続更新・最低表示時間・強制非表示 (PC/SP)');
}

async function validateMonthlySavePresentation(cdp) {
    const css=fs.readFileSync(path.join(ROOT,'css/style.css'),'utf8');
    const saveSource=fs.readFileSync(path.join(ROOT,'js/save_manager.js'),'utf8');
    // このabout:blank fixtureではIndexedDBを使えないので媒体境界だけを差し替える。
    const source=['js/ui.js','js/ui_map.js'].map(f=>fs.readFileSync(path.join(ROOT,f),'utf8')).concat(saveSource.slice(0,saveSource.indexOf('const DB_NAME ='))).join('\n');
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="game-screen" style="position:absolute;inset:0;background:#334438"><div id="ai-guard" class="hide-text"></div><div id="modal-handoff-backdrop" class="hidden"></div><div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div id="dialog-message" class="message-area"></div><div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div></div></body></html>`;
    for(const [width,height,pc] of [[1280,720,true],[390,844,false]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
        const r=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
            document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});
            let saveDelay=15,writes=0;const sleep=ms=>new Promise(r=>setTimeout(r,ms));
            const classes=new Function('saveToDB',${JSON.stringify(source+'\nreturn {UIManager,SaveManager};')})(async()=>{await sleep(saveDelay);writes++;return true;});
            const ui=Object.create(classes.UIManager.prototype),game={ui,isProcessingAI:true,phase:'game',scenarioFolder:'test',isWatchMode:false};ui.game=game;ui.aiGuard=document.getElementById('ai-guard');ui.dialogQueue=[];ui._initModalHandoffBackdrop();ui._prepareDialogFaces=async()=>({leftImg:null,rightImg:null});
            const g=ui.aiGuard,modal=document.getElementById('dialog-modal'),visible=()=>!g.classList.contains('hide-text')&&g.style.opacity!=='0';
            const frame=()=>new Promise(r=>requestAnimationFrame(r));
            ui.showProcessingStatus('月初準備中...');const monthStartImmediate=visible();await frame();const initialFrame=performance.now();await ui.waitForAIProgressMinimum();const monthStartMs=performance.now()-initialFrame;ui.updateAIProgress(1,2);const changed=g.textContent.includes('思考中')&&visible();
            // 進捗への切替で表示開始時刻は次の描画に確定する。公開操作の時刻ではなくその描画から計測する。
            await frame();await sleep(330);const longReady=ui.waitForAIProgressMinimum()===null;
            ui.showProcessingStatus('月末処理中...');await frame();const endFrame=performance.now();ui.showDialog('月末イベント',false);let dialogsDone=false;const dialogWait=ui.waitForDialogs().then(()=>{dialogsDone=true;});await sleep(30);const kept=modal.classList.contains('hidden')&&visible()&&!dialogsDone;
            for(let i=0;i<80&&modal.classList.contains('hidden');i++)await sleep(10);const endMs=performance.now()-endFrame;const opened=!modal.classList.contains('hidden')&&!visible();document.getElementById('dialog-btn-ok').click();
            for(let i=0;i<150&&!modal.classList.contains('hidden');i++)await sleep(10);const resumed=modal.classList.contains('hidden')&&visible()&&g.textContent==='月末処理中...';await frame();const resumeFrame=performance.now();await ui.waitForAIProgressMinimum();const resumeMs=performance.now()-resumeFrame;await dialogWait;
            ui.game.isProcessingAI=false;ui.clearProcessingStatus();
            const save=new classes.SaveManager(game);save._createSaveDataObj=async()=>({year:1560,month:5});save._validateSaveDataStructure=()=>true;save._autoSaveStorageUnavailable=true;
            const short=save.executeAutoSave();const sg=document.getElementById('save-guard');const saveImmediate=!sg.classList.contains('hidden')&&getComputedStyle(sg).pointerEvents==='all';await frame();const saveFrame=performance.now();await sleep(50);const saveHeld=!sg.classList.contains('hidden')&&game._autoSaveInProgress;await short;const saveMs=performance.now()-saveFrame;const saveClosed=sg.classList.contains('hidden')&&!game._autoSaveInProgress;
            saveDelay=400;const longAt=performance.now();await save.executeAutoSave();const longMs=performance.now()-longAt;return {monthStartImmediate,monthStartMs,changed,longReady,kept,endMs,opened,resumed,resumeMs,saveImmediate,saveHeld,saveMs,saveClosed,longMs,writes};
        })()`,awaitPromise:true,returnByValue:true});
        if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));const v=r.result.value;console.log('  monthly/save '+(pc?'PC':'SP')+' '+JSON.stringify(v));
        assert.ok(v.monthStartImmediate&&v.monthStartMs>=295&&v.changed&&v.longReady&&v.kept&&v.endMs>=295&&v.opened&&v.resumed&&v.resumeMs>=280&&v.saveImmediate&&v.saveHeld&&v.saveMs>=295&&v.saveClosed&&v.longMs>=395&&v.longMs<650&&v.writes===2,JSON.stringify(v));
    }
    console.log('✓ r993 月初・月末と会話の引継ぎ、実オートセーブ入口の最低表示時間 (PC/SP)');
}

async function validateDialogToBattleMapHandoff(cdp) {
    const css=fs.readFileSync(path.join(ROOT,'css','style.css'),'utf8');
    const source=fs.readFileSync(path.join(ROOT,'js','ui.js'),'utf8')+'\n'+fs.readFileSync(path.join(ROOT,'js','ui_map.js'),'utf8');
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="game-screen" style="position:absolute;inset:0"><div id="test-map" style="position:relative;width:120px;height:80px;background:#345434"></div><div id="ai-guard"><div>月末処理中...</div></div><div id="modal-handoff-backdrop" class="hidden"></div><div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div id="dialog-message" class="message-area"></div><div class="modal-footer"><button id="dialog-btn-ok">閉じる</button></div></div></div></div></body></html>`;
    for(const [width,height,pc,watchMode] of [[1280,720,true,false],[390,844,false,true]]){
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
        const loaded=await cdp.call('Runtime.evaluate',{expression:`document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});window.DataManager={castlePixelBounds:{1:{minX:10,minY:10,maxX:80,maxY:60}}};window.MapHandoffUI=(new Function(${JSON.stringify(source+'\nreturn UIManager;')}))();true`,returnByValue:true});
        if(loaded.exceptionDetails)throw Error(JSON.stringify(loaded.exceptionDetails));
        const result=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
            const ui=Object.create(window.MapHandoffUI.prototype);ui.dialogQueue=[];ui.game={ui,isProcessingAI:true,isWatchMode:${watchMode},mapWidth:120,mapHeight:80};ui.aiGuard=document.getElementById('ai-guard');ui.mapEl=document.getElementById('test-map');ui.pixelCastleMap=new Uint8Array(120*80).fill(1);ui._prepareDialogFaces=()=>Promise.resolve({leftImg:null,rightImg:null});ui._processingStatusText='月末処理中...';ui._initModalHandoffBackdrop();
            const dialog=document.getElementById('dialog-modal'),backdrop=document.getElementById('modal-handoff-backdrop');const frames=[];let active=true,halfway=0;
            const sample=()=>{if(!active)return;const blink=!!document.getElementById('battle-blink-overlay'),capture=!!document.getElementById('capture-effect-overlay');if(blink||capture)frames.push({blink,capture,dialog:!dialog.classList.contains('hidden'),backdrop:!backdrop.classList.contains('hidden'),text:!ui.aiGuard.classList.contains('hide-text'),guard:ui.mapGuardCount>0});requestAnimationFrame(sample);};requestAnimationFrame(sample);
            ui.beginDialogHandoffHold();
            const run=(async()=>{await ui.showDialogAsync('独立を宣言しました！');ui.showMapGuard();await ui.playBattleBlink(1,{r:255,g:0,b:0},{r:0,g:255,b:0},300,{focus:false});const gap={dialog:!dialog.classList.contains('hidden'),text:!ui.aiGuard.classList.contains('hide-text')};await ui.playCaptureEffect(1,()=>halfway++,{focus:false});ui.hideMapGuard();const released=ui.mapGuardCount===0;await ui.showDialogAsync('大名となりました！');ui.endDialogHandoffHold();return {gap,released};})();
            const wait=async(label)=>{for(let i=0;i<350;i++){if(!dialog.classList.contains('hidden')&&document.getElementById('dialog-message').textContent===label)return;await new Promise(r=>setTimeout(r,10));}throw Error('通知なし '+label);};
            await wait('独立を宣言しました！');if(!${watchMode})document.getElementById('dialog-btn-ok').click();await wait('大名となりました！');if(!${watchMode})document.getElementById('dialog-btn-ok').click();const state=await run;active=false;await ui.waitForCoveredMapPaint();return {state,halfway,blink:frames.filter(x=>x.blink).length,capture:frames.filter(x=>x.capture).length,overlap:frames.filter(x=>x.dialog||x.backdrop||x.text||!x.guard).length,dialogOverlap:frames.filter(x=>x.dialog).length,hold:ui._dialogHandoffHoldCount,canvas:!!document.getElementById('battle-blink-overlay')||!!document.getElementById('capture-effect-overlay')};
        })()`,returnByValue:true,awaitPromise:true});
        if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));const r=result.result.value;
        console.log('  map handoff '+(pc?'PC':'SP')+' '+JSON.stringify(r));
        assert.ok(r.blink>0&&r.capture>0,JSON.stringify(r));assert.strictEqual(r.overlap,0,JSON.stringify(r));assert.deepStrictEqual(r.state.gap,{dialog:false,text:false});assert.ok(r.state.released&&r.halfway===1&&r.hold===0&&!r.canvas,JSON.stringify(r));
    }
    console.log('✓ r977 地図点滅・制圧中の会話/暗幕/処理ラベル重複0、連続演出と結果通知 (PC手動/SP観戦)');
}

// 共通モーダルの階層値は前段の宣言を後段で打ち消さない。
// 大名確認は選択地図の上、共通引継ぎ暗幕の上にあり、より上位の操作ダイアログには譲る。
async function validateDaimyoConfirmStacking(cdp) {
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head>
        <body class="is-pc daimyo-select-mode"><div id="game-screen">
        <div id="modal-handoff-backdrop"></div>
        <div id="daimyo-confirm-modal" class="modal"><div class="modal-content"><h3>勢力情報</h3></div>
        <div class="daimyo-confirm-buttons"><button id="daimyo-confirm-start-btn">この勢力で開始</button></div></div>
        </div></body></html>`;
    for (const device of [{ name: 'PC', w: 1280, h: 720, pc: true }, { name: 'スマホ', w: 390, h: 844, pc: false }]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', { width: device.w, height: device.h, deviceScaleFactor: 1, mobile: !device.pc });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc',${device.pc});
                const modal = document.getElementById('daimyo-confirm-modal');
                const backdrop = document.getElementById('modal-handoff-backdrop');
                const btn = document.getElementById('daimyo-confirm-start-btn');
                const r = btn.getBoundingClientRect();
                const atop = document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
                return { modal: Number(getComputedStyle(modal).zIndex), backdrop: Number(getComputedStyle(backdrop).zIndex), hit: atop && atop.id };
            })()`, returnByValue: true
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
        const v = result.result?.value;
        assert.ok(v && v.modal > v.backdrop && v.hit === 'daimyo-confirm-start-btn',
            `${device.name}: 大名確認が共通暗幕の後ろへ落ちない: ${JSON.stringify(v)}`);
    }
    console.log('✓ r922 大名確認モーダルの階層は共通暗幕より上（PC/スマホ・CSS計算値/ヒットテスト）');
}

// r936: 本番の地図ViewとCSSを使い、光彩と軍団マーカーの差分更新・無変更DOMを確認する。
async function validateCastleGlowDiff(cdp) {
    const mapSource = fs.readFileSync(path.join(ROOT, 'js', 'ui_map.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    const html = `<!doctype html><html><head><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body>
        <div id="map-container" style="position:relative;width:1200px;height:800px"></div></body></html>`;
    for (const isPc of [true, false]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {
            width: isPc ? 1280 : 360, height: isPc ? 720 : 640,
            deviceScaleFactor: 1, mobile: !isPc
        });
        const result = await cdp.call('Runtime.evaluate', {
            expression: `(() => {
                document.open();document.write(${JSON.stringify(html)});document.close();
                document.body.classList.toggle('is-pc', ${isPc});
                window.DiplomacyRules = { isFriendly: status => status === '同盟' };
                const UI = (new Function(${JSON.stringify('class UIManager {}\n' + mapSource + '\nreturn UIManager;')}))();
                const mapEl = document.getElementById('map-container');
                for (let i = 0; i < 125; i++) {
                    const card = document.createElement('div');
                    card.className = 'castle-card';
                    card.dataset.clan = String(i % 5);
                    card.style.left = ((i % 25) * 45) + 'px';
                    card.style.top = (Math.floor(i / 25) * 50) + 'px';
                    if (i % 2 === 0) {
                        const marker = document.createElement('div');
                        marker.className = 'legion-marker-base hidden';
                        card.appendChild(marker);
                    }
                    mapEl.appendChild(card);
                }
                const cards = [...mapEl.querySelectorAll('.castle-card')];
                const relations = new Map([[2, '敵対'], [3, '同盟'], [4, '中立']]);
                let relationCalls = 0;
                const game = { phase:'game', playerClanId:1,
                    getRelation(base, clan) { relationCalls++;return { status:relations.get(clan)||'中立' }; } };
                const ui = Object.create(UI.prototype);
                ui.mapEl = mapEl;
                ui.game = game;
                ui.currentCastle = null;
                ui.selectedDaimyoId = 0;
                ui.isBackgroundPaused = false;
                const info = card => ({
                    classes:['glow-blue','glow-red','glow-green'].filter(x=>card.classList.contains(x)),
                    filter:getComputedStyle(card).filter,
                    hidden:card.querySelector('.legion-marker-base')?.classList.contains('hidden')??null
                });
                ui.updateCastleGlows();
                const initial = cards.slice(0,5).map(info);
                const initialRelations = relationCalls;
                const observer = new MutationObserver(() => {});
                observer.observe(mapEl,{subtree:true,attributes:true,attributeFilter:['class']});
                for (let i=0;i<20;i++) ui.updateCastleGlows();
                const noChangeMutations = observer.takeRecords().length;
                relations.set(2, '同盟');
                ui.updateCastleGlows();
                const changed = info(cards[2]);
                const changedMutations = observer.takeRecords().length;
                game.phase='daimyo_select';ui.selectedDaimyoId=4;
                ui.updateCastleGlows();
                const daimyo = cards.slice(0,5).map(info);
                const selectMutations=observer.takeRecords().length;
                for (let i=0;i<20;i++) ui.updateCastleGlows();
                const selectNoChangeMutations=observer.takeRecords().length;
                game.phase='game';ui.currentCastle={ownerClan:2};
                ui.updateCastleGlows();
                const current = cards.slice(0,5).map(info);
                observer.disconnect();
                return {initial,initialRelations,noChangeMutations,changed,changedMutations,daimyo,selectMutations,selectNoChangeMutations,current};
            })()`, returnByValue: true
        });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' ' + JSON.stringify(result.exceptionDetails.exception));
        const v = result.result?.value;
        const device = isPc ? 'PC' : 'スマホ';
        assert.deepStrictEqual(v.initial.map(x => x.classes), [[], ['glow-blue'], ['glow-red'], ['glow-green'], []],
            `${device}: 通常地図の外交別光彩を維持`);
        assert.notStrictEqual(v.initial[2].filter, 'none', `${device}: 敵対の光彩フィルターを維持`);
        assert.notStrictEqual(v.initial[2].filter, v.initial[3].filter, `${device}: 敵対と同盟の光彩色を区別`);
        assert.strictEqual(v.initialRelations, 3, `${device}: 所属勢力単位で外交参照を共用`);
        assert.strictEqual(v.noChangeMutations, 0, `${device}: 変化しない光彩・軍団マーカーへのDOM書込を省略`);
        assert.deepStrictEqual(v.changed.classes, ['glow-green'], `${device}: 外交関係変更を即反映`);
        assert.ok(v.changedMutations > 0, `${device}: 実際の状態変更ではDOM更新`);
        assert.deepStrictEqual(v.daimyo.map(x => x.classes), [[], [], [], [], ['glow-blue']],
            `${device}: 大名選択時の光彩`);
        assert.ok(v.daimyo.every(x => x.hidden !== false), `${device}: 大名選択では軍団を隠す`);
        assert.ok(v.selectMutations > 0, `${device}: 選択状態の変更を反映`);
        assert.strictEqual(v.selectNoChangeMutations, 0, `${device}: 大名選択中の無変更DOM書込は0`);
        assert.deepStrictEqual(v.current[2].classes, ['glow-blue'], `${device}: 選択拠点を基準に戻す`);
        assert.strictEqual(v.current[2].hidden, false, `${device}: 基準勢力の軍団マーカーを再表示`);
    }
    console.log('✓ r936 地図の光彩・軍団マーカーはPC/スマホの表示を維持し、無変更時DOM更新0件');
}

// 共通一覧の分割追加は新規行だけ文字サイズを合わせる。
// 仮想一覧と低メモリページ送りは従来どおり、差し替えた表示範囲全体を調整する。
// 実CSS・武将一覧/詳細・履歴・スクロールバーを使い、詳細往復の表示窓を実測する。
async function validateVirtualListScrollRestoration(cdp) {
    const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
    const markup = index.slice(index.indexOf('<div id="selector-modal"'), index.indexOf('<div id="quantity-modal"'));
    const source = ['constants.js','stat_presenter.js','busho_list_sort_rules.js','selector_modal_view.js', 'custom_scrollbar.js', 'ui_info.js','ui_info_busho.js'].map(name => fs.readFileSync(path.join(ROOT, 'js', name), 'utf8')).join('\n') + '\nreturn {UIInfoManager, SelectorModalView, CustomScrollbar};';
    for (const [label, pc, touch, w, h, scale] of [
        ['PC', true, false, 1280, 720, 1], ['PC縮小', true, false, 1280, 720, .75],
        ['タッチPC', true, true, 1280, 720, 1], ['スマホ', false, true, 390, 844, 1]
    ]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width:w, height:h, deviceScaleFactor:1, mobile:false});
        const html = `<!doctype html><html><head><style>${css}</style></head><body class="${pc?'is-pc':''} ${touch?'is-touch-input':''}"><div id="game-screen" style="position:absolute;width:${w}px;height:${h}px;left:0;top:0;transform-origin:top left;transform:scale(${scale})">${markup}</div></body></html>`;
        const expression = `(async () => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            window.__mobileLowMemoryMode = false;
            const {UIInfoManager, SelectorModalView, CustomScrollbar} = new Function(${JSON.stringify(source)})();
            const info = Object.create(UIInfoManager.prototype);
            const list = document.getElementById('selector-list');
            info.ui = {updateCustomScrollbars(el = list) {
                if (!el.customScrollbar) el.customScrollbar = new CustomScrollbar(el);
                el.customScrollbar.update();
            }};
            info.selectorView = new SelectorModalView(info.ui); info.modalHistory = [];
            const wait = ms => new Promise(r => setTimeout(r, ms));
            let count = 0;
            const clan={id:1, name:'自家',leaderId:1}; const castle={id:1,name:'城',ownerClan:1,legionId:0};
            let bushos=[];
            info.game={playerClanId:1,year:1560,legions:[],getClan(){return clan},getCastle(){return castle},getBusho(id){return bushos[id-1]},getClanGunshi(){return null},getClanDaimyo(){return bushos[0]},getCurrentTurnId(){return 10}};
            info.ui.currentCastle=castle; info.ui.selectorList=list;
            info.bushoCurrentTab='stats'; info.bushoCurrentScope='clan'; info.commonSelectedIds=[];
            const render = pos => {bushos=Array.from({length:count},(_,i)=>({id:i+1,name:'武将'+i,clan:1,castleId:1,status:'active',birthYear:1530,leadership:80,strength:80,politics:80,diplomacy:80,intelligence:80,charm:80,isDaimyo:i===0,getSalary(){return 120}}));info.game.bushos=bushos;info.bushoSavedData=null;info.pushModal('busho_selector',['all_busho_list',0,{customBushos:bushos},null]);};
            const snapshot = () => {
                const header = list.querySelector('.list-header').getBoundingClientRect();
                const box = list.getBoundingClientRect();
                const rows = [...list.querySelectorAll('[data-action-index]')];
                const visible = rows.filter(el=>{const r=el.getBoundingClientRect();return r.bottom>header.bottom+.5&&r.top<box.bottom-.5;});
                return {top:list.scrollTop,max:list.scrollHeight-list.clientHeight,first:visible[0]?.dataset.actionIndex,
                    last:visible.at(-1)?.dataset.actionIndex, offset:visible[0]?.getBoundingClientRect().top-header.bottom,dom:rows.length};
            };
            // 通常一覧のつまみ終了から2paint以内に別の一覧へ切替える。
            // 固定DOMを再利用する実レンダラーで旧native snapが仮想一覧へ復帰しないことを検査。
            for (const elapsedFrames of [0, 1]) {
                count=100;info.currentModalInfo=null;info.modalHistory=[];render(0);await wait(150);
                const bar=list.customScrollbar;bar.update();
                if (list.dataset.virtualManagedSnap === 'true' || !bar._hasOverflow) throw Error('通常一覧の前提');
                bar.onStartY({button:0,clientY:100,cancelable:true,preventDefault(){}});
                bar.onMoveY({clientY:120});bar.onEnd();
                for(let f=0;f<elapsedFrames;f++) await new Promise(r=>requestAnimationFrame(r));
                count=200;render(0);
                await wait(120);
                if (list.dataset.virtualManagedSnap !== 'true' || list.style.scrollSnapType !== 'none'
                    || getComputedStyle(list).scrollSnapType !== 'none' || bar.isDraggingY
                    || bar.thumbY.classList.contains('dragging')) throw Error('旧ドラッグのsnapが次一覧へ残留: '+elapsedFrames+' '+list.style.scrollSnapType);
            }
            const results = [];
            for (count of [200,1000,4000]) {
                info.currentModalInfo=null;info.modalHistory=[];render(0);await wait(100);
                for (const ratio of [.5,.85,1]) {
                    const bar=list.customScrollbar;bar.update();
                    const thumbRange=bar.trackY.clientHeight-parseFloat(bar.thumbY.style.height);
                    const max=list.scrollHeight-list.clientHeight;
                    bar.onStartY({button:0,clientY:100,cancelable:true,preventDefault(){}});
                    bar.onMoveY({clientY:100+(max*ratio-list.scrollTop)/max*thumbRange});
                    await wait(155);const held=list.scrollTop;
                    bar.onEnd();await wait(225);
                    const before=snapshot();
                    for (let repeat=0;repeat<2;repeat++) {
                        const row=list.querySelector('[data-action-index="'+before.first+'"]');
                        if (!row) throw Error('no visible row');
                        row.click();if(info.currentModalInfo.pageType!=='busho_detail'||!list.querySelector('.busho-detail-face'))throw Error('詳細DOMなし');const selected=info.currentModalInfo.args[0].id-1;document.getElementById('selector-back-btn').click();
                        const immediate=snapshot();await wait(180);const after=snapshot();
                        results.push({count,ratio,repeat,held,before,immediate,after,selected});
                    }
                }
            }
            // 4000名で1フレームに複数回つまみを動かし、描画窓の上限・空白・差替え回数を確認する。
            count=4000;info.currentModalInfo=null;info.modalHistory=[];render(0);await wait(150);
            const bar=list.customScrollbar;bar.update();
            const body=list.querySelector('.virtual-scroll-body');
            let replacements=0, maxRows=0, blankFrames=0, maxReplacements=0;
            const changes=new MutationObserver(records=>{replacements+=records.length;});
            changes.observe(body,{childList:true});
            const range=bar.trackY.clientHeight-parseFloat(bar.thumbY.style.height);
            const max=list.scrollHeight-list.clientHeight;
            const start=list.scrollTop;
            bar.onStartY({button:0,clientY:100,cancelable:true,preventDefault(){}});
            for(let i=0;i<24;i++) {
                const previous=replacements;
                const ratio=(i%2===0 ? .1 : .9)+(i%3)*.02;
                for(let j=0;j<5;j++) bar.onMoveY({clientY:100+(max*(ratio+j*.001)-start)/max*range});
                // scroll event→rAF→paint相当まで待つ。時間による速度判定はしない。
                await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                const state=snapshot();
                maxRows=Math.max(maxRows,state.dom);
                if(state.first===undefined || state.last===undefined) blankFrames++;
                maxReplacements=Math.max(maxReplacements,replacements-previous);
            }
            bar.onEnd();await wait(225);changes.disconnect();
            const stress={maxRows,blankFrames,maxReplacements,replacements};
            // 実際の列見出し・タブ・詳細の戻る操作で、全件再計算と表示位置を検査する。
            const sortChecks=[];
            let castleCalls=0, salaryCalls=0;
            const originalGetCastle=info.game.getCastle;
            info.game.getCastle=(id)=>{castleCalls++;return originalGetCastle(id);};
            for(let i=0;i<bushos.length;i++) {
                bushos[i].leadership=(i*7919)%121;
                bushos[i].getSalary=()=>{salaryCalls++;return (i*7919)%67;};
            }
            for(const sortKey of ['leadership','salary']) {
                if(sortKey==='salary') {
                    document.querySelector('#selector-tabs [data-tab="status"]').click();await wait(120);
                }
                const value=b=>sortKey==='leadership'?b.leadership:(b.isDaimyo?0:(b.id-1)*7919%67);
                // 詳細遷移で旧stable baseは破棄される。既存のソート元契約に従い同点順も比較する。
                const base=info._stableSortBases?.busho || info.bushoSavedBushos;
                const expected=Array.from(base).sort((a,b)=>value(b)-value(a)).map(b=>b.id).join(',');
                castleCalls=0;salaryCalls=0;
                list.querySelector('[data-sort="'+sortKey+'"]').click();await wait(120);
                if(info.bushoSavedSortedBushos.map(b=>b.id).join(',')!==expected)throw Error(sortKey+' 並び順');
                const counts={castle:castleCalls,salary:salaryCalls};
                const before=snapshot();
                const row=list.querySelector('[data-action-index="'+before.first+'"]');
                if(!row)throw Error(sortKey+' 表示窓なし');
                row.click();if(info.currentModalInfo.pageType!=='busho_detail')throw Error('詳細なし');
                const sorted=info.bushoSavedSortedBushos;
                castleCalls=0;salaryCalls=0;
                document.getElementById('selector-back-btn').click();await wait(150);
                if(info.bushoSavedSortedBushos!==sorted)throw Error(sortKey+' 戻り時に再ソート');
                const after=snapshot();
                for(const key of ['top','max','first','last'])if(before[key]!==after[key])throw Error(sortKey+' 戻り位置 '+key);
                if(Math.abs(before.offset-after.offset)>=.1)throw Error(sortKey+' 行の画面内位置');
                sortChecks.push({sortKey,counts,returned:{castle:castleCalls,salary:salaryCalls}});
            }
            info._stopActiveListRendering();info.selectorView.releaseListContent();return {results,stress,sortChecks};
        })()`;
        const result = await cdp.call('Runtime.evaluate', {expression,returnByValue:true,awaitPromise:true});
        if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
        const {results,stress,sortChecks}=result.result.value;
        for (const check of sortChecks) {
            if (check.sortKey === 'leadership') {
                assert.strictEqual(check.counts.castle,0,label+' 能力ソートの拠点照会');
                assert.strictEqual(check.returned.castle,0,label+' 能力一覧復帰の拠点照会');
            } else {
                assert.ok(check.counts.salary >= 3999 && check.counts.salary < 4100,label+' 俸禄計算は一人一回＋表示行のみ '+JSON.stringify(check));
                assert.ok(check.returned.salary<100,label+' 戻り時は表示行だけ俸禄計算');
            }
        }
        console.log('  4000名列ソート・詳細復帰 '+label+' '+JSON.stringify(sortChecks));
        assert.ok(stress.maxRows>0 && stress.maxRows<100,label+' 高速ドラッグ時のDOM上限');
        assert.strictEqual(stress.blankFrames,0,label+' 高速ドラッグ時の表示窓欠落');
        assert.ok(stress.maxReplacements<=2,label+' 連続移動の描画差替えをフレームで集約 '+JSON.stringify(stress));
        console.log('  4000名高速ドラッグ '+label+' '+JSON.stringify(stress));
        for (const c of results) {
            const tag=label+'/'+c.count+'/'+c.ratio+'/'+c.repeat;
            assert.strictEqual(Number(c.before.first),c.selected,tag+' 選択人物');
            assert.ok(Math.abs(c.held-c.before.max*c.ratio)<=1,tag+' つまみ保持中は行補正しない');
            assert.ok(c.before.dom < 100,tag+' DOM表示窓のみ');
            if (c.ratio===1) assert.strictEqual(Number(c.before.last),c.count-1,tag+' 最終行');
            for (const state of [c.immediate,c.after]) {
                for (const key of ['top','max','first','last']) assert.strictEqual(state[key],c.before[key],tag+' '+key+' '+JSON.stringify(c));
                assert.ok(Math.abs(state.offset-c.before.offset)<.1,tag+' 行の画面内位置');
            }
        }
        console.log('✓ '+label+' 200/1000/4000名・各2往復18条件・ドラッグ直後の通常→仮想切替2条件');
    }
}

async function validateIncrementalListTextFit(cdp) {
    const infoSource = ['selector_modal_view.js', 'ui_info.js'].map(name => fs.readFileSync(path.join(ROOT, 'js', name), 'utf8')).join('\n');
    const html = `<!doctype html><html><head><style>
        #selector-list { height:450px;width:600px;overflow:auto; }
        .select-item { display:flex;height:40px; }
        .col-name { font-size:18px;width:140px; }
    </style></head><body><div id="selector-list"></div><div id="pager"></div></body></html>`;
    for (const [mode, isPc, touch] of [
        ['normal', true, false], ['normal', false, true],
        ['virtual', true, false], ['virtual', false, true],
        ['paged', false, true]
    ]) {
        const width = isPc ? 1280 : 390;
        const height = isPc ? 720 : 844;
        await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: !isPc });
        const expression = `(async () => {
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.toggle('is-pc', ${isPc});
            document.body.classList.toggle('is-touch-input', ${touch});
            window.__mobileLowMemoryMode = ${mode === 'paged'};
            const {Info, View} = new Function(${JSON.stringify(infoSource + '\nreturn {Info:UIInfoManager, View:SelectorModalView};')})();
            const info = Object.create(Info.prototype);
            info._currentListRenderId = 0;
            info.modalHistory = [];
            info.ui = { updateCustomScrollbars() {} };
            info.selectorView = new View(info.ui);
            Object.assign(info.selectorView, {
                open() { return { listContainer:document.getElementById('selector-list'), pagerEl:document.getElementById('pager') }; },
                fitListViewportToWholeRows() { return { itemRows:7, rowStep:40 }; },
                measureLogicalListRowStep() { return 40; }
            });
            const makeRows = count => Array.from({length:count}, (_, i) => ({ cells:[
                '<span class="col-name">' + '山田'.repeat(i % 8 + 1) + '</span>',
                '<span class="col-other">' + i + '</span>'
            ] }));
            const list = document.getElementById('selector-list');
            const originalQuery = Element.prototype.querySelectorAll;
            let fullScanCalls = 0;
            Element.prototype.querySelectorAll = function(selector) {
                if (selector === '.select-item') fullScanCalls++;
                return originalQuery.call(this, selector);
            };
            const take = () => Array.from(originalQuery.call(list, '.select-item'))
                .filter(el => !el.classList.contains('is-placeholder-row'))
                .map(el => ({ text:el.querySelector('.col-name').textContent,
                    font:el.querySelector('.col-name').style.fontSize,
                    index:Number(el.querySelector('.col-other').textContent) }));
            const target = ${mode === 'normal' ? 149 : 185};
            info._renderListModal({title:'一覧',items:makeRows(target),
                headers:['名称','値'],disableRowViewportFit:${mode === 'paged' ? 'false' : 'true'}});
            await new Promise(resolve => setTimeout(resolve, 240));
            const first = take();
            const scanCount = fullScanCalls;
            let later = null;
            if ('${mode}' === 'virtual') {
                list.scrollTop = 1100;
                list.dispatchEvent(new Event('scroll'));
                await new Promise(resolve => setTimeout(resolve, 130));
                later = take();
            } else if ('${mode}' === 'paged') {
                document.querySelector('.low-memory-page-next').click();
                await new Promise(resolve => setTimeout(resolve, 85));
                later = take();
            } else {
                // 旧描画予約が別の一覧へ作用しないことも確認する。
                info._renderListModal({title:'次の一覧',items:makeRows(4),
                    headers:['名称','値'],disableRowViewportFit:true});
                await new Promise(resolve => setTimeout(resolve, 80));
                later = take();
            }
            info._stopActiveListRendering();
            // 実際のブラウザの予約・解除を計測する。描画途中に別画面へ切替/閉鎖したら、
            // 世代判定で後から空振りするだけでなく、旧一覧の予約そのものが消えることを確認。
            const releaseView = new View(info.ui);
            releaseView.getElements = () => ({listContainer:list, pagerEl:document.getElementById('pager')});
            const cleanupResults = [];
            for (const release of ['stop', 'view']) {
                for (let cycle=0; cycle<3; cycle++) {
                    const raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame;
                    const timer = window.setTimeout, clear = window.clearTimeout;
                    const frames = new Set(), timers = new Set();
                    let executed = 0;
                    window.requestAnimationFrame = cb => {
                        const id = raf.call(window, t => {frames.delete(id);executed++;cb(t);});
                        frames.add(id);return id;
                    };
                    window.cancelAnimationFrame = id => {frames.delete(id);caf.call(window,id);};
                    window.setTimeout = (cb, delay) => {
                        const id = timer.call(window, () => {timers.delete(id);executed++;cb();},delay);
                        timers.add(id);return id;
                    };
                    window.clearTimeout = id => {timers.delete(id);clear.call(window,id);};
                    let before, pending, stale, savedPosition;
                    try {
                        info._renderListModal({title:'終了直前の一覧',items:makeRows(target),headers:['名称','値'],disableRowViewportFit:${mode === 'paged' ? 'false' : 'true'}});
                        if ('${mode}' === 'virtual') {
                            list.scrollTop=1100;list.dispatchEvent(new Event('scroll'));
                        } else if ('${mode}' === 'paged') {
                            document.querySelector('.low-memory-page-next').click();
                        }
                        before={frames:frames.size,timers:timers.size};
                        savedPosition=info._getListResumePosition(list);
                        if (release === 'stop') info._stopActiveListRendering();
                        else releaseView.releaseListContent();
                        pending=frames.size+timers.size;
                        stale=!!(list._scheduleVirtualRowSnap || list.dataset.virtualManagedSnap || list._listRenderCleanup || list.dataset.lowMemoryResumePosition !== undefined);
                    } finally {
                        window.requestAnimationFrame=raf;window.cancelAnimationFrame=caf;
                        window.setTimeout=timer;window.clearTimeout=clear;
                    }
                    await new Promise(resolve=>setTimeout(resolve,180));
                    cleanupResults.push({release,cycle,before,pending,stale,executed,savedPosition});
                }
            }
            Element.prototype.querySelectorAll = originalQuery;
            return {first,later,scanCount,cleanupResults};
        })()`;
        const result = await cdp.call('Runtime.evaluate', { expression, returnByValue:true, awaitPromise:true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
        const { first, later, scanCount, cleanupResults } = result.result.value;
        for (const c of cleanupResults) {
            const tag=mode+'/'+isPc+'/'+c.release+'/'+c.cycle;
            assert.ok(c.before.frames+c.before.timers>0,tag+' 旧一覧の描画予約がある');
            assert.strictEqual(c.pending,0,tag+' 未解除予約なし');
            assert.strictEqual(c.executed,0,tag+' 解除後に旧予約を実行しない');
            assert.strictEqual(c.stale,false,tag+' 補正・描画・旧ページ参照なし');
            if (mode === 'paged') assert.strictEqual(c.savedPosition,1000,tag+' 解除前のページ位置は保存可能');
        }
        const targetLength = mode === 'normal' ? 149 : (mode === 'paged' ? 7 : first.length);
        assert.strictEqual(first.length, targetLength, `${mode}/${isPc}: 初期表示行数`);
        const assertFit = (rows, label) => {
            for (const row of rows) {
                const len = row.text.length;
                const expected = len <= 4 ? '' : len === 6 ? 'calc(80%)' : len >= 8 ? 'calc(60%)' : 'calc(90%)';
                assert.strictEqual(row.font, expected, `${label}: ${row.text} の文字サイズ`);
            }
        };
        assertFit(first, `${mode}/${isPc}: 初期`);
        assertFit(later, `${mode}/${isPc}: 切替後`);
        if (mode === 'normal') {
            assert.ok(scanCount <= 1, '分割追加のたびに既存全行を再走査しない');
            assert.strictEqual(later.length, 4, '次の一覧への切替後も旧行を持ち越さない');
        } else if (mode === 'paged') {
            assert.strictEqual(later.length, 7, '低メモリページ送りの行数を維持');
            assert.notStrictEqual(first[0].text, later[0].text, '次ページの人物に切り替わる');
        } else {
            assert.ok(first.length > 10 && first.length < 100, '仮想一覧は表示窓だけ描画する');
            assert.notStrictEqual(first[0].index, later[0].index, '仮想スクロールを反映する: '+JSON.stringify({first:first[0],later:later[0]}));
        }
    }
    console.log('✓ r937 共通一覧の文字調整は新規行のみ。PC・スマホ通常/仮想、低メモリページで結果一致・描画予約解除30条件');
}

// r972: 本番indexの戦争結果DOM・CSS・View・共通文字圧縮をそのまま利用。
// 文字長、桁、リザルト/戦況切替で枠・ボタン・左右軍の矩形が変わらないことを実測する。
async function validateWarProgressAndResultLayout(cdp) {
    const index = fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
    const css = fs.readFileSync(path.join(ROOT,'css','style.css'),'utf8');
    const start = index.indexOf('<div id="war-result-modal"');
    const end = index.indexOf('<div id="result-modal"',start);
    assert.ok(start>=0 && end>start);
    const markup=index.slice(start,end);
    const scripts=['js/stat_presenter.js','js/ui.js','js/ui_war_result.js'].map(f=>fs.readFileSync(path.join(ROOT,f),'utf8')).join('\n');
    // 同梱顔画像だけを実際のHTTP画像として読み込み、欠損時の共通フォールバックも検証する。
    const faceServer=http.createServer((req,res)=>{
        if (!/^\/data\/images\/faceicons\/[A-Za-z0-9_-]+\.webp$/.test(req.url)) {res.writeHead(404);res.end();return;}
        const file=path.join(ROOT,req.url.slice(1));
        if (!fs.existsSync(file)) {res.writeHead(404);res.end();return;}
        res.setHeader('Content-Type','image/webp');res.end(fs.readFileSync(file));
    });
    await new Promise(resolve=>faceServer.listen(0,'127.0.0.1',resolve));
    try {
    const html=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><base href="http://127.0.0.1:${faceServer.address().port}/"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css.replace(/<\/style/gi,'<\\/style')}</style></head><body><div id="game-screen">${markup}</div></body></html>`;
    const expr = (pc,w,h) => `(async () => {
        document.open();document.write(${JSON.stringify(html)});document.close();
        document.body.classList.toggle('is-pc',${pc});
        const screen=document.getElementById('game-screen');Object.assign(screen.style,{width:'${w}px',height:'${h}px',position:'absolute',left:'0',top:'0',transform:'none',background:'#18251d'});
        const UI=(new Function(${JSON.stringify(scripts+'\nreturn UIManager;')}))();
        const ui=Object.create(UI.prototype);ui.prepareCoveredViewForOpen=el=>el.classList.remove('hidden');ui.beginModalHandoff=()=>()=>{};
        const frame=(turn,a,d,ar,dr)=>({turn,attacker:{soldiers:a,rice:ar},defender:{soldiers:d,rice:dr}});
        const frames=[frame(0,30000,18000,24000,36000),frame(1,25000,12400,18000,29000),frame(2,900,100,100,10)];
        const short={title:'野戦',target:'稲葉山城の戦い',attacker:'織田家',defender:'斎藤家',attackerLeader:'織田信長',defenderLeader:'斎藤龍興',attackerFace:'oda_nobunaga.webp',defenderFace:'saitou_tatsuoki.webp',description:'',tone:''};
        const long={...short,title:'攻城戦',target:'非常に長い名前の諸勢力が守る大きな城の戦い',attacker:'南部大浦一族と非常に長い名前の応援軍',defender:'非常に長い名称を持つ諸勢力守備軍',attackerLeader:'非常に長い名前を持つ総大将',defenderLeader:'非常に長い名前を持つ守備大将'};
        const sel=['.war-result-content','.war-result-armies','.war-result-army:first-child','.war-result-army:last-child','.war-result-title','.war-result-target','.war-result-description','.war-result-footer','#war-result-close-btn'];
        const tracks=['#war-progress-attacker-soldiers','#war-progress-defender-soldiers','#war-progress-attacker-rice','#war-progress-defender-rice',...Array.from({length:4},(_,i)=>'.war-result-army:nth-child('+(i<2?1:3)+') .war-progress-metric:nth-child('+(i%2+1)+') .war-progress-track')];
        const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return [r.x,r.y,r.width,r.height];};
        const snapshot=()=>sel.map(rect);
        const progress=async(data,values)=>{await ui.showWarResult({...data,progressFrames:values},()=>{});clearTimeout(ui._warResultTimer);};
        const barRatio=(side,metric)=>{const el=document.getElementById('war-progress-'+side+'-'+metric+'-bar');return el.getBoundingClientRect().width/el.parentElement.getBoundingClientRect().width;};
        await progress(short,frames);const initial=snapshot(),faceRects=['#war-result-attacker-face','#war-result-defender-face'].map(rect),facesReady=[...document.querySelectorAll('.war-result-face')].every((img,i)=>img.naturalWidth>0&&getComputedStyle(img).visibility==='visible'&&img.getAttribute('src').endsWith(i?'saitou_tatsuoki.webp':'oda_nobunaga.webp')),metricInitial=tracks.map(rect),ratios=[barRatio('attacker','soldiers'),barRatio('defender','soldiers'),barRatio('attacker','rice'),barRatio('defender','rice')];
        ui._renderWarProgressFrame(frames[2],frames[0],false);const after=snapshot(),metricAfter=tracks.map(rect),finalRatios=[barRatio('attacker','soldiers'),barRatio('defender','soldiers')];
        const huge=[frame(0,1234567,999999,9000000,8888888),frame(1,1,0,0,1)];
        huge[0].defender.defense=500;huge[1].defender.defense=0;
        huge[1].logs=['非常に長い名前の部隊が兵糧を使い果たして撤退しました。'.repeat(4)];
        await progress(long,huge);const lengthy=snapshot(),metricLong=tracks.map(rect);
        const defense=document.querySelector('.war-progress-defense');const defenseVisible=getComputedStyle(defense).visibility==='visible';
        const logRect=rect('#war-progress-log'),defenseRect=rect('.war-progress-defense');
        ui._renderWarProgressFrame(huge[1],huge[0],false,true);const siegeFinal=snapshot(),logFinalRect=rect('#war-progress-log'),defenseFinalRect=rect('.war-progress-defense');
        const defenseRatio=barRatio('defender','defense'),defenseZero=document.getElementById('war-progress-defender-defense').textContent==='0';
        const terminalLabel=document.getElementById('war-progress-turn').textContent;
        const logSingleLine=getComputedStyle(document.getElementById('war-progress-log')).whiteSpace==='nowrap';
        const detail=document.getElementById('war-result-description'),detailRect=detail.getBoundingClientRect(),turnRect=document.getElementById('war-progress-turn').getBoundingClientRect(),logBox=document.getElementById('war-progress-log').getBoundingClientRect();
        const logReadable=turnRect.height>0&&logBox.height>0&&turnRect.top>=detailRect.top&&logBox.bottom<=detailRect.bottom+0.5&&logBox.top>=turnRect.bottom-0.5&&detail.scrollHeight<=detail.clientHeight+1;
        // 文字数ではなく実描画幅で圧縮し、行やモーダルの矩形を変えない。
        const log=document.getElementById('war-progress-log'),logText=document.getElementById('war-progress-log-text');
        const retreat='野戦では決着がつかず、攻撃軍は撤退を余儀なくされた！';
        const measureLog=()=>{
            const naturalNode=document.createElement('span');naturalNode.textContent=log.textContent;
            Object.assign(naturalNode.style,{position:'absolute',visibility:'hidden',whiteSpace:'nowrap',width:'max-content'});
            log.appendChild(naturalNode);const natural=naturalNode.getBoundingClientRect().width;naturalNode.remove();
            const textRect=logText.getBoundingClientRect(),box=log.getBoundingClientRect();
            return {natural,available:box.width,scale:Number(logText.style.getPropertyValue('--war-log-scale')||1),contained:textRect.left>=box.left-0.5&&textRect.right<=box.right+0.5,font:getComputedStyle(logText).fontSize,baseFont:getComputedStyle(log).fontSize,ellipsized:logText.scrollWidth>logText.clientWidth+1,title:log.title,text:log.textContent};
        };
        const logFits=[];
        for(const message of ['守備本隊が全滅','兵糧が尽き、攻撃軍は撤退を余儀なくされた！',retreat,huge[1].logs[0],'<>&',retreat]){
            ui._renderWarProgressLog(message);logFits.push(measureLog());
        }
        // 表示中の実幅変化だけで再計測し、次のログを待たずに圧縮を解除する。
        log.style.width='160px';await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const logNarrow=measureLog();
        log.style.width='';await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const logRestored=measureLog();
        const logFitRect=rect('#war-progress-log');
        const metricContained=Array.from(document.querySelectorAll('.war-progress-metric')).every(el=>{const r=el.getBoundingClientRect(),card=el.closest('.war-result-army').getBoundingClientRect();return r.bottom<=card.bottom+0.5&&r.top>=card.top-0.5&&r.left>=card.left-0.5&&r.right<=card.right+0.5;});
        await ui.showWarResult({...short,title:'攻撃軍勝利',description:'稲葉山城を制圧しました。'},()=>{});const resultShort=snapshot();
        await ui.showWarResult({...long,title:'守備軍勝利',description:'長い戦後報告。'.repeat(100)},()=>{});const resultLong=snapshot(),resultFaces=['#war-result-attacker-face','#war-result-defender-face'].map(rect);
        const description=document.getElementById('war-result-description');const scrollable=description.scrollHeight>description.clientHeight&&getComputedStyle(description).overflowY==='auto';
        await ui.showWarResult({...short,attackerFace:'missing_test.webp',defenderFace:null},()=>{});const fallback=document.getElementById('war-result-attacker-face'),absent=document.getElementById('war-result-defender-face');const fallbackOK=fallback.getAttribute('src').endsWith('/unknown_face.webp')&&fallback.naturalWidth>0&&getComputedStyle(fallback).visibility==='visible'&&!absent.hasAttribute('src')&&getComputedStyle(absent).visibility==='hidden';
        // 本番CSSの実アニメーション中と完了時を計測。
        const modal=document.getElementById('war-result-modal'),button=document.getElementById('war-result-close-btn'),cards=[...modal.querySelectorAll('.war-result-army')];
        const oldFont=button.style.fontFamily, oldText=button.textContent;
        const fontRects=[];
        // 字形のメトリクスに依存しない固定外形を、フォント差と両文言で確認する。
        for (const font of ['Arial, sans-serif','"Noto Serif CJK JP", serif','"Noto Sans CJK JP", sans-serif']) {
            button.style.fontFamily=font;
            for (const label of ['省略','閉じる']) {button.textContent=label;fontRects.push({font,label,rect:rect('#war-result-close-btn'),lineHeight:getComputedStyle(button).lineHeight});}
        }
        button.style.fontFamily=oldFont;button.textContent=oldText;

        const waitUntil=async predicate=>{const end=performance.now()+3500;while(!predicate()){if(performance.now()>end)throw new Error('明暗演出完了待ち timeout');await new Promise(requestAnimationFrame);}};
        const filters=()=>cards.map(el=>getComputedStyle(el).filter);
        const surfaces=()=>cards.map(el=>{const css=getComputedStyle(el);return [css.backgroundColor,css.borderTopColor].join('/');});
        const neutralSurfaces=()=>surfaces().every(x=>x==='rgba(0, 0, 0, 0.23)/rgba(215, 185, 112, 0.35)');
        const victorySurface='rgb(64, 84, 58)/rgb(194, 161, 94)', defeatSurface='rgb(21, 35, 27)/rgb(142, 149, 133)';
        const hiddenButton=()=>button.disabled&&getComputedStyle(button).visibility==='hidden';
        let called=0;
        await ui.showWarResult({...short,winnerSide:'attacker'},()=>called++);
        const neutral=filters().every(x=>x==='none')&&neutralSurfaces()&&hiddenButton();const revealRect=snapshot();button.click();
        await waitUntil(()=>modal.classList.contains('is-outcome-revealing'));
        const animating=hiddenButton()&&cards.every(card=>card.getAnimations().some(a=>a.animationName==='war-result-reveal'));
        button.click();const blocked=called===0;
        await waitUntil(()=>!button.disabled);
        const attackerVictory=filters().join(',')==='brightness(1.32),brightness(0.55)'&&surfaces().join(',')===[victorySurface,defeatSurface].join(',')&&getComputedStyle(button).visibility==='visible';const finishedRect=snapshot();
        await ui.showWarResult({...short,winnerSide:'defender'},()=>called++);
        const reset=filters().every(x=>x==='none')&&neutralSurfaces()&&hiddenButton();
        await waitUntil(()=>!button.disabled);
        const defenderVictory=filters().join(',')==='brightness(0.55),brightness(1.32)'&&surfaces().join(',')===[defeatSurface,victorySurface].join(',');button.click();const confirmedOnce=called===1;
        await ui.showWarResult({...short,winnerSide:'attacker'},()=>called++);
        await waitUntil(()=>modal.classList.contains('is-outcome-revealing'));
        await progress({...short,winnerSide:'defender'},frames);
        const progressNeutral=filters().every(x=>x==='none')&&neutralSurfaces()&&!button.disabled&&button.textContent==='省略';
        const outcomeOK=neutral&&animating&&blocked&&attackerVictory&&reset&&defenderVictory&&confirmedOnce&&progressNeutral;
        // 検査後は通常の初期状態に戻し、確認用の実描画を残す。
        await progress(short,frames);const fieldDefenseHidden=getComputedStyle(defense).visibility==='hidden';
        const siegePreview=[frame(0,30000,18000,24000,36000),frame(3,11200,3400,2300,0)];siegePreview[0].defender.defense=750;siegePreview[1].defender.defense=0;siegePreview[1].logs=['城の防御力が尽きた'];
        await progress({...short,title:'攻城戦'},siegePreview);ui._renderWarProgressFrame(siegePreview[1],siegePreview[0],false,true);window.__warLayoutPreview={ui,short,frames};
        return {fontRects,outcomeOK,revealRect,finishedRect,faceRects,resultFaces,facesReady,fallbackOK,initial,after,lengthy,metricInitial,metricAfter,metricLong,resultShort,resultLong,ratios,finalRatios,metricContained,scrollable,defenseVisible,fieldDefenseHidden,defenseZero,defenseRatio,terminalLabel,logSingleLine,logReadable,logRect,logFinalRect,defenseRect,defenseFinalRect,siegeFinal,logFits,logNarrow,logRestored,logFitRect};
    })()`;
    for (const dev of [{name:'PC',w:1280,h:720,pc:true},{name:'SP',w:360,h:640,pc:false}]) {
        await cdp.call('Emulation.setDeviceMetricsOverride',{width:dev.w,height:dev.h,deviceScaleFactor:1,mobile:!dev.pc});
        const res=await cdp.call('Runtime.evaluate',{expression:expr(dev.pc,dev.w,dev.h),returnByValue:true,awaitPromise:true});
        if(res.exceptionDetails)throw new Error(JSON.stringify(res.exceptionDetails));
        const v=res.result.value;assert.ok(v,dev.name+' 計測値なし');
        const same=(a,b,label)=>a.forEach((r,i)=>r.forEach((n,j)=>approx(b[i][j],n,0.6,dev.name+' '+label+' '+i+':'+j)));
        for(const probe of v.fontRects) same([v.resultShort[8]],[probe.rect],'ボタン書体・文言固定 '+probe.font+' '+probe.label);
        assert.ok(v.outcomeOK,dev.name+' 明暗演出の順序・反転・操作禁止・戦況の中立復帰');same(v.revealRect,v.finishedRect,'演出前後の外形');
        same(v.faceRects.map(r=>[r[0],r[2],r[3]]),v.resultFaces.map(r=>[r[0],r[2],r[3]]),'顔枠幅・高さ・横位置固定');assert.ok(v.facesReady&&v.fallbackOK,dev.name+' 顔画像decode・欠損フォールバック・不在消去');
        same(v.initial,v.after,'数値変動後');same(v.initial,v.lengthy,'長い名前・7桁');same(v.initial,v.siegeFinal,'攻城戦の決着時');same([v.logRect],[v.logFinalRect],'ログ欄固定');same([v.defenseRect],[v.defenseFinalRect],'防御力欄固定');
        assert.ok(v.defenseVisible&&v.fieldDefenseHidden&&v.defenseZero&&v.logSingleLine&&v.logReadable,dev.name+' 防御力と固定ログ表示');assert.strictEqual(v.terminalLabel,'第1ターン・決着');approx(v.defenseRatio,0,.01,dev.name+' 防御0');
        for(const fit of [...v.logFits,v.logNarrow,v.logRestored]){
            approx(fit.scale,Math.max(.65,Math.min(1,fit.available/fit.natural)),.005,dev.name+' 実幅に基づく圧縮');
            assert.ok(fit.contained&&fit.font===fit.baseFont&&fit.title===fit.text,dev.name+' ログの高さ・幅・原文保持');
        }
        assert.ok(v.logFits[0].scale===1&&v.logFits[1].scale===1&&v.logFits[3].ellipsized&&v.logFits[4].text==='<>&',dev.name+' 収まるログは無圧縮、極長文は省略、文字列は安全に表示');
        assert.ok(v.logNarrow.scale<v.logRestored.scale,dev.name+' 表示中の幅変化に追従');same([v.logRect],[v.logFitRect],'圧縮・幅復帰後の固定欄');
        same(v.metricInitial,v.metricAfter,'ゲージ枠と数値欄');same(v.metricInitial,v.metricLong,'長い名称と多桁');
        same(v.resultShort,v.resultLong,'長い戦後文');same(v.initial,v.resultShort,'戦況→結果の外形');
        for(let i=0;i<4;i++)approx(v.ratios[i],[1,.6,2/3,1][i],.015,dev.name+' 初期比 '+i);
        approx(v.finalRatios[0],.03,.015,dev.name+' 消耗後の固定尺度');approx(v.finalRatios[1],1/180,.01,dev.name+' 消耗後の固定尺度');
        assert.ok(v.metricContained,dev.name+' 数値・ゲージをカード外へ出さない');assert.ok(v.scrollable,dev.name+' 長文も固定領域内で読める');
        const btn=v.initial[8];assert.ok(btn[0]>=0&&btn[1]>=0&&btn[0]+btn[2]<=dev.w+1&&btn[1]+btn[3]<=dev.h+1,dev.name+' 閉じるボタンが画面内');
        if (process.env.WAR_PREVIEW_DIR) {
            await new Promise(resolve=>setTimeout(resolve,100));
            const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});
            fs.writeFileSync(path.join(process.env.WAR_PREVIEW_DIR,`r976_攻城戦況_${dev.name}.png`),Buffer.from(shot.data,'base64'));
            await cdp.call('Runtime.evaluate',{expression:`(async()=>{const {ui,short}=window.__warLayoutPreview;await ui.showWarResult({...short,title:'攻撃軍勝利',tone:'victory',winnerSide:'attacker',description:'織田家が稲葉山城を制圧しました。'},()=>{});return true;})()`,returnByValue:true,awaitPromise:true});
            await cdp.call('Runtime.evaluate',{expression:`(async()=>{while(document.getElementById("war-result-close-btn").disabled)await new Promise(requestAnimationFrame);return true;})()`,returnByValue:true,awaitPromise:true});
            const resultShot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});
            fs.writeFileSync(path.join(process.env.WAR_PREVIEW_DIR,`r976_リザルト_${dev.name}.png`),Buffer.from(resultShot.data,'base64'));
        }
    }
    console.log('✓ 他家戦況・戦争リザルト PC/SP顔画像・固定矩形・明暗演出 regression');
    } finally { await new Promise(resolve=>faceServer.close(resolve)); }
}

async function validateDefenderQuantityBackdrop(cdp) {
    const read = name=>fs.readFileSync(path.join(ROOT,name),'utf8');
    const css=read('css/style.css'), ui=read('js/ui.js'), prep=read('js/war_preparation_controller.js'), effort=read('js/war_effort.js');
    const settings=read('js/user_settings.js'), mapGraph=read('js/map_graph.js');
    const src=read('js/ui_slider.js');
    const handler=src.slice(src.indexOf('this.ui.quantityConfirmBtn.onclick = async () => {'),src.indexOf('\n        const cancelBtn = this.ui.quantityModal.querySelector',src.indexOf('this.ui.quantityConfirmBtn.onclick = async () => {')));
    const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css.replace(/<\/style/gi,'<\\/style')}</style></head><body><div id="game-screen" style="position:absolute;inset:0;background:#405944"><div id="modal-handoff-backdrop" class="hidden"></div><div id="quantity-modal" class="modal"><div class="modal-content quantity-content"><button id="qty-confirm">決定</button></div></div><div id="selector-modal" class="modal hidden"></div><div id="dialog-modal" class="modal hidden"><div class="modal-content modal-small"><div id="dialog-left-name" class="hidden"></div><div id="dialog-left-face"></div><div id="dialog-message" class="message-area"></div><div id="dialog-right-name" class="hidden"></div><div id="dialog-right-face"></div><div class="modal-footer"><button id="dialog-btn-ok">進む</button></div></div></div><div id="intercept-confirm-modal" class="modal hidden"><div class="modal-content">迎撃</div></div></div></body></html>`;
    for(const [width,height,pc] of [[1280,720,true],[390,844,false]])  {
        await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:!pc});
        const r=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
            document.open();document.write(${JSON.stringify(html)});document.close();document.body.classList.toggle('is-pc',${pc});
            new Function(${JSON.stringify(settings)})();
            new Function(${JSON.stringify(mapGraph)})();
            const UI=(new Function(${JSON.stringify(ui+'\nreturn UIManager;')}))();
            const Prep=(new Function(${JSON.stringify(prep+'\nreturn WarPreparationController;')}))();
            const War=(new Function(${JSON.stringify('class WarManager {}\n'+effort+'\nreturn WarManager;')}))();
            const ui=Object.create(UI.prototype); const war=new War();
            const def={id:2,ownerClan:1,provinceId:1,getConnectedCastles:()=>new Set([3])},helper={id:3,provinceId:1};
            const game={phase:'game',isWatchMode:false,playerClanId:1,ui,getCastle:()=>helper,getProvince:()=>null,getBusho:id=>({id,name:'武将'}),diplomacyManager:{findAvailableReinforcements:()=>[]},reinforcementService:{createManualCastleReinforcement:(c,b,s)=>({castle:c,bushos:b,...s})}};
            ui.game=game;war.game=game;war.state={};ui.dialogQueue=[];ui.isDialogShowing=false;ui._dialogGeneration=0;ui._dialogGuardHeld=false;ui.hideAIGuardTemporarily=()=>{};ui.restoreAIGuard=()=>{};ui._prepareDialogFaces=()=>new Promise(r=>setTimeout(()=>r({leftImg:null,rightImg:null}),150));
            ui.quantityModal=document.getElementById('quantity-modal');ui.quantityConfirmBtn=document.getElementById('qty-confirm');const selector=document.getElementById('selector-modal'), dialog=document.getElementById('dialog-modal'),target=document.getElementById('intercept-confirm-modal'),back=document.getElementById('modal-handoff-backdrop');
            ui.info={closeCommonModal:()=>selector.classList.add('hidden')};ui._initModalHandoffBackdrop();
            let extraData, calls=0, confirmedSoldiers=0;ui.openQuantitySelector=(_t,_c,_u,opts)=>extraData=opts;
            new Prep(game).handleBushoSelectionForDefSelfReinf(3,[1],def,reinf=>{confirmedSoldiers=reinf.soldiers;return war.checkDefenderReinforcement(def,9,async()=>{calls++;ui.showDialog('援軍が参戦しました',false,()=>{});});});
            const deps={type:'def_self_reinf_supplies',extraData,selectionExtraData:extraData,parentSelectorSuspended:true,quantityOwnsAIGuardHide:false,inputs:{soldiers:{num:{value:'600'}},rice:{num:{value:'500'}}},targetId:2,data:[helper],checkValidQuantity(){},cancelQuantityUIUpdate(){},finishQuantityModalClose(){ui.quantityModal.classList.add('hidden')},closeQuantityModal(){ui.quantityModal.classList.add('hidden')}};
            const build=new Function('deps','const {type,extraData,selectionExtraData,parentSelectorSuspended,quantityOwnsAIGuardHide,inputs,targetId,data,checkValidQuantity,cancelQuantityUIUpdate,finishQuantityModalClose,closeQuantityModal}=deps;let confirming=false;const quantityContent=this.ui.quantityModal.querySelector(".quantity-content");'+${JSON.stringify(handler)}+';return this.ui.quantityConfirmBtn.onclick;');build.call({ui,game},deps);
            let running=true,samples=0,uncovered=0,dialogSeen=false,backSeen=false;const visible=e=>!e.classList.contains('hidden');
            const tick=()=>{if(!running)return;samples++;if(visible(dialog))dialogSeen=true;if(visible(back))backSeen=true;if(!visible(selector)&&!visible(ui.quantityModal)&&!visible(dialog)&&!visible(back))uncovered++;requestAnimationFrame(tick)};requestAnimationFrame(tick);
            ui.quantityConfirmBtn.click();await new Promise(r=>setTimeout(r,650));running=false;
            return {pc:${pc},samples,uncovered,dialogSeen,backSeen,calls,confirmedSoldiers};
        })()`,returnByValue:true,awaitPromise:true});
        if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));const d=r.result.value;console.log(JSON.stringify(d));assert.ok(d.samples>10&&d.dialogSeen&&d.backSeen&&d.calls===1&&d.confirmedSoldiers===600);assert.strictEqual(d.uncovered,0,'守備側数量確定→参戦会話準備中に暗幕なしのフレームを作らない');
    }
    console.log('✓ r1025 PC/スマホ 守備側援軍数量確定→参戦会話の復帰paint中に暗幕を解除しない');
}

// r1027: 雪は通常地図の継続状態。描画最適化が更新・復帰・雪解けを壊さないことを実Canvasで確認。
async function validateSnowOverlayPersistence(cdp) {
    const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');
    const source = read('js/ui.js') + '\n' + read('js/ui_map.js') + '\nreturn UIManager;';
    const html = '<!doctype html><html><body><div id="map-container" style="position:relative"></div></body></html>';
    for (const [mode, pc, low] of [['PC', true, false], ['SP', false, false], ['SP-low', false, true]]) {
        await cdp.call('Emulation.setDeviceMetricsOverride', {width:pc?1280:390,height:pc?720:844,deviceScaleFactor:1,mobile:!pc});
        const r=await cdp.call('Runtime.evaluate',{expression:`(async()=>{
            document.open();document.write(${JSON.stringify(html)});document.close();
            document.body.classList.toggle('is-pc',${pc});window.__mobileLowMemoryMode=${low};
            const UI=(new Function(${JSON.stringify(source)}))();
            const ui=Object.create(UI.prototype), mapEl=document.getElementById('map-container');
            const w=96,h=64, provinces=[{id:1,statusEffects:['heavySnow']},{id:2,statusEffects:[]}];
            const ids=Uint8Array.from({length:w*h},(_,i)=>i%w<w/2?1:2);
            window.DataManager={provincePixelMap:ids,castlePixelMap:ids,hexToRgb:()=>({r:100,g:110,b:120}),castlePixelBounds:{1:{minX:0,maxX:47,minY:0,maxY:63},2:{minX:48,maxX:95,minY:0,maxY:63}}};
            const castles=[{id:1,ownerClan:1,x:24,y:32},{id:2,ownerClan:2,x:72,y:32}];
            const game={phase:'game',selectionMode:null,validTargets:[],mapWidth:w,mapHeight:h,provinces,castles,clans:[{id:1,color:'#646e78'},{id:2,color:'#646e78'}],castleOwnershipVersion:0,_castleColorDirtyIds:new Set(),getCurrentTurnCastle:()=>null};
            const base=document.createElement('div'), route=document.createElement('div');
            let reuse=true, snowPaints=0;
            Object.assign(ui,{game,mapEl,hasInitializedMap:true,isBackgroundPaused:false,_ensureMapBaseImage:()=>base,_canReuseCastleCardLayer:()=>reuse,_releaseCastleCardCache(){},_getOrBuildMapRouteSvg:()=>route,_syncCastleCardLayer(){},updateInfoPanel(){},updateCastleGlows(){},refreshCastlePresentations:()=>true,updateKeepHighlight(){},renderDaimyoLabels(){}});
            mapEl.appendChild(base);
            const original=ui._paintCanvasByStrips;ui._paintCanvasByStrips=function(canvas,...args){if(canvas.id==='snow-overlay')snowPaints++;return original.call(this,canvas,...args);};
            const get=()=>document.getElementById('snow-overlay');
            const check=()=>{
                const c=get();if(!c)throw Error('snow canvas missing');
                const pc=document.body.classList.contains('is-pc'), scale=pc?1:.25, step=pc?8:4,dot=pc?2:1;
                if(c.width!==w*scale||c.height!==h*scale)throw Error('snow raster size');
                const a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
                let count=0;
                for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
                    const ax=x%step,ay=y%step, draw=(ax<dot&&ay<dot)||(ax>=step/2&&ax<step/2+dot&&ay>=step/2&&ay<step/2+dot);
                    const id=x<c.width/2?1:2;
                    const expected=draw&&provinces[id-1].statusEffects.includes('heavySnow')?210:0;
                    const i=(y*c.width+x)*4;
                    if(a[i+3]!==expected||(expected&&(a[i]!==255||a[i+1]!==255||a[i+2]!==255)))throw Error('snow pixels '+x+','+y);
                    if(expected)count++;
                }return count;
            };
            ui.renderMap();const initial=get(), first=check();if(!first)throw Error('empty snow');
            for(let i=0;i<20;i++){ui.renderMap();if(get()!==initial||check()!==first)throw Error('ordinary render '+i);}
            if(snowPaints!==1)throw Error('unnecessary redraw');
            castles[0].ownerClan=2;game.castleOwnershipVersion++;game._castleColorDirtyIds.add(1);
            ui.refreshCastleOwnershipPresentation([1]);if(get()!==initial||check()!==first)throw Error('ownership update');
            game.selectionMode='war';game.validTargets=[2];ui.renderMap();check();game.selectionMode=null;ui.renderMap();check();
            for(let i=0;i<3;i++){ui.pauseBackgroundUpdates();ui.renderMap();check();ui.resumeBackgroundUpdates();await new Promise(requestAnimationFrame);check();}
            reuse=false;ui.renderMap();reuse=true;if(get()!==initial||check()!==first)throw Error('DOM rebuild');
            get().dispatchEvent(new Event('contextlost',{cancelable:true}));get().getContext('2d').clearRect(0,0,get().width,get().height);get().dispatchEvent(new Event('contextrestored'));check();
            get().remove();ui.recoverPersistentMapPresentation();check();
            document.body.classList.toggle('is-pc',!${pc});ui.syncMapLayoutResources();check();document.body.classList.toggle('is-pc',${pc});ui.syncMapLayoutResources();check();
            ui.pauseBackgroundUpdates();provinces[1].statusEffects.push('heavySnow');ui.updateSnowOverlay();ui.resumeBackgroundUpdates();await new Promise(requestAnimationFrame);if(check()<=first)throw Error('snow expansion');
            provinces.forEach(p=>p.statusEffects=[]);ui.updateSnowOverlay();if(get())throw Error('snow thaw');
            provinces[0].statusEffects=['heavySnow'];ui.renderMap();check();
            // シナリオ終了は通常更新と別。旧Canvasを縮小して参照を解放し、次回は正本から描画する。
            const oldSnow=get(), oldClan=document.getElementById('clan-color-overlay');
            ui.releaseScenarioTransientCaches();
            if(get()||document.getElementById('clan-color-overlay')||ui._lastSnowOverlay||ui._lastClanColorOverlay||oldSnow.width!==1||oldClan.width!==1)throw Error('scenario canvas release');
            ui.renderMap();if(get()===oldSnow||check()!==first)throw Error('new scenario snow');
            // DOM欠損のまま雪解けになっても旧参照を残さない。
            const detached=get();detached.remove();provinces[0].statusEffects=[];ui.updateSnowOverlay();
            if(ui._lastSnowOverlay||detached.width!==1||ui._snowOverlayDirty||ui.lastSnowHash!==null)throw Error('detached snow release');
            provinces[0].statusEffects=['heavySnow'];ui.renderMap();if(check()!==first)throw Error('snow after detached thaw');
            // 解放済みCanvasの遅延復旧通知で、新Canvasの状態を無効にしない。
            const live=get(), hash=ui.lastSnowHash, paints=snowPaints;
            detached.dispatchEvent(new Event('contextrestored'));
            if(get()!==live||ui.lastSnowHash!==hash||snowPaints!==paints||check()!==first)throw Error('stale context restore');
            return {first,snowPaints};
        })()`,returnByValue:true,awaitPromise:true});
        assert.ok(!r.exceptionDetails,mode+': '+JSON.stringify(r.exceptionDetails));
        assert.ok(r.result?.value?.first>0,mode+': snow persistence');
        console.log('✓ 雪Canvas 継続状態・寿命 '+mode+' '+JSON.stringify(r.result.value));
    }
}

async function main() {
    const browser = findBrowser();
    if (!browser) throw new Error('Chrome / Chromium / Edge が見つかりません。CHROME_PATH を指定してください。');
    const port = await freePort();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sengoku-visual-'));
    const userData = path.join(tempDir, 'profile');
    const args = [
        '--headless=new', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars',
        '--remote-allow-origins=*', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, 'about:blank'
    ];
    if (process.platform !== 'win32') args.push('--no-sandbox');
    const child = spawn(browser, args, { stdio: ['ignore', 'ignore', 'ignore'] });
    let cdp;
    try {
        const pages = await waitForJson(`http://127.0.0.1:${port}/json/list`);
        const page = pages.find(item => item.type === 'page');
        assert.ok(page && page.webSocketDebuggerUrl, 'DevTools page endpoint がありません');
        cdp = new CDPClient(page.webSocketDebuggerUrl);
        await cdp.open();
        await cdp.call('Runtime.enable');
        await cdp.call('Page.enable');
        await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
        const html = fixtureHtml();
        await cdp.call('Runtime.evaluate', {
            expression: `document.open();document.write(${JSON.stringify(html)});document.close();true`,
            returnByValue: true,
            awaitPromise: true
        });
        await new Promise(resolve => setTimeout(resolve, 150));
        const expression = `(() => {
            const right = document.getElementById('right-column').getBoundingClientRect();
            return [...document.querySelectorAll('[data-value]')].map(row => {
                const wrapper = row.querySelector('.busho-stat-bar-wrapper').getBoundingClientRect();
                const base = row.querySelector('.bar-bg-busho').getBoundingClientRect();
                const fill = row.querySelector('.bar-fill-busho').getBoundingClientRect();
                const rr = row.getBoundingClientRect();
                return { value:Number(row.dataset.value), wrapper:{left:wrapper.left,right:wrapper.right,width:wrapper.width,height:wrapper.height}, base:{left:base.left,right:base.right,width:base.width,height:base.height}, fill:{left:fill.left,right:fill.right,width:fill.width,height:fill.height}, row:{right:rr.right}, rightColumnLeft:right.left };
            });
        })()`;
        const result = await cdp.call('Runtime.evaluate', { expression, returnByValue: true });
        const rows = result.result && result.result.value;
        assert.ok(Array.isArray(rows), 'ブラウザからゲージ寸法を取得できませんでした');
        validate(rows);

        const shot = await cdp.call('Page.captureScreenshot', { format: 'png', fromSurface: true });
        const screenshot = path.join(tempDir, 'busho_gauge.png');
        fs.writeFileSync(screenshot, Buffer.from(shot.data, 'base64'));
        assert.ok(fs.statSync(screenshot).size > 4000, '確認用スクリーンショットが空に近いです');
        if (process.env.KEEP_VISUAL_SCREENSHOT === '1') {
            const keep = path.join(ROOT, 'tests', 'visual', 'last_busho_gauge.png');
            fs.copyFileSync(screenshot, keep);
            console.log(`  screenshot: ${keep}`);
        }
        console.log('✓ PC武将能力ゲージ visual/layout regression');
        console.log('  80/100/110/120 の幅・高さ・限界突破・右列非侵入を実ブラウザで確認しました');
        await validateListGaugeColors(cdp);
        await validateLegionCouncil(cdp);
        await validateFloatingStatusLayout(cdp);
        await validateCommandAndInterviewStates(cdp);
        await validateEndingAndWatchStates(cdp);
        await validateWatchReturnNoticeLayer(cdp);
        await validateGuideLayout(cdp);
        await validateWarAptitudeLayout(cdp);
        await validateUnitDivideZeroAllocation(cdp);
        await validateDialogConfirmPlacement(cdp);
        await validateDaimyoConfirmStacking(cdp);
        await validateBushoBiographyLayout(cdp);
        await validateSettingsTabsLayout(cdp);
        await validateLowMemoryPagerLayout(cdp);
        await validateFieldWarFullscreen(cdp);
        await validateFieldWarTroopOverlay(cdp);
        await validateFieldWarTopEdge(cdp);
        await validateFieldWarCombatLayering(cdp);
        await validateFieldWarDamagePopup(cdp);
        await validateFieldTerrainLayout(cdp);
        await validateSiegeLayout(cdp);
        await validateTitleMenuStability(cdp);
        await validateMapCompositor(cdp);
        await validateSnowOverlayPersistence(cdp);
        await validateCastleGlowDiff(cdp);
        await validateVirtualListScrollRestoration(cdp);
        await validateIncrementalListTextFit(cdp);
        await validateLoadingPresentation(cdp);
        await validateCastleIconLoading(cdp);
        await validateDomImageDecode(cdp);
        await validateDialogPortraitReuse(cdp);
        await validateAnnualNotificationBatchHandoff(cdp);
        await validateMonthEndDeathDialogHandoff(cdp);
        await validateDiplomacyQuantityHandoff(cdp);
        await validateBreakAllianceResultTransition(cdp);
        await validateTerminalDialogCoveredPaint(cdp);
        await validateDialogChoiceBackdrop(cdp);
        await validateResultModalDoubleClose(cdp);
        await validateDialogToResultNoOverlap(cdp);
        await validateInterceptModalHandoff(cdp);
        await validateDefenderQuantityBackdrop(cdp);
        await validateSelectorCloseContentHandoff(cdp);
        await validateCoveredCloseSuccessorHandoff(cdp);
        await validateDisasterMapHandoff(cdp);
        await validateAIThinkingPresentation(cdp);
        await validateMonthlySavePresentation(cdp);
        await validateDialogToBattleMapHandoff(cdp);
        await validateWarProgressAndResultLayout(cdp);
    } finally {
        if (cdp) cdp.close();
        child.kill('SIGTERM');
        setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 400).unref();
    }
}

main().catch(error => {
    console.error('✗ visual test failed');
    console.error(error && error.stack ? error.stack : error);
    process.exit(1);
});
