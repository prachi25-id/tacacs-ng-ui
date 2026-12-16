"""Install database-backed RADIUS configuration before Supervisor starts."""

import logging

from sqlalchemy import text
from sqlmodel import Session

from app.core.db import engine
from app.crud.config_sync import sync_radius_config

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("radius-startup")


def main() -> None:
    logger.info("Waiting for the application database connection...")
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))

    logger.info("Installing saved RADIUS configuration...")
    with Session(engine) as session:
        result = sync_radius_config(
            session=session,
            trigger="startup",
            restart=False,
        )

    if not result.success:
        # Don't abort supervisord startup on RADIUS config/LDAP errors; UI surfaces sync state.
        logger.warning("RADIUS startup configuration skipped/failed: %s", result.message)
    else:
        logger.info("RADIUS startup configuration installed: %s", result.message)


if __name__ == "__main__":
    main()
