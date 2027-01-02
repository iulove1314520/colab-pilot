from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_session_status "
        "ON records (json_extract(payload, '$.status')) "
        "WHERE kind = 'Session'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_deployment_status "
        "ON records (json_extract(payload, '$.status')) "
        "WHERE kind = 'Deployment'"
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_records_deployment_session_id "
        "ON records (json_extract(payload, '$.session_id')) "
        "WHERE kind = 'Deployment'"
    )


def downgrade():
    op.execute("DROP INDEX IF EXISTS ix_records_deployment_session_id")
    op.execute("DROP INDEX IF EXISTS ix_records_deployment_status")
    op.execute("DROP INDEX IF EXISTS ix_records_session_status")
