import unittest
import json, os, tempfile
from pathlib import Path
from unittest.mock import patch
from datetime import datetime, timezone, timedelta
import statistical_markets as module
from statistical_markets import parse_boxscore, predict, samples, under_probability
class CountTests(unittest.TestCase):
    def test_named_fields_missing_not_zero_and_provider_ids(self):
        match={"id":"tur.1:1","date":"2026-01-01T12:00:00Z","home":{"id":"h"},"away":{"id":"a"}}
        payload={"header":{"id":"1","competitions":[{"status":{"type":{"completed":True}}}]},"boxscore":{"teams":[
            {"team":{"id":"h"},"statistics":[{"name":"totalShots","displayValue":"10"},{"name":"shotsOnTarget","displayValue":"0"}]},
            {"team":{"id":"a"},"statistics":[{"name":"wonCorners","displayValue":"5"}]}]}}
        row=parse_boxscore(payload,match,"2026-01-02T00:00:00Z")
        self.assertEqual(row["teams"]["h"]["onTarget"],0)
        self.assertIsNone(row["teams"]["h"]["corners"])
        payload["header"]["id"]="2"
        with self.assertRaises(ValueError):parse_boxscore(payload,match,"2026-01-02T00:00:00Z")
    def test_coverage_future_exclusion_and_complements(self):
        events=[];cache={}
        for team in ("h","a"):
            for day in range(1,10):
                ident=f"{team}{day}";date=f"2026-01-{day:02d}T12:00:00Z"
                events.append({"id":ident,"done":True,"date":date,"home":{"id":team},"away":{"id":"other"}})
                cache[ident]={"date":date,"observedAt":"2026-01-10T00:00:00Z","teams":{team:{"shots":12,"onTarget":4,"corners":5},"other":{"shots":10,"onTarget":3,"corners":4}}}
        match={"id":"future","date":"2026-01-11T12:00:00Z","home":{"id":"h"},"away":{"id":"a"}}
        result=predict(match,events,cache)
        self.assertEqual(result["metrics"]["shots"]["homeSamples"],9)
        self.assertAlmostEqual(result["p"]["total_shots_over_215"]+result["p"]["total_shots_under_215"],1)
        self.assertTrue(all(0<=p<=1 for p in result["p"].values()))
        cache["h1"]["observedAt"]="2026-01-12T00:00:00Z"
        self.assertEqual(predict(match,events,cache)["metrics"]["shots"]["homeSamples"],8)
        cache["h2"]["observedAt"]="2026-01-12T00:00:00Z"
        self.assertNotIn("total_shots_over_215",predict(match,events,cache)["p"])
    def test_publication_after_parallel_collection(self):
        now=datetime.now(timezone.utc)
        target={"id":"target","date":(now+timedelta(hours=2)).isoformat(),"league":"tur.1","home":{"id":"h"},"away":{"id":"a"}}
        old={"id":"tur.1:1","date":(now-timedelta(days=2)).isoformat(),"league":"tur.1","done":True,"home":{"id":"h"},"away":{"id":"a"}}
        record={"date":old["date"],"observedAt":now.isoformat(),"teams":{"h":{"shots":10,"onTarget":3,"corners":4},"a":{"shots":8,"onTarget":2,"corners":3}}}
        cwd=os.getcwd()
        with tempfile.TemporaryDirectory() as folder:
            try:
                os.chdir(folder)
                Path("data.json").write_text(json.dumps({"events":[target,old]}))
                original=Path("data.json").read_bytes()
                with patch.object(module,"fetch",return_value=record):
                    module.main()
                self.assertIn(old["id"],json.loads(Path("match_stat_cache.json").read_text())["events"])
                self.assertTrue(Path("statistical_markets.json").exists())
                self.assertEqual(Path("data.json").read_bytes(),original)
            finally:
                os.chdir(cwd)

    def test_count_distribution(self):
        self.assertEqual(under_probability(2.5,0,0),1)
        self.assertGreater(under_probability(10.5,5,5),under_probability(10.5,15,15))
        self.assertTrue(0<under_probability(10.5,10,25)<1)
if __name__=="__main__":
    unittest.main()
