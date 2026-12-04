#!/usr/bin/env python3
"""
Automated tests for the Isolated Real-World Validation Lab:
1. Leakage prevention (zero ID or demographic SEX/AGE/MARRIAGE/EDUCATION in inputs)
2. Grouped stratified 70/15/15 split integrity & duplicate behavioral profile isolation
3. Complete isolation from TrustChainEngine, weights, policies, and audit log
4. Deterministic reproducibility with seed=42 and real non-trivial performance
5. Exactness of PR-AUC, ROC-AUC, ECE, confusion matrix, false approval rate, and fairness audits
"""
import importlib.util
import os
import sys
import tempfile
import unittest

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VLAB_PATH = os.path.join(ROOT_DIR, "server", "validation_lab.py")

spec = importlib.util.spec_from_file_location("validation_lab", VLAB_PATH)
assert spec and spec.loader
vlab = importlib.util.module_from_spec(spec)
sys.modules["validation_lab"] = vlab
spec.loader.exec_module(vlab)


class ValidationLabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.loaded = vlab._load_raw_dataset()
        cls.records = cls.loaded["records"]
        cls.inspection = cls.loaded["inspection"]

    def test_dataset_inspection_counts_and_dual_header_handling(self):
        self.assertEqual(self.inspection["rows_count"], 30000)
        self.assertEqual(self.inspection["columns_count"], 25)
        self.assertEqual(len(self.inspection["behavioral_features"]), 19)
        self.assertEqual(
            self.inspection["sensitive_attributes_quarantined"],
            ["SEX", "AGE", "MARRIAGE", "EDUCATION"],
        )
        self.assertEqual(self.inspection["excluded_identifier"], "ID")
        self.assertEqual(self.inspection["missing_values_count"], 0)
        self.assertEqual(self.inspection["class_balance"]["default_1"], 6636)
        self.assertEqual(self.inspection["class_balance"]["non_default_0"], 23364)
        self.assertEqual(self.inspection["unique_19_feature_profiles"], 29183)
        self.assertEqual(self.inspection["extra_duplicate_19_feature_rows"], 817)

    def test_leakage_prevention_zero_id_or_demographic_influence(self):
        sample = self.records[:25]
        for rec in sample:
            self.assertEqual(set(rec["behav"].keys()), set(vlab.BEHAVIORAL_FEATURES))
            for forbidden in ("ID", "SEX", "AGE", "MARRIAGE", "EDUCATION", "default payment next month"):
                self.assertNotIn(forbidden, rec["behav"])

            v1 = vlab.extract_behavioral_vector(rec["behav"])
            t1 = vlab.extract_tree_compact_vector(rec["behav"])
            s1 = vlab._behavioral_evidence_signals(rec["behav"])

            perturbed = dict(rec)
            perturbed["row_id"] = rec["row_id"] + 99999
            perturbed["demographics"] = {"SEX": 99, "AGE": 99, "MARRIAGE": 99, "EDUCATION": 99}
            v2 = vlab.extract_behavioral_vector(perturbed["behav"])
            t2 = vlab.extract_tree_compact_vector(perturbed["behav"])
            s2 = vlab._behavioral_evidence_signals(perturbed["behav"])

            self.assertEqual(v1, v2)
            self.assertEqual(t1, t2)
            self.assertEqual(s1, s2)

    def test_grouped_stratified_split_integrity_and_zero_profile_leakage(self):
        train, cal, test, split_meta = vlab.grouped_stratified_split(self.records, seed=42)
        self.assertEqual(len(train) + len(cal) + len(test), 30000)

        self.assertAlmostEqual(len(train) / 30000.0, 0.70, places=2)
        self.assertAlmostEqual(len(cal) / 30000.0, 0.15, places=2)
        self.assertAlmostEqual(len(test) / 30000.0, 0.15, places=2)

        for split_name in ("train", "calibration", "test"):
            dr = split_meta["splits"][split_name]["default_rate"]
            self.assertGreater(dr, 0.20)
            self.assertLess(dr, 0.24)

        ids_tr = {r["row_id"] for r in train}
        ids_cal = {r["row_id"] for r in cal}
        ids_te = {r["row_id"] for r in test}
        self.assertEqual(len(ids_tr & ids_cal), 0)
        self.assertEqual(len(ids_tr & ids_te), 0)
        self.assertEqual(len(ids_cal & ids_te), 0)

        p_tr = {r["behav_tuple"] for r in train}
        p_cal = {r["behav_tuple"] for r in cal}
        p_te = {r["behav_tuple"] for r in test}
        self.assertEqual(len(p_tr & p_cal), 0)
        self.assertEqual(len(p_tr & p_te), 0)
        self.assertEqual(len(p_cal & p_te), 0)

    def test_metric_and_fairness_calculations_exact(self):
        y_true = [1, 1, 0, 1, 0, 0]
        y_prob = [0.9, 0.8, 0.7, 0.4, 0.2, 0.1]
        roc = vlab.compute_roc_auc(y_true, y_prob)
        self.assertAlmostEqual(roc, 8.0 / 9.0, places=4)

        pr = vlab.compute_pr_auc(y_true, y_prob)
        expected_ap = (1.0 / 3.0) * 1.0 + (1.0 / 3.0) * 1.0 + (1.0 / 3.0) * (3.0 / 4.0)
        self.assertAlmostEqual(pr, expected_ap, places=4)

        eval_res = vlab.evaluate_binary_predictions("m", "TestModel", "test", y_true, y_prob, threshold=0.5)
        cm = eval_res["confusion_matrix"]
        self.assertEqual(cm["tp_predicted_default_actual_default"], 2)
        self.assertEqual(cm["fp_predicted_default_actual_good"], 1)
        self.assertEqual(cm["tn_predicted_good_actual_good"], 2)
        self.assertEqual(cm["fn_predicted_good_actual_default"], 1)
        self.assertAlmostEqual(eval_res["metrics"]["false_approval_rate"], 1.0 / 3.0, places=4)

        fake_test = [
            {"y": y_true[i], "demographics": {"SEX": 1 if i < 3 else 2, "AGE": 25, "MARRIAGE": 1, "EDUCATION": 1}}
            for i in range(len(y_true))
        ]
        fair = vlab.compute_fairness_audit(fake_test, y_prob, threshold=0.5)
        self.assertTrue(all(sg["low_sample_warning"] for sg in fair["attributes"]["SEX"]["subgroups"]))
        self.assertTrue(all(sg["low_default_count_warning"] for sg in fair["attributes"]["SEX"]["subgroups"]))
        male_sg = next(sg for sg in fair["attributes"]["SEX"]["subgroups"] if sg["subgroup"].startswith("Male"))
        # Male indices 0,1,2: y=[1,1,0], prob=[0.9,0.8,0.7] -> pred=[1,1,1] -> 1 actual good denied out of 1 good -> FPR = 1.0
        self.assertAlmostEqual(male_sg["false_positive_rate_default"], 1.0, places=4)
        self.assertIn("ece", male_sg)
        self.assertIsNotNone(male_sg["observed_default_rate_ci95"])

    def test_heldout_test_zero_leakage_invariance(self):
        """Mutating held-out Test features & labels must not alter any trained parameters, calibrators, or thresholds."""
        train, cal, test, _ = vlab.grouped_stratified_split(self.records, seed=42)
        test_mut = []
        for rec in test:
            behav_mut = dict(rec["behav"])
            behav_mut["LIMIT_BAL"] = behav_mut["LIMIT_BAL"] * 5 + 12345
            behav_mut["PAY_0"] = 8
            test_mut.append({
                "row_id": rec["row_id"],
                "behav_tuple": rec["behav_tuple"],
                "behav": behav_mut,
                "demographics": rec["demographics"],
                "y": 1 - rec["y"],
            })

        lr_cal_a, _, lr_p_a, lr_sc_a = vlab._fit_and_predict_logistic(train, cal, test, seed=42)
        lr_cal_b, _, lr_p_b, lr_sc_b = vlab._fit_and_predict_logistic(train, cal, test_mut, seed=42)
        self.assertEqual(lr_cal_a, lr_cal_b)
        self.assertEqual(lr_p_a, lr_p_b)
        self.assertEqual(lr_sc_a, lr_sc_b)

        gb_cal_a, _, gb_p_a = vlab._fit_and_predict_gbdt(train, cal, test, seed=42)
        gb_cal_b, _, gb_p_b = vlab._fit_and_predict_gbdt(train, cal, test_mut, seed=42)
        self.assertEqual(gb_cal_a, gb_cal_b)
        self.assertEqual(gb_p_a, gb_p_b)
        self.assertEqual(gb_p_a["n_trees"], 28)

        tc_a = vlab._fit_and_run_trustchain_adapter(train, cal, test, seed=42)
        tc_b = vlab._fit_and_run_trustchain_adapter(train, cal, test_mut, seed=42)
        self.assertEqual(tc_a["p_cal"], tc_b["p_cal"])
        self.assertEqual(tc_a["cal_a"], tc_b["cal_a"])
        self.assertEqual(tc_a["cal_b"], tc_b["cal_b"])
        self.assertEqual(tc_a["f1_threshold"], tc_b["f1_threshold"])
        self.assertEqual(tc_a["policy_cfg"], tc_b["policy_cfg"])

    def test_reproducibility_bootstrap_denominators_and_complete_engine_isolation(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            os.environ["TRUSTCHAIN_DATA_DIR"] = tmp_dir
            bridge_path = os.path.join(ROOT_DIR, "server", "python_bridge.py")
            bspec = importlib.util.spec_from_file_location("bridge_isolation_chk", bridge_path)
            assert bspec and bspec.loader
            bmod = importlib.util.module_from_spec(bspec)
            sys.modules["bridge_isolation_chk"] = bmod
            bspec.loader.exec_module(bmod)

            session = bmod.BridgeSession()
            snap_before = session.eng.snapshot()
            cfg_before = session.eng.cfg.to_dict()
            log_len_before = len(session.eng.log.entries)

            run1 = session.validation_run(seed=42)
            run2 = vlab.run_validation_experiment(seed=42)

            self.assertEqual(session.eng.snapshot(), snap_before)
            self.assertEqual(session.eng.cfg.to_dict(), cfg_before)
            self.assertEqual(len(session.eng.log.entries), log_len_before)
            self.assertFalse(os.path.exists(os.path.join(tmp_dir, "bridge_state.json")))
            self.assertFalse(os.path.exists(os.path.join(tmp_dir, "bridge_audit.jsonl")))

            self.assertEqual(
                run1["reproducibility"]["split_summary"],
                run2["reproducibility"]["split_summary"],
            )
            self.assertEqual(run1["models"], run2["models"])
            self.assertEqual(run1["model_comparisons"], run2["model_comparisons"])
            self.assertEqual(run1["escalation_coverage_tradeoffs"], run2["escalation_coverage_tradeoffs"])

            # Conflicting profile accounting check
            conf = run1["reproducibility"]["split_summary"]["conflicting_target_19_feature_groups"]
            self.assertEqual(conf["total_groups"], 85)
            self.assertEqual(conf["total_rows"], 806)
            self.assertEqual(sum(conf["by_split_groups"].values()), 85)
            self.assertEqual(sum(conf["by_split_rows"].values()), 806)

            by_id = {m["model_id"]: m for m in run1["models"]}
            self.assertEqual(set(by_id.keys()), {"majority_class", "logistic_regression", "gbdt_baseline", "trustchain_adapter"})
            self.assertEqual(by_id["gbdt_baseline"]["model_params"]["n_trees"], 28)
            self.assertAlmostEqual(by_id["majority_class"]["metrics"]["roc_auc"], 0.5, places=3)
            self.assertGreater(by_id["gbdt_baseline"]["metrics"]["roc_auc"], by_id["trustchain_adapter"]["metrics"]["roc_auc"])

            # Bootstrap 95% CIs bracket point estimates
            for m in run1["models"]:
                bci = m["bootstrap_ci_95"]
                self.assertEqual(bci["n_boot"], 1000)
                for metric_key in ("pr_auc", "roc_auc", "brier_score"):
                    est = m["metrics"][metric_key]
                    lo, hi = bci[metric_key]["ci_95"]
                    self.assertLessEqual(lo, est + 1e-4)
                    self.assertGreaterEqual(hi, est - 1e-4)

            # Paired comparison reflects GBDT > TrustChain on ROC-AUC
            cmp_tg = run1["model_comparisons"]["trustchain_vs_gbdt"]
            self.assertLess(cmp_tg["delta_roc_auc"]["estimate"], 0.0)
            self.assertTrue(cmp_tg["delta_roc_auc"]["ci_excludes_zero"])

            # Automated vs overall accuracy and escalation cohort partitioning checks
            tc_m = by_id["trustchain_adapter"]
            tw = tc_m["three_way_policy_metrics"]
            self.assertEqual(
                tw["approved_total"] + tw["denied_total"] + tw["escalated_total"],
                tc_m["n_test"],
            )
            self.assertEqual(tw["automated_decision_denominator"], tw["approved_total"] + tw["denied_total"])
            self.assertEqual(tw["overall_binary_accuracy_all_test"], tc_m["metrics"]["accuracy"])
            esc_out = tw["escalation_outcomes"]
            self.assertEqual(esc_out["escalated_good"] + esc_out["escalated_default"], tw["escalated_total"])
            self.assertIn("metric_definitions", run1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
