import unittest
from period_markets import parse_halves,predict_periods,goal_markets

class PeriodTests(unittest.TestCase):
    def test_source_scores_missing_and_extra_time(self):
        match={'home':{'id':'h'},'away':{'id':'a'}}
        rows=[{'id':ident,'homeAway':side,'score':'3','linescores':[{'displayValue':'1'},{'displayValue':'2'}]} for ident,side in [('h','home'),('a','away')]]
        self.assertEqual(parse_halves({'competitors':rows},match),{'h':[1,2],'a':[1,2]})
        rows[0]['linescores'][0]['displayValue']=None
        self.assertEqual(parse_halves({'competitors':rows},match),{})
        rows[0]['linescores']=[{'value':1},{'value':2},{'value':0}]
        self.assertEqual(parse_halves({'competitors':rows},match),{})

    def test_partitions_and_complements(self):
        for prefix in ('first','second','full'):
            p=goal_markets(1.3,.7,prefix)
            self.assertAlmostEqual(sum(p[prefix+'_'+k] for k in ('home','draw','away')),1)
            for scope in ('home','away','total'):
                self.assertAlmostEqual(sum(p[f'{prefix}_{scope}_goals_{k}'] for k in (0,1,2,3,4,'5plus')),1)
                for line in (5,15,25,35):self.assertAlmostEqual(p[f'{prefix}_{scope}_over_{line}']+p[f'{prefix}_{scope}_under_{line}'],1)
            self.assertTrue(all(0<=x<=1 for x in p.values()))

    def test_verified_history_and_no_future_observations(self):
        events=[];cache={}
        for team,name in [('h','home club'),('a','away club')]:
            for day in range(1,10):
                ident=f'{team}{day}'
                event={'id':ident,'date':f'2026-01-{day:02d}T12:00:00Z','done':True,'home':{'id':team,'name':name},'away':{'id':'o','name':'other club'}}
                events.append(event)
                cache[ident]={'date':event['date'],'observedAt':'2026-01-10T00:00:00Z','halves':{team:[0,2],'o':[1,1]}}
        target={'id':'future','date':'2026-01-12T12:00:00Z','home':{'id':'h','name':'home club'},'away':{'id':'a','name':'away club'}}
        analysis={'ready':True,'lh':2.,'la':1.}
        p,meta=predict_periods(target,events,cache,analysis)
        self.assertIn('first_home',p);self.assertIn('second_away',p)
        self.assertAlmostEqual(meta['firstHomeMean']+meta['secondHomeMean'],2.)
        self.assertNotEqual(p['first_total_over_15'],p['second_total_over_15'])
        for ident in ('h1','h2'):cache[ident]['observedAt']='2026-01-13T00:00:00Z'
        p,_=predict_periods(target,events,cache,analysis)
        self.assertNotIn('first_home',p)
        self.assertIn('full_home_goals_0',p,'Full-match goals do not require half scores')

if __name__=='__main__':unittest.main()
