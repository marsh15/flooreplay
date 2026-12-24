from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from flooreplay.decisions.facts import validate_fact
from flooreplay.decisions.imports import preview_import

SAMPLES = Path(__file__).parents[2] / "src/flooreplay/decisions/samples"
AS_OF = datetime(2026, 10, 20, 9, tzinfo=ZoneInfo("Asia/Kolkata"))
CASES = [
    ("erp-fabric-stock.csv", "erp-fabric-stock", {"lot_id": "lot_id", "qty": "qty", "unit": "unit", "fabric_quality": "quality", "colour": "colour", "allocation_order_id": "allocation_order_id", "allocation_qty": "allocation_qty"}),
    ("sheet-trims-status.csv", "sheet-trims-status", {"style_id": "style_id", "trim_id": "trim_id", "on_hand": "on_hand", "unit": "unit", "supplier": "supplier", "eta": "eta", "inbound_qty": "inbound_qty"}),
    ("shift-capacity.csv", "shift-capacity", {"line_id": "line_id", "date": "date", "available_minutes": "available_minutes", "unit": "unit", "efficiency_pct": "efficiency_pct", "commitment_order_id": "commitment_order_id", "committed_minutes": "committed_minutes"}),
    ("supplier-updates.csv", "supplier-updates", {"ref": "ref", "qty": "qty", "unit": "unit", "fabric_quality": "quality", "colour": "colour", "eta": "eta", "supplier": "supplier", "qc_issue": "qc_issue", "qc_qty": "qc_qty", "lot_id": "lot_id"}),
    ("order-requests.csv", "order-requests", {"order_id": "order_id", "buyer": "buyer", "style_id": "style_id", "colours": "colours", "ship_date": "ship_date", "order_value_inr": "order_value_inr", "partial_shipment_allowed": "partial_shipment_allowed", "fabric_quality": "fabric_quality", "consumption_per_pc": "consumption_per_pc", "consumption_unit": "consumption_unit", "sam_minutes": "sam_minutes", "trims": "trims"}),
    ("notes.csv", "notes", {"note_id": "note_id", "lot_hint": "lot_hint", "text": "text"}),
]


def test_every_sample_csv_has_a_ready_profile_case():
    assert {path.name for path in SAMPLES.glob("*.csv")} == {filename for filename, _, _ in CASES}


@pytest.mark.parametrize(("filename", "profile", "mapping"), CASES)
def test_each_synthetic_sample_previews_ready_and_emits_valid_facts(filename, profile, mapping):
    raw = (SAMPLES / filename).read_bytes()
    result = preview_import(
        raw, filename=filename, profile=profile, column_mapping=mapping, as_of=AS_OF,
        coverage_qualities=["SJ180", "SJ200"] if profile == "erp-fabric-stock" else None,
    )
    assert result.status == "READY", result.problems
    assert all(validate_fact(fact) == fact for fact in result.facts)
    if profile == "notes":
        assert len(result.notes) >= 3


def test_erp_sample_emits_fabric_allocations_and_supplier_qc_sample_emits_qc_facts():
    erp = preview_import(
        (SAMPLES / "erp-fabric-stock.csv").read_bytes(), filename="erp-fabric-stock.csv",
        profile="erp-fabric-stock", column_mapping=CASES[0][2], as_of=AS_OF,
        coverage_qualities=["SJ180", "SJ200"],
    )
    supplier = preview_import(
        (SAMPLES / "supplier-updates.csv").read_bytes(), filename="supplier-updates.csv",
        profile="supplier-updates", column_mapping=CASES[3][2], as_of=AS_OF,
    )
    assert {fact.kind.value for fact in erp.facts} == {"fabric_lot", "fabric_allocation"}
    qc = next(fact for fact in supplier.facts if fact.kind.value == "fabric_qc")
    assert qc.payload["origin"] == "supplier_updates"
    assert qc.payload["review_state"] == "checks_passed"


def test_supplier_qc_unit_column_is_used_instead_of_the_inbound_unit():
    raw = (
        b"ref,qty,unit,quality,colour,eta,supplier,qc_issue,qc_qty,qc_unit,lot_id\n"
        b"SUP-221,900,m,SJ180,NAVY,2026-10-25,Supplier A (synthetic),shade_fail,120,kg,L-221\n"
    )
    result = preview_import(
        raw, filename="supplier.csv", profile="supplier-updates",
        column_mapping={**CASES[3][2], "qc_unit": "qc_unit"}, as_of=AS_OF,
    )
    assert result.status == "READY", result.problems
    inbound = next(fact for fact in result.facts if fact.kind.value == "fabric_inbound")
    qc = next(fact for fact in result.facts if fact.kind.value == "fabric_qc")
    assert inbound.payload["qty"] == {"value": "900", "unit": "m"}
    assert qc.payload["qty"] == {"value": "120", "unit": "kg"}


@pytest.mark.parametrize("colour_json", ["null", "123", "1.5", '{"name":"NAVY"}', "true", '["NAVY"]'])
def test_order_colour_must_be_text_instead_of_coercing_other_json_values(colour_json):
    import csv
    import io

    source = csv.DictReader(io.StringIO((SAMPLES / "order-requests.csv").read_text()))
    row = next(source)
    row["colours"] = '[{"colour":' + colour_json + ',"qty_pcs":8}]'
    csv_text = io.StringIO(newline="")
    writer = csv.DictWriter(csv_text, fieldnames=list(row))
    writer.writeheader()
    writer.writerow(row)
    result = preview_import(
        csv_text.getvalue().encode(), filename="order.csv", profile="order-requests",
        column_mapping=CASES[4][2], as_of=AS_OF,
    )
    assert result.status == "BLOCKED"
    assert result.facts == ()
    assert any(problem.row == 2 and problem.field == "colours" for problem in result.problems)


def _preview(profile_case, raw, **kwargs):
    filename, profile, mapping = CASES[profile_case]
    coverage = {"coverage_qualities": ["SJ180", "SJ200"]} if profile == "erp-fabric-stock" else {}
    return preview_import(raw, filename=filename, profile=profile, column_mapping=mapping, as_of=AS_OF, **{**coverage, **kwargs})


ERP_HEADER = b"lot_id,qty,unit,quality,colour,allocation_order_id,allocation_qty\n"


@pytest.mark.parametrize("case", range(len(CASES)))
def test_a_file_without_data_rows_is_blocked(case):
    header = (SAMPLES / CASES[case][0]).read_bytes().splitlines(keepends=True)[0]
    result = _preview(case, header)
    assert result.status == "BLOCKED"
    assert [problem.code for problem in result.problems] == ["no_rows"]


def test_rows_that_contradict_each_other_are_blocked_and_repeats_are_not():
    contradiction = _preview(0, ERP_HEADER + b"L-1,10,kg,SJ180,NAVY,,\nL-1,20,kg,SJ180,NAVY,,\n")
    assert contradiction.status == "BLOCKED"
    (problem,) = contradiction.problems
    assert (problem.row, problem.code) == (3, "contradictory_rows")
    assert "row 2" in problem.message and "lot:L-1" in problem.message
    repeated = _preview(0, ERP_HEADER + b"L-1,10,kg,SJ180,NAVY,PO-1,2\nL-1,10,kg,SJ180,NAVY,PO-2,3\n")
    assert repeated.status == "READY", repeated.problems


def _allocations(*rows: str, header: bytes = ERP_HEADER):
    result = _preview(0, header + "".join(f"{row}\n" for row in rows).encode())
    return result, [fact.payload for fact in result.facts if fact.kind.value == "fabric_allocation"]


@pytest.mark.parametrize("second", ["150", "151"])
def test_an_order_allocated_from_two_lots_holds_the_total(second):
    result, payloads = _allocations(
        "L-1,500,kg,SJ180,NAVY,PO-1,150", f"L-2,500,kg,SJ180,NAVY,PO-1,{second}", "L-3,500,kg,SJ180,NAVY,PO-2,5",
    )
    assert result.status == "READY", result.problems
    assert [(p["qty"]["value"], p.get("raw_text")) for p in payloads] == [
        (str(150 + int(second)), "Total of rows 2, 3"), ("5", None),
    ]
    assert all(validate_fact(fact) == fact for fact in result.facts)


def test_a_repeated_lot_row_is_counted_once_and_a_different_one_is_blocked():
    _, repeated = _allocations("L-1,500,kg,SJ180,NAVY,PO-1,150", "L-1,500,kg,SJ180,NAVY,PO-1,150")
    assert [p["qty"]["value"] for p in repeated] == ["150"]
    contradiction, _ = _allocations("L-1,500,kg,SJ180,NAVY,PO-1,150", "L-1,500,kg,SJ180,NAVY,PO-1,90")
    assert [(p.row, p.code) for p in contradiction.problems] == [(3, "contradictory_rows")]


def test_a_total_that_equals_a_contradicting_row_does_not_hide_it():
    # 20 + 130 = 150, the figure of the row that contradicts the first one.
    result, _ = _allocations(
        "L-1,300,kg,SJ180,NAVY,PO-1,20", "L-1,300,kg,SJ180,NAVY,PO-1,150", "L-2,100,kg,SJ180,NAVY,PO-1,130",
    )
    assert result.status == "BLOCKED"
    assert [(p.row, p.code) for p in result.problems] == [(3, "contradictory_rows")]


def test_an_unrelated_bad_row_does_not_make_two_lots_contradict():
    result, _ = _allocations(
        "L-1,500,kg,SJ180,NAVY,PO-1,100", "L-2,500,kg,SJ180,NAVY,PO-1,150", "L-3,many,kg,SJ180,NAVY,,",
    )
    assert [p.row for p in result.problems] == [4]


def test_capacity_rows_record_whether_the_export_lists_commitments():
    raw = b"line,day,minutes,order,taken\nL1,2026-10-26,480,,\n"
    mapping = {"line_id": "line", "date": "day", "available_minutes": "minutes"}
    listing = {**mapping, "commitment_order_id": "order", "committed_minutes": "taken"}
    for columns, expected in ((mapping, False), (listing, True)):
        result = preview_import(raw, filename="shift.csv", profile="shift-capacity", column_mapping=columns,
                                as_of=AS_OF, units={"available_minutes": "minutes", "committed_minutes": "minutes"})
        assert result.status == "READY", result.problems
        assert [fact.payload["lists_commitments"] for fact in result.facts] == [expected]


def test_allocations_of_one_order_in_two_units_are_blocked():
    result, _ = _allocations("L-1,500,kg,SJ180,NAVY,PO-1,150", "L-2,900,m,SJ180,NAVY,PO-1,150")
    assert [(p.row, p.code) for p in result.problems] == [(3, "mixed_allocation_units")]


def test_the_export_records_whether_it_lists_allocations():
    raw = ERP_HEADER + b"L-1,10,kg,SJ180,NAVY,,\n"
    assert _preview(0, raw).coverage.lists_allocations is True
    mapping = {key: value for key, value in CASES[0][2].items() if not key.startswith("allocation")}
    bare = preview_import(raw, filename="stock.csv", profile="erp-fabric-stock", column_mapping=mapping,
                          as_of=AS_OF, coverage_qualities=["SJ180"])
    assert bare.coverage.lists_allocations is False


def test_two_different_qc_results_for_one_lot_are_separate_events():
    raw = (
        b"ref,qty,unit,quality,colour,eta,supplier,qc_issue,qc_qty,lot_id\n"
        b"S-1,900,kg,SJ180,NAVY,2026-10-25,Supplier A,shade_fail,10,L-1\n"
        b"S-2,900,kg,SJ180,NAVY,2026-10-25,Supplier A,shade_fail,20,L-1\n"
    )
    result = _preview(3, raw)
    assert result.status == "READY", result.problems


@pytest.mark.parametrize(("text", "status"), [("65", "BLOCKED"), ("1.01", "BLOCKED"), ("0", "BLOCKED"), ("1", "READY"), ("0.65", "READY")])
def test_efficiency_must_be_a_fraction(text, status):
    raw = f"line_id,date,available_minutes,unit,efficiency_pct,commitment_order_id,committed_minutes\nL1,2026-10-21,24000,minutes,{text},,\n".encode()
    result = _preview(2, raw)
    assert result.status == status
    if status == "BLOCKED":
        assert [problem.code for problem in result.problems] == ["efficiency_not_a_fraction"]


def test_stock_that_covers_no_quality_is_blocked():
    result = _preview(0, ERP_HEADER + b"L-1,10,kg,SJ180,NAVY,,\n", coverage_qualities=[])
    assert [problem.code for problem in result.problems] == ["coverage_required"]


@pytest.mark.parametrize("qualities", [[""], ["SJ180", " SJ200"], ["SJ180 "]])
def test_blank_or_padded_coverage_is_blocked(qualities):
    result = _preview(0, ERP_HEADER + b"L-1,10,kg,SJ180,NAVY,,\n", coverage_qualities=qualities)
    assert [problem.code for problem in result.problems] == ["invalid_coverage_quality"]


@pytest.mark.parametrize("depth", [5_000, 60_000])
def test_deeply_nested_json_is_a_row_problem(depth):
    row = f"PO-1,Buyer,ST-1,{'[' * depth}{']' * depth},2026-11-20,1000,true,SJ180,0.2,kg,10,[]\n"
    header = (SAMPLES / CASES[4][0]).read_bytes().splitlines(keepends=True)[0]
    result = _preview(4, header + row.encode())
    assert result.status == "BLOCKED"
    assert [problem.row for problem in result.problems] == [2]
