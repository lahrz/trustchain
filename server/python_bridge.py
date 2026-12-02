#!/usr/bin/env python3
"""
Persistent JSON-over-stdin/stdout bridge to public/assets/aistudio/trustchain_proj_d400663e.py.
Imports and executes the user's exact TrustChainEngine without modifying any logic or text.
"""
from __future__ import annotations

import copy
import importlib.util
import io
import json
import os
import random
import sys
import tempfile
import time
import unittest
from typing import Any, Dict, List, Optional

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJ_PATH = os.path.join(ROOT_DIR, "public", "assets", "aistudio", "trustchain_proj_d400663e.py")

spec = importlib.util.spec_from_file_location("trustchain_proj", PROJ_PATH)
if spec is None or spec.loader is None:
    raise RuntimeError(f"Unable to load {PROJ_PATH}")
tc = importlib.util.module_from_spec(spec)
sys.modules["trustchain_proj"] = tc
spec.loader.exec_module(tc)


class BridgeSession:
    def __init__(self) -> None:
        self.eng = tc.TrustChainEngine()
        self.sim_eng: Optional[Any] = None
        self.sim_summary: Optional[Dict[str, Any]] = None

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

    def get_meta(self) -> Dict[str, Any]:
        ok, idx, msg = self.eng.log.verify()
        return {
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
            "snapshot": self.eng.snapshot(),
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
            "log_verify": {"ok": ok, "first_bad_seq": idx, "message": msg},
        }

    def run_demo_case(self, case_id: str = "DEMO-001") -> Dict[str, Any]:
        # If DEMO-001 already exists, use unique suffix unless fresh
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
        ok, idx, msg = self.eng.log.verify()
        return {
            "trace": tr,
            "outcome": None,
            "card": tc.render_card(tr),
            "mermaid": self.eng.graphs[cid].to_mermaid(),
            "snapshot": self.eng.snapshot(),
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "log_entries": self.eng.log.entries,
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
        return {
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": graph.to_mermaid(),
        }

    def record_outcome(self, case_id: str, actual_good: bool, notes: str = "") -> Dict[str, Any]:
        if case_id not in self.eng.traces:
            raise KeyError(f"Unknown case_id: {case_id}")
        rep = self.eng.record_outcome(case_id, bool(actual_good), notes=notes or "")
        tr = self.eng.traces[case_id]
        ok, idx, msg = self.eng.log.verify()
        return {
            "trace": tr,
            "outcome": rep,
            "card": tc.render_card(tr, rep),
            "mermaid": self.eng.graphs[case_id].to_mermaid(),
            "snapshot": self.eng.snapshot(),
            "registry": self.eng.registry.to_dict(),
            "cases": self._case_summaries(),
            "metrics": self.eng.metrics(self.eng.history),
            "log_entries": self.eng.log.entries,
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
        }

    def get_sim_case(self, case_id: str) -> Dict[str, Any]:
        if self.sim_eng is None or case_id not in self.sim_eng.traces:
            raise KeyError(f"Simulated case not found: {case_id}")
        tr = self.sim_eng.traces[case_id]
        out = self.sim_eng.outcomes.get(case_id)
        g = self.sim_eng.graphs[case_id]
        return {
            "trace": tr,
            "outcome": out,
            "card": tc.render_card(tr, out),
            "mermaid": g.to_mermaid(),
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
        self.eng.cfg = tc.Config.from_dict(cfg_dict)
        return {"config": self.eng.cfg.to_dict()}

    def reset_engine(self, keep_config: bool = False) -> Dict[str, Any]:
        cfg = self.eng.cfg if keep_config else tc.Config()
        self.eng = tc.TrustChainEngine(cfg=cfg)
        return self.get_meta()

    def export_state(self) -> Dict[str, Any]:
        with tempfile.NamedTemporaryFile("w+", suffix=".json", delete=False) as tf:
            path = tf.name
        try:
            self.eng.save_state(path)
            with open(path, encoding="utf-8") as fh:
                state = json.load(fh)
            return {
                "state": state,
                "audit_log_jsonl": "\n".join(tc.canon(e) for e in self.eng.log.entries),
            }
        finally:
            if os.path.exists(path):
                os.remove(path)

    def import_state(self, state: Dict[str, Any]) -> Dict[str, Any]:
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tf:
            json.dump(state, tf)
            path = tf.name
        try:
            self.eng.load_state(path)
            # Rehydrate graphs for loaded traces
            self.eng.graphs = {}
            for cid, tr in self.eng.traces.items():
                cfg = tc.Config.from_dict(tr["config_snapshot"]) if "config_snapshot" in tr else self.eng.cfg
                A = tc.evaluate(tr["inputs"]["observations"], tr["model_snapshot"], cfg)
                self.eng.graphs[cid] = tc.build_graph(cid, A, self.eng.outcomes.get(cid))
            return self.get_meta()
        finally:
            if os.path.exists(path):
                os.remove(path)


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
    # Preload DEMO-001? Keep initial session clean or let UI trigger; wait - starting with clean engine lets user see empty/ready state OR click DEMO-001 immediately!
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
