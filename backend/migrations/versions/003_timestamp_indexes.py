from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_task_created_at "
        "ON records (kind, julianday(json_extract(payload, '$.created_at'))) "
        "WHERE kind = 'Task'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_attempt_started_at "
        "ON records (kind, julianday(json_extract(payload, '$.started_at'))) "
        "WHERE kind = 'AttemptRecord'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_session_active_started_at "
        "ON records (kind, julianday(json_extract(payload, '$.started_at'))) "
        "WHERE kind = 'Session' AND json_extract(payload, '$.ended_at') IS NULL"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_session_closed_ended_at "
        "ON records (kind, julianday(json_extract(payload, '$.ended_at'))) "
        "WHERE kind = 'Session' AND json_extract(payload, '$.ended_at') IS NOT NULL"
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_records_session_closed_ended_at")
    op.execute("DROP INDEX IF EXISTS ix_records_session_active_started_at")
    op.execute("DROP INDEX IF EXISTS ix_records_attempt_started_at")
    op.execute("DROP INDEX IF EXISTS ix_records_task_created_at")
