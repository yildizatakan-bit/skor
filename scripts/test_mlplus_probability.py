import unittest
import numpy as np
from mlplus_probability import ValidatedMLPlus, base_probabilities

class ProbabilityTests(unittest.TestCase):
    def test_temporal_separation_and_outlier_fallback(self):
        n=300
        labels=np.array(["home","draw","away"]*(n//3))
        signal=np.tile([0.,1.,2.],n//3)
        x=np.column_stack([np.full(n,.4),np.full(n,.3),np.full(n,.3),signal,np.zeros(n)])
        dates=np.arange(n)*86400.+1700000000
        model=ValidatedMLPlus(x,labels,dates)
        self.assertLess(model.report["trainingLastKickoff"]+4*3600,model.report["calibrationFirstKickoff"])
        self.assertLess(model.report["calibrationLastKickoff"]+4*3600,model.report["testFirstKickoff"])
        self.assertFalse(model.mask[-1])
        predictions=model.predict_proba(x)
        self.assertTrue(np.isfinite(predictions).all())
        np.testing.assert_allclose(predictions.sum(axis=1),1)
        shifted=x[:1].copy();shifted[0,3]=1e12;shifted[0,4]=1e12
        np.testing.assert_allclose(model.predict_proba(shifted),base_probabilities(shifted))

    def test_insufficient_validation_is_explicit(self):
        x=np.tile([.5,.2,.3,0.],(60,1))
        model=ValidatedMLPlus(x,np.array(["home","draw","away"]*20),np.arange(60)*86400.)
        self.assertEqual(model.report["status"],"base_fallback_insufficient_validation")
        np.testing.assert_allclose(model.predict_proba(x),x[:,:3])

if __name__=="__main__":
    unittest.main()
