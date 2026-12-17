import test from 'node:test';
import assert from 'node:assert/strict';
import { FORMATS, MAX_TRIALS, simulateTournament, simulateMany, validateConfig } from '../tournament/engine.mjs';

const config = players => ({
    players, decks: ['A', 'B', '使用しないデッキ'], weights: [55, 45, 0],
    matchup: [[50, 63, null], [37, 50, null], [null, null, null]], ownDeck: 0, seed: 12345,
});

test('2形式、シード、分布、対称性、使用する相性の欠損を検証', () => {
    assert.deepEqual(validateConfig(config(32)), { players: 32, rounds: 5, cut: 8 });
    assert.deepEqual(validateConfig(config(512)), { players: 512, rounds: 9, cut: 9 });
    for (const patch of [
        { players: 16 }, { weights: [55, 44, 0] }, { weights: [101, -1, 0] },
        { weights: [100, , 0] }, { seed: 4294967296 }, { seed: -1 }, { seed: 4.1 },
        { decks: ['A', ' A ', 'C'] }, { ownDeck: -1 },
        { matchup: [[50, null, null], [50, 50, null], [null, null, null]] },
        { matchup: [[51, 63, null], [37, 50, null], [null, null, null]] },
        { matchup: [[50, 60, null], [37, 50, null], [null, null, null]] },
    ]) assert.throws(() => validateConfig({ ...config(32), ...patch }), RangeError);
    for (const n of [0, MAX_TRIALS + 1, 1.5]) assert.throws(() => simulateMany(config(32), n), RangeError);
});

function checkTournament(result) {
    const { players, rounds, cut, standings, history, ownGames } = result;
    assert.equal(rounds, FORMATS[players].rounds);
    assert.equal(cut, FORMATS[players].cut);
    assert.equal(history.length, rounds);
    assert.equal(ownGames.length, rounds);
    assert.equal(standings.length, players);
    const wins = new Array(players).fill(0);
    const opponents = Array.from({ length: players }, () => new Set());
    history.forEach((matches, round) => {
        const ids = new Set();
        assert.equal(matches.length, players / 2);
        const before = wins.slice();
        for (const { a, b, winner } of matches) {
            assert.notEqual(a, b);
            assert.ok(!ids.has(a) && !ids.has(b));
            ids.add(a); ids.add(b);
            assert.ok(winner === a || winner === b);
            assert.ok(!opponents[a].has(b));
            opponents[a].add(b); opponents[b].add(a);
            if (round < 2) assert.equal(before[a], before[b], '最初の2回戦には勝数違いが発生しない');
            wins[winner]++;
        }
        assert.equal(ids.size, players);
    });

    for (const [rank, row] of standings.entries()) {
        assert.equal(row.rank, rank + 1);
        assert.equal(row.wins, wins[row.id]);
        const sum = [...opponents[row.id]].reduce((total, id) => total + wins[id], 0);
        assert.equal(row.opponentWinPercent, 100 * sum / (rounds ** 2));
        if (!rank) continue;
        const prev = standings[rank - 1];
        assert.ok(prev.wins > row.wins || (prev.wins === row.wins &&
            prev.opponentWinPercent >= row.opponentWinPercent));
    }
    assert.equal(standings[0].wins, rounds);
    assert.equal(standings.filter(row => row.wins === rounds).length, 1);
    assert.equal(standings[result.placement - 1].id, 0);
    assert.equal(ownGames.filter(g => g.won).length, result.ownWins);
}

test('32人と512人：各ラウンド全員が1試合、再戦なし、勝数→相手平均勝率→同率抽選', () => {
    for (const players of [32, 512]) {
        for (let seed = 0; seed < 15; seed++) checkTournament(simulateTournament({ ...config(players), seed }));
    }
});

test('同じシードを再現。単発と1試行の集計が一致し、進捗の回数も一致する', () => {
    const config32 = config(32);
    const result = simulateTournament(config32);
    assert.deepEqual(simulateTournament(config32), result);
    assert.notDeepEqual(simulateTournament({ ...config32, seed: 12346 }).history, result.history);
    const once = simulateMany(config32, 1);
    assert.equal(once.champions, Number(result.placement === 1));
    assert.equal(once.topCut, Number(result.placement <= 8));
    let calls = [];
    const many = simulateMany(config32, 201, (done, total) => calls.push([done,total]));
    assert.deepEqual(many, simulateMany(config32, 201));
    assert.deepEqual(calls, [[100, 201], [200, 201], [201, 201]]);
    for (const n of [many.champions, many.topCut]) assert.ok(n >= 0 && n <= many.trials);
    assert.ok(many.champions <= many.topCut);
});

test('分布0%でも自分のデッキは選択できる。相性100%なら優勝、0%なら最下位', () => {
    for (const players of [32, 512]) {
        const all = { ...config(players), decks: ['自分', '対戦相手'], weights: [0, 100] };
        const perfect = simulateTournament({ ...all, matchup: [[50,100],[0,50]] });
        const losses = simulateTournament({ ...all, matchup: [[50,0],[100,50]] });
        assert.equal(perfect.placement, 1);
        assert.equal(losses.placement, players);
        assert.ok(perfect.ownGames.every(game => game.opponentDeck === '対戦相手'));
    }
});
