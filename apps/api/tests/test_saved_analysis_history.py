from datetime import datetime
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock

from fastapi import HTTPException

from app.modules.reports.history import saved_history_page


class SavedHistoryTests(TestCase):
    def test_cursor_counts_scanned_records_not_disclosed_records(self):
        rows = [SimpleNamespace(id=i, name=f"Plan {i}", created_at=datetime(2026, 12, 7)) for i in range(26)]
        query = Mock()
        query.offset.return_value.limit.return_value.all.return_value = rows
        checked = []

        def check_sources(row):
            checked.append(row.id)
            if row.id != 20:
                raise HTTPException(404, "Dataset no longer available")

        visible, cursor = saved_history_page(query, 50, "plan_id", check_sources)
        self.assertEqual(visible, [{"plan_id": 20, "name": "Plan 20", "created_at": "2026-12-07T00:00:00Z"}])
        self.assertEqual(cursor, 75)
        self.assertEqual(checked, list(range(25)))  # Lookahead is never returned or checked early.
        query.offset.assert_called_once_with(50)
        query.offset.return_value.limit.assert_called_once_with(26)

    def test_empty_last_page_has_no_cursor(self):
        query = Mock()
        query.offset.return_value.limit.return_value.all.return_value = []
        check = Mock()
        self.assertEqual(saved_history_page(query, 25, "analysis_id", check), ([], None))
        check.assert_not_called()
