#!/usr/bin/env python3
"""
Permanent regression test suite for TrustChain AI bridge extensions:
- version consistency & historical preservation
- policy overrides & confidence disambiguation
- positive/negative evidence contribution reconciliation
- duplicate outcome rejection & persistence
- complete backup/restore & tamper rejection
- evidence quality deduplication, staleness & conflict flagging
- non-mutating counterfactuals & deterministic robustness sweep
- model registry governance, case comparison, search/pagination & confusion matrix
"""
import copy
import importlib.util
import math
import os
import sys
import tempfile
import unittest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _load_bridge_in_dir(data_dir: str):
    os.environ["TRUSTCHAIN_DATA_DIR"] = data_dir
    mod_name = f"python_bridge_test_{abs(hash(data_dir))}"
    bridge_path = os.path.join(ROOT_DIR, "server", "python_bridge.py")
    spec = importlib.util.spec_from_file_location(mod_name, bridge_path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    return mod


class TrustChainRegressionTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.bridge_mod = _load_bridge_in_dir(self._tmp.name)
        self.session = self.bridge_mod.BridgeSession()

    def tearDown(self):
        self._tmp.cleanup()

    def _clean_obs(self):
        return [
            {"obs_id": "O1", "feature": "credit_score", "value": 720, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O2", "feature": "income_monthly", "value": 6000, "source": "bank_statements", "age_days": 5},
            {"obs_id": "O3", "feature": "debt_ratio", "value": 0.22, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O4", "feature": "identity_verified", "value": True, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O5", "feature": "sanctions_hit", "value": False, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O6", "feature": "requested_amount", "value": 45000, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O7", "feature": "employment_years", "value": 6, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O8", "feature": "prior_defaults", "value": 0, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O9", "feature": "collateral_value", "value": 50000, "source": "applicant_self_report", "age_days": 2},
        ]

    def test_model_version_consistency_and_historical_trace_preservation(self):
        demo = self.session.run_demo_case("DEMO-001")
        self.assertEqual(demo["engine_version"], 1)
        self.assertEqual(demo["trace"]["model_version"], 1)
        self.assertFalse(demo["analysis"]["is_historical_model"])

        after_def = self.session.record_outcome("DEMO-001", False, "defaulted")
        self.assertEqual(after_def["engine_version"], 2)
        self.assertEqual(after_def["trace"]["model_version"], 1)
        self.assertTrue(after_def["analysis"]["is_historical_model"])

        c2 = self.session.decide("CLEAN-002", self._clean_obs())
        self.assertEqual(c2["engine_version"], 2)
        self.assertEqual(c2["trace"]["model_version"], 2)

        after_good = self.session.record_outcome("CLEAN-002", True, "repaid")
        self.assertEqual(after_good["engine_version"], 3)
        self.assertEqual(after_good["trace"]["model_version"], 2)

        fetched_demo = self.session.get_case("DEMO-001")
        self.assertEqual(fetched_demo["engine_version"], 3)
        self.assertEqual(fetched_demo["trace"]["model_version"], 1)
        self.assertTrue(self.session.replay_check("DEMO-001")["ok"])
        self.assertTrue(self.session.replay_check("CLEAN-002")["ok"])

    def test_policy_override_and_confidence_disambiguation(self):
        demo = self.session.run_demo_case("DEMO-001")
        tr = demo["trace"]
        an = demo["analysis"]
        self.assertEqual(tr["decision"]["model_action"], "APPROVE")
        self.assertEqual(tr["decision"]["action"], "ESCALATE")
        self.assertEqual(tr["decision"]["decided_by"], "policy:P-006")
        p6 = next(p for p in an["policy_explanations"] if p["policy_id"] == "P-006")
        self.assertTrue(p6["triggered"])
        self.assertTrue(p6["overrode_model"])

        cb = an["confidence_breakdown"]
        self.assertEqual(cb["decision_certainty_kind"], "POLICY_RULE_ENFORCEMENT")
        self.assertEqual(cb["decision_certainty"], 1.0)
        self.assertIn("NOT", cb["decision_certainty_note"])
        self.assertLess(cb["predictive_probability"], 0.9)

        clean = self.session.decide("CLEAN-001", self._clean_obs())
        self.assertEqual(clean["analysis"]["confidence_breakdown"]["decision_certainty_kind"], "MODEL_ACTION_PROBABILITY")

    def test_positive_and_negative_contributions_reconcile_probability(self):
        mixed_obs = [
            {"obs_id": "O1", "feature": "credit_score", "value": 580, "source": "credit_bureau", "age_days": 4},
            {"obs_id": "O2", "feature": "income_monthly", "value": 9000, "source": "bank_statements", "age_days": 3},
            {"obs_id": "O3", "feature": "debt_ratio", "value": 0.65, "source": "credit_bureau", "age_days": 4},
            {"obs_id": "O4", "feature": "identity_verified", "value": True, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O5", "feature": "sanctions_hit", "value": False, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O6", "feature": "requested_amount", "value": 45000, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O7", "feature": "employment_years", "value": 8, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O8", "feature": "prior_defaults", "value": 1, "source": "credit_bureau", "age_days": 10},
            {"obs_id": "O9", "feature": "collateral_value", "value": 60000, "source": "applicant_self_report", "age_days": 2},
        ]
        res = self.session.decide("MIXED-1", mixed_obs)
        rec = res["analysis"]["reconciliation"]
        self.assertGreater(rec["positive_sum"], 0.0)
        self.assertLess(rec["negative_sum"], 0.0)
        self.assertAlmostEqual(rec["reconstructed_raw_logit"], rec["raw_logit"], places=2)
        expected_p = 1.0 / (1.0 + math.exp(-(rec["cal_a"] * rec["shrunk_logit"] + rec["cal_b"])))
        self.assertAlmostEqual(expected_p, rec["p_good"], places=3)

    def test_duplicate_outcome_rejected_and_learning_persists(self):
        self.session.run_demo_case("DEMO-001")
        out1 = self.session.record_outcome("DEMO-001", False, "defaulted")
        delta = out1["analysis"]["metrics_delta"]
        self.assertEqual(delta["before"]["n"], 0)
        self.assertEqual(delta["after"]["n"], 1)
        self.assertIsNotNone(out1["outcome"].get("error_attribution"))

        before_entries = len(self.session.get_meta()["log_entries"])
        with self.assertRaises(ValueError):
            self.session.record_outcome("DEMO-001", True, "duplicate")
        after_dup_meta = self.session.get_meta()
        self.assertEqual(after_dup_meta["engine_version"], 2)
        self.assertEqual(len(after_dup_meta["log_entries"]), before_entries)

        fetched = self.session.get_case("DEMO-001")
        self.assertTrue(fetched["log_verify"]["ok"])
        self.assertIsNone(fetched["log_verify"]["first_bad_seq"])
        self.assertEqual(fetched["log_verify"]["entries_count"], before_entries)

        # Reload in fresh session from same data dir
        reloaded = self.bridge_mod.BridgeSession()
        meta = reloaded.get_meta()
        self.assertEqual(meta["engine_version"], 2)
        self.assertEqual(len(meta["cases"]), 1)
        self.assertTrue(meta["log_verify"]["ok"])

    def test_complete_backup_vs_partial_import_and_tamper_rejection(self):
        self.session.run_demo_case("DEMO-001")
        self.session.record_outcome("DEMO-001", False, "defaulted")
        exported = self.session.export_state()
        backup = exported["complete_backup"]
        self.assertEqual(backup["backup_format"], "trustchain.backup.v1")
        self.assertGreater(len(backup["audit_log"]), 0)
        self.assertIn("model_registry", backup)

        # Tampered backup must be rejected without wiping live state
        tampered = copy.deepcopy(backup)
        tampered["audit_log"][0]["payload"]["tampered"] = True
        with self.assertRaises(ValueError):
            self.session.import_state(tampered)
        self.assertEqual(self.session.get_meta()["engine_version"], 2)

        # Reset and restore complete backup
        self.session.reset_engine()
        self.assertEqual(self.session.get_meta()["engine_version"], 1)
        restored_meta = self.session.import_state(backup)
        rep = restored_meta["restore_report"]
        self.assertEqual(rep["mode"], "COMPLETE_BACKUP")
        self.assertTrue(rep["audit_log_restored"])
        self.assertTrue(rep["audit_log_verified"])
        self.assertEqual(rep["restored_engine_version"], 2)
        self.assertEqual(rep["historical_trace_versions"]["DEMO-001"], 1)
        self.assertTrue(restored_meta["log_verify"]["ok"])

        # Partial engine-state-only import clearly reports missing audit log
        self.session.reset_engine()
        partial_meta = self.session.import_state(exported["state"])
        prep = partial_meta["restore_report"]
        self.assertEqual(prep["mode"], "PARTIAL_ENGINE_STATE_ONLY")
        self.assertFalse(prep["audit_log_restored"])
        self.assertTrue(len(prep["warnings"]) > 0)

    def test_invalid_inputs_and_threshold_validation(self):
        with self.assertRaises(ValueError):
            self.session.update_config({"deny_thr": 0.8, "p_lo_floor": 0.4, "approve_thr": 0.72})
        with self.assertRaises(ValueError):
            self.session.update_config({"halflife_days": 0})
        with self.assertRaises(ValueError):
            self.session.decide("", self._clean_obs())
        with self.assertRaises(ValueError):
            self.session.decide("BAD-NAN", [{"feature": "credit_score", "value": float("nan"), "source": "credit_bureau"}])

    def test_simulation_diagnostics_and_confusion_matrix(self):
        sim = self.session.simulate(n=120, seed=7, batch=25)
        diag = sim["diagnostics"]
        self.assertIn("oracle_bayes_ceiling", diag)
        self.assertIn("policy_gate_escalations", diag)
        self.assertIn("counterfactual_threshold_tradeoffs", diag)
        self.assertIn("confusion_matrix", diag)
        self.assertIn("synthetic_limitations", diag)
        self.assertGreater(sim["duration_ms"], 0)
        cm = diag["confusion_matrix"]
        total_partitioned = (
            cm["tp_approve_good"]
            + cm["fp_approve_default"]
            + cm["tn_deny_default"]
            + cm["fn_deny_good"]
            + cm["escalated_good"]
            + cm["escalated_default"]
        )
        self.assertEqual(total_partitioned, 120)
        self.assertEqual(len(diag["counterfactual_threshold_tradeoffs"]), 4)
        self.assertGreater(diag["escalated_total"], 0)

        bp = sim["batch_progression"]
        self.assertEqual(len(bp), math.ceil(120 / 25))
        self.assertEqual(bp[-1]["cases_processed"], 120)
        self.assertEqual(bp[0]["batch_index"], 1)
        self.assertTrue(all(bp[i]["cases_processed"] < bp[i + 1]["cases_processed"] for i in range(len(bp) - 1)))

        sim_repeat = self.session.simulate(n=120, seed=7, batch=25)
        self.assertEqual(sim_repeat["overall"], sim["overall"])
        self.assertEqual(sim_repeat["final"]["weights"], sim["final"]["weights"])
        self.assertEqual(sim_repeat["batch_progression"], sim["batch_progression"])

        sim_case = self.session.get_sim_case("C00000")
        self.assertTrue(sim_case["log_verify"]["ok"])
        self.assertGreater(sim_case["log_verify"]["entries_count"], 0)

        # Small simulation edge case must never raise ZeroDivisionError even if esc_total == 0
        small_sim = self.session.simulate(n=20, seed=1, batch=10)
        self.assertEqual(small_sim["n"], 20)
        self.assertEqual(len(small_sim["diagnostics"]["findings"]), 4)

    def test_evidence_quality_deduplication_staleness_and_conflict_flagging(self):
        obs = self._clean_obs()
        # Add correlated duplicate from credit_bureau on credit_score + stale bank statement
        obs.append({"obs_id": "O1B", "feature": "credit_score", "value": 715, "source": "credit_bureau", "age_days": 90})
        obs.append({"obs_id": "O2B", "feature": "income_monthly", "value": 12000, "source": "applicant_self_report", "age_days": 2})

        res = self.session.decide("QUAL-001", obs)
        eq = res["analysis"]["evidence_quality"]
        self.assertEqual(eq["raw_observation_count"], 11)
        self.assertEqual(eq["correlated_duplicates_collapsed"], 1)
        self.assertEqual(eq["deduplicated_observation_count"], 10)

        by_id = {item["obs_id"]: item for item in eq["items"]}
        self.assertFalse(by_id["O1B"]["deduplicated_retained"])
        self.assertEqual(by_id["O1B"]["status"], "DISCOUNTED")
        self.assertEqual(by_id["O2B"]["status"], "FLAGGED")
        self.assertEqual(by_id["O1"]["status"], "TRUSTED")
        self.assertEqual(by_id["O6"]["status"], "DISCOUNTED")

    def test_counterfactuals_non_mutating_and_robustness_sweep(self):
        self.session.seed_showcase_cases()
        before_case = self.session.get_case("DEMO-001")
        before_digest = before_case["trace"]["replay_digest"]

        # Reconciling conflicting credit_score & income_monthly and adding collateral clears ESCALATE -> APPROVE
        cf = self.session.counterfactuals(
            "DEMO-001",
            omit_sources=["third_party_scorer"],
            feature_overrides={"credit_score": 730, "income_monthly": 7500, "collateral_value": 60000},
        )
        self.assertTrue(cf["hypothetical"])
        self.assertFalse(cf["original_trace_mutated"])
        self.assertGreaterEqual(len(cf["scenarios"]), 3)
        self.assertIsNotNone(cf["custom_result"])
        self.assertEqual(cf["custom_result"]["conflicts_count"], 0)
        self.assertEqual(cf["custom_result"]["final_action"], "APPROVE")

        # Clearing sanctions flag in counterfactual flips SANC-002 from DENY -> APPROVE
        cf_sanc = self.session.counterfactuals("SANC-002", feature_overrides={"sanctions_hit": False})
        self.assertEqual(cf_sanc["baseline"]["final_action"], "DENY")
        self.assertEqual(cf_sanc["custom_result"]["final_action"], "APPROVE")

        # Historical traces and replay must be completely untouched
        after_case = self.session.get_case("DEMO-001")
        self.assertEqual(after_case["trace"]["replay_digest"], before_digest)
        self.assertEqual(after_case["trace"]["decision"]["action"], "ESCALATE")
        self.assertTrue(self.session.replay_check("DEMO-001")["ok"])
        self.assertTrue(self.session.replay_check("SANC-002")["ok"])

        rob = self.session.robustness("DEMO-001")
        self.assertIn(rob["stability_label"], ("STABLE", "SENSITIVE"))
        self.assertGreaterEqual(rob["perturbations_tested"], 7)
        self.assertGreaterEqual(rob["p_good_spread"], 0.0)
        self.assertIn("not a statistically calibrated probability", rob["methodology_note"].lower())

        rob_clean = self.session.robustness("CLEAN-001")
        self.assertEqual(rob_clean["baseline_action"], "APPROVE")
        self.assertEqual(rob_clean["perturbations_tested"], 9)

    def test_model_registry_compare_cases_and_paginated_search(self):
        meta0 = self.session.seed_showcase_cases()
        self.assertEqual(set(meta0["showcase_created"]), {"CLEAN-001", "SANC-002", "DEMO-001"})
        self.assertEqual(len(meta0["model_registry"]), 1)
        self.assertTrue(meta0["model_registry"][0]["is_active"])

        # Compare CLEAN-001 vs SANC-002
        cmp_res = self.session.compare_cases("CLEAN-001", "SANC-002")
        self.assertEqual(cmp_res["case_a"]["action"], "APPROVE")
        self.assertEqual(cmp_res["case_b"]["action"], "DENY")
        self.assertEqual(cmp_res["case_b"]["decided_by"], "policy:P-001")
        self.assertGreater(len(cmp_res["feature_diffs"]), 0)

        # Record outcome updates model registry with audit reason
        after = self.session.record_outcome("CLEAN-001", True, "paid in full")
        reg = after["model_registry"]
        self.assertEqual(len(reg), 2)
        self.assertEqual(reg[0]["version"], 2)
        self.assertTrue(reg[0]["is_active"])
        self.assertEqual(reg[0]["trigger_case_id"], "CLEAN-001")
        self.assertEqual(reg[1]["version"], 1)
        self.assertFalse(reg[1]["is_active"])

        # Search and pagination
        page1 = self.session.list_cases(page=1, page_size=2, q="", action="ALL")
        self.assertEqual(page1["total"], 3)
        self.assertEqual(len(page1["items"]), 2)
        self.assertEqual(page1["total_pages"], 2)

        esc_only = self.session.list_cases(action="ESCALATE", has_conflict="YES")
        self.assertEqual(esc_only["total"], 1)
        self.assertEqual(esc_only["items"][0]["case_id"], "DEMO-001")

        # Validate non-boolean actual_good still rejected strictly
        with self.assertRaises(ValueError):
            self.session.record_outcome("SANC-002", "false")  # type: ignore[arg-type]

    def test_malformed_jsonl_and_invalid_payload_shapes_rejected(self):
        with self.assertRaises(ValueError):
            self.session.verify_log(jsonl_text="{not-valid-json\n")
        with self.assertRaises(ValueError):
            self.session.verify_log(jsonl_text="123\n")
        with self.assertRaises(ValueError):
            self.session.decide("BAD-OBS", ["not-a-dict"])  # type: ignore[list-item]
        with self.assertRaises(ValueError):
            self.session.decide("BAD-CTX", self._clean_obs(), context=["bad"])  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            self.session.import_state({"version": 1, "weights": {}, "bias": 0, "cal_a": 1, "cal_b": 0, "registry": {}}, audit_log_jsonl="{bad")


if __name__ == "__main__":
    unittest.main(verbosity=2)
