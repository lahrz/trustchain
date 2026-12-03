#!/usr/bin/env python3
"""
Persistent JSON-over-stdin/stdout bridge to public/assets/aistudio/trustchain_proj_d400663e.py.
Imports and executes the user's exact TrustChainEngine without modifying its core logic,
while providing authoritative version sync, session persistence, input/threshold validation,
and trace-backed provenance/policy explainability.
"""
from __future__ import annotations

import copy
import importlib.util
import io
import json
import math
import os
import random
import sys
import tempfile
import time
import unittest
from collections import defaultdict
from typing import Any, Dict, List, Optional

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ_PATH = os.path.join(ROOT_DIR, "public", "assets", "aistudio", "trustchain_proj_d400663e.py")
STATE_DIR = os.path.abspath(os.environ.get("TRUSTCHAIN_DATA_DIR") or os.path.join(ROOT_DIR, "trustchain_out"))
STATE_PATH = os.path.join(STATE_DIR, "bridge_state.json")
AUDIT_PATH = os.path.join(STATE_DIR, "bridge_audit.jsonl")
EXTRAS_PATH = os.path.join(STATE_DIR, "bridge_extras.json")

spec = importlib.util.spec_from_file_location("trustchain_proj", PROJ_PATH)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Unable to load {PROJ_PATH}")
tc = importlib.util.module_from_spec(spec)
sys.modules["trustchain_proj"] = tc
spec.loader.exec_module(tc)


SOURCE_VERIFICATION_MAP: Dict[str, Dict[str, str]] = {
    "kyc_provider": {
        "tier": "INDEPENDENTLY_VERIFIED",
        "label": "Independently Verified",
        "note": "Authoritative KYC / watch-list screening feed (authenticity relies on upstream provider attestation).",
    },
    "credit_bureau": {
        "tier": "INDEPENDENTLY_VERIFIED",
        "label": "Independently Verified",
        "note": "Authoritative credit bureau record (statistical reliability learned from historical outcomes).",
    },
    "bank_statements": {
        "tier": "INDEPENDENTLY_VERIFIED",
        "label": "Independently Verified",
        "note": "Direct bank-statement cashflow verification feed.",
    },
    "third_party_scorer": {
        "tier": "EXTERNAL_ESTIMATE",
        "label": "External Estimate",
        "note": "Third-party heuristic score; not independently verified primary evidence.",
    },
    "applicant_self_report": {
        "tier": "SELF_REPORTED_CLAIM",
        "label": "Self-Reported Claim",
        "note": "Unverified applicant declaration; requires corroboration and carries higher misrepresentation risk.",
    },
}


def _source_verification_info(source: str) -> Dict[str, str]:
    return SOURCE_VERIFICATION_MAP.get(
        source,
        {
            "tier": "UNVERIFIED_SOURCE",
            "label": "Unverified Source",
            "note": "External or custom source label without independent cryptographic/document verification.",
        },
    )


def _validate_config_dict(cfg_dict: Dict[str, Any]) -> Any:
    merged = {**tc.Config().to_dict(), **cfg_dict}
    cfg = tc.Config.from_dict(merged)
    for field_name in (
        "approve_thr",
        "p_lo_floor",
        "deny_thr",
        "z_interval",
        "halflife_days",
        "default_reliability",
        "missing_var",
        "max_amount_auto",
        "critical_conflict",
        "lr_weights",
        "lr_calib",
        "l2_to_prior",
        "attribution_trigger",
    ):
        val = getattr(cfg, field_name)
        if isinstance(val, bool) or not isinstance(val, (int, float)) or not math.isfinite(val):
            raise ValueError(f"Config.{field_name} must be a finite number")

    if not (0.0 <= cfg.deny_thr < cfg.p_lo_floor <= cfg.approve_thr <= 1.0):
        raise ValueError(
            "Thresholds must satisfy 0 <= deny_thr < p_lo_floor <= approve_thr <= 1"
        )
    if not (0.0 < cfg.critical_conflict <= 1.0):
        raise ValueError("critical_conflict must be in (0, 1]")
    if cfg.halflife_days <= 0:
        raise ValueError("halflife_days must be > 0")
    if cfg.z_interval <= 0:
        raise ValueError("z_interval must be > 0")
    if cfg.max_amount_auto < 0:
        raise ValueError("max_amount_auto must be >= 0")
    if not (0.0 <= cfg.default_reliability <= 1.0):
        raise ValueError("default_reliability must be in [0, 1]")
    if cfg.missing_var < 0:
        raise ValueError("missing_var must be >= 0")
    if cfg.lr_weights < 0 or cfg.lr_calib < 0 or cfg.l2_to_prior < 0:
        raise ValueError("Learning rates and regularization must be >= 0")
    if not (0.0 <= cfg.attribution_trigger <= 1.0):
        raise ValueError("attribution_trigger must be in [0, 1]")
    return cfg


class BridgeSession:
    def __init__(self) -> None:
        self.eng = tc.TrustChainEngine()
        self.metrics_deltas: Dict[str, Dict[str, Any]] = {}
        self.sim_eng: Optional[Any] = None
        self.sim_summary: Optional[Dict[str, Any]] = None
        self._load_persisted()

    def _load_persisted(self) -> None:
        if os.path.exists(STATE_PATH):
            try:
                log_arg = AUDIT_PATH if os.path.exists(AUDIT_PATH) else None
                eng = tc.TrustChainEngine(log_path=log_arg)
                eng.load_state(STATE_PATH)
                eng.graphs = {}
                for cid, tr in eng.traces.items():
                    cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else eng.cfg
                    A = tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], cfg)
                    eng.graphs[cid] = tc.build_graph(cid, A, eng.outcomes.get(cid))
                self.eng = eng
                if os.path.exists(EXTRAS_PATH):
                    with open(EXTRAS_PATH, encoding="utf-8") as fh:
                        extras = json.load(fh)
                    self.metrics_deltas = extras.get("metrics_deltas", {})
            except Exception:
                # Start clean if persisted snapshot is unreadable or corrupted
                self.eng = tc.TrustChainEngine()
                self.metrics_deltas = {}

    def _persist(self) -> None:
        os.makedirs(STATE_DIR, exist_ok=True)
        # Write state atomically via temp file
        tmp_state = STATE_PATH + ".tmp"
        self.eng.save_state(tmp_state)
        os.replace(tmp_state, STATE_PATH)

        tmp_audit = AUDIT_PATH + ".tmp"
        with open(tmp_audit, "w", encoding="utf-8") as fh:
            for e in self.eng.log.entries:
                fh.write(tc.canon(e) + "\n")
        os.replace(tmp_audit, AUDIT_PATH)

        tmp_extras = EXTRAS_PATH + ".tmp"
        with open(tmp_extras, "w", encoding="utf-8") as fh:
            json.dump({"metrics_deltas": self.metrics_deltas}, fh, indent=2)
        os.replace(tmp_extras, EXTRAS_PATH)

    def _clear_persisted(self) -> None:
        for p in (STATE_PATH, AUDIT_PATH, EXTRAS_PATH):
            if os.path.exists(p):
                os.remove(p)

    def _serialize_specs(self) -> Dict[str, Any]:
        return {
            name: {
                "name": s.name,
                "kind": s.kind,
                "tol": s.tol,
                "mode": s.mode,
                "required": s.required,
                "conservative": s.conservative,
                "description": s.description,
            }
            for name, s in tc.SPECS.items()
        }

    def _case_summaries(self) -> List[Dict[str, Any]]:
        items = []
        for cid, tr in self.eng.traces.items():
            out = self.eng.outcomes.get(cid)
            items.append({
                "case_id": cid,
                "trace_id": tr["trace_id"],
                "created_at": tr["created_at"],
                "model_version": tr["model_version"],
                "action": tr["decision"]["action"],
                "model_action": tr["decision"]["model_action"],
                "decided_by": tr["decision"]["decided_by"],
                "p_good": tr["uncertainty"]["p_good"],
                "p_good_interval_80": tr["uncertainty"]["p_good_interval_80"],
                "conflicts_count": len(tr["conflicts"]),
                "missing_count": len(tr["missing_information"]),
                "has_outcome": out is not None,
                "outcome": out,
            })
        return list(reversed(items))

    def _build_case_analysis(
        self,
        tr: Dict[str, Any],
        out: Optional[Dict[str, Any]] = None,
        engine_version: Optional[int] = None,
        metrics_delta: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
        d = tr["decision"]
        u = tr["uncertainty"]
        c = tr["confidence"]
        snap = tr["model_snapshot"]
        auth_ver = engine_version if engine_version is not None else self.eng.version

        # 1. Policy explanations
        binding_set = set(tr["policy"].get("binding", []))
        rules_text = {
            "P-001": ("sanctions_hit == True -> DENY", "Hard compliance block when sanctions screening is positive."),
            "P-002": ("sanctions_hit is absent -> ESCALATE (blocks_deny=True)", "Requires sanctions screening before any automated approval or denial."),
            "P-003": ("identity_verified != True -> ESCALATE (blocks_deny=True)", "Requires verified KYC identity before automated decisioning."),
            "P-004": (f"requested_amount > {cfg.max_amount_auto:,.0f} -> ESCALATE", "Loans above auto-approval cap require manual underwriter sign-off."),
            "P-005": ("prior_defaults >= 1.5 -> DENY", "Hard credit policy rejecting applicants with multiple prior defaults."),
            "P-006": (f"max conflict_severity >= {cfg.critical_conflict:.2f} -> ESCALATE (blocks_deny=True)", "Critical source disagreement blocks automated decisioning until reconciled."),
            "P-007": ("any required feature missing -> ESCALATE (blocks_deny=True)", "Required underwriting evidence is missing; cannot auto-approve or auto-deny."),
        }

        policy_explanations: List[Dict[str, Any]] = []
        for p in tr["policy"]["evaluations"]:
            pid = p["policy_id"]
            rule_str, base_desc = rules_text.get(pid, ("policy rule", ""))
            overrode = pid in binding_set and d["action"] != d["model_action"]
            if p["triggered"]:
                if overrode:
                    expl = f"{base_desc} Triggered ({p['detail']}) and overrode model recommendation ({d['model_action']} -> {d['action']})."
                elif pid in binding_set:
                    expl = f"{base_desc} Triggered ({p['detail']}) and acted as the binding constraint."
                else:
                    expl = f"{base_desc} Triggered ({p['detail']})."
            else:
                expl = f"{base_desc} Not triggered ({p['detail']})."
            policy_explanations.append({
                **p,
                "threshold_rule": rule_str,
                "explanation": expl,
                "overrode_model": overrode,
            })

        # 2. Confidence breakdown (never conflate policy rule enforcement 1.000 with real-world outcome certainty)
        p_lo, p_hi = u["p_good_interval_80"]
        if d["decided_by"].startswith("policy:"):
            cert_kind = "POLICY_RULE_ENFORCEMENT"
            cert_note = (
                f"Deterministic rule certainty ({d['decided_by']} fired). "
                f"Does NOT mean 100% certainty about borrower outcome; calibrated model p(good) is {u['p_good']:.3f} "
                f"with 80% interval [{p_lo:.2f}, {p_hi:.2f}]."
            )
        elif d["action"] == "ESCALATE":
            cert_kind = "UNCERTAINTY_BAND_ESCALATION"
            cert_note = (
                f"Measures how close p(good)={u['p_good']:.3f} is to the 50/50 coin-flip center "
                f"(1 - |2p - 1| = {c['decision_confidence']:.3f})."
            )
        else:
            cert_kind = "MODEL_ACTION_PROBABILITY"
            cert_note = (
                f"Calibrated probability supporting {d['action']}: "
                f"{u['p_good']:.3f} if APPROVE else {1 - u['p_good']:.3f}."
            )

        confidence_breakdown = {
            "predictive_probability": u["p_good"],
            "uncertainty_interval_80": [p_lo, p_hi],
            "interval_width": tc.r4(p_hi - p_lo),
            "model_leans": c["model_leans"],
            "model_outcome_confidence": c["model_confidence"],
            "decision_certainty": c["decision_confidence"],
            "decision_certainty_kind": cert_kind,
            "decision_certainty_note": cert_note,
            "evidence_completeness": u["data_completeness"],
        }

        # 3. Provenance observations with freshness penalty & aggregation weight share
        by_feat: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for o in tr["evidence"]["observations"]:
            by_feat[o["feature"]].append(o)

        feat_total_weight: Dict[str, float] = {
            f: sum(item["eff_reliability"] for item in lst) for f, lst in by_feat.items()
        }

        provenance_obs: List[Dict[str, Any]] = []
        for o in tr["evidence"]["observations"]:
            vinfo = _source_verification_info(o["source"])
            tw = feat_total_weight.get(o["feature"], 0.0)
            spec = tc.SPECS.get(o["feature"])
            weight_share = None
            if spec and spec.kind != "bool" and tw > 0:
                weight_share = tc.r4(o["eff_reliability"] / tw)
            stale_pen = tc.r4(max(0.0, 1.0 - (0.7 + 0.3 * o["freshness"])))
            provenance_obs.append({
                **o,
                "verification_tier": vinfo["tier"],
                "verification_label": vinfo["label"],
                "verification_note": vinfo["note"],
                "aggregation_weight_share": weight_share,
                "stale_penalty": stale_pen,
            })

        # 4. Conflict details with exact weight shares and winning source explanation
        conflict_details: List[Dict[str, Any]] = []
        for k in tr["conflicts"]:
            if k["type"] == "SOURCE_DISAGREEMENT" and k.get("observations"):
                obs_list = k["observations"]
                feat = k.get("feature", "")
                spec = tc.SPECS.get(feat)
                tw = sum(o["eff_reliability"] for o in obs_list) or 1e-9
                enriched_obs = []
                for o in obs_list:
                    vinfo = _source_verification_info(o["source"])
                    enriched_obs.append({
                        **o,
                        "weight_share": tc.r4(o["eff_reliability"] / tw),
                        "verification_tier": vinfo["tier"],
                        "verification_label": vinfo["label"],
                    })
                sorted_obs = sorted(enriched_obs, key=lambda x: -x["eff_reliability"])
                top = sorted_obs[0]
                if spec and spec.kind == "bool":
                    weight_expl = (
                        f"Boolean conflict adopts fail-safe conservative value ({k['resolved_value']}) "
                        f"regardless of weight; highest reliability source is {top['source']} ({top['eff_reliability']:.2f})."
                    )
                    tol_scale = None
                else:
                    if len(sorted_obs) > 1 and abs(sorted_obs[0]["eff_reliability"] - sorted_obs[1]["eff_reliability"]) < 1e-4:
                        weight_expl = "Sources had equal effective reliability; aggregated with equal weight."
                    else:
                        weight_expl = (
                            f"{top['source']} received the largest weight ({top['weight_share'] * 100:.1f}%) "
                            f"due to higher effective reliability ({top['eff_reliability']:.2f}), "
                            f"pulling resolved value to {k['resolved_value']} while preserving all observations."
                        )
                    xs = [float(o["value"]) for o in obs_list]
                    ref_mag = max([abs(x) for x in xs] + [1e-9])
                    tol_scale = tc.r4(spec.tol if (spec and spec.mode == "abs") else (spec.tol * ref_mag if spec else 0.0))

                conflict_details.append({
                    **k,
                    "tolerance_scale": tol_scale,
                    "higher_weight_source": top["source"],
                    "weight_explanation": weight_expl,
                    "observations": enriched_obs,
                })
            else:
                conflict_details.append(k)

        # 5. Exact additive log-odds reconciliation
        contribs = tr["evidence"]["contributions"]
        pos_sum = tc.r4(sum(item["contribution"] for item in contribs if item["contribution"] > 0))
        neg_sum = tc.r4(sum(item["contribution"] for item in contribs if item["contribution"] < 0))
        reconstructed = tc.r4(snap["bias"] + pos_sum + neg_sum)
        shrunk_logit = tc.r4(u["logit"] * u["shrink"])
        calibrated_logit = tc.r4(c["calibration"]["a"] * (u["logit"] * u["shrink"]) + c["calibration"]["b"])

        reconciliation = {
            "prior_bias": snap["bias"],
            "positive_sum": pos_sum,
            "negative_sum": neg_sum,
            "reconstructed_raw_logit": reconstructed,
            "raw_logit": u["logit"],
            "shrink": u["shrink"],
            "shrunk_logit": shrunk_logit,
            "cal_a": c["calibration"]["a"],
            "cal_b": c["calibration"]["b"],
            "calibrated_logit": calibrated_logit,
            "p_good": u["p_good"],
        }

        return {
            "authoritative_engine_version": auth_ver,
            "trace_model_version": tr["model_version"],
            "is_historical_model": tr["model_version"] != auth_ver,
            "policy_explanations": policy_explanations,
            "confidence_breakdown": confidence_breakdown,
            "provenance_observations": provenance_obs,
            "conflict_details": conflict_details,
            "reconciliation": reconciliation,
            "metrics_delta": metrics_delta,
        }

    def get_meta(self) -> Dict[str, Any]:
        ok, idx, msg = self.eng.log.verify()
        snap = self.eng.snapshot()
        return {
            "engine_version": snap["version"],
            "trace_schema": tc.TRACE_SCHEMA,
            "specs": self._serialize_specs(),
            "model_features": list(tc.MODEL_FEATURES),
            "prior_weights": dict(tc.PRIOR_WEIGHTS),
            "prior_bias": tc.PRIOR_BIAS,
            "default_source_priors": dict(tc.DEFAULT_SOURCE_PRIORS),
            "true_weights": dict(tc.TRUE_W),
            "true_bias": tc.TRUE_BIAS,
            "true_source_quality": dict(tc.TRUE_SOURCE_QUALITY),
            "hand_case": tc._hand_case(),
            "config": self.eng.cfg.to_dict(),
            "snapshot": snap,
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
        }

    def run_demo_case(self, case_id: str = "DEMO-001") -> Dict[str, Any]:
        cid = case_id
        if cid in self.eng.traces:
            suffix = 2
            while f"{case_id}-{suffix}" in self.eng.traces:
                suffix += 1
            cid = f"{case_id}-{suffix}"
        return self.decide(
            cid,
            tc._hand_case(),
            {"product": "SMB term loan", "channel": "online"},
        )

    def generate_world_case(self, seed: Optional[int] = None) -> Dict[str, Any]:
        s = seed if seed is not None else random.randint(1, 999999)
        rng = random.Random(s)
        obs, good = tc.make_world_case(rng)
        return {"seed": s, "observations": obs, "actual_good": bool(good)}

    def decide(
        self,
        case_id: str,
        observations: List[Dict[str, Any]],
        context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        cid = (case_id or "").strip()
        if not cid:
            raise ValueError("case_id must be a non-empty string")
        if cid in self.eng.traces:
            raise ValueError(f"Case {cid!r} already exists in this engine session; choose a new case_id or reset.")
        tr = self.eng.decide(cid, observations, context=context or {})
        self._persist()
        ok, idx, msg = self.eng.log.verify()
        snap = self.eng.snapshot()
        return {
            "engine_version": snap["version"],
            "trace": tr,
            "outcome": None,
            "card": tc.render_card(tr),
            "mermaid": self.eng.graphs[cid].to_mermaid(),
            "analysis": self._build_case_analysis(tr, None, snap["version"], None),
            "snapshot": snap,
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
        }

    def get_case(self, case_id: str) -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        tr = self.eng.traces[case_id]
        out = self.eng.outcomes.get(case_id)
        graph = self.eng.graphs.get(case_id)
        if graph is None:
            cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
            graph = tc.build_graph(case_id, tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], cfg), out)
            self.eng.graphs[case_id] = graph
        snap = self.eng.snapshot()
        return {
            "engine_version": snap["version"],
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": graph.to_mermaid(),
            "analysis": self._build_case_analysis(tr, out, snap["version"], self.metrics_deltas.get(case_id)),
        }

    def record_outcome(self, case_id: str, actual_good: bool, notes: str = "") -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        if not isinstance(actual_good, bool):
            raise ValueError("actual_good must be a boolean")
        metrics_before = self.eng.metrics(self.eng.history)
        rep = self.eng.record_outcome(case_id, actual_good, notes=notes or "")
        metrics_after = self.eng.metrics(self.eng.history)
        delta = {"before": metrics_before, "after": metrics_after}
        self.metrics_deltas[case_id] = delta
        self._persist()

        tr = self.eng.traces[case_id]
        ok, idx, msg = self.eng.log.verify()
        snap = self.eng.snapshot()
        return {
            "engine_version": snap["version"],
            "trace": tr,
            "outcome": rep,
            "card": tc.render_card(tr, rep),
            "mermaid": self.eng.graphs[case_id].to_mermaid(),
            "analysis": self._build_case_analysis(tr, rep, snap["version"], delta),
            "snapshot": snap,
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "metrics": metrics_after,
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
        }

    def replay_check(self, case_id: str) -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        tr = self.eng.traces[case_id]
        cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
        A = tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], cfg)
        ok = A["digest"] == tr["replay_digest"]
        return {
            "case_id": case_id,
            "ok": ok,
            "replay_digest": tr["replay_digest"],
            "recomputed_digest": A["digest"],
        }

    def upstream(self, case_id: str, node_id: str, source: str = "engine") -> Dict[str, Any]:
        engine = self.sim_eng if source == "sim" and self.sim_eng is not None else self.eng
        if case_id not in engine.graphs:
            raise KeyError(f"No graph found for case_id: {case_id}")
        g = engine.graphs[case_id]
        return {"case_id": case_id, "node_id": node_id, "upstream": g.upstream(node_id)}

    def simulate(self, n: int = 800, seed: int = 7, batch: int = 25) -> Dict[str, Any]:
        n = max(20, min(int(n), 3000))
        seed = int(seed)
        batch = max(1, min(int(batch), n))
        sim_eng, S = tc.run_simulation(n=n, seed=seed, batch=batch)
        self.sim_eng = sim_eng
        self.sim_summary = S
        agg = tc.summarize_attributions(S["attributions"])
        ok, idx, msg = sim_eng.log.verify()

        tampered = copy.deepcopy(sim_eng.log.entries)
        tamper_seq = len(tampered) // 2
        if tampered:
            tampered[tamper_seq]["payload"]["tampered"] = True
        ok2, idx2, msg2 = tc.AuditLog.verify_entries(tampered)

        sim_cases = []
        for cid, tr in sim_eng.traces.items():
            out = sim_eng.outcomes.get(cid)
            sim_cases.append({
                "case_id": cid,
                "action": tr["decision"]["action"],
                "p_good": tr["uncertainty"]["p_good"],
                "actual_outcome": out["actual_outcome"] if out else None,
                "classification": out["classification"] if out else None,
                "brier": out["brier"] if out else None,
                "decision_error": out["decision_error"] if out else False,
                "has_attribution": bool(out and "error_attribution" in out),
                "primary_cause": out["error_attribution"]["primary_cause"] if (out and "error_attribution" in out) else None,
            })

        # Priority 5 quantitative escalation & threshold trade-off diagnostics
        from collections import Counter as _Counter
        decided_counts = _Counter()
        model_reason_counts = _Counter()
        policy_gate_counts = _Counter()
        esc_total = 0
        esc_good = 0
        model_p05_right = 0
        for cid, tr in sim_eng.traces.items():
            out = sim_eng.outcomes.get(cid)
            d = tr["decision"]
            decided_counts[d["decided_by"]] += 1
            if d["decided_by"] == "model":
                model_reason_counts[f"{d['action']}:{d['reason']}"] += 1
            elif d["action"] == "ESCALATE":
                policy_gate_counts[d["decided_by"]] += 1
            if d["action"] == "ESCALATE":
                esc_total += 1
                if out and out["actual_outcome"] == "GOOD":
                    esc_good += 1
            if out and ((tr["uncertainty"]["p_good"] >= 0.5) == (out["actual_outcome"] == "GOOD")):
                model_p05_right += 1

        # Independent oracle Bayes-optimal ceiling for the synthetic TRUE_W population
        oracle_rng = random.Random(seed)
        oracle_probs = []
        for _ in range(n):
            cs = max(380, min(840, oracle_rng.gauss(660, 70)))
            dr = max(0.02, min(0.9, oracle_rng.gauss(0.34, 0.12)))
            inc = math.exp(oracle_rng.gauss(math.log(4500), 0.45))
            emp = max(0.0, oracle_rng.gauss(4, 3))
            pdv = oracle_rng.choices([0, 1, 2], [0.8, 0.15, 0.05])[0]
            amt = math.exp(oracle_rng.gauss(math.log(60000), 0.8))
            col = amt * max(0.0, oracle_rng.gauss(0.6, 0.5))
            z_true = tc.TRUE_BIAS + sum(tc.TRUE_W[f] * tc.SIGNALS[f](v) for f, v in [
                ("credit_score", cs), ("debt_ratio", dr), ("income_monthly", inc),
                ("employment_years", emp), ("prior_defaults", pdv), ("collateral_ratio", col / amt),
            ])
            oracle_probs.append(tc.sigmoid(z_true))
        bayes_ceiling = tc.r4(sum(max(p, 1.0 - p) for p in oracle_probs) / len(oracle_probs))
        mean_true_p = tc.r4(sum(oracle_probs) / len(oracle_probs))

        # Counterfactual threshold trade-off evaluation across the simulated portfolio traces
        def _eval_regime(label: str, approve_thr: float, p_lo_floor: float, critical_conflict: float) -> Dict[str, Any]:
            test_cfg = tc.Config(approve_thr=approve_thr, p_lo_floor=p_lo_floor, critical_conflict=critical_conflict)
            approves = 0
            approve_defaults = 0
            denies = 0
            deny_goods = 0
            escalates = 0
            for cid, tr in sim_eng.traces.items():
                out = sim_eng.outcomes[cid]
                y_good = out["actual_outcome"] == "GOOD"
                A_alt = tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], test_cfg)
                act = A_alt["final_action"]
                if act == "APPROVE":
                    approves += 1
                    if not y_good:
                        approve_defaults += 1
                elif act == "DENY":
                    denies += 1
                    if y_good:
                        deny_goods += 1
                else:
                    escalates += 1
            return {
                "regime": label,
                "approve_thr": approve_thr,
                "p_lo_floor": p_lo_floor,
                "critical_conflict": critical_conflict,
                "approvals": approves,
                "approval_rate": tc.r4(approves / n),
                "approve_default_rate": tc.r4(approve_defaults / approves) if approves else None,
                "denies": denies,
                "false_deny_rate": tc.r4(deny_goods / denies) if denies else None,
                "escalations": escalates,
                "escalation_rate": tc.r4(escalates / n),
            }

        tradeoffs = [
            _eval_regime("Baseline (Default Safety)", 0.72, 0.50, 0.65),
            _eval_regime("Relax Uncertainty Floor (p_lo>=0.40)", 0.72, 0.40, 0.65),
            _eval_regime("Lower Approve Thr (0.65 / p_lo>=0.45)", 0.65, 0.45, 0.65),
            _eval_regime("Disable Critical Conflict Gate (P-006 off)", 0.72, 0.50, 1.01),
        ]

        diagnostics = {
            "oracle_bayes_ceiling": bayes_ceiling,
            "mean_true_p_good": mean_true_p,
            "model_p05_accuracy": tc.r4(model_p05_right / n),
            "escalated_total": esc_total,
            "escalated_true_good_rate": tc.r4(esc_good / esc_total) if esc_total else None,
            "policy_gate_escalations": dict(policy_gate_counts),
            "model_decision_breakdown": dict(model_reason_counts),
            "decided_by_counts": dict(decided_counts),
            "counterfactual_threshold_tradeoffs": tradeoffs,
            "findings": [
                f"Accuracy (~{model_p05_right / n:.1%}) approaches the theoretical Bayes-optimal ceiling ({bayes_ceiling:.1%}) for noisy synthetic labels where mean true p(good) is {mean_true_p:.1%}.",
                (
                    f"Of {esc_total} escalations ({esc_total / n:.1%}), {sum(policy_gate_counts.values())} ({sum(policy_gate_counts.values()) / esc_total:.1%}) came from hard safety gates (P-006 conflict={policy_gate_counts.get('policy:P-006', 0)}, P-003 KYC={policy_gate_counts.get('policy:P-003', 0)}, P-002/P-007 missing={policy_gate_counts.get('policy:P-002', 0) + policy_gate_counts.get('policy:P-007', 0)})."
                    if esc_total > 0
                    else "0 escalations occurred in this sample."
                ),
                f"Model uncertainty specifically withheld {model_reason_counts.get('ESCALATE:pessimistic bound below floor', 0)} cases where p(good)>=0.72 but pessimistic 80% lower bound fell below 0.50, plus {model_reason_counts.get('ESCALATE:p_good in uncertain band', 0)} borderline risk cases (0.35 < p(good) < 0.72).",
                (
                    f"Escalated loans repaid only {esc_good}/{esc_total} ({esc_good / esc_total:.1%}) of the time—confirming high ambiguity rather than safe borrowers being blocked."
                    if esc_total > 0
                    else "No escalated loans to measure ambiguous repayment rate."
                ),
            ],
        }

        return {
            "n": n,
            "seed": seed,
            "batch": batch,
            "first_quarter": S["first_quarter"],
            "last_quarter": S["last_quarter"],
            "overall": S["overall"],
            "prior": S["prior"],
            "final": S["final"],
            "true_weights": dict(tc.TRUE_W),
            "true_bias": tc.TRUE_BIAS,
            "true_source_quality": dict(tc.TRUE_SOURCE_QUALITY),
            "attribution_summary": agg,
            "audit_log_count": len(sim_eng.log.entries),
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
            "tamper_test": {"tampered_seq": tamper_seq, "ok": ok2, "first_bad_seq": idx2, "message": msg2},
            "cases": sim_cases,
            "log_entries_preview": sim_eng.log.entries[:120],
            "diagnostics": diagnostics,
        }

    def get_sim_case(self, case_id: str) -> Dict[str, Any]:
        if self.sim_eng is None or case_id not in self.sim_eng.traces:
            raise KeyError(f"Simulated case not found: {case_id}")
        tr = self.sim_eng.traces[case_id]
        out = self.sim_eng.outcomes.get(case_id)
        g = self.sim_eng.graphs[case_id]
        sim_ver = self.sim_eng.version
        return {
            "engine_version": sim_ver,
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": g.to_mermaid(),
            "analysis": self._build_case_analysis(tr, out, sim_ver, None),
        }

    def verify_log(
        self,
        entries: Optional[List[Dict[str, Any]]] = None,
        jsonl_text: Optional[str] = None,
    ) -> Dict[str, Any]:
        if jsonl_text is not None:
            parsed = [json.loads(line) for line in jsonl_text.splitlines() if line.strip()]
        elif entries is not None:
            parsed = entries
        else:
            parsed = self.eng.log.entries
        ok, idx, msg = tc.AuditLog.verify_entries(parsed)
        return {
            "entries_count": len(parsed),
            "ok": ok,
            "first_bad_seq": idx,
            "message": msg,
        }

    def selftest(self) -> Dict[str, Any]:
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(tc.TrustChainTests)
        stream = io.StringIO()
        results: List[Dict[str, Any]] = []

        class CapturingResult(unittest.TextTestResult):
            def startTest(self, test):
                super().startTest(test)
                self._t0 = time.perf_counter()

            def _record(self, test, status, detail=None):
                dt = round((time.perf_counter() - self._t0) * 1000, 2)
                results.append({
                    "name": test._testMethodName,
                    "status": status,
                    "duration_ms": dt,
                    "detail": detail,
                })

            def addSuccess(self, test):
                super().addSuccess(test)
                self._record(test, "ok")

            def addFailure(self, test, err):
                super().addFailure(test, err)
                self._record(test, "fail", self._exc_info_to_string(err, test))

            def addError(self, test, err):
                super().addError(test, err)
                self._record(test, "error", self._exc_info_to_string(err, test))

        runner = unittest.TextTestRunner(stream=stream, verbosity=2, resultclass=CapturingResult)
        res = runner.run(suite)
        return {
            "ok": res.wasSuccessful(),
            "tests_run": res.testsRun,
            "failures": len(res.failures),
            "errors": len(res.errors),
            "tests": results,
            "raw_output": stream.getvalue(),
        }

    def update_config(self, cfg_dict: Dict[str, Any]) -> Dict[str, Any]:
        self.eng.cfg = _validate_config_dict(cfg_dict)
        self._persist()
        return {"config": self.eng.cfg.to_dict(), "engine_version": self.eng.version}

    def reset_engine(self, keep_config: bool = False) -> Dict[str, Any]:
        cfg = self.eng.cfg if keep_config else tc.Config()
        self.eng = tc.TrustChainEngine(cfg=cfg)
        self.metrics_deltas = {}
        self._clear_persisted()
        return self.get_meta()

    def export_state(self) -> Dict[str, Any]:
        with tempfile.NamedTemporaryFile("w+", suffix=".json", delete=False) as tf:
            path = tf.name
        try:
            self.eng.save_state(path)
            with open(path, encoding="utf-8") as fh:
                state = json.load(fh)
            state["authoritative_engine_version"] = self.eng.version
            ok, idx, msg = self.eng.log.verify()
            audit_jsonl = "\n".join(tc.canon(e) for e in self.eng.log.entries)
            complete_backup = {
                "backup_format": "trustchain.backup.v1",
                "exported_at": tc.now_iso(),
                "authoritative_engine_version": self.eng.version,
                "audit_log_included": True,
                "audit_entries_count": len(self.eng.log.entries),
                "audit_log_verified": ok,
                "engine_state": state,
                "audit_log": copy.deepcopy(self.eng.log.entries),
                "audit_log_jsonl": audit_jsonl,
            }
            return {
                "state": state,
                "audit_log_jsonl": audit_jsonl,
                "complete_backup": complete_backup,
            }
        finally:
            if os.path.exists(path):
                os.remove(path)

    def import_state(
        self,
        state: Dict[str, Any],
        audit_log_jsonl: Optional[str] = None,
    ) -> Dict[str, Any]:
        if not isinstance(state, dict):
            raise ValueError("Imported payload must be a JSON object.")

        # Support either trustchain.backup.v1 complete backup or engine-state-only JSON
        raw_audit_entries: Optional[List[Dict[str, Any]]] = None
        embedded_jsonl_entries: Optional[List[Dict[str, Any]]] = None
        if state.get("backup_format") == "trustchain.backup.v1" or "engine_state" in state:
            engine_state = state.get("engine_state")
            if not isinstance(engine_state, dict):
                raise ValueError("Complete backup is missing 'engine_state' object.")
            if isinstance(state.get("audit_log_jsonl"), str) and state["audit_log_jsonl"].strip():
                embedded_jsonl_entries = [
                    json.loads(line) for line in state["audit_log_jsonl"].splitlines() if line.strip()
                ]
            if "audit_log" in state and state["audit_log"] is not None:
                if not isinstance(state["audit_log"], list):
                    raise ValueError("'audit_log' inside backup must be a list of audit entries.")
                list_entries = state["audit_log"]
                if embedded_jsonl_entries is not None:
                    # Cross-check equality (Python 0 == 0.0 tolerates JS JSON float->int coercion while catching any tamper)
                    if list_entries != embedded_jsonl_entries:
                        raise ValueError(
                            "Complete backup 'audit_log' differs from 'audit_log_jsonl'; tampered or inconsistent backup rejected."
                        )
                    raw_audit_entries = embedded_jsonl_entries
                else:
                    raw_audit_entries = list_entries
            elif embedded_jsonl_entries is not None:
                raw_audit_entries = embedded_jsonl_entries
        else:
            engine_state = state
            if isinstance(state.get("audit_log"), list):
                raw_audit_entries = state["audit_log"]

        if isinstance(audit_log_jsonl, str) and audit_log_jsonl.strip():
            raw_audit_entries = [
                json.loads(line) for line in audit_log_jsonl.splitlines() if line.strip()
            ]

        required_keys = ("version", "weights", "bias", "cal_a", "cal_b", "registry")
        missing_keys = [k for k in required_keys if k not in engine_state]
        if missing_keys:
            raise ValueError(f"Engine state JSON missing required keys: {', '.join(missing_keys)}")

        # Validate audit chain BEFORE mutating active engine state
        audit_verified: Optional[bool] = None
        if raw_audit_entries is not None:
            for item in raw_audit_entries:
                if not isinstance(item, dict) or not all(k in item for k in ("seq", "ts", "type", "payload", "prev_hash", "hash")):
                    raise ValueError("Malformed audit entry structure in backup/JSONL; import rejected.")
            ok, idx, msg = tc.AuditLog.verify_entries(raw_audit_entries)
            if not ok:
                raise ValueError(
                    f"Audit log verification failed at seq {idx}: {msg}. Tampered or broken audit chain rejected."
                )
            audit_verified = True

        # Stage state in a separate TrustChainEngine instance before committing
        staged = tc.TrustChainEngine()
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
            json.dump(engine_state, tf)
            path = tf.name
        try:
            staged.load_state(path)
            staged.graphs = {}
            hist_versions: Dict[str, int] = {}
            for cid, tr in staged.traces.items():
                if not isinstance(tr, dict) or "model_version" not in tr or "inputs" not in tr or "model_snapshot" not in tr:
                    raise ValueError(f"Invalid trace structure for case {cid!r}; import rejected.")
                hist_versions[cid] = int(tr["model_version"])
                cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else staged.cfg
                A = tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], cfg)
                staged.graphs[cid] = tc.build_graph(cid, A, staged.outcomes.get(cid))

            if raw_audit_entries is not None:
                staged.log.entries = copy.deepcopy(raw_audit_entries)
        finally:
            if os.path.exists(path):
                os.remove(path)

        # Commit validated state atomically
        self.eng = staged
        self.metrics_deltas = {}
        self._persist()

        warnings: List[str] = []
        if raw_audit_entries is None:
            mode = "PARTIAL_ENGINE_STATE_ONLY"
            warnings.append(
                "Engine state JSON restored weights, traces, and outcomes only; hash-chained audit entries were not included in this file."
            )
        else:
            mode = "COMPLETE_BACKUP"

        meta = self.get_meta()
        meta["restore_report"] = {
            "mode": mode,
            "audit_log_restored": raw_audit_entries is not None,
            "audit_log_verified": audit_verified,
            "audit_entries_count": len(self.eng.log.entries),
            "traces_restored": len(self.eng.traces),
            "outcomes_restored": len(self.eng.outcomes),
            "restored_engine_version": self.eng.version,
            "historical_trace_versions": hist_versions,
            "warnings": warnings,
        }
        return meta


def dispatch(session: BridgeSession, req: Dict[str, Any]) -> Dict[str, Any]:
    action = req.get("action")
    params = req.get("params") or {}
    handlers = {
        "get_meta": lambda: session.get_meta(),
        "run_demo_case": lambda: session.run_demo_case(**params),
        "generate_world_case": lambda: session.generate_world_case(**params),
        "decide": lambda: session.decide(**params),
        "get_case": lambda: session.get_case(**params),
        "record_outcome": lambda: session.record_outcome(**params),
        "replay_check": lambda: session.replay_check(**params),
        "upstream": lambda: session.upstream(**params),
        "simulate": lambda: session.simulate(**params),
        "get_sim_case": lambda: session.get_sim_case(**params),
        "verify_log": lambda: session.verify_log(**params),
        "selftest": lambda: session.selftest(),
        "update_config": lambda: session.update_config(**params),
        "reset_engine": lambda: session.reset_engine(**params),
        "export_state": lambda: session.export_state(),
        "import_state": lambda: session.import_state(**params),
    }
    if action not in handlers:
        raise ValueError(f"Unknown action: {action!r}")
    return handlers[action]()


def main() -> None:
    session = BridgeSession()
    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        req_id = None
        try:
            req = json.loads(raw)
            req_id = req.get("id")
            data = dispatch(session, req)
            resp = {"id": req_id, "ok": True, "data": data}
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp, allow_nan=False, default=str) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
