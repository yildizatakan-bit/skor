"""Chronological validation and bounded feature influence for MLPlus."""
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import log_loss

LABELS = ("home", "draw", "away")

def base_probabilities(x):
    p = np.asarray(x, dtype=float)[:, :3]
    if not np.isfinite(p).all() or (p < 0).any() or (p.sum(axis=1) <= 0).any():
        raise ValueError("Invalid base probabilities")
    return p / p.sum(axis=1, keepdims=True)

def temperature(p, value):
    logits = np.log(np.maximum(p, 1e-12)) / value
    logits -= logits.max(axis=1, keepdims=True)
    result = np.exp(logits)
    return result / result.sum(axis=1, keepdims=True)

def loss(y, probabilities):
    # sklearn label order is alphabetical: away, draw, home.
    return float(log_loss(y, probabilities[:, [2, 1, 0]], labels=sorted(LABELS)))

class ValidatedMLPlus:
    classes_ = np.array(LABELS)

    def __init__(self, x, y, kickoffs, split_fractions=(.8,.9)):
        x, y, dates = np.asarray(x, dtype=float), np.asarray(y), np.asarray(kickoffs)
        if not np.isfinite(x).all():
            raise ValueError("Non-finite MLPlus features")
        order = np.argsort(dates, kind="stable")
        x, y, dates = x[order], y[order], dates[order]
        # Split at distinct kickoff times: simultaneous games never straddle
        # training/calibration/test boundaries.
        if len(x)==0:
            self.scaler=StandardScaler()
            self.mask=np.zeros(0,dtype=bool)
            self.weight,self.temp,self.model=0.,1.,None
            self.report={"availableMatches":0,"trainingMatches":0,"calibrationMatches":0,
                         "testMatches":0,"method":"chronological_temperature_blend_v1",
                         "status":"base_fallback_insufficient_validation"}
            return
        first = dates[min(len(dates)-1, int(split_fractions[0]*len(dates)))]
        second = dates[min(len(dates)-1, int(split_fractions[1]*len(dates)))]
        train, calibrate, test = dates+4*3600 < first, (dates >= first) & (dates+4*3600 < second), dates >= second
        self.scaler = StandardScaler()
        self.mask = np.zeros(x.shape[1], dtype=bool)
        self.weight, self.temp, self.model = 0., 1., None
        self.report = {"availableMatches":len(x), "trainingMatches":int(train.sum()),
                       "calibrationMatches":int(calibrate.sum()), "testMatches":int(test.sum()),
                       "method":"chronological_temperature_blend_v1"}
        if train.sum() < 60 or calibrate.sum() < 20 or test.sum() < 20 or len(set(y[train])) < 3:
            self.report["eligibleTrainingMatches"] = self.report["trainingMatches"]
            self.report["trainingMatches"] = 0
            self.report["status"] = "base_fallback_insufficient_validation"
            return
        # Rarely observed columns cannot acquire unstable extrapolation weights.
        self.mask = (np.count_nonzero(x[train], axis=0) >= 20) & (np.std(x[train], axis=0) > 1e-8)
        self.report["supportedFeatures"] = int(self.mask.sum())
        if not self.mask.any():
            self.report["status"] = "base_fallback_no_supported_features"
            return
        z = self.scaler.fit_transform(x[train][:, self.mask])
        self.model = LogisticRegression(C=.03, max_iter=1200)
        self.model.fit(np.clip(z, -3., 3.), y[train])
        raw = self.raw(x[calibrate])
        base = base_probabilities(x[calibrate])
        best = (loss(y[calibrate], base), 0., 1.)
        for temp in (1., 1.5, 2., 3., 5., 8., 12.):
            adjusted = temperature(raw, temp)
            for weight in (.1, .25, .5, .75, 1.):
                score = loss(y[calibrate], (1-weight)*base + weight*adjusted)
                if score < best[0] - 1e-6:
                    best = score, weight, temp
        self.weight, self.temp = best[1:]
        baseline_test = loss(y[test], base_probabilities(x[test]))
        candidate_test = loss(y[test], self.predict_proba(x[test]))
        self.report.update(temperature=self.temp, calibrationWeight=self.weight,
                           calibrationLogLoss=best[0], testBaseLogLoss=baseline_test,
                           testCandidateLogLoss=candidate_test,
                           trainingLastKickoff=float(dates[train].max()),
                           calibrationFirstKickoff=float(dates[calibrate].min()),
                           calibrationLastKickoff=float(dates[calibrate].max()),
                           testFirstKickoff=float(dates[test].min()))
        # The final period is a deployment guard, not a claimed unbiased score
        # for a model selected on that same period.
        if candidate_test > baseline_test:
            self.weight = 0.
            self.report["status"] = "base_fallback_validation_guard"
        else:
            self.report["status"] = "validated_player_blend" if self.weight else "base_fallback_calibration"
        self.report["deployedWeight"] = self.weight

    def raw(self, x):
        z = self.scaler.transform(np.asarray(x)[:, self.mask])
        p = self.model.predict_proba(np.clip(z, -3., 3.))
        return p[:, [list(self.model.classes_).index(k) for k in LABELS]]

    def predict_proba(self, x):
        x = np.asarray(x, dtype=float)
        base = base_probabilities(x)
        if not self.weight or self.model is None:
            return base
        z = self.scaler.transform(x[:, self.mask])
        # Return to the base model for inputs substantially outside training.
        weights = np.where(np.mean(np.abs(z) > 5., axis=1) > .1, 0., self.weight)[:, None]
        result = (1-weights)*base + weights*temperature(self.raw(x), self.temp)
        return result / result.sum(axis=1, keepdims=True)
