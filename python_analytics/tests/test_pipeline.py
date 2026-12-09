import unittest
from app.pipeline import compute_historical_metrics_vectorized


class TestHistoricalAnalyticsPipeline(unittest.TestCase):
    def test_explicit_missing_year_and_vectorized_shares(self) -> None:
        payload = {
            "subjectId": "sub-mth",
            "subjectCode": "MTH",
            "subjectName": "Mathematics",
            "minYear": 2021,
            "maxYear": 2023,
            "calculationVersion": "v1.0",
            "topicCatalog": [
                {"topicId": "t1", "topicCode": "MTH-1", "topicTitle": "Algebra"},
                {"topicId": "t2", "topicCode": "MTH-2", "topicTitle": "Calculus"},
            ],
            "observations": [
                {"subjectId": "sub-mth", "topicId": "t1", "topicCode": "MTH-1", "topicTitle": "Algebra", "examYear": 2021, "difficulty": "medium", "questionCount": 4},
                {"subjectId": "sub-mth", "topicId": "t2", "topicCode": "MTH-2", "topicTitle": "Calculus", "examYear": 2021, "difficulty": "hard", "questionCount": 2},
                # Year 2022 intentionally missing!
                {"subjectId": "sub-mth", "topicId": "t1", "topicCode": "MTH-1", "topicTitle": "Algebra", "examYear": 2023, "difficulty": "easy", "questionCount": 6},
                {"subjectId": "sub-mth", "topicId": "t2", "topicCode": "MTH-2", "topicTitle": "Calculus", "examYear": 2023, "difficulty": "hard", "questionCount": 4},
            ],
        }
        result = compute_historical_metrics_vectorized(payload)
        self.assertEqual(result["missingYears"], [2022])
        self.assertEqual(result["totalObservedQuestions"], 16)
        algebra = next(m for m in result["metrics"] if m["topicId"] == "t1")
        self.assertEqual(algebra["totalQuestionCount"], 10)
        self.assertEqual(algebra["observedYearsCount"], 2)
        self.assertEqual(algebra["missingYearsCount"], 1)
        gap_entry = next(y for y in algebra["yearlySeries"] if y["year"] == 2022)
        self.assertEqual(gap_entry["status"], "MISSING_EXPLICIT")
        self.assertIsNone(gap_entry["shareOfPaperPercent"])


if __name__ == "__main__":
    unittest.main()
