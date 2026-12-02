const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync('app.js','utf8');
const stats=source.split('\n').find(l=>l.startsWith('function accuracyStats('));
const card=source.slice(source.indexOf('function accuracyCard()'),source.indexOf('function modelResearchCard()'));
const old={id:'old',settled:true,p:{home:.8,draw:.1,away:.1},score:[0,1],kickoff:'2026-01-01'};
const row={id:'new',settled:true,p:{home:.6,draw:.2,away:.2},score:[1,0],kickoff:'2026-02-01'};
const ctx={esc:String,markets:[],state:{archive:[],accuracyScope:'current',accuracyFilter:'result',modelEvaluation:{models:{'player-poisson':{currentVersion:'v1',versions:{v1:{history:[row]},'legacy-unversioned':{history:[old]}},allHistory:[old,row]}}}},mlV45:{mode:'player-poisson',history:[],plusHistory:[]},
 archiveOutcome:(key,h,a)=>key===(h>a?'home':h===a?'draw':'away')};
vm.createContext(ctx);vm.runInContext(stats+'\n'+card,ctx);
assert(ctx.accuracyCard().includes('100%'));
ctx.state.accuracyScope='all';assert(ctx.accuracyCard().includes('50%'));
ctx.state.accuracyScope='legacy-unversioned';assert(ctx.accuracyCard().includes('0%'));
ctx.state.modelEvaluation.models['player-poisson'].versions.v1.history=[];
ctx.state.accuracyScope='current';assert(ctx.accuracyCard().includes('henüz sonuçlanmış'));
assert(source.includes('data-ml-mode="team-v2"'));
console.log('PASS: version scopes, player-model metrics and empty prospective sample');
