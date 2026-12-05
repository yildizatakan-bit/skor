const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('app.js','utf8');
const ctx={markets:[],esc:String};vm.createContext(ctx);
vm.runInContext(source.slice(source.indexOf('// Regulation-time Poisson markets'),source.indexOf('const countMarketDefinitions=')),ctx);
assert(ctx.markets.some(([name,rows])=>name==='1. Yarı Sonucu'&&rows.some(([,key])=>key==='first_home')));
assert(ctx.markets.some(([name,rows])=>name==='2. Yarı Sonucu'&&rows.some(([,key])=>key==='second_away')));
assert(ctx.markets.some(([name,rows])=>name==='Ev Sahibi Gol Sayısı'&&rows.some(([,key])=>key==='full_home_goals_5plus')));
assert(ctx.periodMarketSummary({countMarkets:{periods:{homeSamples:10,awaySamples:9,firstHomeMean:.7}}}).includes('10 / 9'));
assert(ctx.periodMarketSummary({countMarkets:{periods:{homeSamples:3,awaySamples:9}}}).includes('en az 8'));
console.log('PASS: half outcomes, team exact goals, verified coverage and missing-half explanation');

ctx.marketRow=(m,g,n,k,p)=>k+':'+p;
let panel=ctx.halfMarketPanel({}, {p:{first_home:.3,second_away:.4}});
assert(panel.includes('first_home:0.3'));assert(panel.includes('second_away:0.4'));
panel=ctx.halfMarketPanel({}, {p:{},countMarkets:{periods:{homeSamples:3,awaySamples:9}}});
assert(panel.includes('3 / 9'));assert(panel.includes('Henüz hesaplanamadı'));
assert(ctx.halfMarketPanel({}, {p:{}}).includes('henüz bulunmuyor'));
assert(source.indexOf('${halfMarketPanel(m,a)}')<source.indexOf('${!a.ready?'));
console.log('PASS: prominent half panel with probabilities and explicit missing-data coverage');
