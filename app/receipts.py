"""Сверка отправленных отчётов о выводе из оборота с ответом Честного знака."""
import logging
from datetime import datetime

from app import db
from app.models import Unit
from app.utils import DISPOSAL_CONFIRMED, DISPOSAL_REJECTED, DISPOSAL_SENT

RETIRED_STATUSES = ("RETIRED", "WITHDRAWN", "WRITTEN_OFF")


def _retired_codes(units: list) -> dict:
    """{КИ: статус} для кодов, которые ЧЗ уже показывает выбывшими."""
    from app.cz_api import check_cz_status
    result = {}
    for entry in check_cz_status([u.cz_code for u in units if u.cz_code]).get("results", []):
        info = entry.get("cisInfo", entry)
        status = info.get("status") or info.get("cisStatus") or ""
        if status in RETIRED_STATUSES:
            for key in ("cis", "requestedCis"):
                if info.get(key):
                    result[info[key]] = status
    return result


def refresh_receipts(unit_ids: list = None) -> dict:
    """
    Спрашивает у ЧЗ результат по отправленным отчётам и обновляет их статус.

    «Подтверждено» ставится, только если ЧЗ принял документ или показывает код выбывшим.
    Пока ответа нет, отчёт остаётся в статусе «Отправлено».
    """
    from app.cz_api import get_receipt_result
    from app.utils import FNC1, GS

    query = Unit.query.filter(Unit.disposal_status == DISPOSAL_SENT)
    if unit_ids:
        query = query.filter(Unit.id.in_(unit_ids))
    groups = {}
    for u in query:
        groups.setdefault(u.cz_doc_id or "", []).append(u)

    out = {"confirmed": 0, "rejected": 0, "pending": 0, "rejections": [], "errors": []}
    for doc_id, units in groups.items():
        # Отчёты без ID документа (отправлены старой версией или вручную) сверяем только по кодам
        result = {"state": "pending", "error": ""}
        if doc_id:
            try:
                result = get_receipt_result(doc_id)
            except Exception as e:
                result = {"state": "pending", "error": str(e)}
        retired = {}
        if not doc_id or result["state"] != "pending":
            try:
                retired = _retired_codes(units)
            except Exception as e:
                logging.debug(f"[receipt] cis check failed: {e}")
                if not doc_id:
                    result["error"] = str(e)
                elif result["state"] == "rejected":
                    # Без сверки кодов не отличить частично принятый документ от отклонённого
                    result = {"state": "pending", "error": str(e)}

        rejected_ids = []
        for u in units:
            cis_status = retired.get((u.cz_code or "").split(GS)[0].lstrip(FNC1))
            if cis_status:
                u.cz_status = cis_status
                u.cz_check_date = datetime.utcnow().strftime("%Y-%m-%d %H:%M")
                u.status = 5
            if cis_status or result["state"] == "confirmed":
                u.disposal_status = DISPOSAL_CONFIRMED
                u.cz_doc_error = None
                out["confirmed"] += 1
            elif result["state"] == "rejected":
                u.disposal_status = DISPOSAL_REJECTED
                u.cz_doc_error = result["error"]
                rejected_ids.append(u.id)
            else:
                out["pending"] += 1
        db.session.commit()
        if rejected_ids:
            out["rejected"] += len(rejected_ids)
            out["rejections"].append(
                {"document_id": doc_id, "unit_ids": rejected_ids, "error": result["error"]})
        elif result["state"] == "pending" and result["error"] and result["error"] not in out["errors"]:
            out["errors"].append(result["error"])
    return out
