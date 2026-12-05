"""Experimental count markets from verified completed match box scores.

Read-only production fixtures; writes separate cache and prospective forecasts.
"""
from period_markets import parse_halves, predict_periods
import json
import math
from pathlib import Path
from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.request import urlopen
from urllib.parse import quote
import os
from statistics import mean, variance

FIELDS = {"shots":"totalShots", "onTarget":"shotsOnTarget", "corners":"wonCorners"}
LINES = {"shots":{"total":[17.5,21.5,25.5,29.5,33.5],"home":[7.5,9.5,11.5,13.5,15.5],"away":[7.5,9.5,11.5,13.5,15.5]},
         "onTarget":{"total":[5.5,7.5,9.5,11.5],"home":[1.5,2.5,3.5,4.5,5.5],"away":[1.5,2.5,3.5,4.5,5.5]},
         "corners":{"total":[7.5,8.5,9.5,10.5,11.5,12.5],"home":[2.5,3.5,4.5,5.5,6.5],"away":[2.5,3.5,4.5,5.5,6.5]}}
MIN_SAMPLE = 8

def timestamp(value):
    try:
        return datetime.fromisoformat(value.replace("Z","+00:00")).timestamp()
    except (AttributeError,ValueError):
        return math.inf

def parse_boxscore(payload, match, observed):
    competition=payload.get("header",{}).get("competitions",[{}])[0]
    if str(payload.get("header",{}).get("id")) != match["id"].rsplit(":",1)[-1]:
        raise ValueError("Provider event ID mismatch")
    if competition.get("status",{}).get("type",{}).get("completed") is not True:
        raise ValueError("Statistics are not final")
    teams={}
    for row in payload.get("boxscore",{}).get("teams",[]):
        values={}
        stats={item.get("name"):item.get("value",item.get("displayValue")) for item in row.get("statistics",[])}
        for name, key in FIELDS.items():
            raw=stats.get(key)
            try:
                value=float(raw) if raw is not None and not isinstance(raw,bool) else math.nan
            except (ValueError,TypeError):
                value=math.nan
            values[name]=int(value) if math.isfinite(value) and value.is_integer() and 0<=value<=200 else None
        if values["shots"] is not None and values["onTarget"] is not None and values["onTarget"]>values["shots"]:
            values["shots"]=values["onTarget"]=None
        teams[str(row.get("team",{}).get("id"))]=values
    if not all(str(match[s]["id"]) in teams for s in ("home","away")):
        raise ValueError("Statistics team IDs mismatch")
    return {"date":match["date"],"teams":teams,"observedAt":observed,"halves":parse_halves(competition,match),"halfCheckedAt":observed}

def fetch(match):
    url="https://site.api.espn.com/apis/site/v2/sports/soccer/"+quote(match["league"],safe="")+"/summary?event="+quote(match["id"].rsplit(":",1)[-1],safe="")
    with urlopen(url,timeout=15) as response:
        payload=json.load(response)
    return parse_boxscore(payload,match,datetime.now(timezone.utc).isoformat())

def samples(team_id, cutoff, events, cache, metric):
    rows=[]
    for event in events:
        if not event.get("done") or timestamp(event.get("date"))>=cutoff:
            continue
        ids=[str(event[s]["id"]) for s in ("home","away")]
        if str(team_id) not in ids:
            continue
        record=cache.get(event["id"])
        if not record or timestamp(record["date"])>=cutoff or timestamp(record.get("observedAt"))>=cutoff:
            continue
        own=record["teams"].get(str(team_id),{}).get(metric)
        opponent=record["teams"].get(ids[1] if ids[0]==str(team_id) else ids[0],{}).get(metric)
        if type(own) is int and type(opponent) is int:
            rows.append((timestamp(event["date"]),own,opponent,event["id"]))
    return sorted(rows,reverse=True)[:10]

def under_probability(line, mu, var):
    if mu<=0:
        return 1.
    if var>mu+1e-8:
        shape=mu*mu/(var-mu)
        p=shape/(shape+mu)
        term=p**shape
        total=term
        for k in range(1,math.floor(line)+1):
            term*=((k-1+shape)/k)*(1-p)
            total+=term
    else:
        term=math.exp(-mu);total=term
        for k in range(1,math.floor(line)+1):
            term*=mu/k;total+=term
    return min(1.,max(0.,total))

def predict(match, events, cache):
    result, diagnostics={},{}
    cutoff=timestamp(match["date"])
    for metric in FIELDS:
        h=samples(match["home"]["id"],cutoff,events,cache,metric)
        a=samples(match["away"]["id"],cutoff,events,cache,metric)
        meta={"homeSamples":len(h),"awaySamples":len(a),"minimumSamples":MIN_SAMPLE}
        diagnostics[metric]=meta
        if min(len(h),len(a))<MIN_SAMPLE:
            continue
        h_values=[r[1] for r in h]+[r[2] for r in a]
        a_values=[r[1] for r in a]+[r[2] for r in h]
        hm,am=mean(h_values),mean(a_values)
        hv,av=max(hm,variance(h_values)),max(am,variance(a_values))
        meta.update(homeMean=hm,awayMean=am,homeMatchIds=[r[3] for r in h],awayMatchIds=[r[3] for r in a])
        for scope,mu,var in (("home",hm,hv),("away",am,av),("total",hm+am,hv+av)):
            for line in LINES[metric][scope]:
                under=under_probability(line,mu,var)
                result[f"{scope}_{metric}_under_{int(line*10)}"]=under
                result[f"{scope}_{metric}_over_{int(line*10)}"]=1-under
    return {"kickoff":match["date"],"p":result,"metrics":diagnostics,
            "method":"experimental_count_moments_v1","recordedAt":datetime.now(timezone.utc).isoformat()}

def main():
    now=datetime.now(timezone.utc)
    data=json.loads(Path("data.json").read_text())
    path=Path("match_stat_cache.json")
    cache=json.loads(path.read_text()) if path.exists() else {"events":{},"attempts":{}}
    events=data["events"]
    future=sorted([e for e in events if not e.get("done") and not e.get("live") and now.timestamp()<timestamp(e.get("date"))<=now.timestamp()+7*86400],key=lambda x:timestamp(x["date"]))
    wanted={}
    for match in future:
        if match["id"].startswith("bsd:"):continue
        for side in ("home","away"):
            ident=str(match[side]["id"])
            history=sorted([e for e in events if e.get("done") and timestamp(e.get("date"))<now.timestamp() and ident in [str(e[s]["id"]) for s in ("home","away")]],key=lambda e:timestamp(e["date"]),reverse=True)[:12]
            for item in history:
                stored=cache["events"].get(item["id"],{})
                if stored and (stored.get("halves") or (stored.get("halfCheckedAt") and timestamp(stored.get("halfCheckedAt"))>now.timestamp()-86400)):
                    continue
                last=cache["attempts"].get(item["id"],{})
                if timestamp(last.get("at"))>now.timestamp()-86400 and last:
                    continue
                wanted.setdefault(item["id"],item)
    pending=list(wanted.values())[:int(os.getenv("STAT_MARKET_BATCH","240"))]
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures={pool.submit(fetch,m):m for m in pending}
        for task in as_completed(futures):
            match=futures[task]
            try:
                cache["events"][match["id"]]=task.result()
                cache["attempts"].pop(match["id"],None)
            except Exception as exc:
                cache["attempts"][match["id"]]={"at":now.isoformat(),"error":str(exc)[:200]}
    path.write_text(json.dumps(cache,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
    output=Path("statistical_markets.json")
    prior=json.loads(output.read_text()) if output.exists() else {}
    predictions=prior.get("predictions",{})
    count=0
    for match in future:
        if timestamp(match["date"])<=datetime.now(timezone.utc).timestamp():
            continue
        row=predict(match,events,cache["events"])
        period_p,period_meta=predict_periods(match,events,cache["events"],data.get('analyses',{}).get(match['id'],{}))
        row['p'].update(period_p)
        row['periods']=period_meta
        if row["p"]:
            predictions[match["id"]]=row
            count+=1
    report={"generatedAt":datetime.now(timezone.utc).isoformat(),"predictions":predictions,
            "coverage":{"upcoming":len(future),"publishedThisRun":count,"cachedMatches":len(cache["events"]),"attempted":len(pending)}}
    output.write_text(json.dumps(report,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
    print(json.dumps(report["coverage"]),flush=True)

if __name__=="__main__":
    main()
