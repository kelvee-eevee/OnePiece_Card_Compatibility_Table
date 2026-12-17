import { MAX_TRIALS, validateConfig } from './engine.mjs';

export function configFromChart(state, { players, selectedRow, seed }) {
    if (Object.keys(state.drafts ?? {}).length) throw new Error('分布の入力を確認してください。');
    const own = selectedRow;
    if (!Number.isInteger(own) || own < 0 || own >= state.charCount || !state.labels[own]?.trim()) {
        throw new Error('相性表にリーダー名を入力し、自分のデッキを選択してください。');
    }
    const rows = [], decks = [], weights = [];
    for (let row = 0; row < state.charCount; row++) {
        const share = state.distributions[row] ?? 0;
        if (share === 0 && row !== own) continue;
        const name = state.labels[row]?.trim();
        if (!name) throw new Error(`分布を入力したリーダー${row + 1}に名前を設定してください。`);
        rows.push(row); decks.push(name); weights.push(share);
    }
    if (state.distributions.other > 0) {
        rows.push('other');
        decks.push('その他（まとめ枠）');
        weights.push(state.distributions.other);
    }
    const rate = value => value == null ? null : Number(value);
    const matchup = rows.map(a => rows.map(b => {
        if (a === b) return 50;
        if (a === 'other') {
            const reverse = rate(state.otherMatchups[b]);
            return reverse === null ? null : Number((100 - reverse).toFixed(2));
        }
        if (b === 'other') return rate(state.otherMatchups[a]);
        return rate(state.matchups[`${a}-${b}`]);
    }));
    const config = { players, decks, weights, matchup, ownDeck: rows.indexOf(own), seed };
    validateConfig(config);
    return config;
}

function element(tag, value) {
    const el = document.createElement(tag);
    el.textContent = value;
    return el;
}

function table(headers, rows) {
    const result = document.createElement('table');
    const header = result.createTHead().insertRow();
    headers.forEach(label => {
        const th = element('th', label);
        th.scope = 'col';
        header.append(th);
    });
    const body = result.createTBody();
    rows.forEach(values => {
        const row = body.insertRow();
        values.forEach(value => { row.insertCell().textContent = String(value); });
    });
    return result;
}

export function attachTournamentUI(getState) {
    const get = id => document.getElementById('tournament-' + id);
    const format = get('format'), own = get('own-deck'), seed = get('seed'), status = get('status');
    const single = get('single'), many = get('many'), cancel = get('cancel'), output = get('results'), progress = get('progress');
    const fmt = new Intl.NumberFormat('ja-JP');
    const pct = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 3 });
    let worker = null, signature = '', requestId = 0;

    function configuration() {
        if (!seed.checkValidity()) throw new Error('シードは0〜4294967295の整数です。');
        return configFromChart(getState(), {
            players: Number(format.value), selectedRow: own.value === '' ? -1 : Number(own.value),
            seed: seed.value ? seed.valueAsNumber : 0,
        });
    }

    function stop() {
        worker?.terminate();
        worker = null;
        progress.hidden = true;
        cancel.hidden = true;
    }

    function setReady(message) {
        try {
            configuration();
            single.disabled = many.disabled = worker !== null;
            status.textContent = message ?? '大会を実行できます。同じシードで結果を再現できます。';
        } catch (error) {
            single.disabled = many.disabled = true;
            status.textContent = error.message;
        }
    }

    function fingerprint(state) {
        return JSON.stringify([state.labels, state.charCount, state.distributions, state.drafts,
            state.matchups, state.otherMatchups, format.value, own.value, seed.value]);
    }

    function refresh() {
        const state = getState();
        if (signature === fingerprint(state)) return;
        const stopped = worker !== null;
        stop();
        output.replaceChildren();
        const previous = own.value;
        own.replaceChildren();
        for (const [slot, label] of Object.entries(state.labels)) {
            if (Number(slot) >= state.charCount || !label?.trim()) continue;
            const option = element('option', label);
            option.value = slot;
            own.append(option);
        }
        if (!own.options.length) {
            const option = element('option', '相性表にリーダー名を入力');
            option.value = '';
            own.append(option);
        } else if ([...own.options].some(option => option.value === previous)) own.value = previous;
        signature = fingerprint(state);
        setReady(stopped ? '設定が変わったため試行を停止しました。新しい条件で再実行できます。' : undefined);
    }

    function renderSingle(result) {
        const player = result.standings[result.placement - 1];
        output.append(
            element('h3', `${player.deck}：${fmt.format(result.placement)}位 / ${fmt.format(result.players)}人`),
            element('p', `${result.ownWins}勝${result.rounds - result.ownWins}敗。対戦相手の平均勝率 ${pct.format(result.ownOpponentWinPercent)}%。`),
            table(['回戦', '対戦相手', '結果', '相手の最終勝数'],
                result.ownGames.map(game => [game.round, game.opponentDeck, game.won ? '勝ち' : '負け', game.opponentWins])));
        const details = document.createElement('details');
        details.append(element('summary','全参加者の順位'),
            table(['順位','デッキ','勝数','相手平均勝率'],
                result.standings.map(row => [row.rank, row.deck, row.wins, pct.format(row.opponentWinPercent) + '%'])));
        output.append(details);
    }

    function renderMany(result) {
        const total = fmt.format(result.trials);
        output.append(
            element('h3', `${result.players}人・${result.rounds}回戦を${total}回試行`),
            element('p', `1位：${fmt.format(result.champions)} / ${total}回（推定 ${pct.format(result.championPercent)}%）`),
            element('p', `${result.cut}位以内：${fmt.format(result.topCut)} / ${total}回（推定 ${pct.format(result.topCutPercent)}%）`),
            element('p', '試行結果による推定値です。0回は、起こり得ないという意味ではありません。'));
    }

    function run(action) {
        if (worker) return;
        let config, next;
        try {
            if (!seed.value && seed.checkValidity()) seed.value = String(crypto.getRandomValues(new Uint32Array(1))[0]);
            config = configuration();
            next = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
        } catch (error) {
            status.textContent = error.message;
            return;
        }
        const id = ++requestId;
        worker = next;
        signature = fingerprint(getState());
        output.replaceChildren();
        single.disabled = many.disabled = true;
        const isBatch = action === 'many';
        status.textContent = isBatch ? '大会を試行中です。' : '大会を1回試行中です。';
        cancel.hidden = false;
        progress.hidden = !isBatch;
        progress.value = 0;
        progress.max = MAX_TRIALS;
        function fail(message) {
            stop();
            setReady(message);
        }
        next.addEventListener('error', () => {
            if (next === worker) fail('計算を読み込めませんでした。相性表はそのまま使えます。');
        });
        next.addEventListener('message', ({ data }) => {
            if (next !== worker || data.id !== id) return;
            if (data.type === 'progress') {
                progress.value = data.done;
                if (data.done % 2000 === 0) status.textContent = `${fmt.format(data.done)} / ${fmt.format(data.total)}回`;
            } else if (data.type === 'error') {
                fail(data.message);
            } else if (data.type === 'result') {
                stop();
                setReady(`完了。シード：${data.result.seed}`);
                if (isBatch) renderMany(data.result);
                else renderSingle(data.result);
            }
        });
        next.postMessage({ id, action, config, trials: MAX_TRIALS });
    }

    format.addEventListener('change', refresh);
    own.addEventListener('change', refresh);
    seed.addEventListener('input', refresh);
    single.addEventListener('click', () => run('single'));
    many.addEventListener('click', () => run('many'));
    cancel.addEventListener('click', () => {
        stop();
        setReady('試行を停止しました。');
    });
    refresh();
    return { refresh };
}
