"""Shared pre-kickoff opponent strength features. Never writes source data."""
from collections import defaultdict, deque
import heapq
import math
from datetime import datetime
from analysis_engine import team_key

ML_VERSION = 'ml-v2-opponent-context'
MLPLUS_VERSION = 'mlplus-v4-opponent-context'
SIDE_FIELDS = ('opponent_elo', 'result_above_expectation', 'strong_opponent_wins',
               'weak_opponent_losses', 'adjusted_goal_difference', 'venue_win_rate',
               'venue_draw_rate', 'venue_goals_for', 'venue_goals_against',
               'venue_result_above_expectation', 'sample_coverage', 'venue_sample_coverage')
FEATURE_NAMES = ('home_elo', 'away_elo', 'elo_difference') + tuple(
    side+'_'+field for side in ('home', 'away') for field in SIDE_FIELDS)

def stamp(value):
    try:
        date = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return date.timestamp() if date.tzinfo else math.inf
    except (ValueError, TypeError, AttributeError):
        return math.inf

def identity(match):
    return str(match.get('id', '')), stamp(match.get('date'))

def bounded(value):
    return max(-2., min(2., value))

def context_features(events):
    """Replay Elo with a four-hour result embargo, retaining historical expectations.

    Every match's opponent strength is captured BEFORE that match. Results of
    simultaneous or still-running games never affect its features. Only ESPN
    events are replayed, preventing BSD copies from counting matches twice.
    """
    ratings = defaultdict(lambda: 1500.)
    history = defaultdict(lambda: deque(maxlen=10))
    pending, output, seen = [], {}, set()
    def release(cutoff):
        while pending and pending[0][0] < cutoff:
            _, index, match, h, a, rh, ra, expected = heapq.heappop(pending)
            hs, aws = match['home']['score'], match['away']['score']
            actual = 1. if hs > aws else .5 if hs == aws else 0.
            delta = 22. * (actual-expected)
            ratings[h] += delta
            ratings[a] -= delta
            for name, opponent_rating, ex, result, gf, ga, home in (
                    (h, ra, expected, actual, hs, aws, True),
                    (a, rh, 1-expected, 1-actual, aws, hs, False)):
                history[name].append(dict(opponent=opponent_rating, expected=ex,
                    result=result, gf=gf, ga=ga, home=home))
    def side_features(name, venue):
        rows = list(history[name])
        venue_rows = [r for r in rows if r['home']==venue]
        def avg(fn, sample=rows):
            return sum(fn(r) for r in sample)/len(sample) if sample else 0.
        return [bounded((avg(lambda r:r['opponent'])-1500)/400) if rows else 0.,
                avg(lambda r:r['result']-r['expected']),
                avg(lambda r:float(r['result']==1 and r['expected']<.5)),
                avg(lambda r:float(r['result']==0 and r['expected']>.5)),
                avg(lambda r:bounded((r['gf']-r['ga'])/3)*(1.5-r['expected'])),
                avg(lambda r:float(r['result']==1), venue_rows),
                avg(lambda r:float(r['result']==.5), venue_rows),
                avg(lambda r:min(2.,r['gf']/3), venue_rows),
                avg(lambda r:min(2.,r['ga']/3), venue_rows),
                avg(lambda r:r['result']-r['expected'], venue_rows),
                len(rows)/10, len(venue_rows)/10]
    for index, match in enumerate(sorted(events, key=lambda m:(stamp(m.get('date')),str(m.get('id',''))))):
        cutoff = stamp(match.get('date'))
        if not math.isfinite(cutoff) or str(match.get('id','')).startswith('bsd:'):
            continue
        h, a = (team_key(match.get(s,{}).get('name')) for s in ('home','away'))
        if not h or not a or h==a:
            continue
        release(cutoff)
        rh, ra = ratings[h], ratings[a]
        output[identity(match)] = [bounded((rh-1500)/400),bounded((ra-1500)/400),
                                  bounded((rh-ra)/400)] + side_features(h,True) + side_features(a,False)
        key = cutoff, h, a
        hs, aws = (match.get(s,{}).get('score') for s in ('home','away'))
        if match.get('done') and type(hs) is int and type(aws) is int and min(hs,aws)>=0 and key not in seen:
            expected = 1/(1+10**(max(-1200,min(1200,ra-rh-55))/400))
            heapq.heappush(pending,(cutoff+4*3600,index,match,h,a,rh,ra,expected))
            seen.add(key)
    return output
