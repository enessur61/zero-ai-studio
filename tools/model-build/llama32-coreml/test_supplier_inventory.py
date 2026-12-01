from __future__ import annotations

import hashlib
import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]
LOCK_PATH = ROOT / "tools/model-build/llama32-coreml/requirements-macos-arm64-py312.lock"
POLICY_PATH = ROOT / "docs/security/ZERO_PYPI_SUPPLIER_ALLOWLIST_V1_2.json"
LOCK_LINE = re.compile(r"^([A-Za-z0-9_.-]+)==([^ ]+) --hash=sha256:([a-f0-9]{64})$", re.I)


def read_locked_wheels() -> list[tuple[str, str, str]]:
    rows: list[tuple[str, str, str]] = []
    for line in LOCK_PATH.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = LOCK_LINE.fullmatch(line.strip())
        if match is None:
            raise AssertionError(f"Unrecognised lock entry: {line!r}")
        rows.append((match.group(1), match.group(2), match.group(3)))
    return rows


class SupplierInventoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.lock_bytes = LOCK_PATH.read_bytes()
        cls.locked = read_locked_wheels()
        cls.policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))
        cls.inventory = cls.policy["wheel_inventory"]

    def test_policy_is_bound_to_exact_lock_bytes(self) -> None:
        digest = hashlib.sha256(self.lock_bytes).hexdigest()
        self.assertEqual(self.policy["evidence_lock"]["sha256"], digest)
        self.assertEqual(self.policy["evidence_lock"]["wheel_count"], 44)

    def test_every_locked_wheel_has_one_exact_inventory_record(self) -> None:
        expected = set(self.locked)
        actual = {
            (row["name"], row["version"], row["locked_sha256"])
            for row in self.inventory
        }
        self.assertEqual(len(self.inventory), 44)
        self.assertEqual(len(actual), 44, "duplicate inventory entries are forbidden")
        self.assertEqual(actual, expected)

    def test_attestation_and_missing_counts_remain_fail_closed(self) -> None:
        attested = [
            row for row in self.inventory
            if row["pypi_integrity_api"] == "VERIFIED_SIGSTORE"
        ]
        missing = [
            row for row in self.inventory
            if row["pypi_integrity_api"] == "NO_ATTESTATION_HTTP_404"
        ]
        critical = [
            row for row in missing
            if row["disposition"] == "EXCLUDED_CRITICAL_NO_ATTESTATION"
        ]
        unclassified = [
            row for row in missing
            if row["disposition"] == "UNCLASSIFIED_NO_ATTESTATION_FAIL_CLOSED"
        ]
        self.assertEqual((len(attested), len(missing)), (25, 19))
        self.assertEqual((len(critical), len(unclassified)), (3, 16))
        self.assertEqual(self.policy["wheel_inventory_summary"]["verification_failures"], 0)

    def test_no_wheel_or_publisher_is_implicitly_approved(self) -> None:
        self.assertEqual(self.policy["approved_publishers"], [])
        self.assertEqual(self.policy["approved_wheels"], [])
        self.assertEqual(self.policy["disposition"], "FAIL_CLOSED_EMPTY_ALLOWLIST")
        for row in self.inventory:
            self.assertIs(row["repository_policy_approved"], False)
            self.assertEqual(row["gates"]["S7"], "NOT_GRANTED")

    def test_unattested_wheels_have_no_inferred_publisher_identity(self) -> None:
        for row in self.inventory:
            if row["pypi_integrity_api"] == "NO_ATTESTATION_HTTP_404":
                self.assertIsNone(row["publisher_identity"])
                self.assertEqual(row["gates"]["S1"], "NO_ATTESTATION")
                self.assertEqual(row["gates"]["S7"], "NOT_GRANTED")


if __name__ == "__main__":
    unittest.main()
