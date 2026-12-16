"""Install database-backed TACACS+ configuration before Supervisor starts."""

import logging

from sqlalchemy import text
from sqlmodel import Session

from app.core.db import engine
from app.crud.config_sync import sync_tacacs_config

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("tacacs-startup")


def main() -> None:
    logger.info("Waiting for the application database connection...")
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))

    logger.info("Installing saved TACACS+ configuration...")
    with Session(engine) as session:
        result = sync_tacacs_config(
            session=session,
            trigger="startup",
            restart=False,
        )

    if not result.success:
        logger.warning("TACACS+ startup configuration skipped/failed: %s", result.message)
    else:
        logger.info("TACACS+ startup configuration installed: %s", result.message)


if __name__ == "__main__":
    main()
