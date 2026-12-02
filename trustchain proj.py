#!/usr/bin/env python3
"""
TrustChain AI - a self-auditing AI decision engine.

Pipeline for every decision (all of it is written to a tamper-evident audit trail):

    evidence -> provenance -> conflict detection -> reasoning path -> uncertainty
             -> policy constraints -> decision -> (later) outcome -> error attribution
             -> learning (source reliability, model weights, confidence calibration)

Domain used for the reference implementation: small-business loan approval.
The engine core (evidence graph, uncertainty, audit log, feedback loop, attribution)
is domain-agnostic: swap FEATURES / SIGNALS / POLICIES to target another domain.

Pure standard library. Python 3.9+.

    python "trustchain proj.py" demo        # full walkthrough: one audited case + learning simulation
    python "trustchain proj.py" simulate    # simulation only  (--n 800 --seed 7)
    python "trustchain proj.py" verify FILE # verify a saved audit-log's hash chain
    python "trustchain proj.py" selftest    # unit tests
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import math
import os
import random
import sys
import tempfile
import unittest
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

TRACE_SCHEMA = "trustchain.trace/1.0"

# =============================================================================
# 0. Utilities
# =============================================================================


def sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def logit(p: float) -> float:
    p = min(max(p, 1e-9), 1 - 1e-9)
    return math.log(p / (1 - p))


def clip(x: float, lo: float = -1.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


def canon(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str)


def sha256(obj: Any) -> str:
    return hashlib.sha256(canon(obj).encode("utf-8")).hexdigest()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def r4(x: float) -> float:
    return round(float(x), 4)


# =============================================================================
# 1. Domain definition: features, signal functions, defaults
# =============================================================================


@dataclass(frozen=True)
class FeatureSpec:
    name: str
    kind: str = "numeric"            # numeric | bool
    tol: float = 0.0                 # disagreement tolerated before it counts as a conflict
    mode: str = "abs"                # abs | rel  (how tol is interpreted)
    required: bool = False           # must be present for an automatic decision
    conservative: Optional[bool] = None  # bool fields: value adopted on disagreement (fail-safe)
    description: str = ""


SPECS: Dict[str, FeatureSpec] = {s.name: s for s in [
    FeatureSpec("credit_score", tol=40, required=True, description="Credit score (300-850)"),
    FeatureSpec("debt_ratio", tol=0.08, required=True, description="Debt-to-income ratio"),
    FeatureSpec("income_monthly", tol=0.20, mode="rel", required=True, description="Monthly income"),
    FeatureSpec("employment_years", tol=1.0, description="Years in current employment/business"),
    FeatureSpec("prior_defaults", tol=0.5, description="Number of prior defaults"),
    FeatureSpec("requested_amount", tol=0.01, mode="rel", required=True, description="Loan amount"),
    FeatureSpec("collateral_value", tol=0.20, mode="rel", description="Collateral value"),
    FeatureSpec("identity_verified", kind="bool", required=True, conservative=False,
                description="KYC identity verified"),
    FeatureSpec("sanctions_hit", kind="bool", required=True, conservative=True,
                description="Sanctions / watch-list hit"),
]}

# features that feed the statistical model (collateral_ratio is derived)
MODEL_FEATURES = ["credit_score", "debt_ratio", "income_monthly",
                  "employment_years", "prior_defaults", "collateral_ratio"]

# map raw value -> normalised "signal" in [-1, 1]  (+ = good credit)
SIGNALS = {
    "credit_score": lambda v: clip((v - 660.0) / 120.0),
    "debt_ratio": lambda v: clip((0.36 - v) / 0.22),
    "income_monthly": lambda v: math.tanh(math.log(max(v, 1.0) / 4500.0)),
    "employment_years": lambda v: math.tanh((v - 2.5) / 3.0),
    "prior_defaults": lambda v: -clip(v / 1.5, 0.0, 1.0),
    "collateral_ratio": lambda v: math.tanh(v - 0.5),
}

PRIOR_WEIGHTS = {"credit_score": 1.6, "debt_ratio": 1.3, "income_monthly": 1.0,
                 "employment_years": 0.7, "prior_defaults": 1.5, "collateral_ratio": 0.8}
PRIOR_BIAS = 0.6

DEFAULT_SOURCE_PRIORS = {
    "credit_bureau": 0.92, "bank_statements": 0.88, "kyc_provider": 0.95,
    "applicant_self_report": 0.62, "third_party_scorer": 0.78,
}


@dataclass
class Config:
    approve_thr: float = 0.62        # auto-approve needs p(good) >= this ...
    p_lo_floor: float = 0.50         # ... AND the pessimistic bound >= this
    deny_thr: float = 0.38           # auto-deny when p(good) <= this
    z_interval: float = 1.2816       # 80% interval on the logit scale
    halflife_days: float = 90.0      # evidence freshness half-life
    default_reliability: float = 0.5
    missing_var: float = 0.35        # prior signal variance for a missing feature
    max_amount_auto: float = 250_000.0
    critical_conflict: float = 0.6
    lr_weights: float = 0.10
    lr_calib: float = 0.015
    l2_to_prior: float = 0.0005
    attribution_trigger: float = 0.6  # attribute even a "right" decision if |y-p| exceeds this

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Config":
        valid = {f.name for f in cls.__dataclass_fields__.values()}
        return cls(**{k: v for k, v in d.items() if k in valid})


# =============================================================================
# 2. Source registry (provenance-aware, learnable reliability)
# =============================================================================


class SourceRegistry:
    """Beta(alpha, beta) belief over each source's reliability; updated from outcomes."""

    def __init__(self, priors: Optional[Dict[str, float]] = None, strength: float = 6.0):
        self.strength = strength
        self.ab: Dict[str, List[float]] = {}
        for s, r in (priors or DEFAULT_SOURCE_PRIORS).items():
            self.ab[s] = [r * strength, (1 - r) * strength]

    def ensure(self, source: str, prior: float = 0.5) -> None:
        if source not in self.ab:
            self.ab[source] = [prior * 2.0, (1 - prior) * 2.0]

    def reliability(self, source: str) -> float:
        a, b = self.ab.get(source, [1.0, 1.0])
        return a / (a + b)

    def update(self, source: str, success: float, failure: float) -> None:
        self.ensure(source)
        self.ab[source][0] += success
        self.ab[source][1] += failure

    def update_logit(self, source: str, delta_logit: float, lo: float = 0.35, hi: float = 0.96) -> None:
        """Shift reliability in log-odds space so zero-mean outcome noise cancels in expectation."""
        self.ensure(source)
        a, b = self.ab[source]
        total = max(a + b, self.strength)
        r_new = clip(sigmoid(logit(a / (a + b)) + delta_logit), lo, hi)
        self.ab[source][0] = r_new * total
        self.ab[source][1] = (1.0 - r_new) * total

    def snapshot(self) -> Dict[str, float]:
        return {s: r4(self.reliability(s)) for s in self.ab}

    def to_dict(self) -> Dict[str, Any]:
        return {"strength": self.strength, "ab": self.ab}

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "SourceRegistry":
        r = cls({}, d["strength"])
        r.ab = {k: list(v) for k, v in d["ab"].items()}
        return r


# =============================================================================
# 3. Evidence graph (provenance + support/contradiction structure)
# =============================================================================


class EvidenceGraph:
    NODE_TYPES = ("SOURCE", "OBSERVATION", "FEATURE", "POLICY", "MISSING", "DECISION", "OUTCOME")

    def __init__(self) -> None:
        self.nodes: Dict[str, Dict[str, Any]] = {}
        self.edges: List[Dict[str, Any]] = []

    def add_node(self, nid: str, ntype: str, **attrs: Any) -> None:
        if nid not in self.nodes:
            self.nodes[nid] = {"id": nid, "type": ntype, **attrs}

    def add_edge(self, src: str, dst: str, rel: str, **attrs: Any) -> None:
        self.edges.append({"from": src, "to": dst, "rel": rel, **attrs})

    def to_dict(self) -> Dict[str, Any]:
        return {"nodes": list(self.nodes.values()), "edges": self.edges}

    def upstream(self, nid: str) -> List[str]:
        """Every node that (transitively) feeds `nid` -- i.e. its directional provenance lineage."""
        incoming_lineage = {
            "RESOLVES_INTO", "DERIVED_FROM", "SUPPORTS", "CONTRADICTS",
            "CONSTRAINS", "MISSING_FOR", "RESULTED_IN",
        }
        outgoing_lineage = {"PROVIDED_BY"}
        seen, stack = set(), [nid]
        while stack:
            cur = stack.pop()
            for e in self.edges:
                nxt = None
                if e["to"] == cur and e["rel"] in incoming_lineage:
                    nxt = e["from"]
                elif e["from"] == cur and e["rel"] in outgoing_lineage:
                    nxt = e["to"]
                if nxt and nxt not in seen and nxt != nid:
                    seen.add(nxt)
                    stack.append(nxt)
        return sorted(seen)

    def to_mermaid(self) -> str:
        def mid(x: str) -> str:
            return "".join(c if c.isalnum() else "_" for c in x)
        shape = {"SOURCE": ("[(", ")]"), "OBSERVATION": ("(", ")"), "FEATURE": ("[", "]"),
                 "POLICY": ("{{", "}}"), "MISSING": ("[/", "/]"), "DECISION": ("([", "])"),
                 "OUTCOME": ("([", "])")}
        lines = ["graph LR"]
        for n in self.nodes.values():
            o, c = shape.get(n["type"], ("[", "]"))
            label = n.get("label", n["id"]).replace('"', "'")
            lines.append(f'  {mid(n["id"])}{o}"{label}"{c}')
        arrow = {"SUPPORTS": "==>", "CONTRADICTS": "-.->", "CONFLICTS_WITH": "-.-",
                 "CONSTRAINS": "==>", "MISSING_FOR": "-.->", "RESULTED_IN": "==>",
                 "BLAMED_FOR": "-.->"}
        for e in self.edges:
            a = arrow.get(e["rel"], "-->")
            lines.append(f'  {mid(e["from"])} {a}|{e["rel"]}| {mid(e["to"])}')
        return "\n".join(lines)


# =============================================================================
# 4. Pure evaluation core (deterministic -> replayable & counterfactual-able)
# =============================================================================


def _noisy_or(xs: List[float], cap: float = 0.97) -> float:
    p = 1.0
    for x in xs:
        p *= (1.0 - x)
    return min(cap, 1.0 - p)


def _resolve(feature: str, obs: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
    spec = SPECS[feature]
    # Aggregate per-source first so duplicate observations from one source do not
    # falsely inflate reliability via independent corroboration.
    per_source: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for o in obs:
        per_source[o["source"]].append(o)
    distinct_effs = [max(o["eff_reliability"] for o in lst) for lst in per_source.values()]
    effs = [o["eff_reliability"] for o in obs]
    base = {"feature": feature, "sources": sorted(per_source.keys()),
            "obs_ids": [o["obs_id"] for o in obs]}
    conflict = None

    if spec.kind == "bool":
        vals = {bool(o["value"]) for o in obs}
        if len(vals) == 1:
            value, sev = vals.pop(), 0.0
            rel = _noisy_or(distinct_effs) if len(distinct_effs) > 1 else distinct_effs[0]
            method = "corroborated_agreement" if len(distinct_effs) > 1 else "single_source"
        else:
            value, sev = bool(spec.conservative), 1.0
            rel = sum(distinct_effs) / len(distinct_effs)
            method = "conservative_value_on_disagreement"
            conflict = {"type": "SOURCE_DISAGREEMENT", "feature": feature, "severity": 1.0,
                        "observations": [{"obs_id": o["obs_id"], "source": o["source"], "value": bool(o["value"]),
                                          "eff_reliability": r4(o["eff_reliability"])} for o in obs],
                        "resolution": method, "resolved_value": value}
    else:
        xs = [float(o["value"]) for o in obs]
        tw = sum(effs) or 1e-9
        mean = sum(w * x for w, x in zip(effs, xs)) / tw
        spread = max(xs) - min(xs)
        ref_mag = max([abs(x) for x in xs] + [1e-9])
        scale = spec.tol if spec.mode == "abs" else spec.tol * ref_mag
        sev = 0.0 if (len(xs) == 1 or spread <= scale) else min(1.0, (spread - scale) / (2 * scale))
        value = mean
        if sev > 0:
            rel = sum(distinct_effs) / len(distinct_effs)
            method = "reliability_weighted_mean_with_conflict"
            conflict = {"type": "SOURCE_DISAGREEMENT", "feature": feature, "severity": r4(sev),
                        "spread": r4(spread),
                        "observations": [{"obs_id": o["obs_id"], "source": o["source"], "value": o["value"],
                                          "eff_reliability": r4(o["eff_reliability"])} for o in obs],
                        "resolution": method, "resolved_value": r4(value)}
        else:
            rel = _noisy_or(distinct_effs) if len(distinct_effs) > 1 else distinct_effs[0]
            method = "corroborated_mean" if len(distinct_effs) > 1 else "single_source"
    rel *= (1.0 - 0.5 * sev)
    base.update({"value": value, "reliability": rel, "conflict_severity": sev, "method": method})
    return base, conflict


def _policy_eval(res: Dict[str, Dict[str, Any]], cfg: Config) -> List[Dict[str, Any]]:
    def val(f):
        return res[f]["value"] if f in res else None

    out = []

    def add(pid, name, effect, triggered, detail, blocks_deny=False):
        out.append({"policy_id": pid, "name": name, "effect": effect,
                    "triggered": bool(triggered), "blocks_deny": blocks_deny, "detail": detail})

    sanc = val("sanctions_hit")
    add("P-001", "SANCTIONS_BLOCK", "DENY", sanc is True, f"sanctions_hit={sanc}")
    add("P-002", "SCREENING_REQUIRED", "ESCALATE", sanc is None, "sanctions screening result absent", blocks_deny=True)
    ident = val("identity_verified")
    add("P-003", "IDENTITY_REQUIRED", "ESCALATE", ident is not True, f"identity_verified={ident}", blocks_deny=True)
    amt = val("requested_amount")
    add("P-004", "AMOUNT_LIMIT", "ESCALATE", amt is not None and amt > cfg.max_amount_auto,
        f"requested_amount={amt} limit={cfg.max_amount_auto:.0f}", blocks_deny=False)
    pdv = val("prior_defaults")
    add("P-005", "REPEAT_DEFAULTER", "DENY", pdv is not None and pdv >= 1.5, f"prior_defaults={pdv}")
    crit = [f for f in SPECS if f in res and res[f]["conflict_severity"] >= cfg.critical_conflict]
    add("P-006", "CRITICAL_CONFLICT_GATE", "ESCALATE", bool(crit), f"critical conflicts on {crit}", blocks_deny=True)
    miss_req = [f for f, s in SPECS.items()
                if s.required and f not in res and f not in ("sanctions_hit", "identity_verified")]
    add("P-007", "DATA_SUFFICIENCY", "ESCALATE", len(miss_req) >= 1, f"missing required={miss_req}", blocks_deny=True)
    return out


def _validate_observations(observations: List[Dict[str, Any]]) -> None:
    if not isinstance(observations, list):
        raise ValueError("observations must be a list of dicts")
    for idx, o in enumerate(observations):
        if not isinstance(o, dict):
            raise ValueError(f"observation[{idx}] must be a dict")
        for req_key in ("feature", "value", "source"):
            if req_key not in o:
                raise ValueError(f"observation[{idx}] missing required key {req_key!r}")
        if not isinstance(o["feature"], str) or not o["feature"].strip():
            raise ValueError(f"observation[{idx}].feature must be a non-empty string")
        if not isinstance(o["source"], str) or not o["source"].strip():
            raise ValueError(f"observation[{idx}].source must be a non-empty string")
        age = o.get("age_days", 0.0)
        if isinstance(age, bool) or not isinstance(age, (int, float)) or not math.isfinite(age) or age < 0:
            raise ValueError(f"observation[{idx}].age_days must be a finite number >= 0")
        spec = SPECS.get(o["feature"])
        if spec is None:
            continue
        val = o["value"]
        if spec.kind == "bool":
            if not isinstance(val, bool):
                raise ValueError(f"observation[{idx}] ({o['feature']}) requires a bool value")
        else:
            if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
                raise ValueError(f"observation[{idx}] ({o['feature']}) requires a finite numeric value")
            if val < 0:
                raise ValueError(f"observation[{idx}] ({o['feature']}) must be >= 0")


def evaluate(observations: List[Dict[str, Any]], snap: Dict[str, Any], cfg: Config) -> Dict[str, Any]:
    """Deterministic: (observations, model snapshot, config) -> full analysis."""
    W, bias, a, bc = snap["weights"], snap["bias"], snap["cal_a"], snap["cal_b"]
    rel_map = snap["source_reliability"]

    obs = []
    for o in observations:
        fresh = 0.5 ** (o.get("age_days", 0.0) / cfg.halflife_days)
        base = rel_map.get(o["source"], cfg.default_reliability)
        obs.append({**o, "base_reliability": base, "freshness": fresh,
                    "eff_reliability": base * (0.7 + 0.3 * fresh)})

    by_feat: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    unknown_features: List[str] = []
    recognized_obs: List[Dict[str, Any]] = []
    for o in obs:
        if o["feature"] in SPECS:
            by_feat[o["feature"]].append(o)
            recognized_obs.append(o)
        elif o["feature"] not in unknown_features:
            unknown_features.append(o["feature"])
    unknown_features.sort()

    resolved: Dict[str, Dict[str, Any]] = {}
    conflicts: List[Dict[str, Any]] = []
    for f, lst in by_feat.items():
        r, c = _resolve(f, lst)
        resolved[f] = r
        if c:
            conflicts.append(c)

    cv, ra = resolved.get("collateral_value"), resolved.get("requested_amount")
    if cv and ra and ra["value"] > 0:
        resolved["collateral_ratio"] = {
            "feature": "collateral_ratio", "value": cv["value"] / ra["value"],
            "reliability": min(cv["reliability"], ra["reliability"]),
            "conflict_severity": max(cv["conflict_severity"], ra["conflict_severity"]),
            "sources": sorted(set(cv["sources"]) | set(ra["sources"])),
            "obs_ids": cv["obs_ids"] + ra["obs_ids"],
            "method": "derived", "derived_from": ["collateral_value", "requested_amount"]}

    # ---- reasoning: additive log-odds with per-evidence contributions -------
    contribs, missing = [], []
    logit_sum, var = bias, 0.0
    for f in MODEL_FEATURES:
        w = W[f]
        if f in resolved:
            r = resolved[f]
            s = SIGNALS[f](r["value"])
            c = w * s * r["reliability"]
            v = w * w * (0.6 * (1 - r["reliability"]) ** 2 + 0.3 * r["conflict_severity"])
            logit_sum += c
            var += v
            contribs.append({"feature": f, "value": r4(r["value"]), "signal": r4(s), "weight": r4(w),
                             "reliability": r4(r["reliability"]), "contribution": r4(c),
                             "variance": r4(v), "conflict_severity": r4(r["conflict_severity"]),
                             "sources": r["sources"], "obs_ids": r["obs_ids"],
                             "effect": "SUPPORTS_APPROVAL" if c >= 0 else "SUPPORTS_DENIAL"})
        else:
            v = w * w * cfg.missing_var
            var += v
            missing.append({"field": f, "required": SPECS.get(f, FeatureSpec(f)).required,
                            "model_weight": r4(w), "expected_logit_swing": r4(abs(w) * math.sqrt(cfg.missing_var)),
                            "variance_added": r4(v)})
    for f, s in SPECS.items():
        if s.required and f not in resolved and f not in MODEL_FEATURES:
            missing.append({"field": f, "required": True, "model_weight": 0.0,
                            "expected_logit_swing": 0.0, "variance_added": 0.0,
                            "note": "policy-critical"})
    missing.sort(key=lambda m: (-m["expected_logit_swing"], m["field"]))

    sd = math.sqrt(var)
    shrink = 1.0 / math.sqrt(1.0 + math.pi * var / 8.0)  # probit approx: uncertainty shrinks toward 0.5
    L = logit_sum * shrink
    p = sigmoid(a * L + bc)
    p_lo = sigmoid(a * (logit_sum - cfg.z_interval * sd) + bc)
    p_hi = sigmoid(a * (logit_sum + cfg.z_interval * sd) + bc)

    pos = sum(c["contribution"] for c in contribs if c["contribution"] > 0)
    neg = -sum(c["contribution"] for c in contribs if c["contribution"] < 0)
    if min(pos, neg) > 0.4:
        conflicts.append({"type": "SIGNAL_TENSION", "severity": r4(min(1.0, min(pos, neg) / max(pos, neg))),
                          "supporting_weight": r4(pos), "opposing_weight": r4(neg),
                          "strongest_for": [c["feature"] for c in sorted(contribs, key=lambda c: -c["contribution"])[:2]
                                            if c["contribution"] > 0],
                          "strongest_against": [c["feature"] for c in sorted(contribs, key=lambda c: c["contribution"])[:2]
                                                if c["contribution"] < 0],
                          "note": "evidence points in opposite directions; model output is a compromise"})

    # ---- model recommendation -----------------------------------------------
    if p >= cfg.approve_thr and p_lo >= cfg.p_lo_floor:
        model_action, why = "APPROVE", "p_good>=approve_thr and pessimistic bound>=floor"
    elif p <= cfg.deny_thr:
        model_action, why = "DENY", "p_good<=deny_thr"
    else:
        model_action = "ESCALATE"
        why = ("pessimistic bound below floor" if p >= cfg.approve_thr else "p_good in uncertain band")

    # ---- policy layer (hard constraints; DENY is binding, gates block unsafe auto-decisions) ----
    pol = _policy_eval(resolved, cfg)
    trig = [x for x in pol if x["triggered"]]
    denies = [x for x in trig if x["effect"] == "DENY"]
    gates = [x for x in trig if x["effect"] == "ESCALATE"]
    blocking_gates = [x for x in gates if x.get("blocks_deny")]
    if denies:
        final, decided_by = "DENY", "policy:" + denies[0]["policy_id"]
        binding = [x["policy_id"] for x in denies]
    elif blocking_gates:
        final, decided_by = "ESCALATE", "policy:" + blocking_gates[0]["policy_id"]
        binding = [x["policy_id"] for x in blocking_gates]
    elif gates and model_action == "APPROVE":
        final, decided_by = "ESCALATE", "policy:" + gates[0]["policy_id"]
        binding = [x["policy_id"] for x in gates]
    else:
        final, decided_by = model_action, "model"
        binding = []

    side = "good" if p >= 0.5 else "bad"
    side_conf = max(p, 1 - p)
    if final == "APPROVE":
        dec_conf = p
    elif final == "DENY":
        dec_conf = 1.0 if decided_by.startswith("policy:") else (1 - p)
    elif decided_by.startswith("policy:"):
        dec_conf = 1.0
    else:
        dec_conf = 1.0 - abs(2 * p - 1)

    completeness_num = sum(abs(W[f]) for f in MODEL_FEATURES if f in resolved) + \
        sum(1.0 for f, s in SPECS.items() if s.required and f not in MODEL_FEATURES and f in resolved)
    completeness_den = sum(abs(W[f]) for f in MODEL_FEATURES) + \
        sum(1.0 for f, s in SPECS.items() if s.required and f not in MODEL_FEATURES)

    rel_obs = recognized_obs or obs
    A = {
        "observations": obs, "unknown_features": unknown_features,
        "resolved": resolved, "conflicts": conflicts,
        "contributions": contribs, "missing": missing, "policies": pol,
        "logit": logit_sum, "logit_sd": sd, "shrink": shrink,
        "p_good": p, "p_lo": p_lo, "p_hi": p_hi,
        "model_action": model_action, "model_reason": why,
        "final_action": final, "decided_by": decided_by,
        "binding_policies": binding,
        "model_side": side, "model_side_confidence": side_conf, "decision_confidence": dec_conf,
        "completeness": completeness_num / completeness_den if completeness_den else 0.0,
        "max_conflict": max((c["severity"] for c in conflicts if c["type"] == "SOURCE_DISAGREEMENT"), default=0.0),
        "mean_source_reliability": (sum(o["eff_reliability"] for o in rel_obs) / len(rel_obs)) if rel_obs else 0.0,
    }
    A["digest"] = sha256({
        "p": round(p, 6), "p_lo": round(p_lo, 6), "p_hi": round(p_hi, 6),
        "final": final, "model": model_action, "decided_by": decided_by,
        "conflicts": [(c["type"], c.get("feature"), round(c["severity"], 4)) for c in conflicts],
        "missing": [m["field"] for m in missing],
        "policies": [(x["policy_id"], x["triggered"]) for x in pol],
        "res": {k: round(v["value"], 6) if not isinstance(v["value"], bool) else v["value"]
                for k, v in sorted(resolved.items())},
    })
    return A


# =============================================================================
# 5. Audit log (hash-chained, tamper-evident) and graph assembly
# =============================================================================


class AuditLog:
    GENESIS = "0" * 64

    def __init__(self, path: Optional[str] = None, overwrite: bool = False):
        self.entries: List[Dict[str, Any]] = []
        self.path = path
        if path and os.path.exists(path):
            if overwrite:
                os.remove(path)
            else:
                self.entries = self.load(path)
                ok, idx, msg = self.verify_entries(self.entries)
                if not ok:
                    raise ValueError(f"Existing audit log {path!r} failed verification at seq {idx}: {msg}")

    def append(self, etype: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        prev = self.entries[-1]["hash"] if self.entries else self.GENESIS
        body = {"seq": len(self.entries), "ts": now_iso(), "type": etype,
                "payload": copy.deepcopy(payload), "prev_hash": prev}
        body["hash"] = sha256(body)
        self.entries.append(body)
        if self.path:
            with open(self.path, "a", encoding="utf-8") as fh:
                fh.write(canon(body) + "\n")
        return body

    @staticmethod
    def verify_entries(entries: List[Dict[str, Any]]) -> Tuple[bool, Optional[int], str]:
        prev = AuditLog.GENESIS
        for i, e in enumerate(entries):
            body = {k: e[k] for k in ("seq", "ts", "type", "payload", "prev_hash")}
            if e["prev_hash"] != prev:
                return False, i, "broken chain link"
            if sha256(body) != e["hash"]:
                return False, i, "entry content does not match its hash"
            if e["seq"] != i:
                return False, i, "sequence gap"
            prev = e["hash"]
        return True, None, "ok"

    def verify(self) -> Tuple[bool, Optional[int], str]:
        return self.verify_entries(self.entries)

    @staticmethod
    def load(path: str) -> List[Dict[str, Any]]:
        with open(path, encoding="utf-8") as fh:
            return [json.loads(line) for line in fh if line.strip()]


def build_graph(case_id: str, A: Dict[str, Any], outcome: Optional[Dict[str, Any]] = None) -> EvidenceGraph:
    g = EvidenceGraph()
    dec = f"decision:{case_id}"
    g.add_node(dec, "DECISION", label=f"{A['final_action']} (p_good={A['p_good']:.2f})")
    for o in A["observations"]:
        g.add_node(f"src:{o['source']}", "SOURCE", label=o["source"], reliability=r4(o["base_reliability"]))
        oid = f"obs:{o['obs_id']}"
        v = o["value"] if not isinstance(o["value"], float) else r4(o["value"])
        g.add_node(oid, "OBSERVATION", label=f"{o['feature']}={v}", feature=o["feature"], value=v,
                   age_days=o.get("age_days", 0), eff_reliability=r4(o["eff_reliability"]))
        g.add_edge(oid, f"src:{o['source']}", "PROVIDED_BY")
        if o["feature"] in A["resolved"]:
            g.add_edge(oid, f"feat:{o['feature']}", "RESOLVES_INTO")
    for f, r in A["resolved"].items():
        val = r["value"] if isinstance(r["value"], bool) else r4(r["value"])
        g.add_node(f"feat:{f}", "FEATURE", label=f"{f}={val}", value=val,
                   reliability=r4(r["reliability"]), method=r["method"])
        for d in r.get("derived_from", []):
            g.add_edge(f"feat:{d}", f"feat:{f}", "DERIVED_FROM")
    for c in A["conflicts"]:
        if c["type"] == "SOURCE_DISAGREEMENT":
            ids = [x["obs_id"] for x in c["observations"]]
            for i in range(len(ids)):
                for j in range(i + 1, len(ids)):
                    g.add_edge(f"obs:{ids[i]}", f"obs:{ids[j]}", "CONFLICTS_WITH", severity=c["severity"])
    for c in A["contributions"]:
        rel = "SUPPORTS" if c["contribution"] >= 0 else "CONTRADICTS"
        g.add_edge(f"feat:{c['feature']}", dec, rel, weight=c["contribution"])
    for m in A["missing"]:
        g.add_node(f"missing:{m['field']}", "MISSING", label=f"MISSING {m['field']}")
        g.add_edge(f"missing:{m['field']}", dec, "MISSING_FOR", expected_swing=m["expected_logit_swing"])
    for p in A["policies"]:
        if p["triggered"]:
            g.add_node(f"policy:{p['policy_id']}", "POLICY", label=f"{p['policy_id']} {p['name']}")
            g.add_edge(f"policy:{p['policy_id']}", dec, "CONSTRAINS", effect=p["effect"])
    if outcome:
        attach_outcome_to_graph(g, case_id, outcome)
    return g


def attach_outcome_to_graph(g: EvidenceGraph, case_id: str, outcome: Dict[str, Any]) -> None:
    out_id = f"outcome:{case_id}"
    g.add_node(
        out_id, "OUTCOME",
        label=f"{outcome['actual_outcome']} ({outcome['classification']})",
        actual_outcome=outcome["actual_outcome"],
        classification=outcome["classification"],
        brier=outcome["brier"],
    )
    g.add_edge(f"decision:{case_id}", out_id, "RESULTED_IN")
    ea = outcome.get("error_attribution")
    if ea:
        for src in ea.get("blamed_sources", []):
            g.add_edge(f"src:{src}", out_id, "BLAMED_FOR", cause=ea["primary_cause"])


# =============================================================================
# 6. The engine: decide -> audit -> outcome -> attribute -> learn
# =============================================================================


class TrustChainEngine:
    def __init__(self, cfg: Optional[Config] = None, registry: Optional[SourceRegistry] = None,
                 log_path: Optional[str] = None, overwrite_log: bool = False):
        self.cfg = cfg or Config()
        self.registry = registry or SourceRegistry()
        self.weights = dict(PRIOR_WEIGHTS)
        self.bias = PRIOR_BIAS
        self.cal_a, self.cal_b = 1.0, 0.0
        self.version = 1
        self.log = AuditLog(log_path, overwrite=overwrite_log)
        self.traces: Dict[str, Dict[str, Any]] = {}
        self.graphs: Dict[str, EvidenceGraph] = {}
        self.outcomes: Dict[str, Dict[str, Any]] = {}
        self.history: List[Dict[str, Any]] = []   # (p, y, action) for calibration metrics
        self._n = 0

    # ------------------------------------------------------------------ model
    def snapshot(self) -> Dict[str, Any]:
        return {"version": self.version, "weights": {k: r4(v) for k, v in self.weights.items()},
                "bias": r4(self.bias), "cal_a": r4(self.cal_a), "cal_b": r4(self.cal_b),
                "source_reliability": self.registry.snapshot()}

    # --------------------------------------------------------------- decision
    def decide(self, case_id: str, observations: List[Dict[str, Any]],
               context: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        _validate_observations(observations)
        obs_in = []
        for i, o in enumerate(observations, 1):
            self.registry.ensure(o["source"])
            obs_in.append({"obs_id": o.get("obs_id", f"O{i}"), "feature": o["feature"], "value": o["value"],
                           "source": o["source"], "age_days": o.get("age_days", 0.0)})
        snap = self.snapshot()
        A = evaluate(obs_in, snap, self.cfg)
        graph = build_graph(case_id, A)
        trace = self._assemble_trace(case_id, obs_in, context or {}, snap, A, graph)
        self.traces[case_id] = trace
        self.graphs[case_id] = graph
        self.log.append("decision", {"trace_id": trace["trace_id"], "case_id": case_id,
                                     "action": A["final_action"], "p_good": r4(A["p_good"]),
                                     "trace": trace})
        return trace

    def _assemble_trace(self, case_id, obs_in, context, snap, A, graph) -> Dict[str, Any]:
        path = []
        step = 1
        for o in A["observations"]:
            path.append({"step": step, "op": "INGEST", "ref": f"obs:{o['obs_id']}",
                         "text": f"{o['source']} reported {o['feature']}={o['value']} "
                                 f"(age {o.get('age_days', 0):g}d, effective reliability {o['eff_reliability']:.2f})"})
            step += 1
        for f, r in A["resolved"].items():
            val = r["value"] if isinstance(r["value"], bool) else r4(r["value"])
            path.append({"step": step, "op": "RESOLVE" if r["method"] != "derived" else "DERIVE",
                         "ref": f"feat:{f}",
                         "text": f"{f} -> {val} via {r['method']} (reliability {r['reliability']:.2f}, "
                                 f"conflict {r['conflict_severity']:.2f})"})
            step += 1
        for k in A["conflicts"]:
            if k["type"] == "SOURCE_DISAGREEMENT":
                path.append({"step": step, "op": "CONFLICT", "ref": f"feat:{k['feature']}",
                             "text": f"source disagreement on {k['feature']} (severity {k['severity']:.2f}, "
                                     f"resolved via {k['resolution']} -> {k['resolved_value']})"})
                step += 1
        for m in A["missing"]:
            path.append({"step": step, "op": "MISSING", "ref": f"missing:{m['field']}",
                         "text": f"missing {m['field']} (expected swing +/-{m['expected_logit_swing']:.2f} logit"
                                 f"{', required' if m['required'] else ''})"})
            step += 1
        for c in A["contributions"]:
            path.append({"step": step, "op": "SCORE", "ref": f"feat:{c['feature']}",
                         "text": f"{c['feature']}: signal {c['signal']:+.2f} x weight {c['weight']:.2f} x reliability "
                                 f"{c['reliability']:.2f} = {c['contribution']:+.3f} log-odds"})
            step += 1
        path.append({"step": step, "op": "AGGREGATE", "ref": "model",
                     "text": f"bias {snap['bias']:+.2f} + evidence = logit {A['logit']:+.3f}; "
                             f"uncertainty sd {A['logit_sd']:.2f} shrinks it x{A['shrink']:.2f}; "
                             f"calibrated p(good)={A['p_good']:.3f} "
                             f"[{A['p_lo']:.2f}, {A['p_hi']:.2f}]"})
        step += 1
        path.append({"step": step, "op": "MODEL_RECOMMEND", "ref": "model",
                     "text": f"model recommends {A['model_action']} ({A['model_reason']})"})
        step += 1
        for p in A["policies"]:
            if p["triggered"]:
                path.append({"step": step, "op": "POLICY", "ref": f"policy:{p['policy_id']}",
                             "text": f"{p['policy_id']} {p['name']} fired -> {p['effect']} ({p['detail']})"})
                step += 1
        path.append({"step": step, "op": "DECIDE", "ref": f"decision:{case_id}",
                     "text": f"final decision {A['final_action']} decided by {A['decided_by']}"})

        body = {
            "schema": TRACE_SCHEMA, "case_id": case_id, "created_at": now_iso(),
            "model_version": snap["version"], "model_snapshot": snap,
            "config_snapshot": self.cfg.to_dict(),
            "inputs": {"observations": obs_in, "context": context},
            "evidence": {"observations": [{k: (r4(v) if isinstance(v, float) else v) for k, v in o.items()}
                                          for o in A["observations"]],
                         "unknown_features": A["unknown_features"],
                         "resolved_features": {k: {kk: (r4(vv) if isinstance(vv, float) and not isinstance(vv, bool) else vv)
                                                   for kk, vv in v.items()} for k, v in A["resolved"].items()},
                         "contributions": A["contributions"]},
            "reasoning_path": path,
            "conflicts": A["conflicts"],
            "missing_information": A["missing"],
            "uncertainty": {"logit": r4(A["logit"]), "logit_sd": r4(A["logit_sd"]), "shrink": r4(A["shrink"]),
                            "p_good": r4(A["p_good"]), "p_good_interval_80": [r4(A["p_lo"]), r4(A["p_hi"])],
                            "data_completeness": r4(A["completeness"]),
                            "max_source_conflict": r4(A["max_conflict"]),
                            "mean_source_reliability": r4(A["mean_source_reliability"])},
            "confidence": {"model_leans": A["model_side"], "model_confidence": r4(A["model_side_confidence"]),
                           "decision_confidence": r4(A["decision_confidence"]),
                           "calibration": {"a": snap["cal_a"], "b": snap["cal_b"]}},
            "policy": {"evaluations": A["policies"], "binding": A["binding_policies"]},
            "decision": {"action": A["final_action"], "model_action": A["model_action"],
                         "decided_by": A["decided_by"], "reason": A["model_reason"]},
            "graph": graph.to_dict(),
            "replay_digest": A["digest"],
        }
        body["trace_id"] = "TR-" + sha256(body)[:16]
        return body

    # -------------------------------------------------------- replay / verify
    def replay_check(self, trace: Dict[str, Any]) -> bool:
        cfg = Config.from_dict(trace["config_snapshot"]) if "config_snapshot" in trace else self.cfg
        A = evaluate(trace["inputs"]["observations"], trace["model_snapshot"], cfg)
        return A["digest"] == trace["replay_digest"]

    # ------------------------------------------------------ outcome feedback
    def record_outcome(self, case_id: str, actual_good: bool, notes: str = "") -> Dict[str, Any]:
        if case_id in self.outcomes:
            raise ValueError(f"Outcome already recorded for case {case_id!r}")
        trace = self.traces[case_id]
        y = 1.0 if actual_good else 0.0
        p = trace["uncertainty"]["p_good"]
        action = trace["decision"]["action"]
        brier = (p - y) ** 2

        if action == "APPROVE":
            kind = "TRUE_APPROVE" if y == 1 else "FALSE_APPROVE"
        elif action == "DENY":
            kind = "TRUE_DENY" if y == 0 else "FALSE_DENY"
        else:
            kind = "ESCALATED_MODEL_RIGHT" if (p >= 0.5) == (y == 1) else "ESCALATED_MODEL_WRONG"
        decision_error = kind in ("FALSE_APPROVE", "FALSE_DENY")
        surprising = abs(y - p) >= self.cfg.attribution_trigger

        report: Dict[str, Any] = {
            "case_id": case_id, "trace_id": trace["trace_id"], "predicted_p_good": p,
            "predicted_action": action, "actual_outcome": "GOOD" if y else "DEFAULT",
            "classification": kind, "brier": r4(brier), "decision_error": decision_error,
            "surprising_outcome": surprising, "notes": notes}
        self.log.append("outcome", {k: report[k] for k in report if k != "notes"} | {"notes": notes})

        if decision_error or surprising:
            report["error_attribution"] = self.attribute_error(trace, y)
            self.log.append("error_attribution", {"case_id": case_id, **report["error_attribution"]})

        report["learning_update"] = self._learn(trace, y)
        self.log.append("learning_update", {"case_id": case_id, **report["learning_update"]})
        self.outcomes[case_id] = report
        self.history.append({"case_id": case_id, "p": p, "y": y, "action": action, "kind": kind})

        graph = self.graphs.get(case_id)
        if graph is None:
            cfg = Config.from_dict(trace["config_snapshot"]) if "config_snapshot" in trace else self.cfg
            graph = build_graph(case_id, evaluate(trace["inputs"]["observations"], trace["model_snapshot"], cfg))
            self.graphs[case_id] = graph
        attach_outcome_to_graph(graph, case_id, report)
        trace["graph"] = graph.to_dict()
        return report

    # ------------------------------------------------------ error attribution
    def attribute_error(self, trace: Dict[str, Any], y: float) -> Dict[str, Any]:
        cfg = self.cfg
        snap = trace["model_snapshot"]
        obs = trace["inputs"]["observations"]
        p = trace["uncertainty"]["p_good"]
        truth = 1.0 if y == 1 else -1.0
        causes: Dict[str, float] = defaultdict(float)
        evid: List[Dict[str, Any]] = []

        # (a) which pieces of evidence pushed AGAINST what really happened, and why
        for c in trace["evidence"]["contributions"]:
            wrong = max(0.0, -truth * c["contribution"])
            if wrong <= 1e-9:
                continue
            if c["conflict_severity"] >= 0.3:
                cause = "UNRESOLVED_SOURCE_CONFLICT"
            elif (1 - c["reliability"]) > 0.3:
                cause = "LOW_QUALITY_EVIDENCE"
            else:
                cause = "MODEL_SPECIFICATION"
            causes[cause] += wrong
            evid.append({"feature": c["feature"], "cause": cause, "misleading_logit": r4(wrong),
                         "sources": c["sources"], "reliability": c["reliability"]})
        # (b) information we did not have
        for m in trace["missing_information"]:
            if m["expected_logit_swing"] > 0:
                causes["MISSING_INFORMATION"] += m["expected_logit_swing"]
        # (c) hard policy decided against reality
        action = trace["decision"]["action"]
        if trace["decision"]["decided_by"].startswith("policy:") and \
                ((action == "DENY" and y == 1) or (action == "APPROVE" and y == 0)):
            causes["POLICY_RULE"] += 1.0
        # (d) overconfidence: confident and wrong (including model recommendation before policy gate)
        wrong_decision = (action == "APPROVE" and y == 0) or (action == "DENY" and y == 1)
        model_action = trace["decision"]["model_action"]
        wrong_model = (model_action == "APPROVE" and y == 0) or (model_action == "DENY" and y == 1)
        model_conf = trace["confidence"]["model_confidence"]
        if (wrong_decision or wrong_model) and model_conf >= 0.70:
            causes["OVERCONFIDENCE_CALIBRATION"] += 2.0 * (model_conf - 0.5) * 2
        # (e) irreducible randomness: near coin-flip predictions cannot be blamed on anyone
        causes["IRREDUCIBLE_UNCERTAINTY"] += 0.8 * (1 - abs(2 * p - 1))

        total = sum(causes.values()) or 1.0
        dist = {k: r4(v / total) for k, v in sorted(causes.items(), key=lambda kv: -kv[1])}
        primary = next(iter(dist))

        # (f) counterfactual leave-one-source-out: would removing a source have helped?
        cf_cfg = Config.from_dict(trace["config_snapshot"]) if "config_snapshot" in trace else cfg
        cf = []
        for s in sorted({o["source"] for o in obs}):
            A2 = evaluate([o for o in obs if o["source"] != s], snap, cf_cfg)
            toward = (p - A2["p_good"]) if y == 1 else (A2["p_good"] - p)  # >0 = source helped, <0 = hurt
            cf.append({"source": s, "p_good_without": r4(A2["p_good"]), "effect_toward_truth": r4(toward),
                       "action_without": A2["final_action"],
                       "would_have_been_correct": (A2["final_action"] == "APPROVE" and y == 1) or
                                                  (A2["final_action"] == "DENY" and y == 0)})
        cf.sort(key=lambda d: d["effect_toward_truth"])
        blamed = [d["source"] for d in cf if d["effect_toward_truth"] < -0.03]

        missing_names = ", ".join(m["field"] for m in trace["missing_information"][:3]) or "n/a"
        remedies = {
            "MODEL_SPECIFICATION": "Feature weights/shape mis-specified: weights were updated; review feature transforms.",
            "LOW_QUALITY_EVIDENCE": "Low-reliability evidence drove the outcome: source reliabilities were down-weighted; "
                                    "require corroboration for this feature.",
            "UNRESOLVED_SOURCE_CONFLICT": "Sources disagreed and the resolution was wrong: lower the critical-conflict gate "
                                          "or force manual review on disagreement.",
            "MISSING_INFORMATION": f"Collect missing fields before auto-deciding: {missing_names}",
            "POLICY_RULE": "A hard policy overrode the model and was wrong: review that policy's threshold.",
            "OVERCONFIDENCE_CALIBRATION": "High confidence was unjustified: calibration was tightened.",
            "IRREDUCIBLE_UNCERTAINTY": "Near coin-flip case; no single component is at fault. Keep escalating such cases.",
        }
        return {"primary_cause": primary, "cause_distribution": dist, "misleading_evidence": sorted(
                    evid, key=lambda e: -e["misleading_logit"])[:4],
                "counterfactual_sources": cf, "blamed_sources": blamed,
                "recommended_remediation": remedies[primary],
                "note": "cause scores are heuristic log-odds units; counterfactuals are the causal check"}

    # --------------------------------------------------------------- learning
    def _learn(self, trace: Dict[str, Any], y: float) -> Dict[str, Any]:
        cfg = self.cfg
        before = {"weights": dict(self.weights), "bias": self.bias, "a": self.cal_a, "b": self.cal_b,
                  "reliability": self.registry.snapshot()}
        self._n += 1
        prior_decay = 1.0 / (1.0 + 0.02 * self._n)
        p = trace["uncertainty"]["p_good"]
        shrink = trace["uncertainty"]["shrink"]
        a_dec = trace["confidence"]["calibration"]["a"]
        g = y - p                                   # d(logloss)/d(calibrated logit)

        # 1) calibrator (Platt scaling, gently anchored to identity so weights remain identifiable)
        L = trace["uncertainty"]["logit"] * shrink
        self.cal_a = clip(self.cal_a + cfg.lr_calib * g * L - 0.005 * (self.cal_a - 1.0), 0.2, 3.0)
        self.cal_b = clip(self.cal_b + cfg.lr_calib * g - 0.005 * self.cal_b, -2.0, 2.0)

        # 2) model weights (online logistic regression with decaying prior anchor)
        for c in trace["evidence"]["contributions"]:
            f = c["feature"]
            grad = g * a_dec * shrink * c["signal"] * c["reliability"]
            reg = cfg.l2_to_prior * prior_decay * (self.weights[f] - PRIOR_WEIGHTS[f]) + 2e-4 * self.weights[f]
            self.weights[f] += cfg.lr_weights * grad - reg
        bias_reg = cfg.l2_to_prior * prior_decay * (self.bias - PRIOR_BIAS) + 2e-4 * self.bias
        self.bias += cfg.lr_weights * g * a_dec * shrink - bias_reg

        # 3) source reliability: pairwise value-level log-loss comparison on contested features
        def _logloss(prob: float) -> float:
            q = min(max(prob, 1e-6), 1.0 - 1e-6)
            return -(y * math.log(q) + (1.0 - y) * math.log(1.0 - q))

        obs = trace["inputs"]["observations"]
        snap_now = self.snapshot()
        eval_cfg = Config.from_dict(trace["config_snapshot"]) if "config_snapshot" in trace else cfg
        A_now = evaluate(obs, snap_now, eval_cfg)
        p_now = A_now["p_good"]
        ll_now = _logloss(p_now)

        feat_sources: Dict[str, set] = defaultdict(set)
        for o in obs:
            if o["feature"] in SPECS:
                feat_sources[o["feature"]].add(o["source"])

        # For contested features, compare each source's value head-to-head at equal reliability
        fair_snap = copy.deepcopy(snap_now)
        for s in {o["source"] for o in obs}:
            fair_snap["source_reliability"][s] = 0.85

        src_gains: Dict[str, List[float]] = defaultdict(list)
        src_toward: Dict[str, List[float]] = defaultdict(list)
        for f, srcs in feat_sources.items():
            if len(srcs) < 2 or (f not in MODEL_FEATURES and f not in ("collateral_value", "requested_amount")):
                continue
            other_obs = [o for o in obs if o["feature"] != f]
            p_by_src: Dict[str, float] = {}
            ll_by_src: Dict[str, float] = {}
            for s in srcs:
                s_obs = [{**o, "age_days": 0.0} for o in obs if o["feature"] == f and o["source"] == s]
                A_s = evaluate(other_obs + s_obs, fair_snap, eval_cfg)
                p_by_src[s] = A_s["p_good"]
                ll_by_src[s] = _logloss(A_s["p_good"])
            for s in srcs:
                others = [o for o in srcs if o != s]
                mean_other_ll = sum(ll_by_src[o] for o in others) / len(others)
                mean_other_p = sum(p_by_src[o] for o in others) / len(others)
                src_gains[s].append(mean_other_ll - ll_by_src[s])
                src_toward[s].append((p_by_src[s] - mean_other_p) if y == 1 else (mean_other_p - p_by_src[s]))

        src_updates = {}
        for s in sorted({o["source"] for o in obs}):
            if src_gains[s]:
                delta_ll = sum(src_gains[s])
                toward = sum(src_toward[s]) / len(src_toward[s])
                delta_logit = clip(0.6 * delta_ll, -0.15, 0.15)
            else:
                has_model_feat = any(o["feature"] in MODEL_FEATURES or o["feature"] in ("collateral_value", "requested_amount")
                                     for o in obs if o["source"] == s)
                if not has_model_feat:
                    delta_ll, toward, delta_logit = 0.0, 0.0, 0.0
                else:
                    A2 = evaluate([o for o in obs if o["source"] != s], snap_now, eval_cfg)
                    delta_ll = _logloss(A2["p_good"]) - ll_now
                    toward = (p_now - A2["p_good"]) if y == 1 else (A2["p_good"] - p_now)
                    delta_logit = clip(0.15 * delta_ll, -0.05, 0.05)
            if delta_logit != 0.0:
                self.registry.update_logit(s, delta_logit)
            src_updates[s] = {"effect_toward_truth": r4(toward),
                              "logloss_gain": r4(delta_ll),
                              "reliability_before": before["reliability"].get(s),
                              "reliability_after": r4(self.registry.reliability(s))}
        self.version += 1
        return {"new_model_version": self.version, "source_updates": src_updates,
                "calibration": {"a": [r4(before["a"]), r4(self.cal_a)], "b": [r4(before["b"]), r4(self.cal_b)]},
                "weight_changes": {f: [r4(before["weights"][f]), r4(self.weights[f])] for f in self.weights
                                   if abs(self.weights[f] - before["weights"][f]) > 1e-4},
                "bias": [r4(before["bias"]), r4(self.bias)]}

    # ---------------------------------------------------------------- metrics
    @staticmethod
    def metrics(rows: List[Dict[str, Any]], bins: int = 10) -> Dict[str, Any]:
        if not rows:
            return {"n": 0}
        n = len(rows)
        brier = sum((r["p"] - r["y"]) ** 2 for r in rows) / n
        ll = -sum(r["y"] * math.log(max(r["p"], 1e-9)) + (1 - r["y"]) * math.log(max(1 - r["p"], 1e-9)) for r in rows) / n
        acc = sum((r["p"] >= 0.5) == (r["y"] == 1) for r in rows) / n
        ece, diagram = 0.0, []
        for b in range(bins):
            lo, hi = b / bins, (b + 1) / bins
            sel = [r for r in rows if lo <= r["p"] < hi or (b == bins - 1 and r["p"] == 1.0)]
            if sel:
                mp = sum(r["p"] for r in sel) / len(sel)
                fr = sum(r["y"] for r in sel) / len(sel)
                ece += len(sel) / n * abs(mp - fr)
                diagram.append({"bin": f"{lo:.1f}-{hi:.1f}", "n": len(sel), "mean_pred": r4(mp), "observed": r4(fr)})
        appr = [r for r in rows if r["action"] == "APPROVE"]
        return {"n": n, "brier": r4(brier), "log_loss": r4(ll), "accuracy": r4(acc), "ECE": r4(ece),
                "approve_n": len(appr),
                "approve_default_rate": r4(sum(1 - r["y"] for r in appr) / len(appr)) if appr else None,
                "escalation_rate": r4(sum(r["action"] == "ESCALATE" for r in rows) / n),
                "reliability_diagram": diagram}

    # ------------------------------------------------------------ persistence
    def save_state(self, path: str) -> None:
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({
                "version": self.version, "n": self._n,
                "weights": self.weights, "bias": self.bias,
                "cal_a": self.cal_a, "cal_b": self.cal_b,
                "cfg": self.cfg.to_dict(),
                "registry": self.registry.to_dict(),
                "traces": self.traces,
                "outcomes": self.outcomes,
                "history": self.history,
            }, fh, indent=2)

    def load_state(self, path: str) -> None:
        with open(path, encoding="utf-8") as fh:
            d = json.load(fh)
        self.version, self.weights, self.bias = d["version"], d["weights"], d["bias"]
        self.cal_a, self.cal_b = d["cal_a"], d["cal_b"]
        self._n = d.get("n", 0)
        if "cfg" in d:
            self.cfg = Config.from_dict(d["cfg"])
        self.registry = SourceRegistry.from_dict(d["registry"])
        self.traces = d.get("traces", {})
        self.outcomes = d.get("outcomes", {})
        self.history = d.get("history", [])

    def case_record(self, case_id: str) -> Dict[str, Any]:
        return {"trace": self.traces.get(case_id), "outcome": self.outcomes.get(case_id)}


# =============================================================================
# 7. Human-readable audit card
# =============================================================================


def render_card(trace: Dict[str, Any], outcome: Optional[Dict[str, Any]] = None) -> str:
    L = []
    d, u, c = trace["decision"], trace["uncertainty"], trace["confidence"]
    L.append("=" * 78)
    L.append(f" AUDIT CARD  case={trace['case_id']}  trace={trace['trace_id']}  model v{trace['model_version']}")
    L.append("=" * 78)
    L.append(f" DECISION: {d['action']}   (decided by {d['decided_by']}; model said {d['model_action']})")
    L.append(f" p(good)={u['p_good']:.3f}  80% interval={u['p_good_interval_80']}  "
             f"decision-confidence={c['decision_confidence']:.3f}")
    L.append(f" completeness={u['data_completeness']:.2f}  max-conflict={u['max_source_conflict']:.2f}  "
             f"mean-source-reliability={u['mean_source_reliability']:.2f}")
    L.append("-" * 78)
    L.append(" EVIDENCE -> CONTRIBUTION (log-odds)   [provenance]")
    for e in sorted(trace["evidence"]["contributions"], key=lambda e: -abs(e["contribution"])):
        bar = ("+" if e["contribution"] >= 0 else "-") * min(20, int(abs(e["contribution"]) * 10) + 1)
        L.append(f"  {e['feature']:<18}{e['value']:>10}  {e['contribution']:+7.3f} {bar:<21}"
                 f"<- {','.join(e['sources'])} (rel {e['reliability']:.2f})")
    L.append(" CONFLICTING EVIDENCE")
    if not trace["conflicts"]:
        L.append("  none")
    for k in trace["conflicts"]:
        if k["type"] == "SOURCE_DISAGREEMENT":
            vals = "; ".join(f"{o['source']}={o['value']}" for o in k["observations"])
            L.append(f"  [{k['severity']:.2f}] {k['feature']}: {vals}  => {k['resolution']} -> {k['resolved_value']}")
        else:
            L.append(f"  [{k['severity']:.2f}] SIGNAL_TENSION for={k['strongest_for']} against={k['strongest_against']}")
    L.append(" MISSING INFORMATION")
    if not trace["missing_information"]:
        L.append("  none")
    for m in trace["missing_information"]:
        L.append(f"  {m['field']:<18} expected swing +/-{m['expected_logit_swing']:.2f} logit"
                 f"{'  (REQUIRED)' if m['required'] else ''}")
    L.append(" POLICY CONSTRAINTS FIRED")
    fired = [p for p in trace["policy"]["evaluations"] if p["triggered"]]
    if not fired:
        L.append("  none")
    for p in fired:
        L.append(f"  {p['policy_id']} {p['name']} -> {p['effect']}   ({p['detail']})")
    if outcome:
        L.append("-" * 78)
        L.append(f" OUTCOME: {outcome['actual_outcome']}  => {outcome['classification']}  brier={outcome['brier']}")
        ea = outcome.get("error_attribution")
        if ea:
            L.append(f" ERROR ATTRIBUTION: primary={ea['primary_cause']}  blamed sources={ea['blamed_sources']}")
            L.append("   causes: " + ", ".join(f"{k}={v:.0%}" for k, v in ea["cause_distribution"].items()))
            L.append(f"   remedy: {ea['recommended_remediation']}")
    L.append("=" * 78)
    return "\n".join(L)


# =============================================================================
# 8. Synthetic world for the learning simulation
# =============================================================================

TRUE_W = {"credit_score": 1.1, "debt_ratio": 0.8, "income_monthly": 0.5, "employment_years": 0.3,
          "prior_defaults": 1.0, "collateral_ratio": 0.4}
TRUE_BIAS = -0.2
TRUE_SOURCE_QUALITY = {  # documented only for the demo's "did we learn the truth?" table
    "kyc_provider": "very accurate", "credit_bureau": "accurate (+/-12 pts)",
    "bank_statements": "accurate (+/-5%)", "applicant_self_report": "inflates income / hides debt ~50% of the time",
    "third_party_scorer": "biased -25 pts, very noisy"}


def make_world_case(rng: random.Random) -> Tuple[List[Dict[str, Any]], bool]:
    cs = max(380, min(840, rng.gauss(660, 70)))
    dr = max(0.02, min(0.9, rng.gauss(0.34, 0.12)))
    inc = math.exp(rng.gauss(math.log(4500), 0.45))
    emp = max(0.0, rng.gauss(4, 3))
    pdv = rng.choices([0, 1, 2], [0.8, 0.15, 0.05])[0]
    amt = math.exp(rng.gauss(math.log(60000), 0.8))
    col = amt * max(0.0, rng.gauss(0.6, 0.5))
    ident = rng.random() > 0.04
    sanc = rng.random() < 0.01

    z = TRUE_BIAS + sum(TRUE_W[f] * SIGNALS[f](v) for f, v in [
        ("credit_score", cs), ("debt_ratio", dr), ("income_monthly", inc), ("employment_years", emp),
        ("prior_defaults", pdv), ("collateral_ratio", col / amt)])
    good = rng.random() < sigmoid(z)

    obs: List[Dict[str, Any]] = []

    def put(f, v, s, p=1.0):
        if rng.random() < p:
            obs.append({"feature": f, "value": v, "source": s, "age_days": rng.choice([3, 10, 30, 60, 120, 200])})

    put("credit_score", round(cs + rng.gauss(0, 12)), "credit_bureau", 0.95)
    put("prior_defaults", float(pdv), "credit_bureau", 0.9)
    put("debt_ratio", round(max(0.0, dr + rng.gauss(0, 0.02)), 3), "credit_bureau", 0.9)
    put("income_monthly", round(inc * (1 + rng.gauss(0, 0.05))), "bank_statements", 0.7)
    lie_inc = rng.random() < 0.5
    put("income_monthly", round(inc * (rng.uniform(1.3, 1.9) if lie_inc else 1 + rng.gauss(0, 0.03))),
        "applicant_self_report", 0.92)
    put("debt_ratio", round(max(0.0, dr - (rng.uniform(0.06, 0.15) if rng.random() < 0.5 else 0.0)), 3),
        "applicant_self_report", 0.8)
    put("employment_years", round(emp, 1), "applicant_self_report", 0.85)
    put("collateral_value", round(col * (1 + rng.gauss(0, 0.1))), "applicant_self_report", 0.7)
    put("requested_amount", round(amt), "applicant_self_report", 0.97)
    put("credit_score", round(cs - 25 + rng.gauss(0, 45)), "third_party_scorer", 0.6)
    put("income_monthly", round(inc * math.exp(rng.gauss(0, 0.35))), "third_party_scorer", 0.45)
    put("identity_verified", ident, "kyc_provider", 0.94)
    put("sanctions_hit", sanc, "kyc_provider", 0.94)
    for i, o in enumerate(obs, 1):
        o["obs_id"] = f"O{i}"
    return obs, good


def run_simulation(n: int = 800, seed: int = 7, batch: int = 25, log_path: Optional[str] = None,
                   quiet: bool = False) -> Tuple[TrustChainEngine, Dict[str, Any]]:
    rng = random.Random(seed)
    eng = TrustChainEngine(log_path=log_path, overwrite_log=True)
    prior_snapshot = eng.snapshot()
    attributions: List[Dict[str, Any]] = []
    # delayed feedback: decisions are made in batches; outcomes arrive after the batch
    for start in range(0, n, batch):
        pending = []
        for i in range(start, min(n, start + batch)):
            obs, good = make_world_case(rng)
            eng.decide(f"C{i:05d}", obs)
            pending.append((f"C{i:05d}", good))
        for cid, good in pending:
            rep = eng.record_outcome(cid, good)
            if "error_attribution" in rep:
                attributions.append(rep["error_attribution"])
    q = max(1, n // 4)
    summary = {"first_quarter": eng.metrics(eng.history[:q]), "last_quarter": eng.metrics(eng.history[-q:]),
               "overall": eng.metrics(eng.history), "prior": prior_snapshot, "final": eng.snapshot(),
               "attributions": attributions}
    return eng, summary


def summarize_attributions(attrs: List[Dict[str, Any]]) -> Dict[str, Any]:
    prim: Dict[str, int] = defaultdict(int)
    blame: Dict[str, int] = defaultdict(int)
    for a in attrs:
        prim[a["primary_cause"]] += 1
        for s in a["blamed_sources"]:
            blame[s] += 1
    return {"primary_causes": dict(sorted(prim.items(), key=lambda kv: -kv[1])),
            "blamed_sources": dict(sorted(blame.items(), key=lambda kv: -kv[1])), "n": len(attrs)}


# =============================================================================
# 9. CLI / demo
# =============================================================================


def _hand_case() -> List[Dict[str, Any]]:
    O = lambda i, f, v, s, age=5: {"obs_id": f"O{i}", "feature": f, "value": v, "source": s, "age_days": age}
    return [
        O(1, "credit_score", 655, "credit_bureau", 12), O(2, "credit_score", 735, "third_party_scorer", 40),
        O(3, "income_monthly", 4300, "bank_statements", 8), O(4, "income_monthly", 8800, "applicant_self_report", 2),
        O(5, "debt_ratio", 0.31, "credit_bureau", 12), O(6, "employment_years", 6, "applicant_self_report", 2),
        O(7, "prior_defaults", 0, "credit_bureau", 12), O(8, "requested_amount", 90000, "applicant_self_report", 2),
        O(9, "identity_verified", True, "kyc_provider", 1), O(10, "sanctions_hit", False, "kyc_provider", 1),
        # collateral_value intentionally missing
    ]


def cmd_demo(args) -> None:
    out = args.out
    os.makedirs(out, exist_ok=True)
    print("\n### PART 1 - One fully audited decision (conflicting + missing evidence)\n")
    eng = TrustChainEngine(log_path=os.path.join(out, "audit_log_case.jsonl"), overwrite_log=True)
    tr = eng.decide("DEMO-001", _hand_case(), context={"product": "SMB term loan", "channel": "online"})
    print(render_card(tr))
    print("\n Reasoning path (machine-readable, first 6 of %d steps):" % len(tr["reasoning_path"]))
    for s in tr["reasoning_path"][:6]:
        print("  ", json.dumps(s))
    print(f"\n Replay check (deterministic re-execution matches trace): {eng.replay_check(tr)}")
    rep = eng.record_outcome("DEMO-001", actual_good=False, notes="defaulted at month 7")
    print("\n--- 6 months later: borrower defaulted ---")
    print(render_card(tr, rep))
    lu = rep["learning_update"]
    print(" Learning update:", json.dumps({"source_updates": lu["source_updates"],
                                           "calibration": lu["calibration"]}, indent=None)[:600])
    with open(os.path.join(out, "trace_DEMO-001.json"), "w", encoding="utf-8") as fh:
        json.dump({"trace": tr, "outcome": rep}, fh, indent=2, default=str)
    with open(os.path.join(out, "graph_DEMO-001.mmd"), "w", encoding="utf-8") as fh:
        fh.write(eng.graphs["DEMO-001"].to_mermaid())
    ok, idx, msg = eng.log.verify()
    print(f"\n Audit chain verify: ok={ok} ({msg}), entries={len(eng.log.entries)}")

    print("\n### PART 2 - Learning from outcomes (simulation)\n")
    cmd_simulate(args, header=False)
    print(f"\nArtifacts written to ./{out}/  (trace JSON, Mermaid evidence graph, hash-chained audit logs)")


def cmd_simulate(args, header: bool = True) -> None:
    if header:
        print("\n### TrustChain AI - Outcome Learning Simulation\n")
    out = args.out
    os.makedirs(out, exist_ok=True)
    log_path = os.path.join(out, "audit_log_sim.jsonl")
    eng, S = run_simulation(args.n, args.seed, log_path=log_path)
    f, l = S["first_quarter"], S["last_quarter"]
    print(f"Simulated {args.n} loans (seed {args.seed}); outcomes arrive after each batch of 25.\n")
    print(f"{'metric':<24}{'first 25%':>12}{'last 25%':>12}")
    for k, lab in [("brier", "Brier score (lower)"), ("log_loss", "Log loss (lower)"),
                   ("ECE", "Calib. error ECE (lower)"), ("accuracy", "Accuracy"),
                   ("approve_default_rate", "Default rate | APPROVE"), ("escalation_rate", "Escalation rate")]:
        print(f"{lab:<24}{str(f[k]):>12}{str(l[k]):>12}")
    print("\nSource reliability: prior -> learned")
    for s in S["final"]["source_reliability"]:
        print(f"  {s:<24}{S['prior']['source_reliability'].get(s, 0):.3f} -> {S['final']['source_reliability'][s]:.3f}"
              f"   ({TRUE_SOURCE_QUALITY.get(s, '?')})")
    print("\nModel weights: prior -> learned   (ground truth in brackets)")
    for k in PRIOR_WEIGHTS:
        print(f"  {k:<18}{S['prior']['weights'][k]:.2f} -> {S['final']['weights'][k]:.2f}   [{TRUE_W[k]:.2f}]")
    print(f"  bias              {S['prior']['bias']:.2f} -> {S['final']['bias']:.2f}   [{TRUE_BIAS:.2f}]")
    print(f"  calibrator        a={S['final']['cal_a']:.2f} b={S['final']['cal_b']:.2f}")
    agg = summarize_attributions(S["attributions"])
    print(f"\nError attribution over {agg['n']} wrong/surprising cases")
    print("  primary causes :", agg["primary_causes"])
    print("  blamed sources :", agg["blamed_sources"])
    ok, idx, msg = eng.log.verify()
    print(f"\nAudit log: {len(eng.log.entries)} chained entries, verify={ok} ({msg})")
    tampered = copy.deepcopy(eng.log.entries)
    tampered[len(tampered) // 2]["payload"]["tampered"] = True
    ok2, idx2, msg2 = AuditLog.verify_entries(tampered)
    print(f"Tamper test (edit one entry): verify={ok2} at seq {idx2} ({msg2})")
    print("\nCalibration (last 25%):")
    for r in l["reliability_diagram"]:
        print(f"  pred {r['bin']}  n={r['n']:<4} mean_pred={r['mean_pred']:.2f} observed={r['observed']:.2f}")
    eng.save_state(os.path.join(out, "engine_state.json"))


def cmd_verify(args) -> None:
    entries = AuditLog.load(args.file)
    ok, idx, msg = AuditLog.verify_entries(entries)
    print(f"{args.file}: entries={len(entries)} ok={ok} first_bad_seq={idx} ({msg})")
    sys.exit(0 if ok else 1)


# =============================================================================
# 10. Self-tests
# =============================================================================


class TrustChainTests(unittest.TestCase):
    def _obs(self, **kw):
        base = [("credit_score", 700, "credit_bureau"), ("income_monthly", 5000, "bank_statements"),
                ("debt_ratio", 0.25, "credit_bureau"), ("identity_verified", True, "kyc_provider"),
                ("sanctions_hit", False, "kyc_provider"), ("requested_amount", 50000, "applicant_self_report"),
                ("employment_years", 5, "applicant_self_report"), ("prior_defaults", 0, "credit_bureau"),
                ("collateral_value", 40000, "applicant_self_report")]
        d = {f: (f, v, s) for f, v, s in base}
        for k, v in kw.items():
            if v is None:
                d.pop(k, None)
            else:
                d[k] = (k, v, d.get(k, (None, None, "credit_bureau"))[2])
        return [{"obs_id": f"O{i}", "feature": f, "value": v, "source": s} for i, (f, v, s) in enumerate(d.values(), 1)]

    def test_clean_case_approves(self):
        t = TrustChainEngine().decide("a", self._obs())
        self.assertEqual(t["decision"]["action"], "APPROVE")

    def test_sanctions_hard_deny(self):
        t = TrustChainEngine().decide("a", self._obs(sanctions_hit=True))
        self.assertEqual(t["decision"]["action"], "DENY")
        self.assertTrue(t["decision"]["decided_by"].startswith("policy:P-001"))

    def test_missing_screening_escalates(self):
        t = TrustChainEngine().decide("a", self._obs(sanctions_hit=None))
        self.assertEqual(t["decision"]["action"], "ESCALATE")

    def test_conflict_detected_and_logged(self):
        o = self._obs() + [{"obs_id": "X", "feature": "income_monthly", "value": 12000, "source": "applicant_self_report"}]
        t = TrustChainEngine().decide("a", o)
        self.assertTrue(any(c["type"] == "SOURCE_DISAGREEMENT" and c["feature"] == "income_monthly"
                            for c in t["conflicts"]))

    def test_missing_info_widens_uncertainty(self):
        e = TrustChainEngine()
        full = e.decide("a", self._obs())
        part = e.decide("b", self._obs(employment_years=None, prior_defaults=None, collateral_value=None))
        wf = full["uncertainty"]["p_good_interval_80"]
        wp = part["uncertainty"]["p_good_interval_80"]
        self.assertGreater(wp[1] - wp[0], wf[1] - wf[0])
        self.assertTrue(part["missing_information"])

    def test_replay_is_deterministic(self):
        e = TrustChainEngine()
        t = e.decide("a", self._obs())
        e.record_outcome("a", True)           # model changes afterwards ...
        self.assertTrue(e.replay_check(t))     # ... but the old trace still replays exactly

    def test_audit_chain_detects_tampering(self):
        e = TrustChainEngine()
        e.decide("a", self._obs())
        e.record_outcome("a", False)
        self.assertTrue(e.log.verify()[0])
        e.log.entries[0]["payload"]["action"] = "DENY"
        self.assertFalse(e.log.verify()[0])

    def test_false_approve_is_attributed_and_learned(self):
        e = TrustChainEngine()
        e.decide("a", self._obs())
        before = e.registry.reliability("credit_bureau")
        rep = e.record_outcome("a", False)
        self.assertEqual(rep["classification"], "FALSE_APPROVE")
        self.assertIn("error_attribution", rep)
        self.assertNotEqual(before, e.registry.reliability("credit_bureau"))
        self.assertEqual(e.version, 2)

    def test_learning_improves_calibration(self):
        _, S = run_simulation(n=600, seed=3)
        self.assertLess(S["last_quarter"]["brier"], S["first_quarter"]["brier"])

    def test_outcome_graph_and_upstream_lineage(self):
        e = TrustChainEngine()
        t = e.decide("g1", self._obs())
        g = e.graphs["g1"]
        dec_up = g.upstream("decision:g1")
        self.assertIn("feat:credit_score", dec_up)
        self.assertIn("src:credit_bureau", dec_up)
        feat_up = g.upstream("feat:credit_score")
        self.assertIn("src:credit_bureau", feat_up)
        self.assertNotIn("feat:debt_ratio", feat_up)
        e.record_outcome("g1", False)
        self.assertIn("outcome:g1", e.graphs["g1"].nodes)
        self.assertTrue(any(n["type"] == "OUTCOME" for n in t["graph"]["nodes"]))

    def test_audit_log_resumes_and_state_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmp:
            log_path = os.path.join(tmp, "audit.jsonl")
            state_path = os.path.join(tmp, "state.json")
            e1 = TrustChainEngine(log_path=log_path)
            e1.decide("c1", self._obs())
            e1.save_state(state_path)
            e2 = TrustChainEngine(log_path=log_path)
            e2.load_state(state_path)
            rep = e2.record_outcome("c1", True)
            self.assertEqual(rep["classification"], "TRUE_APPROVE")
            ok, _, _ = e2.log.verify()
            self.assertTrue(ok)
            self.assertEqual(len(e2.log.entries), 3)

    def test_duplicate_outcome_rejected(self):
        e = TrustChainEngine()
        e.decide("dup", self._obs())
        e.record_outcome("dup", True)
        with self.assertRaises(ValueError):
            e.record_outcome("dup", False)

    def test_same_source_duplicate_does_not_inflate_reliability(self):
        single = self._obs()
        dup = single + [{"obs_id": "DUP", "feature": "credit_score", "value": 700, "source": "credit_bureau"}]
        e = TrustChainEngine()
        t1 = e.decide("s1", single)
        t2 = e.decide("s2", dup)
        r1 = t1["evidence"]["resolved_features"]["credit_score"]["reliability"]
        r2 = t2["evidence"]["resolved_features"]["credit_score"]["reliability"]
        self.assertEqual(r1, r2)

    def test_blocking_policy_prevents_auto_deny(self):
        e = TrustChainEngine()
        t = e.decide("b1", self._obs(credit_score=400, debt_ratio=0.75, identity_verified=False))
        self.assertEqual(t["decision"]["action"], "ESCALATE")
        self.assertEqual(t["decision"]["decided_by"], "policy:P-003")

    def test_replay_uses_trace_config_snapshot(self):
        e = TrustChainEngine()
        t = e.decide("r1", self._obs())
        e.cfg.approve_thr = 0.99
        self.assertTrue(e.replay_check(t))

    def test_invalid_observation_raises(self):
        e = TrustChainEngine()
        with self.assertRaises(ValueError):
            e.decide("bad1", [{"feature": "credit_score", "value": float("nan"), "source": "credit_bureau"}])
        with self.assertRaises(ValueError):
            e.decide("bad2", [{"feature": "credit_score", "value": 700, "source": "credit_bureau", "age_days": -1}])
        with self.assertRaises(ValueError):
            e.decide("bad3", [{"feature": "sanctions_hit", "value": "no", "source": "kyc_provider"}])


def cmd_selftest(_args) -> None:
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(TrustChainTests)
    res = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if res.wasSuccessful() else 1)


def main() -> None:
    ap = argparse.ArgumentParser(description="TrustChain AI - self-auditing decision engine")
    sub = ap.add_subparsers(dest="cmd")
    for name in ("demo", "simulate"):
        sp = sub.add_parser(name)
        sp.add_argument("--n", type=int, default=800)
        sp.add_argument("--seed", type=int, default=7)
        sp.add_argument("--out", default="trustchain_out")
    v = sub.add_parser("verify")
    v.add_argument("file")
    sub.add_parser("selftest")
    args = ap.parse_args()
    {"demo": cmd_demo, "simulate": cmd_simulate, "verify": cmd_verify,
     "selftest": cmd_selftest, None: lambda a: (setattr(a, "n", 800), setattr(a, "seed", 7),
                                                setattr(a, "out", "trustchain_out"), cmd_demo(a))}[args.cmd](args)


if __name__ == "__main__":
    main()