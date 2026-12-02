import json
import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timezone, timedelta
import numpy as np
import mlplus
from forecast_evaluation import record, settle, report, VERSIONS, player_poisson, metrics
from team_ml_v2 import build_samples
from mlplus_probability import ValidatedMLPlus

class ImprovementTests(unittest.TestCase):
    def test_player_units_and_cohort(self):
        one={"id":"1","goals":5,"appearances":10,"minutes":900,"selected":True,"position":"Forward"}
        two=dict(one,goals=10,appearances=20,minutes=1800)
        self.assertAlmostEqual(mlplus.player_vector({"players":[one]})[0],mlplus.player_vector({"players":[two]})[0])
        self.assertIsNone(mlplus.features({"home":.5,"draw":.2,"away":.3},{"knownSeasonGoals":4,"goalCoverage":1},{"knownSeasonGoals":2,"goalCoverage":1}))
        players=[dict(one,id=str(i)) for i in range(11)]
        self.assertIsNotNone(mlplus.features({"home":.5,"draw":.2,"away":.3},{"players":players},{"players":players}))
        self.assertIsNotNone(mlplus.features({"home":.5,"draw":.2,"away":.3},{},{},require_players=False))
        saved_fields=mlplus.EXTRA_FIELDS
        try:
            mlplus.EXTRA_FIELDS=("goalDifference",)
            signed=dict(one,extraStats={"goalDifference":-10})
            offset=2*len(mlplus.PLAYER_FIELDS)
            self.assertEqual(mlplus.player_vector({"players":[signed]})[offset:offset+2],[-1,1])
            missing=dict(one,extraStats={"goalDifference":None})
            self.assertEqual(mlplus.player_vector({"players":[missing]})[offset:offset+2],[0,0])
        finally:
            mlplus.EXTRA_FIELDS=saved_fields
        empty=ValidatedMLPlus([],[],[],split_fractions=(.6,.8))
        np.testing.assert_allclose(empty.predict_proba([[.5,.2,.3]]),[[.5,.2,.3]])
    def test_versioned_freeze_and_no_historical_backfill(self):
        now=datetime.now(timezone.utc);m={"id":"match","date":(now+timedelta(hours=1)).isoformat(),"home":{"score":None},"away":{"score":None}}
        ledger=[];p={"home":.5,"draw":.2,"away":.3}
        record(ledger,"ml","new",m,p,now)
        record(ledger,"ml","new",m,dict(home=.6,draw=.2,away=.2),now+timedelta(minutes=20))
        self.assertEqual(len(ledger[0]["revisions"]),1)
        before=json.dumps(ledger)
        record(ledger,"ml","new",m,p,now+timedelta(hours=2))
        self.assertEqual(json.dumps(ledger),before)
        past=dict(m,date=(now-timedelta(days=1)).isoformat())
        record(ledger,"ml","new",past,p,now)
        self.assertEqual(len(ledger),1)
        finished=dict(m,done=True,home={"score":2},away={"score":0})
        settle(ledger,[finished])
        self.assertEqual(metrics(ledger)["correct"],1)
        frozen=json.dumps(ledger)
        record(ledger,"ml","new",m,p,now)
        self.assertEqual(json.dumps(ledger),frozen)
    def test_versions_and_pairing(self):
        rows=[]
        for model in ("classic","player-poisson"):
            rows.append({"id":"same","model":model,"version":VERSIONS[model],"kickoff":"2026-01-01","settled":True,"p":{"home":.6,"draw":.2,"away":.2},"score":[1,0]})
        rows.append(dict(rows[-1],id="other"))
        output=report(rows,{"mlplus":[{"id":"old","settled":True,"p":{"home":.1,"draw":.2,"away":.7},"score":[1,0]}]},[])
        self.assertEqual(output["comparison"]["player-poisson"]["model"]["total"],1)
        self.assertEqual(output["models"]["mlplus"]["versions"][VERSIONS["mlplus"]]["metrics"]["total"],0)
        self.assertEqual(output["models"]["mlplus"]["overall"]["total"],1)
    def test_team_features_do_not_use_same_kickoff_results(self):
        instant=datetime(2026,12,1,tzinfo=timezone.utc)
        events=[]
        for n in range(8):
            events.append({"id":str(n),"date":(instant-timedelta(days=30-n)).isoformat(),"done":True,"home":{"id":"h","score":1},"away":{"id":"a","score":0}})
        target={"id":"target","date":(instant+timedelta(hours=1)).isoformat(),"home":{"id":"h"},"away":{"id":"a"}}
        _,future=build_samples(events+[target],instant)
        self.assertTrue(future)
        changed=[dict(e,home=dict(e["home"],score=20)) if e["id"]=="7" else e for e in events]
        # A match at the exact target kickoff cannot affect its inputs.
        simultaneous=dict(events[-1],id="simultaneous",date=target["date"],home={"id":"h","score":99})
        _,future2=build_samples(events+[target,simultaneous],instant)
        np.testing.assert_allclose(future[0][1],future2[0][1])
    def test_unknown_player_data_does_not_generate_player_prediction(self):
        m={"league":"tur.1","date":"2026-12-10T12:00:00Z","home":{"id":"h"},"away":{"id":"a"}}
        self.assertIsNone(player_poisson(m,{"lh":1.5,"la":1.2},{"generatedAt":"2026-12-01T00:00:00Z","teams":{}}))

if __name__=="__main__":unittest.main()
