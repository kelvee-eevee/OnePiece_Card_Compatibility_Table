import test from 'node:test';
import assert from 'node:assert/strict';
import { configFromChart } from '../tournament/page.mjs';

const chart = {
    charCount: 3,
    labels: { 0: 'A', 1: 'B', 2: '使用しないデッキ' },
    distributions: { 0: 0, 1: 80, 2: 0, other: 20 },
    drafts: {},
    matchups: { '0-1': '67.5', '1-0': '32.5' },
    otherMatchups: { 0: '0', 1: '65' },
};
const args = { players: 32, selectedRow: 0, seed: 10 };

test('分布0%の自分とその他は残し、使わない行を外す。0%は未入力と区別', () => {
    assert.deepEqual(configFromChart(chart, args), {
        players: 32, decks: ['A','B','その他（まとめ枠）'], weights: [0,80,20], ownDeck: 0, seed: 10,
        matchup: [[50,67.5,0],[32.5,50,65],[100,35,50]],
    });
});

test('分布のある行の名前、使用する相性、入力済みの分布を確認', () => {
    assert.throws(() => configFromChart({...chart, labels:{0:'A'}},args), /名前/);
    assert.throws(() => configFromChart({...chart, otherMatchups:{0:'0'}},args), /相性/);
    assert.throws(() => configFromChart({...chart, drafts:{1:''}},args), /分布/);
    assert.throws(() => configFromChart(chart,{...args,selectedRow:-1}), /自分のデッキ/);
});
