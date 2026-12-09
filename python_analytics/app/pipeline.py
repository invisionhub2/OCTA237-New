"""
Independently Deployable Historical Analytics Pipeline (Phase 10).
Uses Pandas and NumPy vectorized group-by operations with explicit missing-year tracking.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

import numpy as np
import pandas as pd


DIFFICULTY_SCORE_MAP = {"easy": 1.0, "medium": 2.0, "hard": 3.0}


def compute_historical_metrics_vectorized(payload: dict[str, Any]) -> dict[str, Any]:
    min_year = int(payload["minYear"])
    max_year = int(payload["maxYear"])
    observations = payload.get("observations", [])
    topic_catalog = payload.get("topicCatalog", [])
    all_years = list(range(min_year, max_year + 1))

    canonical_source = json.dumps(
        sorted(
            observations,
            key=lambda r: (r["topicCode"], int(r["examYear"]), r["difficulty"]),
        ),
        sort_keys=True,
    )
    source_checksum = hashlib.sha256(canonical_source.encode("utf-8")).hexdigest()

    if not observations:
        return {
            "missingYears": all_years,
            "totalObservedQuestions": 0,
            "sourceChecksum": source_checksum,
            "pipelineEngine": "python_pandas",
            "metrics": [],
        }

    df = pd.DataFrame(observations)
    df["examYear"] = df["examYear"].astype(int)
    df["questionCount"] = df["questionCount"].astype(int)
    df["difficultyWeight"] = df["difficulty"].map(DIFFICULTY_SCORE_MAP).fillna(2.0) * df["questionCount"]

    observed_years_set = set(df["examYear"].unique().tolist())
    missing_years = [y for y in all_years if y not in observed_years_set]

    yearly_totals = df.groupby("examYear")["questionCount"].sum().to_dict()
    total_observed_questions = int(df["questionCount"].sum())

    # Vectorized difficulty breakdown per topic
    diff_pivot = (
        df.pivot_table(
            index="topicId",
            columns="difficulty",
            values="questionCount",
            aggfunc="sum",
            fill_value=0,
        )
        .reindex(columns=["easy", "medium", "hard"], fill_value=0)
    )

    topic_year_agg = (
        df.groupby(["topicId", "examYear"], as_index=False)
        .agg(
            question_count=("questionCount", "sum"),
            difficulty_weighted=("difficultyWeight", "sum"),
        )
    )
    topic_year_agg["avg_diff"] = topic_year_agg["difficulty_weighted"] / np.maximum(
        topic_year_agg["question_count"], 1
    )

    metrics = []
    for topic in topic_catalog:
        tid = topic["topicId"]
        t_rows = topic_year_agg[topic_year_agg["topicId"] == tid].set_index("examYear")

        yearly_series = []
        observed_counts = []
        observed_x = []
        for year in all_years:
            if year not in observed_years_set:
                yearly_series.append(
                    {
                        "year": year,
                        "status": "MISSING_EXPLICIT",
                        "questionCount": 0,
                        "avgDifficultyScore": None,
                        "shareOfPaperPercent": None,
                    }
                )
                continue

            q_count = int(t_rows.loc[year, "question_count"]) if year in t_rows.index else 0
            avg_d = float(round(t_rows.loc[year, "avg_diff"], 2)) if year in t_rows.index and q_count > 0 else None
            paper_total = yearly_totals.get(year, 0)
            share_pct = round((q_count / paper_total) * 100.0, 2) if paper_total > 0 else 0.0
            observed_counts.append(q_count)
            observed_x.append(year)
            yearly_series.append(
                {
                    "year": year,
                    "status": "OBSERVED",
                    "questionCount": q_count,
                    "avgDifficultyScore": avg_d,
                    "shareOfPaperPercent": share_pct,
                }
            )

        arr = np.array(observed_counts, dtype=float) if observed_counts else np.array([0.0])
        mean_q = float(np.mean(arr))
        std_q = float(np.std(arr, ddof=0))
        total_q = int(np.sum(arr))
        share_total = round((total_q / total_observed_questions) * 100.0, 2) if total_observed_questions > 0 else 0.0

        slope = 0.0
        if len(observed_x) >= 2:
            x_arr = np.array(observed_x, dtype=float)
            x_centered = x_arr - np.mean(x_arr)
            denom = float(np.sum(x_centered ** 2))
            if denom > 0:
                slope = float(np.sum(x_centered * (arr - mean_q)) / denom)

        if tid in diff_pivot.index and total_q > 0:
            easy_s = round(float(diff_pivot.loc[tid, "easy"]) / total_q * 100.0, 1)
            med_s = round(float(diff_pivot.loc[tid, "medium"]) / total_q * 100.0, 1)
            hard_s = round(float(diff_pivot.loc[tid, "hard"]) / total_q * 100.0, 1)
        else:
            easy_s, med_s, hard_s = 0.0, 0.0, 0.0

        appeared_years = [item["year"] for item in yearly_series if item["status"] == "OBSERVED" and item["questionCount"] > 0]
        last_appeared = max(appeared_years) if appeared_years else None

        metrics.append(
            {
                "topicId": tid,
                "topicCode": topic["topicCode"],
                "topicTitle": topic["topicTitle"],
                "observedYearsCount": len(observed_counts),
                "missingYearsCount": len(missing_years),
                "totalQuestionCount": total_q,
                "meanQuestionsPerObservedYear": round(mean_q, 3),
                "stdDevQuestions": round(std_q, 3),
                "shareOfTotalPercent": share_total,
                "linearTrendSlope": round(slope, 4),
                "easySharePercent": easy_s,
                "mediumSharePercent": med_s,
                "hardSharePercent": hard_s,
                "lastAppearedYear": last_appeared,
                "yearlySeries": yearly_series,
            }
        )

    return {
        "missingYears": missing_years,
        "totalObservedQuestions": total_observed_questions,
        "sourceChecksum": source_checksum,
        "pipelineEngine": "python_pandas",
        "metrics": metrics,
    }
