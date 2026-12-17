// Standalone, deterministic Swiss model; no DOM, application state, or network.
export const FORMATS = Object.freeze({
    32: Object.freeze({ players: 32, rounds: 5, cut: 8 }),
    512: Object.freeze({ players: 512, rounds: 9, cut: 9 }),
});
export const MAX_TRIALS = 20000;
const EPS = 1e-8;

export function validateConfig(config) {
    if (!config || typeof config !== 'object') throw new TypeError('大会設定を入力してください。');
    const { players, decks, weights, matchup, ownDeck, seed } = config;
    const format = Number.isInteger(players) && FORMATS[players];
    if (!format) throw new RangeError('参加者は32人または512人です。');
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('シードは0〜4294967295の整数です。');
    if (!Array.isArray(decks) || decks.length < 1 || decks.length > 16 ||
        Array.from(decks).some(name => typeof name !== 'string' || !name.trim() || name.trim().length > 60) ||
        new Set(decks.map(name => name.trim())).size !== decks.length) {
        throw new RangeError('重複のないデッキ名を1〜16件入力してください。');
    }
    const n = decks.length;
    if (!Number.isInteger(ownDeck) || ownDeck < 0 || ownDeck >= n) {
        throw new RangeError('自分のデッキを選択してください。');
    }
    const isPercent = value => Number.isFinite(value) && value >= 0 && value <= 100;
    if (!Array.isArray(weights) || weights.length !== n || !Array.from(weights).every(isPercent) ||
        Math.abs(weights.reduce((sum, value) => sum + value, 0) - 100) > EPS) {
        throw new RangeError('分布は0〜100の数値で、合計100%にしてください。');
    }
    if (!Array.isArray(matchup) || matchup.length !== n ||
        Array.from(matchup).some(row => !Array.isArray(row) || row.length !== n)) {
        throw new RangeError('相性表の縦横とデッキ名の件数を揃えてください。');
    }
    const active = weights.map((share, id) => share > 0 || id === ownDeck);
    for (let i = 0; i < n; i++) {
        if (!active[i]) continue;
        if (matchup[i][i] !== 50) throw new RangeError(`${decks[i]}のミラーは50%です。`);
        for (let j = i + 1; j < n; j++) {
            if (!active[j]) continue;
            const p = matchup[i][j], q = matchup[j][i];
            if (!isPercent(p) || !isPercent(q) || Math.abs(p + q - 100) > EPS) {
                throw new RangeError(`${decks[i]} 対 ${decks[j]}の両方向の相性は、入力済みで合計100%にしてください。`);
            }
        }
    }
    return format;
}

function makeRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let x = Math.imul(state ^ (state >>> 15), state | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 0x100000000;
    };
}

function resetAndShuffle(array, random) {
    for (let i = 0; i < array.length; i++) array[i] = i;
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        const entry = array[i];
        array[i] = array[j];
        array[j] = entry;
    }
}

function createEngine(config) {
    const { players, rounds, cut } = validateConfig(config);
    const wins = new Uint8Array(players);
    const seatDeck = new Uint8Array(players);
    const opponent = new Uint16Array(players * rounds);
    const opponentsWins = new Uint16Array(players);
    const shuffled = new Uint16Array(players);
    const order = new Uint16Array(players);
    const tie = new Uint16Array(players);
    const seen = new Uint32Array(players * players);
    const bucket = new Uint16Array(rounds + 1);
    const n = config.decks.length;
    const ownDeck = config.ownDeck;
    const rates = Float64Array.from({ length: n * n },
        (_, i) => config.matchup[Math.floor(i / n)][i % n] / 100);
    const cdf = [];
    const deckLabel = config.decks.map(name => name.trim());
    let sum = 0, lastPositive = 0, stamp = 0;
    for (let i = 0; i < n; i++) {
        sum += config.weights[i];
        if (config.weights[i] > 0) lastPositive = i;
        cdf.push(sum);
    }
    cdf[lastPositive] = 100;

    const played = (a, b) => seen[a * players + b] === stamp;

    function pairRound(round, random) {
        // 先に無作為に並べ、勝数別のバケットで降順にまとめる。
        // 同勝数グループに相手がいない場合は次のグループへ送る。
        resetAndShuffle(shuffled, random);
        bucket.fill(0);
        for (const id of shuffled) bucket[wins[id]]++;
        let start = 0;
        for (let score = round; score >= 0; score--) {
            const size = bucket[score];
            bucket[score] = start;
            start += size;
        }
        for (const id of shuffled) order[bucket[wins[id]]++] = id;

        for (let i = 0; i < players; i += 2) {
            const a = order[i];
            let j = i + 1;
            while (j < players && played(a, order[j])) j++;
            if (j < players) {
                const b = order[j];
                // 残りの勝数順を維持する。実際には直近の数席しか移動しない。
                while (j > i + 1) {
                    order[j] = order[j - 1];
                    j--;
                }
                order[i + 1] = b;
                continue;
            }

            // 末尾で既対戦の相手しか残らなければ、成立済みの組を1組だけ組み替える。
            // 次の勝数差の合計が最も小さい、再戦のない組み替えを選ぶ。
            const b = order[i + 1];
            let slot = -1, reverse = false, best = Infinity;
            for (let k = 0; k < i; k += 2) {
                const x = order[k], y = order[k + 1];
                const previousGap = Math.abs(wins[x] - wins[y]);
                if (!played(a, x) && !played(b, y)) {
                    const cost = Math.abs(wins[a] - wins[x]) + Math.abs(wins[b] - wins[y]) - previousGap;
                    if (cost < best) { best = cost; slot = k; reverse = false; }
                }
                if (!played(a, y) && !played(b, x)) {
                    const cost = Math.abs(wins[a] - wins[y]) + Math.abs(wins[b] - wins[x]) - previousGap;
                    if (cost < best) { best = cost; slot = k; reverse = true; }
                }
            }
            if (slot < 0) throw new Error('再戦にならない組み合わせを作れませんでした。');
            const x = order[slot], y = order[slot + 1];
            order[slot] = a;
            order[slot + 1] = reverse ? y : x;
            order[i] = b;
            order[i + 1] = reverse ? x : y;
        }
    }

    function run(seed, details) {
        stamp++;
        const random = makeRandom(seed);
        wins.fill(0);
        seatDeck[0] = ownDeck;
        for (let id = 1; id < players; id++) {
            const pick = random() * 100;
            let type = 0;
            while (type < lastPositive && pick >= cdf[type]) type++;
            seatDeck[id] = type;
        }
        const history = details ? [] : null;
        for (let round = 0; round < rounds; round++) {
            pairRound(round, random);
            const roundHistory = details ? [] : null;
            for (let i = 0; i < players; i += 2) {
                const a = order[i], b = order[i + 1];
                const probability = rates[seatDeck[a] * n + seatDeck[b]];
                const winner = random() < probability ? a : b;
                wins[winner]++;
                seen[a * players + b] = stamp;
                seen[b * players + a] = stamp;
                opponent[a * rounds + round] = b;
                opponent[b * rounds + round] = a;
                if (details) roundHistory.push({ a, b, winner, winRateA: 100 * probability });
            }
            if (details) history.push(roundHistory);
        }

        for (let id = 0; id < players; id++) {
            let total = 0;
            for (let r = 0; r < rounds; r++) total += wins[opponent[id * rounds + r]];
            opponentsWins[id] = total;
        }
        resetAndShuffle(shuffled, random);
        for (let i = 0; i < players; i++) tie[shuffled[i]] = i;
        const compare = (a, b) => wins[b] - wins[a] || opponentsWins[b] - opponentsWins[a] || tie[a] - tie[b];
        let placement = 1;
        for (let i = 1; i < players; i++) if (compare(i, 0) < 0) placement++;
        if (!details) return placement;

        const opponentWinPercent = id => 100 * opponentsWins[id] / (rounds * rounds);
        const standings = Array.from(shuffled).sort(compare).map((id, rank) => ({
            rank: rank + 1, id, deck: deckLabel[seatDeck[id]], wins: wins[id], opponentWinPercent: opponentWinPercent(id),
        }));
        const ownGames = history.map((matches, i) => {
            const match = matches.find(({a,b}) => a === 0 || b === 0);
            const id = match.a === 0 ? match.b : match.a;
            return { round: i + 1, opponentId: id, opponentDeck: deckLabel[seatDeck[id]],
                won: match.winner === 0, opponentWins: wins[id] };
        });
        return { seed, players, rounds, cut, placement, standings, ownGames, history,
            ownWins: wins[0], ownOpponentWinPercent: opponentWinPercent(0) };
    }

    return { format: { players, rounds, cut }, run };
}

export function simulateTournament(config) {
    return createEngine(config).run(config.seed, true);
}

export function simulateMany(config, trials = MAX_TRIALS, onProgress) {
    if (!Number.isInteger(trials) || trials < 1 || trials > MAX_TRIALS) {
        throw new RangeError('試行回数は1〜20,000回の整数です。');
    }
    const { format, run } = createEngine(config);
    let champions = 0, topCut = 0;
    const seed = config.seed;
    for (let i = 0; i < trials; i++) {
        const rank = run((seed + i) >>> 0, false);
        if (rank === 1) champions++;
        if (rank <= format.cut) topCut++;
        if (onProgress && ((i + 1) % 100 === 0 || i + 1 === trials)) onProgress(i + 1, trials);
    }
    return { ...format, trials, seed, champions, topCut,
        championPercent: 100 * champions / trials, topCutPercent: 100 * topCut / trials };
}
