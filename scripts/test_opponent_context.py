from copy import deepcopy
from datetime import datetime, timedelta, timezone
import unittest
from opponent_context import context_features, identity, FEATURE_NAMES
from train_ml import fit, probabilities, features

START=datetime(2026,1,1,tzinfo=timezone.utc)
def game(index, home, away, hs=1, aws=0, done=True, hour=0):
    return {'id':f'league:{index}:{home}', 'date':(START+timedelta(days=index,hours=hour)).isoformat(),
            'home':{'name':home,'score':hs},'away':{'name':away,'score':aws},'done':done}

class ContextTests(unittest.TestCase):
    def test_strong_wins_and_weak_losses_have_different_weight(self):
        rows=[]
        for i in range(12):
            rows.extend([game(i,'strong club','other strong',3,0),game(i,'weak club','other weak',0,3)])
        rows += [game(13,'target one','strong club'), game(13,'target two','weak club')]
        probes=[game(14,'target one','new club',done=False),game(14,'target two','new club',done=False)]
        context=context_features(rows+probes)
        one,two=[context[identity(m)] for m in probes]
        self.assertEqual(len(one),27)
        self.assertGreater(one[3],two[3])  # Recent opponent's pre-match Elo.
        self.assertGreater(one[4],two[4])  # Actual result minus prior expectation.
        self.assertGreater(one[5],two[5])  # Wins against stronger opposition.
        self.assertNotEqual(one[0],two[0]) # Elo reward differs for identical wins.
        losses=rows[:-2]+[game(13,'target three','strong club',0,1),game(13,'target four','weak club',0,1)]
        probes=[game(14,'target three','new club',done=False),game(14,'target four','new club',done=False)]
        context=context_features(losses+probes)
        strong_loss,weak_loss=[context[identity(m)] for m in probes]
        self.assertGreater(strong_loss[4],weak_loss[4])
        self.assertGreater(weak_loss[6],strong_loss[6])

    def test_future_and_simultaneous_results_do_not_leak(self):
        early=game(1,'first club','second club')
        sibling=game(1,'first club','third club',2,0)
        later=game(2,'first club','fourth club')
        original=context_features([early,sibling,later])
        changed=deepcopy([early,sibling,later]);changed[0]['home']['score']=8
        after=context_features(changed)
        self.assertEqual(original[identity(sibling)],after[identity(sibling)])
        changed=deepcopy([early,sibling,later]);changed[-1]['home']['score']=8
        self.assertEqual(original[identity(early)],context_features(changed)[identity(early)])
        within=game(1,'first club','fifth club',done=False,hour=3)
        self.assertEqual(context_features([early,within])[identity(within)][0],0.)

    def test_ml_base_history_obeys_result_embargo_and_fit_width_is_dynamic(self):
        rows=[game(i,'first club','second club') for i in range(7)]
        probe=game(7,'first club','second club',done=False)
        before=features(probe,rows)
        self.assertIsNotNone(before)
        poison=game(7,'first club','second club',20,0)
        self.assertEqual(before,features(probe,rows+[poison]))
        x=before+context_features(rows+[probe])[identity(probe)]
        weights=fit([(x,0),(x,1),(x,2)],epochs=2)
        self.assertEqual(len(weights[0]),len(x))
        self.assertAlmostEqual(sum(probabilities(weights,x)),1.)

    def test_venue_features_and_duplicate_sources(self):
        rows=[game(1,'first club','second club',3,0)]
        home=game(2,'first club','third club',done=False)
        away=game(2,'third club','first club',done=False)
        base=context_features(rows+[home,away])
        self.assertGreater(base[identity(home)][FEATURE_NAMES.index('home_venue_win_rate')],0)
        self.assertEqual(base[identity(away)][FEATURE_NAMES.index('away_venue_win_rate')],0)
        duplicate=deepcopy(rows[0]);duplicate['id']='bsd:1'
        self.assertEqual(base,context_features(rows+[duplicate,home,away]))

if __name__=='__main__':unittest.main()
