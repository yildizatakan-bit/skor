"""Train MLPlus and publish a separate prospective prediction ledger."""
from opponent_context import context_features, identity, FEATURE_NAMES, MLPLUS_VERSION
import json
import math
import sqlite3
from mlplus_history import load_history, save_history
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen
from zoneinfo import ZoneInfo


LABELS = ("home", "draw", "away")
PLAYER_FIELDS = ("goals", "assists", "appearances", "minutes", "shots",
                 "shotsOnTarget", "interceptions", "tackles", "saves",
                 "yellowCards", "redCards", "age")

EXTRA_FIELDS = ()

def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0

def player_vector(side):
    players = [p for p in side.get("players", []) if p.get("selected", True)]
    values = []
    def summarize(observed):
        known = [v for v in observed if v is not None and math.isfinite(v)]
        values.extend([sum(known)/len(known) if known else 0,
                       len(known)/max(1, len(players))])
    def rate(player, value, basis, signed=False):
        denominator = player.get(basis)
        minimum = 270 if basis == "minutes" else 5
        if not (finite_number(value) or signed and type(value) in (int,float) and math.isfinite(value)) or not finite_number(denominator) or denominator < minimum:
            return None
        return value*(90 if basis == "minutes" else 1)/denominator
    for field in PLAYER_FIELDS:
        observed = []
        for p in players:
            value = p.get(field)
            if field == "age":
                observed.append(value/40 if finite_number(value) else None)
            elif field == "appearances":
                observed.append(math.log1p(value)/5 if finite_number(value) else None)
            elif field == "minutes":
                apps = p.get("appearances")
                observed.append(min(1, value/(90*apps)) if finite_number(value) and finite_number(apps) and apps > 0 else None)
            else:
                observed.append(rate(p, value, "minutes"))
        summarize(observed)
    for field in EXTRA_FIELDS:
        observed=[]
        for p in players:
            value=p.get("extraStats", {}).get(field)
            if not (finite_number(value) or field=="goalDifference" and type(value) in (int,float) and math.isfinite(value)):
                observed.append(None)
            elif field.endswith("Pct"):
                observed.append(value/100 if value>1 else value)
            elif "Rating" in field:
                observed.append(value/10)
            elif field in ("minutes", "appearances", "starts", "subIns", "subOuts", "dnp"):
                apps=p.get("appearances")
                observed.append(value/max(1,apps) if finite_number(apps) else None)
            else:
                observed.append(rate(p,value,"minutes",signed=field=="goalDifference"))
        summarize(observed)
    # Separate per-appearance units provide a consistent fallback when season
    # minutes are absent; never mix these with per-90 values in the same column.
    for field in ("goals", "assists", "shots", "shotsOnTarget", "interceptions", "tackles", "saves"):
        summarize([rate(p,p.get(field),"appearances") for p in players])
    for status in ("injur", "suspend", "out", "doubtful", "questionable"):
        values.append(sum(status in str(p.get("availability", "")).lower() for p in players)/max(1,len(players)))
    values.append(sum(p.get("availability", "unknown") != "unknown" for p in players)/max(1,len(players)))
    def role(player):
        name=str(player.get("position","")).lower()
        if "goal" in name or name in ("g","gk"):return "keeper"
        if "def" in name or name in ("d","df"):return "defense"
        if "mid" in name or name in ("m","mf"):return "midfield"
        if "for" in name or "strik" in name or name in ("f","fw"):return "attack"
        return "unknown"
    for group in ("keeper","defense","midfield","attack"):
        group_players=[p for p in players if role(p)==group]
        values.append(len(group_players)/max(1,len(players)))
        for field in (("saves","goalsConceded") if group=="keeper" else
                      ("tackles","interceptions") if group=="defense" else
                      ("assists","shotAssists") if group=="midfield" else ("goals","shotsOnTarget")):
            known=[rate(p,p.get(field,p.get("extraStats",{}).get(field)),"minutes") for p in group_players]
            known=[v for v in known if v is not None]
            values.extend([sum(known)/len(known) if known else 0,len(known)/max(1,len(group_players))])
    roster=side.get("players",[])
    absent=[p for p in roster if any(word in str(p.get("availability","")).lower() for word in ("injur","suspend","out"))]
    absent_rates=[p["goals"]/p["appearances"] for p in absent if finite_number(p.get("goals")) and finite_number(p.get("appearances")) and p["appearances"]>=5]
    values.extend([len(absent)/max(1,len(roster)),sum(absent_rates),
                   len(absent_rates)/max(1,len(absent))])
    values.extend([min(30,len(players))/30, float(side.get("selection")=="confirmed"),
                   float(side.get("selection")=="minutes")])
    return values

def usable_players(side):
    selected=[p for p in side.get("players",[]) if p.get("selected",True)]
    return len(selected)>=8 and sum(finite_number(p.get("goals")) and finite_number(p.get("appearances")) and p["appearances"]>=5 for p in selected)/len(selected)>=.7




def read(path):
    return json.loads(Path(path).read_text())


def stamp(value):
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except (AttributeError, ValueError):
        return math.inf


def features(p, home, away, require_players=True):
    if not all(finite_number(p.get(k)) and p[k]<=1 for k in LABELS) or sum(p[k] for k in LABELS)<=0:
        return None
    if require_players and not all(usable_players(side) for side in (home,away)):
        return None
    rates=[]
    coverage=[]
    for side in (home,away):
        players=[p for p in side.get("players",[]) if p.get("selected",True)]
        known=[p["goals"]/p["appearances"] for p in players if finite_number(p.get("goals")) and finite_number(p.get("appearances")) and p["appearances"]>=5]
        rates.append(sum(known)/len(known) if known else 0)
        coverage.append(len(known)/max(1,len(players)))
    h,a=rates
    return [p[k] for k in LABELS]+[(h-a)/(1+h+a),coverage[0]-coverage[1]]+player_vector(home)+player_vector(away)



def starting_ids(match):
    event = str(match["id"]).rsplit(":", 1)[-1]
    if not event.isdecimal():
        return {}
    url = f'https://site.api.espn.com/apis/site/v2/sports/soccer/{match["league"]}/summary?event={event}'
    try:
        with urlopen(url, timeout=6) as response:
            payload = json.load(response)
        status = payload["header"]["competitions"][0]["status"]["type"]["state"]
        if status != "pre":
            return {}
        return {str(row["team"]["id"]): {str(p["athlete"]["id"]) for p in row.get("roster", [])
                                          if p.get("starter") is True}
                for row in payload.get("rosters", [])}
    except (OSError, ValueError, KeyError, IndexError, TypeError) as exc:
        print(f"Lineup unavailable for {event}: {exc}")
        return {}


def squad(team, minutes, starters, kickoff):
    players = [p for p in team.get("players", []) if stamp(p.get("rosterAsOf")) < kickoff]
    XI = [p for p in players if str(p["id"]) in starters] if len(starters) == 11 else []
    confirmed = len(XI) == 11
    minutes = {**minutes, **{str(p["id"]): p["extraStats"]["minutes"] for p in players
                            if type(p.get("extraStats", {}).get("minutes")) in (int, float)
                            and stamp(p.get("extraStatsAsOf")) < kickoff}}
    ranked = [p for p in players if minutes.get(str(p["id"]), 0) > 0
              and not any(word in str(p.get("availability", "")).lower() for word in ("injur", "suspend", "out"))]
    if not confirmed:
        XI = sorted(ranked, key=lambda p: (-minutes[str(p["id"])], str(p["id"])))[:11]
    selected = XI if len(XI) == 11 else players
    known = [p for p in selected if isinstance(p.get("goals"), (int, float))
             and stamp(p.get("seasonStatsAsOf")) < kickoff]
    # Use mean goals per observed player scaled to roster size to retain
    # the units of the historical roster feature used during training.
    captured_players = []
    for player in players:
        entry = dict(player)
        entry["selected"] = player in selected
        entry["minutes"] = player.get("extraStats", {}).get("minutes", minutes.get(str(player["id"])))
        if stamp(player.get("seasonStatsAsOf")) >= kickoff:
            for field in PLAYER_FIELDS:
                if field not in ("age", "minutes"):
                    entry[field] = None
        if stamp(player.get("extraStatsAsOf")) >= kickoff:
            entry["extraStats"] = {}
            entry["minutes"] = minutes.get(str(player["id"]))
        captured_players.append(entry)
    return {"players": captured_players, "goalCoverage": len(known)/max(1, len(selected)),
            "knownSeasonGoals": sum(p["goals"] for p in known)*len(players)/max(1,len(known)),
            "selection": "confirmed" if confirmed else "minutes" if len(XI)==11 else "roster"}


def scorer_predictions(sides):
    """Season-rate Poisson estimates conditional on selected lineup/minutes.

    This is a separate scoring estimator, not the MLPlus 1X2 classifier.
    Unknown participation is never presented as a zero scoring chance.
    """
    result = {}
    for side_name, side in zip(("home", "away"), sides):
        rows = []
        for player in side.get("players", []):
            goals, apps, minutes = (player.get(k) for k in ("goals", "appearances", "minutes"))
            valid = lambda v: type(v) in (int, float) and math.isfinite(v) and v >= 0
            selected = player.get("selected", True)
            unavailable = any(word in str(player.get("availability", "")).lower()
                              for word in ("injur", "suspend", "out"))
            rate = goals/apps if valid(goals) and valid(apps) and apps > 0 else None
            expected = min(90., minutes/apps) if valid(minutes) and valid(apps) and apps > 0 and minutes > 0 else None
            per90 = 90*goals/minutes if valid(goals) and valid(minutes) and minutes > 0 else None
            # Prefer observed season minutes, otherwise use goals/appearance.
            lam = per90*expected/90 if per90 is not None and expected is not None else rate
            probability = -math.expm1(-lam) if selected and not unavailable and lam is not None else None
            rows.append({"id": player["id"], "name": player.get("name", player["id"]),
                         "seasonYear": player.get("seasonYear"),
                         "seasonFallback": player.get("seasonFallback", False),
                         "goals": goals if valid(goals) else None,
                         "appearances": apps if valid(apps) else None,
                         "minutes": minutes if valid(minutes) else None,
                         "goalsPer90": per90, "goalsPerAppearance": rate,
                         "expectedMinutes": expected, "probability": probability,
                         "selected": selected, "availability": player.get("availability", "unknown"),
                         "statsAsOf": player.get("seasonStatsAsOf"),
                         "selection": side.get("selection", "roster")})
        result[side_name] = sorted(rows, key=lambda row: (
            row["probability"] is None, -(row["probability"] or 0), str(row["name"])))
    return {"method": "season_rate_poisson_v1", "conditionalOnSelection": True,
            "teams": result}


def main():
    from player_db_storage import restore
    restore(Path("player-source"))
    from mlplus_probability import ValidatedMLPlus
    global EXTRA_FIELDS
    data, ml = read("data.json"), read("ml_predictions.json")
    ledger = read("player-source/player_signal_history.json")
    feed = read("player-source/player_team_features.json")
    contexts=context_features(data["events"])
    events_by_id={m["id"]:m for m in data["events"]}
    player_history = load_history()
    ledger["snapshots"] = player_history + ledger["snapshots"]
    # Stable schema includes every provider numeric field observed in saved
    # pre-match records or the current feed. Missing historical fields retain
    # zero coverage; current values are never backfilled into past matches.
    sides = [side for row in ledger["snapshots"] for side in (row["home"], row["away"])]
    sides.extend(feed["teams"].values())
    EXTRA_FIELDS = tuple(sorted({key for side in sides for player in side.get("players", [])
                                for key, value in player.get("extraStats", {}).items()
                                if type(value) in (int, float) and math.isfinite(value)
                                and key not in ("timeStarted", "timeEnded")}))
    outcomes = {x["matchId"]: x["outcome"] for x in ledger["settlements"]}
    models = {x["matchId"]: x for x in ledger.get("modelSnapshots",[]) if x["model"] == "ml"}
    rows = {}
    for row in ledger["snapshots"]:
        key = row["matchId"]
        cutoff = stamp(row["kickoff"])
        if not stamp(row["playerFeedGeneratedAt"]) <= stamp(row["frozenAt"]) < cutoff:
            continue
        p = row.get("probabilities", {}).get("ml") or {}
        saved = models.get(key, {})
        if not p and stamp(saved.get("sourceRecordedAt")) <= stamp(saved.get("frozenAt")) < cutoff:
            p = saved["p"]
        event=events_by_id.get(key)
        context=contexts.get(identity(event)) if event and stamp(event['date'])==cutoff else None
        x = features(p, row["home"], row["away"])
        x=x+context if x is not None and context is not None else None
        if x and outcomes.get(key) in LABELS:
            previous_row = rows.get(key)
            frozen = stamp(row["frozenAt"])
            if previous_row is None or frozen > previous_row[3]:
                rows[key] = (x, outcomes[key], cutoff, frozen)
    if rows:
        x, y, kickoffs, _ = zip(*rows.values())
    else:
        x, y, kickoffs = [], [], []
    model = ValidatedMLPlus(x, y, kickoffs, split_fractions=(.6,.8))
    model.report["cohort"] = "observed_player_rows_only"
    model.report["version"] = MLPLUS_VERSION
    model.report["contextFeatures"] = list(FEATURE_NAMES)
    path = Path("mlplus_predictions.json")
    previous = read(path) if path.exists() else {}
    predictions = previous.get("predictions", {})
    now = datetime.now(timezone.utc)
    local = ZoneInfo("Europe/Istanbul")
    minutes = {}
    if Path("player-source/player_data.sqlite3").exists():
        with sqlite3.connect("file:player-source/player_data.sqlite3?mode=ro", uri=True) as db:
            for league, team, player, played, observed in db.execute(
                    "SELECT league,team_id,player_id,minutes,fetched_at FROM players WHERE minutes > 0"):
                if stamp(observed) <= now.timestamp():
                    minutes.setdefault(f"{league}:{team}", {})[str(player)] = played
    saved_squads = {}
    for row in player_history:
        if stamp(row.get("playerFeedGeneratedAt")) <= stamp(row.get("frozenAt")) < stamp(row.get("kickoff")):
            prev = saved_squads.get(row["matchId"])
            if not prev or stamp(row["frozenAt"]) > stamp(prev["frozenAt"]):
                saved_squads[row["matchId"]] = row
    for m in data["events"]:
        cutoff = stamp(m["date"])
        if not now.timestamp() < cutoff <= now.timestamp()+7*86400 or m.get("done") or m.get("live"):
            continue
        if not stamp(feed.get("generatedAt")) <= now.timestamp() or not stamp(ml.get("generatedAt")) <= now.timestamp():
            continue
        today = datetime.fromtimestamp(cutoff,local).date() == now.astimezone(local).date()
        lineup = starting_ids(m) if today else {}
        sides = []
        for side in ("home","away"):
            ident = str(m[side]["id"])
            team_key = f'{m["league"]}:{ident}'
            sides.append(squad(feed["teams"].get(team_key,{}), minutes.get(team_key,{}),
                               lineup.get(ident,set()), cutoff))
        saved = saved_squads.get(m["id"], {})
        if saved.get("kickoff") == m["date"]:
            for index, side in enumerate(("home", "away")):
                if saved[side].get("selection") == "confirmed" and sides[index]["selection"] != "confirmed":
                    sides[index] = saved[side]
        p = ml["predictions"].get(m["id"],{})
        vector = features(p.get("p",p),*sides,require_players=False)
        context=contexts.get(identity(m))
        vector=vector+context if vector is not None and context is not None else None
        captured = datetime.now(timezone.utc)
        if vector is None or captured.timestamp() >= cutoff:
            continue
        player_history.append({"matchId":m["id"], "kickoff":m["date"],
                               "frozenAt":captured.isoformat(),
                               "playerFeedGeneratedAt":feed["generatedAt"],
                               "probabilities":{"ml":p.get("p",p)},
                               "home":sides[0], "away":sides[1]})
        old = predictions.get(m["id"],{})
        selection = [s["selection"] for s in sides]
        probabilities = dict(zip(model.classes_, map(float,model.predict_proba([vector])[0])))
        predictions[m["id"]] = {"p": probabilities, "kickoff":m["date"],
                                "recordedAt":captured.isoformat(), "selection":selection,
                                "probabilityMethod":model.report["status"],
                                "version":MLPLUS_VERSION,
                                "scorers":scorer_predictions(sides)}
    save_history(player_history)
    history = {r["id"]:r for r in previous.get("history",[])}
    for m in data["events"]:
        p = predictions.get(m["id"])
        if not p or not m.get("done") or p["kickoff"] != m["date"]:
            continue
        score = [m[s].get("score") for s in ("home","away")]
        if all(type(v) is int for v in score):
            history.setdefault(m["id"], {"id":m["id"],"p":p["p"],"settled":True,"score":score,
                                        "kickoff":p["kickoff"],"recordedAt":p["recordedAt"],
                                        "version":p.get("version","legacy-unversioned"),
                                        "probabilityMethod":p.get("probabilityMethod")})
            del predictions[m["id"]]
    path.write_text(json.dumps({"trainingMatches":model.report["trainingMatches"],"availableTrainingMatches":len(rows),"extraPlayerFields":list(EXTRA_FIELDS),"inputFeatures":len(x[0]) if len(x) else 5+2*len(player_vector({}))+len(FEATURE_NAMES),"validation":model.report,"generatedAt":now.isoformat(),
                               "predictions":predictions,"history":list(history.values())},
                              allow_nan=False,separators=(",",":"))+"\n")


if __name__ == "__main__":
    main()

