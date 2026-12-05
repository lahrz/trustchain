#!/usr/bin/env python3
"""
Persistent JSON-over-stdin/stdout bridge to public/assets/aistudio/trustchain_proj_d400663e.py.
Imports and executes the user's exact TrustChainEngine without modifying its core logic,
while providing authoritative version sync, session persistence, input/threshold validation,
evidence quality intelligence, counterfactual simulation, robustness analysis, model governance,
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
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ_PATH = os.path.join(ROOT_DIR, "public", "assets", "aistudio", "trustchain_proj_d400663e.py")
STATE_DIR = os.path.abspath(
    os.environ.get("TRUSTCHAIN_DATA_DIR") or os.path.join(tempfile.gettempdir(), "trustchain_out")
)
STATE_PATH = os.path.join(STATE_DIR, "bridge_state.json")
AUDIT_PATH = os.path.join(STATE_DIR, "bridge_audit.jsonl")
EXTRAS_PATH = os.path.join(STATE_DIR, "bridge_extras.json")

VALIDATION_CACHE_PATH = os.path.join(STATE_DIR, "validation_report_cache.json")
VAL_LAB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "validation_lab.py")

spec = importlib.util.spec_from_file_location("trustchain_proj", PROJ_PATH)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Unable to load {PROJ_PATH}")
tc = importlib.util.module_from_spec(spec)
sys.modules["trustchain_proj"] = tc
spec.loader.exec_module(tc)

val_spec = importlib.util.spec_from_file_location("validation_lab", VAL_LAB_PATH)
if val_spec is None or val_spec.loader is None:
    raise RuntimeError(f"Unable to load {VAL_LAB_PATH}")
vlab = importlib.util.module_from_spec(val_spec)
sys.modules["validation_lab"] = vlab
val_spec.loader.exec_module(vlab)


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
        raise ValueError("Thresholds must satisfy 0 <= deny_thr < p_lo_floor <= approve_thr <= 1")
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


def _showcase_observations() -> Dict[str, Dict[str, Any]]:
    clean_obs = [
        {"obs_id": "O1", "feature": "credit_score", "value": 710, "source": "credit_bureau", "age_days": 4},
        {"obs_id": "O2", "feature": "income_monthly", "value": 5400, "source": "bank_statements", "age_days": 4},
        {"obs_id": "O3", "feature": "debt_ratio", "value": 0.24, "source": "credit_bureau", "age_days": 4},
        {"obs_id": "O4", "feature": "identity_verified", "value": True, "source": "kyc_provider", "age_days": 1},
        {"obs_id": "O5", "feature": "sanctions_hit", "value": False, "source": "kyc_provider", "age_days": 1},
        {"obs_id": "O6", "feature": "requested_amount", "value": 45000, "source": "applicant_self_report", "age_days": 2},
        {"obs_id": "O7", "feature": "employment_years", "value": 6, "source": "applicant_self_report", "age_days": 2},
        {"obs_id": "O8", "feature": "prior_defaults", "value": 0, "source": "credit_bureau", "age_days": 4},
        {"obs_id": "O9", "feature": "collateral_value", "value": 45000, "source": "bank_statements", "age_days": 4},
    ]
    sanctions_obs = [dict(o, value=True) if o["feature"] == "sanctions_hit" else dict(o) for o in clean_obs]
    return {
        "CLEAN-001": {
            "observations": clean_obs,
            "context": {"product": "SMB term loan", "channel": "online", "scenario": "clean_approval"},
        },
        "SANC-002": {
            "observations": sanctions_obs,
            "context": {"product": "SMB term loan", "channel": "online", "scenario": "sanctions_hard_deny"},
        },
        "DEMO-001": {
            "observations": tc._hand_case(),
            "context": {"product": "SMB term loan", "channel": "online", "scenario": "conflict_escalation"},
        },
    }


class BridgeSession:
    def __init__(self) -> None:
        self.eng = tc.TrustChainEngine()
        self.metrics_deltas: Dict[str, Dict[str, Any]] = {}
        self.model_registry: List[Dict[str, Any]] = [self._make_registry_entry("Initial prior model & source beliefs")]
        self.sim_eng: Optional[Any] = None
        self.sim_summary: Optional[Dict[str, Any]] = None
        self._load_persisted()

    def _make_registry_entry(
        self,
        reason: str,
        trigger_case_id: Optional[str] = None,
        trigger_outcome: Optional[str] = None,
    ) -> Dict[str, Any]:
        snap = self.eng.snapshot()
        return {
            "version": int(snap["version"]),
            "created_at": tc.now_iso(),
            "update_reason": reason,
            "trigger_case_id": trigger_case_id,
            "trigger_outcome": trigger_outcome,
            "config_snapshot": self.eng.cfg.to_dict(),
            "weights": snap["weights"],
            "bias": snap["bias"],
            "cal_a": snap["cal_a"],
            "cal_b": snap["cal_b"],
            "source_reliability": snap["source_reliability"],
            "portfolio_metrics": self.eng.metrics(self.eng.history),
        }

    def _reconcile_model_registry(self) -> None:
        if not self.model_registry:
            self.model_registry = [self._make_registry_entry("Restored engine baseline snapshot")]
            return
        versions_present = {int(item["version"]) for item in self.model_registry}
        cur_v = int(self.eng.version)
        if cur_v not in versions_present:
            self.model_registry.append(self._make_registry_entry(f"Synced Model v{cur_v} state"))
        self.model_registry.sort(key=lambda x: int(x["version"]))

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
                    loaded_reg = extras.get("model_registry")
                    if isinstance(loaded_reg, list) and loaded_reg:
                        self.model_registry = loaded_reg
                    else:
                        self.model_registry = [self._make_registry_entry("Loaded persisted model state")]
                self._reconcile_model_registry()
            except Exception:
                self.eng = tc.TrustChainEngine()
                self.metrics_deltas = {}
                self.model_registry = [self._make_registry_entry("Initial prior model & source beliefs")]

    def _persist(self) -> None:
        os.makedirs(STATE_DIR, exist_ok=True)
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
            json.dump(
                {
                    "metrics_deltas": self.metrics_deltas,
                    "model_registry": self.model_registry,
                },
                fh,
                indent=2,
            )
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

    def _build_evidence_quality(self, tr: Dict[str, Any]) -> Dict[str, Any]:
        raw_obs = tr["evidence"]["observations"]
        grouped_pair: Dict[tuple, List[Dict[str, Any]]] = defaultdict(list)
        for o in raw_obs:
            grouped_pair[(o["feature"], o["source"])].append(o)

        kept_ids = set()
        duplicate_count = 0
        for _, grp in grouped_pair.items():
            best = max(grp, key=lambda x: x["eff_reliability"])
            kept_ids.add(best["obs_id"])
            if len(grp) > 1:
                duplicate_count += len(grp) - 1

        conflict_features = {
            k.get("feature")
            for k in tr["conflicts"]
            if k.get("type") == "SOURCE_DISAGREEMENT" and k.get("feature")
        }

        items: List[Dict[str, Any]] = []
        trusted_n = 0
        discounted_n = 0
        flagged_n = 0
        freshness_vals: List[float] = []
        rel_vals: List[float] = []
        verified_n = 0

        for o in raw_obs:
            vinfo = _source_verification_info(o["source"])
            freshness_vals.append(float(o["freshness"]))
            rel_vals.append(float(o["eff_reliability"]))
            if vinfo["tier"] == "INDEPENDENTLY_VERIFIED":
                verified_n += 1

            is_dedup_dropped = o["obs_id"] not in kept_ids
            in_conflict = o["feature"] in conflict_features
            is_stale = o["freshness"] < 0.70
            is_self_reported = vinfo["tier"] in ("SELF_REPORTED_CLAIM", "UNVERIFIED_SOURCE")

            reasons: List[str] = []
            if is_dedup_dropped:
                status = "DISCOUNTED"
                reasons.append(f"Correlated duplicate from {o['source']} suppressed (max reliability retained to avoid double-counting).")
            elif in_conflict and (is_self_reported or o["eff_reliability"] < 0.72):
                status = "FLAGGED"
                reasons.append(f"Conflicting claim on {o['feature']} from {vinfo['label'].lower()} ({o['eff_reliability']:.2f} rel).")
            elif in_conflict:
                status = "FLAGGED"
                reasons.append(f"Feature {o['feature']} has cross-source disagreement; retained with conflict penalty.")
            elif is_self_reported or is_stale or o["eff_reliability"] < 0.65:
                status = "DISCOUNTED"
                if is_self_reported:
                    reasons.append(f"Self-reported/unverified claim weighted below verified feeds ({o['eff_reliability']:.2f} rel).")
                if is_stale:
                    reasons.append(f"Age ({o['age_days']}d) lowered freshness to {o['freshness'] * 100:.0f}%.")
                if not reasons:
                    reasons.append(f"Reduced effective reliability ({o['eff_reliability']:.2f}).")
            else:
                status = "TRUSTED"
                reasons.append(f"{vinfo['label']} source with {o['freshness'] * 100:.0f}% freshness and {o['eff_reliability']:.2f} effective reliability.")

            if status == "TRUSTED":
                trusted_n += 1
            elif status == "DISCOUNTED":
                discounted_n += 1
            else:
                flagged_n += 1

            items.append({
                "obs_id": o["obs_id"],
                "feature": o["feature"],
                "source": o["source"],
                "verification_tier": vinfo["tier"],
                "verification_label": vinfo["label"],
                "freshness": o["freshness"],
                "eff_reliability": o["eff_reliability"],
                "deduplicated_retained": not is_dedup_dropped,
                "status": status,
                "reason": " ".join(reasons),
            })

        return {
            "raw_observation_count": len(raw_obs),
            "deduplicated_observation_count": len(kept_ids),
            "correlated_duplicates_collapsed": duplicate_count,
            "independent_sources_count": len({o["source"] for o in raw_obs}),
            "verified_observation_share": tc.r4(verified_n / len(raw_obs)) if raw_obs else 0.0,
            "mean_freshness": tc.r4(sum(freshness_vals) / len(freshness_vals)) if freshness_vals else 0.0,
            "mean_eff_reliability": tc.r4(sum(rel_vals) / len(rel_vals)) if rel_vals else 0.0,
            "completeness": tr["uncertainty"]["data_completeness"],
            "counts": {
                "trusted": trusted_n,
                "discounted": discounted_n,
                "flagged": flagged_n,
            },
            "items": items,
        }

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

        # 2. Confidence breakdown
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

        # 4. Conflict details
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
            "evidence_quality": self._build_evidence_quality(tr),
            "conflict_details": conflict_details,
            "reconciliation": reconciliation,
            "metrics_delta": metrics_delta,
        }

    def _build_dashboard_stats(self, ok: bool, msg: str) -> Dict[str, Any]:
        traces = list(self.eng.traces.values())
        total = len(traces)
        approved = sum(1 for tr in traces if tr["decision"]["action"] == "APPROVE")
        denied = sum(1 for tr in traces if tr["decision"]["action"] == "DENY")
        escalated = sum(1 for tr in traces if tr["decision"]["action"] == "ESCALATE")
        conflict_cases = sum(1 for tr in traces if len(tr["conflicts"]) > 0)
        missing_cases = sum(1 for tr in traces if len(tr["missing_information"]) > 0)
        overrides = sum(1 for tr in traces if tr["decision"]["action"] != tr["decision"]["model_action"])

        mean_p = tc.r4(sum(tr["uncertainty"]["p_good"] for tr in traces) / total) if total else None
        mean_width = (
            tc.r4(
                sum(tr["uncertainty"]["p_good_interval_80"][1] - tr["uncertainty"]["p_good_interval_80"][0] for tr in traces)
                / total
            )
            if total
            else None
        )
        avg_comp = tc.r4(sum(tr["uncertainty"]["data_completeness"] for tr in traces) / total) if total else None

        latest_entry = self.eng.log.entries[-1] if self.eng.log.entries else None
        latest_reg = self.model_registry[-1] if self.model_registry else None

        recent = []
        for summary in self._case_summaries()[:8]:
            recent.append({
                "case_id": summary["case_id"],
                "created_at": summary["created_at"],
                "model_version": summary["model_version"],
                "action": summary["action"],
                "model_action": summary["model_action"],
                "decided_by": summary["decided_by"],
                "p_good": summary["p_good"],
                "conflicts_count": summary["conflicts_count"],
                "missing_count": summary["missing_count"],
                "has_outcome": summary["has_outcome"],
                "outcome_label": summary["outcome"]["actual_outcome"] if summary["outcome"] else None,
                "classification": summary["outcome"]["classification"] if summary["outcome"] else None,
            })

        return {
            "total_decisions": total,
            "approved_count": approved,
            "denied_count": denied,
            "escalated_count": escalated,
            "conflict_cases_count": conflict_cases,
            "conflict_rate": tc.r4(conflict_cases / total) if total else 0.0,
            "missing_cases_count": missing_cases,
            "missing_rate": tc.r4(missing_cases / total) if total else 0.0,
            "policy_override_count": overrides,
            "policy_override_rate": tc.r4(overrides / total) if total else 0.0,
            "mean_p_good": mean_p,
            "mean_interval_width": mean_width,
            "avg_completeness": avg_comp,
            "outcomes_recorded": len(self.eng.outcomes),
            "audit_entries_count": len(self.eng.log.entries),
            "audit_chain_ok": ok,
            "audit_chain_message": msg,
            "latest_audit_ts": latest_entry["ts"] if latest_entry else None,
            "latest_model_update": latest_reg["created_at"] if latest_reg else None,
            "latest_model_reason": latest_reg["update_reason"] if latest_reg else None,
            "recent_activity": recent,
            "evidence_integrity_scope": {
                "hash_chain": "SHA-256 hash-linked JSONL records (tamper-evident locally and on import).",
                "replay_determinism": "Canonical trace input + config/model snapshot hash verifies identical recomputation.",
                "source_authenticity_limit": "Verification tiers reflect declared provider type; cryptographic attestation of upstream external feeds requires external PKI/webhook signatures.",
                "storage_limit": "Single-node atomic JSON/JSONL persistence on local disk; upgradeable to append-only WORM storage or PostgreSQL.",
            },
        }

    def _build_model_registry_view(self) -> List[Dict[str, Any]]:
        self._reconcile_model_registry()
        version_trace_counts = Counter(int(tr["model_version"]) for tr in self.eng.traces.values())
        result = []
        for entry in self.model_registry:
            v = int(entry["version"])
            result.append({
                **entry,
                "compatible_trace_count": version_trace_counts.get(v, 0),
                "is_active": v == int(self.eng.version),
            })
        return list(reversed(result))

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
            "model_registry": self._build_model_registry_view(),
            "dashboard": self._build_dashboard_stats(ok, msg),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
        }

    def list_cases(
        self,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        action: str = "ALL",
        has_outcome: str = "ALL",
        has_conflict: str = "ALL",
    ) -> Dict[str, Any]:
        items = self._case_summaries()
        tokens = [tok for tok in (q or "").strip().lower().split() if tok]
        filtered = []
        for c in items:
            if action != "ALL" and c["action"] != action:
                continue
            if has_outcome == "YES" and not c["has_outcome"]:
                continue
            if has_outcome == "NO" and c["has_outcome"]:
                continue
            if has_conflict == "YES" and c["conflicts_count"] == 0:
                continue
            if has_conflict == "NO" and c["conflicts_count"] > 0:
                continue
            if tokens:
                text = " ".join([
                    c["case_id"],
                    c["trace_id"],
                    c["action"],
                    c["model_action"],
                    c["decided_by"],
                    f"p={c['p_good']:.2f}",
                    f"v{c['model_version']}",
                    c["outcome"]["actual_outcome"] if c["outcome"] else "pending",
                    c["outcome"]["classification"] if c["outcome"] else "",
                    c["outcome"].get("notes", "") if c["outcome"] else "",
                ]).lower()
                if not all(tok in text for tok in tokens):
                    continue
            filtered.append(c)

        page_size = max(1, min(int(page_size), 100))
        total = len(filtered)
        total_pages = max(1, (total + page_size - 1) // page_size)
        page = max(1, min(int(page), total_pages))
        start = (page - 1) * page_size
        return {
            "items": filtered[start : start + page_size],
            "total": total,
            "page": page,
            "page_size": page_size,
            "total_pages": total_pages,
        }

    def run_demo_case(self, case_id: str = "DEMO-001") -> Dict[str, Any]:
        presets = _showcase_observations()
        base_cid = case_id if case_id in presets else "DEMO-001"
        spec_case = presets[base_cid]
        cid = base_cid
        if cid in self.eng.traces:
            suffix = 2
            while f"{base_cid}-{suffix}" in self.eng.traces:
                suffix += 1
            cid = f"{base_cid}-{suffix}"
        return self.decide(cid, spec_case["observations"], spec_case["context"])

    def seed_showcase_cases(self) -> Dict[str, Any]:
        presets = _showcase_observations()
        created: List[str] = []
        for cid in ("CLEAN-001", "SANC-002", "DEMO-001"):
            if cid not in self.eng.traces:
                self.eng.decide(cid, presets[cid]["observations"], presets[cid]["context"])
                created.append(cid)
        if created:
            self._persist()
        meta = self.get_meta()
        meta["showcase_created"] = created
        return meta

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
        if not isinstance(observations, list) or not all(isinstance(o, dict) for o in observations):
            raise ValueError("observations must be a list of observation objects")
        if context is not None and not isinstance(context, dict):
            raise ValueError("context must be a JSON object")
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
            "model_registry": self._build_model_registry_view(),
            "dashboard": self._build_dashboard_stats(ok, msg),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {
                "ok": ok,
                "first_bad_seq": idx,
                "message": msg,
                "entries_count": len(self.eng.log.entries),
            },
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
        ok, idx, msg = self.eng.log.verify()
        return {
            "engine_version": snap["version"],
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": graph.to_mermaid(),
            "analysis": self._build_case_analysis(tr, out, snap["version"], self.metrics_deltas.get(case_id)),
            "log_verify": {
                "ok": ok,
                "first_bad_seq": idx,
                "message": msg,
                "entries_count": len(self.eng.log.entries),
            },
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

        label = "GOOD" if actual_good else "DEFAULT"
        self.model_registry.append(
            self._make_registry_entry(
                reason=f"Outcome update from {case_id} ({label}, {rep['classification']})",
                trigger_case_id=case_id,
                trigger_outcome=label,
            )
        )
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
            "model_registry": self._build_model_registry_view(),
            "dashboard": self._build_dashboard_stats(ok, msg),
            "cases": self._case_summaries(),
            "metrics": metrics_after,
            "log_entries": self.eng.log.entries,
            "log_jsonl_lines": [tc.canon(e) for e in self.eng.log.entries],
            "log_verify": {
                "ok": ok,
                "first_bad_seq": idx,
                "message": msg,
                "entries_count": len(self.eng.log.entries),
            },
        }

    def _eval_summary_from_eval(self, A: Dict[str, Any], label: str, description: str, changed_inputs: List[str]) -> Dict[str, Any]:
        return {
            "label": label,
            "description": description,
            "hypothetical": True,
            "changed_inputs": changed_inputs,
            "p_good": tc.r4(A["p_good"]),
            "p_good_interval_80": [tc.r4(A["p_lo"]), tc.r4(A["p_hi"])],
            "model_action": A["model_action"],
            "model_reason": A["model_reason"],
            "final_action": A["final_action"],
            "decided_by": A["decided_by"],
            "conflicts_count": len(A["conflicts"]),
            "missing_count": len(A["missing"]),
            "data_completeness": tc.r4(A["completeness"]),
        }

    def counterfactuals(
        self,
        case_id: str,
        omit_sources: Optional[List[str]] = None,
        feature_overrides: Optional[Dict[str, Any]] = None,
        add_observations: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        tr = self.eng.traces[case_id]
        cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
        snap = copy.deepcopy(tr["model_snapshot"])
        base_obs = copy.deepcopy(tr["inputs"]["observations"])

        baseline = {
            "p_good": tr["uncertainty"]["p_good"],
            "p_good_interval_80": tr["uncertainty"]["p_good_interval_80"],
            "model_action": tr["decision"]["model_action"],
            "model_reason": tr["decision"]["reason"],
            "final_action": tr["decision"]["action"],
            "decided_by": tr["decision"]["decided_by"],
            "conflicts_count": len(tr["conflicts"]),
            "missing_count": len(tr["missing_information"]),
            "data_completeness": tr["uncertainty"]["data_completeness"],
        }

        scenarios: List[Dict[str, Any]] = []

        # 1. Remove conflicting / self-reported source observations
        if "applicant_self_report" in {o["source"] for o in base_obs}:
            filtered = [o for o in base_obs if o["source"] != "applicant_self_report"]
            if filtered:
                A = tc.evaluate(filtered, snap, cfg)
                scenarios.append(
                    self._eval_summary_from_eval(
                        A,
                        "Remove Self-Reported Claims",
                        "Drops applicant_self_report observations and re-evaluates purely on institutional sources.",
                        ["omit applicant_self_report"],
                    )
                )

        # 2. Drop strongest conflicting lower-reliability source observations
        if tr["conflicts"]:
            weakest_ids = set()
            for k in tr["conflicts"]:
                if k.get("type") == "SOURCE_DISAGREEMENT" and k.get("observations"):
                    lowest = min(k["observations"], key=lambda o: o["eff_reliability"])
                    weakest_ids.add(lowest["obs_id"])
            if weakest_ids:
                reconciled = [o for o in base_obs if o["obs_id"] not in weakest_ids]
                if reconciled:
                    A = tc.evaluate(reconciled, snap, cfg)
                    scenarios.append(
                        self._eval_summary_from_eval(
                            A,
                            "Reconcile Conflicting Source",
                            f"Excludes lower-reliability conflicting observations ({', '.join(sorted(weakest_ids))}) while checking if policy escalation clears.",
                            [f"omit {', '.join(sorted(weakest_ids))}"],
                        )
                    )

        # 3. Supply missing features (e.g., collateral_value or sanctions/identity)
        if tr["missing_information"]:
            added = copy.deepcopy(base_obs)
            changes = []
            next_idx = len(added) + 1
            missing_names = {m["field"] for m in tr["missing_information"]}
            if "collateral_ratio" in missing_names and not any(o["feature"] == "collateral_value" for o in added):
                added.append({
                    "obs_id": f"CF{next_idx}",
                    "feature": "collateral_value",
                    "value": 45000,
                    "source": "bank_statements",
                    "age_days": 3,
                })
                next_idx += 1
                changes.append("collateral_value=45000 (bank_statements)")
            if "sanctions_hit" in missing_names:
                added.append({
                    "obs_id": f"CF{next_idx}",
                    "feature": "sanctions_hit",
                    "value": False,
                    "source": "kyc_provider",
                    "age_days": 1,
                })
                next_idx += 1
                changes.append("sanctions_hit=False (kyc_provider)")
            if "identity_verified" in missing_names:
                added.append({
                    "obs_id": f"CF{next_idx}",
                    "feature": "identity_verified",
                    "value": True,
                    "source": "kyc_provider",
                    "age_days": 1,
                })
                next_idx += 1
                changes.append("identity_verified=True (kyc_provider)")
            if changes:
                A = tc.evaluate(added, snap, cfg)
                scenarios.append(
                    self._eval_summary_from_eval(
                        A,
                        "Supply Missing Verification",
                        "Hypothetically supplies missing required/optional evidence to test interval narrowing and gate clearance.",
                        changes,
                    )
                )

        # 4. Policy condition remediation (if a policy override fired)
        binding = set(tr["policy"].get("binding", []))
        if "P-001" in binding:
            cleared = [dict(o, value=False) if o["feature"] == "sanctions_hit" else dict(o) for o in base_obs]
            A = tc.evaluate(cleared, snap, cfg)
            scenarios.append(
                self._eval_summary_from_eval(
                    A,
                    "Clear Sanctions Flag (P-001)",
                    "Tests counterfactual outcome if sanctions screening returned clear (sanctions_hit=False).",
                    ["sanctions_hit=False"],
                )
            )
        if "P-003" in binding:
            verified = [dict(o, value=True) if o["feature"] == "identity_verified" else dict(o) for o in base_obs]
            A = tc.evaluate(verified, snap, cfg)
            scenarios.append(
                self._eval_summary_from_eval(
                    A,
                    "Verify KYC Identity (P-003)",
                    "Tests counterfactual decision once identity_verified=True is attested.",
                    ["identity_verified=True"],
                )
            )
        if "P-004" in binding:
            capped = [
                dict(o, value=min(float(o["value"]), cfg.max_amount_auto)) if o["feature"] == "requested_amount" else dict(o)
                for o in base_obs
            ]
            A = tc.evaluate(capped, snap, cfg)
            scenarios.append(
                self._eval_summary_from_eval(
                    A,
                    f"Cap Amount <= {cfg.max_amount_auto:,.0f} (P-004)",
                    "Lowers requested_amount into the automated underwriting ceiling.",
                    [f"requested_amount={cfg.max_amount_auto:.0f}"],
                )
            )

        # 5. Feature sensitivity probes (credit score shift / debt ratio shift)
        if any(o["feature"] == "credit_score" for o in base_obs):
            lower_cs = [
                dict(o, value=max(300.0, float(o["value"]) - 120.0)) if o["feature"] == "credit_score" else dict(o)
                for o in base_obs
            ]
            A = tc.evaluate(lower_cs, snap, cfg)
            scenarios.append(
                self._eval_summary_from_eval(
                    A,
                    "Credit Score Shock (-120 pts)",
                    "Decreases all reported credit_score observations by 120 points.",
                    ["credit_score - 120"],
                )
            )

        custom_result = None
        if omit_sources or feature_overrides or add_observations:
            omit_set = set(omit_sources or [])
            custom_obs = [copy.deepcopy(o) for o in base_obs if o["source"] not in omit_set]
            changed_desc: List[str] = []
            if omit_set:
                changed_desc.append(f"omit sources: {', '.join(sorted(omit_set))}")
            if feature_overrides:
                for feat, val in feature_overrides.items():
                    found = False
                    for o in custom_obs:
                        if o["feature"] == feat:
                            o["value"] = val
                            found = True
                    if not found:
                        custom_obs.append({
                            "obs_id": f"CF{len(custom_obs) + 1}",
                            "feature": feat,
                            "value": val,
                            "source": "bank_statements",
                            "age_days": 1,
                        })
                    changed_desc.append(f"{feat}={val}")
            if add_observations:
                for extra in add_observations:
                    custom_obs.append(dict(extra))
                    changed_desc.append(f"+{extra.get('feature')}={extra.get('value')}")
            if not custom_obs:
                raise ValueError("Counterfactual cannot remove every observation.")
            A_custom = tc.evaluate(custom_obs, snap, cfg)
            custom_result = self._eval_summary_from_eval(
                A_custom,
                "Interactive What-If Sandbox",
                "Pure counterfactual re-evaluation using trace model snapshot (historical trace remains untouched).",
                changed_desc or ["no overrides"],
            )

        return {
            "case_id": case_id,
            "trace_id": tr["trace_id"],
            "model_version": tr["model_version"],
            "hypothetical": True,
            "original_trace_mutated": False,
            "baseline": baseline,
            "scenarios": scenarios,
            "custom_result": custom_result,
        }

    def robustness(self, case_id: str) -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        tr = self.eng.traces[case_id]
        cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
        base_obs = copy.deepcopy(tr["inputs"]["observations"])
        base_snap = copy.deepcopy(tr["model_snapshot"])
        base_action = tr["decision"]["action"]
        base_model_action = tr["decision"]["model_action"]
        base_p = float(tr["uncertainty"]["p_good"])

        perturbations = []

        def run_pert(name: str, category: str, obs_mod: List[Dict[str, Any]], snap_mod: Dict[str, Any]) -> None:
            A = tc.evaluate(obs_mod, snap_mod, cfg)
            perturbations.append({
                "name": name,
                "category": category,
                "p_good": A["p_good"],
                "delta_p_good": tc.r4(A["p_good"] - base_p),
                "model_action": A["model_action"],
                "final_action": A["final_action"],
                "decided_by": A["decided_by"],
                "final_changed": A["final_action"] != base_action,
                "model_changed": A["model_action"] != base_model_action,
            })

        # Source reliability +/-15%
        low_rel_snap = copy.deepcopy(base_snap)
        low_rel_snap["source_reliability"] = {
            k: round(max(0.05, v - 0.15), 4) for k, v in base_snap["source_reliability"].items()
        }
        run_pert("All source reliabilities -0.15", "reliability", base_obs, low_rel_snap)

        high_rel_snap = copy.deepcopy(base_snap)
        high_rel_snap["source_reliability"] = {
            k: round(min(0.99, v + 0.15), 4) for k, v in base_snap["source_reliability"].items()
        }
        run_pert("All source reliabilities +0.15", "reliability", base_obs, high_rel_snap)

        # Freshness / staleness shift
        run_pert(
            "Evidence aged +14 days",
            "freshness",
            [dict(o, age_days=float(o.get("age_days", 0)) + 14.0) for o in base_obs],
            base_snap,
        )
        run_pert(
            "Evidence aged +30 days",
            "freshness",
            [dict(o, age_days=float(o.get("age_days", 0)) + 30.0) for o in base_obs],
            base_snap,
        )

        # Feature value boundary perturbations
        if any(o["feature"] == "credit_score" for o in base_obs):
            run_pert(
                "Credit score -40 pts (1 tol)",
                "feature_value",
                [dict(o, value=max(300.0, float(o["value"]) - 40.0)) if o["feature"] == "credit_score" else dict(o) for o in base_obs],
                base_snap,
            )
            run_pert(
                "Credit score +40 pts (1 tol)",
                "feature_value",
                [dict(o, value=min(850.0, float(o["value"]) + 40.0)) if o["feature"] == "credit_score" else dict(o) for o in base_obs],
                base_snap,
            )

        if any(o["feature"] == "debt_ratio" for o in base_obs):
            run_pert(
                "Debt ratio +0.08 (1 tol)",
                "feature_value",
                [dict(o, value=min(1.0, round(float(o["value"]) + 0.08, 4))) if o["feature"] == "debt_ratio" else dict(o) for o in base_obs],
                base_snap,
            )
            run_pert(
                "Debt ratio -0.08 (1 tol)",
                "feature_value",
                [dict(o, value=max(0.01, round(float(o["value"]) - 0.08, 4))) if o["feature"] == "debt_ratio" else dict(o) for o in base_obs],
                base_snap,
            )

        if any(o["feature"] == "income_monthly" for o in base_obs):
            run_pert(
                "Monthly income -20%",
                "feature_value",
                [dict(o, value=round(float(o["value"]) * 0.8, 2)) if o["feature"] == "income_monthly" else dict(o) for o in base_obs],
                base_snap,
            )

        p_vals = [base_p] + [p["p_good"] for p in perturbations]
        final_flips = [p for p in perturbations if p["final_changed"]]
        model_flips = [p for p in perturbations if p["model_changed"]]
        by_cat: Dict[str, List[float]] = defaultdict(list)
        for p in perturbations:
            by_cat[p["category"]].append(abs(p["delta_p_good"]))
        drivers = sorted(
            (
                {"category": cat, "max_abs_p_shift": tc.r4(max(vals))}
                for cat, vals in by_cat.items()
            ),
            key=lambda x: -x["max_abs_p_shift"],
        )

        return {
            "case_id": case_id,
            "trace_id": tr["trace_id"],
            "baseline_action": base_action,
            "baseline_model_action": base_model_action,
            "baseline_p_good": base_p,
            "stability_label": "SENSITIVE" if final_flips else "STABLE",
            "model_stability_label": "SENSITIVE" if model_flips else "STABLE",
            "perturbations_tested": len(perturbations),
            "final_action_flips": len(final_flips),
            "model_action_flips": len(model_flips),
            "min_p_good": tc.r4(min(p_vals)),
            "max_p_good": tc.r4(max(p_vals)),
            "p_good_spread": tc.r4(max(p_vals) - min(p_vals)),
            "decision_changing_inputs": [p["name"] for p in final_flips] or [p["name"] for p in model_flips],
            "instability_drivers": drivers,
            "perturbations": perturbations,
            "methodology_note": "Deterministic bounded sensitivity sweep over input features, staleness, and source reliability; not a statistically calibrated probability.",
        }

    def compare_cases(self, case_a: str, case_b: str) -> Dict[str, Any]:
        if case_a not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_a}")
        if case_b not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_b}")
        ta = self.eng.traces[case_a]
        tb = self.eng.traces[case_b]
        oa = self.eng.outcomes.get(case_a)
        ob = self.eng.outcomes.get(case_b)

        contrib_a = {c["feature"]: c for c in ta["evidence"]["contributions"]}
        contrib_b = {c["feature"]: c for c in tb["evidence"]["contributions"]}
        res_a = ta["evidence"]["resolved_features"]
        res_b = tb["evidence"]["resolved_features"]
        all_features = sorted(set(res_a.keys()) | set(res_b.keys()))

        feature_diffs = []
        for f in all_features:
            fa = res_a.get(f)
            fb = res_b.get(f)
            ca = contrib_a.get(f)
            cb = contrib_b.get(f)
            feature_diffs.append({
                "feature": f,
                "value_a": fa["value"] if fa else None,
                "value_b": fb["value"] if fb else None,
                "rel_a": fa["reliability"] if fa else None,
                "rel_b": fb["reliability"] if fb else None,
                "contrib_a": ca["contribution"] if ca else None,
                "contrib_b": cb["contribution"] if cb else None,
                "contrib_delta": tc.r4((cb["contribution"] if cb else 0.0) - (ca["contribution"] if ca else 0.0)),
            })

        def compact_side(tr: Dict[str, Any], out: Optional[Dict[str, Any]]) -> Dict[str, Any]:
            return {
                "case_id": tr["case_id"],
                "trace_id": tr["trace_id"],
                "model_version": tr["model_version"],
                "action": tr["decision"]["action"],
                "model_action": tr["decision"]["model_action"],
                "decided_by": tr["decision"]["decided_by"],
                "p_good": tr["uncertainty"]["p_good"],
                "p_good_interval_80": tr["uncertainty"]["p_good_interval_80"],
                "data_completeness": tr["uncertainty"]["data_completeness"],
                "max_source_conflict": tr["uncertainty"]["max_source_conflict"],
                "conflicts_count": len(tr["conflicts"]),
                "missing_count": len(tr["missing_information"]),
                "outcome": out,
            }

        return {
            "case_a": compact_side(ta, oa),
            "case_b": compact_side(tb, ob),
            "p_good_delta": tc.r4(tb["uncertainty"]["p_good"] - ta["uncertainty"]["p_good"]),
            "feature_diffs": feature_diffs,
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
        t0 = time.perf_counter()
        n = max(20, min(int(n), 3000))
        seed = int(seed)
        batch = max(1, min(int(batch), n))
        sim_eng, S = tc.run_simulation(n=n, seed=seed, batch=batch)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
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
        decided_counts = Counter()
        model_reason_counts = Counter()
        policy_gate_counts = Counter()
        esc_total = 0
        esc_good = 0
        esc_default = 0
        model_p05_right = 0
        tp = fp = tn = fn = 0
        override_count = 0

        for cid, tr in sim_eng.traces.items():
            out = sim_eng.outcomes.get(cid)
            d = tr["decision"]
            y_good = bool(out and out["actual_outcome"] == "GOOD")
            if d["action"] != d["model_action"]:
                override_count += 1
            if d["action"] == "APPROVE":
                if y_good:
                    tp += 1
                else:
                    fp += 1
            elif d["action"] == "DENY":
                if y_good:
                    fn += 1
                else:
                    tn += 1
            else:
                esc_total += 1
                if y_good:
                    esc_good += 1
                else:
                    esc_default += 1

            decided_counts[d["decided_by"]] += 1
            if d["decided_by"] == "model":
                model_reason_counts[f"{d['action']}:{d['reason']}"] += 1
            elif d["action"] == "ESCALATE":
                policy_gate_counts[d["decided_by"]] += 1
            if out and ((tr["uncertainty"]["p_good"] >= 0.5) == y_good):
                model_p05_right += 1

            sim_cases.append({
                "case_id": cid,
                "action": d["action"],
                "p_good": tr["uncertainty"]["p_good"],
                "actual_outcome": out["actual_outcome"] if out else None,
                "classification": out["classification"] if out else None,
                "brier": out["brier"] if out else None,
                "decision_error": out["decision_error"] if out else False,
                "has_attribution": bool(out and "error_attribution" in out),
                "primary_cause": out["error_attribution"]["primary_cause"] if (out and "error_attribution" in out) else None,
            })

        total_goods = tp + fn + esc_good
        total_defaults = tn + fp + esc_default
        automated_total = tp + fp + tn + fn
        fpr = tc.r4(fp / (fp + tn)) if (fp + tn) > 0 else None
        fnr = tc.r4(fn / (tp + fn)) if (tp + fn) > 0 else None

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

        def _eval_regime(label: str, approve_thr: float, p_lo_floor: float, critical_conflict: float) -> Dict[str, Any]:
            test_cfg = tc.Config(approve_thr=approve_thr, p_lo_floor=p_lo_floor, critical_conflict=critical_conflict)
            approves = approve_defaults = denies = deny_goods = escalates = 0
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
            "policy_override_count": override_count,
            "policy_override_rate": tc.r4(override_count / n),
            "confusion_matrix": {
                "tp_approve_good": tp,
                "fp_approve_default": fp,
                "tn_deny_default": tn,
                "fn_deny_good": fn,
                "escalated_good": esc_good,
                "escalated_default": esc_default,
                "automated_total": automated_total,
                "total_goods": total_goods,
                "total_defaults": total_defaults,
                "false_positive_rate": fpr,
                "false_negative_rate": fnr,
            },
            "policy_gate_escalations": dict(policy_gate_counts),
            "model_decision_breakdown": dict(model_reason_counts),
            "decided_by_counts": dict(decided_counts),
            "counterfactual_threshold_tradeoffs": tradeoffs,
            "synthetic_limitations": (
                "Generated from the synthetic world generator (TRUE_W/TRUE_BIAS Gaussian/log-normal priors with simulated source noise). "
                "Evaluates convergence and gate behavior under known ground truth, not real-world production portfolio drift or adversarial fraud patterns."
            ),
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

        lu_by_case: Dict[str, Dict[str, Any]] = {}
        for entry in sim_eng.log.entries:
            if entry.get("type") == "learning_update":
                payload = entry.get("payload") or {}
                cid_lu = payload.get("case_id")
                if cid_lu:
                    lu_by_case[cid_lu] = payload

        rel_state: Dict[str, float] = {k: float(v) for k, v in S["prior"]["source_reliability"].items()}
        cur_cal_a = float(S["prior"]["cal_a"])
        cur_cal_b = float(S["prior"]["cal_b"])
        cur_ver = int(S["prior"]["version"])
        batch_progression: List[Dict[str, Any]] = []
        total_hist = len(sim_eng.history)
        for batch_idx, start in enumerate(range(0, total_hist, batch), start=1):
            end = min(total_hist, start + batch)
            batch_rows = sim_eng.history[start:end]
            cum_rows = sim_eng.history[:end]
            for hrow in batch_rows:
                lu = lu_by_case.get(hrow["case_id"])
                if lu:
                    cur_ver = int(lu.get("new_model_version", cur_ver))
                    cal = lu.get("calibration") or {}
                    if isinstance(cal.get("a"), list) and len(cal["a"]) == 2:
                        cur_cal_a = float(cal["a"][1])
                    if isinstance(cal.get("b"), list) and len(cal["b"]) == 2:
                        cur_cal_b = float(cal["b"][1])
                    for src_name, src_upd in (lu.get("source_updates") or {}).items():
                        if isinstance(src_upd, dict) and src_upd.get("reliability_after") is not None:
                            rel_state[src_name] = float(src_upd["reliability_after"])
            b_metrics = sim_eng.metrics(batch_rows)
            c_metrics = sim_eng.metrics(cum_rows)
            batch_progression.append({
                "batch_index": batch_idx,
                "cases_range": f"{start + 1}-{end}",
                "cases_processed": end,
                "batch_size": len(batch_rows),
                "model_version": cur_ver,
                "batch_brier": b_metrics.get("brier"),
                "batch_log_loss": b_metrics.get("log_loss"),
                "batch_accuracy": b_metrics.get("accuracy"),
                "cum_brier": c_metrics.get("brier"),
                "cum_log_loss": c_metrics.get("log_loss"),
                "cum_accuracy": c_metrics.get("accuracy"),
                "cum_ece": c_metrics.get("ECE"),
                "cum_approve_default_rate": c_metrics.get("approve_default_rate"),
                "cum_escalation_rate": c_metrics.get("escalation_rate"),
                "cal_a": tc.r4(cur_cal_a),
                "cal_b": tc.r4(cur_cal_b),
                "source_reliability": {k: tc.r4(v) for k, v in rel_state.items()},
            })

        return {
            "n": n,
            "seed": seed,
            "batch": batch,
            "duration_ms": elapsed_ms,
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
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg, "entries_count": len(sim_eng.log.entries)},
            "tamper_test": {"tampered_seq": tamper_seq, "ok": ok2, "first_bad_seq": idx2, "message": msg2},
            "batch_progression": batch_progression,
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
        ok, idx, msg = self.sim_eng.log.verify()
        return {
            "engine_version": sim_ver,
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": g.to_mermaid(),
            "analysis": self._build_case_analysis(tr, out, sim_ver, None),
            "log_verify": {
                "ok": ok,
                "first_bad_seq": idx,
                "message": msg,
                "entries_count": len(self.sim_eng.log.entries),
            },
        }

    def verify_log(
        self,
        entries: Optional[List[Dict[str, Any]]] = None,
        jsonl_text: Optional[str] = None,
    ) -> Dict[str, Any]:
        if jsonl_text is not None:
            parsed: List[Dict[str, Any]] = []
            for line_no, line in enumerate(jsonl_text.splitlines(), start=1):
                stripped = line.strip()
                if not stripped:
                    continue
                try:
                    obj = json.loads(stripped)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"Malformed JSONL at line {line_no}: {exc.msg}") from exc
                if not isinstance(obj, dict):
                    raise ValueError(f"Audit log line {line_no} must be a JSON object.")
                parsed.append(obj)
        elif entries is not None:
            if not isinstance(entries, list) or not all(isinstance(item, dict) for item in entries):
                raise ValueError("entries must be a list of JSON audit objects.")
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
        self.model_registry = [self._make_registry_entry("Engine reset to initial priors")]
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
                "model_registry": copy.deepcopy(self.model_registry),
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

        raw_audit_entries: Optional[List[Dict[str, Any]]] = None
        embedded_jsonl_entries: Optional[List[Dict[str, Any]]] = None
        imported_registry: Optional[List[Dict[str, Any]]] = None

        if state.get("backup_format") == "trustchain.backup.v1" or "engine_state" in state:
            engine_state = state.get("engine_state")
            if not isinstance(engine_state, dict):
                raise ValueError("Complete backup is missing 'engine_state' object.")
            if isinstance(state.get("model_registry"), list):
                imported_registry = copy.deepcopy(state["model_registry"])
            if isinstance(state.get("audit_log_jsonl"), str) and state["audit_log_jsonl"].strip():
                try:
                    embedded_jsonl_entries = [
                        json.loads(line) for line in state["audit_log_jsonl"].splitlines() if line.strip()
                    ]
                except json.JSONDecodeError as exc:
                    raise ValueError(f"Malformed JSONL in complete backup 'audit_log_jsonl': {exc.msg}") from exc
            if "audit_log" in state and state["audit_log"] is not None:
                if not isinstance(state["audit_log"], list):
                    raise ValueError("'audit_log' inside backup must be a list of audit entries.")
                list_entries = state["audit_log"]
                if embedded_jsonl_entries is not None:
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
            try:
                raw_audit_entries = [
                    json.loads(line) for line in audit_log_jsonl.splitlines() if line.strip()
                ]
            except json.JSONDecodeError as exc:
                raise ValueError(f"Malformed JSONL in uploaded audit log: {exc.msg}") from exc

        required_keys = ("version", "weights", "bias", "cal_a", "cal_b", "registry")
        missing_keys = [k for k in required_keys if k not in engine_state]
        if missing_keys:
            raise ValueError(f"Engine state JSON missing required keys: {', '.join(missing_keys)}")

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

        self.eng = staged
        self.metrics_deltas = {}
        self.model_registry = imported_registry if imported_registry else []
        self._reconcile_model_registry()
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


    def validation_inspect(self) -> Dict[str, Any]:
        info = vlab.inspect_only()
        cached_report = None
        if os.path.exists(VALIDATION_CACHE_PATH):
            try:
                with open(VALIDATION_CACHE_PATH, encoding="utf-8") as fh:
                    cached = json.load(fh)
                if (
                    isinstance(cached, dict)
                    and cached.get("reproducibility", {}).get("dataset_sha256")
                    == info["inspection"]["dataset_sha256"]
                ):
                    cached_report = cached
            except Exception:
                cached_report = None
        info["cached_report"] = cached_report
        return info

    def validation_run(self, seed: int = 42) -> Dict[str, Any]:
        s = int(seed)
        if s < 0 or s > 999999:
            raise ValueError("seed must be an integer between 0 and 999999")
        report = vlab.run_validation_experiment(seed=s)
        os.makedirs(STATE_DIR, exist_ok=True)
        tmp_path = VALIDATION_CACHE_PATH + ".tmp"
        with open(tmp_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh)
        os.replace(tmp_path, VALIDATION_CACHE_PATH)
        return report


def dispatch(session: BridgeSession, req: Dict[str, Any]) -> Dict[str, Any]:
    action = req.get("action")
    params = req.get("params") or {}
    handlers = {
        "get_meta": lambda: session.get_meta(),
        "list_cases": lambda: session.list_cases(**params),
        "run_demo_case": lambda: session.run_demo_case(**params),
        "seed_showcase_cases": lambda: session.seed_showcase_cases(),
        "generate_world_case": lambda: session.generate_world_case(**params),
        "decide": lambda: session.decide(**params),
        "get_case": lambda: session.get_case(**params),
        "record_outcome": lambda: session.record_outcome(**params),
        "counterfactuals": lambda: session.counterfactuals(**params),
        "robustness": lambda: session.robustness(**params),
        "compare_cases": lambda: session.compare_cases(**params),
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
        "validation_inspect": lambda: session.validation_inspect(),
        "validation_run": lambda: session.validation_run(**params),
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
