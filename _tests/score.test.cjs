// 実行: node --test _tests/score.test.cjs
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {test}=require('node:test');
const {runInNewContext}=require('node:vm');

const html=readFileSync(join(__dirname,'..','index.html'),'utf8');
const slice=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));
const context={};
runInNewContext([
    slice('const COMPATIBILITY_MAP =','// プリセット画像'),
    slice('const DIST_EPSILON =','function createCell('),
    slice('function weightedWinRate(', 'function winRateText('),
    slice('function resizeState(', 'function loadExample('),
].join('\n'),context);

const state={
    charCount:2,
    distributions:{0:80, 1:10, other:10},
    matchups:{'0-1':'70','1-0':'30'},
    otherMatchups:{0:'70'},
};

test('対自分80%、残り20%に70%ならミラー込み54%、ミラー除外70%',()=>{
    assert.equal(context.weightedWinRate(state,0,true),54);
    assert.equal(context.weightedWinRate(state,0,false),70);
    assert.match(html,/勝率の集計方法/);
    assert.match(html,/ミラー除外/);
});

test('ミラー分布100%のとき、総合は50%、ミラー除外には表示できる値がない',()=>{
    const only={...state,distributions:{0:100,1:0,other:0}};
    assert.equal(context.weightedWinRate(only,0,true),50);
    assert.equal(context.weightedWinRate(only,0,false),null);
});

test('合計超過を勝率に混ぜない。小数第2位まで自然に扱う',()=>{
    const invalid={...state,distributions:{0:80,1:30,other:0}};
    assert.equal(context.weightedWinRate(invalid,0,true),null);
    assert.equal(context.weightedWinRate(invalid,0,false),null);
    const weights={...state,distributions:{0:0.1,1:79.98,other:19.92}};
    assert.ok(Math.abs(context.weightedWinRate(weights,0,true)-69.98)<1e-10);
    assert.equal(context.weightedWinRate(weights,0,false),70);
    for(const value of ['', '　', '-1', '101', 'Infinity', '30.012', '入力なし']){
        assert.equal(context.parseDistribution(value),null);
    }
    for (const value of ['0','12.34','100']) assert.equal(context.parseDistribution(value),Number(value));
});

test('未知の相性は50%に置き換えない。分布0は無視し、入力した0%を保持する',()=>{
    const missing={...state,matchups: {}, otherMatchups:{0:'75'}};
    assert.equal(context.weightedWinRate(missing,0,true),null);
    assert.equal(context.weightedWinRate(missing,0,false),null);
    const nobody={...missing, distributions:{0:80,1:0,other:20}};
    assert.equal(context.weightedWinRate(nobody,0,false),75);
    assert.equal(context.weightedWinRate({...missing,matchups:{'0-1':'0'}},0,false),37.5);
    assert.equal(context.weightedWinRate({...state,drafts:{1:''}},0,true),null);
});

test('行を増やしても既存入力をずらさず、新しい行に率を補完しない',()=>{
    const previous={...state, labels:{0:'A',1:'B'},icons:{1:'img/B.png'}};
    const grown=context.resizeState(3,previous);
    assert.equal(grown.labels[0],'A');
    assert.equal(grown.labels[1],'B');
    assert.equal(grown.icons[1],'img/B.png');
    assert.equal(grown.distributions[2],0);
    assert.equal(grown.matchups['0-1'],'70');
    assert.equal(grown.matchups['2-0'],undefined);
    assert.equal(grown.otherMatchups[2],undefined);
    assert.equal(context.resizeState(1,grown).matchups['0-1'],undefined);
});
