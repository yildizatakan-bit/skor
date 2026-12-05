"""Prospective versioned evaluation. Existing archives are read-only."""
from opponent_context import ML_VERSION, MLPLUS_VERSION
import json
import math
import re
from pathlib import Path
from datetime import datetime, timezone

LABELS=("home","draw","away")
VERSIONS={"classic":"poisson-v5-elo","ml":ML_VERSION,"player-poisson":"player-poisson-v1",
          "player-ml":"player-ml-v2-opponent-base","mlplus":MLPLUS_VERSION,"team-v2":"team-ml-v2"}

def stamp(value):
    try:return datetime.fromisoformat(value.replace("Z","+00:00")).timestamp()
    except (TypeError,ValueError,AttributeError):return math.inf

def probabilities(value):
    p=value.get("p",value) if isinstance(value,dict) else {}
    if not all(type(p.get(k)) in (int,float) and math.isfinite(p[k]) and 0<=p[k]<=1 for k in LABELS):return None
    total=sum(p[k] for k in LABELS)
    return {k:p[k]/total for k in LABELS} if total>0 else None

def metrics(rows):
    valid=[r for r in rows if r.get("settled") and probabilities(r.get("p")) and
           isinstance(r.get("score"),list) and len(r["score"])==2 and all(type(v) is int and v>=0 for v in r["score"])]
    correct=brier=loss=0
    for row in valid:
        actual="home" if row["score"][0]>row["score"][1] else "draw" if row["score"][0]==row["score"][1] else "away"
        p=probabilities(row["p"])
        correct+=max(LABELS,key=lambda k:p[k])==actual
        brier+=sum((p[k]-(k==actual))**2 for k in LABELS)
        loss-=math.log(max(1e-12,p[actual]))
    n=len(valid)
    return {"total":n,"correct":correct,"rate":correct/n if n else None,"brier":brier/n if n else None,"logLoss":loss/n if n else None}

def availability(raw):
    s=str(raw or "").lower()
    if re.search(r"\b(out|injur\w*|suspend\w*|unavailable|sidelined|ruled out|not available|sakat\w*|cezali)\b",s):return 0
    if re.search(r"\b(doubtful|questionable|fitness test|late test|day.to.day|supheli)\b",s):return .5
    return 1

def player_rate(team, kickoff):
    if len(team.get("players",[]))<5 or stamp(team.get("rosterAsOf"))>=kickoff:return None
    known=apps=goals=shots=on_target=0
    for p in team["players"]:
        app,g=p.get("appearances"),p.get("goals")
        if type(app) not in (int,float) or app<0 or type(g) not in (int,float) or g<0 or stamp(p.get("seasonStatsAsOf"))>=kickoff:continue
        known+=1;w=availability(p.get("availability"));apps+=app*w;goals+=g*w
        shots+=p["shots"]*w if type(p.get("shots")) in (int,float) and p["shots"]>=0 else 0
        on_target+=p["shotsOnTarget"]*w if type(p.get("shotsOnTarget")) in (int,float) and p["shotsOnTarget"]>=0 else 0
    if known/len(team["players"])<.7 or apps<10:return None
    return max(.15,min(4.5,11*(goals+.08*on_target+.015*shots)/max(10,apps)))

def player_poisson(match, analysis, feed):
    cutoff=stamp(match["date"])
    if stamp(feed.get("generatedAt"))>=cutoff:return None
    rates=[player_rate(feed.get("teams",{}).get(f'{match["league"]}:{match[side]["id"]}',{}),cutoff) for side in ("home","away")]
    if any(v is None for v in rates) or not all(type(analysis.get(k)) in (int,float) for k in ("lh","la")):return None
    means=[max(.15,min(4.5,.55*analysis[k]+.45*r)) for k,r in zip(("lh","la"),rates)]
    def poisson(mu):
        p=[math.exp(-mu)]
        for i in range(1,16):p.append(p[-1]*mu/i)
        return p
    p=dict.fromkeys(LABELS,0.)
    for i,h in enumerate(poisson(means[0])):
        for j,a in enumerate(poisson(means[1])):p["home" if i>j else "draw" if i==j else "away"]+=h*a
    return probabilities(p)

def record(ledger, model, version, match, p, now, method=None):
    cutoff=stamp(match["date"])
    if match.get("live") or match.get("done") or not now.timestamp()<cutoff or not probabilities(p):return
    key=(model,version,match["id"],match["date"])
    row=next((r for r in ledger if (r["model"],r["version"],r["id"],r["kickoff"])==key),None)
    normalized=probabilities(p)
    if row is None:
        row={"model":model,"version":version,"id":match["id"],"kickoff":match["date"],
             "recordedAt":now.isoformat(),"p":normalized,"settled":False,"revisions":[]}
        ledger.append(row)
    elif row.get("settled") or row["p"]==normalized:return
    else:
        row["revisions"].append({"recordedAt":row["recordedAt"],"p":row["p"]})
        row.update(recordedAt=now.isoformat(),p=normalized)
    row["method"]=method

def settle(ledger, events):
    matches={m["id"]:m for m in events}
    for row in ledger:
        if row.get("settled"):continue
        m=matches.get(row["id"])
        if not m or not m.get("done") or row["kickoff"]!=m["date"] or stamp(row["recordedAt"])>=stamp(m["date"]):continue
        score=[m[s].get("score") for s in ("home","away")]
        if all(type(v) is int and v>=0 for v in score):row.update(settled=True,score=score)

def report(ledger, legacy, events):
    dates={m["id"]:m["date"] for m in events}
    output={}
    for model,version in VERSIONS.items():
        known={}
        for old in legacy.get(model,[]):
            if not old.get("settled") or not probabilities(old.get("p")):continue
            ident=old.get("id",old.get("matchId"))
            row={"id":ident,"p":probabilities(old["p"]),"score":old.get("score"),"settled":True,
                 "version":old.get("version","legacy-unversioned"),
                 "kickoff":old.get("kickoff",old.get("date",dates.get(ident,"")))}
            known[(ident,row["version"])]=row
        for row in ledger:
            if row["model"]==model and row.get("settled"):known[(row["id"],row["version"])]=row
        rows=sorted(known.values(),key=lambda r:r.get("kickoff",""))
        versions={}
        for v in sorted({r["version"] for r in rows}|{version}):
            group=[r for r in rows if r["version"]==v]
            versions[v]={"history":group,"metrics":metrics(group),"last50":metrics(group[-50:]),"last100":metrics(group[-100:])}
        one={}
        for row in rows:one[row["id"]]=row
        all_rows=sorted(one.values(),key=lambda r:r.get("kickoff",""))
        output[model]={"currentVersion":version,"versions":versions,"allHistory":all_rows,
                       "overall":metrics(all_rows)}
    common={}
    baseline={r["id"]:r for r in output["classic"]["versions"][VERSIONS["classic"]]["history"]}
    for model in VERSIONS:
        rows=output[model]["versions"][VERSIONS[model]]["history"]
        paired=[r for r in rows if r["id"] in baseline and r["score"]==baseline[r["id"]]["score"]]
        common[model]={"model":metrics(paired),"baseline":metrics([baseline[r["id"]] for r in paired])}
    return {"models":output,"comparison":common}

def main():
    read=lambda p,default:json.loads(Path(p).read_text()) if Path(p).exists() else default
    data=read("data.json",{});ml=read("ml_predictions.json",{});plus=read("mlplus_predictions.json",{})
    candidate=read("team_ml_v2.json",{});feed=read("player-source/player_team_features.json",{})
    ledger=read("model_evaluation_ledger.json",[])
    now=datetime.now(timezone.utc)
    settle(ledger,data["events"])
    archive={r["matchId"]:r for r in data.get("predictionArchive",[])}
    for m in data["events"]:
        cutoff=stamp(m["date"])
        if m.get("done") or m.get("live") or not now.timestamp()<cutoff<=now.timestamp()+7*86400:continue
        analysis=data.get("analyses",{}).get(m["id"],{})
        frozen=archive.get(m["id"],{})
        base=frozen.get("p",analysis.get("p",{}))
        record(ledger,"classic",VERSIONS["classic"],m,base,now)
        mlp=ml.get("predictions",{}).get(m["id"],{})
        record(ledger,"ml",ml.get("predictionMetadata",{}).get(m["id"],{}).get("version","ml-v1"),m,mlp,now)
        pp=player_poisson(m,analysis,feed)
        if pp:
            record(ledger,"player-poisson",VERSIONS["player-poisson"],m,pp,now)
            q=probabilities(mlp)
            if q:record(ledger,"player-ml",VERSIONS["player-ml"] if ml.get("predictionMetadata",{}).get(m["id"],{}).get("version")==ML_VERSION else "player-ml-v1",m,{k:.55*q[k]+.45*pp[k] for k in LABELS},now)
        row=plus.get("predictions",{}).get(m["id"],{})
        if row.get("kickoff")==m["date"] and row.get("version")==VERSIONS["mlplus"]:
            record(ledger,"mlplus",row["version"],m,row.get("p"),now,row.get("probabilityMethod"))
        row=candidate.get("predictions",{}).get(m["id"],{})
        if row.get("kickoff")==m["date"]:record(ledger,"team-v2",VERSIONS["team-v2"],m,row.get("p"),now)
    legacy={"classic":data.get("predictionArchive",[]),"ml":ml.get("history",[]),"mlplus":plus.get("history",[])}
    output=report(ledger,legacy,data["events"]);output["generatedAt"]=now.isoformat()
    output["teamValidation"]=candidate.get("validation")
    output["playerValidation"]=plus.get("validation")
    Path("model_evaluation_ledger.json").write_text(json.dumps(ledger,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
    Path("model_evaluation.json").write_text(json.dumps(output,ensure_ascii=False,allow_nan=False,separators=(",",":"))+"\n")
    print("Versioned forecasts:",len(ledger),"Settled:",sum(r.get("settled",False) for r in ledger))

if __name__=="__main__":main()
