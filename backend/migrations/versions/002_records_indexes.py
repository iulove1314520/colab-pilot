from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_log_resource_id "
        "ON records (kind, json_extract(payload, '$.resource_id')) "
        "WHERE kind = 'Log'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_attempt_task_id "
        "ON records (kind, json_extract(payload, '$.task_id')) "
        "WHERE kind = 'AttemptRecord'"
    )
    op.execute("CREATE INDEX IF NOT EXISTS ix_records_kind ON records (kind)")


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_records_kind")
    op.execute("DROP INDEX IF EXISTS ix_records_attempt_task_id")
    op.execute("DROP INDEX IF EXISTS ix_records_log_resource_id")
