'use strict';
const LEAGUES=[['tur.1','Süper Lig','🇹🇷'],['eng.1','Premier League','🏴'],['esp.1','La Liga','🇪🇸'],['ger.1','Bundesliga','🇩🇪'],['ita.1','Serie A','🇮🇹'],['fra.1','Ligue 1','🇫🇷'],['uefa.champions','Şampiyonlar Ligi','🏆'],['uefa.europa','Avrupa Ligi','🏅'],['uefa.europa.conf','Konferans Ligi','🥇'],['ned.1','Eredivisie','🇳🇱'],['eng.2','Championship','🏴'],['fifa.world','Dünya Kupası','🌍'],['uefa.euro','Avrupa Şampiyonası','🇪🇺'],['uefa.nations','Uluslar Ligi','🌍'],['conmebol.america','Copa América','🌎'],['concacaf.gold.cup','Gold Cup','🌎'],['afc.asian.cup','Asya Kupası','🌏'],['caf.nations','Afrika Uluslar Kupası','🌍']];
const BASE='https://site.api.espn.com/apis/site/v2/sports/soccer/';const $=id=>document.getElementById(id);const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const key='map-v3-';const FINISHED_WINDOW=2*60*60*1000;const finishedTimes=read('finishedTimes',{});function finishedAt(m,now=Date.now()){if(!m.done)return null;const kickoff=Date.parse(m.date);if(!Number.isFinite(kickoff)||kickoff>now||now-kickoff>6*60*60*1000)return null;return Number(finishedTimes[m.id])||kickoff+2*60*60*1000}function retainFinished(m,now=Date.now()){const end=finishedAt(m,now);return m.done&&end!==null&&now>=end&&now-end<FINISHED_WINDOW}function recordFinished(m,now=Date.now()){if(!finishedTimes[m.id]){finishedTimes[m.id]=now;save('finishedTimes',finishedTimes)}}const state={archive:[],modelComparison:null,page:'home',league:'all',match:null,market:'all',listGroup:'all',listMarket:'all',accuracyScope:'current',listDate:'all',accuracyFilter:'result',slide:0,fixtures:[],failures:[],loading:false,settings:read('settings',{auto:true}),favs:read('favorites',[]),updated:read('updated',0),playerFeatures:read('playerFeatures',null)};
function read(k,fallback){try{return JSON.parse(localStorage.getItem(key+k))??fallback}catch{return fallback}}function save(k,v){try{localStorage.setItem(key+k,JSON.stringify(v))}catch{}}const fmt=d=>new Date(d).toLocaleString('tr-TR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});const dateKey=d=>{let y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0');return `${y}${m}${day}`};
// A provider's stale in-play flag must never keep an old fixture on screen.
// Expiry affects visibility only; it does not invent a final score or settle bets.
function isLiveMatch(m,now=Date.now()){
  const kickoff=Date.parse(m?.date);
  return m?.live===true&&!m.done&&Number.isFinite(kickoff)&&kickoff<=now&&now-kickoff<6*3600000;
}
function isFixtureVisible(m,now=Date.now()){
  if(m.done)return retainFinished(m,now);
  const kickoff=Date.parse(m.date);
  if(!Number.isFinite(kickoff))return false;
  return isLiveMatch(m,now)||(kickoff>=now-4*3600000&&kickoff<=now+7*86400000);
}
function parseEvent(e,league){const c=e.competitions?.[0],h=c?.competitors?.find(t=>t.homeAway==='home'),a=c?.competitors?.find(t=>t.homeAway==='away');if(!h||!a)return null;let done=e.status?.type?.completed===true;return {id:league+':'+e.id,league,date:e.date,done,home:{id:String(h.team?.id),name:h.team?.displayName||h.team?.name||'Ev sahibi',logo:h.team?.logo||h.team?.logos?.[0]?.href||'',score:done?Number(h.score):null},away:{id:String(a.team?.id),name:a.team?.displayName||a.team?.name||'Deplasman',logo:a.team?.logo||a.team?.logos?.[0]?.href||'',score:done?Number(a.score):null}}}
async function fetchLeague(code){let now=new Date(),start=new Date(now),end=new Date(now);start.setDate(start.getDate()-120);end.setDate(end.getDate()+14);let url=BASE+encodeURIComponent(code)+'/scoreboard?dates='+dateKey(start)+'-'+dateKey(end)+'&limit=1000';let ctl=new AbortController(),timeout=setTimeout(()=>ctl.abort(),16000);try{let r=await fetch(url,{signal:ctl.signal});if(!r.ok)throw Error('HTTP '+r.status);let j=await r.json();let ev=(j.events||[]).map(e=>parseEvent(e,code)).filter(Boolean);if(!ev.length)throw Error('Boş veri');return ev}finally{clearTimeout(timeout)}}
function history(team,date,all){return all.filter(m=>m.done&&new Date(m.date)<new Date(date)&&(m.home.id===team.id||m.away.id===team.id)).sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,10)}
function form(ms,name){let w=0,d=0,l=0,gf=0,ga=0;for(let m of ms){let home=m.home.name===name,x=home?m.home.score:m.away.score,y=home?m.away.score:m.home.score;if(!Number.isFinite(x)||!Number.isFinite(y))continue;gf+=x;ga+=y;if(x>y)w++;else if(x===y)d++;else l++}return {w,d,l,gf:gf/ms.length,ga:ga/ms.length,n:ms.length}}
function pois(k,l){let x=Math.exp(-l);for(let i=1;i<=k;i++)x*=l/i;return x}
function model(m,all){let h=history(m.home,m.date,all),a=history(m.away,m.date,all);if(h.length<5||a.length<5)return {ready:false,nh:h.length,na:a.length};let hf=form(h,m.home.name),af=form(a,m.away.name),lh=Math.min(4.5,Math.max(.15,(hf.gf+af.ga)/2*1.12)),la=Math.min(4.5,Math.max(.15,(af.gf+hf.ga)/2*.9));let p={home:0,draw:0,away:0,over15:0,over25:0,over35:0,under15:0,under25:0,under35:0,btts:0,noBtts:0,homeOrDraw:0,awayOrDraw:0,noDraw:0,homeHalf:0,drawHalf:0,awayHalf:0,homeOver05:0,awayOver05:0,homeUnder15:0,awayUnder15:0,even:0,odd:0};let total=0;for(let i=0;i<=15;i++)for(let j=0;j<=15;j++){let v=pois(i,lh)*pois(j,la),g=i+j;total+=v;p[i>j?'home':i===j?'draw':'away']+=v;p[g>1?'over15':'under15']+=v;p[g>2?'over25':'under25']+=v;p[g>3?'over35':'under35']+=v;p[i&&j?'btts':'noBtts']+=v;p[i>=1?'homeOver05':'homeUnder15']+=0; // separate below
p[g%2?'odd':'even']+=v;if(i>0)p.homeOver05+=v;if(j>0)p.awayOver05+=v;if(i<2)p.homeUnder15+=v;if(j<2)p.awayUnder15+=v}
for(let k in p)p[k]/=total;p.homeOrDraw=p.home+p.draw;p.awayOrDraw=p.away+p.draw;p.noDraw=p.home+p.away;return {ready:true,p,lh,la,hf,af,nh:h.length,na:a.length}}
const markets=[['Maç Sonucu',[['1','home'],['X','draw'],['2','away']]],['Çifte Şans',[['1X','homeOrDraw'],['12','noDraw'],['X2','awayOrDraw']]],['Toplam Gol',[['0.5 Üst','over05'],['0.5 Alt','under05'],['1.5 Üst','over15'],['1.5 Alt','under15'],['2.5 Üst','over25'],['2.5 Alt','under25'],['3.5 Üst','over35'],['3.5 Alt','under35'],['4.5 Üst','over45'],['4.5 Alt','under45'],['5.5 Üst','over55'],['5.5 Alt','under55']]],['Karşılıklı Gol',[['Var','btts'],['Yok','noBtts']]],['Takım Golü',[['Ev sahibi 0.5 Üst','homeOver05'],['Ev sahibi 0.5 Alt','homeUnder05'],['Deplasman 0.5 Üst','awayOver05'],['Deplasman 0.5 Alt','awayUnder05'],['Ev sahibi 1.5 Üst','homeOver15'],['Ev sahibi 1.5 Alt','homeUnder15'],['Deplasman 1.5 Üst','awayOver15'],['Deplasman 1.5 Alt','awayUnder15'],['Ev sahibi 2.5 Üst','homeOver25'],['Ev sahibi 2.5 Alt','homeUnder25'],['Deplasman 2.5 Üst','awayOver25'],['Deplasman 2.5 Alt','awayUnder25']]],['Toplam Gol Tek/Çift',[['Tek','odd'],['Çift','even']]],['Gol Aralığı',[['0–1 Gol','goals01'],['2–3 Gol','goals23'],['4–5 Gol','goals45'],['6+ Gol','goals6plus']]],['Gol Farkı',[['Ev 1 farkla','marginHome1'],['Ev 2 farkla','marginHome2'],['Ev 3+ farkla','marginHome3plus'],['Dep 1 farkla','marginAway1'],['Dep 2 farkla','marginAway2'],['Dep 3+ farkla','marginAway3plus']]],['Kombine',[['1 ve 1.5 Üst','homeOver15Win'],['1 ve 2.5 Üst','homeOver25Win'],['2 ve 1.5 Üst','awayOver15Win'],['2 ve 2.5 Üst','awayOver25Win'],['1 ve KG Var','homeWinBtts'],['2 ve KG Var','awayWinBtts'],['2.5 Üst ve KG Var','over25Btts'],['2.5 Alt ve KG Var','under25Btts']]]];

// Regulation-time Poisson markets, supplied by the separate statistics feed.
for(const [prefix,label] of [['first','1. Yarı'],['second','2. Yarı']]){
 markets.push([label+' Sonucu',[['Ev sahibi kazanır',prefix+'_home'],['Beraberlik',prefix+'_draw'],['Deplasman kazanır',prefix+'_away']]]);
 markets.push([label+' Toplam Gol',[.5,1.5,2.5,3.5].flatMap(line=>[[line+' Üst',prefix+'_total_over_'+Math.round(line*10)],[line+' Alt',prefix+'_total_under_'+Math.round(line*10)]])]);
 for(const [scope,name] of [['total','Toplam'],['home','Ev Sahibi'],['away','Deplasman']])markets.push([label+' '+name+' Gol Sayısı',[0,1,2,3,4,'5plus'].map(n=>[(n==='5plus'?'5+':n)+' Gol',prefix+'_'+scope+'_goals_'+n])]);
}
for(const [scope,name] of [['home','Ev Sahibi'],['away','Deplasman']])markets.push([name+' Gol Sayısı',[0,1,2,3,4,'5plus'].map(n=>[(n==='5plus'?'5+':n)+' Gol','full_'+scope+'_goals_'+n])]);
function periodMarketSummary(a){
 const row=a.countMarkets?.periods;
 return row?'<p class="muted">Yarı ve gol sayısı yüzdeleri ayrı, deneysel Poisson hesabıdır; maçın ilk 90 dakikasını kapsar. '+(row.firstHomeMean!==undefined?'Yarı dağılımı doğrulanmış son maçlardaki atılan/yenen gollerden hesaplanır. Geçmiş yarı verisi: '+row.homeSamples+' / '+row.awaySamples+' maç.':'İlk ve ikinci yarı için iki takımın da en az 8 doğrulanmış yarı skoru gerekiyor; veriler toplandıkça bu seçenekler açılır.')+'</p>':'';
}
function halfMarketPanel(m,a){
 const row=a.countMarkets?.periods;
 return '<section class="market"><h2>1. Yarı / 2. Yarı Tahminleri</h2>'+[['first','1. Yarı'],['second','2. Yarı']].map(([prefix,label])=>{
 const groups=markets.filter(([,rows])=>rows.some(([,key])=>key.startsWith(prefix+'_')));
 const available=groups.some(([,rows])=>rows.some(([,key])=>Number.isFinite(a.p?.[key])));
 return '<div><h3>'+label+'</h3>'+(available?groups.map(([group,rows])=>{
 const visible=rows.filter(([,key])=>Number.isFinite(a.p?.[key]));
 return visible.length?'<details open><summary>'+esc(group)+'</summary>'+visible.map(([name,key])=>marketRow(m,group,name,key,a.p[key])).join('')+'</details>':'';
 }).join(''):row?'<p class="muted">Henüz hesaplanamadı. Her takım için en az 8 doğrulanmış geçmiş yarı skoru gerekli. Bulunan: '+esc(row.homeSamples??0)+' / '+esc(row.awaySamples??0)+' maç.</p>':'<p class="muted">Bu maç için doğrulanmış yarı tahmini verisi henüz bulunmuyor.</p>')+'</div>';
 }).join('')+periodMarketSummary(a)+'</section>';
}
const countMarketDefinitions=[
 ['Şut','shots',{total:[17.5,21.5,25.5,29.5,33.5],home:[7.5,9.5,11.5,13.5,15.5],away:[7.5,9.5,11.5,13.5,15.5]}],
 ['İsabetli Şut','onTarget',{total:[5.5,7.5,9.5,11.5],home:[1.5,2.5,3.5,4.5,5.5],away:[1.5,2.5,3.5,4.5,5.5]}],
 ['Korner','corners',{total:[7.5,8.5,9.5,10.5,11.5,12.5],home:[2.5,3.5,4.5,5.5,6.5],away:[2.5,3.5,4.5,5.5,6.5]}]
];
for(const [label,metric,scopes] of countMarketDefinitions)for(const [scope,lines] of Object.entries(scopes)){
 const title=({total:'Toplam',home:'Ev Sahibi',away:'Deplasman'})[scope]+' '+label;
 markets.push([title,lines.flatMap(line=>[[line+' Üst',scope+'_'+metric+'_over_'+Math.round(line*10)],[line+' Alt',scope+'_'+metric+'_under_'+Math.round(line*10)]])]);
}
function countMarketSummary(m,a){
 const row=a.countMarkets;
 if(!row)return '<div class="banner">Şut, isabetli şut ve korner pazarları için her takımın en az 8 tamamlanmış maçına ait doğrulanmış istatistik gerekiyor. Bu maç için hesaplar henüz hazır değil.</div>';
 const labels={shots:'Şut',onTarget:'İsabetli şut',corners:'Korner'};
 return '<section class="market"><h3>Şut ve korner hesabı · deneysel</h3><p class="muted">Maç öncesindeki son 10 maçta takımın üretimi ve rakibinin izin verdiği sayılar kullanılır. Sayım dağılımı modeli; MLPlus maç sonucu modelinden ayrı hesaplanır. Bu yüzdelerin başarı kalibrasyonu henüz doğrulanmadı.</p>'+Object.entries(row.metrics).map(([key,v])=>'<p><b>'+labels[key]+'</b> · '+(v.homeMean!=null?'Beklenen: '+esc(m.home.name)+' '+v.homeMean.toFixed(1)+' / '+esc(m.away.name)+' '+v.awayMean.toFixed(1):'Yetersiz örnek')+'<small style="display:block">Geçmiş maç: '+v.homeSamples+' / '+v.awaySamples+'</small></p>').join('')+'</section>';
}
async function loadCountMarkets(){try{const r=await fetch('./statistical_markets.json?ts='+Date.now(),{cache:'no-store'});if(r.ok){state.countMarketFeed=await r.json();render()}}catch(e){console.warn('Maç istatistik pazarları alınamadı',e)}}

// v30: new options are computed server-side from the same Elo-adjusted score matrix.
// Historical frozen predictions without these keys remain unchanged.
function percent(x){return Math.round(100*x)}function leagueName(code){return LEAGUES.find(x=>x[0]===code)?.[1]||code}function logo(t){return t.logo?`<img class="logo" src="${esc(t.logo)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`:'<span class="logo">⚽</span>'}
function filtered(){return state.fixtures.filter(m=>isFixtureVisible(m)&&(state.league==='all'||m.league===state.league))}function fixture(m){let data=state.history||[],an=model(m,data);return {...m,analysis:an}}function available(){return filtered().map(fixture).filter(m=>isLiveMatch(m)||retainFinished(m)||(m.analysis?.ready&&(m.analysis.mlplus||m.analysis.teamV2||(m.analysis.nh>=10&&m.analysis.na>=10))))}function best(m){let a=m.analysis;if(!a.ready)return null;let pairs=markets.flatMap(([group,rows])=>rows.map(([name,k])=>({group,name,k,p:a.p[k]}))).filter(x=>Number.isFinite(x.p)&&x.p>=.5);return pairs.sort((a,b)=>b.p-a.p)[0]||null}
function triple(a){return `<div class="triple"><div class="pill win">1<strong>%${percent(a.p.home)}</strong></div><div class="pill draw">X<strong>%${percent(a.p.draw)}</strong></div><div class="pill loss">2<strong>%${percent(a.p.away)}</strong></div></div>`}
function heroContent(m,index,total){let b=best(m),ready=m.analysis.ready;return `<div class="hero" style="background-image:linear-gradient(180deg,rgba(4,17,38,.74) 0%,rgba(5,19,39,.52) 40%,rgba(4,17,34,.84) 100%),url('./stadium-featured.webp');background-size:cover;background-position:center;background-repeat:no-repeat;" id="featured-slide" data-open="${esc(m.id)}" role="button" tabindex="0" aria-label="Öne çıkan maç ${index+1} / ${total}"><div class="top"><span class="tag">★ ${b?'Günün maçı':'Günün karşılaşması'}</span><span class="flag">${esc(leagueName(m.league))}</span></div><div class="versus"><div>${logo(m.home)}<b>${esc(m.home.name)}</b></div><strong>${(isLiveMatch(m)||m.done)&&Number.isInteger(m.home.score)&&Number.isInteger(m.away.score)?m.home.score+' - '+m.away.score:'VS'}</strong><div>${logo(m.away)}<b>${esc(m.away.name)}</b></div></div><div class="muted" style="text-align:center;margin-bottom:10px">${isLiveMatch(m)?`<span style="color:#ff666e;font-weight:800">🔴 CANLI ${esc(m.clock||'')}</span> · ${fmt(m.date)}`:fmt(m.date)}</div><div style="font-size:clamp(22px,4.5vw,30px);font-weight:850;text-align:center;color:#f5f9ff;margin:18px 0 14px;letter-spacing:-.4px">Maç Sonucu Tahmini <span style="white-space:nowrap;color:#b7d8ff">(1-X-2)</span></div>${ready?triple(m.analysis):'<div class="muted" style="text-align:center">Bu maç için yeterli geçmiş veri yok.</div>'}${b?`<div style="margin-top:18px;padding:13px 16px;border:1px solid #315572;border-radius:14px;background:rgba(15,36,59,.65);font-size:16px;line-height:1.55;text-align:center"><span style="color:#b6cbe0">Diğer güçlü tahmin</span><div style="font-weight:750;color:#fff">${esc(b.group)} · ${esc(b.name)} — <span style="color:#ffc847">%${percent(b.p)}</span></div></div>`:''}<div class="dots slider-dots" aria-label="${index+1}. maç, toplam ${total} maç">${Array.from({length:total},(_,i)=>`<span class="slider-dot ${i===index?'active':''}" aria-hidden="true"></span>`).join('')}</div></div>`}
function istanbulDay(date){return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(date))}
function featuredMatches(){
  const now=Date.now(), today=istanbulDay(now);
  const matches=available().filter(m=>!m.done||retainFinished(m));
  // A live fixture must remain featured even after its scheduled kickoff time.
  const liveToday=matches.filter(m=>(m.live||m.done)&&istanbulDay(m.date)===today).sort((a,b)=>new Date(a.date)-new Date(b.date));
  const upcoming=matches.filter(m=>!m.live&&new Date(m.date).getTime()>=now).sort((a,b)=>new Date(a.date)-new Date(b.date));
  const todayUpcoming=upcoming.filter(m=>istanbulDay(m.date)===today);
  // Keep every live game in the carousel; show today's upcoming games alongside them.
  if(liveToday.length)return [...liveToday,...todayUpcoming];
  if(todayUpcoming.length)return todayUpcoming;
  if(!upcoming.length)return [];
  const day=istanbulDay(upcoming[0].date);
  return upcoming.filter(m=>istanbulDay(m.date)===day);
}
function liveMinute(m){let v=String(m.clock||'').match(/\d+/);return v?Math.min(120,Number(v[0])):null}
function liveAnalysis(m){const base=state.analyses?.[m.id];return base||{ready:false,nh:0,na:0};}

const scorerOpen = new Set();
document.addEventListener('toggle',event=>{const el=event.target;if(!el.matches?.('details[data-scorers]'))return;if(el.open)scorerOpen.add(el.dataset.scorers);else scorerOpen.delete(el.dataset.scorers)},true);
function scorerList(m){
  if(mlV45.mode!=='mlplus')return '';
  const candidate=mlV45.scorers?.[m.id];
  const row=candidate&&Date.parse(candidate.kickoff)===Date.parse(m.date)?candidate:mlV45.plus?.[m.id];
  if(!row||Date.parse(row.kickoff)!==Date.parse(m.date))return '';
  const teams=row.scorers?.teams;
  const number=v=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('tr-TR',{maximumFractionDigits:2}):'—';
  return `<details class="card scorer-list" data-scorers="${esc(m.id)}" ${scorerOpen.has(m.id)?'open':''} style="margin-top:-4px;margin-bottom:16px;padding:14px;color:#e6f0fa"><summary style="cursor:pointer;font-weight:750">Oyuncuların gol atma ihtimali ▾</summary>${!teams?'<p class="muted">Bu maç için maç öncesinde kaydedilmiş yeterli oyuncu verisi bulunamadı.</p>':`<p class="muted">En az bir gol atma olasılığı · sezon performansına dayalı Poisson hesabı. Maç öncesi tahmindir; oyuncunun seçilen kadroda, tahmini süreyle oynaması koşuluyla hesaplanır. MLPlus maç sonucu yüzdesinden ayrı hesaplanır.</p>${['home','away'].map(side=>`<h3>${esc(m[side].name)}</h3><small class="muted">${row.selection?.[side==='home'?0:1]==='confirmed'?'Doğrulanmış ilk 11':row.selection?.[side==='home'?0:1]==='minutes'?'Tahmini kadro · sezon süresine göre tahmini ilk 11':'Kadro belirsiz; oynama koşuluna bağlı'}</small><div style="overflow-x:auto"><table style="width:100%;font-size:14px;text-align:left;border-collapse:collapse"><thead><tr><th>Oyuncu</th><th>Sezon</th><th>Gol / maç</th><th>Gol/90 dk</th><th>Gol ihtimali</th></tr></thead><tbody>${(teams[side]||[]).map(p=>`<tr><td style="padding:10px 6px 10px 0">${esc(p.name)}<small style="display:block;color:#a8bed2">${!p.selected?'Seçilen ilk 11 dışında':esc(p.availability!=='unknown'?p.availability:'')}${p.expectedMinutes!=null?' · Tahmini '+number(p.expectedMinutes)+' dk':''}</small></td><td>${esc(p.seasonYear??'—')}${p.seasonFallback?' (eski)':''}</td><td>${number(p.goals)} / ${number(p.appearances)}</td><td>${number(p.goalsPer90)}</td><td style="font-weight:800;color:#71efbc">${typeof p.probability==='number'?'%'+number(p.probability*100):'Hesaplanamadı'}</td></tr>`).join('')}</tbody></table></div>`).join('')}`}</details>`;
}
function matchCard(m){return `<div class="match-shell">${matchCardContent(m)}${quickModelSwitch(m.id)}</div>`}
function filteredMarketCard(m,key,label){return `<div class="match-shell">${filteredMarketCardContent(m,key,label)}${quickModelSwitch(m.id)}</div>`}
function hero(m,index,total){return `<div class="match-shell featured-shell">${heroContent(m,index,total)}${quickModelSwitch(m.id)}</div>`}
function matchCardContent(m){let a=m.analysis;return `<button class="card match" data-open="${esc(m.id)}">${logo(m.home)}<div class="teams"><small>${esc(leagueName(m.league))} · ${m.done?'✓ TAMAMLANDI':isLiveMatch(m)?'🔴 CANLI '+esc(m.clock||''):fmt(m.date)}</small><b>${esc(m.home.name)} – ${esc(m.away.name)}${(isLiveMatch(m)||m.done)&&Number.isInteger(m.home.score)&&Number.isInteger(m.away.score)?' · '+m.home.score+'-'+m.away.score:''}</b></div>${a.ready?`<div class="mini"><span>%${percent(a.p.home)}</span><span>%${percent(a.p.draw)}</span><span>%${percent(a.p.away)}</span></div>`:'<span class="muted">Veri az</span>'}<span>›</span></button>`}
function leagueTabs(){return `<div class="tabs"><button data-league="all" class="${state.league==='all'?'active':''}">Tümü</button>${LEAGUES.map(([id,name,flag])=>`<button data-league="${id}" class="${state.league===id?'active':''}">${flag} ${esc(name)}</button>`).join('')}</div>`}
function matchDateLabel(date){return new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',day:'numeric',month:'long',weekday:'long'}).format(new Date(date))}
function groupedMatchCards(items){
  // Share the home-page date headings across all match and league lists.
  // Do not mutate the source array: it is also used by live-score updates.
  const chronologically=[...items].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  let previous=null;
  return chronologically.map(m=>{
    const day=istanbulDay(m.date);
    const header=day!==previous?`<div class="match-date-heading">${esc(matchDateLabel(m.date))}</div>`:'';
    previous=day;
    return header+matchCard(m);
  }).join('');
}
function home(){let all=available(),featured=featuredMatches(),idx=featured.length?((state.slide%featured.length)+featured.length)%featured.length:0;return `${leagueTabs()}<div class="sectionhead"><h2>🏆 ${featured.length&&istanbulDay(featured[0].date)!==istanbulDay(Date.now())?'Sıradaki Günün Maçları':'Günün Öne Çıkanları'}</h2><button class="link" data-page="matches">Tümünü gör ›</button></div>${featured.length?hero(featured[idx],idx,featured.length):`<div class="empty">${state.loading?'Maç verileri alınıyor…':'Son 10 maç verisi yeterli olan yaklaşan karşılaşma bulunamadı.'}</div>`}<div class="sectionhead"><h2>Canlı ve Yaklaşan Maçlar</h2><button class="link" data-page="matches">Tümünü gör ›</button></div>${all.length?groupedMatchCards(all.slice(0,8).sort((a,b)=>new Date(a.date)-new Date(b.date))):'<div class="empty">Bu ligde henüz maç bulunamadı.</div>'}`}

function filteredMarketCardContent(m,marketKey,marketLabel){
  const p=m.analysis?.p?.[marketKey];
  return `<button class="card match" data-open="${esc(m.id)}">${logo(m.home)}<div class="teams"><small>${esc(leagueName(m.league))} · ${isLiveMatch(m)?'🔴 CANLI · ':''}${fmt(m.date)}</small><b>${esc(m.home.name)} – ${esc(m.away.name)}</b><small class="market-card-label">${esc(marketLabel)}</small></div><strong class="market-card-prob">%${percent(p)}</strong><span>›</span></button>`;
}
function matches(){
  const candidates=available().sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  const dates=[...new Set(candidates.map(m=>istanbulDay(m.date)))].sort();
  if(state.listDate!=='all'&&!dates.includes(state.listDate))dates.push(state.listDate);
  dates.sort();
  const all=candidates.filter(m=>state.listDate==='all'||istanbulDay(m.date)===state.listDate);
  const dateOptions=dates.map(day=>{const sample=day+'T12:00:00+03:00';return `<option value="${esc(day)}" ${state.listDate===day?'selected':''}>${esc(matchDateLabel(sample))}</option>`}).join('');
  const title=state.league==='all'?'Tüm Maçlar':`${leagueName(state.league)} Maçları`;
  const groups=[['all','Tüm bahis türleri'],...markets.map(([name])=>[name,name])];
  const group=groups.some(([key])=>key===state.listGroup)?state.listGroup:'all';
  const options=markets.filter(([name])=>name===group).flatMap(([,rows])=>rows);
  const selected=options.some(([,key])=>key===state.listMarket)?state.listMarket:'all';
  const filterUI=`<div class="market-filter"><label for="match-filter-date">Tarih</label><select id="match-filter-date" aria-label="Maç tarihi"><option value="all" ${state.listDate==='all'?'selected':''}>Tüm tarihler</option>${dateOptions}</select><label for="match-filter-group">Bahis türü</label><select id="match-filter-group" aria-label="Bahis türü">${groups.map(([key,name])=>`<option value="${esc(key)}" ${group===key?'selected':''}>${esc(name)}</option>`).join('')}</select>${group!=='all'?`<label for="match-filter-choice">Tahmin seçimi</label><select id="match-filter-choice" aria-label="Tahmin seçimi"><option value="all" ${selected==='all'?'selected':''}>En güçlü seçenek (bu türde)</option>${options.map(([name,key])=>`<option value="${esc(key)}" ${selected===key?'selected':''}>${esc(name)}</option>`).join('')}</select>`:''}</div>`;
  if(group==='all')return `<h1 class="heading">${esc(title)}</h1>${leagueTabs()}${filterUI}<div class="muted">Tarihe göre sıralı · ${all.length} karşılaşma</div>${all.length?groupedMatchCards(all):'<div class="empty">Seçilen lig ve tarih için maç bulunamadı.</div>'}`;
  const ranked=all.map(m=>{
    const choices=options.filter(([,key])=>selected==='all'||key===selected).map(([name,key])=>({name,key,p:m.analysis?.p?.[key]})).filter(x=>Number.isFinite(x.p));
    const best=choices.sort((a,b)=>b.p-a.p)[0];
    return best?{m,best}:null;
  }).filter(Boolean).sort((a,b)=>Date.parse(a.m.date)-Date.parse(b.m.date)||b.best.p-a.best.p);
  return `<h1 class="heading">${esc(title)}</h1>${leagueTabs()}${filterUI}<div class="muted">Tarih ve başlama saatine göre sıralı · ${ranked.length} karşılaşma · Model tahminidir, bahis oranı değildir.</div>${ranked.length?ranked.map(({m,best},index)=>{const day=istanbulDay(m.date);const header=index===0||day!==istanbulDay(ranked[index-1].m.date)?`<div class="match-date-heading">${esc(matchDateLabel(m.date))}</div>`:'';return header+filteredMarketCard(m,best.key,best.name)}).join(''):'<div class="empty">Bu seçim için hesaplanmış olasılık bulunamadı.</div>'}`;
}
function leagues(){return `<h1 class="heading">Ligler</h1><div class="leaguegrid">${LEAGUES.map(([id,name,flag])=>`<button data-leaguepage="${id}"><span>${flag}</span>${esc(name)}</button>`).join('')}</div>`}
function marketRow(m,group,name,k,p){let id=m.id+'|'+k,saved=state.favs.some(x=>x.id===id);return `<div class="marketrow"><div><b>${esc(name)}</b><div class="muted">${esc(group)}</div></div><span class="pct">%${percent(p)}</span><button class="star ${saved?'saved':''}" data-fav="${esc(id)}" aria-label="Favorilere ekle">${saved?'★':'☆'}</button></div>`}
function explainModel(m,a){
  if(!a?.ready)return '';
  const elo=a.elo||{}, n=Math.min(a.nh||0,a.na||0), e=Math.min(elo.homeMatches||0,elo.awayMatches||0);
  const quality=n>=10&&e>=20?'Orta — sınırlı tarihsel örneklem':'Düşük — sınırlı tarihsel örneklem';
  const fmtE=v=>Number.isFinite(Number(v))?Number(v).toFixed(1):'Veri yok';
  const adj=a.opponentAdjustment||{};
  const opponentNote=adj.home&&adj.away?`<p class="muted">Son rakiplerin ortalama Elo gücü: ${esc(m.home.name)} ${fmtE(adj.home.avgOpponentElo)}, ${esc(m.away.name)} ${fmtE(adj.away.avgOpponentElo)}. Rakip kalitesi düzeltmesi: ×${fmtE(adj.home.factor)} / ×${fmtE(adj.away.factor)}. Katsayılar temkinli ve henüz doğrulanmamıştır.</p>`:'';
  return `<section class="market" style="padding:18px;margin-top:20px"><h3>Analiz nasıl hesaplandı?</h3>
    <p class="muted">Model: ${esc(a.model||'Bilinmiyor')} · Veri değerlendirmesi: <strong>${esc(quality)}</strong></p>
    <div class="stats"><div><small>${esc(m.home.name)} · Elo</small><b>${fmtE(elo.home)}</b><small>${elo.homeMatches||0} kayıtlı maç</small></div><div><small>${esc(m.away.name)} · Elo</small><b>${fmtE(elo.away)}</b><small>${elo.awayMatches||0} kayıtlı maç</small></div></div>
    <p class="muted">Elo farkı: ${fmtE(Number(elo.home)-Number(elo.away))} · İç saha avantajı: ${fmtE(elo.homeAdvantage)} Elo puanı. Bunlar yalnızca kayıtlı maçlardan hesaplanır; tüm liglerde mutlak güç sıralaması değildir.</p>
    <div class="stats"><div><small>Ev sahibi beklenen gol</small><b>${fmtE(a.lh)}</b><small>Poisson λ</small></div><div><small>Deplasman beklenen gol</small><b>${fmtE(a.la)}</b><small>Poisson λ</small></div></div>
    <p class="muted">Son maç formu: ${esc(m.home.name)} ${a.hf.w}G ${a.hf.d}B ${a.hf.l}M; ${esc(m.away.name)} ${a.af.w}G ${a.af.d}B ${a.af.l}M. Gol ortalamaları, iç saha etkisi ve sınırlı Elo düzeltmesi birlikte kullanılır.</p>
    ${opponentNote}
    <p class="note">Eksik girdiler: doğrulanmış ilk 11, oyuncu gücü, sakatlıklar, cezalar ve xG. Bu veriler hesaplanmış gibi gösterilmez. Yüzdeler kalibre edilmiş veya bahis getirisi kanıtlanmış olasılıklar değildir.</p></section>`;
}
function playerStatsSummary(a){if(!a?.playerFeatures)return '';const side=(name,x)=>{const absent=x.unavailablePlayers?.length?x.unavailablePlayers.slice(0,3).map(esc).join(', '):'yok';const doubtful=x.doubtfulPlayers?.length?x.doubtfulPlayers.slice(0,3).map(esc).join(', '):'yok';return `<div><small>${esc(name)}</small><b>${x.goals} gol · ${x.onTarget} isabetli şut</b><small>${x.shots} şut · ${x.apps.toFixed(1)} kullanılabilir oyuncu-maçı · %${Math.round(x.coverage*100)} istatistik kapsamı</small><small>Uygunluk bildirimi: %${Math.round(x.availabilityCoverage*100)} · Oynamayacağı bildirilen: ${absent} · Şüpheli: ${doubtful}</small></div>`};return `<section class="stats player-stats">${side('Ev sahibi oyuncuları',a.playerFeatures.home)}${side('Deplasman oyuncuları',a.playerFeatures.away)}</section><p class="muted">Yalnızca maçtan önce kaydedilmiş açık uygunluk durumları kullanılır. Bilinmeyen durum nötr tutulur; bu veri kesin ilk 11 bilgisi değildir. Sakat/cezalı oyuncuların sezon katkısı bu deneysel hesapta sıfırlanır, şüpheliler yarım ağırlık alır.</p>`}
function detail(){let m=state.fixtures.find(x=>x.id===state.match)||state.history.find(x=>x.id===state.match);if(!m)return '<div class="empty">Maç bulunamadı.</div>';m=fixture(m);let a=m.analysis;return `<button class="link" data-page="matches">‹ Maçlara dön</button><h1 class="heading">Maç Detayı</h1><div class="detailhero"><div class="muted" style="text-align:center">${esc(leagueName(m.league))} · ${m.done?'✓ TAMAMLANDI':isLiveMatch(m)?'🔴 CANLI '+esc(m.clock||''):fmt(m.date)}</div><div class="versus"><div>${logo(m.home)}<b>${esc(m.home.name)}</b></div><strong>${(isLiveMatch(m)||m.done)&&Number.isInteger(m.home.score)&&Number.isInteger(m.away.score)?m.home.score+' - '+m.away.score:'VS'}</strong><div>${logo(m.away)}<b>${esc(m.away.name)}</b></div></div>${a.ready?triple(a):''}${a.playerModel?`<p class="muted">Oyuncu verisi dahil edilmiş deneysel tahmin · beklenen gol: ${a.playerLambda.home.toFixed(2)} – ${a.playerLambda.away.toFixed(2)}</p>${playerStatsSummary(a)}`:''}${isLiveMatch(m)?'<p class="muted">🔴 Canlı skor. Tahminler maç öncesinde kaydedilen yüzdelerdir; maç boyunca değiştirilmez.</p>':''}</div>${quickModelSwitch(m.id)}${halfMarketPanel(m,a)}${scorerList(m)}${!a.ready?`<div class="banner">${a.playerMLUnavailable?'Bu maç için oyuncu verili ML tahminini oluşturacak kayıtlı ML olasılığı yok.':a.playerUnavailable?'Maç başlangıcından önce alınmış yeterli oyuncu istatistiği yok; oyuncu verili olasılık gösterilmiyor.':`Güvenilir analiz için en az 5 geçmiş maç gerekli. Bulunan: ${a.nh} / ${a.na}. Olasılık gösterilmiyor.`}</div>`:`<div class="sectionhead"><h2>Maç Sonucu Tahmini (1-X-2)</h2><span class="muted">Tüm ihtimaller</span></div><section class="market"><h3>Maç Sonucu</h3>${markets[0][1].map(([name,k])=>marketRow(m,'Maç Sonucu',name,k,a.p[k])).join('')}</section><div class="sectionhead"><h2>${isLiveMatch(m)?'Maç öncesi diğer tahminler':'Diğer bahis türü olasılıkları'}</h2><span class="muted">${a.mlplus||a.playerModel||a.teamV2?'Gol pazarları: Poisson / Elo · çifte şans: seçilen model':'Bulunan tüm model olasılıkları'}</span></div><div class="chips">${[['all','Tümü'],...markets.slice(1).filter(([,rows])=>!rows.some(([,key])=>/^(first|second)_/.test(key))).map(([n])=>[n,n])].map(([k,n])=>`<button data-market="${esc(k)}" class="${state.market===k?'active':''}">${esc(n)}</button>`).join('')}</div>${markets.slice(1).filter(([group,rows])=>!rows.some(([,key])=>/^(first|second)_/.test(key))&&(state.market==='all'||group===state.market)).map(([group,rows])=>{let visible=rows.filter(([,k])=>Number.isFinite(a.p[k]));return visible.length?`<section class="market"><h3>${esc(group)}</h3>${visible.map(([name,k])=>marketRow(m,group,name,k,a.p[k])).join('')}</section>`:''}).join('')}${countMarketSummary(m,a)}${a.hf&&a.af&&Number.isFinite(a.lh)&&Number.isFinite(a.la)?`<h2 class="sectionhead">Son 10 Maç Formu (Tüm Kulvarlar)</h2><div class="stats"><div><small>${esc(m.home.name)}</small><b>${a.hf.w}G ${a.hf.d}B ${a.hf.l}M</b><small>Gol ort. ${a.hf.gf.toFixed(2)}</small></div><div><small>${esc(m.away.name)}</small><b>${a.af.w}G ${a.af.d}B ${a.af.l}M</b><small>Gol ort. ${a.af.gf.toFixed(2)}</small></div></div><p class="muted">Lig, UEFA ve veri kaynağında bulunan kupa maçları birlikte değerlendirilir. Elo takım gücü rakip seviyesine göre hesaplanır. Beklenen gol: ${a.lh.toFixed(2)} – ${a.la.toFixed(2)}. Her takım için bulunan geçmiş maç sayısı: ${a.nh} / ${a.na}.</p>${explainModel(m,a)}`:''} `}`}
function favorites(){let items=state.favs;return `<h1 class="heading">★ Favorilerim <span class="muted">(${items.length})</span></h1><p class="muted">Kaydettiğin maç ve tahminleri burada topluca görebilirsin. Yüzdeler son veri güncellemesindeki hesaplamaya göre değişebilir.</p>${items.length?items.map(f=>{let m=state.fixtures.find(x=>x.id===f.matchId)||state.history.find(x=>x.id===f.matchId);let a=m?fixture(m).analysis:null;let p=a?.ready&&Number.isFinite(a.p[f.market])?a.p[f.market]:(f.model||'classic')===mlV45.mode?f.p:null;return `<div class="card rowline"><div><b>${esc(f.home)} – ${esc(f.away)}</b><div class="muted">${esc(f.group)} · ${esc(f.name)}</div><small class="muted">${fmt(f.date)}</small></div><span class="pct" style="color:#70f4b5;font-weight:800">${p===null?'—':'%'+percent(p)}</span><button class="star saved" data-fav="${esc(f.id)}">★</button></div>${quickModelSwitch(f.matchId)}`}).join(''):'<div class="empty">Henüz favorin yok. Maç detayında %50 üzerindeki bir tahminin yanındaki ☆ simgesine dokun.</div>'}`}
function modelComparisonCard(){const c=state.modelComparison||{},models=c.models||{},n=c.evaluatedMatches||0;const value=x=>x?.hitRate==null?'—':`%${Math.round(x.hitRate*100)} (${x.correct}/${x.total})`;const confidence=x=>{const h=x?.highConfidence;if(!h||!h.total)return 'Henüz yeterli güvenli tahmin yok';return `≥%${Math.round(h.threshold*100)} güven: %${Math.round(h.rate*100)} (${h.correct}/${h.total}) · kapsam %${Math.round(h.coverage*100)}`};const score=x=>x?.brier==null?'Brier — · LogLoss —':`Brier ${Number(x.brier).toFixed(3)} · LogLoss ${Number(x.logLoss).toFixed(3)}`;return `<div class="card"><b>Yeni motor: aynı maçlarda ileriye dönük karşılaştırma</b><p class="muted">${n?`${n} maç sonucu · maç öncesi dondurulan tahminler`:'Ölçüm, bu sürümle kaydedilecek yeni maçlar sonuçlandıkça başlayacak.'}</p><div class="stats"><div><small>Mevcut Poisson</small><b>${value(models.baseline)}</b><small>${score(models.baseline)}</small><small>${confidence(models.baseline)}</small></div><div><small>Poisson + Elo</small><b>${value(models.elo)}</b><small>${score(models.elo)}</small><small>${confidence(models.elo)}</small></div></div><p class="note">Yüksek güven oranı yalnızca en yüksek 1-X-2 olasılığı en az %60 olan maçları kapsar; kapsam yüzdesi yanında gösterilir. Tahminler aynı maçlarda kıyaslanır. Örnek sayısı büyümeden sonuç kesin kabul edilmez.</p></div>`}
function settings(){let v=state.validation;let rate=v?.primaryHitRate==null?'Henüz sonuç yok':'%'+Math.round(v.primaryHitRate*100);return `<h1 class="heading">Ayarlar</h1><div class="card"><b>Geçmiş tahminlerin başarısı</b><p class="muted">Maç başlamadan önce kaydedilmiş, sonradan sonuçlanmış ${v?.evaluatedPrimaryPredictions||0} maçta tek bir önceden seçilmiş tahmin: <strong>${rate}</strong></p><p class="note">Bu oran geçmiş sonuçları gösterir; gelecek maçlar için başarı garantisi değildir. Yeterli örnek birikene kadar dikkatli yorumlanmalıdır.</p></div>${modelComparisonCard()}<div class="card"><div><b>Günlük veri kontrolü</b><div class="muted">GitHub Actions ile günlük fikstür ve sonuç kontrolü; geçmiş kayıtlar korunur. Canlı maçlar ayrı sorgulanır.</div></div></div><div class="card"><b>Son veri güncellemesi</b><p class="muted">${state.updated?new Date(state.updated).toLocaleString('tr-TR'):'Henüz başarılı güncelleme yok'}</p><button class="iconbtn" id="manual">Şimdi yenile ↻</button></div><div class="card"><b>Veri kaynağı</b><p class="muted">GitHub Actions tarafından hazırlanan data.json dosyası. Kaynak: ESPN kamuya açık futbol skorları uç noktaları (resmî üçüncü taraf API garantisi yoktur).</p></div><p class="note">Canlı skorlar uygulama açıkken veri kaynağından yaklaşık 60 saniyede bir sorgulanır; erişim engellenirse son yayınlanan skor korunur; telefon bildirimleri bu sürümde yoktur. Yerel favoriler bu cihazın tarayıcısında saklanır.</p>`}

function archiveOutcome(k,h,a){const t=h+a;const f={home:h>a,draw:h===a,away:h<a,homeOrDraw:h>=a,noDraw:h!==a,awayOrDraw:h<=a,over15:t>=2,under15:t<=1,over25:t>=3,under25:t<=2,over35:t>=4,under35:t<=3,btts:h>0&&a>0,noBtts:h===0||a===0,homeOver05:h>=1,homeUnder05:h===0,awayOver05:a>=1,awayUnder05:a===0,homeOver15:h>=2,homeOver25:h>=3,awayOver15:a>=2,awayOver25:a>=3,homeUnder15:h<=1,awayUnder15:a<=1,odd:t%2===1,even:t%2===0,over05:t>=1,under05:t===0,over45:t>=5,under45:t<=4,over55:t>=6,under55:t<=5,homeOver15:h>=2,awayOver15:a>=2,homeUnder25:h<=2,awayUnder25:a<=2,goals01:t<=1,goals23:t>=2&&t<=3,goals45:t>=4&&t<=5,goals6plus:t>=6,marginHome1:h-a===1,marginHome2:h-a===2,marginHome3plus:h-a>=3,marginAway1:a-h===1,marginAway2:a-h===2,marginAway3plus:a-h>=3,homeOver15Win:h>a&&t>=2,homeOver25Win:h>a&&t>=3,awayOver15Win:a>h&&t>=2,awayOver25Win:a>h&&t>=3,homeWinBtts:h>a&&a>0,awayWinBtts:a>h&&h>0,over25Btts:t>=3&&h>0&&a>0,under25Btts:t<=2&&h>0&&a>0};return f[k]}
function accuracyStats(filter, rows){let correct=0,total=0;for(const r of rows){if(!r?.settled||!Array.isArray(r.score)||!r.p)continue;const h=Number(r.score[0]),a=Number(r.score[1]);if(!Number.isInteger(h)||!Number.isInteger(a))continue;if(filter==='result'){const keys=['home','draw','away'].filter(k=>Number.isFinite(r.p[k]));if(keys.length!==3)continue;const pick=keys.reduce((best,k)=>r.p[k]>r.p[best]?k:best,keys[0]);correct+=Number(archiveOutcome(pick,h,a)===true);total++;continue}for(const [,options] of markets.slice(1)){const available=options.filter(([,k])=>Number.isFinite(r.p[k]));if(!available.length)continue;const selected=available.reduce((best,row)=>r.p[row[1]]>r.p[best[1]]?row:best,available[0]);correct+=Number(archiveOutcome(selected[1],h,a)===true);total++}}return {correct,total,rate:total?correct/total:null}}
const visibleModels=[['classic','Mevcut'],['ml','ML'],['mlplus','MLPlus']];
function modelButtonStats(mode){
  const model=state.modelEvaluation?.models?.[mode];
  const fallback=mode==='classic'?state.archive:mode==='ml'?mlV45.history:mlV45.plusHistory;
  return accuracyStats('result',model?.allHistory||fallback||[]);
}
function modelButtons(compact=false){
  return visibleModels.map(([mode,name])=>{
    const stats=modelButtonStats(mode),rate=stats.rate===null?'—':'%'+(stats.rate*100).toLocaleString('tr-TR',{maximumFractionDigits:1});
    const title=stats.total?stats.correct+'/'+stats.total+' doğru · tüm geçmiş · maç sonucu':'Henüz sonuçlanmış tahmin yok';
    return `<button type="button" data-ml-mode="${mode}" aria-pressed="${mlV45.mode===mode}" title="${esc(title)}"><span>${name}</span>${compact?'':` <span class="model-rate">${rate}</span>`}</button>`;
  }).join('');
}
function quickModelSwitch(id){
  return `<div class="quick-model-switch" role="group" aria-label="Bu maçın tahmin motorunu değiştir" data-match-model="${esc(id)}">${modelButtons(true)}</div>`;
}
function modelArchiveRows(){
  const source=mlV45.mode==='ml'?mlV45.history:mlV45.mode==='mlplus'?mlV45.plusHistory:state.archive;
  return (source||[]).filter(r=>r.settled&&r.p&&Array.isArray(r.score)).map(r=>{
    const id=r.matchId||r.id,base=state.archive.find(x=>x.matchId===id)||{},match=state.history?.find(x=>x.id===id);
    return {...base,...r,matchId:id,kickoff:r.kickoff||r.date||base.kickoff||match?.date,league:r.league||base.league||match?.league,home:match?.home?.name||r.home||base.home,away:match?.away?.name||r.away||base.away};
  });
}
function modelResearchCard(){
 const report=state.modelEvaluation;if(!report)return '';
 const names={'ml':'Machine Learning','player-poisson':'Oyuncu verili Poisson','player-ml':'Oyuncu verili ML','mlplus':'MLPlus','team-v2':'Takım ML v2'};
 const pct=m=>m?.rate==null?'—':'%'+(100*m.rate).toFixed(1);
 const test=report.teamValidation;
 return '<details class="card"><summary style="cursor:pointer;font-weight:750">Aynı maçlarda model karşılaştırması</summary><p class="muted">Her modelin güncel sürümü, mevcut sistemle aynı sonuçlanmış maçlarda karşılaştırılır. Yeni sürümler için ölçüm ileriye dönük başlar.</p><div style="overflow-x:auto"><table style="width:100%;text-align:left"><thead><tr><th>Model</th><th>Maç</th><th>Başarı</th><th>Mevcut sistem</th></tr></thead><tbody>'+Object.entries(names).map(([key,name])=>{const pair=report.comparison?.[key];return '<tr><td>'+name+'</td><td>'+(pair?.model?.total||0)+'</td><td>'+pct(pair?.model)+'</td><td>'+pct(pair?.baseline)+'</td></tr>'}).join('')+'</tbody></table></div>'+(test?'<p class="muted">Takım ML v2 ayrı geçmiş test dönemi: '+test.testMatches+' maç · '+pct(test.candidate)+'; aynı testte temel ML '+pct(test.baseline)+'. Bu değerler yukarıdaki canlı başarı ölçümünden ayrıdır.</p>':'')+'</details>';
}
// Mark only the model's preferred outcome in each comparable market.
// Other alternatives stay neutral instead of being marked as failed predictions.
function archivePick(k,p){
  const groups=[['home','draw','away'],['homeOrDraw','noDraw','awayOrDraw'],['over15','under15'],['over25','under25'],['over35','under35'],['btts','noBtts'],['odd','even']];
  const g=groups.find(x=>x.includes(k));
  if(g){const valid=g.filter(x=>Number.isFinite(p?.[x]));if(!valid.length)return false;return valid.reduce((best,x)=>p[x]>p[best]?x:best,valid[0])===k;}
  // Team-goal propositions are separate events, not mutually exclusive alternatives.
  return Number.isFinite(p?.[k])&&p[k]>=.5;
}
function archiveMarketRow(name,k,p,h,a){const selected=archivePick(k,p);const hit=selected?archiveOutcome(k,h,a):null;const bg=!selected?'':`background:${hit?'rgba(0,175,100,.18)':'rgba(220,65,76,.19)'};border-left:4px solid ${hit?'#2bd78c':'#ff6570'};`;const color=!selected?'':`color:${hit?'#6cf0ae':'#ff939d'};`;return `<div class="marketrow" style="${bg}padding:12px;border-radius:9px;margin:7px 0"><div><b>${esc(name)}</b></div><strong style="${color}">%${percent(p[k])}${selected?` · <span aria-label="${hit?'Tahmin gerçekleşti':'Tahmin gerçekleşmedi'}" title="${hit?'Tahmin gerçekleşti':'Tahmin gerçekleşmedi'}">${hit?'✓':'✗'}</span>`:''}</strong></div>`}
function archiveRows(row,m){const h=Number(row.score?.[0]??m?.home?.score),a=Number(row.score?.[1]??m?.away?.score);if(!Number.isInteger(h)||!Number.isInteger(a))return '<div class="muted">Kesin skor bekleniyor.</div>';return markets.map(([group,items])=>`<section class="market"><h3>${esc(group)}</h3>${items.filter(([,k])=>Number.isFinite(row.p?.[k])).map(([name,k])=>archiveMarketRow(name,k,row.p,h,a)).join('')}</section>`).join('')}
function archivePage(){const all=modelArchiveRows().sort((a,b)=>new Date(b.kickoff)-new Date(a.kickoff));const rows=all.filter(r=>state.league==='all'||r.league===state.league);return `<h1 class="heading">Tahmin Arşivi · ${esc(visibleModels.find(([mode])=>mode===mlV45.mode)?.[1]||'Mevcut')}</h1><p class="muted">Yalnızca maç başlamadan önce kaydedilen tahminler değerlendirilir. Yüksek olasılıklı tahminlerde yeşil ✓, kırmızı ✗ kullanılır; diğer seçenekler işaretsizdir.</p>${leagueTabs()}<div class="muted" style="margin:12px 0">${rows.length} sonuçlanmış ve önceden tahmin edilmiş maç</div>${rows.length?rows.map(r=>{const m=state.history.find(x=>x.id===r.matchId);return `<div class="match-shell"><button class="card match" data-archive-open="${esc(r.matchId)}"><div class="teams"><small>${esc(leagueName(r.league))} · ${fmt(r.kickoff)}</small><b>${esc(m?.home?.name||r.home||'Ev sahibi')} – ${esc(m?.away?.name||r.away||'Deplasman')}</b></div><strong>${r.score[0]} - ${r.score[1]}</strong><span>›</span></button>${quickModelSwitch(r.matchId)}</div>`}).join(''):'<div class="empty">Henüz sonuçlanmış ve önceden kaydedilmiş tahmin yok. Yeni maçlar tamamlandıkça burada görünecek.</div>'}`}
function archiveDetail(){const r=modelArchiveRows().find(x=>x.matchId===state.match);if(!r)return '<div class="empty">Seçili tahmin motorunun bu maç için kayıtlı tahmini yok.</div>';const m=state.history.find(x=>x.id===r.matchId);return `<button class="link" data-page="archive">‹ Arşive dön</button><h1 class="heading">Maç Sonucu ve Tahmin Kontrolü</h1>${quickModelSwitch(state.match)}<div class="detailhero"><div class="muted" style="text-align:center">${esc(leagueName(r.league))} · ${fmt(r.kickoff)} · Maç tamamlandı</div><div class="versus"><div>${m?logo(m.home):''}<b>${esc(m?.home?.name||r.home||'Ev sahibi')}</b></div><strong>${r.score[0]} - ${r.score[1]}</strong><div>${m?logo(m.away):''}<b>${esc(m?.away?.name||r.away||'Deplasman')}</b></div></div></div><h2>Maç Sonucu Tahmini (1-X-2)</h2><section class="market">${markets[0][1].filter(([,k])=>Number.isFinite(r.p[k])).map(([name,k])=>archiveMarketRow(name,k,r.p,r.score[0],r.score[1])).join('')}</section><h2>Diğer tahminlerin sonuçları</h2>${markets.slice(1).map(([group,items])=>`<section class="market"><h3>${esc(group)}</h3>${items.filter(([,k])=>Number.isFinite(r.p[k])).map(([name,k])=>archiveMarketRow(name,k,r.p,r.score[0],r.score[1])).join('')}</section>`).join('')}<p class="note">Yalnızca yüksek olasılıklı tercih işaretlenir: yeşil ✓ gerçekleşti, kırmızı ✗ gerçekleşmedi. Diğer seçenekler karşılaştırma için işaretsiz gösterilir. Yüzdeler maç öncesinde kaydedilmiştir.</p>`}
function ensureArchiveNav(){const nav=document.querySelector('nav');if(!nav||nav.querySelector('[data-page="archive"]'))return;const b=document.createElement('button');b.dataset.page='archive';b.innerHTML='▤<span>Arşiv</span>';const settings=nav.querySelector('[data-page="settings"]');nav.insertBefore(b,settings||null);nav.style.display='grid';nav.style.gridTemplateColumns='repeat(6,minmax(0,1fr))';nav.querySelectorAll('button').forEach(x=>{x.style.minWidth='0';x.style.paddingLeft='2px';x.style.paddingRight='2px';});}

const mlV45={mode:['classic','ml','mlplus'].includes(localStorage.getItem('ml-v45-mode'))?localStorage.getItem('ml-v45-mode'):'classic',predictions:{},history:[]};
function mlV45Prediction(matchId){const item=mlV45.predictions?.[matchId],p=item?.p||item;if(!p)return null;const q={home:Number(p.home),draw:Number(p.draw),away:Number(p.away)};return Object.values(q).every(Number.isFinite)&&Object.values(q).every(x=>x>=0&&x<=1)?q:null}
function playerAvailabilityWeight(raw){const s=String(raw||'unknown').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();if(/\b(out|injur\w*|suspend\w*|unavailable|sidelined|ruled out|not available|sakat\w*|cezali)\b/.test(s))return 0;if(/\b(doubtful|questionable|fitness test|late test|day.to.day|supheli|durumu belirsiz)\b/.test(s))return .5;if(/\b(available|fit|healthy|probable|oynayabilir|saglikli)\b/.test(s))return 1;return null}
function playerTeamStats(m,side){const teams=state.playerFeatures?.teams||{};const id=String(m?.[side]?.id||'');const t=teams[`${m.league}:${id}`];if(!t||!Array.isArray(t.players)||t.players.length<5)return null;const kickoff=Date.parse(m.date),generated=Date.parse(state.playerFeatures.generatedAt),roster=Date.parse(t.rosterAsOf);if(!Number.isFinite(kickoff)||!Number.isFinite(generated)||!Number.isFinite(roster)||generated>=kickoff||roster>=kickoff)return null;let apps=0,goals=0,shots=0,onTarget=0,known=0,availabilityKnown=0,unavailablePlayers=[],doubtfulPlayers=[];for(const p of t.players){const as=typeof p?.appearances==='number'?p.appearances:NaN,g=typeof p?.goals==='number'?p.goals:NaN;if(!Number.isFinite(as)||as<0)continue;if(Number.isFinite(g)&&g>=0){const at=Date.parse(p.seasonStatsAsOf);if(!Number.isFinite(at)||at>=kickoff)continue;known++;const weight=playerAvailabilityWeight(p.availability);if(weight!==null)availabilityKnown++;if(weight===0)unavailablePlayers.push(p.name);if(weight===.5)doubtfulPlayers.push(p.name);const effectiveWeight=weight===null?1:weight;apps+=as*effectiveWeight;goals+=g*effectiveWeight;const sh=typeof p.shots==='number'?p.shots:NaN,sot=typeof p.shotsOnTarget==='number'?p.shotsOnTarget:NaN;if(Number.isFinite(sh)&&sh>=0)shots+=sh*effectiveWeight;if(Number.isFinite(sot)&&sot>=0)onTarget+=sot*effectiveWeight;}}const coverage=known/t.players.length;if(coverage<.7||apps<10)return null;return {goals,apps,shots,onTarget,coverage,availabilityCoverage:known?availabilityKnown/known:0,availabilityKnown,availabilitySample:known,unavailablePlayers,doubtfulPlayers,seasonYear:t.seasonYear,seasonStatus:t.seasonStatus};}
function playerAttackRate(s){if(!s)return null;return Math.max(.15,Math.min(4.5,11*(s.goals+.08*s.onTarget+.015*s.shots)/Math.max(10,s.apps)))}
function playerPoisson(m,a){const h=playerTeamStats(m,'home'),v=playerTeamStats(m,'away'),rh=playerAttackRate(h),ra=playerAttackRate(v);if(rh===null||ra===null||!Number.isFinite(a?.lh)||!Number.isFinite(a?.la))return null;const lh=Math.max(.15,Math.min(4.5,.55*a.lh+.45*rh)),la=Math.max(.15,Math.min(4.5,.55*a.la+.45*ra));let home=0,draw=0,away=0,total=0;for(let i=0;i<=15;i++)for(let j=0;j<=15;j++){const w=pois(i,lh)*pois(j,la);total+=w;if(i>j)home+=w;else if(i===j)draw+=w;else away+=w}if(!total)return null;return {home:home/total,draw:draw/total,away:away/total,lh,la,features:{home:h,away:v}}}
function playerBlend(base,player){const raw={home:.55*base.home+.45*player.home,draw:.55*base.draw+.45*player.draw,away:.55*base.away+.45*player.away};const sum=raw.home+raw.draw+raw.away;return {home:raw.home/sum,draw:raw.draw/sum,away:raw.away/sum}}
function mlV45Apply(m,a){if(m.done&&mlV45.mode!=='classic'){const row=modelArchiveRows().find(r=>r.matchId===m.id);if(!row)return {...a,ready:false,playerMLUnavailable:true};const p=row.p;return {...a,ready:true,p:{...p,homeOrDraw:p.home+p.draw,awayOrDraw:p.away+p.draw,noDraw:p.home+p.away},model:mlV45.mode,mlplus:mlV45.mode==='mlplus'}}if(!m.done&&mlV45.mode==='team-v2'){const row=mlV45.teamV2?.[m.id];if(!row||Date.parse(row.kickoff)!==Date.parse(m.date))return {...a,ready:false,playerMLUnavailable:true};const p=row.p;return {...a,ready:true,p:{...a.p,...p,homeOrDraw:p.home+p.draw,awayOrDraw:p.away+p.draw,noDraw:p.home+p.away},model:'Takım ML v2 (deneysel)',teamV2:true}}if(!m.done&&mlV45.mode==='mlplus'){const row=mlV45.plus?.[m.id];if(!row||Date.parse(row.kickoff)!==Date.parse(m.date))return {...a,ready:false,playerMLUnavailable:true};const p=row.p;return {...a,ready:true,p:{...a.p,...p,homeOrDraw:p.home+p.draw,awayOrDraw:p.away+p.draw,noDraw:p.home+p.away},model:'MLPlus',mlExperimental:true,mlplus:true}}if(m.done||!a?.ready)return a;if(mlV45.mode==='ml'){const p=mlV45Prediction(m.id);return p?{...a,p:{...a.p,...p,homeOrDraw:p.home+p.draw,awayOrDraw:p.away+p.draw,noDraw:p.home+p.away},model:'Machine Learning (1X2)',mlExperimental:true}:a}if(mlV45.mode==='player-poisson'||mlV45.mode==='player-ml'){const pp=playerPoisson(m,a);if(!pp)return {...a,ready:false,playerUnavailable:true};let p,modelName;if(mlV45.mode==='player-poisson'){p={home:pp.home,draw:pp.draw,away:pp.away};modelName='Oyuncu verili Poisson (deneysel)'}else{const mlBase=mlV45Prediction(m.id);if(!mlBase)return {...a,ready:false,playerUnavailable:true,playerMLUnavailable:true};p=playerBlend(mlBase,pp);modelName='Oyuncu verili ML (deneysel harman)'}return {...a,p:{...a.p,...p,homeOrDraw:p.home+p.draw,awayOrDraw:p.away+p.draw,noDraw:p.home+p.away},model:modelName,playerModel:true,playerFeatures:pp.features,playerLambda:{home:pp.lh,away:pp.la}}}return a}

function mlV45Comparison(){const baseline=new Map((state.archive||[]).filter(x=>x?.settled&&Array.isArray(x.score)&&x.p).map(x=>[String(x.matchId),x]));const common=(mlV45.history||[]).filter(x=>x?.settled&&Array.isArray(x.score)&&x.p&&baseline.has(String(x.id))).filter(x=>{const b=baseline.get(String(x.id));return Number(b.score[0])===Number(x.score[0])&&Number(b.score[1])===Number(x.score[1])});const summary=(rows,prob)=>{let correct=0,brier=0,n=0;for(const row of rows){const p=prob(row);const score=row.score||[];if(!p||!Number.isInteger(Number(score[0]))||!Number.isInteger(Number(score[1])))continue;const actual=Number(score[0])>Number(score[1])?0:Number(score[0])===Number(score[1])?1:2,values=[Number(p.home),Number(p.draw),Number(p.away)];if(!values.every(Number.isFinite))continue;correct+=Number(values.indexOf(Math.max(...values))===actual);brier+=values.reduce((sum,v,i)=>sum+(v-(i===actual?1:0))**2,0);n++}return n?`${Math.round(correct/n*100)}% doğruluk · Brier ${ (brier/n).toFixed(3) }`:'ölçüm bekleniyor'};const baseRows=common.map(x=>baseline.get(String(x.id)));return `<small style="flex-basis:100%;color:#b8c9d8">Aynı tamamlanmış maçlarda (${common.length}): Mevcut sistem ${esc(summary(baseRows,x=>x.p))} · ML ${esc(summary(common,x=>x.p))}</small>`}
function mlV45Switch(){return `<section class="model-switch model-switch-stacked" aria-label="Tahmin motoru seçimi">${modelButtons()}${mlV45.mode==='mlplus'&&mlV45.plusValidation?.status?.startsWith('base_fallback')?'<small>MLPlus: oyuncu katkısı için yeterli doğrulama oluşana kadar temel ML olasılıkları kullanılıyor.</small>':''}</section>`}
document.addEventListener('click',e=>{const b=e.target.closest('[data-ml-mode]');if(!b)return;e.preventDefault();e.stopPropagation();if(!visibleModels.some(([mode])=>mode===b.dataset.mlMode))return;const scroll=window.scrollY;mlV45.mode=b.dataset.mlMode;localStorage.setItem('ml-v45-mode',mlV45.mode);render();window.scrollTo(0,scroll)});
async function loadScorers(){try{const r=await fetch('./mlplus_scorers.json?ts='+Date.now(),{cache:'no-store'});if(r.ok){const j=await r.json();mlV45.scorers=j.predictions||{};render()}}catch(e){console.warn('Oyuncu gol verisi alınamadı',e)}}
async function loadModelEvaluation(){try{const [evaluation,team]=await Promise.all([fetch('./model_evaluation.json?ts='+Date.now(),{cache:'no-store'}),fetch('./team_ml_v2.json?ts='+Date.now(),{cache:'no-store'})]);if(evaluation.ok)state.modelEvaluation=await evaluation.json();if(team.ok)mlV45.teamV2=(await team.json()).predictions||{};render()}catch(e){console.warn('Model karşılaştırması alınamadı',e)}}
async function loadMLPlus(){loadModelEvaluation();loadScorers();try{const r=await fetch('./mlplus_predictions.json',{cache:'no-store'});if(r.ok){const j=await r.json();mlV45.plus=j.predictions;mlV45.plusHistory=j.history;mlV45.plusValidation=j.validation;render()}}catch(e){console.warn('MLPlus verisi alınamadı',e)}}
setInterval(()=>{if(!document.hidden)loadMLPlus()},60000);
async function mlV45Load(){loadMLPlus();try{const r=await fetch('./ml_predictions.json?ts='+Date.now(),{cache:'no-store'});if(r.ok){const j=await r.json();mlV45.predictions=j.predictions||{};mlV45.history=Array.isArray(j.history)?j.history:[]}}catch(e){console.warn('Experimental ML predictions unavailable',e)}try{const cached=state.playerFeatures;const response=await fetch('https://raw.githubusercontent.com/yildizatakan-bit/skor/feature/ml-comparison-20261027/player_team_features.json?ts='+Date.now(),{cache:'no-store'});if(response.ok){const feed=await response.json();if(feed?.teams&&feed?.generatedAt){state.playerFeatures=feed;save('playerFeatures',feed)}}else if(!cached)state.playerFeatures=null}catch(e){console.warn('Player statistics feed unavailable',e)}render()}
function render(){ensureArchiveNav();let navPage=state.page==='detail'?'matches':state.page==='archiveDetail'?'archive':state.page;document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===navPage));$('content').innerHTML=({home,matches,leagues,favorites,settings,detail,archive:archivePage,archiveDetail}[state.page]||home)();$('content').insertAdjacentHTML('afterbegin',mlV45Switch());if(state.failures.length&&state.page==='settings')$('content').insertAdjacentHTML('beforeend',`<div class="banner">Erişim uyarıları: ${esc(state.failures.join(' | '))}</div>`)}
async function load(force=false){
  loadCountMarkets();
  if(state.loading)return;
  state.loading=true;state.failures=[];render();
  // Preferred path: data.json is refreshed by GitHub Actions approximately every 5 minutes.
  // Manual refresh reloads the published snapshot; it does not silently scrape other sites.
  try{
    const r=await fetch('./data.json?ts='+Date.now(),{cache:'no-store'});
    if(!r.ok)throw Error('HTTP '+r.status);
    const j=await r.json();
    if(!Array.isArray(j.events)||!j.events.length)throw Error('Boş veri dosyası');
    const valid=j.events.filter(x=>x&&x.id&&x.league&&x.date&&x.home&&x.away);
    if(!valid.length)throw Error('Geçerli maç bulunamadı');
    state.history=valid;
    state.analyses=j.analyses||{};state.validation=j.validation||null;state.modelComparison=j.modelComparison||null;state.archive=Array.isArray(j.predictionArchive)?j.predictionArchive:[];
    const now=Date.now();
    state.fixtures=valid.filter(m=>isFixtureVisible(m,now)).sort((a,b)=>Number(!!b.live)-Number(!!a.live)||new Date(a.date)-new Date(b.date));
    restoreLiveFixtures(now);
    state.updated=Date.parse(j.updatedAt)||Date.now();
    state.failures=j.errors||[];
    save('updated',state.updated);save('events',valid);save('analyses',state.analyses);
  }catch(err){
    state.failures=['Yayınlanan veri dosyasına ulaşılamadı: '+err.message];
    // Do not delete last valid cached snapshot.
    if(!state.history?.length){const cached=read('events',[]);if(Array.isArray(cached)&&cached.length){state.history=cached;state.analyses=read('analyses',{});state.fixtures=cached.filter(m=>isFixtureVisible(m));}}
  }
  state.loading=false;render();pollLive();
}
// Historical results are kept in a separate collection, so past matches are never lost when the fixture list is built.
function fixtureWithHistory(m){
  // The backend has the authoritative v14 Elo + Poisson result. Do not
  // silently replace it with the old browser-only goals-average model.
  const stored=state.analyses?.[m.id];
  const base=stored || {ready:false,nh:0,na:0};
  const frozen=state.archive?.find(x=>x.matchId===m.id);
  const historical=frozen?.p && base.ready?{...base,p:frozen.p}:base;
  const result=mlV45Apply(m,historical);
  const row=state.countMarketFeed?.predictions?.[m.id];
  const countMarkets=row&&Date.parse(row.kickoff)===Date.parse(m.date)?row:null;
  return {...m,analysis:countMarkets?{...result,p:{...result.p,...countMarkets.p},countMarkets}:result};
}
fixture=fixtureWithHistory;
function init(){state.history=[];state.analyses={};state.fixtures=[];render();load();mlV45Load()}
document.addEventListener('change',e=>{if(e.target.id==='accuracy-scope'){state.accuracyScope=e.target.value;render()}else if(e.target.id==='match-filter-date'){state.listDate=e.target.value;render()}else if(e.target.id==='match-filter-group'){state.listGroup=e.target.value;state.listMarket='all';render()}else if(e.target.id==='match-filter-choice'){state.listMarket=e.target.value;render()}});
document.addEventListener('click',e=>{let el=e.target.closest('button');if(!el){const slide=e.target.closest('#featured-slide[data-open]');if(slide){state.match=slide.dataset.open;state.market='all';state.page='detail';render();scrollTo(0,0)}return}let d=el.dataset;if(d.mlMode)return;if(d.accuracyFilter){state.accuracyFilter=d.accuracyFilter;render()}else if(d.page){state.page=d.page;state.market='all';render();scrollTo(0,0)}else if(d.league!==undefined){state.league=d.league;state.slide=0;render()}else if(d.leaguepage){state.league=d.leaguepage;state.page='matches';render()}else if(d.archiveOpen){state.match=d.archiveOpen;state.page='archiveDetail';render();scrollTo(0,0)}else if(d.open){state.match=d.open;state.market='all';state.page='detail';render();scrollTo(0,0)}else if(d.market){state.market=d.market;render()}else if(d.slide){state.slide+=d.slide==='next'?1:-1;let n=featuredMatches().length;state.slide=(state.slide+n)%Math.max(n,1);render()}else if(d.fav){let [matchId,k]=d.fav.split('|'),index=state.favs.findIndex(x=>x.id===d.fav);if(index>=0)state.favs.splice(index,1);else{let m=state.fixtures.find(x=>x.id===matchId),a=m&&fixture(m).analysis,found=markets.flatMap(([group,rows])=>rows.map(([name,market])=>({group,name,market}))).find(x=>x.market===k);if(!m||!a.ready||!found||!Number.isFinite(a.p[k])||a.p[k]<.5)return;state.favs.push({id:d.fav,model:mlV45.mode,matchId,market:k,group:found.group,name:found.name,home:m.home.name,away:m.away.name,date:m.date,p:a.p[k]})}save('favorites',state.favs);render()}else if(el.id==='manual'||el.id==='refresh'){load(true)}});
document.addEventListener('change',e=>{if(e.target.id==='auto'){state.settings.auto=e.target.checked;save('settings',state.settings);render()}});
if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});init();

// Keep historical analysis in the GitHub snapshot; poll only today's scoreboard for live scores.
// ESPN's unofficial endpoint may disallow browser CORS; in that case the published snapshot remains.
let livePolling=false;
const recentLiveFixtures = new Map();

function restoreLiveFixtures(now) {
  const fixtures = new Map(state.fixtures.map(match => [match.id, match]));
  for (const [id, {match, observedAt}] of recentLiveFixtures) {
    if (now - observedAt > 5 * 60 * 1000) {
      recentLiveFixtures.delete(id);
      continue;
    }
    if (state.history.some(row => row.id === id && row.done && !match.done)) continue;
    if (isFixtureVisible(match, now)) fixtures.set(id, match);
  }
  state.fixtures = [...fixtures.values()].sort((a,b)=>Number(!!b.live)-Number(!!a.live)||Date.parse(a.date)-Date.parse(b.date));
}
async function pollLive(){
  if(document.hidden||livePolling)return;
  livePolling=true;
  try{
    const today=new Date(),yesterday=new Date(today.getTime()-86400000);
    const tomorrow=new Date(today.getTime()+86400000);const dates=[dateKey(yesterday),dateKey(tomorrow)];
    const updates=await Promise.allSettled(LEAGUES.map(async ([league])=>{
      const url=BASE+encodeURIComponent(league)+'/scoreboard?dates='+dates.join('-')+'&limit=200';
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),9000);
      try{
        const response=await fetch(url,{cache:'no-store',signal:ctl.signal});
        if(!response.ok)throw Error('HTTP '+response.status);
        const payload=await response.json();
        return (payload.events||[]).map(e=>{
          const comp=e.competitions?.[0],home=comp?.competitors?.find(x=>x.homeAway==='home'),away=comp?.competitors?.find(x=>x.homeAway==='away');
          const status=e.status||comp?.status||{};
          const type=status.type||{},live=type.state==='in'&&!type.completed;
          const done=type.completed===true;
          if(!home||!away)return null;
          const score=x=>x?.score!==undefined&&x.score!==null&&String(x.score).trim()!==''&&Number.isFinite(Number(x.score))?Number(x.score):null;
          return {id:league+':'+e.id,live,done,clock:String(status.displayClock||''),hs:score(home),as:score(away),event:parseEvent(e,league)};
        }).filter(Boolean);
      }finally{clearTimeout(timer)}
    }));
    const map=new Map(updates.filter(x=>x.status==='fulfilled').flatMap(x=>x.value).map(x=>[x.id,x]));
    // Recover matches omitted by the league scoreboard using their ESPN event ID.
    const now = Date.now();
    const missing = state.fixtures.filter(match => {
      const kickoff = Date.parse(match.date);
      const update = map.get(match.id);
      return !match.done && kickoff <= now && now - kickoff < 4 * 3600000 &&
        (!update || !(update.live || update.done) || update.hs === null || update.as === null) &&
        /^\d+$/.test(match.id.split(':').at(-1));
    });
    await Promise.allSettled(missing.map(async match => {
      const eventId = match.id.split(':').at(-1);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      try {
        const url = BASE + encodeURIComponent(match.league) + '/summary?event=' + eventId;
        const response = await fetch(url, {cache:'no-store', signal:controller.signal});
        if (!response.ok) return;
        const payload = await response.json();
        const competition = payload.header?.competitions?.[0];
        const status = competition?.status;
        const done = status?.type?.completed === true;
        const live = status?.type?.state === 'in' && !done;
        if (!live && !done) return;
        function score(side) {
          const raw = competition.competitors?.find(team => team.homeAway === side)?.score;
          return /^\d+$/.test(String(raw)) ? Number(raw) : null;
        }
        map.set(match.id, {id:match.id, done, live, clock:String(status.displayClock || ''),
          hs:score('home'), as:score('away')});
      } finally {
        clearTimeout(timer);
      }
    }));
    let changed=false;
    for(const v of map.values()){
      if(!v.live||!v.event||!isLiveMatch({...v.event,live:true,done:false})||state.fixtures.some(m=>m.id===v.id))continue;
      const m={...v.event,live:true,clock:v.clock,done:false};
      m.home.score=v.hs;m.away.score=v.as;
      state.fixtures.push(m);
      if(!state.history.some(x=>x.id===m.id))state.history.push(m);
      changed=true;
    }
    for(const m of state.fixtures){
      const v=map.get(m.id);if(!v)continue;
      if (m.done && !v.done) continue;
      const newLive=v.live,clock=v.clock;
      const hs=(v.live||v.done)?v.hs??m.home.score:null;
      const as=(v.live||v.done)?v.as??m.away.score:null;
      if(m.live!==newLive||m.clock!==clock||m.home.score!==hs||m.away.score!==as){
        m.live=newLive;m.clock=clock;m.home.score=hs;m.away.score=as;changed=true;
      }
      if(v.done&&!m.done){recordFinished(m);m.done=true;m.live=false;changed=true}
      if(isLiveMatch(m)||retainFinished(m))recentLiveFixtures.set(m.id,{match:m,observedAt:Date.now()});
      else recentLiveFixtures.delete(m.id);
    }
    if(changed){state.fixtures=state.fixtures.filter(m=>isFixtureVisible(m)).sort((a,b)=>Number(!!b.live)-Number(!!a.live)||new Date(a.date)-new Date(b.date));render();}
  }catch(e){/* Preserve the last published snapshot when the live source is unavailable. */}
  finally{livePolling=false}
}
setInterval(()=>{if(!document.hidden){state.fixtures=state.fixtures.filter(m=>isFixtureVisible(m));pollLive();render()}},60*1000);
setInterval(()=>{if(!document.hidden)load()},5*60*1000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden){pollLive();if(!state.updated||Date.now()-state.updated>5*60*1000)load()}});

// Advance the featured carousel only while the home page is visible.
// Manual swipes remain available, and a single featured match stays still.
setInterval(()=>{if(document.hidden||state.page!=='home')return;const count=featuredMatches().length;if(count<2)return;state.slide=(state.slide+1)%count;render()},5000);

// Swipe between featured matches on touch screens.
let touchStartX=null;document.addEventListener('touchstart',e=>{if(e.target.closest('#featured-slide'))touchStartX=e.changedTouches[0].screenX},{passive:true});document.addEventListener('touchend',e=>{if(touchStartX===null)return;const delta=e.changedTouches[0].screenX-touchStartX;touchStartX=null;if(Math.abs(delta)<45||state.page!=='home'||featuredMatches().length<2)return;state.slide+=delta<0?1:-1;render()},{passive:true});

// Keyboard support for the clickable featured match.
document.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('#featured-slide[data-open]')){e.preventDefault();state.match=e.target.dataset.open;state.market='all';state.page='detail';render();scrollTo(0,0)}});
