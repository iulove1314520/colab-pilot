"""Domain read-model query mixin and row types for ``storage.Store``."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel

from models import AttemptRecord, Deployment, Log, Session, Task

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


class StoreQueriesMixin:
    """Domain query helpers mixed into ``storage.Store``."""

    if TYPE_CHECKING:

        def _sql(self, query: str, **kwargs: Any) -> Any: ...

        def _paged_records[T: BaseModel](
            self,
            model: type[T],
            where: str,
            params: dict[str, object],
            *,
            expanding: tuple[str, ...] = (),
        ) -> tuple[int, list[T]]: ...

    def attempts_for_task(
        self, task_id: str, *, limit: int, offset: int
    ) -> tuple[int, list[AttemptRecord]]:
        clause = "FROM records WHERE kind='AttemptRecord' AND json_extract(payload,'$.task_id')=:id"
        total = self._sql("SELECT count(*) " + clause, id=task_id).scalar()
        rows = self._sql(
            f"SELECT payload {clause} ORDER BY rowid DESC LIMIT :limit OFFSET :offset",
            id=task_id,
            limit=limit,
            offset=offset,
        )
        return total, [AttemptRecord.model_validate_json(raw) for raw in rows.scalars()]

    def logs_for_resource(
        self,
        resource_id: str,
        *,
        limit: int,
        offset: int,
        start: datetime | None = None,
        end: datetime | None = None,
    ) -> tuple[int, list[Log]]:
        where = " FROM records WHERE kind='Log' AND json_extract(payload,'$.resource_id')=:id"
        params = {"id": resource_id}
        for op, key, value in [(">=", "start", start), ("<", "end", end)]:
            if value:
                where += f" AND julianday(json_extract(payload,'$.at')) {op} julianday(:{key})"
                params[key] = value.isoformat()
        total = self._sql("SELECT count(*)" + where, **params).scalar()
        rows = self._sql(
            f"SELECT payload{where} ORDER BY rowid DESC LIMIT :limit OFFSET :offset",
            **params,
            limit=limit,
            offset=offset,
        ).scalars()
        return total, [Log.model_validate_json(row) for row in rows]

    def tasks_page(
        self,
        *,
        limit: int,
        offset: int,
        status: str | None = None,
        gpu: str | None = None,
        start: datetime | None = None,
        end: datetime | None = None,
    ) -> tuple[int, list[Task]]:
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
        return self._paged_records(Task, where, params)

    def deployments_page(
        self,
        *,
        limit: int,
        offset: int,
        status: str | None = None,
        session_id: str | None = None,
    ) -> tuple[int, list[Deployment]]:
        where = "WHERE kind='Deployment'"
        params: dict[str, object] = {"limit": limit, "offset": offset}
        for key, value in (("status", status), ("session_id", session_id)):
            if value:
                where += f" AND json_extract(payload,'$.{key}')=:{key}"
                params[key] = str(value)
        return self._paged_records(Deployment, where, params)

    def sessions_page(
        self,
        *,
        limit: int,
        offset: int,
        status: str | None = None,
        include_ids: Sequence[str] = (),
        exclude_ids: Sequence[str] = (),
    ) -> tuple[int, list[Session]]:
        where = "WHERE kind='Session'"
        params: dict[str, object] = {"limit": limit, "offset": offset}
        expanding: list[str] = []
        if status:
            params["status"] = str(status)
            if include_ids:
                where += " AND (json_extract(payload,'$.status')=:status OR id IN :include_ids)"
                params["include_ids"] = list(include_ids)
                expanding.append("include_ids")
            else:
                where += " AND json_extract(payload,'$.status')=:status"
        if exclude_ids:
            where += " AND id NOT IN :exclude_ids"
            params["exclude_ids"] = list(exclude_ids)
            expanding.append("exclude_ids")
        return self._paged_records(Session, where, params, expanding=tuple(expanding))

    def recent_logs(self, limit: int = 8) -> list[Log]:
        rows = self._sql(
            "SELECT payload FROM records WHERE kind='Log' ORDER BY rowid DESC LIMIT :limit",
            limit=limit,
        ).scalars()
        return [Log.model_validate_json(raw) for raw in rows]

    def _analytics_request_rows(
        self,
        *,
        kind: str,
        time_path: str,
        gpu_path: str,
        predicate: str,
        start: datetime | None,
        end: datetime | None,
        gpu: str | None,
    ) -> list[AnalyticsRequest]:
        if kind not in ("Task", "AttemptRecord"):
            raise ValueError(f"Unsupported analytics request kind: {kind}")
        where = (
            f" FROM records WHERE kind='{kind}' AND {predicate}"
            " AND json_extract(payload,'$.finished_at') IS NOT NULL"
        )
        params: dict[str, object] = {}
        if gpu:
            where += f" AND json_extract(payload,'{gpu_path}')=:gpu"
            params["gpu"] = str(gpu)
        for op, key, value, sign in (
            (">=", "start", start, -1),
            ("<=", "end", end, 1),
        ):
            if value:
                where += f" AND julianday(json_extract(payload,'{time_path}')){op}julianday(:{key})"
                params[key] = _sql_time_bound(value, margin=sign * _SQL_TIME_MARGIN)
        query = (
            f"SELECT json_extract(payload,'{time_path}'),"
            " json_extract(payload,'$.finished_at'),"
            " json_extract(payload,'$.status'),"
            f" json_extract(payload,'{gpu_path}')" + where
        )
        return [
            AnalyticsRequest(
                datetime.fromisoformat(s), datetime.fromisoformat(f), st, g
            )
            for s, f, st, g in self._sql(query, **params)
        ]

    def analytics_tasks(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
    ) -> list[AnalyticsRequest]:
        return self._analytics_request_rows(
            kind="Task",
            time_path="$.created_at",
            gpu_path="$.policy.priority[0].gpu",
            predicate="json_extract(payload,'$.status') IN ('succeeded','failed','timed_out')",
            start=start,
            end=end,
            gpu=gpu,
        )

    def analytics_attempts(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
    ) -> list[AnalyticsRequest]:
        predicate = (
            "(json_extract(payload,'$.status')='succeeded'"
            " OR json_extract(payload,'$.error')='capacity_exhausted'"
            " OR (json_extract(payload,'$.status')='waiting'"
            " AND json_extract(payload,'$.error')='provider_unavailable'"
            " AND json_extract(payload,'$.allocated_gpu') IS NULL))"
        )
        return self._analytics_request_rows(
            kind="AttemptRecord",
            time_path="$.started_at",
            gpu_path="$.gpu",
            predicate=predicate,
            start=start,
            end=end,
            gpu=gpu,
        )

    def analytics_sessions(
        self,
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        gpu: str | None = None,
        require_gpu: bool = False,
    ) -> list[AnalyticsSession]:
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
            where += (
                " AND julianday(json_extract(payload,'$.started_at'))<=julianday(:end)"
            )
            params["end"] = _sql_time_bound(end, margin=_SQL_TIME_MARGIN)
        select = (
            "SELECT json_extract(payload,'$.started_at'),"
            " json_extract(payload,'$.ended_at'),"
            " json_extract(payload,'$.gpu'),"
            " json_extract(payload,'$.rate.cu_per_hour'),"
            " json_extract(payload,'$.rate.source')"
        )
        if start:
            params["start"] = _sql_time_bound(start, margin=-_SQL_TIME_MARGIN)
            active = select + where + " AND json_extract(payload,'$.ended_at') IS NULL"
            closed = (
                select + where + " AND json_extract(payload,'$.ended_at') IS NOT NULL"
                " AND julianday(json_extract(payload,'$.ended_at'))>=julianday(:start)"
            )
            query = f"{active} UNION ALL {closed}"
        else:
            query = select + where
        return [
            AnalyticsSession(
                datetime.fromisoformat(s),
                datetime.fromisoformat(e) if e else None,
                g,
                float(cu) if cu is not None else None,
                src,
            )
            for s, e, g, cu, src in self._sql(query, **params)
        ]
