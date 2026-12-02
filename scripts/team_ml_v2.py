"""Team-strength challenger with chronological calibration and untouched test."""
import heapq
import json
import math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from forecast_evaluation import metrics, probabilities, stamp, LABELS
from mlplus_probability import temperature, loss
from train_ml import fit, probabilities as legacy_probabilities

VERSION="team-ml-v2"

def team_key(match,side):
    return str(match[side]["id"])

def team_summary(rows, cutoff, venue):
    rows=[r for r in rows if cutoff-r["date"]<=365*86400][-10:]
    if len(rows)<5:return None
    weights=[math.exp(-(cutoff-r["date"])/(45*86400)) for r in rows]
    def average(field,subset=None):
        pairs=[(r,w) for r,w in zip(rows,weights) if subset is None or subset(r)]
        return sum(r[field]*w for r,w in pairs)/sum(w for _,w in pairs) if pairs else sum(r[field] for r in rows)/len(rows)
    venue_rows=[r for r in rows if r["home"]==venue]
    recent=rows[-3:]
    result=[average("gf")/3,average("ga")/3,average("win"),average("draw"),
            sum(r["gf"] for r in recent)/len(recent)/3,sum(r["ga"] for r in recent)/len(recent)/3,
            average("gf",lambda r:r["home"]==venue)/3,average("ga",lambda r:r["home"]==venue)/3,
            (average("opponentElo")-1500)/400,min(14,(cutoff-rows[-1]["date"])/86400)/14,
            sum(cutoff-r["date"]<=7*86400 for r in rows)/3,
            sum(cutoff-r["date"]<=14*86400 for r in rows)/5,
            min(len(venue_rows),5)/5,len(rows)/10]
    raw=[sum(r[field] for r in rows)/len(rows) for field in ("gf","ga","win","draw")]
    return result,raw

def build_samples(events, instant):
    rows=defaultdict(list);ratings=defaultdict(lambda:1500.);pending=[];seen=set()
    samples=[];future=[]
    def release(cutoff):
        while pending and pending[0][0] < cutoff:
            _,_,event,opponents=heapq.heappop(pending)
            h,a=team_key(event,"home"),team_key(event,"away")
            hs,aws=event["home"]["score"],event["away"]["score"]
            expectation=1/(1+10**((ratings[a]-ratings[h]-65)/400))
            delta=20*((1 if hs>aws else .5 if hs==aws else 0)-expectation)
            ratings[h]+=delta;ratings[a]-=delta
            for own,opp,gf,ga,home,opp_rating in ((h,a,hs,aws,True,opponents[1]),(a,h,aws,hs,False,opponents[0])):
                rows[own].append({"date":stamp(event["date"]),"gf":gf,"ga":ga,"win":int(gf>ga),"draw":int(gf==ga),"home":home,"opponentElo":opp_rating})
    for index,event in enumerate(sorted(events,key=lambda e:(stamp(e.get("date")),e.get("id","")))):
        if str(event.get("id","")).startswith("bsd:"):continue
        cutoff=stamp(event.get("date"))
        if not math.isfinite(cutoff):continue
        if event.get("done") and cutoff+4*3600>=instant.timestamp():continue
        identity=(team_key(event,"home"),team_key(event,"away"),cutoff)
        if identity in seen:continue
        seen.add(identity)
        release(cutoff)
        h,a=identity[:2]
        summaries=[team_summary(rows[h],cutoff,True),team_summary(rows[a],cutoff,False)]
        vector=old=None
        if all(summaries):
            hv,av=summaries[0][0],summaries[1][0]
            vector=hv+av+[x-y for x,y in zip(hv,av)]+[(ratings[h]-ratings[a])/400]
            hr,ar=summaries[0][1],summaries[1][1]
            old=[1.,(hr[0]-ar[0])/3,(hr[1]-ar[1])/3,hr[2]-ar[2],hr[3]-ar[3],
                 (hr[0]+ar[1])/5,(ar[0]+hr[1])/5,(len(rows[h][-10:])-len(rows[a][-10:]))/10]
        score=[event[s].get("score") for s in ("home","away")]
        if event.get("done") and all(type(v) is int and v>=0 for v in score) and cutoff+4*3600<instant.timestamp():
            if vector is not None:samples.append((vector,old,LABELS[0 if score[0]>score[1] else 1 if score[0]==score[1] else 2],cutoff))
            heapq.heappush(pending,(cutoff+4*3600,index,event,(ratings[h],ratings[a])))
        elif not event.get("done") and not event.get("live") and instant.timestamp()<cutoff<=instant.timestamp()+7*86400 and vector is not None:
            future.append((event,vector))
    return samples,future

def summary(y,p):
    rows=[{"settled":True,"p":dict(zip(LABELS,map(float,row))),"score":[1,0] if label=="home" else [0,0] if label=="draw" else [0,1]} for label,row in zip(y,p)]
    return metrics(rows)

def train(samples):
    x=np.array([r[0] for r in samples]);old=np.array([r[1] for r in samples]);y=np.array([r[2] for r in samples]);dates=np.array([r[3] for r in samples])
    first,second=dates[int(.6*len(dates))],dates[int(.8*len(dates))]
    train_mask=dates+4*3600<first;cal=(dates>=first)&(dates+4*3600<second);test=dates>=second
    if train_mask.sum()<100 or cal.sum()<50 or test.sum()<50:raise ValueError("Insufficient chronological team samples")
    scaler=StandardScaler().fit(x[train_mask])
    classifier=LogisticRegression(C=.1,max_iter=1200).fit(np.clip(scaler.transform(x[train_mask]),-4,4),y[train_mask])
    def raw(values):
        p=classifier.predict_proba(np.clip(scaler.transform(values),-4,4))
        return p[:,[list(classifier.classes_).index(k) for k in LABELS]]
    best=min((loss(y[cal],temperature(raw(x[cal]),t)),t) for t in (.75,1.,1.5,2.,3.))
    weights=fit([(v.tolist(),LABELS.index(label)) for v,label in zip(old[train_mask],y[train_mask])])
    baseline=np.array([legacy_probabilities(weights,v) for v in old[test]])
    candidate=temperature(raw(x[test]),best[1])
    b,c=summary(y[test],baseline),summary(y[test],candidate)
    report={"version":VERSION,"trainingMatches":int(train_mask.sum()),"calibrationMatches":int(cal.sum()),"testMatches":int(test.sum()),
            "features":x.shape[1],"temperature":best[1],"baseline":b,"candidate":c,
            "trainingLastKickoff":float(dates[train_mask].max()),"calibrationFirstKickoff":float(dates[cal].min()),
            "calibrationLastKickoff":float(dates[cal].max()),"testFirstKickoff":float(dates[test].min()),
            "beatsBaseline":c["logLoss"]<b["logLoss"] and c["rate"]>=b["rate"],
            "deployment":"shadow_only_prospective_comparison"}
    return lambda v:temperature(raw(np.asarray(v)),best[1]),report

def main():
    now=datetime.now(timezone.utc)
    data=json.loads(Path("data.json").read_text())
    samples,future=build_samples(data["events"],now)
    model,validation=train(samples)
    predictions={}
    if future:
        for (match,_),p in zip(future,model([v for _,v in future])):
            if stamp(match["date"])>datetime.now(timezone.utc).timestamp():
                predictions[match["id"]]={"kickoff":match["date"],"version":VERSION,"recordedAt":now.isoformat(),"p":dict(zip(LABELS,map(float,p)))}
    Path("team_ml_v2.json").write_text(json.dumps({"generatedAt":now.isoformat(),"version":VERSION,"validation":validation,"predictions":predictions},allow_nan=False,separators=(",",":"))+"\n")
    print(json.dumps(validation),flush=True);print("Team challenger forecasts:",len(predictions))

if __name__=="__main__":main()
