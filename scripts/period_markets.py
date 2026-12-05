"""Prospective half and exact-goal markets from verified regulation scores."""
import math
from analysis_engine import same_team
from datetime import datetime

def timestamp(value):
    try:return datetime.fromisoformat(value.replace("Z","+00:00")).timestamp()
    except (ValueError,TypeError,AttributeError):return math.inf

MIN_SAMPLE=8

def integer(value):
    if isinstance(value,bool):return None
    try:
        x=float(value)
        return int(x) if math.isfinite(x) and x.is_integer() and 0<=x<=30 else None
    except (TypeError,ValueError):return None

def parse_halves(competition,match):
    result={}
    for side in ('home','away'):
        row=next((r for r in competition.get('competitors',[]) if r.get('homeAway')==side),{})
        if str(row.get('id'))!=str(match[side]['id']):return {}
        lines=row.get('linescores',[])
        # Extra time and penalties are excluded, not confused with the second half.
        if len(lines)!=2:return {}
        values=[integer(r.get('value',r.get('displayValue'))) for r in lines]
        if any(v is None for v in values) or sum(values)!=integer(row.get('score')):return {}
        result[str(row['id'])]=values
    return result

def samples(team,cutoff,events,cache):
    found=[];seen=set()
    for event in sorted(events,key=lambda e:timestamp(e.get('date')),reverse=True):
        if not event.get('done') or event['id'].startswith('bsd:') or timestamp(event.get('date'))+4*3600>=cutoff:continue
        side=next((s for s in ('home','away') if same_team(event.get(s,{}),team)),None)
        if not side:continue
        row=cache.get(event['id'],{})
        if row.get('date')!=event['date'] or timestamp(row.get('observedAt'))>=cutoff:continue
        own=row.get('halves',{}).get(str(event[side]['id']))
        other=row.get('halves',{}).get(str(event['away' if side=='home' else 'home']['id']))
        key=(event['date'],event['home'].get('name'),event['away'].get('name'))
        if key in seen or not own or not other:continue
        seen.add(key);found.append((own,other,event['id']))
        if len(found)==10:break
    return found

def exact(mu,limit):
    p=[math.exp(-mu)]
    for k in range(1,limit):p.append(p[-1]*mu/k)
    return p+[max(0.,1-sum(p))]

def goal_markets(home,away,prefix):
    p={}
    for scope,mu in (('home',home),('away',away),('total',home+away)):
        for k,value in enumerate(exact(mu,5)):
            p[f'{prefix}_{scope}_goals_{k if k<5 else "5plus"}']=value
        for line in (.5,1.5,2.5,3.5):
            under=sum(math.exp(-mu)*mu**k/math.factorial(k) for k in range(int(line)+1))
            p[f'{prefix}_{scope}_under_{int(10*line)}']=under
            p[f'{prefix}_{scope}_over_{int(10*line)}']=1-under
    p.update({f'{prefix}_home':0.,f'{prefix}_draw':0.,f'{prefix}_away':0.})
    hp=exact(home,25)[:-1];ap=exact(away,25)[:-1]
    mass=sum(hp)*sum(ap)
    for h,x in enumerate(hp):
        for a,y in enumerate(ap):p[f'{prefix}_{"home" if h>a else "draw" if h==a else "away"}']+=x*y/mass
    return p

def predict_periods(match,events,cache,analysis):
    home,away=analysis.get('lh'),analysis.get('la')
    if not analysis.get('ready') or any(type(v) not in (int,float) or not math.isfinite(v) or not 0<=v<=6 for v in (home,away)):
        return {},{}
    p=goal_markets(home,away,'full')
    cutoff=timestamp(match['date'])
    h=samples(match['home'],cutoff,events,cache);a=samples(match['away'],cutoff,events,cache)
    meta={'homeSamples':len(h),'awaySamples':len(a),'minimumSamples':MIN_SAMPLE,'method':'verified_half_share_poisson_v1'}
    if min(len(h),len(a))<MIN_SAMPLE:return p,meta
    # Attack of one side and goals allowed by the other determine the split.
    # Beta(1,1) shrinkage avoids 0/100% splits from limited observations.
    def share(own,opponent):
        scores=[r[0] for r in own]+[r[1] for r in opponent]
        return (1+sum(x[0] for x in scores))/(2+sum(sum(x) for x in scores))
    hs,aws=share(h,a),share(a,h)
    p.update(goal_markets(home*hs,away*aws,'first'))
    p.update(goal_markets(home*(1-hs),away*(1-aws),'second'))
    meta.update(homeFirstShare=hs,awayFirstShare=aws,homeMatchIds=[r[2] for r in h],awayMatchIds=[r[2] for r in a],
                firstHomeMean=home*hs,firstAwayMean=away*aws,secondHomeMean=home*(1-hs),secondAwayMean=away*(1-aws))
    return p,meta
