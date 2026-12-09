"""
FastAPI entrypoint for the independently deployable JAMB Python Analytics service.
"""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from pydantic import BaseModel

from .pipeline import compute_historical_metrics_vectorized

app = FastAPI(title="JAMB Historical Analytics Service", version="1.0.0")


class ComputeRequest(BaseModel):
    subjectId: str
    subjectCode: str
    subjectName: str
    minYear: int
    maxYear: int
    calculationVersion: str
    observations: list[dict[str, Any]]
    topicCatalog: list[dict[str, Any]]


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "engine": "python_pandas"}


@app.post("/v1/analytics/compute")
def compute(req: ComputeRequest) -> dict[str, Any]:
    return compute_historical_metrics_vectorized(req.model_dump())
