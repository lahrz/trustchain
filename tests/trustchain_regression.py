#!/usr/bin/env python3
"""
Permanent regression test suite for TrustChain AI bridge extensions,
version consistency, confidence/contribution math, complete backup/restore,
validation, and simulation diagnostics.
"""
import copy
import importlib.util
import json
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

        with self.assertRaises(ValueError):
            self.session.record_outcome("DEMO-001", True, "duplicate")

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

    def test_simulation_diagnostics_present_and_consistent(self):
        sim = self.session.simulate(n=120, seed=7, batch=25)
        diag = sim["diagnostics"]
        self.assertIn("oracle_bayes_ceiling", diag)
        self.assertIn("policy_gate_escalations", diag)
        self.assertIn("counterfactual_threshold_tradeoffs", diag)
        self.assertEqual(len(diag["counterfactual_threshold_tradeoffs"]), 4)
        self.assertGreater(diag["escalated_total"], 0)

        # Small simulation edge case must never raise ZeroDivisionError even if esc_total == 0
        small_sim = self.session.simulate(n=20, seed=1, batch=10)
        self.assertEqual(small_sim["n"], 20)
        self.assertEqual(len(small_sim["diagnostics"]["findings"]), 4)

    def test_three_hackathon_demo_cases_and_outcome_boolean_validation(self):
        # Case 1: Clean approval
        clean_obs = [
            {"obs_id": "O1", "feature": "credit_score", "value": 700, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O2", "feature": "income_monthly", "value": 5000, "source": "bank_statements", "age_days": 5},
            {"obs_id": "O3", "feature": "debt_ratio", "value": 0.25, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O4", "feature": "identity_verified", "value": True, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O5", "feature": "sanctions_hit", "value": False, "source": "kyc_provider", "age_days": 1},
            {"obs_id": "O6", "feature": "requested_amount", "value": 50000, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O7", "feature": "employment_years", "value": 5, "source": "applicant_self_report", "age_days": 2},
            {"obs_id": "O8", "feature": "prior_defaults", "value": 0, "source": "credit_bureau", "age_days": 5},
            {"obs_id": "O9", "feature": "collateral_value", "value": 40000, "source": "applicant_self_report", "age_days": 2},
        ]
        c1 = self.session.decide("CLEAN-001", clean_obs, {"product": "SMB term loan", "channel": "online"})
        self.assertEqual(c1["trace"]["decision"]["model_action"], "APPROVE")
        self.assertEqual(c1["trace"]["decision"]["action"], "APPROVE")
        self.assertEqual(c1["trace"]["decision"]["decided_by"], "model")
        self.assertEqual(len(c1["trace"]["conflicts"]), 0)
        self.assertEqual(len(c1["trace"]["missing_information"]), 0)
        self.assertEqual(c1["trace"]["uncertainty"]["data_completeness"], 1.0)

        # Case 2: Sanctions-based hard rejection (strong financials overridden by policy:P-001)
        sanc_obs = [dict(o, value=True) if o["feature"] == "sanctions_hit" else dict(o) for o in clean_obs]
        c2 = self.session.decide("SANC-001", sanc_obs, {"product": "SMB term loan", "channel": "online"})
        self.assertEqual(c2["trace"]["decision"]["model_action"], "APPROVE")
        self.assertEqual(c2["trace"]["decision"]["action"], "DENY")
        self.assertEqual(c2["trace"]["decision"]["decided_by"], "policy:P-001")

        # Case 3: Conflicting evidence resulting in policy escalation (DEMO-001)
        c3 = self.session.run_demo_case("DEMO-001")
        self.assertEqual(c3["trace"]["decision"]["model_action"], "APPROVE")
        self.assertEqual(c3["trace"]["decision"]["action"], "ESCALATE")
        self.assertEqual(c3["trace"]["decision"]["decided_by"], "policy:P-006")
        self.assertGreaterEqual(len(c3["trace"]["conflicts"]), 1)
        self.assertTrue(any(m["field"] == "collateral_ratio" for m in c3["trace"]["missing_information"]))

        # Non-boolean actual_good must be rejected strictly
        with self.assertRaises(ValueError):
            self.session.record_outcome("CLEAN-001", "false")  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main(verbosity=2)
