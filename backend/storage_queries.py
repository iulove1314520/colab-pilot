"""Pure SQL query builders and row parsers shared by ``storage.Store``."""

from dataclasses import dataclass
from datetime import datetime, timedelta

_SQL_TIME_MARGIN = timedelta(seconds=1)


def _sql_time_bound(value: datetime, *, margin: timedelta) -> str:
    try:
        return (value + margin).isoformat()
    except OverflowError:
        return value.isoformat()


@dataclass(frozen=True, slots=True)
class AnalyticsRequest:
    started_at: datetime
    finished_at: datetime
    status: str
    gpu: str


@dataclass(frozen=True, slots=True)
class AnalyticsSession:
    started_at: datetime
    ended_at: datetime | None
    gpu: str | None
    cu_per_hour: float | None
    rate_source: str | None


def build_tasks_page_query(
    *,
    limit: int,
    offset: int,
    status: str | None = None,
    gpu: str | None = None,
    start: datetime | None = None,
    end: datetime | None = None,
) -> tuple[str, dict[str, object]]:
    where = "WHERE kind='Task'"
    params: dict[str, object] = {"limit": limit, "offset": offset}
    if status:
        where += " AND json_extract(payload,'$.status')=:status"
        params["status"] = str(status)
    if gpu:
        where += " AND json_extract(payload,'$.policy.priority[0].gpu')=:gpu"
        params["gpu"] = str(gpu)
    for op, key, value in ((">=", "start", start), ("<", "end", end)):
        if value:
            where += f" AND julianday(json_extract(payload,'$.created_at')) {op} julianday(:{key})"
            params[key] = value.isoformat()
    query = (
        f"WITH matched AS (SELECT rowid, payload FROM records {where}),"
        " page AS (SELECT rowid, payload FROM matched ORDER BY rowid DESC LIMIT :limit OFFSET :offset)"
        " SELECT (SELECT count(*) FROM matched) AS total, page.payload"
        " FROM (SELECT 1) AS _one"
        " LEFT JOIN page ON 1=1"
        " ORDER BY page.rowid DESC"
    )
    return query, params


def build_analytics_request_query(
    *,
    kind: str,
    time_path: str,
    gpu_path: str,
    predicate: str,
    start: datetime | None,
    end: datetime | None,
    gpu: str | None,
) -> tuple[str, dict[str, object]]:
    where = (
        f" FROM records WHERE kind=:kind AND {predicate}"
        " AND json_extract(payload,'$.finished_at') IS NOT NULL"
    )
    params: dict[str, object] = {"kind": kind}
    if gpu:
        where += f" AND json_extract(payload,'{gpu_path}')=:gpu"
        params["gpu"] = str(gpu)
    if start:
        where += (
            f" AND julianday(json_extract(payload,'{time_path}'))>=julianday(:start)"
        )
        params["start"] = _sql_time_bound(start, margin=-_SQL_TIME_MARGIN)
    if end:
        where += f" AND julianday(json_extract(payload,'{time_path}'))<=julianday(:end)"
        params["end"] = _sql_time_bound(end, margin=_SQL_TIME_MARGIN)
    query = (
        f"SELECT json_extract(payload,'{time_path}'),"
        " json_extract(payload,'$.finished_at'),"
        " json_extract(payload,'$.status'),"
        f" json_extract(payload,'{gpu_path}')" + where
    )
    return query, params


def parse_analytics_request_rows(rows) -> list[AnalyticsRequest]:
    return [
        AnalyticsRequest(
            started_at=datetime.fromisoformat(started_raw),
            finished_at=datetime.fromisoformat(finished_raw),
            status=status,
            gpu=row_gpu,
        )
        for started_raw, finished_raw, status, row_gpu in rows
    ]


def build_analytics_sessions_query(
    *,
    start: datetime | None = None,
    end: datetime | None = None,
    gpu: str | None = None,
    require_gpu: bool = False,
) -> tuple[str, dict[str, object]]:
    where = (
        " FROM records WHERE kind='Session'"
        " AND json_extract(payload,'$.started_at') IS NOT NULL"
    )
    params: dict[str, object] = {}
    if gpu:
        where += " AND json_extract(payload,'$.gpu')=:gpu"
        params["gpu"] = str(gpu)
    elif require_gpu:
        where += (
            " AND json_extract(payload,'$.gpu') IS NOT NULL"
            " AND json_extract(payload,'$.gpu')!=''"
        )
    if end:
        where += " AND julianday(json_extract(payload,'$.started_at'))<=julianday(:end)"
        params["end"] = _sql_time_bound(end, margin=_SQL_TIME_MARGIN)
    if start:
        where += (
            " AND (json_extract(payload,'$.ended_at') IS NULL"
            " OR julianday(json_extract(payload,'$.ended_at'))>=julianday(:start))"
        )
        params["start"] = _sql_time_bound(start, margin=-_SQL_TIME_MARGIN)
    query = (
        "SELECT json_extract(payload,'$.started_at'),"
        " json_extract(payload,'$.ended_at'),"
        " json_extract(payload,'$.gpu'),"
        " json_extract(payload,'$.rate.cu_per_hour'),"
        " json_extract(payload,'$.rate.source')" + where
    )
    return query, params


def parse_analytics_session_rows(rows) -> list[AnalyticsSession]:
    return [
        AnalyticsSession(
            started_at=datetime.fromisoformat(started_raw),
            ended_at=datetime.fromisoformat(ended_raw) if ended_raw else None,
            gpu=row_gpu,
            cu_per_hour=float(cu_per_hour) if cu_per_hour is not None else None,
            rate_source=rate_source,
        )
        for started_raw, ended_raw, row_gpu, cu_per_hour, rate_source in rows
    ]
